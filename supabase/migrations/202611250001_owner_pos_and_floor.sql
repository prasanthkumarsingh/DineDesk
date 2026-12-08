-- Stable POS reference, independent of restaurant support and activation codes.
create sequence public.pos_branch_reference_seq;
alter table public.branches add column pos_branch_code text
 default ('POS-' || upper(to_hex(nextval('public.pos_branch_reference_seq')))) not null unique;
revoke all on sequence public.pos_branch_reference_seq from public, anon, authenticated;

create function public.owner_pos_branch_code(target_branch uuid) returns text
language sql stable security definer set search_path='' as $$
 select pos_branch_code from public.branches
 where id=target_branch and public.is_branch_owner(target_branch)
$$;

create function public.hub_owner_pos_access(device_secret text) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('restaurantId',b.restaurant_id,'branchId',b.id,'code',b.pos_branch_code,
  'policyActive',exists(select 1 from public.owner_branch_policy p where p.branch_id=b.id and p.active),
  'owners',(select coalesce(jsonb_agg(m.user_id order by m.user_id),'[]')
   from public.restaurant_memberships m join auth.users u on u.id=m.user_id
   where m.restaurant_id=b.restaurant_id and m.role='owner' and u.email_confirmed_at is not null))
 from public.pos_primary_hubs h join public.branches b on b.id=h.branch_id
 where length(device_secret)=64 and h.device_hash=sha256(convert_to(device_secret,'UTF8'))
$$;
revoke all on function public.owner_pos_branch_code(uuid), public.hub_owner_pos_access(text) from public;
grant execute on function public.owner_pos_branch_code(uuid) to authenticated;
grant execute on function public.hub_owner_pos_access(text) to anon;

-- The policy is also editable through the single-branch settings RPC.
-- Protect enrolled credentials regardless of which policy-write RPC is used.
create function public.guard_owner_pos_credentials() returns trigger
language plpgsql security definer set search_path='' as $$
declare person jsonb; prior jsonb; previous_policy jsonb;
begin
 if tg_op='UPDATE' then
  previous_policy:=old.policy;
 else
  -- An upsert fires the INSERT trigger before PostgreSQL checks the key.
  select policy into previous_policy from public.owner_branch_policy where branch_id=new.branch_id;
 end if;
 for person in select p from jsonb_array_elements(new.policy->'staff') p where p->>'id' like 'pos-owner:%' loop
  select p into prior from jsonb_array_elements(previous_policy->'staff') p where p->>'id'=person->>'id';
  if prior is null or person->'credential' is distinct from prior->'credential'
   or (person->>'active'='true' and (prior->>'active' is distinct from 'true' or prior->>'assigned'='false'))
   or (person->>'name' is distinct from prior->>'name')
  then
   if person->>'id' is distinct from 'pos-owner:'||auth.uid()::text or not public.is_branch_owner(new.branch_id)
    then raise exception 'Owners must enroll or reset their own personal POS PIN' using errcode='42501'; end if;
  end if;
 end loop;
 return new;
end $$;
revoke all on function public.guard_owner_pos_credentials() from public;
create trigger guard_owner_pos_credentials before insert or update of policy on public.owner_branch_policy
 for each row execute function public.guard_owner_pos_credentials();

create or replace function public.save_branch_floor(target_restaurant uuid, target_branch uuid, expected_version bigint, new_tables jsonb, reason text, new_sections text[] default null)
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
  or (item ? 'disabled' and jsonb_typeof(item->'disabled') is distinct from 'boolean')
  or (item ? 'archived' and jsonb_typeof(item->'archived') is distinct from 'boolean')
  or (item ? 'seats' and (jsonb_typeof(item->'seats') is distinct from 'number' or item->>'seats' !~ '^[1-9][0-9]{0,2}$'))
  then raise exception 'Invalid table name, section or seat count'; end if;
 end loop;
 if (select count(*)<>count(distinct t->>'id') from jsonb_array_elements(new_tables) t) then raise exception 'Duplicate table IDs'; end if;
 if exists(select 1 from jsonb_array_elements(new_tables) t where t->>'archived' is distinct from 'true'
  group by lower(btrim(coalesce(t->>'name',t->>'id'))) having count(*)>1) then raise exception 'Table labels must be unique'; end if;
 select * into floor from public.branch_floor where branch_id=target_branch for update;
 if not found then raise exception 'Waiting for the branch hub to send its current floor'; end if;
 sections_to_save:=array(select distinct section from (select unnest(coalesce(new_sections,floor.sections)) section union all select t->>'section' from jsonb_array_elements(new_tables) t) items order by section);
 if cardinality(sections_to_save)>2000 or exists(select 1 from unnest(sections_to_save) s where coalesce(length(btrim(s)),0) not between 1 and 120) then raise exception 'Invalid floor section'; end if;
 if floor.version is distinct from expected_version then raise exception 'Floor changed; refresh and try again'; end if;
 if floor.version<>floor.applied_version and floor.last_error is null then raise exception 'Waiting for counter to apply the previous floor change'; end if;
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

