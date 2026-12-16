\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email, email_confirmed_at) values
  ('a0010000-0000-4000-8000-000000000001', 'pos-admin@example.test', now()),
  ('a0010000-0000-4000-8000-000000000002', 'pos-owner@example.test', now());
insert into public.company_staff values ('a0010000-0000-4000-8000-000000000001', 'admin');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a0010000-0000-4000-8000-000000000001', true);

do $$
declare
  a uuid := public.company_create_restaurant('Restaurant A', array['Beach Road']);
  b uuid := public.company_create_restaurant('Restaurant B', array['Beach Road', 'MVP']);
  beach uuid := (select id from public.branches where restaurant_id = b and name = 'Beach Road');
  mvp uuid := (select id from public.branches where restaurant_id = b and name = 'MVP');
  expired text;
  replaced text;
  revoked text;
  code text;
  other_code text;
  invitation uuid;
begin
  begin
    perform public.company_create_restaurant('Missing branch', array[]::text[]);
    raise exception 'Zero branches accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.company_add_branch(a, '  ');
    raise exception 'Blank branch accepted';
  exception when check_violation then null;
  end;
  perform public.company_add_branch(a, 'Later branch');
  if (select count(*) from public.branches where restaurant_id = a) <> 2 then
    raise exception 'Branch was not added';
  end if;
  begin
    perform public.company_pos_code(a, beach, 'issue');
    raise exception 'Cross-restaurant issuance succeeded';
  exception when raise_exception then
    if sqlerrm <> 'Branch not found' then raise; end if;
  end;
  revoked := public.company_pos_code(b, beach, 'issue')->>'code';
  perform public.company_pos_code(b, beach, 'revoke');
  replaced := public.company_pos_code(b, beach, 'issue')->>'code';
  code := public.company_pos_code(b, beach, 'issue')->>'code';
  expired := public.company_pos_code(b, mvp, 'issue')->>'code';
  invitation := public.company_invite_owner(b, 'pos-owner@example.test');
  if not exists (select 1 from public.company_owner_access()
    where restaurant_id = b and not owner_active and invite_status = 'Pending' and expires_at > now()) then
    raise exception 'Pending invitation missing';
  end if;
  perform set_config('test.a', a::text, true);
  perform set_config('test.b', b::text, true);
  perform set_config('test.beach', beach::text, true);
  perform set_config('test.mvp', mvp::text, true);
  perform set_config('test.revoked', revoked, true);
  perform set_config('test.replaced', replaced, true);
  perform set_config('test.expired', expired, true);
  perform set_config('test.code', code, true);
  perform set_config('test.invite', invitation::text, true);
end $$;

reset role;
update public.pos_setup_codes set expires_at = clock_timestamp() - interval '1 minute'
  where code_hash = sha256(convert_to(current_setting('test.expired'), 'UTF8'));
set local role anon;

do $$
declare
  b uuid := current_setting('test.b')::uuid;
  beach uuid := current_setting('test.beach')::uuid;
  mvp uuid := current_setting('test.mvp')::uuid;
  code text := current_setting('test.code');
  device text := repeat('1',64);
begin
  if has_table_privilege('public.pos_setup_codes', 'select') or has_table_privilege('public.pos_primary_hubs', 'select')
    or has_function_privilege('public.company_pos_code(uuid,uuid,text)', 'execute') then
    raise exception 'Anonymous credentials have administrative privileges';
  end if;
  if public.pos_setup_exchange(current_setting('test.expired'))->>'error' is distinct from 'invalid_code'
    or public.pos_setup_exchange(current_setting('test.revoked'))->>'error' is distinct from 'invalid_code'
    or public.pos_setup_exchange(current_setting('test.replaced'))->>'error' is distinct from 'invalid_code' then
    raise exception 'An expired, revoked or replaced code was accepted';
  end if;
  -- Leaving a preview without confirming is equivalent to cancel.
  if public.pos_setup_exchange(code)->>'branchId' is distinct from beach::text
    or public.pos_setup_exchange(code)->>'restaurantName' is distinct from 'Restaurant B' then
    raise exception 'Preview was consumed or returned the wrong branch';
  end if;
  if public.pos_setup_exchange(code, device, b, mvp)->>'error' is distinct from 'branch_mismatch' then
    raise exception 'Confirmation ignored the previewed branch';
  end if;
  if public.pos_setup_exchange(code, device, b, beach)->>'branchId' is distinct from beach::text
    or public.pos_setup_exchange(code, repeat('2',64), b, beach)->>'error' is distinct from 'branch_active' then
    raise exception 'Primary hub exclusivity failed';
  end if;
end $$;

reset role;
update public.pos_setup_codes set expires_at = clock_timestamp() - interval '1 minute'
  where code_hash = sha256(convert_to(current_setting('test.code'), 'UTF8'));
set local role anon;
do $$
begin
  if public.pos_setup_exchange(current_setting('test.code'), repeat('1',64),
    current_setting('test.b')::uuid, current_setting('test.beach')::uuid)->>'branchId'
      is distinct from current_setting('test.beach') then
    raise exception 'Lost-response recovery failed after expiration';
  end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a0010000-0000-4000-8000-000000000002', true);
do $$
declare
  b uuid := current_setting('test.b')::uuid;
  mvp uuid := current_setting('test.mvp')::uuid;
