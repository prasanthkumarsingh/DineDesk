\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email,email_confirmed_at) values('c0010000-0000-4000-8000-000000000001','sync-owner-a@example.test',now()),('c0010000-0000-4000-8000-000000000002','sync-owner-b@example.test',now());
insert into public.restaurants(id,name) values('c0020000-0000-4000-8000-000000000001','Fictional Sync A'),('c0020000-0000-4000-8000-000000000002','Fictional Sync B');
insert into public.branches(id,restaurant_id,name) values('c0030000-0000-4000-8000-000000000001','c0020000-0000-4000-8000-000000000001','Beach Road'),('c0030000-0000-4000-8000-000000000002','c0020000-0000-4000-8000-000000000002','Beach Road');
insert into public.restaurant_memberships values('c0020000-0000-4000-8000-000000000001','c0010000-0000-4000-8000-000000000001','owner'),('c0020000-0000-4000-8000-000000000002','c0010000-0000-4000-8000-000000000002','owner');
insert into public.pos_setup_codes(code_hash,branch_id,expires_at) values(sha256('fixture-code-a'),'c0030000-0000-4000-8000-000000000001',now()+interval '1 hour');
insert into public.pos_primary_hubs(branch_id,device_hash,code_hash) values('c0030000-0000-4000-8000-000000000001',sha256(convert_to(repeat('a',64),'UTF8')),sha256('fixture-code-a'));
set local role anon;
do $$
declare r jsonb; results jsonb; payload jsonb;
begin
 payload:=jsonb_build_object('eventId',repeat('b',64),'kind','order','id','order-one','version',1,'hash',repeat('c',64),'schemaVersion',1,'body',jsonb_build_object('order',jsonb_build_object('id','order-one'),'invoices','[]'::jsonb,'tickets','[]'::jsonb,'jobs','[]'::jsonb));
 results:=public.hub_business_exchange(repeat('a',64),'c0020000-0000-4000-8000-000000000001','c0030000-0000-4000-8000-000000000001',jsonb_build_array(payload),'{"pending":1,"invalid":0,"backfillComplete":true}');
 if results->0->>'status'<>'accepted' then raise exception 'First delivery failed: %',results; end if;
 results:=public.hub_business_exchange(repeat('a',64),'c0020000-0000-4000-8000-000000000001','c0030000-0000-4000-8000-000000000001',jsonb_build_array(payload),'{"pending":1}');
 if results->0->>'status'<>'duplicate' then raise exception 'Lost acknowledgement replay not deduplicated'; end if;
 results:=public.hub_business_exchange(repeat('a',64),'c0020000-0000-4000-8000-000000000001','c0030000-0000-4000-8000-000000000001',jsonb_build_array((payload-'schemaVersion')||jsonb_build_object('eventId',repeat('6',64))),'{"pending":1}');
 if results->0->>'status'<>'invalid' then raise exception 'Missing schema version accepted';end if;
 begin perform public.hub_business_exchange(repeat('a',64),null,null,'[]','{}');raise exception 'Missing scope accepted';exception when insufficient_privilege then null;end;
 -- Valid neighbors commit even when the middle record is malformed.
 results:=public.hub_business_exchange(repeat('a',64),'c0020000-0000-4000-8000-000000000001','c0030000-0000-4000-8000-000000000001',jsonb_build_array(payload||jsonb_build_object('eventId',repeat('d',64),'id','shift-one','kind','shift','body','{}'::jsonb),payload||jsonb_build_object('eventId',repeat('e',64),'body','{}'::jsonb),payload||jsonb_build_object('eventId',repeat('f',64),'id','shift-two','kind','shift','body','{}'::jsonb)),'{"pending":3}');
 if results->0->>'status'<>'accepted' or results->1->>'status'<>'invalid' or results->2->>'status'<>'accepted' then raise exception 'Poison isolation failed: %',results; end if;
 -- A restored older backup cannot overwrite a newer entity.
 results:=public.hub_business_exchange(repeat('a',64),'c0020000-0000-4000-8000-000000000001','c0030000-0000-4000-8000-000000000001',jsonb_build_array(payload||jsonb_build_object('eventId',repeat('1',64),'version',2,'previousHash',repeat('c',64))),'{"pending":1}');
 if results->0->>'status'<>'accepted' then raise exception 'New version failed'; end if;
 results:=public.hub_business_exchange(repeat('a',64),'c0020000-0000-4000-8000-000000000001','c0030000-0000-4000-8000-000000000001',jsonb_build_array(payload||jsonb_build_object('eventId',repeat('2',64),'version',1)),'{"pending":1}');
 if results->0->>'status'<>'invalid' then raise exception 'Older backup overwrote newer data'; end if;
 -- Issued invoice IDs are unique across orders at a branch, including after restore.
 payload:=payload||jsonb_build_object('eventId',repeat('3',64),'version',3,'previousHash',repeat('c',64),'body',jsonb_build_object('order',jsonb_build_object('id','order-one','lines','[]'::jsonb),'invoices',jsonb_build_array(jsonb_build_object('id','INV-00001','orderId','order-one','total',0,'lines','[]'::jsonb,'payments','[]'::jsonb,'refunds','[]'::jsonb)),'tickets','[]'::jsonb,'jobs','[]'::jsonb));
 results:=public.hub_business_exchange(repeat('a',64),'c0020000-0000-4000-8000-000000000001','c0030000-0000-4000-8000-000000000001',jsonb_build_array(payload),'{"pending":1}');
 if results->0->>'status'<>'accepted' then raise exception 'Original invoice rejected: %',results;end if;
 payload:=payload||jsonb_build_object('eventId',repeat('4',64),'id','order-two','version',1,'body',jsonb_build_object('order',jsonb_build_object('id','order-two','lines','[]'::jsonb),'invoices',jsonb_build_array(jsonb_build_object('id','INV-00001','orderId','order-two','total',0,'lines','[]'::jsonb,'payments','[]'::jsonb,'refunds','[]'::jsonb)),'tickets','[]'::jsonb,'jobs','[]'::jsonb));
 results:=public.hub_business_exchange(repeat('a',64),'c0020000-0000-4000-8000-000000000001','c0030000-0000-4000-8000-000000000001',jsonb_build_array(payload),'{"pending":1}');
 if results->0->>'status'<>'invalid' then raise exception 'Restored backup reused an issued invoice ID';end if;
 begin
  perform public.hub_business_exchange(repeat('a',64),'c0020000-0000-4000-8000-000000000002','c0030000-0000-4000-8000-000000000002','[]','{}');raise exception 'Cross-branch delivery accepted';
 exception when insufficient_privilege then null;end;
 if jsonb_array_length(public.hub_business_read(repeat('a',64)))<>3 then raise exception 'Read scope/count mismatch';end if;
 begin perform public.hub_business_read(repeat('9',64));raise exception 'Unactivated read accepted';exception when insufficient_privilege then null;end;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','c0010000-0000-4000-8000-000000000001',true);
do $$ begin if (select count(*) from public.branch_business_records)<>3 then raise exception 'Owner cannot read own branch';end if;begin update public.branch_business_records set version=10;raise exception 'Owner rewrote reporting history';exception when insufficient_privilege then null;end;end $$;
select set_config('request.jwt.claim.sub','c0010000-0000-4000-8000-000000000002',true);
do $$ begin if exists(select 1 from public.branch_business_records) or exists(select 1 from public.branch_business_status) or exists(select 1 from public.branch_business_receipts) then raise exception 'Same-name branches leaked across restaurants';end if;end $$;
rollback;

