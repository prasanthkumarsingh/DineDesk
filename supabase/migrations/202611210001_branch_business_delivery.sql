-- Reporting only. Ingestion must never execute a POS command, print or move money.
create table public.branch_business_records (
 branch_id uuid not null references public.branches,
 kind text not null, entity_id text not null, version bigint not null check(version>0),
 body_hash text not null, body jsonb not null, received_at timestamptz not null default now(),
 primary key(branch_id,kind,entity_id)
);
create table public.branch_business_receipts (
 branch_id uuid not null references public.branches,event_id text not null,
 kind text not null,entity_id text not null,version bigint not null,body_hash text not null,
 body jsonb not null,received_at timestamptz not null default now(),primary key(branch_id,event_id)
);
create table public.branch_business_status (
 branch_id uuid primary key references public.branches,last_contact timestamptz not null default now(),
 last_received timestamptz,pending bigint,invalid bigint,backfill_complete boolean not null default false
);
alter table public.branch_business_records enable row level security;
alter table public.branch_business_receipts enable row level security;
alter table public.branch_business_status enable row level security;
create policy owner_business_read on public.branch_business_records for select to authenticated using(public.is_branch_owner(branch_id));
create policy owner_receipts_read on public.branch_business_receipts for select to authenticated using(public.is_branch_owner(branch_id));
create policy owner_business_status on public.branch_business_status for select to authenticated using(public.is_branch_owner(branch_id));
grant select on public.branch_business_records,public.branch_business_receipts,public.branch_business_status to authenticated;

