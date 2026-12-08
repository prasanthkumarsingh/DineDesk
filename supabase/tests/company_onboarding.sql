\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email, email_confirmed_at)
values
 ('b1900000-0000-4000-8000-000000000001', 'admin@example.test', now()),
 ('b1900000-0000-4000-8000-000000000002', 'owner-a@example.test', now()),
 ('b1900000-0000-4000-8000-000000000003', 'owner-b@example.test', now()),
 ('b1900000-0000-4000-8000-000000000004', 'staff@example.test', now());
insert into public.company_staff values ('b1900000-0000-4000-8000-000000000001', 'admin');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b1900000-0000-4000-8000-000000000001', true);
do $$
declare
  restaurant_a uuid;
  restaurant_b uuid;
  invite_a uuid;
begin
  restaurant_a := public.company_create_restaurant('Juniper Kitchen', array['Market', 'Riverside']);
  restaurant_b := public.company_create_restaurant('Cobalt Cafe', array['Park', 'Station']);
  perform public.company_invite_owner(restaurant_a, 'owner-a@example.test');
  invite_a := public.company_invite_owner(restaurant_a, ' OWNER-A@example.test ');
  perform set_config('test.restaurant_a', restaurant_a::text, true);
  perform set_config('test.restaurant_b', restaurant_b::text, true);
  perform set_config('test.invite_a', invite_a::text, true);
  perform set_config('test.invite_b', public.company_invite_owner(restaurant_b, 'owner-b@example.test')::text, true);
  if (select count(*) from public.restaurants) <> 2
    or (select count(*) from public.branches) <> 4
    or (select count(*) from public.owner_invitations where revoked_at is not null) <> 1 then
    raise exception 'Company onboarding or invitation replacement failed';
  end if;
  begin
    perform public.company_create_restaurant('Rolled back', array['Duplicate', 'Duplicate']);
    raise exception 'Duplicate branch names were accepted';
  exception when unique_violation then null;
  end;
  if exists (select 1 from public.restaurants where name = 'Rolled back') then
    raise exception 'Failed onboarding left a restaurant behind';
  end if;
end $$;

-- A matching address must be verified at acceptance.
reset role;
update auth.users set email_confirmed_at = null where id = 'b1900000-0000-4000-8000-000000000003';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'b1900000-0000-4000-8000-000000000003', true);
do $$
begin
  begin
    perform public.accept_owner_invitation(current_setting('test.invite_b')::uuid);
    raise exception 'Unverified email accepted an invitation';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
update auth.users set email_confirmed_at = now() where id = 'b1900000-0000-4000-8000-000000000003';
set local role authenticated;

do $$
declare
  restaurant_a uuid := current_setting('test.restaurant_a')::uuid;
  restaurant_b uuid := current_setting('test.restaurant_b')::uuid;
  invite_a uuid := current_setting('test.invite_a')::uuid;
  invite_b uuid := current_setting('test.invite_b')::uuid;
  me uuid;
  mine uuid;
  other uuid;
  my_invite uuid;
  other_invite uuid;
begin
  for i in 2..3 loop
    me := ('b1900000-0000-4000-8000-00000000000' || i)::uuid;
    mine := case when i = 2 then restaurant_a else restaurant_b end;
    other := case when i = 2 then restaurant_b else restaurant_a end;
    my_invite := case when i = 2 then invite_a else invite_b end;
    other_invite := case when i = 2 then invite_b else invite_a end;
    perform set_config('request.jwt.claim.sub', me::text, true);
    -- The first pass has already consumed owner A's invitation by the time B checks it.
    if public.owner_invitation_status(my_invite) <> 'ready'
      or public.owner_invitation_status(other_invite) <> (case when i = 2 then 'different_email' else 'unavailable' end) then
      raise exception 'Unexpected invitation status for verified account';
    end if;
    if exists (select 1 from public.restaurants) then
      raise exception 'Owner can read restaurants before accepting';
    end if;
    begin
      perform public.accept_owner_invitation(other_invite);
      raise exception 'Wrong email accepted an invitation';
    exception when insufficient_privilege then null;
    end;
    if public.accept_owner_invitation(my_invite) <> mine then
      raise exception 'Invitation linked the wrong restaurant';
    end if;
    if public.owner_invitation_status(my_invite) <> 'unavailable' then
      raise exception 'Accepted invitation still appears available';
    end if;
    begin
      perform public.accept_owner_invitation(my_invite);
      raise exception 'Invitation was reusable';
    exception when insufficient_privilege then null;
    end;
    if (select count(*) from public.restaurants) <> 1
      or not exists (select 1 from public.restaurants where id = mine)
      or exists (select 1 from public.restaurants where id = other)
      or (select count(*) from public.branches) <> 2
      or (select count(*) from public.branches where restaurant_id = mine) <> 2
      or exists (select 1 from public.branches where restaurant_id = other)
      or exists (select 1 from public.company_audit)
      or exists (select id from public.owner_invitations) then
      raise exception 'Owner restaurant, branch or company isolation failed';
    end if;
    begin
      update public.restaurants set name = 'Changed' where id = other;
      raise exception 'Direct cross-restaurant UPDATE was permitted';
    exception when insufficient_privilege then null;
    end;
    begin
      update public.branches set name = 'Changed' where restaurant_id = other;
      raise exception 'Direct cross-branch UPDATE was permitted';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.company_staff values (me, 'admin');
      raise exception 'Owner granted themselves company admin';
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.restaurant_memberships values (other, me, 'owner');
      raise exception 'Owner granted themselves another restaurant';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.company_invite_owner(other, 'new-owner@example.test');
      raise exception 'Owner called the company invitation function';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.company_create_restaurant('Unauthorized', array['Branch']);
      raise exception 'Owner called the company onboarding function';
    exception when insufficient_privilege then null;
    end;
  end loop;
end $$;

reset role;
insert into public.restaurant_memberships
values (current_setting('test.restaurant_a')::uuid, 'b1900000-0000-4000-8000-000000000004', 'staff');
insert into public.branch_permissions
select restaurant_id, id, 'b1900000-0000-4000-8000-000000000004'
from public.branches where restaurant_id = current_setting('test.restaurant_a')::uuid and name = 'Market';
set local role authenticated;
select set_config('request.jwt.claim.sub', 'b1900000-0000-4000-8000-000000000004', true);
do $$
begin
  if (select count(*) from public.restaurants) <> 1
    or (select array_agg(name) from public.branches) is distinct from array['Market'] then
    raise exception 'Staff branch permissions failed';
  end if;
end $$;

select set_config('request.jwt.claim.sub', 'b1900000-0000-4000-8000-000000000001', true);
do $$
begin
  if (select count(*) from public.company_audit) <> 7
    or (select count(*) from public.owner_invitations where accepted_at is not null) <> 2 then
    raise exception 'Audit or invitation state is incomplete';
  end if;
end $$;

set local role anon;
do $$
begin
  begin
    perform 1 from public.restaurants;
    raise exception 'Anonymous restaurant read was permitted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.accept_owner_invitation(current_setting('test.invite_a')::uuid);
    raise exception 'Anonymous invitation RPC was permitted';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
