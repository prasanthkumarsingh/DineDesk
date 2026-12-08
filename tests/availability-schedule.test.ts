import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SQLiteStore} from '../packages/db-sqlite/src/index';
import {availabilityRows} from '../packages/domain/src/index';
import {returnTime,customReturnTime} from '../packages/domain/src/availability-time';
import {createHub} from '../services/outlet-hub/src/server';
import type {SalesChannel} from '../packages/contracts/src/index';
const manager={actor:'Manager',permissions:['menu-availability','reports-view','reports-export']};
function set(db:SQLiteStore,enabled:boolean,channel:'All'|SalesChannel='All',availableAt?:string){const s=db.read();return db.execute({id:randomUUID(),revision:s.revision,type:'availability',payload:{tenantId:s.tenantId,outletId:s.outletId,menuId:s.menu[0].id,channel,enabled,availableAt,expected:Object.fromEntries(availabilityRows(s,s.menu[0].id).filter(r=>channel==='All'||r.channel===channel).map(r=>[r.channel,r.revision]))}},manager);}
describe('availability return times',()=>{
 it('calculates durations and explicit IST presets independently of host timezone',()=>{
  const now=new Date('2026-10-15T05:30:00Z');
  expect(returnTime('2h',now)).toBe('2026-10-15T07:30:00.000Z');expect(returnTime('4h',now)).toBe('2026-10-15T09:30:00.000Z');
  expect(returnTime('evening',now)).toBe('2026-10-15T12:30:00.000Z');expect(returnTime('tomorrow',now)).toBe('2026-10-16T03:30:00.000Z');
  expect(customReturnTime('2026-10-16T10:45',now)).toBe('2026-10-16T05:15:00.000Z');
  expect(()=>returnTime('evening',new Date('2026-10-15T13:00:00Z'))).toThrow('passed');expect(()=>customReturnTime('2026-10-14T11:00',now)).toThrow('future');
 });
 it('restores all five channels in one audited transaction and clears the return time',()=>{
  const db=new SQLiteStore(':memory:');try{const when=new Date(Date.now()+7200000).toISOString(),disabled=set(db,false,'All',when),beforeJobs=structuredClone(disabled.jobs);
   expect(availabilityRows(disabled,disabled.menu[0].id).every(r=>r.available_at===when&&!r.is_enabled)).toBe(true);
   expect(new Set(disabled.availability!.filter(r=>r.menu_item_id===disabled.menu[0].id).map(r=>r.resume_command_id)).size).toBe(1);
   db.resumeDue(new Date(Date.parse(when)-1));expect(db.read().revision).toBe(disabled.revision);
   db.resumeDue(new Date(when));const restored=db.read();expect(restored.revision).toBe(disabled.revision+1);expect(availabilityRows(restored,restored.menu[0].id).every(r=>r.is_enabled&&!r.available_at&&!r.resume_command_id)).toBe(true);
   expect(restored.availabilityAudit!.at(-1)!.actor).toBe('Availability scheduler');expect(restored.availabilityAudit!.at(-1)!.changes).toHaveLength(5);expect(restored.jobs).toEqual(beforeJobs);
   db.resumeDue(new Date(when));expect(db.read()).toEqual(restored);
  }finally{db.close();}
 });
 it('a timed channel does not affect other channels or another outlet',()=>{
  const db=new SQLiteStore(':memory:');try{const when=new Date(Date.now()+7200000).toISOString();const s=set(db,false,'Swiggy',when);expect(availabilityRows(s,s.menu[0].id).filter(r=>!r.is_enabled).map(r=>r.channel)).toEqual(['Swiggy']);
   db.resumeDue(new Date(when));expect(availabilityRows(db.read(),s.menu[0].id).every(r=>r.is_enabled)).toBe(true);
   const other={...availabilityRows(s,s.menu[0].id)[0],tenant_id:randomUUID(),outlet_id:randomUUID(),is_enabled:false,available_at:new Date(0).toISOString(),resume_command_id:randomUUID()};const current=db.read();db.db.prepare('UPDATE outlet_state SET body=? WHERE id=1').run(JSON.stringify({...current,availability:[...current.availability!,other]}));db.resumeDue();expect(db.read().availability!.find(r=>r.outlet_id===other.outlet_id)!.is_enabled).toBe(false);
  }finally{db.close();}
 });
 it('manual changes supersede older timers without re-enabling channels disabled indefinitely',()=>{
  const db=new SQLiteStore(':memory:');try{const when=new Date(Date.now()+7200000).toISOString();set(db,false,'All',when);set(db,false,'Swiggy');set(db,true,'Zomato');db.resumeDue(new Date(when));const s=db.read();expect(availabilityRows(s,s.menu[0].id).filter(r=>!r.is_enabled).map(r=>r.channel)).toEqual(['Swiggy']);expect(s.availabilityAudit!.at(-1)!.changes.map(r=>r.channel)).toEqual(['Dine-in','Takeaway','Home Delivery']);
  }finally{db.close();}
 });
 it('persists schedules across restart and catches up on overdue schedules at startup',()=>{
  const dir=mkdtempSync(join(tmpdir(),'return-time-')),path=join(dir,'pos.db');let db=new SQLiteStore(path);try{const when=new Date(Date.now()+7200000).toISOString();set(db,false,'All',when);db.close();db=new SQLiteStore(path);expect(availabilityRows(db.read(),db.read().menu[0].id).every(r=>r.available_at===when)).toBe(true);
   const s=db.read();s.availability!.filter(r=>r.menu_item_id===s.menu[0].id).forEach(r=>r.available_at=new Date(0).toISOString());db.db.prepare('UPDATE outlet_state SET body=? WHERE id=1').run(JSON.stringify(s));db.close();db=new SQLiteStore(path);expect(availabilityRows(db.read(),s.menu[0].id).every(r=>r.is_enabled&&!r.available_at)).toBe(true);
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
 });
 it('validates dates and prevents users from forging scheduler scope',()=>{
  const db=new SQLiteStore(':memory:');try{expect(()=>set(db,false,'All','invalid')).toThrow('future');expect(()=>set(db,false,'All',new Date(0).toISOString())).toThrow('future');expect(()=>set(db,true,'All',new Date(Date.now()+7200000).toISOString())).toThrow('unavailable');const s=db.read();expect(()=>db.execute({id:randomUUID(),revision:s.revision,type:'availability',payload:{tenantId:s.tenantId,outletId:s.outletId,menuId:s.menu[0].id,channel:'All',channels:['Swiggy'],enabled:true}},manager)).toThrow('Scheduler');
  }finally{db.close();}
 });
 it('restores hub-authenticated identity after a renderer refresh and clears it on logout',{timeout:15000},async()=>{
  const {app}=createHub(':memory:','session-test'),headers={authorization:'Bearer session-test'};try{
   expect((await app.inject({url:'/v1/staff/session',headers})).json()).toBeNull();const login=await app.inject({method:'POST',url:'/v1/staff/login',headers,payload:{staff:'Manager',pin:'2468'}});const auth={...headers,'x-staff-session':login.json().session};
   expect((await app.inject({url:'/v1/staff/session',headers:auth})).json()).toMatchObject({actor:manager.actor,permissions:expect.arrayContaining(manager.permissions)});await app.inject({method:'POST',url:'/v1/staff/logout',headers:auth,payload:{}});expect((await app.inject({url:'/v1/staff/session',headers:auth})).json()).toBeNull();
  }finally{await app.close();}
 });
});

