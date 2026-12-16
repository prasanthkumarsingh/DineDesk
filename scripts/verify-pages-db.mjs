import {createRequire} from 'node:module';
import {readFileSync,readdirSync} from 'node:fs';
const {PGlite}=createRequire(new URL('../artifacts/recovery-tools/test.js',import.meta.url))('@electric-sql/pglite');
const db=new PGlite();
await db.exec(readFileSync('scripts/postgres-test-bootstrap.sql','utf8'));
for(const dir of ['migrations','tests']){
 for(const file of readdirSync('supabase/'+dir).filter(f=>f.endsWith('.sql')).sort()){
 try{await db.exec(readFileSync('supabase/'+dir+'/'+file,'utf8').replace(/^\\set ON_ERROR_STOP on/m,''));console.log('PASS',file)}
 catch(e){console.error(file,e.message,e.where);process.exitCode=1;if(dir==='migrations')process.exit(1);await db.exec('rollback')}
 }
}
await db.close();
