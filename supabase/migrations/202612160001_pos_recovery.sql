-- Requires 202611300001_pos_counter_release.sql.
alter table public.pos_activation_audit add column device_id uuid, add column reason text;
alter table public.pos_setup_codes add column issued_by uuid;
alter table public.pos_setup_codes alter column issued_by set default auth.uid();
alter table public.pos_activation_audit drop constraint pos_activation_audit_action_check;
alter table public.pos_activation_audit add constraint pos_activation_audit_action_check
 check(action in ('issued','revoked','replaced','activated','released','authorized'));
alter table public.pos_primary_hubs add column device_id uuid not null default gen_random_uuid(),
 add column approved_by uuid, add column approval_until timestamptz, add column release_reason text;

-- The code issuer is the authorizing admin. Old codes have no guaranteed attribution.
create function public.pos_stamp_activation() returns trigger language plpgsql set search_path='' as $$
begin
 if new.action='activated' then
  select h.device_id,c.issued_by into new.device_id,new.actor_id
   from public.pos_primary_hubs h join public.pos_setup_codes c using(code_hash)
   where h.branch_id=new.branch_id;
  new.reason := 'One-time setup code redeemed';
 end if;
 return new;
end $$;
create trigger activation_00_stamp before insert on public.pos_activation_audit
 for each row execute function public.pos_stamp_activation();

-- Serialize reuse of a retired credential even across restaurants.
create function public.pos_guard_device() returns trigger language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(encode(new.device_hash,'hex'),1));
 if exists(select from public.pos_counter_release_receipts where device_hash=new.device_hash) then
  return null;
 end if;
 return new;
end $$;
create trigger guard_device before insert on public.pos_primary_hubs
 for each row execute function public.pos_guard_device();

create function public.company_pos_details(target_restaurant uuid,target_branch uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform public.pos_require_company_admin();
 return (select jsonb_build_object('device',h.device_id,'activated',h.activated_at,'approval',h.approval_until,
  'contact',s.last_contact,'synced',case when s.last_received>=h.activated_at then s.last_received end,
  'pending',s.pending,'invalid',s.invalid,'complete',s.backfill_complete,
  'history',coalesce((select jsonb_agg(to_jsonb(a) order by a.occurred_at desc) from public.pos_activation_audit a
   where a.branch_id=b.id),'[]'::jsonb))
 from public.branches b left join public.pos_primary_hubs h on b.id=h.branch_id
 left join public.branch_business_status s on s.branch_id=b.id and s.last_contact>=h.activated_at
 where b.id=target_branch and b.restaurant_id=target_restaurant);
end $$;

-- Called only under the branch lock. Keep receipts for retries after a lost response.
create function public.pos_finish_release(h public.pos_primary_hubs,restaurant uuid,actor uuid,why text)
returns void language plpgsql set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(encode(h.device_hash,'hex'),1));
 delete from public.pos_primary_hubs where branch_id=h.branch_id and device_id=h.device_id;
 if not found then raise exception 'Assignment changed'; end if;
 insert into public.pos_counter_release_receipts values(h.device_hash,restaurant,h.branch_id);
 insert into public.pos_activation_audit(branch_id,actor_id,action,device_id,reason)
 values(h.branch_id,actor,'released',h.device_id,why);
end $$;
revoke all on function public.pos_finish_release(public.pos_primary_hubs,uuid,uuid,text) from public,anon,authenticated;

