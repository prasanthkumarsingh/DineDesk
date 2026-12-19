import {spawn} from 'node:child_process';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
const root=resolve('artifacts/windows-desktop-check');
mkdirSync(root,{recursive:true});
const directory=mkdtempSync(join(root,process.argv.includes('--baseline')?'baseline-':'candidate-'));
mkdirSync(join(directory,'artifacts'),{recursive:true});
console.log('Isolated desktop test artifacts:',directory);
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;delete env.DINEDESK_DEV_URL;
const packaged=process.argv.includes('--packaged');
delete env.DINEDESK_ACTIVATION_SMOKE_PORT;
let fixture;
let previews=0, confirmations=0;
if(process.argv.includes('--activation')){
 const binding={restaurantId:randomUUID(),branchId:randomUUID(),restaurantName:'Restaurant B',branchName:'Beach Road'};
 fixture=createServer(async(req,res)=>{
  try{
   if(req.url==='/rest/v1/rpc/pos_subscription_status')return res.end(JSON.stringify({restaurantId:binding.restaurantId,status:'active',checkedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString()}));
   if(req.method!=='POST'||req.url!=='/rest/v1/rpc/pos_setup_exchange')return res.writeHead(404).end();
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const body=JSON.parse(Buffer.concat(chunks).toString());
   if(body.setup_code!=='a'.repeat(64))throw Error('Unexpected code');
   res.setHeader('content-type','application/json');
   if(!body.device_secret){
    if(confirmations)throw Error('Preview after confirmation');
    previews++;
    return res.end(JSON.stringify({...binding,expiresAt:new Date(Date.now()+900000).toISOString()}));
   }
   if(previews!==2||body.expected_restaurant!==binding.restaurantId||body.expected_branch!==binding.branchId)throw Error('Mismatched preview');
   confirmations++;
   res.end(JSON.stringify(binding));
  }catch{res.writeHead(400).end('{}');}
 });
 await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
 env.DINEDESK_ACTIVATION_SMOKE_PORT=String(fixture.address().port);
}
const executable=resolve(packaged?'release/win-unpacked/DineDesk POS.exe':'node_modules/electron/dist/electron.exe');
const child=spawn(executable,[...(packaged?[]:[resolve('.')]),'--smoke-test'],{env,cwd:directory,stdio:'inherit',windowsHide:true});
const timer=setTimeout(()=>{console.error('Timed out waiting for the isolated POS to exit.');child.kill();process.exitCode=1;},60000);
child.on('error',error=>{clearTimeout(timer);fixture?.close();console.error(error);process.exitCode=1;});
child.on('exit',(code,signal)=>{
 clearTimeout(timer);
 fixture?.close();
 const passed=code===0&&(!fixture||previews===2&&confirmations===1);
 if(!passed)console.error('Isolated POS did not complete:',{code,signal,...(fixture&&{previews,confirmations})});
 process.exitCode=passed?0:1;
});