begin
  if public.accept_owner_invitation(current_setting('test.invite')::uuid) is distinct from b then
    raise exception 'Owner invitation accepted for the wrong restaurant';
  end if;
  if not exists (select 1 from public.restaurant_memberships where restaurant_id = b and role = 'owner') then
    raise exception 'Owner acceptance did not create an independent membership';
  end if;
  begin
    perform public.company_pos_code(b, mvp, 'issue');
    raise exception 'Owner issued a POS setup code';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.company_pos_code(b, mvp, 'revoke');
    raise exception 'Owner revoked a POS setup code';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claim.sub', 'a0010000-0000-4000-8000-000000000001', true);
do $$
declare a uuid := current_setting('test.a')::uuid; b uuid := current_setting('test.b')::uuid;
begin
  if exists (select 1 from public.company_pos_status(a) where status <> 'Not activated')
    or (select status from public.company_pos_status(b) where branch_id = current_setting('test.mvp')::uuid) is distinct from 'Not activated'
    or (select status from public.company_pos_status(b) where branch_id = current_setting('test.beach')::uuid) is distinct from 'Activated'
    or not exists (select 1 from public.company_owner_access() where restaurant_id = b and owner_active) then
    raise exception 'Incorrect company status or isolation';
  end if;
  begin
    perform public.company_pos_code(b, current_setting('test.beach')::uuid, 'issue');
    raise exception 'An active primary PC was replaced';
  exception when raise_exception then
    if sqlerrm not like 'This branch already has a primary POS.%' then raise; end if;
  end;
  perform set_config('test.other_code',
    public.company_pos_code(b, current_setting('test.mvp')::uuid, 'issue')->>'code', true);
end $$;

set local role anon;
do $$
begin
  if public.pos_setup_exchange(current_setting('test.other_code'), repeat('1', 64),
    current_setting('test.b')::uuid, current_setting('test.mvp')::uuid)->>'error' is distinct from 'device_active' then
    raise exception 'An active PC was assigned a second branch';
  end if;
end $$;

reset role;
do $$
begin
  if (select count(*) from public.pos_activation_audit where action = 'activated') <> 1
    or (select count(*) from public.pos_activation_audit where action = 'replaced') <> 1
    or (select count(*) from public.pos_activation_audit where action = 'revoked') <> 1 then
    raise exception 'Activation audit records are inconsistent';
  end if;
end $$;
insert into public.branch_business_records (branch_id,kind,entity_id,version,body_hash,body)
  values (current_setting('test.beach')::uuid,'order','sale-before-uninstall',1,repeat('a',64),'{"total":1500}');
set local role anon;
do $$
declare
  restaurant uuid := current_setting('test.b')::uuid;
  branch uuid := current_setting('test.beach')::uuid;
  device text := repeat('1',64);
begin
  if public.pos_release_counter(device,current_setting('test.a')::uuid,branch)->>'error' is distinct from 'assignment_mismatch'
    or public.pos_release_counter(repeat('2',64),restaurant,branch)->>'error' is distinct from 'assignment_mismatch'
    or public.pos_setup_exchange(current_setting('test.code'),device,restaurant,branch)->>'branchId' is distinct from branch::text then
    raise exception 'A mismatched release changed the assignment';
  end if;
  if public.pos_release_counter(device,restaurant,branch)->>'error' is distinct from 'approval_required' then
    raise exception 'Unapproved removal succeeded';
  end if;
end $$;
reset role;
set local role authenticated;
do $$
declare
  restaurant uuid := current_setting('test.b')::uuid;
  branch uuid := current_setting('test.beach')::uuid;
begin
  perform public.company_pos_release(restaurant,branch,
    (public.company_pos_details(restaurant,branch)->>'device')::uuid,'release','Fixture uninstall',true,false);
end $$;
reset role;
set local role anon;
do $$
declare
  restaurant uuid := current_setting('test.b')::uuid;
  branch uuid := current_setting('test.beach')::uuid;
  device text := repeat('1',64);
begin
  if public.pos_release_counter(device,restaurant,branch)->>'released' is distinct from 'true'
    or public.pos_release_counter(device,restaurant,branch)->>'released' is distinct from 'true'
    or public.pos_setup_exchange(current_setting('test.code'),device,restaurant,branch)->>'error' is distinct from 'invalid_code' then
    raise exception 'Release did not revoke the assignment with a durable receipt';
  end if;
end $$;
reset role;
set local role authenticated;
select set_config('test.new_code',public.company_pos_code(current_setting('test.b')::uuid,current_setting('test.beach')::uuid,'issue')->>'code',true);
reset role;
set local role anon;
do $$
declare
  restaurant uuid := current_setting('test.b')::uuid;
  branch uuid := current_setting('test.beach')::uuid;
  device text := repeat('2',64);
begin
  if public.pos_setup_exchange(current_setting('test.new_code'),device,restaurant,branch)->>'branchId' is distinct from branch::text
    or public.pos_release_counter(repeat('1',64),restaurant,branch)->>'released' is distinct from 'true'
    or public.pos_setup_exchange(current_setting('test.new_code'),device,restaurant,branch)->>'branchId' is distinct from branch::text then
    raise exception 'The former counter could affect a replacement assignment';
  end if;
end $$;
reset role;
do $$
begin
  if (select body from public.branch_business_records where entity_id='sale-before-uninstall') is distinct from '{"total":1500}'::jsonb
    or (select count(*) from public.pos_activation_audit where action='released') <> 1 then
    raise exception 'Release changed cloud sales data or duplicated the audit';
  end if;
end $$;
rollback;