create function public.company_pos_release(target_restaurant uuid,target_branch uuid,expected_device uuid,
 operation text,reason text,confirmed boolean,accept_loss boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare h public.pos_primary_hubs; why text;
begin
 perform public.pos_require_company_admin();
 if confirmed is not true or operation is null or operation not in ('release','replace')
  or accept_loss is null or reason is null or length(btrim(reason)) not between 3 and 500 or reason !~ '[^[:space:]]'
  then raise exception 'Confirm the action and enter a reason'; end if;
 perform from public.branches where id=target_branch and restaurant_id=target_restaurant for update;
 if not found then raise exception 'Branch not found'; end if;
 select * into h from public.pos_primary_hubs where branch_id=target_branch and device_id=expected_device for update;
 if not found then raise exception 'Assignment changed. Refresh activation.'; end if;
 why:=operation || case when accept_loss then ' (unavailable PC, data risk accepted): ' else ' (verified removal): ' end || btrim(reason);
 if accept_loss then
  perform public.pos_finish_release(h,target_restaurant,auth.uid(),why);
 else
  insert into public.pos_activation_audit(branch_id,actor_id,action,device_id,reason)
  values(target_branch,auth.uid(),'authorized',h.device_id,operation || ' (30 minute approval): ' || btrim(reason));
  update public.pos_primary_hubs set approval_until=clock_timestamp()+interval '30 minutes',
   approved_by=auth.uid(),release_reason=why where branch_id=target_branch;
 end if;
 return jsonb_build_object('released',accept_loss);
end $$;

create or replace function public.pos_release_counter(device_secret text,expected_restaurant uuid,expected_branch uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare digest bytea; h public.pos_primary_hubs;
begin
 if device_secret is null or device_secret !~ '^[0-9a-f]{64}$' then return '{"error":"assignment_mismatch"}'; end if;
 digest:=sha256(convert_to(device_secret,'UTF8'));
 perform from public.branches where id=expected_branch and restaurant_id=expected_restaurant for update;
 if not found then return '{"error":"assignment_mismatch"}'; end if;
 select * into h from public.pos_primary_hubs where branch_id=expected_branch and device_hash=digest for update;
 if not found then
  if exists(select from public.pos_counter_release_receipts where device_hash=digest and restaurant_id=expected_restaurant and branch_id=expected_branch)
   and not exists(select from public.pos_primary_hubs where device_hash=digest)
   then return '{"released":true}'; end if;
  return '{"error":"assignment_mismatch"}';
 end if;
 if h.approval_until is null or h.approval_until<=clock_timestamp() or not exists(
  select from public.company_staff where user_id=h.approved_by and role='admin')
 then return '{"error":"approval_required"}'; end if;
 perform public.pos_finish_release(h,expected_restaurant,h.approved_by,h.release_reason);
 return '{"released":true}';
end $$;

revoke all on function public.company_pos_details(uuid,uuid),public.company_pos_release(uuid,uuid,uuid,text,text,boolean,boolean) from public,anon;
grant execute on function public.company_pos_details(uuid,uuid),public.company_pos_release(uuid,uuid,uuid,text,text,boolean,boolean) to authenticated;

-- Hold the assignment through delivery commit so release cannot race an in-flight upload.
alter function public.hub_business_exchange(text,uuid,uuid,jsonb,jsonb) rename to pos_deliver_locked;
revoke all on function public.pos_deliver_locked(text,uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
create function public.hub_business_exchange(device_secret text,restaurant_id uuid,branch_id uuid,records jsonb,delivery_status jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform from public.pos_primary_hubs h where h.branch_id=$3 and h.device_hash=sha256(convert_to($1,'UTF8')) for share;
 if not found then raise exception 'Activated branch identity required' using errcode='42501'; end if;
 return public.pos_deliver_locked($1,$2,$3,$4,$5);
end $$;
revoke all on function public.hub_business_exchange(text,uuid,uuid,jsonb,jsonb) from public,authenticated;
grant execute on function public.hub_business_exchange(text,uuid,uuid,jsonb,jsonb) to anon;

-- Fresh hubs must continue the version chains for branch-wide reporting snapshots.
alter function public.pos_setup_exchange(text,text,uuid,uuid) rename to pos_exchange_locked;
revoke all on function public.pos_exchange_locked(text,text,uuid,uuid) from public,anon,authenticated;
create function public.pos_setup_exchange(setup_code text,device_secret text default null,
 expected_restaurant uuid default null,expected_branch uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.pos_exchange_locked($1,$2,$3,$4);
 if device_secret is null or result ? 'error' then return result; end if;
 return result || jsonb_build_object('heads',coalesce((
  select jsonb_agg(jsonb_build_object('kind',kind,'id',entity_id,'version',version,'hash',body_hash,'body',body))
  from public.branch_business_records where branch_id=expected_branch and
   (kind,entity_id) in (('configuration','current'),('staff','directory'),('printing','standalone-tests'))
 ),'[]'::jsonb));
end $$;
revoke all on function public.pos_setup_exchange(text,text,uuid,uuid) from public,authenticated;
grant execute on function public.pos_setup_exchange(text,text,uuid,uuid) to anon;
