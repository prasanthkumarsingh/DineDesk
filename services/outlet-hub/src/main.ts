import {createHub} from './server';
const token=process.env.HUB_TOKEN;if(!token)throw new Error('Set HUB_TOKEN to a random secret for standalone hub access. Electron generates its own token.');
const {app}=createHub(process.env.HUB_DB_PATH||'./dinedesk.db',token);
app.listen({host:'127.0.0.1',port:Number(process.env.HUB_PORT||4310)}).then(()=>console.log('DineDesk hub listening on loopback. LAN device pairing is pending.')).catch(error=>{console.error(error);process.exitCode=1;});
