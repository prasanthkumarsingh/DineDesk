import {execFileSync} from 'node:child_process';
import {readdirSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
const psql=resolve(process.env.DINEDESK_TEST_PSQL||'artifacts/postgres-runtime/pgsql/bin/psql.exe');
const database=process.env.DINEDESK_TEST_DATABASE||'dinedesk_dynamic_'+Date.now()+'_test';
if(!/^dinedesk_[a-z0-9_]+_test$/.test(database))throw Error('Use a disposable dinedesk_*_test database');
const common=['-h','127.0.0.1','-p',process.env.DINEDESK_TEST_PG_PORT||'55539','-U','postgres','-X','-v','ON_ERROR_STOP=1'];
const run=(db,args)=>execFileSync(psql,[...common,'-d',db,...args],{encoding:'utf8',windowsHide:true});
run('postgres',['-c','CREATE DATABASE '+database]);
run(database,['-f','scripts/postgres-test-bootstrap.sql']);
const migrations=readdirSync('supabase/migrations').filter(p=>p.endsWith('.sql')).sort();
for(const migration of migrations){if(migration==='202611200004_dynamic_branch_configuration.sql')run(database,['-f','scripts/postgres-upgrade-fixture.sql']);run(database,['-f',join('supabase/migrations',migration)]);}
run(database,['-f','scripts/postgres-upgrade-assert.sql']);
const tests=readdirSync('supabase/tests').filter(p=>p.endsWith('.sql')).sort(),results=[];
for(const test of tests){try{run(database,['-f',join('supabase/tests',test)]);results.push({test,result:'passed'});}catch(e){results.push({test,result:'failed',error:String(e.stderr||e.message)});}}
mkdirSync('artifacts/dynamic-config',{recursive:true});writeFileSync('artifacts/dynamic-config/postgres-results.json',JSON.stringify({database,upgradePreservation:'passed: version 7 to 8, explicit grants and cap preserved; acknowledgement remains version 7',engine:run(database,['-At','-c','select version()']).trim(),migrations,tests:results,platform:'stock PostgreSQL with minimal auth.uid/users/storage contracts; not hosted Supabase or GoTrue'},null,2));console.log(JSON.stringify(results,null,2));if(results.some(r=>r.result==='failed'))process.exitCode=1;
