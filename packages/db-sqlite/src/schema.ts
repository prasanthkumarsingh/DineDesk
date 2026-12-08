import type {DatabaseSync} from 'node:sqlite';
import type {State} from '../../contracts/src/index';

// Relational projections and the compatible aggregate are updated in the same transaction.
export function migrate(db:DatabaseSync){
 db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
 try{db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS imports(identity TEXT PRIMARY KEY, digest TEXT NOT NULL, imported_at TEXT NOT NULL, report TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS command_receipts(id TEXT PRIMARY KEY, request TEXT NOT NULL, result TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS printer_deliveries(id TEXT PRIMARY KEY,job_id TEXT NOT NULL,adapter TEXT NOT NULL,route TEXT NOT NULL,result TEXT NOT NULL,physical_confirmed INTEGER NOT NULL DEFAULT 0,output TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS outlets(id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS staff(id TEXT PRIMARY KEY, outlet_id TEXT NOT NULL REFERENCES outlets(id), permissions TEXT NOT NULL, pin_hash TEXT, body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS menu_categories(id TEXT PRIMARY KEY, outlet_id TEXT NOT NULL REFERENCES outlets(id), name TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS menu_items(id TEXT PRIMARY KEY, outlet_id TEXT NOT NULL REFERENCES outlets(id), category_id TEXT NOT NULL REFERENCES menu_categories(id), price_paise INTEGER NOT NULL CHECK(typeof(price_paise)='integer' AND price_paise>=0), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS menu_options(id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES menu_items(id), kind TEXT NOT NULL CHECK(kind IN ('variant','modifier')), extra_paise INTEGER NOT NULL CHECK(typeof(extra_paise)='integer'), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS dining_tables(id TEXT PRIMARY KEY, outlet_id TEXT NOT NULL REFERENCES outlets(id), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS table_sessions(id TEXT PRIMARY KEY, outlet_id TEXT NOT NULL REFERENCES outlets(id), table_id TEXT REFERENCES dining_tables(id), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS guests(id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES table_sessions(id), name TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY REFERENCES table_sessions(id), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS order_lines(id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), item_id TEXT NOT NULL REFERENCES menu_items(id), price_paise INTEGER NOT NULL CHECK(typeof(price_paise)='integer'), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS guest_allocations(line_id TEXT NOT NULL REFERENCES order_lines(id), guest_id TEXT NOT NULL REFERENCES guests(id), shared INTEGER NOT NULL, PRIMARY KEY(line_id,guest_id));
 CREATE TABLE IF NOT EXISTS kot_batches(id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES table_sessions(id), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS kot_tickets(id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES kot_batches(id), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS print_jobs(id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL REFERENCES kot_tickets(id), destination TEXT NOT NULL CHECK(destination IN ('KITCHEN','COUNTER')), status TEXT NOT NULL, body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS invoices(id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), total_paise INTEGER NOT NULL CHECK(typeof(total_paise)='integer'), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS payments(id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL REFERENCES invoices(id), amount_paise INTEGER NOT NULL CHECK(typeof(amount_paise)='integer'), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS audit_events(id INTEGER PRIMARY KEY, outlet_id TEXT NOT NULL REFERENCES outlets(id), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS domain_events(id TEXT PRIMARY KEY, outlet_id TEXT NOT NULL REFERENCES outlets(id), body TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS sync_outbox(id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES domain_events(id), body TEXT NOT NULL);
 INSERT OR IGNORE INTO schema_migrations VALUES(1,datetime('now'));COMMIT;`);}catch(error){db.exec('ROLLBACK');throw error;}
}
export function project(db:DatabaseSync,s:State){
 const previousStaff=db.prepare('SELECT * FROM staff').all() as {id:string;permissions:string;body:string}[];
 // A single hub owns one outlet. Relationships carry scope through the outlet FK.
 for(const table of ['sync_outbox','domain_events','audit_events','payments','invoices','print_jobs','kot_tickets','kot_batches','guest_allocations','order_lines','orders','guests','table_sessions','dining_tables','menu_options','menu_items','menu_categories','staff','outlets'])db.exec(`DELETE FROM ${table}`);
 const statements=new Map<string,ReturnType<DatabaseSync['prepare']>>();
 const insert=(table:string,values:(string|number|null)[])=>{let statement=statements.get(table);if(!statement){statement=db.prepare(`INSERT INTO ${table} VALUES (${values.map(()=>'?').join(',')})`);statements.set(table,statement);}statement.run(...values);};
 const json=JSON.stringify;
 insert('outlets',[s.outletId,s.tenantId,json(s.settings)]);
 const policyTable=db.prepare("SELECT name FROM sqlite_master WHERE name='staff_policy'").get();
 const policyRow=policyTable?db.prepare('SELECT body FROM staff_policy WHERE id=1').get():undefined;
 const people:Map<string,{name:string;permissions:unknown;active?:boolean}>=new Map(previousStaff.map(p=>[p.id,{name:JSON.parse(p.body).name||p.id,permissions:JSON.parse(p.permissions)}]));
 if(policyRow)for(const p of JSON.parse(String(policyRow.body)).staff)people.set(p.id,{name:p.name,permissions:p.permissions,active:p.active});
 for(const o of s.orders)if(!people.has(o.waiterId||o.waiter))people.set(o.waiterId||o.waiter,{name:o.waiter,permissions:[],active:false});
 for(const [id,p] of people)insert('staff',[id,s.outletId,json(p.permissions),null,json(p)]);
 for(const category of new Set(s.menu.map(m=>m.category)))insert('menu_categories',[category,s.outletId,category]);
 for(const m of s.menu){insert('menu_items',[m.id,s.outletId,m.category,m.price,json(m)]);for(const kind of ['variant','modifier'] as const)for(const [i,option] of (kind==='variant'?m.variants:m.modifiers).entries())insert('menu_options',[`${m.id}:${kind}:${i}`,m.id,kind,option.extra,json(option)]);}
 for(const table of s.tables)insert('dining_tables',[table.id,s.outletId,json(table)]);
 for(const o of s.orders){insert('table_sessions',[o.id,s.outletId,o.mode==='Dine-in'?o.table:null,json({status:o.status,created:o.created,revision:s.revision})]);for(const name of ['shared',...Array.from({length:o.guests},(_,i)=>`Guest ${i+1}`)])insert('guests',[`${o.id}:${name}`,o.id,name]);insert('orders',[o.id,json(o)]);for(const l of o.lines){insert('order_lines',[l.id,o.id,l.menuId,l.price,json(l)]);insert('guest_allocations',[l.id,`${o.id}:${l.guest}`,Number(l.guest==='shared')]);}}
 for(const t of s.tickets.filter(t=>t.orderId)){insert('kot_batches',[t.id,t.orderId,json({number:t.number,time:t.time})]);insert('kot_tickets',[t.id,t.id,json(t)]);}
 for(const j of s.jobs.filter(j=>s.tickets.some(t=>t.id===j.ticketId&&t.orderId)))insert('print_jobs',[j.id,j.ticketId,j.copy,j.status,json(j)]);
 for(const i of s.invoices){insert('invoices',[i.id,i.orderId,i.total,json(i)]);for(const p of i.payments)insert('payments',[p.id,i.id,p.amount,json(p)]);}
 for(const [i,a] of s.audit.entries())insert('audit_events',[i+1,s.outletId,json(a)]);
 for(const e of s.events)insert('domain_events',[e.id,s.outletId,json(e)]);
 for(const o of s.outbox)insert('sync_outbox',[o.id,o.eventId,json(o)]);
}
export function projectEvents(db:DatabaseSync,s:State){
 db.exec('DELETE FROM sync_outbox; DELETE FROM domain_events; DELETE FROM audit_events;');
 const event=db.prepare('INSERT INTO domain_events VALUES (?,?,?)'),outbox=db.prepare('INSERT INTO sync_outbox VALUES (?,?,?)'),audit=db.prepare('INSERT INTO audit_events VALUES (?,?,?)');
 for(const e of s.events)event.run(e.id,s.outletId,JSON.stringify(e));
 for(const o of s.outbox)outbox.run(o.id,o.eventId,JSON.stringify(o));
 for(const [i,a] of s.audit.entries())audit.run(i+1,s.outletId,JSON.stringify(a));
}