create function public.hub_business_exchange(device_secret text,restaurant_id uuid,branch_id uuid,records jsonb,delivery_status jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target uuid; restaurant uuid; r jsonb; old public.branch_business_records; receipt public.branch_business_receipts; results jsonb:='[]'; current_id text;
begin
 select h.branch_id,b.restaurant_id into target,restaurant from public.pos_primary_hubs h join public.branches b on b.id=h.branch_id where h.device_hash=sha256(convert_to(device_secret,'UTF8'));
 if length(device_secret)<>64 or target is null or target is distinct from branch_id or restaurant is distinct from restaurant_id then raise exception 'Activated branch identity required' using errcode='42501'; end if;
 if jsonb_typeof(records) is distinct from 'array' or jsonb_array_length(records)>50 or octet_length(records::text)>8388608 then raise exception 'Invalid delivery batch'; end if;
 -- Serializes overlapping deliveries from the same activated hub.
 perform pg_advisory_xact_lock(hashtextextended(target::text,0));
 for r in select * from jsonb_array_elements(records) loop
  current_id:=r->>'eventId';
  begin
   if coalesce(current_id,'')!~'^[0-9a-f]{64}$' or coalesce(r->>'hash','')!~'^[0-9a-f]{64}$' or r->>'schemaVersion' is distinct from '1' or coalesce(r->>'kind','') not in ('configuration','order','shift','audit','event','staff','approval','exception','printing') or coalesce(length(r->>'id'),0) not between 1 and 256 or coalesce(r->>'version','')!~'^[1-9][0-9]{0,14}$' or jsonb_typeof(r->'body') is distinct from 'object' then raise exception 'Invalid record envelope'; end if;
   if r->'body' @? '$.**.credential' or r->'body' @? '$.**.deviceSecret' or r->'body' @? '$.**.pin_hash' or r->'body' @? '$.**.password' or r->'body' @? '$.**.accessToken' then raise exception 'Private authentication material is not reporting data'; end if;
   select * into receipt from public.branch_business_receipts x where x.branch_id=target and x.event_id=current_id;
   if found then
    if receipt.kind<>r->>'kind' or receipt.entity_id<>r->>'id' or receipt.version<>(r->>'version')::bigint or receipt.body_hash<>r->>'hash' or receipt.body<>r->'body' then raise exception 'Event ID reused'; end if;
    results:=results||jsonb_build_array(jsonb_build_object('eventId',current_id,'status','duplicate'));continue;
   end if;
   if r->>'kind'='order' then
    if r->'body'->'order'->>'id' is distinct from r->>'id' or jsonb_typeof(r->'body'->'invoices') is distinct from 'array' or jsonb_typeof(r->'body'->'tickets') is distinct from 'array' then raise exception 'Invalid order bundle'; end if;
    if exists(select 1 from jsonb_array_elements(r->'body'->'invoices') i where i->>'orderId' is distinct from r->>'id' or coalesce(i->>'total','')!~'^[0-9]+$' or exists(select 1 from jsonb_array_elements(i->'lines') l where not exists(select 1 from jsonb_array_elements(r->'body'->'order'->'lines') ol where ol->>'id'=l->>'lineId')) or exists(select 1 from jsonb_array_elements(i->'refunds') f where coalesce(f->>'amount','')!~'^[1-9][0-9]*$' or not exists(select 1 from jsonb_array_elements(i->'payments') p where p->>'id'=f->>'paymentId'))) then raise exception 'Detached or invalid invoice/refund'; end if;
    if exists(select 1 from jsonb_array_elements(r->'body'->'tickets') t where t->>'orderId' is distinct from r->>'id') or exists(select 1 from jsonb_array_elements(r->'body'->'jobs') j where not exists(select 1 from jsonb_array_elements(r->'body'->'tickets') t where t->>'id'=j->>'ticketId')) then raise exception 'Detached KOT/print outcome'; end if;
    if exists(select 1 from jsonb_array_elements(r->'body'->'invoices') i join public.branch_business_records x on x.branch_id=target and x.kind='order' and x.entity_id<>r->>'id' where (x.body->'invoices') @> jsonb_build_array(jsonb_build_object('id',i->>'id'))) then raise exception 'Invoice ID already belongs to another order at this branch; possible restored backup conflict'; end if;
   end if;
   select * into old from public.branch_business_records x where x.branch_id=target and x.kind=r->>'kind' and x.entity_id=r->>'id';
   if found and old.version>=(r->>'version')::bigint then raise exception 'Older backup or conflicting entity version: reconcile before repair'; end if;
   if old.version is not null and (old.version+1<>(r->>'version')::bigint or old.body_hash is distinct from r->>'previousHash') or old.version is null and (r->>'version')::bigint<>1 then raise exception 'Entity dependency/version chain missing: reconcile before repair'; end if;
   if old.version is not null and r->>'kind' in ('audit','event','exception') then raise exception 'Append-only business audit'; end if;
   -- Never remove issued invoices, payments, refunds or original KOTs in a newer bundle.
   if old.kind='order' and (exists(select 1 from jsonb_array_elements(old.body->'invoices') i where not exists(select 1 from jsonb_array_elements(r->'body'->'invoices') n where n->>'id'=i->>'id' and (n-'payments'-'refunds'-'credits')=(i-'payments'-'refunds'-'credits') and (n->'payments') @> (i->'payments') and (n->'refunds') @> (i->'refunds') and coalesce(n->'credits','[]') @> coalesce(i->'credits','[]'))) or not ((r->'body'->'tickets') @> (old.body->'tickets'))) then raise exception 'Historical invoice, payment or KOT rewrite rejected'; end if;
   insert into public.branch_business_records values(target,r->>'kind',r->>'id',(r->>'version')::bigint,r->>'hash',r->'body',now()) on conflict on constraint branch_business_records_pkey do update set version=excluded.version,body_hash=excluded.body_hash,body=excluded.body,received_at=excluded.received_at;
   insert into public.branch_business_receipts values(target,current_id,r->>'kind',r->>'id',(r->>'version')::bigint,r->>'hash',r->'body',now());
   results:=results||jsonb_build_array(jsonb_build_object('eventId',current_id,'status','accepted'));
  exception when others then
   results:=results||jsonb_build_array(jsonb_build_object('eventId',current_id,'status','invalid','error',sqlerrm));
  end;
 end loop;
 insert into public.branch_business_status values(target,now(),case when exists(select 1 from jsonb_array_elements(results) x where x->>'status'='accepted') then now() end,(delivery_status->>'pending')::bigint,(delivery_status->>'invalid')::bigint,coalesce((delivery_status->>'backfillComplete')::boolean,false)) on conflict on constraint branch_business_status_pkey do update set last_contact=excluded.last_contact,last_received=coalesce(excluded.last_received,public.branch_business_status.last_received),pending=excluded.pending,invalid=excluded.invalid,backfill_complete=excluded.backfill_complete;
 return results;
end $$;

create function public.hub_business_read(device_secret text,after_kind text default '',after_id text default '') returns jsonb
language plpgsql security definer set search_path='' as $$
declare target uuid; result jsonb;
begin
 select branch_id into target from public.pos_primary_hubs where device_hash=sha256(convert_to(device_secret,'UTF8'));
 if length(device_secret)<>64 or target is null then raise exception 'Activated branch required' using errcode='42501'; end if;
 select coalesce(jsonb_agg(x),'[]') into result from (select kind,entity_id as id,version,body_hash as hash,body from public.branch_business_records where branch_id=target and (kind,entity_id)>(after_kind,after_id) order by kind,entity_id limit 100) x;
 return result;
end $$;
revoke all on function public.hub_business_exchange(text,uuid,uuid,jsonb,jsonb),public.hub_business_read(text,text,text) from public;
grant execute on function public.hub_business_exchange(text,uuid,uuid,jsonb,jsonb),public.hub_business_read(text,text,text) to anon;


