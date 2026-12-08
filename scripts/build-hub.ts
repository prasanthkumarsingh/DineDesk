import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {mkdir,copyFile,rm,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {parseEnv} from 'node:util';
import {version} from '../package.json';
if(process.platform!=='win32'||process.arch!=='x64'||process.version!=='v24.15.0')throw Error('Build on Windows x64 with Node.js 24.15.0 (this runtime is bundled).');
await mkdir('dist-hub',{recursive:true});
const setupDefaultsPath = 'dist-hub/dinedesk-dev-setup.json';
await rm(setupDefaultsPath,{force:true});
if (process.argv.includes('--dinedesk-dev')) {
 const {VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key} =
  parseEnv(await readFile('apps/company-admin/.env.local','utf8'));
 const endpoint = URL.canParse(url ?? '') ? new URL(url!) : undefined;
 if (!endpoint || endpoint.protocol !== 'https:' || endpoint.href !== endpoint.origin + '/') {
  throw Error('Company Admin must specify an HTTPS Supabase origin.');
 }
 let legacyRole: unknown;
 if (key && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) {
  try { legacyRole = JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString()).role; } catch {}
 }
 if (!key || (!/^sb_publishable_[\w-]+$/.test(key) && legacyRole !== 'anon')) {
  throw Error('Company Admin must specify a Supabase publishable or legacy anon key.');
 }
 await writeFile(setupDefaultsPath,JSON.stringify({POS_SETUP_URL:url,POS_SETUP_PUBLISHABLE_KEY:key}));
}
await build({entryPoints:['services/outlet-hub/src/main.ts'],outfile:'dist-hub/hub.cjs',bundle:true,platform:'node',target:'node24',format:'cjs'});
await build({entryPoints:['scripts/hub-data.ts'],outfile:'dist-hub/hub-data.cjs',bundle:true,platform:'node',target:'node24',format:'cjs'});
await build({entryPoints:['scripts/adopt-hub.ts'],outfile:'dist-hub/adopt-hub.cjs',bundle:true,platform:'node',target:'node24',format:'cjs'});
await copyFile(process.execPath,'dist-hub/node.exe');
await copyFile('installer/service.ps1','dist-hub/service.ps1');
await copyFile('installer/uninstall-data.ps1','dist-hub/uninstall-data.ps1');
await copyFile('scripts/reconcile-branch.mjs','dist-hub/reconcile-branch.mjs');
execFileSync(join(process.env.WINDIR!,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),['/nologo','/platform:x64','/target:winexe','/reference:System.ServiceProcess.dll','/out:'+resolve('dist-hub/DineDeskHub.exe'),resolve('installer/HubService.cs')],{stdio:'inherit'});
await copyFile('scripts/collect-hub-startup.ps1','dist-hub/collect-hub-startup.ps1');
await copyFile('scripts/check-branch-floor.ps1','dist-hub/check-branch-floor.ps1');
await writeFile('dist-hub/runtime-version.txt',process.version+' Windows x64\n');

const inputs=['package.json','packages/printer-adapters/src/windows.ts','packages/printer-adapters/src/index.ts','services/outlet-hub/src/printing.ts','services/outlet-hub/src/server.ts','packages/domain/src/index.ts','packages/contracts/src/index.ts','packages/db-sqlite/src/index.ts','packages/db-sqlite/src/schema.ts','apps/pos-desktop/src/App.tsx','apps/pos-desktop/src/PrinterSettings.tsx','apps/pos-desktop/electron/main.ts','apps/pos-desktop/electron/preload.cjs','installer/service.ps1','installer/uninstall-data.ps1','installer/installer.nsh','installer/HubService.cs','dist-hub/hub.cjs','dist-electron/main.cjs','dist-electron/preload.cjs'];
const hashes=Object.fromEntries(await Promise.all(inputs.map(async path=>[path,createHash('sha256').update(await readFile(path)).digest('hex')])));
await writeFile('dist-hub/printing-build.json',JSON.stringify({version,builtAt:new Date().toISOString(),implementation:'windows-queue-gdi-v1',physicalPaperVerified:false,hashes},null,2));

const staffInputs=['services/outlet-hub/src/staff-control.ts','services/outlet-hub/src/auth.ts','packages/db-sqlite/src/staff-policy.ts','apps/pos-desktop/src/Approvals.tsx','apps/pos-desktop/src/OtherExceptions.tsx','supabase/migrations/202611200003_staff_policy.sql','supabase/migrations/202611200004_dynamic_branch_configuration.sql','packages/contracts/src/branch-config.ts','apps/company-admin/src/BranchBusinessSettings.tsx','apps/waiter-app/src/provider.tsx',...inputs];
const staffHashes=Object.fromEntries(await Promise.all(staffInputs.map(async path=>[path,createHash('sha256').update(await readFile(path)).digest('hex')])));
await writeFile('dist-hub/staff-policy-build.json',JSON.stringify({version,builtAt:new Date().toISOString(),schema:'staff-policy-v1',hostedSupabaseVerified:false,physicalPaperVerified:false,hashes:staffHashes},null,2));
const syncInputs=['packages/db-sqlite/src/business-sync.ts','services/outlet-hub/src/business-sync.ts','packages/domain/src/business-reconciliation.ts','apps/pos-desktop/src/CloudDelivery.tsx','apps/company-admin/src/BusinessDelivery.tsx','scripts/reconcile-branch.mjs','supabase/migrations/202611210001_branch_business_delivery.sql',...staffInputs];
await writeFile('dist-hub/offline-sync-build.json',JSON.stringify({version,builtAt:new Date().toISOString(),schemaVersion:1,hashes:Object.fromEntries(await Promise.all(syncInputs.map(async path=>[path,createHash('sha256').update(await readFile(path)).digest('hex')]))),physicalPaperVerified:false,androidRuntimeVerified:false},null,2));
const kitchenInputs=['services/outlet-hub/src/kitchen.ts','services/outlet-hub/src/kitchen-page.ts','services/outlet-hub/src/local-https.ts','services/outlet-hub/src/activation.ts','packages/contracts/src/waiter.ts','packages/domain/src/waiter.ts','apps/pos-desktop/src/ConnectKitchen.tsx','apps/pos-desktop/src/ConnectWaiter.tsx',...inputs];
await writeFile('dist-hub/kitchen-build.json',JSON.stringify({version,builtAt:new Date().toISOString(),hashes:Object.fromEntries(await Promise.all(kitchenInputs.map(async path=>[path,createHash('sha256').update(await readFile(path)).digest('hex')]))),physicalTabletVerified:false,physicalPaperVerified:false},null,2));
