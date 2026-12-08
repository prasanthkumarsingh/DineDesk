begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('41000000-0000-0000-0000-000000000001','ops-admin@example.test',now()),
 ('41000000-0000-0000-0000-000000000002','ops-owner@example.test',now());
insert into public.company_staff values ('41000000-0000-0000-0000-000000000001','admin');
insert into public.restaurants(id,name) values
 ('42000000-0000-0000-0000-000000000001','Demo Café'),
 ('42000000-0000-0000-0000-000000000002','Amogham'),
 ('42000000-0000-0000-0000-000000000003','Eight Days Kitchen'),
 ('42000000-0000-0000-0000-000000000004','Harbour Bistro'),
 ('42000000-0000-0000-0000-000000000005','Green Table');
insert into public.branches(id,restaurant_id,name) values
 ('43000000-0000-0000-0000-000000000001','42000000-0000-0000-0000-000000000001','Beach Road'),
 ('43000000-0000-0000-0000-000000000002','42000000-0000-0000-0000-000000000001','City Centre'),
 ('43000000-0000-0000-0000-000000000003','42000000-0000-0000-0000-000000000002','Beach Road'),
 ('43000000-0000-0000-0000-000000000004','42000000-0000-0000-0000-000000000003','Central'),
 ('43000000-0000-0000-0000-000000000005','42000000-0000-0000-0000-000000000004','Harbour'),
 ('43000000-0000-0000-0000-000000000006','42000000-0000-0000-0000-000000000005','Market Square');
insert into public.restaurant_memberships values ('42000000-0000-0000-0000-000000000004','41000000-0000-0000-0000-000000000002','owner');
insert into public.company_restaurant_sales_grants values ('41000000-0000-0000-0000-000000000001','42000000-0000-0000-0000-000000000001');
insert into public.pos_setup_codes(code_hash,branch_id,expires_at,consumed_at)
 select sha256(uuid_send(id)),id,now()+interval '1 hour',now() from public.branches where id::text like '43000000-%' and name in ('Beach Road','City Centre');
insert into public.pos_primary_hubs(branch_id,device_hash,code_hash)
 select branch_id,sha256(convert_to(branch_id::text,'UTF8')),code_hash from public.pos_setup_codes where branch_id::text like '43000000-%';
insert into public.branch_business_records(branch_id,kind,entity_id,version,body_hash,body)
 select id,'order','test-kot',1,'fixture',jsonb_build_object('tickets',jsonb_build_array(jsonb_build_object('time',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))))
 from public.branches where id in ('43000000-0000-0000-0000-000000000001','43000000-0000-0000-0000-000000000002');
insert into public.branch_business_records(branch_id,kind,entity_id,version,body_hash,body) values
 ('43000000-0000-0000-0000-000000000001','configuration','current',1,'fixture','{"settings":{"timezone":"Asia/Kolkata","businessDayCutoff":0}}');
update public.branch_business_records set body=body||jsonb_build_object('invoices',jsonb_build_array(jsonb_build_object(
 'id','fixture-bill','status','settled','time',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
 'businessDate',(now() at time zone 'Asia/Kolkata')::date,
 'gross',125000,'subtotal',125000,'tax',0,'total',125000,'lines','[]'::jsonb,'credits','[]'::jsonb,'charges','[]'::jsonb,'refunds','[]'::jsonb,
 'payments',jsonb_build_array(jsonb_build_object('id','fixture-cash','status','succeeded','method','Cash','amount',125000,
 'businessDate',(now() at time zone 'Asia/Kolkata')::date)))))
where branch_id='43000000-0000-0000-0000-000000000001' and kind='order';
insert into public.branch_business_status(branch_id,last_received,backfill_complete,pending,invalid)
 values ('43000000-0000-0000-0000-000000000001',now(),true,0,0);

set local role authenticated;
set local "request.jwt.claim.sub" = '41000000-0000-0000-0000-000000000001';
do $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
 perform public.company_save_subscription('42000000-0000-0000-0000-000000000001','Standard',today-30,today,false,null);
 perform public.company_save_subscription('42000000-0000-0000-0000-000000000002','Standard',today-30,today+7,false,null);
 perform public.company_save_subscription('42000000-0000-0000-0000-000000000003','Trial',today-30,today+8,true,null);
 perform public.company_save_subscription('42000000-0000-0000-0000-000000000004','Standard',today-30,today-1,false,null);
 perform public.company_set_workspace_block('42000000-0000-0000-0000-000000000004',true,'Support review');
end $$;
commit;
