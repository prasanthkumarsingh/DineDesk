import {execFileSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {resolve} from 'node:path';
// Deliberately loopback-only, disposable names; cannot target hosted or live data.
const psql=resolve('artifacts/postgres-runtime/pgsql/bin/psql.exe'),database='dinedesk_sync_preview_'+Date.now()+'_test';
const args=['-h','127.0.0.1','-p','55539','-U','postgres','-X','-v','ON_ERROR_STOP=1'];
const run=(db,...commands)=>execFileSync(psql,[...args,'-d',db,...commands],{encoding:'utf8',windowsHide:true});
run('postgres','-c','CREATE DATABASE '+database);
run(database,'-f','scripts/postgres-test-bootstrap.sql');
const migration='202611210001_branch_business_delivery.sql';
for(const file of readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')&&f<migration).sort())run(database,'-f','supabase/migrations/'+file);
run(database,'-c','BEGIN','-f','supabase/migrations/'+migration,'-c','ROLLBACK');
if(run(database,'-At','-c',"select count(*) from information_schema.tables where table_schema='public' and table_name='branch_business_records'").trim()!=='0')throw Error('Preview rollback failed');
console.log(JSON.stringify({database,migration,result:'Validated then rolled back; reporting tables absent',hostedChanges:false},null,2));
