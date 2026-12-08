-- Public support reference. The sequence guarantees uniqueness without changing UUIDs.
create sequence public.restaurant_reference_seq;
alter table public.restaurants add column restaurant_code text
 default ('DD-' || upper(to_hex(nextval('public.restaurant_reference_seq')))) not null unique;
revoke all on sequence public.restaurant_reference_seq from public, anon, authenticated;

create function public.owner_restaurant_workspace() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'restaurant_code',r.restaurant_code,
 'branches',(select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name),'[]')
 from public.branches b where b.restaurant_id=r.id)) order by r.name,r.id),'[]')
 from public.restaurants r where public.verified_sales_owner(r.id)
$$;
revoke all on function public.owner_restaurant_workspace() from public;
grant execute on function public.owner_restaurant_workspace() to authenticated;

create or replace function public.is_branch_owner(target_branch uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.branches b where b.id=target_branch and public.verified_sales_owner(b.restaurant_id))
$$;

-- Update reviewed branch drafts atomically. Branch versions prevent overwriting concurrent edits.
create function public.owner_save_staff_assignments(target_restaurant uuid, changes jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare change jsonb; branch uuid; existing jsonb;
begin
 if not public.verified_sales_owner(target_restaurant) then raise exception 'Verified restaurant owner required' using errcode='42501'; end if;
 if jsonb_typeof(changes) is distinct from 'array' or jsonb_array_length(changes) not between 1 and 100 then
  raise exception 'Select at least one branch';
 end if;
 if (select count(*)<>count(distinct c->>'branch') from jsonb_array_elements(changes) c) then raise exception 'Duplicate branch'; end if;
 for change in select value from jsonb_array_elements(changes) order by value->>'branch' loop
  branch:=(change->>'branch')::uuid;
  if not exists(select 1 from public.branches where id=branch and restaurant_id=target_restaurant) then
   raise exception 'Branch does not belong to this restaurant' using errcode='42501';
  end if;
  if exists(select 1 from jsonb_array_elements(change->'staff') p
   where (p ? 'assigned' and (jsonb_typeof(p->'assigned')<>'boolean' or p->>'assigned'='false' and p->>'active'='true'))
    or (p ? 'credential' and (coalesce(p->'credential'->>'salt','') !~ '^[0-9a-f]{32}$' or coalesce(p->'credential'->>'hash','') !~ '^[0-9a-f]{64}$')))
  then raise exception 'Invalid assignment or PIN credential'; end if;
  select policy into existing from public.owner_branch_policy where branch_id=branch;
  if exists(select 1 from jsonb_array_elements(change->'staff') p
   where p->>'id' like 'pos-owner:%' and p->>'id'<>'pos-owner:'||auth.uid()::text
   and not exists(select 1 from jsonb_array_elements(coalesce(existing->'staff','[]')) prior where prior->>'id'=p->>'id'))
  then raise exception 'Owners must enroll their own personal POS account' using errcode='42501'; end if;
  perform public.owner_save_branch_policy(branch,(change->>'version')::bigint,
   jsonb_build_object('staff',change->'staff') ||
   case when existing ? 'business' then jsonb_build_object('business',existing->'business') else '{}' end);
 end loop;
end $$;
revoke all on function public.owner_save_staff_assignments(uuid,jsonb) from public;
grant execute on function public.owner_save_staff_assignments(uuid,jsonb) to authenticated;

create table public.branch_floor (
 branch_id uuid primary key references public.branches(id),
 version bigint not null default 0,
 applied_version bigint not null default 0,
 tables jsonb not null,
 sections text[] not null default '{}',
 occupied jsonb not null default '[]',
 last_error text
);
alter table public.branch_floor enable row level security;
revoke all on public.branch_floor from public, anon, authenticated;

create table public.branch_floor_audit (
 id bigint generated always as identity primary key,
 restaurant_id uuid not null,
 branch_id uuid not null,
 actor_id uuid not null,
 reason text not null,
 version bigint not null,
 before_tables jsonb not null,
 after_tables jsonb not null,
 before_sections text[] not null,
 after_sections text[] not null,
 created_at timestamptz not null default now(),
 foreign key (restaurant_id,branch_id) references public.branches(restaurant_id,id)
);
alter table public.branch_floor_audit enable row level security;
revoke all on public.branch_floor_audit from public, anon, authenticated;

create function public.require_floor_access(target_restaurant uuid, target_branch uuid) returns void
language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select 1 from public.branches where id=target_branch and restaurant_id=target_restaurant)
 or not (public.verified_sales_owner(target_restaurant) or exists(
 select 1 from public.company_staff where user_id=auth.uid() and role='admin'))
 then raise exception 'Branch access denied' using errcode='42501'; end if;
end $$;
revoke all on function public.require_floor_access(uuid,uuid) from public;

