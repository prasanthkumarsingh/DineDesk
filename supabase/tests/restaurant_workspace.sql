\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('e0010000-0000-4000-8000-000000000001','workspace-owner@example.test',now()),
 ('e0010000-0000-4000-8000-000000000002','workspace-staff@example.test',now()),
 ('e0010000-0000-4000-8000-000000000003','workspace-support@example.test',now()),
 ('e0010000-0000-4000-8000-000000000004','workspace-unverified@example.test',null);
insert into public.restaurants(id,name) values
 ('e0020000-0000-4000-8000-000000000001','Workspace Caf?'),
 ('e0020000-0000-4000-8000-000000000002','Another Caf?');
insert into public.branches(id,restaurant_id,name) values
 ('e0030000-0000-4000-8000-000000000001','e0020000-0000-4000-8000-000000000001','Beach Road'),
 ('e0030000-0000-4000-8000-000000000002','e0020000-0000-4000-8000-000000000001','MVP'),
 ('e0030000-0000-4000-8000-000000000003','e0020000-0000-4000-8000-000000000002','Beach Road');
insert into public.restaurant_memberships values
 ('e0020000-0000-4000-8000-000000000001','e0010000-0000-4000-8000-000000000001','owner'),
 ('e0020000-0000-4000-8000-000000000002','e0010000-0000-4000-8000-000000000001','owner'),
 ('e0020000-0000-4000-8000-000000000001','e0010000-0000-4000-8000-000000000002','staff'),
 ('e0020000-0000-4000-8000-000000000001','e0010000-0000-4000-8000-000000000004','owner');
insert into public.company_staff values('e0010000-0000-4000-8000-000000000003','admin');
insert into public.pos_setup_codes(code_hash,branch_id,expires_at) values(sha256('workspace-setup'::bytea),'e0030000-0000-4000-8000-000000000001',now()+interval '1 hour');
insert into public.pos_primary_hubs(branch_id,device_hash,code_hash) values('e0030000-0000-4000-8000-000000000001',sha256(convert_to(repeat('e',64),'UTF8')),sha256('workspace-setup'::bytea));
set local role anon;
select public.hub_floor_exchange(repeat('e',64),0,'[]','[]',null,null);
do $$ declare access jsonb;
begin
 access:=public.hub_owner_pos_access(repeat('e',64));
 if access->>'branchId'<>'e0030000-0000-4000-8000-000000000001' or access->>'restaurantId'<>'e0020000-0000-4000-8000-000000000001'
  or access->'owners'<>'["e0010000-0000-4000-8000-000000000001"]'::jsonb then raise exception 'Owner sync scope mismatch'; end if;
 if public.hub_owner_pos_access(repeat('f',64)) is not null then raise exception 'Unbound device obtained owner authorization'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','e0010000-0000-4000-8000-000000000001',true);
