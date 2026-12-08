// Explicitly tests the emulator's isolated demo; never submits restaurant orders.
import {execFileSync} from 'node:child_process';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
const adb=path.join(process.env.LOCALAPPDATA,'Android/Sdk/platform-tools/adb.exe');
const device='emulator-5554';
const run=(...args)=>execFileSync(adb,['-s',device,...args],{encoding:'utf8',timeout:20000,windowsHide:true});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function nodes(){run('shell','uiautomator','dump','/sdcard/quick-order.xml');const xml=run('shell','cat','/sdcard/quick-order.xml');return [...xml.matchAll(/<node\b([^>]+)>/g)].map(match=>Object.fromEntries([...match[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(a=>[a[1],a[2].replaceAll('&amp;','&')])));}
function find(all,label){const matches=all.filter(n=>n.text===label||n['content-desc']===label);return matches.find(n=>n.class==='android.widget.EditText')||matches[0];}
async function click(label){const all=nodes(),n=find(all,label);if(!n)throw Error('Missing control: '+label+'; screen: '+all.map(n=>n.text||n['content-desc']).filter(Boolean).slice(0,24).join(' | '));const b=n.bounds.match(/\d+/g).map(Number);run('shell','input','tap',String((b[0]+b[2])>>1),String((b[1]+b[3])>>1));await pause(600);}
function assertText(label){if(!find(nodes(),label))throw Error('Expected screen text: '+label);}
function screenshot(name){run('shell','screencap','-p','/sdcard/quick-order.png');run('pull','/sdcard/quick-order.png','artifacts/'+name+'.png');}
mkdirSync('artifacts',{recursive:true});
if(!process.argv.includes('--guests-only')){
await pause(3000);
for(let attempt=0;attempt<3;attempt++){run('shell','am','start','-a','android.intent.action.VIEW','-d','dinedesk-waiter://pairing','in.dinedesk.waiter');await pause(1500);if(find(nodes(),'Try demo restaurant'))break;}
await click('Try demo restaurant');await click('Staff PIN');run('shell','input','text','1234');run('shell','input','keyevent','KEYCODE_BACK');await click('Sign in');await pause(1500);
assertText('Choose a table');
if(!nodes().some(n=>(n.text||n['content-desc']||'').includes('DEMO')))throw Error('Refusing to test a live outlet');
screenshot('waiter-quick-tables');
const free=nodes().find(n=>/^Table \d+, available$/.test(n['content-desc']||''));if(!free)throw Error('No available demo table');
await click(free['content-desc']);await click('Start order');await pause(1500);assertText('Search menu');
const first=nodes().find(n=>(n['content-desc']||'').startsWith('Add ')&&n.enabled!=='false');if(!first)throw Error('No quick-add item visible');
const add=first['content-desc'];for(let i=0;i<3;i++)await click(add);
assertText('3');assertText('View order & send');screenshot('waiter-quick-menu');
await click('View order & send');assertText('Your order');assertText('3');screenshot('waiter-quick-cart');
await click('Send to kitchen');await pause(2000);assertText('Demo order accepted - not sent to the restaurant.');assertText('Add items using +');
screenshot('waiter-quick-sent');
console.log('PASS: table grid, new visit, three quick additions, persistent quantity, inline cart, demo send, cleared draft and accepted feedback.');
}
if(!nodes().some(n=>(n.text||n['content-desc']||'').includes('DEMO')))throw Error('Guest check requires the isolated demo');
const option=nodes().find(n=>(n['content-desc']||'').startsWith('Options for '));
if(!option)throw Error('No optional item controls');
await click(option['content-desc']);assertText('Portion');assertText('Kitchen note (optional)');await click('Cancel');
for(const guest of ['Guest 1','Guest 2']){
 const control=nodes().find(n=>(n.text||n['content-desc']||'').includes('Change guest'));
 if(!control)throw Error('Guest control missing');
 await click(control.text||control['content-desc']);await click(guest);
 const add=nodes().find(n=>(n['content-desc']||'').startsWith('Add ')&&n.enabled!=='false');await click(add['content-desc']);
}
await click('View order & send');
for(const guest of ['Guest 1','Guest 2'])if(!nodes().some(n=>(n.text||'').startsWith(guest+' /')))throw Error('Guest assignment lost: '+guest);
screenshot('waiter-quick-guests');await click('Keep adding');
console.log('PASS: optional portions/notes available; two guests retain separate draft assignments.');
