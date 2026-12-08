import {createServer,type Server} from 'node:https';
import {readFileSync,writeFileSync,existsSync,mkdirSync,renameSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {X509Certificate,createPrivateKey,createPublicKey} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import type {FastifyInstance} from 'fastify';
import {lanAddresses} from './config';

const run=promisify(execFile);
interface Saved {address:string;port:number}
export class LocalHTTPS {
 private server?:Server;
 private current?:{address:string;certificate:string};
 private pending?:Promise<void>;
 constructor(private directory:string,private app:FastifyInstance){}
 status(){return {...this.current,addresses:[...new Set(lanAddresses())],setupSupported:true};}
 async restore(){if(existsSync(join(this.directory,'local-https.json')))await this.start(JSON.parse(readFileSync(join(this.directory,'local-https.json'),'utf8')));}
 async prepare(){
  if(this.current)return;
  if(this.pending)return this.pending;
  this.pending=this.setup().finally(()=>{this.pending=undefined;});return this.pending;
 }
 private async setup(){
  const addresses=[...new Set(lanAddresses())];
  if(!addresses.length)throw Error('Connect the POS computer to restaurant Wi-Fi or Ethernet, then try again.');
  const port=Number(process.env.HUB_PAIRING_PORT||4311);
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('HUB_PAIRING_PORT must be a valid TCP port.');
  mkdirSync(this.directory,{recursive:true});
  const saved={address:addresses[0],port};
  const certFile=join(this.directory,'local-hub.crt'),keyFile=join(this.directory,'local-hub.key');
  let usable=false;
  if(existsSync(certFile)&&existsSync(keyFile)){
   try{const cert=new X509Certificate(readFileSync(certFile));usable=!!cert.checkIP(saved.address)&&Date.parse(cert.validTo)>Date.now()+86400000;}catch{/* Replace invalid local identity. */}
  }
  if(!usable){
   const executable=process.env.HUB_OPENSSL||(process.platform==='win32'&&existsSync('C:\\Program Files\\Git\\usr\\bin\\openssl.exe')?'C:\\Program Files\\Git\\usr\\bin\\openssl.exe':'openssl');
   try{
    await run(executable,['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-days','365','-subj','/CN=DineDesk local restaurant hub','-addext',`subjectAltName=${addresses.map(ip=>'IP:'+ip).join(',')}`,'-addext','basicConstraints=critical,CA:TRUE','-keyout',keyFile+'.new','-out',certFile+'.new'],{windowsHide:true,timeout:20000});
    // A private key is never returned to the renderer or placed in a QR.
    writeFileSync(keyFile,readFileSync(keyFile+'.new'),{mode:0o600});
    writeFileSync(certFile,readFileSync(certFile+'.new'),{mode:0o600});
    unlinkSync(keyFile+'.new');unlinkSync(certFile+'.new');
   }catch{throw Error('Cannot create local HTTPS identity. Install Git for Windows (includes OpenSSL), or set HUB_OPENSSL to openssl.exe.');}
  }
  await this.start(saved);
  writeFileSync(join(this.directory,'local-https.json.new'),JSON.stringify(saved),{mode:0o600});renameSync(join(this.directory,'local-https.json.new'),join(this.directory,'local-https.json'));
 }
 private async start(saved:Saved){
  if(this.server)return;
  if(!lanAddresses().includes(saved.address))throw Error('The POS LAN address changed. Open Connect waiter and set up a new QR.');
  const certificate=readFileSync(join(this.directory,'local-hub.crt'),'utf8'),key=readFileSync(join(this.directory,'local-hub.key'));
  const cert=new X509Certificate(certificate);
  if(!cert.checkIP(saved.address)||Date.parse(cert.validTo)<=Date.now())throw Error('Local HTTPS identity expired or does not match this computer. Create a new pairing QR.');
  if(!createPublicKey(createPrivateKey(key)).export({type:'spki',format:'der'}).equals(cert.publicKey.export({type:'spki',format:'der'})))throw Error('Local HTTPS certificate and key do not match.');
  const server=createServer({cert:certificate,key,minVersion:'TLSv1.2'},async(req,res)=>{
   res.setHeader('cache-control','no-store');
   const path=(req.url||'/').split('?')[0];
   if(!(['GET','POST'].includes(req.method||'')&&(path==='/kitchen'||path==='/health'||path==='/v1/enrollment/redeem'||path.startsWith('/v1/kitchen/')||path.startsWith('/v1/waiter/')))){res.writeHead(404);res.end();return;}
   try{
    const chunks:Buffer[]=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>1024*1024){res.writeHead(413);res.end();return;}chunks.push(chunk);}
    const headers=Object.fromEntries(Object.entries({authorization:req.headers.authorization,'x-staff-session':req.headers['x-staff-session'],...(chunks.length?{'content-type':req.headers['content-type']}: {})}).filter(([,value])=>value!==undefined));
    const result=await this.app.inject({method:req.method as 'GET'|'POST',url:req.url!,headers,payload:chunks.length?Buffer.concat(chunks):undefined,remoteAddress:req.socket.remoteAddress});
    res.writeHead(result.statusCode,Object.fromEntries(Object.entries(result.headers).filter(([key,value])=>value!==undefined&&['content-type','cache-control','referrer-policy','content-security-policy'].includes(key))));res.end(result.body);
   }catch{if(!res.headersSent)res.writeHead(503);res.end('{"error":"Restaurant hub unavailable"}');}
  });
  server.requestTimeout=15000;server.headersTimeout=10000;
  try{await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(saved.port,saved.address,()=>{server.removeListener('error',reject);resolve();});});}
  catch{server.close();throw Error(`Cannot start waiter HTTPS on ${saved.address}:${saved.port}. Check whether the port is in use.`);}
  this.server=server;this.current={address:`https://${saved.address}:${saved.port}`,certificate};
 }
 async close(){this.current=undefined;const server=this.server;this.server=undefined;if(server){server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}}
}
