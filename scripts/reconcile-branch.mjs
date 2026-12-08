// Read only: obtains a short-lived local staff session, then compares reporting records.
import {readFileSync} from 'node:fs';
const [date,tokenFile,address='http://127.0.0.1:4310']=process.argv.slice(2);
if(!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||!tokenFile||!process.env.DINEDESK_STAFF_ID||!process.env.DINEDESK_STAFF_PIN)throw Error('Usage: node scripts/reconcile-branch.mjs YYYY-MM-DD ADMIN_TOKEN_FILE [HUB_URL]; set DINEDESK_STAFF_ID and DINEDESK_STAFF_PIN for a reporting-authorized personal account.');
const url=new URL(address);if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('Run reconciliation on the branch PC using loopback');
const headers={'content-type':'application/json',authorization:'Bearer '+readFileSync(tokenFile,'utf8').trim()};
async function request(path,body){const r=await fetch(new URL(path,url),{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(60000)});const data=await r.json();if(!r.ok)throw Error(data.error||'Reconciliation unavailable');return data;}
const session=await request('/v1/staff/login',{staff:process.env.DINEDESK_STAFF_ID,pin:process.env.DINEDESK_STAFF_PIN});headers['x-staff-session']=session.session;
try{const result=await request('/v1/sync/reconcile?date='+date);console.log(JSON.stringify(result,null,2));if(result.missingInCloud.length||result.missingLocally.length||result.mismatched.length||result.duplicates.local||result.duplicates.cloud||result.delivery.pending||result.delivery.dirty||result.delivery.invalid||!result.delivery.backfillComplete||JSON.stringify(result.localTotals)!==JSON.stringify(result.cloudTotals))process.exitCode=1;}finally{await request('/v1/staff/logout',{});}
