\set ON_ERROR_STOP on
begin;
insert into auth.users values('e0010000-0000-4000-8000-000000000001','report-owner@example.test',now()),('e0010000-0000-4000-8000-000000000002','other-owner@example.test',now());
insert into public.restaurants values('e0020000-0000-4000-8000-000000000001','Fictional Reports'),('e0020000-0000-4000-8000-000000000002','Fictional Other');
insert into public.branches values('e0030000-0000-4000-8000-000000000001','e0020000-0000-4000-8000-000000000001','Beach Road'),('e0030000-0000-4000-8000-000000000002','e0020000-0000-4000-8000-000000000002','Beach Road');
insert into public.restaurant_memberships values('e0020000-0000-4000-8000-000000000001','e0010000-0000-4000-8000-000000000001','owner'),('e0020000-0000-4000-8000-000000000002','e0010000-0000-4000-8000-000000000002','owner');
set local role authenticated;
select set_config('request.jwt.claim.sub','e0010000-0000-4000-8000-000000000001',true);
do $$ declare r jsonb;denied boolean:=false;begin
 r:=public.owner_sales_report('e0020000-0000-4000-8000-000000000001');
 if r->>'preset'<>'Today' or (r->>'partial')::boolean is not true or r->'summary'->>'billed' is not null or r->'branches'->0->>'billed' is not null then raise exception 'Never-synced branch represented as zero';end if;
 begin perform public.owner_sales_report('e0020000-0000-4000-8000-000000000002');exception when insufficient_privilege then denied:=true;end;if not denied then raise exception 'Foreign restaurant report exposed';end if;
 denied:=false;begin perform public.owner_sales_report('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000002');exception when insufficient_privilege then denied:=true;end;if not denied then raise exception 'Foreign branch exposed';end if;
 if public.sales_business_date('2025-12-31','2026-01-02T12:00:00Z','{"timezone":"UTC"}')<>date '2025-12-31' then raise exception 'Stored date rewritten';end if;
 if public.sales_business_date(null,'invalid','{}') is not null then raise exception 'Invalid source timestamp silently assigned';end if;
 if public.sales_business_date(null,'2026-01-01T05:00:00','{"timezone":"America/New_York"}') is not null then raise exception 'Offset-less legacy timestamp silently guessed';end if;
 if public.sales_business_date(null,'2026-01-01T07:00:00Z','{"timezone":"America/New_York","businessDayCutoff":240}')<>date '2025-12-31' then raise exception 'Timezone/cutoff incorrect';end if;
end $$;
reset role;
do $$ begin
 if has_function_privilege('anon','public.owner_sales_report(uuid,uuid,text,date,date,text,integer,integer,timestamptz,text)','EXECUTE') then raise exception 'Anonymous report access';end if;
 if exists(select 1 from pg_proc where oid='public.owner_sales_report(uuid,uuid,text,date,date,text,integer,integer,timestamptz,text)'::regprocedure and (provolatile<>'s' or prosecdef)) then raise exception 'Report path bypasses invoker RLS or is not read-only';end if;
 if has_table_privilege('authenticated','public.owner_sales_invoice_facts','INSERT') then raise exception 'Writable reporting view';end if;
end $$;
insert into auth.users (id,email,email_confirmed_at) values ('e0010000-0000-4000-8000-000000000003','support-sales@example.test',now());
insert into public.company_staff values ('e0010000-0000-4000-8000-000000000003','admin');
insert into public.branches(id,restaurant_id,name) values ('e0030000-0000-4000-8000-000000000003','e0020000-0000-4000-8000-000000000001','Unsynced');
insert into public.branch_business_records(branch_id,kind,entity_id,version,body_hash,body)
values ('e0030000-0000-4000-8000-000000000001','configuration','current',1,'fixture','{"settings":{"timezone":"UTC"}}');
insert into public.branch_business_status values ('e0030000-0000-4000-8000-000000000001',now(),now(),0,0,true);
set local role authenticated;
select set_config('request.jwt.claim.sub','e0010000-0000-4000-8000-000000000001',true);
select set_config('dinedesk.owner_report',public.owner_sales_report('e0020000-0000-4000-8000-000000000001')::text,true);
select set_config('request.jwt.claim.sub','e0010000-0000-4000-8000-000000000003',true);
do $$ begin
 begin perform public.company_sales_report('e0020000-0000-4000-8000-000000000001');
  raise exception 'Company admin without explicit permission received sales';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
insert into public.company_restaurant_sales_grants values('e0010000-0000-4000-8000-000000000003','e0020000-0000-4000-8000-000000000001');
set local role authenticated;
do $$ declare report jsonb; owner_report jsonb:=current_setting('dinedesk.owner_report')::jsonb;
begin
 report:=public.company_sales_report('e0020000-0000-4000-8000-000000000001');
 if report->'summary' is distinct from owner_report->'summary' or report->'branches' is distinct from owner_report->'branches'
 then raise exception 'Company and owner reports disagree'; end if;
 if (report->>'partial')::boolean is not true or report->'branches'->0->>'net'<>'0' or report->'branches'->1->>'net' is not null
 then raise exception 'Incomplete coverage represented incorrectly'; end if;
 begin perform public.company_sales_report('e0020000-0000-4000-8000-000000000002');
  raise exception 'Foreign restaurant report exposed to company account';
 exception when insufficient_privilege then null;
 end;
 begin perform public.company_sales_report('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000002');
  raise exception 'Foreign branch report exposed to company account';
 exception when insufficient_privilege then null;
 end;
 if exists(select 1 from public.branch_business_records) then raise exception 'Company grant exposed raw branch records';end if;
end $$;
reset role;
rollback;