do $$
declare workspace jsonb; status jsonb;
begin
 if (select count(distinct public.owner_pos_branch_code(id)) from public.branches
  where id in ('e0030000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000002','e0030000-0000-4000-8000-000000000003'))<>3
  then raise exception 'Expected three distinct POS Branch IDs'; end if;
 if exists(select 1 from public.company_staff) then raise exception 'Restaurant owner has Company Admin access'; end if;
 workspace:=public.owner_restaurant_workspace();
 if jsonb_array_length(workspace)<>2 or workspace->0->>'restaurant_code'=workspace->1->>'restaurant_code' then raise exception 'Restaurant chooser or unique code failed'; end if;
 perform public.owner_save_staff_assignments('e0020000-0000-4000-8000-000000000001',
  '[{"branch":"e0030000-0000-4000-8000-000000000001","version":0,"staff":[{"id":"stable-kumar","name":"Kumar","role":"Manager","active":true,"permissions":{}}]},
    {"branch":"e0030000-0000-4000-8000-000000000002","version":0,"staff":[{"id":"stable-kumar","name":"Kumar","role":"Cashier","active":true,"permissions":{}}]}]');
 if (select count(*) from public.owner_branch_policy where not active and policy#>>'{staff,0,id}'='stable-kumar')<>2 then raise exception 'Assignments did not stay draft'; end if;
 begin
  perform public.owner_save_staff_assignments('e0020000-0000-4000-8000-000000000001',
   '[{"branch":"e0030000-0000-4000-8000-000000000001","version":1,"staff":[]},{"branch":"e0030000-0000-4000-8000-000000000003","version":0,"staff":[]}]');
  raise exception 'Foreign assignment accepted';
 exception when insufficient_privilege then null;
 end;
 if (select version from public.owner_branch_policy where branch_id='e0030000-0000-4000-8000-000000000001')<>1 then raise exception 'Cross-restaurant request partially committed'; end if;
 perform public.save_branch_floor('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000001',0,
  '[{"id":"ac-01","name":"Table 01","section":"AC Hall"}]','Open AC Hall');
 begin
  perform public.save_branch_floor('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000001',1,
   '[{"id":"ac-01","name":"Table 01","section":"AC Hall"},{"id":"ac-02","name":"table 01","section":"AC Hall"}]','Duplicate labels');
  raise exception 'Saved duplicate table labels';
 exception when raise_exception then
  if sqlerrm<>'Table labels must be unique' then raise; end if;
 end;
 status:=public.read_branch_floor('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000001');
 if status->>'applied_version'<>'0' or status->>'version'<>'1' then raise exception 'Floor acknowledged before hub applied'; end if;
 if public.read_branch_floor('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000002') is not null then raise exception 'Floor leaked to MVP'; end if;
 begin
  perform public.read_branch_floor('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000003');
  raise exception 'Mismatched restaurant accepted';
 exception when insufficient_privilege then null;
 end;
end $$;
set local role anon;
select public.hub_floor_exchange(repeat('e',64),1,'[]','["ac-01"]',null,null);
set local role authenticated;
select set_config('request.jwt.claim.sub','e0010000-0000-4000-8000-000000000003',true);
do $$ begin
 begin
  perform public.save_branch_floor('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000001',1,
   '[{"id":"ac-01","name":"Table 01","section":"AC Hall","archived":true}]','Requested by owner');
  raise exception 'Occupied table archived';
 exception when raise_exception then
  if sqlerrm<>'Close or move the open order before archiving this table' then raise; end if;
 end;
 perform public.save_branch_floor('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000001',1,
  '[{"id":"ac-01","name":"Window 01","section":"AC Hall"}]','Requested by owner');
end $$;
select set_config('request.jwt.claim.sub','e0010000-0000-4000-8000-000000000004',true);
do $$ begin
 if public.owner_pos_branch_code('e0030000-0000-4000-8000-000000000001') is not null then raise exception 'Unverified user read branch code'; end if;
 if public.owner_restaurant_workspace()<>'[]' then raise exception 'Unverified account listed owner workspace'; end if;
end $$;
select set_config('request.jwt.claim.sub','e0010000-0000-4000-8000-000000000002',true);
do $$ begin
 begin
  perform public.read_branch_floor('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000001');
  raise exception 'Restaurant staff gained owner authority';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
do $$ begin
 if (select actor_id from public.branch_floor_audit where branch_id='e0030000-0000-4000-8000-000000000001' and version=2)<>'e0010000-0000-4000-8000-000000000003' then raise exception 'Support audit missing actor';end if;
end $$;
set local role anon;
select public.hub_floor_exchange(repeat('e',64),1,'[]','[{"capabilities":{"retryFloor":true}}]',2,'Fixture failure');
set local role authenticated;
select set_config('request.jwt.claim.sub','e0010000-0000-4000-8000-000000000003',true);
do $$ declare floor jsonb;
begin
 floor:=public.read_branch_floor('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000001');
 if floor->'change'->>'reason'<>'Requested by owner' or floor->'change'->>'created_at' is null or floor->>'counter_response_at' is null
 then raise exception 'Missing pending change evidence';end if;
 if floor->>'applied_version'<>'1' then raise exception 'Failure marked as applied';end if;
 perform public.retry_branch_floor('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000001',2,0);
 begin
  perform public.retry_branch_floor('e0020000-0000-4000-8000-000000000001','e0030000-0000-4000-8000-000000000001',2,0);
  raise exception 'Duplicate retry accepted';
 exception when raise_exception then
  if sqlerrm not like 'Change cannot be retried%' then raise;end if;
 end;
end $$;
set local role anon;
select public.hub_floor_exchange(repeat('e',64),1,'[]','[]',2,'Stale failure');
reset role;
do $$ begin
 if exists(select 1 from public.branch_floor where branch_id='e0030000-0000-4000-8000-000000000001' and (last_error is not null or version<>2 or retry_count<>1)) then raise exception 'Retry changed the edit or accepted stale failure';end if;
 if (select performed_by->>'role' from public.branch_floor_audit where branch_id='e0030000-0000-4000-8000-000000000001' and version=2)<>'Company Support' then raise exception 'Support misattributed';end if;
end $$;
rollback;
