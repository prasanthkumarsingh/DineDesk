import {join,resolve,dirname} from 'node:path';
import {homedir,networkInterfaces} from 'node:os';
import {mkdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
export function hubConfig(){
 const installed=process.env.DINEDESK_INSTALLED==='1';
 const directory=installed?join(process.env.ProgramData||'C:\ProgramData','DineDesk','hub'):process.env.HUB_DATA_DIR||join(process.env.LOCALAPPDATA||join(homedir(),'.local','share'),'DineDesk','hub');
 mkdirSync(directory,{recursive:true});
 const settings: Record<string, unknown> = installed && existsSync(join(directory,'config.json'))
  ? JSON.parse(readFileSync(join(directory,'config.json'),'utf8').replace(/^\uFEFF/, '')) : {};
 for(const key of ['HUB_PAIRING_PORT','HUB_PUBLIC_URL','HUB_OPENSSL'])if(typeof settings[key]==='string')process.env[key]=settings[key];
 const path=resolve((!installed&&process.env.HUB_DB_PATH)||join(directory,'restaurant.db'));
 mkdirSync(dirname(path),{recursive:true});
 const tokenFile=join(directory,'admin-token');
 if((installed||!process.env.HUB_TOKEN)&&!existsSync(tokenFile))writeFileSync(tokenFile,randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'});
 const token=(!installed&&process.env.HUB_TOKEN)||readFileSync(tokenFile,'utf8').trim();
 const port=Number((!installed&&process.env.HUB_PORT)||4310);
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('HUB_PORT must be an integer from 1 to 65535');
 return {directory,path,token,tokenFile,port,host:(!installed&&process.env.HUB_HOST)||'127.0.0.1',
  activation: installed ? {
   url: typeof settings.POS_SETUP_URL === 'string' ? settings.POS_SETUP_URL : undefined,
   key: typeof settings.POS_SETUP_PUBLISHABLE_KEY === 'string' ? settings.POS_SETUP_PUBLISHABLE_KEY : undefined,
  } : process.env.POS_SETUP_URL ? {url:process.env.POS_SETUP_URL,key:process.env.POS_SETUP_PUBLISHABLE_KEY} : undefined};
}
export function lanAddresses(){return Object.values(networkInterfaces()).flatMap(rows=>(rows||[]).filter(a=>a.family==='IPv4'&&!a.internal).map(a=>a.address));}
