-- Run in a disposable Supabase database after both migrations, with ON_ERROR_STOP=1.
begin;
insert into auth.users(id,email) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','availability-a@example.test'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','availability-b@example.test');
insert into public.tenants values('11111111-1111-4111-8111-111111111111','A'),('33333333-3333-4333-8333-333333333333','B');
insert into public.outlets values('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','A1'),('44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333','B1');
insert into public.tenant_members(tenant_id,user_id,role) values('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','owner'),('33333333-3333-4333-8333-333333333333','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','owner');
insert into public.item_channel_availability(tenant_id,outlet_id,menu_item_id,channel,is_enabled,revision,updated_at,updated_by,sync_revision)
values('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','paneer','Swiggy',false,1,now(),'hub',1),('33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444','paneer','Swiggy',true,1,now(),'hub',1);
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $$ begin
 if (select count(*) from public.item_channel_availability)<>1 then raise exception 'Availability tenant isolation failed'; end if;
 begin
  update public.item_channel_availability set is_enabled=true;
  raise exception 'Client bypassed hub authority';
 exception when insufficient_privilege then null; end;
 begin
  perform public.accept_hub_events('[]');raise exception 'Client accepted hub events';
 exception when insufficient_privilege then null; end;
 begin
  perform public.queue_menu_availability('33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444','{"id":"55555555-5555-4555-8555-555555555555","type":"availability","revision":0,"payload":{"tenantId":"33333333-3333-4333-8333-333333333333","outletId":"44444444-4444-4444-8444-444444444444"}}');raise exception 'Cross-tenant request allowed';
 exception when raise_exception then if SQLERRM='Cross-tenant request allowed' then raise; end if; end;
 perform public.queue_menu_availability('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','{"id":"66666666-6666-4666-8666-666666666666","type":"availability","revision":1,"payload":{"tenantId":"11111111-1111-4111-8111-111111111111","outletId":"22222222-2222-4222-8222-222222222222","menuId":"paneer","channel":"All","enabled":true,"expected":{"Swiggy":1}}}');
 if (select status from public.menu_availability_requests limit 1)<>'pending' then raise exception 'Request did not wait for hub'; end if;
 if (select is_enabled from public.item_channel_availability limit 1) then raise exception 'Cloud request changed accepted availability'; end if;
end $$;
reset role;
rollback;
