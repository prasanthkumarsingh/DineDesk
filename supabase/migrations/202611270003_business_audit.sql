alter table public.branch_floor_audit add column performed_by jsonb;
alter table public.owner_policy_history add column performed_by jsonb;
alter table public.company_audit add column performed_by jsonb;
alter table public.pos_activation_audit add column performed_by jsonb;

create function public.snapshot_business_actor() returns trigger
language plpgsql security definer set search_path='' as $$
declare profile text; actor_role text;
begin
 if new.actor_id is null then return new; end if;
 select coalesce(nullif(raw_user_meta_data->>'full_name',''),nullif(raw_user_meta_data->>'name',''))
 into profile from auth.users where id=new.actor_id;
 actor_role:=case when exists(select 1 from public.company_staff where user_id=new.actor_id)
 then 'Company Support' else 'Owner' end;
 new.performed_by:=jsonb_strip_nulls(jsonb_build_object('id',new.actor_id,'name',left(profile,120),'role',actor_role));
 return new;
end $$;
revoke all on function public.snapshot_business_actor() from public;
create trigger floor_actor before insert on public.branch_floor_audit for each row execute function public.snapshot_business_actor();
create trigger policy_actor before insert on public.owner_policy_history for each row execute function public.snapshot_business_actor();
create trigger activation_actor before insert on public.pos_activation_audit for each row execute function public.snapshot_business_actor();
create trigger company_actor before insert on public.company_audit for each row execute function public.snapshot_business_actor();

-- Do not allow a later owner policy to restore a previously removed item.
create function public.guard_removed_menu_items() returns trigger
language plpgsql set search_path='' as $$
declare item jsonb;
begin
 for item in select * from jsonb_array_elements(coalesce(new.policy#>'{business,menu}','[]')) loop
  if item ? 'archived' and (jsonb_typeof(item->'archived') is distinct from 'boolean' or
   (item->>'archived'='true' and (item->>'active' is distinct from 'false' or coalesce(length(btrim(item->>'archiveReason')),0) not between 1 and 500)))
  then raise exception 'Invalid removed menu item'; end if;
 end loop;
 if tg_op='UPDATE' and exists(
  select 1 from jsonb_array_elements(coalesce(old.policy#>'{business,menu}','[]')) old_item
  where old_item->>'archived'='true' and not exists(
   select 1 from jsonb_array_elements(coalesce(new.policy#>'{business,menu}','[]')) new_item
   where new_item->>'id'=old_item->>'id' and new_item->>'archived'='true'))
 then raise exception 'Removed menu items must retain their historical records'; end if;
 return new;
end $$;
create trigger keep_removed_menu_items before insert or update of policy on public.owner_branch_policy
 for each row execute function public.guard_removed_menu_items();

create function public.read_branch_floor_audit(target_restaurant uuid,target_branch uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform public.require_floor_access(target_restaurant,target_branch);
 return (select coalesce(jsonb_agg(to_jsonb(a)),'[]') from (
  select * from public.branch_floor_audit where branch_id=target_branch and restaurant_id=target_restaurant
  order by id desc limit 1000
 ) a);
end $$;
revoke all on function public.read_branch_floor_audit(uuid,uuid) from public;
grant execute on function public.read_branch_floor_audit(uuid,uuid) to authenticated;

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
 insert into public.owner_policy_history(branch_id,actor_id,version,changes) values(target_branch,auth.uid(),next_version,jsonb_build_object('before',(select coalesce(jsonb_agg(s-'credential'),'[]') from jsonb_array_elements(coalesce(old_policy->'staff','[]')) s),'after',(select jsonb_agg(s-'credential') from jsonb_array_elements(new_policy->'staff') s),'before_business',old_policy->'business','business',new_policy->'business'));
 return next_version;
end $$;

