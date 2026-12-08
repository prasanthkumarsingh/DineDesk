\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('c0010000-0000-4000-8000-000000000001','dynamic-owner-a@example.test',now()),
 ('c0010000-0000-4000-8000-000000000002','dynamic-owner-b@example.test',now());
insert into public.restaurants(id,name) values
 ('c0020000-0000-4000-8000-000000000001','Fictional Café A'),
 ('c0020000-0000-4000-8000-000000000002','Fictional Café B');
insert into public.branches(id,restaurant_id,name) values
 ('c0030000-0000-4000-8000-000000000001','c0020000-0000-4000-8000-000000000001','Beach Road'),
 ('c0030000-0000-4000-8000-000000000002','c0020000-0000-4000-8000-000000000001','MVP'),
 ('c0030000-0000-4000-8000-000000000003','c0020000-0000-4000-8000-000000000002','Beach Road');
insert into public.restaurant_memberships values
 ('c0020000-0000-4000-8000-000000000001','c0010000-0000-4000-8000-000000000001','owner'),
 ('c0020000-0000-4000-8000-000000000002','c0010000-0000-4000-8000-000000000002','owner');
insert into public.pos_setup_codes(code_hash,branch_id,expires_at) values(sha256('fictional-setup'::bytea),'c0030000-0000-4000-8000-000000000001',now()+interval '1 hour');
insert into public.pos_primary_hubs(branch_id,device_hash,code_hash) values('c0030000-0000-4000-8000-000000000001',sha256(convert_to(repeat('a',64),'UTF8')),sha256('fictional-setup'::bytea));
set local role authenticated;
select set_config('request.jwt.claim.sub','c0010000-0000-4000-8000-000000000001',true);
select public.owner_save_branch_policy('c0030000-0000-4000-8000-000000000001',0,
 '{"staff":[{"id":"fictional-cashier","name":"Ravi","role":"Cashier","active":true,"credential":{"salt":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"permissions":{"billing":{"mode":"allowed"}}}],"business":{"revision":1,"settings":{"restaurant":"Fictional Café A","taxBps":500,"enabledTenders":["Cash","UPI"]}}}');
select public.owner_activate_staff_policy('c0030000-0000-4000-8000-000000000001',1);
select public.owner_save_branch_policy('c0030000-0000-4000-8000-000000000002',0,'{"staff":[],"business":{"settings":{"enabledTenders":["Card"]}}}');
do $$ begin
 begin perform public.owner_save_branch_policy('c0030000-0000-4000-8000-000000000003',0,'{"staff":[]}');raise exception 'Cross restaurant write accepted';exception when insufficient_privilege then null;end;
 begin perform public.owner_save_branch_policy('c0030000-0000-4000-8000-000000000001',1,'{"staff":[],"business":{"settings":{"enabledTenders":["ImaginaryProvider"]}}}');raise exception 'Invalid tender accepted';exception when raise_exception then if sqlerrm='Invalid tender accepted' then raise;end if;end;
 begin perform public.owner_save_branch_policy('c0030000-0000-4000-8000-000000000001',1,'{"staff":[{"id":"m","name":"Mira","role":"Manager","active":true,"permissions":{"discount":{"mode":"allowed","paise":-1}}}]}');raise exception 'Negative limit accepted';exception when raise_exception then if sqlerrm='Negative limit accepted' then raise;end if;end;
 if (select version from public.owner_branch_policy where branch_id='c0030000-0000-4000-8000-000000000001')<>1 then raise exception 'Rejected setting incremented version';end if;
end $$;
set local role anon;
do $$declare p jsonb;begin
 p:=public.hub_staff_exchange(repeat('a',64),0,'[]');
 if p->>'branchId'<>'c0030000-0000-4000-8000-000000000001' or p->>'restaurantId'<>'c0020000-0000-4000-8000-000000000001' then raise exception 'Device crossed branch';end if;
 perform public.hub_branch_configuration_status(repeat('a',64),1,'Occupied table cannot be removed',null);
 begin perform public.hub_staff_exchange(repeat('b',64),1,'[]');raise exception 'Unknown device accepted';exception when insufficient_privilege then null;end;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','c0010000-0000-4000-8000-000000000001',true);
do $$begin
 if (select applied_version from public.owner_branch_policy where branch_id='c0030000-0000-4000-8000-000000000001') is not null then raise exception 'Acknowledged before commit';end if;
 if (select last_error from public.owner_branch_policy where branch_id='c0030000-0000-4000-8000-000000000001') is null then raise exception 'Apply error invisible';end if;
 if (select policy->'business'->'settings'->'enabledTenders' from public.owner_branch_policy where branch_id='c0030000-0000-4000-8000-000000000002')<>'["Card"]'::jsonb then raise exception 'MVP changed';end if;
end $$;
select set_config('request.jwt.claim.sub','c0010000-0000-4000-8000-000000000002',true);
do $$begin if exists(select 1 from public.owner_branch_policy) then raise exception 'Other Beach Road owner read A configuration';end if;end $$;
rollback;
