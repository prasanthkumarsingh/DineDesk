import {existsSync,mkdirSync,readFileSync,writeFileSync,copyFileSync,readdirSync,statSync,renameSync,utimesSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

export function inside(parent,child){const relative=path.relative(parent,child);return relative===''||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative));}
export function isCloudPath(directory,environment=process.env){
 return /[\\/]OneDrive(?: - [^\\/]+)?[\\/]/i.test(directory)||['OneDrive','OneDriveConsumer','OneDriveCommercial'].some(key=>environment[key]&&inside(path.resolve(environment[key]),path.resolve(directory)));
}
export function buildStagedAndroid({appDirectory,environment,args}){
 const source=path.resolve(appDirectory,'../..');
 const id=createHash('sha256').update(source.toLowerCase()).digest('hex').slice(0,8);
 const parent=path.resolve(environment.DINEDESK_ANDROID_BUILD_ROOT||path.join(environment.LOCALAPPDATA,'DDAndroid'));
 const target=path.join(parent,id);
 if(inside(source,target)||inside(target,source)||isCloudPath(target,environment))throw Error('Android build directory must be outside the repository and OneDrive. Set DINEDESK_ANDROID_BUILD_ROOT to an ordinary local directory.');
 const marker=path.join(target,'.dinedesk-build-source');
 if(existsSync(target)&&!existsSync(marker)&&readdirSync(target).length)throw Error(`Refusing to overwrite an unmanaged directory: ${target}`);
 if(existsSync(marker)&&readFileSync(marker,'utf8')!==source)throw Error('Android build directory belongs to a different source checkout');
 mkdirSync(target,{recursive:true});writeFileSync(marker,source);
 console.log(`OneDrive-safe Android build: ${target}`);
 // /MIR only operates on these managed generated subdirectories. Never on source.
 // /COPY:DT deliberately omits OneDrive reparse attributes; files are materialized.
 function mirror(relative,excluded=[]){
  const from=path.join(source,relative),to=path.join(target,relative);
  if(!inside(target,to)||to===target||!existsSync(marker))throw Error('Unsafe staging destination');
  const exclusions=excluded.flatMap(item=>[path.join(from,item),path.join(to,item)]);
  const result=spawnSync('robocopy.exe',[from,to,'/MIR','/COPY:DT','/DCOPY:T','/XJ','/MT:8','/R:1','/W:1','/NFL','/NDL','/NJH','/NJS','/NP','/XD',...exclusions,'.cxx','/XF','*.log','*.db','*.db-wal','*.db-shm','.env','.env.local'],{env:environment,stdio:'inherit',windowsHide:true});
  if(result.error||result.status===null||result.status>=8)throw Error(`Could not materialize Android build inputs (${relative}): ${result.error?.message||'robocopy exit '+result.status}`);
 }
 console.log('Refreshing native build inputs outside OneDrive (the first copy can take a few minutes).');
 mirror('node_modules',[
  '@react-native/gradle-plugin/.gradle','@react-native/gradle-plugin/build',
  ...['shared','shared-testutil','react-native-gradle-plugin','settings-plugin'].map(p=>'@react-native/gradle-plugin/'+p+'/build'),
  'expo-modules-autolinking/android/expo-gradle-plugin/.gradle',
  'expo-dev-launcher/expo-dev-launcher-gradle-plugin/build',
  'expo-modules-core/expo-module-gradle-plugin/build',
  ...['expo-autolinking-plugin','expo-autolinking-plugin-shared','expo-autolinking-settings-plugin'].map(p=>'expo-modules-autolinking/android/expo-gradle-plugin/'+p+'/build')
 ]);
 mirror('packages');
 mirror('apps/waiter-app',['android/.gradle','android/build','android/app/build','android/app/.cxx','android/.cxx','.expo','dist']);
 for(const file of ['package.json','pnpm-lock.yaml','pnpm-workspace.yaml','tsconfig.json','.npmrc'])if(existsSync(path.join(source,file)))copyFileSync(path.join(source,file),path.join(target,file));
 const variantIndex=args.indexOf('--variant'),variant=variantIndex>=0?args[variantIndex+1]:'debug';
 if(!['debug','release'].includes(variant))throw Error('Supported build variants: debug, release');
 const architectures=environment.DINEDESK_ANDROID_ARCHITECTURES||'x86_64,arm64-v8a';
 if(!architectures.split(',').every(a=>['x86','x86_64','armeabi-v7a','arm64-v8a'].includes(a)))throw Error('Invalid DINEDESK_ANDROID_ARCHITECTURES');
 const portIndex=args.indexOf('--port'),port=portIndex>=0?Number(args[portIndex+1]):8081;
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid Metro port');
 const android=path.join(target,'apps/waiter-app/android');
 // Repair generated native outputs left by an earlier failed attempt, before
 // Gradle fingerprints them. Read/write makes a new inode without cloud tags.
 const materialize=directory=>{
  if(!inside(target,directory))throw Error('Unsafe native output directory');
  if(!existsSync(directory))return;
  for(const entry of readdirSync(directory,{withFileTypes:true})){
   const file=path.join(directory,entry.name);
   if(entry.isDirectory())materialize(file);
   else if(entry.name.endsWith('.so')){const info=statSync(file),temporary=file+'.'+randomUUID()+'.tmp';writeFileSync(temporary,readFileSync(file),{flag:'wx'});utimesSync(temporary,info.atime,info.mtime);renameSync(temporary,file);}
  }
 };
 materialize(path.join(android,'app/build/intermediates/cxx'));
 const modules=path.join(target,'node_modules');
 for(const entry of readdirSync(modules,{withFileTypes:true})){
  if(!entry.isDirectory())continue;
  const packageRoot=path.join(modules,entry.name);
  if(entry.name.startsWith('@')){for(const child of readdirSync(packageRoot,{withFileTypes:true}))if(child.isDirectory())materialize(path.join(packageRoot,child.name,'android/build/intermediates/cxx'));}
  else materialize(path.join(packageRoot,'android/build/intermediates/cxx'));
 }
 const java=environment.JAVA_HOME?path.join(environment.JAVA_HOME,'bin/java.exe'):'java.exe';
 const result=spawnSync(java,['-Xmx64m','-Dorg.gradle.appname=gradlew','-jar',path.join(android,'gradle/wrapper/gradle-wrapper.jar'),variant==='release'?'app:assembleRelease':'app:assembleDebug','-x','lint','-x','test','--configure-on-demand','--build-cache','--init-script',path.join(target,'apps/waiter-app/scripts/materialize-native.gradle'),`-Ddinedesk.stagingRoot=${target}`,`-PreactNativeDevServerPort=${port}`,`-PreactNativeArchitectures=${architectures}`],{cwd:android,env:{...environment,NODE_ENV:variant==='release'?'production':'development'},stdio:'inherit',windowsHide:true});
 if(result.error||result.status!==0)throw Error(`Android Gradle build failed: ${result.error?.message||'exit '+result.status}. Native build directory: ${android}`);
 const relative=path.join('app/build/outputs/apk',variant,`app-${variant}.apk`);
 const apk=path.join(appDirectory,'android',relative);
 mkdirSync(path.dirname(apk),{recursive:true});copyFileSync(path.join(android,relative),apk);
 if(variant==='release'){
  const deliverable=path.join(source,'artifacts','DineDesk-Waiter.apk');
  mkdirSync(path.dirname(deliverable),{recursive:true});copyFileSync(apk,deliverable);
  console.log(`Standalone waiter APK (bundled app, no Metro required): ${deliverable}`);
 }
 console.log(`${variant} APK: ${apk}`);
 return apk;
}
