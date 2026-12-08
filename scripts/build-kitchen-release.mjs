import {spawnSync} from 'node:child_process';
import {openSync,closeSync,mkdirSync,writeFileSync} from 'node:fs';
mkdirSync('artifacts/kitchen',{recursive:true});
const log=openSync('artifacts/kitchen/package.log','w');
const result=spawnSync('cmd.exe',['/d','/s','/c','pnpm.cmd run package:win:unsigned'],{stdio:['ignore',log,log],windowsHide:true});
closeSync(log);writeFileSync('artifacts/kitchen/package-result.json',JSON.stringify({exitCode:result.status,error:result.error?.message,installed:false},null,2));
if(result.error)throw result.error;
if(result.status!==0)throw Error('Build failed; see artifacts/kitchen/package.log');
console.log('POS/hub build completed; no installation performed.');
