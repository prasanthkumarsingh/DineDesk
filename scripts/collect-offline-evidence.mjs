import {readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {basename} from 'node:path';
import {strict as assert} from 'node:assert';
const read=path=>JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
const release=read('artifacts/offline-sync/release.json'),tests=read('artifacts/offline-sync/vitest.json'),pg=read('artifacts/dynamic-config/postgres-results.json'),binary=read('artifacts/dynamic-config/binary-result.json');
assert(tests.success);assert(pg.tests.every(t=>t.result==='passed'));
for(const artifact of release.artifacts){const tested=binary.artifacts.find(a=>basename(a.path)===artifact.file);assert.equal(tested?.sha256,artifact.sha256,'Runtime evidence belongs to a different binary');}
assert(binary.noBuildOrInstallBetweenCases);assert(binary.desktopRendererRuntime);assert.equal(binary.results.offlineSync.result,'passed');
for(const fault of ['before','rollback','after'])assert(binary.faultEvidence.some(f=>f.fault===fault&&f.records>0),'Missing nonempty batch fault: '+fault);
const report=binary.results.offlineSync.report;
assert.deepEqual(report.missingInCloud,[]);assert.deepEqual(report.missingLocally,[]);assert.deepEqual(report.mismatched,[]);assert.deepEqual(report.localTotals,report.cloudTotals);assert.equal(report.localTotals.discount,8000);
assert(report.olderBackupRecovery.cloudFinancialRecordsUnchanged);assert(report.olderBackupRecovery.missingLocally.length>0);assert(report.olderBackupRecovery.requiresRepair);
copyFileSync('artifacts/dynamic-config/binary-result.json','artifacts/offline-sync/packaged-result.json');copyFileSync('artifacts/dynamic-config/postgres-results.json','artifacts/offline-sync/postgres-results.json');
const evidence={verifiedAt:new Date().toISOString(),unitAndIntegration:{tests:tests.numPassedTests,files:tests.testResults.length,failed:tests.numFailedTests},postgres:{engine:pg.engine,tests:pg.tests,scope:'Real disposable PostgreSQL functions, transactions and RLS; minimal auth/storage contracts, not hosted GoTrue/PostgREST'},packaged:{version:binary.version,artifacts:binary.artifacts,unchangedBetweenCases:true,localCount:report.localCount,cloudCount:report.cloudCount,totals:report.localTotals,faultEvidence:binary.faultEvidence,olderBackupRecovery:report.olderBackupRecovery},pending:{installedWindowsService:true,physicalAndroid:true,androidEmulator:'No attached device/emulator available',hostedAuthPostgREST:true,physicalPaper:true,realProviderPaymentOrRefund:true,representativePilotLoad:true},liveDataChanged:false,hostedMigrationsPushed:false};
writeFileSync('artifacts/offline-sync/verification.json',JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));
