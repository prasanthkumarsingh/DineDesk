import {spawn} from 'node:child_process';
import {existsSync,statSync} from 'node:fs';
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;delete env.DINEDESK_DEV_URL;
const child=spawn('node_modules/electron/dist/electron.exe',['.','--smoke-test'],{env,stdio:'inherit'});
const timeout=setTimeout(()=>{child.kill();console.error('Electron smoke timed out');process.exitCode=1;},45000);
child.on('exit',code=>{clearTimeout(timeout);const images=['tables-desktop','order-desktop','order-tablet'];const complete=images.every(name=>existsSync(`artifacts/${name}.png`)&&statSync(`artifacts/${name}.png`).size>1000);console.log('Electron exit:',code,'Screenshots:',complete);process.exitCode=code===0&&complete?0:1;});