create function public.read_branch_floor(target_restaurant uuid, target_branch uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform public.require_floor_access(target_restaurant,target_branch);
 select to_jsonb(f) into result from public.branch_floor f where branch_id=target_branch;
 return result;
end $$;

create function public.save_branch_floor(target_restaurant uuid, target_branch uuid, expected_version bigint, new_tables jsonb, reason text, new_sections text[] default null)
returns bigint language plpgsql security definer set search_path='' as $$
declare floor public.branch_floor; item jsonb; sections_to_save text[];
begin
 perform public.require_floor_access(target_restaurant,target_branch);
 if coalesce(length(btrim(reason)),0) not between 1 and 500 then raise exception 'Enter a reason for this floor change'; end if;
 if jsonb_typeof(new_tables) is distinct from 'array' or jsonb_array_length(new_tables)>2000 then raise exception 'Invalid floor'; end if;
 for item in select value from jsonb_array_elements(new_tables) loop
  if jsonb_typeof(item->'id') is distinct from 'string' or coalesce(length(btrim(item->>'id')),0) not between 1 and 120
  or jsonb_typeof(item->'section') is distinct from 'string' or coalesce(length(btrim(item->>'section')),0) not between 1 and 120
  or (item ? 'name' and (jsonb_typeof(item->'name') is distinct from 'string' or coalesce(length(btrim(item->>'name')),0) not between 1 and 120))
  or (item ? 'archived' and jsonb_typeof(item->'archived') is distinct from 'boolean')
  or (item ? 'seats' and (jsonb_typeof(item->'seats') is distinct from 'number' or item->>'seats' !~ '^[1-9][0-9]{0,2}$'))
  then raise exception 'Invalid table name, section or seat count'; end if;
 end loop;
 if (select count(*)<>count(distinct t->>'id') from jsonb_array_elements(new_tables) t) then raise exception 'Duplicate table IDs'; end if;
 select * into floor from public.branch_floor where branch_id=target_branch for update;
 if not found then raise exception 'Waiting for the branch hub to send its current floor'; end if;
 sections_to_save:=array(select distinct section from (select unnest(coalesce(new_sections,floor.sections)) section union all select t->>'section' from jsonb_array_elements(new_tables) t) items order by section);
 if cardinality(sections_to_save)>2000 or exists(select 1 from unnest(sections_to_save) s where coalesce(length(btrim(s)),0) not between 1 and 120) then raise exception 'Invalid floor section'; end if;
 if floor.version is distinct from expected_version then raise exception 'Floor changed; refresh and try again'; end if;
 if exists(select 1 from jsonb_array_elements(floor.tables) old where not exists(
  select 1 from jsonb_array_elements(new_tables) new where new->>'id'=old->>'id'
 )) then raise exception 'Archive tables to retain their IDs and history'; end if;
 if exists(select 1 from jsonb_array_elements(new_tables) t where t->>'archived'='true' and floor.occupied ? (t->>'id'))
 then raise exception 'Close or move the open order before archiving this table'; end if;
 update public.branch_floor set tables=new_tables,sections=sections_to_save,version=floor.version+1,last_error=null where branch_id=target_branch;
 insert into public.branch_floor_audit(restaurant_id,branch_id,actor_id,reason,version,before_tables,after_tables,before_sections,after_sections)
 values(target_restaurant,target_branch,auth.uid(),btrim(reason),floor.version+1,floor.tables,new_tables,floor.sections,sections_to_save);
 return floor.version+1;
end $$;

create function public.hub_floor_exchange(device_secret text, ack_version bigint, local_tables jsonb, open_tables jsonb, failed_version bigint, apply_error text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target uuid; floor public.branch_floor;
begin
 select branch_id into target from public.pos_primary_hubs where device_hash=sha256(convert_to(device_secret,'UTF8')) and length(device_secret)=64;
 if target is null then raise exception 'Activated device required' using errcode='42501'; end if;
 insert into public.branch_floor(branch_id,tables,occupied) values(target,local_tables,open_tables)
 on conflict(branch_id) do update set occupied=excluded.occupied,
 tables=case when branch_floor.version=0 then excluded.tables else branch_floor.tables end,
 applied_version=case when ack_version=branch_floor.version then ack_version else branch_floor.applied_version end,
 last_error=case when ack_version=branch_floor.version then null when failed_version=branch_floor.version then left(apply_error,500) else branch_floor.last_error end
 returning * into floor;
 return jsonb_build_object('branchId',target,'version',floor.version,'tables',floor.tables);
end $$;
revoke all on function public.read_branch_floor(uuid,uuid), public.save_branch_floor(uuid,uuid,bigint,jsonb,text,text[]), public.hub_floor_exchange(text,bigint,jsonb,jsonb,bigint,text) from public;
grant execute on function public.read_branch_floor(uuid,uuid), public.save_branch_floor(uuid,uuid,bigint,jsonb,text,text[]) to authenticated;
grant execute on function public.hub_floor_exchange(text,bigint,jsonb,jsonb,bigint,text) to anon;
