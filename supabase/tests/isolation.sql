-- Run against a disposable Supabase local database after migration, with psql ON_ERROR_STOP=1.
begin;
insert into auth.users(id,email) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','owner-a@example.test'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','owner-b@example.test');
insert into public.tenants values('11111111-1111-4111-8111-111111111111','A'),('33333333-3333-4333-8333-333333333333','B');
insert into public.outlets values('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','A1'),('44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','B1');
insert into public.tenant_members(tenant_id,user_id,role) values('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','owner'),('33333333-3333-4333-8333-333333333333','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','owner');
insert into public.outlet_events values('33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444','55555555-5555-4555-8555-555555555555','{}',now());
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $$ begin
 if (select count(*) from public.tenants)<>1 then raise exception 'Tenant read isolation failed'; end if;
 if (select count(*) from public.outlets)<>1 then raise exception 'Outlet read isolation failed'; end if;
 if (select count(*) from public.outlet_events)<>0 then raise exception 'Event read isolation failed'; end if;
 begin
  insert into public.outlet_events(tenant_id,outlet_id,id,payload) values('33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444','66666666-6666-4666-8666-666666666666','{}');
  raise exception 'Cross tenant insert incorrectly allowed';
 exception when insufficient_privilege then null; end;
end $$;
rollback;
