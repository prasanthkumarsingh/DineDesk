\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('b0010000-0000-4000-8000-000000000001','fictional-owner-a@example.test',now()),
 ('b0010000-0000-4000-8000-000000000002','fictional-owner-b@example.test',now()),
 ('b0010000-0000-4000-8000-000000000003','fictional-company@example.test',now());
insert into public.restaurants(id,name) values
 ('b0020000-0000-4000-8000-000000000001','Fictional Demo Café'),
 ('b0020000-0000-4000-8000-000000000002','Fictional Other Café');
insert into public.branches(id,restaurant_id,name) values
 ('b0030000-0000-4000-8000-000000000001','b0020000-0000-4000-8000-000000000001','Beach Road'),
 ('b0030000-0000-4000-8000-000000000002','b0020000-0000-4000-8000-000000000001','MVP'),
 ('b0030000-0000-4000-8000-000000000003','b0020000-0000-4000-8000-000000000002','Beach Road');
insert into public.restaurant_memberships values
 ('b0020000-0000-4000-8000-000000000001','b0010000-0000-4000-8000-000000000001','owner'),
 ('b0020000-0000-4000-8000-000000000002','b0010000-0000-4000-8000-000000000002','owner');
insert into public.company_staff values('b0010000-0000-4000-8000-000000000003','admin');
insert into public.owner_branch_policy(branch_id,policy,updated_by) values
 ('b0030000-0000-4000-8000-000000000003','{"version":1,"staff":[]}','b0010000-0000-4000-8000-000000000002');
insert into public.owner_branch_events(branch_id,id,event) values
 ('b0030000-0000-4000-8000-000000000003','fictional-exception','{"action":"refund"}');
set local role authenticated;
select set_config('request.jwt.claim.sub','b0010000-0000-4000-8000-000000000001',true);
select public.owner_save_branch_policy('b0030000-0000-4000-8000-000000000001',0,'{"staff":[{"id":"fictional-manager","name":"Mira","role":"Manager","active":true,"permissions":{}}]}');
do $$ begin
 if (select count(*) from public.owner_branch_policy)<>1 then raise exception 'Cross-restaurant staff read'; end if;
 if (select count(*) from public.owner_branch_events)<>0 then raise exception 'Cross-restaurant exception read'; end if;
 if public.is_branch_owner('b0030000-0000-4000-8000-000000000003') then raise exception 'Same-named branch leakage'; end if;
 if not public.is_branch_owner('b0030000-0000-4000-8000-000000000002') then raise exception 'Owner MVP authority missing'; end if;
 begin
  perform public.owner_save_branch_policy('b0030000-0000-4000-8000-000000000003',1,'{"staff":[]}');
  raise exception 'Cross-restaurant write';
 exception when insufficient_privilege then null; end;
 begin
  perform public.owner_issue_pos_grant('b0030000-0000-4000-8000-000000000003');
  raise exception 'Cross-restaurant POS authority';
 exception when insufficient_privilege then null; end;
 begin
  delete from public.owner_branch_events;
  raise exception 'Audit delete allowed';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','b0010000-0000-4000-8000-000000000003',true);
do $$ begin
 if (select count(*) from public.owner_branch_policy)<>0 then raise exception 'Company staff read restaurant permissions'; end if;
 begin
  perform public.owner_issue_pos_grant('b0030000-0000-4000-8000-000000000001');
  raise exception 'Company admin acquired owner refund authority';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
