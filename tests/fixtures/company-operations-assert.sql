begin;
set local role authenticated;
set local "request.jwt.claim.sub" = '41000000-0000-0000-0000-000000000001';
do $$
declare overview jsonb; filtered jsonb; latest bigint;
 restaurant uuid := '42000000-0000-0000-0000-000000000004';
 today date := (now() at time zone 'Asia/Kolkata')::date;
begin
 overview:=public.company_directory(include_overview=>true);
 assert overview->'metrics' = '{"total":5,"recent":1,"expiring":2,"blocked":1}', 'Distinct restaurant counts and dates';
 assert overview->'metrics'->'total' = public.company_directory()->'total';
 assert overview->'metrics'->'recent' = public.company_directory(activity_filter=>'recent')->'total';
 assert overview->'metrics'->'expiring' = public.company_directory(subscription_filter=>'Expiring soon')->'total';
 assert overview->'metrics'->'blocked' = public.company_directory(access_filter=>'blocked')->'total';
 assert public.company_directory(subscription_filter=>'Not configured')->'total' = '1';
 assert public.company_directory(subscription_filter=>'Expired')->'total' = '1';
 assert public.company_directory(subscription_filter=>'Trial')->'total' = '1';
 assert public.company_directory(activation_filter=>'activated',activity_filter=>'no-recent')->'total' = '1';
 filtered:=public.company_directory(search_text=>'Beach Road');
 assert filtered->'total' = '2' and filtered->'rows'->0->>'name'='Amogham' and filtered->'rows'->1->>'name'='Demo Café';
 assert public.company_directory(search_text=>'43000000-0000-0000-0000-000000000003')->'total' = '1';
 assert public.company_directory(search_text=>filtered->'rows'->0->>'restaurant_code')->'total' = '1';
 assert public.company_directory(sales_only=>true)->'total' = '1';
 begin
  perform public.company_sales_report(restaurant);
  raise exception 'Sales grant bypass';
 exception when insufficient_privilege then null;
 end;
 filtered:=public.company_directory(target_restaurant=>restaurant);
 latest:=(filtered->'terms'->0->>'id')::bigint;
 perform public.company_save_subscription(restaurant,'Standard',today,(date_trunc('month',today::timestamp)+interval '1 year')::date+extract(day from today)::int-2,false,latest);
 assert (public.company_directory(include_overview=>true)->'metrics'->'expiring') = '2';
 assert public.company_directory(subscription_filter=>'Expired')->'total' = '0';
 assert public.company_directory(subscription_filter=>'Expiring soon')->'total' = '2';
 assert jsonb_array_length(public.company_directory(target_restaurant=>restaurant)->'terms') = 2;
 begin
  perform public.company_save_subscription(restaurant,'Standard',today+6,today+36,false,latest);
  raise exception 'Stale renewal accepted' using errcode='22000';
 exception when raise_exception then null;
 end;
 assert public.company_directory(access_filter=>'blocked')->'total' = '1';
 perform public.company_set_workspace_block(restaurant,false,'Resolved');
 assert public.company_directory(access_filter=>'blocked')->'total' = '0';
 assert exists(select 1 from jsonb_array_elements(public.company_dashboard_activity(restaurant)) a where a->>'reason'='Resolved');
end $$;
rollback;

begin;
insert into public.restaurants(name) select 'Pagination fixture '||n from generate_series(1,21) n;
set local role authenticated;
set local "request.jwt.claim.sub" = '41000000-0000-0000-0000-000000000001';
do $$
declare first_page jsonb:=public.company_directory(search_text=>'Pagination fixture');
 second_page jsonb:=public.company_directory(search_text=>'Pagination fixture',page_index=>1);
begin
 assert first_page->'total'='21' and second_page->'total'='21';
 assert jsonb_array_length(first_page->'rows')=20 and jsonb_array_length(second_page->'rows')=1;
 assert not exists(select 1 from jsonb_array_elements(first_page->'rows') r where r->>'id'=second_page->'rows'->0->>'id');
