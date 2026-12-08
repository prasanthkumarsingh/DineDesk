import {readFileSync,appendFileSync,mkdirSync,statSync,renameSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {createHub} from './server';
import {hubConfig,lanAddresses} from './config';
import {windowsActivationProtector} from './activation';
import {removalFence, runCounterRemoval} from './counter-removal';
async function main(){
 if(process.env.DINEDESK_INSTALLED==='1'){
  const directory=join(process.env.ProgramData||'C:\\ProgramData','DineDesk','hub');
  const mode=process.argv[2];
  if(mode==='inspect-removal'||mode==='release-counter'){
   const {activation}=hubConfig();
   await runCounterRemoval(directory,{...activation,protect:windowsActivationProtector},mode==='release-counter');
   return;
  }
  if(existsSync(join(directory,removalFence)))throw Error('Counter release is awaiting confirmation. Retry Remove local data from the DineDesk uninstaller.');
  const logs=join(directory,'logs');mkdirSync(logs,{recursive:true});
  for(const stream of [process.stdout,process.stderr])stream.write=((chunk:unknown)=>{const file=join(logs,'hub.log');if(existsSync(file)&&statSync(file).size>10*1024*1024)renameSync(file,join(logs,'hub.previous.log'));appendFileSync(file,String(chunk));return true;}) as typeof stream.write;
 }
 const config=hubConfig();
 const tls=process.env.HUB_TLS_CERT&&process.env.HUB_TLS_KEY?{cert:readFileSync(process.env.HUB_TLS_CERT),key:readFileSync(process.env.HUB_TLS_KEY)}:undefined;
 if(!['127.0.0.1','::1'].includes(config.host)&&!tls)throw Error('LAN binding requires HUB_TLS_CERT and HUB_TLS_KEY. Alternatively use a trusted HTTPS reverse proxy with the hub on loopback.');
 const activation=config.activation&&{...config.activation,protect:windowsActivationProtector};
 const {app}=createHub(config.path,config.token,{tls,logger:true,empty:true,activation});
 const shutdown=()=>{void app.close().catch(error=>{console.error(error);process.exitCode=1;});};
 process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
 try{await app.listen({host:config.host,port:config.port});console.log(JSON.stringify({hub:`${tls?'https':'http'}://${config.host}:${config.port}`,database:config.path,adminTokenFile:config.tokenFile,lanAddresses:lanAddresses(),phone:'Use trusted HTTPS with LAN address or local DNS; never localhost',logs:'JSON on stdout/stderr'}));}
 catch(error){await app.close();throw error;}
}
void main().catch(error=>{console.error('Hub startup failed. Check database directory permissions, TLS files and whether HUB_PORT is already in use.',error);process.exitCode=1;});
