alter table public.branch_floor add column counter_response_at timestamptz,
 add column retry_count integer not null default 0;

create or replace function public.read_branch_floor(target_restaurant uuid, target_branch uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform public.require_floor_access(target_restaurant,target_branch);
 select to_jsonb(f)||jsonb_build_object('change',(
  select jsonb_build_object('reason',a.reason,'created_at',a.created_at,'labels',array(
   select distinct coalesce(t->>'name',t->>'id') from jsonb_array_elements(a.after_tables) t
   where not exists(select 1 from jsonb_array_elements(a.before_tables) old where old=t)
  )) from public.branch_floor_audit a where a.branch_id=f.branch_id and a.version=f.version order by a.id desc limit 1
 )) into result from public.branch_floor f where f.branch_id=target_branch;
 return result;
end $$;

create function public.retry_branch_floor(target_restaurant uuid,target_branch uuid,expected_version bigint,expected_retry integer)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform public.require_floor_access(target_restaurant,target_branch);
 update public.branch_floor f set retry_count=f.retry_count+1,last_error=null
 where f.branch_id=target_branch and f.version=expected_version and f.retry_count=expected_retry
  and f.applied_version<>f.version and f.last_error is not null
  and not exists(select 1 from jsonb_array_elements(f.tables) t where t->>'archived'='true' and f.occupied ? (t->>'id'));
 if not found then raise exception 'Change cannot be retried. Refresh the floor and check for open orders.'; end if;
end $$;
revoke all on function public.retry_branch_floor(uuid,uuid,bigint,integer) from public;
grant execute on function public.retry_branch_floor(uuid,uuid,bigint,integer) to authenticated;

create or replace function public.hub_floor_exchange(device_secret text, ack_version bigint, local_tables jsonb, open_tables jsonb, failed_version bigint, apply_error text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target uuid; floor public.branch_floor;
begin
 select branch_id into target from public.pos_primary_hubs where device_hash=sha256(convert_to(device_secret,'UTF8')) and length(device_secret)=64;
 if target is null then raise exception 'Activated device required' using errcode='42501'; end if;
 insert into public.branch_floor(branch_id,tables,occupied,counter_response_at) values(target,local_tables,open_tables,clock_timestamp())
 on conflict(branch_id) do update set occupied=excluded.occupied,counter_response_at=clock_timestamp(),
 tables=case when branch_floor.version=0 then excluded.tables else branch_floor.tables end,
 applied_version=case when ack_version=branch_floor.version then ack_version else branch_floor.applied_version end,
 last_error=case when ack_version=branch_floor.version then null when failed_version=branch_floor.version and coalesce((select (x->>'failedRetry')::int from jsonb_array_elements(open_tables) x where x ? 'failedRetry' limit 1),0)=branch_floor.retry_count then left(apply_error,500) else branch_floor.last_error end
 returning * into floor;
 return jsonb_build_object('branchId',target,'version',floor.version,'tables',floor.tables,'retryCount',floor.retry_count);
end $$;
