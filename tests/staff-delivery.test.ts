import {it,expect} from 'vitest';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID,pbkdf2Sync} from 'node:crypto';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {createHub} from '../services/outlet-hub/src/server';
import {floorCapabilities} from '../packages/contracts/src/floor';
import {availabilityRows,itemAvailable} from '../packages/domain/src/index';

it('real local HTTP exchange uses activated identity, acknowledges after apply, revokes active sessions and deduplicates event delivery',{timeout:20000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'dinedesk-staff-delivery-')),path=join(dir,'fixture.db');
 const restaurantId=randomUUID(),branchId=randomUUID(),ownerId=randomUUID(),deviceSecret='a'.repeat(64),code='b'.repeat(64),salt='c'.repeat(32),pin='7319';
 const staffId:string=randomUUID(),staffName='Fictional Mira';
 const credential={salt,hash:pbkdf2Sync(pin,Buffer.from(salt,'hex'),210000,32,'sha256').toString('hex')};
 let policy={version:1,restaurantId,branchId,staff:[{id:staffId,name:staffName,role:'Cashier',active:true,credential,permissions:{discount:{mode:'approval'}} as Record<string,{mode:string}>}]};
 const ownerCredential=(value:string)=>({salt,hash:pbkdf2Sync(value,Buffer.from(salt,'hex'),210000,32,'sha256').toString('hex')});
 const owner={id:'pos-owner:'+ownerId,name:'Fictional Anu',role:'Cashier',active:true,credential:ownerCredential('7318'),permissions:{}};
 policy.staff.push(owner);
 let owners=[ownerId];
 let used=false,online=true,rejectFloor=true,floorVersion=1,retryCount=0,archiveFloor=false;const floorExchanges:any[]=[],exchanges:any[]=[],configurations:any[]=[],received=new Set<string>();
 const cloud=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);res.setHeader('content-type','application/json');if(!online){res.statusCode=503;res.end(JSON.stringify({message:'Fictional network outage'}));return;}expect(body.device_secret).toBe(deviceSecret);
  if(req.url==='/rest/v1/rpc/pos_subscription_status'){res.end(JSON.stringify({restaurantId,status:'active',checkedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString()}));return;}
  if(req.url==='/rest/v1/rpc/hub_floor_exchange'){
   floorExchanges.push(body);
   if(rejectFloor){res.statusCode=404;res.end(JSON.stringify({code:'PGRST202',message:'Never log '+deviceSecret}));return;}
   res.end(JSON.stringify({branchId,version:floorVersion,retryCount,tables:[{id:'ac-01',name:floorVersion===1?'Table 01':'Window 01',section:'AC Hall',seats:floorVersion===1?0:2,...(archiveFloor?{archived:true}:{})},{id:'ac-02',section:'AC Hall'}]}));return;
  }
  if(req.url==='/rest/v1/rpc/hub_owner_pos_access'){res.end(JSON.stringify({restaurantId,branchId,code:'POS-10',owners,policyActive:true}));return;}
  if(req.url==='/rest/v1/rpc/hub_staff_exchange'){exchanges.push(body);for(const e of body.events)received.add(e.id);res.end(JSON.stringify(policy));return;}
  if(req.url==='/rest/v1/rpc/hub_branch_configuration_status'){configurations.push(body.configuration);res.end('null');return;}
  if(req.url==='/rest/v1/rpc/hub_redeem_owner_grant'&&body.authorization_code===code&&!used){used=true;res.end(JSON.stringify(ownerId));return;}
  res.statusCode=403;res.end(JSON.stringify({message:'Wrong, expired or used grant'}));
 });await new Promise<void>(resolve=>cloud.listen(0,'127.0.0.1',resolve));const address=cloud.address();if(!address||typeof address==='string')throw Error('Fixture unavailable');
 const historicalRestaurant=randomUUID(),historicalBranch=randomUUID();
 const initial=new SQLiteStore(path,{empty:true,tenantId:historicalRestaurant,outletId:historicalBranch,branchActivation:true});initial.db.prepare('UPDATE pos_activation SET binding=? WHERE id=1').run(JSON.stringify({restaurantId,branchId,restaurantName:'Fictional Demo Café',branchName:'Beach Road',deviceSecret}));initial.close();
 let hub=createHub(path,'fixture',{activation:{url:'http://127.0.0.1:'+address.port,key:'sb_publishable_fixture',protect:v=>v}});
 try{await hub.app.ready();await expect.poll(()=>hub.store.policy.snapshot()?.version).toBe(1);expect(exchanges[0].ack_version).toBe(0);expect(floorExchanges[0].ack_version).toBe(0);
  const status=()=>hub.store.db.prepare('SELECT attempted_at,error FROM floor_upload_status').get();
  expect(status()).toMatchObject({attempted_at:expect.any(String),error:'Floor upload rejected by cloud, HTTP 404 (PGRST202)'});
  expect(hub.store.floorVersion()).toBe(0);
  rejectFloor=false;
  await expect.poll(async()=>{await hub.staffControl.tick();return hub.store.floorVersion();}).toBe(1);
  expect(hub.store.read().tables[0].seats).toBeUndefined();
  expect(floorExchanges[0].open_tables).toEqual([floorCapabilities]);
  expect(status()?.error).toBeNull();
  expect(hub.store.read()).toMatchObject({tenantId:historicalRestaurant,outletId:historicalBranch});
  await expect.poll(async()=>{await hub.staffControl.tick();return exchanges.at(-1)?.ack_version;}).toBe(1);
  expect(floorExchanges.at(-1).ack_version).toBe(1);
  expect(configurations.at(-1).settings).toMatchObject({taxBps:0});
  for(const field of ['kitchenPrinter','counterPrinter','printerRoutes','printingMode'])expect(configurations.at(-1).settings).not.toHaveProperty(field);
  expect(hub.store.policy.snapshot()?.staff.find(person=>person.id===staffId)?.active).toBe(true);
  const headers={authorization:'Bearer fixture'};
  const ownerSignIn=(branchCode:string,pin:string)=>hub.app.inject({method:'POST',url:'/v1/owner/login',headers,payload:{branchCode,pin}});
  const session=(token:string)=>hub.app.inject({url:'/v1/staff/session',headers:{...headers,'x-staff-session':token}});
  expect((await hub.app.inject({url:'/v1/owner/branch',headers})).json()).toMatchObject({code:'POS-10',branchName:'Beach Road'});
  expect((await ownerSignIn('POS-20','7318')).statusCode).toBe(401);
  online=false;
  const personal=await ownerSignIn('POS-10','7318');
  expect(personal.statusCode).toBe(200);
  expect(personal.json().actor).toBe(owner.id);
  const priorSession=personal.json().session;
  const cashierLogin=await hub.app.inject({method:'POST',url:'/v1/staff/login',headers,payload:{staff:staffId,pin}});
  const cashierHeaders={...headers,'x-staff-session':cashierLogin.json().session};
  const actingOwner=personal.json();
  const execute=(type:import('../packages/contracts/src/index').Command['type'],payload:Record<string,unknown>)=>{
   const id=randomUUID();hub.store.execute({id,type,revision:hub.store.read().revision,payload},actingOwner);return id;
  };
  execute('shiftOpen',{opening:0});
  const itemId='fictional-sold';
  execute('menu',{create:{id:itemId,name:'Fixture dish',category:'Food',price:5000,station:'Kitchen',icon:'',veg:true,eligible:false,variants:[{name:'Regular',extra:0}],modifiers:[],active:true}});
  const takeaway=execute('open',{table:'Takeaway',guests:1});
  execute('add',{orderId:takeaway,menuId:itemId});
  const request=await hub.app.inject({method:'POST',url:'/v1/approvals',headers:cashierHeaders,payload:{id:randomUUID(),revision:hub.store.read().revision,type:'discount',payload:{orderId:takeaway,amount:500,reason:'Fixture approval'}}});
  expect(request.statusCode,request.body).toBe(200);
  const approvalId=request.json().id;
  const decision=await hub.app.inject({method:'POST',url:'/v1/approvals/'+approvalId,headers:cashierHeaders,payload:{approve:true,ownerPin:'7318'}});
  expect(decision.statusCode,decision.body).toBe(200);
  expect((await session(cashierLogin.json().session)).json().actor).toBe(staffId);
  const applied=await hub.app.inject({method:'POST',url:'/v1/approvals/'+approvalId+'/execute',headers:cashierHeaders,payload:{}});
  expect(applied.statusCode,applied.body).toBe(200);
  execute('kot',{orderId:takeaway});
  execute('invoice',{orderId:takeaway,mode:'whole'});
  const priorBills=hub.store.read().invoices;
  const priorTickets=hub.store.read().tickets;
  const beforeArchive=hub.store.read(),returnAt=new Date(Date.now()+60000);
  execute('availability',{tenantId:beforeArchive.tenantId,outletId:beforeArchive.outletId,menuId:itemId,
   channel:'All',enabled:false,availableAt:returnAt.toISOString(),
   expected:Object.fromEntries(availabilityRows(beforeArchive,itemId).map(row=>[row.channel,row.revision]))});
  execute('menu',{menuId:itemId,archive:true,reason:'Fixture removal'});
  hub.store.resumeDue(new Date(returnAt.getTime()+1000));
  expect(itemAvailable(hub.store.read(),itemId,'Takeaway')).toBe(false);
  expect(availabilityRows(hub.store.read(),itemId).every(row=>!row.available_at)).toBe(true);
  expect(hub.store.read().invoices).toEqual(priorBills);
  expect(hub.store.read().tickets).toEqual(priorTickets);
  expect(hub.store.read().menu.find(item=>item.id===itemId)).toMatchObject({archived:true,active:false});
  expect(()=>execute('menu',{menuId:itemId,active:true})).toThrow('Item removed from menu');
  await hub.app.inject({method:'POST',url:'/v1/staff/logout',headers:cashierHeaders,payload:{}});
  expect((await session(cashierLogin.json().session)).json()).toBeNull();
  policy={...policy,version:2,staff:[policy.staff[0],{...owner,credential:ownerCredential('7320')}]};
  await hub.staffControl.tick();
  expect((await ownerSignIn('POS-10','7320')).statusCode).toBe(401);
  online=true;
  await hub.staffControl.tick();
  expect((await session(priorSession)).json()).toBeNull();
  const synced=exchanges.flatMap(batch=>batch.events);
  expect(synced).toContainEqual(expect.objectContaining({action:'approval-request',performedBy:{id:staffId,name:staffName,role:'Cashier'}}));
  expect(synced).toContainEqual(expect.objectContaining({action:'approval-approved',approvedBy:{id:owner.id,name:owner.name,role:'Owner'}}));
  await hub.staffControl.tick();
  const allSynced=exchanges.flatMap(batch=>batch.events);
  expect(allSynced).toContainEqual(expect.objectContaining({action:'discount',performedBy:{id:staffId,name:staffName,role:'Cashier'},approvedBy:{id:owner.id,name:owner.name,role:'Owner'}}));
  expect(JSON.stringify(allSynced)).not.toContain('"ownerPin"');
  expect((await ownerSignIn('POS-10','7318')).statusCode).toBe(401);
  const resetSession=(await ownerSignIn('POS-10','7320')).json().session;
  expect((await session(resetSession)).json().actor).toBe(owner.id);
  const otherOwnerId=randomUUID(),otherOwner={...owner,id:'pos-owner:'+otherOwnerId,credential:ownerCredential('7320')};
  policy={...policy,version:3,staff:[...policy.staff,otherOwner]};
  owners=[ownerId,otherOwnerId];await hub.staffControl.tick();
  expect((await ownerSignIn('POS-10','7320')).statusCode).toBe(401);
  online=false;owners=[];
  await hub.staffControl.tick();
  expect((await session(resetSession)).json().actor).toBe(owner.id);
  online=true;await hub.staffControl.tick();
  expect((await session(resetSession)).json()).toBeNull();
  expect((await ownerSignIn('POS-10','7320')).statusCode).toBe(401);
  const signIn=(staff:string,enteredPin:string)=>hub.app.inject({method:'POST',url:'/v1/staff/login',headers,payload:{staff,pin:enteredPin}});
  for(const denied of [await signIn(staffName,pin),await signIn(staffId,'0000')]){
   expect(denied.statusCode).toBe(401);
   expect(denied.json()).toEqual({error:'Incorrect staff PIN'});
  }
  const login=await signIn(staffId,pin);
  expect(login.statusCode).toBe(200);
  expect(login.json()).toMatchObject({actor:staffId,name:staffName,policyVersion:3});
  const managerHeaders={...headers,'x-staff-session':login.json().session};
  owners=[ownerId];await hub.staffControl.tick();
  const denied=await hub.app.inject({method:'POST',url:'/v1/owner/authorize',headers,payload:{authorizationCode:'d'.repeat(64)}});expect(denied.statusCode).toBe(403);
  const grant=await hub.app.inject({method:'POST',url:'/v1/owner/authorize',headers,payload:{authorizationCode:code}});expect(grant.statusCode).toBe(200);expect(grant.json().actor).toBe('owner:'+ownerId);
  expect((await hub.app.inject({method:'POST',url:'/v1/owner/authorize',headers,payload:{authorizationCode:code}})).statusCode).toBe(403);
  expect((await hub.app.inject({method:'POST',url:'/v1/staff/reset',headers:managerHeaders,payload:{staff:staffId,pin:'9999'}})).statusCode).toBe(403);
  policy={version:4,restaurantId,branchId,staff:policy.staff.map(s=>({...s,active:false}))};floorVersion=2;online=false;await hub.staffControl.tick();expect(hub.store.read().tables[0].name).toBe('Table 01');expect(hub.store.policy.snapshot()?.version).toBe(3);expect((await hub.app.inject({url:'/v1/staff/session',headers:managerHeaders})).json().actor).toBe(staffId);
  online=true;await hub.staffControl.tick();expect(hub.store.policy.snapshot()?.version).toBe(4);expect(hub.store.read().tables[0].name).toBe('Window 01');expect((await hub.app.inject({url:'/v1/staff/session',headers:managerHeaders})).json()).toBeNull();await hub.staffControl.tick();expect(exchanges.at(-1).ack_version).toBe(4);expect(received.size).toBeGreaterThan(3);
  const actor=grant.json();

  const orderId=randomUUID();
  online=false;floorVersion=3;archiveFloor=true;
  hub.store.execute({type:'open',id:orderId,revision:hub.store.read().revision,payload:{table:'ac-01',guests:2}},actor);
  await hub.staffControl.tick();
  expect(hub.store.floorVersion()).toBe(2);
  online=true;await hub.staffControl.tick();await hub.staffControl.tick();
  expect(floorExchanges.at(-1)).toMatchObject({failed_version:3,ack_version:2,apply_error:'Close or move the open order before archiving this table'});
  expect(floorExchanges.at(-1).open_tables).toEqual(['ac-01',floorCapabilities]);
  expect(hub.store.read().tables[0].seats).toBe(2);
  expect(hub.store.read().orders.find(order=>order.id===orderId)?.status).toBe('open');
  expect(hub.store.read().tables[0].archived).toBeUndefined();
  await hub.app.close();online=false;hub=createHub(path,'fixture',{activation:{url:'http://127.0.0.1:'+address.port,key:'sb_publishable_fixture',protect:v=>v}});await hub.app.ready();expect(hub.store.policy.snapshot()?.version).toBe(4);expect(hub.store.read().tables[0].name).toBe('Window 01');expect((await signIn(staffId,pin)).statusCode).toBe(401);
  expect(hub.store.db.prepare('SELECT version FROM floor_apply_failure').get()?.version).toBe(3);
  hub.store.execute({type:'move',id:randomUUID(),revision:hub.store.read().revision,payload:{orderId,table:'ac-02'}},actor);
  online=true;retryCount=1;
  await expect.poll(async()=>{await hub.staffControl.tick();return hub.store.floorVersion();}).toBe(3);
  await hub.staffControl.tick();
  expect(floorExchanges.at(-1).ack_version).toBe(3);
  expect(hub.store.read().tables.find(table=>table.id==='ac-01')?.archived).toBe(true);
  expect(hub.store.read().tables.filter(table=>table.id==='ac-01')).toHaveLength(1);
 }finally{await hub.app.close();await new Promise<void>(resolve=>cloud.close(()=>resolve()));rmSync(dir,{recursive:true,force:true});}
});

