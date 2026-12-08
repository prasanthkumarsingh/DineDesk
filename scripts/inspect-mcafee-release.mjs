// Static inspection only. Never launches an installer, extracted EXE, service or app.
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync,mkdirSync,readdirSync,existsSync,statSync} from 'node:fs';
import {resolve,join,basename,relative} from 'node:path';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url),zip=require('7zip-bin').path7za,asar=require('@electron/asar');
const root=resolve('artifacts/mcafee-review',new Date().toISOString().replace(/[:.]/g,'-'));mkdirSync(root,{recursive:true});
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
function pe(path){const b=readFileSync(path),p=b.readUInt32LE(0x3c);assert.equal(b.toString('ascii',p,p+4),'PE\u0000\u0000');const machine=b.readUInt16LE(p+4),optional=p+24,magic=b.readUInt16LE(optional),dirs=optional+(magic===0x20b?112:96),clrRVA=b.readUInt32LE(dirs+14*8),sections=b.readUInt16LE(p+6),sectionStart=optional+b.readUInt16LE(p+20);const offset=rva=>{for(let i=0;i<sections;i++){const s=sectionStart+i*40,va=b.readUInt32LE(s+12),size=Math.max(b.readUInt32LE(s+8),b.readUInt32LE(s+16));if(rva>=va&&rva<va+size)return rva-va+b.readUInt32LE(s+20);}throw Error('Unmapped RVA');};const flags=clrRVA?b.readUInt32LE(offset(clrRVA)+16):null;return {machine:'0x'+machine.toString(16),PE:magic===0x20b?'PE32+':'PE32',managed:!!clrRVA,CLRFlags:flags,ILOnly:flags!==null?!!(flags&1):null,requires32Bit:flags!==null?!!(flags&2):null,prefers32Bit:flags!==null?!!(flags&0x20000):null,certificateTableBytes:b.readUInt32LE(dirs+4*8+4)};}
const files=dir=>readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(dir,e.name)):[join(dir,e.name)]);
const inventory=readdirSync('release').filter(n=>/^DineDesk POS Setup .*\.exe$/.test(n)).map(name=>{const path=resolve('release',name),sidecar=path+'.sha256',sha256=hash(path);return {path,bytes:statSync(path).size,sha256,sidecar:existsSync(sidecar)?readFileSync(sidecar,'utf8').trim():null,sidecarMatches:existsSync(sidecar)?readFileSync(sidecar,'utf8').trim().split(/\s+/)[0].toLowerCase()===sha256:null};});
const releases=[];const metadataPaths=[];
for(const version of ['0.2.12','0.2.13']){
 const installer=resolve('release',`DineDesk POS Setup ${version}.exe`),before=hash(installer),dir=join(root,version);mkdirSync(dir);
 execFileSync(zip,['x',installer,'-o'+dir,'-y'],{windowsHide:true,stdio:'pipe'});
 const archives=files(dir).filter(p=>p.endsWith('.7z'));assert(archives.length<=1,'Unexpected multiple application archives');
 const application=archives.length?join(dir,'application'):dir;if(archives.length){mkdirSync(application);execFileSync(zip,['x',archives[0],'-o'+application,'-y'],{windowsHide:true,stdio:'pipe'});}
 const all=files(application),one=name=>{const f=all.filter(p=>basename(p)===name);assert.equal(f.length,1,name);return f[0];};
 const hub=one('DineDeskHub.exe'),runtime=one('node.exe'),bundle=one('hub.cjs'),archive=one('app.asar'),pkg=JSON.parse(asar.extractFile(archive,'package.json').toString());
 const manifests=all.filter(p=>/-build\.json$/.test(p)).map(p=>({path:p,sha256:hash(p),body:JSON.parse(readFileSync(p,'utf8'))}));
 const comparisons=manifests.map(m=>({manifest:basename(m.path),version:m.body.version,builtAt:m.body.builtAt,entries:Object.entries(m.body.hashes||{}).map(([path,expected])=>({path,expected,current:existsSync(path)?hash(path):null,matchesCurrent:existsSync(path)?hash(path)===expected:null,embedded:path==='dist-hub/hub.cjs'?hash(bundle):null}))}));
 const previousDir=resolve('artifacts',`printing-installer-inspection-${version}`),priorResult=existsSync(join(previousDir,'result.json'))?JSON.parse(readFileSync(join(previousDir,'result.json'),'utf8')):null;
 const previousHubs=existsSync(previousDir)?files(previousDir).filter(p=>basename(p)==='DineDeskHub.exe').map(path=>({path,sha256:hash(path),matchesExtracted:hash(path)===hash(hub)})):[];
 const packaged=resolve('release/win-unpacked/resources/hub/DineDeskHub.exe'),buildOutput=resolve('dist-hub/DineDeskHub.exe');
 const hubFiles=all.filter(p=>p.includes('resources')&&p.includes('hub')).map(path=>({path:relative(application,path).replaceAll('\\','/'),bytes:statSync(path).size,sha256:hash(path)}));
 releases.push({version,packageVersion:pkg.version,installer,installerSHA256:before,hub,hubSHA256:hash(hub),hubPE:pe(hub),bundleSHA256:hash(bundle),runtimeSHA256:hash(runtime),runtimeVersion:readFileSync(one('runtime-version.txt'),'utf8').trim(),hubFiles,comparisons,previousResult:priorResult,previousResultInstallerMatch:priorResult?priorResult.sha256===before:null,previousHubs,buildOutput:{path:buildOutput,sha256:hash(buildOutput),matches:hash(buildOutput)===hash(hub)},packagingOutput:{path:packaged,sha256:hash(packaged),matches:hash(packaged)===hash(hub)}});
 metadataPaths.push(installer,hub,runtime);assert.equal(hash(installer),before,'Original installer changed');
}
const compiler=join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');metadataPaths.push(compiler);writeFileSync(join(root,'metadata-paths.json'),JSON.stringify(metadataPaths));
const ps=resolve('scripts/inspect-release-metadata.ps1');
// Same-named managed assemblies must use separate reflection-only AppDomains/processes.
const groups=[metadataPaths.filter(p=>basename(p)!=='DineDeskHub.exe'),...metadataPaths.filter(p=>basename(p)==='DineDeskHub.exe').map(p=>[p])];
const metadata=groups.flatMap((paths,index)=>{const input=join(root,'metadata-group-'+index+'.json');writeFileSync(input,JSON.stringify(paths));return JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',ps,'-PathsFile',input],{encoding:'utf8',stdio:['pipe','pipe','pipe'],windowsHide:true,maxBuffer:4*1024*1024}));});
// Check preservation of every original installer, not only the two extracted candidates.
for(const file of inventory)assert.equal(hash(file.path),file.sha256);
const result={createdAt:new Date().toISOString(),inspection:'static extraction, hashing, PE file metadata and Authenticode only; no suspect executable run',affectedLaptopInstaller:'unconfirmed; screenshot filename suggests 0.2.12 but no laptop hash received',detection:'Real Protect-LS!73986e4058b5',affectedPath:'C:\\Program Files\\DineDesk POS\\resources\\hub\\DineDeskHub.exe',inventory,releases,metadata:metadata.map(m=>({...m,sha256:hash(m.path)})),originalInstallersUnchanged:true,extractor:{path:zip,sha256:hash(zip)},sourceFiles:['scripts/build-hub.ts','scripts/build-kitchen-release.mjs','installer/HubService.cs','installer/service.ps1','installer/installer.nsh','package.json','pnpm-lock.yaml'].map(path=>({path,sha256:hash(path)}))};
writeFileSync(join(root,'inspection.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({evidence:root,releases:releases.map(r=>({version:r.version,installerSHA256:r.installerSHA256,hubSHA256:r.hubSHA256,previousResultInstallerMatch:r.previousResultInstallerMatch,buildOutputMatch:r.buildOutput.matches,packagingOutputMatch:r.packagingOutput.matches})),metadata},null,2));
