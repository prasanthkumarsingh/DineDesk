import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {basename,join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
const require=createRequire(import.meta.url);
const zip=require('7zip-bin').path7za;
const {version}=require('../package.json');
const installer=resolve('release',`DineDesk POS Setup ${version}.exe`);
const root=resolve(`artifacts/printing-installer-inspection-${version}`);mkdirSync(root,{recursive:true});
execFileSync(zip,['x',installer,'-o'+root,'-y'],{windowsHide:true,stdio:'pipe'});
function find(root,predicate){return readdirSync(root,{withFileTypes:true}).flatMap(entry=>{const p=join(root,entry.name);return entry.isDirectory()?find(p,predicate):predicate(p)?[p]:[];});}
const archives=find(root,p=>p.endsWith('.7z'));
if(archives.length>1)throw Error('Unexpected application archives: '+JSON.stringify(archives));
const application=archives.length?join(root,'application'):root;if(archives.length){mkdirSync(application,{recursive:true});execFileSync(zip,['x',archives[0],'-o'+application,'-y'],{windowsHide:true,stdio:'pipe'});}
const hub=find(application,p=>basename(p)==='hub.cjs')[0],manifestPath=find(application,p=>p.endsWith('printing-build.json'))[0],asarPath=find(application,p=>p.endsWith('app.asar'))[0];
if(!hub||!manifestPath||!asarPath)throw Error('Missing packaged implementation or fingerprint manifest');
const manifest=JSON.parse(readFileSync(manifestPath));
const hash=value=>createHash('sha256').update(value).digest('hex');
for(const [path,expected] of Object.entries(manifest.hashes))if(hash(readFileSync(path))!==expected)throw Error('Source/build mismatch: '+path);
if(hash(readFileSync(hub))!==manifest.hashes['dist-hub/hub.cjs'])throw Error('Installer hub differs from fingerprint');
const service=find(application,p=>basename(p)==='service.ps1')[0];if(!service||hash(readFileSync(service))!==manifest.hashes['installer/service.ps1'])throw Error('Embedded service setup differs from fixed source');
const source=readFileSync(hub,'utf8');for(const marker of ['System.Drawing.Printing.PrintDocument','WindowsQueues','delivery-unknown','printingMode'])if(!source.includes(marker))throw Error('Missing hardware marker: '+marker);
const asar=require('@electron/asar');const pkg=JSON.parse(asar.extractFile(asarPath,'package.json').toString());if(pkg.version!==version || manifest.version!==version)throw Error('Wrong app version');
for(const path of ['dist-electron/main.cjs','dist-electron/preload.cjs'])if(hash(asar.extractFile(asarPath,path))!==manifest.hashes[path])throw Error('Installer Electron mismatch: '+path);
for(const path of find('dist',()=>true)){
 if(hash(asar.extractFile(asarPath,path))!==hash(readFileSync(path)))throw Error('Installer renderer mismatch: '+path);
}
const serviceHost=find(application,p=>basename(p)==='DineDeskHub.exe')[0];
if(!serviceHost||hash(readFileSync(serviceHost))!==hash(readFileSync('dist-hub/DineDeskHub.exe')))throw Error('Installer service host differs from local build');
const files=asar.listPackage(asarPath);const frontend=files.filter(p=>p.includes('assets')&&p.endsWith('.js'));if(!frontend.some(p=>asar.extractFile(asarPath,p.slice(1)).toString().includes('Printer Settings')))throw Error('Printer Settings missing from installed renderer');
if(!source.includes('pos_setup_exchange')||!source.includes('ProtectedData')||
 !asar.extractFile(asarPath,'dist-electron/preload.cjs').toString().includes('pos:activation')||
 !frontend.some(p=>asar.extractFile(asarPath,p.slice(1)).toString().includes('Activate this PC')))throw Error('Branch activation missing from installed files');
const checksum=hash(readFileSync(installer));writeFileSync(installer+'.sha256',checksum+'  '+basename(installer)+'\n');
const result={version:pkg.version,implementation:manifest.implementation,installer,sha256:checksum,embeddedHubMatchesSource:true,embeddedElectronMatchesSource:true,embeddedRendererMatchesBuild:true,embeddedServiceHostMatchesBuild:true,printerSettingsInRenderer:true,physicalPaperVerified:false};writeFileSync(join(root,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
