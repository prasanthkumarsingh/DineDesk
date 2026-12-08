import {existsSync,readdirSync} from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {isCloudPath,buildStagedAndroid} from './native-build.mjs';

const require=createRequire(import.meta.url);
const appDirectory=fileURLToPath(new URL('../',import.meta.url));
const environment={...process.env};
const windows=process.platform==='win32';
const javaName=windows?'java.exe':'java';
function javaVersion(executable){
 const result=spawnSync(executable,['-version'],{encoding:'utf8',windowsHide:true});
 const major=Number(`${result.stderr||''}\n${result.stdout||''}`.match(/version "(?:1\.)?(\d+)/)?.[1]);
 return result.status===0&&major>=17&&major<=24?major:undefined;
}
const candidates=[environment.JAVA_HOME];
if(windows){
 for(const root of [path.join(environment.ProgramFiles||'C:/Program Files','Microsoft'),path.join(environment.ProgramFiles||'C:/Program Files','Eclipse Adoptium'),path.join(environment.ProgramFiles||'C:/Program Files','Java'),path.join(homedir(),'.jdks')]){
  try{candidates.push(...readdirSync(root,{withFileTypes:true}).filter(entry=>entry.isDirectory()&&/^(jdk|temurin|ms|openjdk)[-_]?17[.\-_]/i.test(entry.name)).map(entry=>path.join(root,entry.name)));}catch{/* Optional JDK installation directory. */}
 }
}
const javaHome=candidates.find(candidate=>candidate&&existsSync(path.join(candidate,'bin',javaName))&&javaVersion(path.join(candidate,'bin',javaName)));
if(javaHome){
 environment.JAVA_HOME=javaHome;
 const pathKey=Object.keys(environment).find(key=>key.toLowerCase()==='path')||'PATH';
 environment[pathKey]=path.join(javaHome,'bin')+path.delimiter+(environment[pathKey]||'');
 console.log(`Android build Java: ${javaHome}`);
}else if(!javaVersion(javaName)){
 console.error('Java 17 is required. Install Microsoft OpenJDK 17, or set JAVA_HOME to its installation directory (without \\bin).');
 process.exit(1);
}
if(windows&&!environment.ANDROID_HOME){
 const sdk=path.join(environment.LOCALAPPDATA||path.join(homedir(),'AppData','Local'),'Android','Sdk');
 if(existsSync(path.join(sdk,'platform-tools','adb.exe')))environment.ANDROID_HOME=sdk;
}
const args=process.argv.slice(2);
if(args.includes('--check')){
 console.log(`Android SDK: ${environment.ANDROID_HOME||environment.ANDROID_SDK_ROOT||'Expo default discovery'}`);
 console.log(`Native build: ${windows&&isCloudPath(appDirectory,environment)?'generated copy outside OneDrive (original source retained)':'in the current checkout'}`);
 process.exit(0);
}
const buildOnly=args.includes('--build-only');
if(buildOnly)args.splice(args.indexOf('--build-only'),1);
if(windows&&isCloudPath(appDirectory,environment)&&!args.includes('--binary')){
 try{const apk=buildStagedAndroid({appDirectory,environment,args});if(buildOnly)process.exit(0);args.push('--binary',apk);}catch(error){console.error(error.message);process.exit(1);}
}else if(buildOnly){console.error('--build-only currently supports the Windows OneDrive staging path.');process.exit(1);}
// Expo can open an installed APK while the emulator display remains asleep.
// Prepare the single connected emulator without changing a physical phone.
const sdkDirectory=environment.ANDROID_HOME||environment.ANDROID_SDK_ROOT;
const adb=sdkDirectory?path.join(sdkDirectory,'platform-tools',windows?'adb.exe':'adb'):undefined;
if(adb&&existsSync(adb)){
 const listing=spawnSync(adb,['devices'],{env:environment,encoding:'utf8',windowsHide:true});
 const devices=(listing.stdout||'').split(/\r?\n/).map(line=>line.match(/^(\S+)\s+device\b/)?.[1]).filter(Boolean);
 if(devices.length===1&&devices[0].startsWith('emulator-')){
  const portIndex=args.indexOf('--port');
  const port=Number(portIndex>=0?args[portIndex+1]:args.find(a=>a.startsWith('--port='))?.slice(7)||8081);
  if(!Number.isInteger(port)||port<1||port>65535){console.error('Invalid Metro port');process.exit(1);}
  console.log(`Preparing ${devices[0]}: wake display and connect Metro on port ${port}.`);
  for(const command of [['shell','input','keyevent','KEYCODE_WAKEUP'],['shell','wm','dismiss-keyguard'],['reverse',`tcp:${port}`,`tcp:${port}`]]){
   const prepared=spawnSync(adb,['-s',devices[0],...command],{env:environment,encoding:'utf8',windowsHide:true});
   if(prepared.error||prepared.status!==0){console.error(`Emulator preparation failed: ${prepared.error?.message||prepared.stderr||prepared.stdout}`);process.exit(1);}
  }
  environment.REACT_NATIVE_PACKAGER_HOSTNAME??='127.0.0.1';
  // Windows may resolve localhost to ::1 while adb reverse reaches IPv4.
  // Keep Metro on loopback and preserve an explicitly requested DNS order.
  if(windows&&!environment.NODE_OPTIONS?.includes('--dns-result-order'))environment.NODE_OPTIONS=((environment.NODE_OPTIONS||'')+' --dns-result-order=ipv4first').trim();
 }
}
const result=spawnSync(process.execPath,[require.resolve('expo/bin/cli'),'run:android',...args],{cwd:appDirectory,env:environment,stdio:'inherit'});
if(result.error)console.error(result.error.message);
process.exit(result.status??1);
