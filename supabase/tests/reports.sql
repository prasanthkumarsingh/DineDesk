-- Disposable migrated Supabase database only: psql -v ON_ERROR_STOP=1 -f supabase/tests/reports.sql
begin;
insert into auth.users(id,email) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','reports-owner@example.test'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','reports-manager@example.test');
insert into public.tenants values('11111111-1111-4111-8111-111111111111','A'),('33333333-3333-4333-8333-333333333333','B');
insert into public.outlets values('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','A1'),('55555555-5555-4555-8555-555555555555','11111111-1111-4111-8111-111111111111','A2'),('44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','B1');
insert into public.tenant_members(tenant_id,user_id,role,permissions) values('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','owner',array['reports-view','reports-export']),('11111111-1111-4111-8111-111111111111','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','manager',array['reports-view']);
insert into public.report_outlet_access values('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
select public.accept_report_snapshot('{"tenantId":"11111111-1111-4111-8111-111111111111","outletId":"22222222-2222-4222-8222-222222222222","revision":3,"invoices":[{"id":"INV-1","total":100}]}',0);
select public.accept_report_snapshot('{"tenantId":"11111111-1111-4111-8111-111111111111","outletId":"22222222-2222-4222-8222-222222222222","revision":3,"invoices":[{"id":"INV-1","total":999}]}',0);
select public.accept_report_snapshot('{"tenantId":"11111111-1111-4111-8111-111111111111","outletId":"22222222-2222-4222-8222-222222222222","revision":2,"invoices":[]}',0);
select public.accept_report_snapshot('{"tenantId":"11111111-1111-4111-8111-111111111111","outletId":"55555555-5555-4555-8555-555555555555","revision":1,"invoices":[]}',0);
select public.accept_report_snapshot('{"tenantId":"33333333-3333-4333-8333-333333333333","outletId":"44444444-4444-4444-8444-444444444444","revision":1,"invoices":[]}',0);
do $$ begin
 if (select body->'invoices'->0->>'total' from public.report_snapshots where outlet_id='22222222-2222-4222-8222-222222222222')<>'100' then raise exception 'Replay changed totals'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $$ begin
 if (select count(*) from public.read_report_snapshots(false))<>2 then raise exception 'Owner tenant isolation failed'; end if;
 if (select count(*) from public.read_report_snapshots(true))<>2 then raise exception 'Owner export failed'; end if;
 begin perform * from public.report_snapshots;raise exception 'Direct snapshot read allowed';exception when insufficient_privilege then null;end;
 begin perform public.accept_report_snapshot('{}',0);raise exception 'Client snapshot write allowed';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true);
do $$ begin
 if (select count(*) from public.read_report_snapshots(false))<>1 then raise exception 'Outlet restriction failed'; end if;
 if (select count(*) from public.read_report_snapshots(true))<>0 then raise exception 'Export permission bypassed'; end if;
end $$;
reset role;
update public.tenant_members set permissions='{}' where user_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
set local role authenticated;
do $$ begin
 if (select count(*) from public.read_report_snapshots(false))<>0 then raise exception 'Revoked permission still active'; end if;
end $$;
reset role;
rollback;