end $$;
rollback;

begin;
set local role authenticated;
set local "request.jwt.claim.sub" = '41000000-0000-0000-0000-000000000002';
do $$
declare restaurant uuid := '42000000-0000-0000-0000-000000000004';
begin
 assert public.owner_restaurant_workspace()='[]';
 begin
  perform public.company_directory(include_overview=>true);
  raise exception 'Company directory bypass';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.company_set_workspace_block(restaurant,false,'Unauthorized');
  raise exception 'Workspace block bypass';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.company_save_subscription(restaurant,'Unauthorized',current_date,current_date+30,false,null);
  raise exception 'Subscription mutation bypass';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.owner_sales_report(restaurant);
  raise exception 'Blocked owner sales bypass';
 exception when insufficient_privilege then null;
 end;
end $$;
rollback;

-- A manual stop must reach both clients without changing the contractual dates.
begin;
insert into public.pos_setup_codes(code_hash,branch_id,expires_at,consumed_at)
 select sha256(uuid_send(id)),id,now()+interval '1 hour',now() from public.branches where id='43000000-0000-0000-0000-000000000005';
insert into public.pos_primary_hubs(branch_id,device_hash,code_hash)
 select branch_id,sha256(convert_to(repeat('c',64),'UTF8')),code_hash from public.pos_setup_codes
 where branch_id='43000000-0000-0000-0000-000000000005';
set local role authenticated;
set local "request.jwt.claim.sub" = '41000000-0000-0000-0000-000000000001';
do $$
declare
 r uuid:='42000000-0000-0000-0000-000000000004';
 latest bigint;
 today date:=(now() at time zone 'Asia/Kolkata')::date;
 expiry date:=(date_trunc('month',today::timestamp)+interval '1 year')::date+extract(day from today)::int-2;
begin
 perform public.company_set_workspace_block(r,false,'Test owner access');
 latest:=(public.company_directory(target_restaurant=>r)->'terms'->0->>'id')::bigint;
 begin
  perform public.company_save_subscription(r,'Short',today,today+30,false,latest);
  raise exception 'Accepted a short term' using errcode='22000';
 exception when raise_exception then null;
 end;
 perform public.company_save_subscription(r,'Annual',today,expiry,false,latest);
 latest:=(public.company_directory(target_restaurant=>r)->'terms'->0->>'id')::bigint;
 assert public.pos_subscription_status(repeat('c',64))->>'status'='active';
 assert (public.pos_subscription_status(repeat('c',64))->>'endsOn')::date=expiry;
 perform public.company_set_subscription_stop(r,true,'Manual stop',latest);
 assert public.company_directory(subscription_filter=>'Stopped')->'total'='1';
 assert public.pos_subscription_status(repeat('c',64))->>'status'='stopped';
 perform set_config('request.jwt.claim.sub','41000000-0000-0000-0000-000000000002',true);
 assert public.owner_subscription_status(r)->>'status'='stopped';
 assert (public.owner_subscription_status(r)->>'endsOn')::date=expiry;
 begin
  perform public.company_set_subscription_stop(r,false,'Unauthorized',latest);
  raise exception 'Owner changed subscription' using errcode='22000';
 exception when insufficient_privilege then null;
 end;
 perform set_config('request.jwt.claim.sub','41000000-0000-0000-0000-000000000001',true);
 perform public.company_set_subscription_stop(r,false,'Resume',latest);
 assert public.pos_subscription_status(repeat('c',64))->>'status'='active';
 assert (public.pos_subscription_status(repeat('c',64))->>'endsOn')::date=expiry;
 assert exists(select 1 from jsonb_array_elements(public.company_dashboard_activity(r)) a where a->>'reason'='Manual stop');
 perform public.company_save_subscription('42000000-0000-0000-0000-000000000005','Annual','2028-02-29','2029-02-28',false,null);
end $$;
rollback;
