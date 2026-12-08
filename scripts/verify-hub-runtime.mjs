import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {resolve,join} from 'node:path';
import {mkdirSync,readFileSync,appendFileSync} from 'node:fs';
const root=resolve('artifacts/windows-desktop-check/runtime');mkdirSync(root,{recursive:true});
const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
const env={...process.env,DINEDESK_INSTALLED:'0',HUB_DATA_DIR:root,HUB_PORT:String(port),HUB_HOST:'127.0.0.1'};for(const name of ['HUB_DB_PATH','HUB_TOKEN','HUB_TLS_CERT','HUB_TLS_KEY','HUB_PUBLIC_URL','HUB_STAFF_PINS'])delete env[name];
let hub;
function start(){hub=spawn(resolve('release/win-unpacked/resources/hub/node.exe'),[resolve('release/win-unpacked/resources/hub/hub.cjs')],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});for(const stream of [hub.stdout,hub.stderr])stream.on('data',b=>appendFileSync(join(root,'process.log'),b));}
async function stop(){if(!hub||hub.exitCode!==null)return;const ended=new Promise(r=>hub.once('exit',r));hub.kill('SIGKILL');await ended;}
let session='';
async function request(path,body){const token=readFileSync(join(root,'admin-token'),'utf8').trim();const result=await fetch(`http://127.0.0.1:${port}`+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,'content-type':'application/json','x-staff-session':session},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(1000)});const data=await result.json();if(!result.ok)throw Error(JSON.stringify(data));return data;}
async function ready(){const deadline=Date.now()+15000;while(Date.now()<deadline){try{if((await request('/health')).ok)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw Error('Bundled hub did not start; check '+join(root,'process.log'));}
try{start();await ready();session=(await request('/v1/staff/login',{staff:'Manager',pin:'2468'})).session;let state=await request('/v1/state');if(!state.shifts.some(s=>!s.closed))state=await request('/v1/commands',{id:crypto.randomUUID(),revision:state.revision,type:'shiftOpen',payload:{opening:12345}});const saved=JSON.stringify(state.shifts);await stop();start();await ready();if(JSON.stringify((await request('/v1/state')).shifts)!==saved)throw Error('Committed records were not preserved');console.log('BUNDLED_RUNTIME_PASS: starts without external Node, health, authenticated command, forced termination/restart, committed record preservation');}finally{await stop();}
