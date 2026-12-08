-- Owner data and apply feedback extend the existing branch policy transport.
alter table public.owner_branch_policy add column last_error text;
alter table public.owner_branch_policy add column error_version bigint;
alter table public.owner_branch_policy add column applied_configuration jsonb;

create function public.validate_owner_branch_configuration(document jsonb) returns void
language plpgsql set search_path='' as $$
declare p jsonb; g record; k text; v jsonb;
begin
 if document is null or jsonb_typeof(document)<>'object' or jsonb_typeof(document->'staff') is distinct from 'array' then raise exception 'Staff array required'; end if;
 if jsonb_array_length(document->'staff')>500 then raise exception 'Too many staff'; end if;
 if exists(select 1 from jsonb_object_keys(document) key where key not in ('staff','business')) then raise exception 'Unsupported policy field'; end if;
 for p in select * from jsonb_array_elements(document->'staff') loop
  if coalesce(p->>'role','') not in ('Manager','Cashier','Waiter') or coalesce(length(p->>'id'),0) not between 1 and 120 or coalesce(length(p->>'name'),0) not between 1 and 120 or jsonb_typeof(p->'active') is distinct from 'boolean' or jsonb_typeof(p->'permissions') is distinct from 'object' then raise exception 'Invalid personal staff account'; end if;
  for g in select * from jsonb_each(p->'permissions') loop
   if g.key not in ('orders','serve','draft-edit','kot-send','billing','shift','cash-movement','availability','hardware','business-settings','discount','complimentary','cancel-sent','refund','settled-correction','reprint','drawer','price','closed-shift','staff','reports') then raise exception 'Unsupported permission %',g.key; end if;
   if jsonb_typeof(g.value)<>'object' or coalesce(g.value->>'mode','') not in ('blocked','approval','allowed') then raise exception 'Invalid permission mode'; end if;
   if g.key in ('orders','serve','draft-edit','kot-send','billing','shift','cash-movement','availability','hardware') and g.value->>'mode'='approval' then raise exception 'Operational permissions support Blocked or Allowed'; end if;
   if exists(select 1 from jsonb_object_keys(g.value) key where key not in ('mode','bps','paise')) then raise exception 'Unsupported grant field'; end if;
   foreach k in array array['bps','paise'] loop
    if g.value ? k then
     if jsonb_typeof(g.value->k)<>'number' or (g.value->>k)!~'^[0-9]+$' then raise exception 'Limit must be an integer'; end if;
     if (g.value->>k)::numeric>(case when k='bps' then 10000 else 1000000000 end) then raise exception 'Limit too large'; end if;
    end if;
   end loop;
  end loop;
 end loop;
 if (select count(*)<>count(distinct member->>'id') from jsonb_array_elements(document->'staff') member) then raise exception 'Duplicate staff ID'; end if;
 if document ? 'business' then
  if jsonb_typeof(document->'business')<>'object' or exists(select 1 from jsonb_object_keys(document->'business') key where key not in ('revision','settings','menu','availability','tables')) then raise exception 'Invalid business configuration'; end if;
  if document->'business' ? 'settings' then
   if jsonb_typeof(document->'business'->'settings')<>'object' then raise exception 'Settings object required'; end if;
   for k,v in select * from jsonb_each(document->'business'->'settings') loop
    if k not in ('restaurant','taxBps','discountBps','timezone','businessDayCutoff','hideUnavailable','enabledChannels','enabledTenders') then raise exception 'Unsupported business setting %',k; end if;
    if k in ('taxBps','discountBps','businessDayCutoff') and (jsonb_typeof(v)<>'number' or v::text !~ '^[0-9]+$' or v::text::numeric>(case when k='businessDayCutoff' then 1439 else 10000 end)) then raise exception 'Invalid integer setting'; end if;
    if k='restaurant' and (jsonb_typeof(v)<>'string' or length(btrim(v#>>'{}')) not between 1 and 120) then raise exception 'Restaurant name required'; end if;
    if k='timezone' and not exists(select 1 from pg_catalog.pg_timezone_names where name=v#>>'{}') then raise exception 'Invalid timezone'; end if;
    if k='hideUnavailable' and jsonb_typeof(v)<>'boolean' then raise exception 'Boolean required'; end if;
    if k in ('enabledChannels','enabledTenders') then
     if jsonb_typeof(v)<>'array' or jsonb_array_length(v)=0 then raise exception 'At least one channel/payment method required'; end if;
     if exists(select 1 from jsonb_array_elements_text(v) x where (k='enabledChannels' and x not in ('Dine-in','Takeaway','Home Delivery','Swiggy','Zomato')) or (k='enabledTenders' and x not in ('Cash','UPI','Card','Pluxee'))) then raise exception 'Unsupported channel/payment method'; end if;
    end if;
   end loop;
  end if;
  foreach k in array array['menu','availability','tables'] loop
   if document->'business' ? k and jsonb_typeof(document->'business'->k)<>'array' then raise exception 'Invalid configuration list'; end if;
  end loop;
 end if;
end $$;
revoke all on function public.validate_owner_branch_configuration(jsonb) from public;

create or replace function public.owner_save_branch_policy(target_branch uuid,expected_version bigint,new_policy jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare next_version bigint; old_policy jsonb; r uuid;
begin
 if not public.is_branch_owner(target_branch) then raise exception 'Verified restaurant owner required' using errcode='42501'; end if;
 perform public.validate_owner_branch_configuration(new_policy);
 select restaurant_id into r from public.branches where id=target_branch for update;
 select version,policy into next_version,old_policy from public.owner_branch_policy where branch_id=target_branch;
 if coalesce(next_version,0)<>expected_version then raise exception 'Policy changed; refresh'; end if;
 next_version:=coalesce(next_version,0)+1;
 insert into public.owner_branch_policy(branch_id,version,policy,updated_by)
 values(target_branch,next_version,jsonb_build_object('version',next_version,'restaurantId',r,'branchId',target_branch,'staff',new_policy->'staff') || case when new_policy ? 'business' then jsonb_build_object('business',new_policy->'business') else '{}' end,auth.uid())
 on conflict(branch_id) do update set version=excluded.version,policy=excluded.policy,updated_by=excluded.updated_by,updated_at=now(),last_error=null,error_version=null;
 insert into public.owner_policy_history(branch_id,actor_id,version,changes) values(target_branch,auth.uid(),next_version,jsonb_build_object('before',(select coalesce(jsonb_agg(s-'credential'),'[]') from jsonb_array_elements(coalesce(old_policy->'staff','[]')) s),'after',(select jsonb_agg(s-'credential') from jsonb_array_elements(new_policy->'staff') s),'business',new_policy->'business'));
 return next_version;
end $$;

-- Upgrade stored snapshots without changing IDs or manufacturing an acknowledgement.
update public.owner_branch_policy p set version=p.version+1,policy=p.policy||jsonb_build_object('version',p.version+1,'restaurantId',b.restaurant_id,'branchId',b.id)
from public.branches b where b.id=p.branch_id;
update public.owner_branch_policy branch_policy set policy=jsonb_set(policy,'{staff}',coalesce((
 select jsonb_agg(person||jsonb_build_object('permissions',
  (select jsonb_object_agg(action,jsonb_build_object('mode',case
   when action in ('orders','serve','draft-edit','kot-send') then 'allowed'
   when action in ('billing','shift') and person->>'role'<>'Waiter' then 'allowed'
   when action in ('cash-movement','availability','hardware','reports') and person->>'role'='Manager' then 'allowed'
   when action in ('discount','complimentary','cancel-sent','refund','settled-correction') and person->>'role'='Manager' then 'approval'
   when action='cancel-sent' and person->>'role'='Waiter' then 'approval'
   else 'blocked' end)) from unnest(array['orders','serve','draft-edit','kot-send','billing','shift','cash-movement','availability','hardware','business-settings','discount','complimentary','cancel-sent','refund','settled-correction','reprint','drawer','price','closed-shift','staff','reports']) action)
  || coalesce(person->'permissions','{}')))
 from jsonb_array_elements(branch_policy.policy->'staff') person),'[]'));
insert into public.owner_policy_history(branch_id,actor_id,version,action,changes)
 select branch_id,updated_by,version,'capability_migration','{"description":"Existing defaults preserved as explicit grants; branch acknowledgement required"}' from public.owner_branch_policy;

create or replace function public.hub_staff_exchange(device_secret text,ack_version bigint,events jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target uuid; result jsonb; e jsonb;
begin
 select branch_id into target from public.pos_primary_hubs where device_hash=sha256(convert_to(device_secret,'UTF8')) and length(device_secret)=64;
 if target is null then raise exception 'Activated device required' using errcode='42501'; end if;
 if jsonb_typeof(events) is distinct from 'array' or jsonb_array_length(events)>100 then raise exception 'Invalid event batch'; end if;
 update public.owner_branch_policy set applied_version=case when active and ack_version=version then ack_version else applied_version end,last_contact=now() where branch_id=target;
 for e in select * from jsonb_array_elements(events) loop insert into public.owner_branch_events(branch_id,id,event) values(target,e->>'id',e) on conflict do nothing; end loop;
 select policy into result from public.owner_branch_policy where branch_id=target and active;
 return result;
end $$;

create function public.hub_branch_configuration_status(device_secret text,attempt_version bigint,apply_error text,configuration jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
 select branch_id into target from public.pos_primary_hubs where device_hash=sha256(convert_to(device_secret,'UTF8')) and length(device_secret)=64;
 if target is null then raise exception 'Activated device required' using errcode='42501'; end if;
 update public.owner_branch_policy set last_contact=now(),last_error=left(apply_error,500),error_version=case when apply_error is null then null else attempt_version end,applied_configuration=case when apply_error is null then configuration else applied_configuration end where branch_id=target;
end $$;
revoke all on function public.hub_branch_configuration_status(text,bigint,text,jsonb) from public;
grant execute on function public.hub_branch_configuration_status(text,bigint,text,jsonb) to anon;
