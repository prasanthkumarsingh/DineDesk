-- Forward only. Independent of sales synchronization and company onboarding rights.
create table public.owner_branch_policy (
 branch_id uuid primary key references public.branches,
 version bigint not null default 1,
 policy jsonb not null,
 active boolean not null default false,
 updated_by uuid not null,
 updated_at timestamptz not null default now(),
 applied_version bigint,
 last_contact timestamptz
);
create table public.owner_branch_events (
 branch_id uuid not null references public.branches,
 id text not null,
 event jsonb not null,
 received_at timestamptz not null default now(),
 primary key(branch_id,id)
);
create table public.owner_policy_history (
 id bigint generated always as identity primary key,
 branch_id uuid not null references public.branches,
 actor_id uuid not null,
 version bigint not null,
 action text not null default 'saved',
 changes jsonb not null default '{}',
 occurred_at timestamptz not null default now()
);
alter table public.owner_branch_policy enable row level security;
alter table public.owner_branch_events enable row level security;
alter table public.owner_policy_history enable row level security;
revoke all on public.owner_branch_policy, public.owner_branch_events, public.owner_policy_history from public,anon,authenticated;
grant select on public.owner_branch_policy, public.owner_branch_events, public.owner_policy_history to authenticated;

create function public.is_branch_owner(target_branch uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.branches b join public.restaurant_memberships m on m.restaurant_id=b.restaurant_id
 where b.id=target_branch and m.user_id=auth.uid() and m.role='owner')
$$;
create policy owner_policy_read on public.owner_branch_policy for select to authenticated using(public.is_branch_owner(branch_id));
create policy owner_events_read on public.owner_branch_events for select to authenticated using(public.is_branch_owner(branch_id));
create policy owner_history_read on public.owner_policy_history for select to authenticated using(public.is_branch_owner(branch_id));

create function public.owner_save_branch_policy(target_branch uuid,expected_version bigint,new_policy jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare next_version bigint; person jsonb; old_policy jsonb;
begin
 if not public.is_branch_owner(target_branch) then raise exception 'Verified restaurant owner required' using errcode='42501'; end if;
 perform 1 from public.branches where id=target_branch for update;
 select version,policy into next_version,old_policy from public.owner_branch_policy where branch_id=target_branch;
 if coalesce(next_version,0)<>expected_version then raise exception 'Policy changed; refresh'; end if;
 if jsonb_typeof(new_policy->'staff')<>'array' or jsonb_array_length(new_policy->'staff')>500 then raise exception 'Invalid staff policy'; end if;
 for person in select * from jsonb_array_elements(new_policy->'staff') loop
  if person->>'role' not in ('Manager','Cashier','Waiter') or length(person->>'id') not between 1 and 120
    or length(person->>'name') not between 1 and 120 or jsonb_typeof(person->'active')<>'boolean'
  then raise exception 'Invalid personal staff account'; end if;
 end loop;
 if (select count(*)<>count(distinct p->>'id') from jsonb_array_elements(new_policy->'staff') p) then raise exception 'Duplicate staff'; end if;
 next_version:=coalesce(next_version,0)+1;
 insert into public.owner_branch_policy(branch_id,version,policy,updated_by)
 values(target_branch,next_version,jsonb_build_object('version',next_version,'staff',new_policy->'staff'),auth.uid())
 on conflict(branch_id) do update set version=excluded.version,policy=excluded.policy,updated_by=excluded.updated_by,updated_at=now();
 insert into public.owner_policy_history(branch_id,actor_id,version,changes) values(target_branch,auth.uid(),next_version,
  jsonb_build_object('before',(select coalesce(jsonb_agg(s-'credential'),'[]') from jsonb_array_elements(coalesce(old_policy->'staff','[]')) s),
   'after',(select jsonb_agg(s-'credential') from jsonb_array_elements(new_policy->'staff') s),
   'credential_resets',(select coalesce(jsonb_agg(s->>'id'),'[]') from jsonb_array_elements(new_policy->'staff') s
    where s->'credential' is not null and not exists(select 1 from jsonb_array_elements(coalesce(old_policy->'staff','[]')) old where old->>'id'=s->>'id' and old->'credential'=s->'credential'))));
 return next_version;
end $$;

create function public.hub_staff_exchange(device_secret text,ack_version bigint,events jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target uuid; result jsonb; e jsonb;
begin
 if length(device_secret)<>64 then raise exception 'Activated device required' using errcode='42501'; end if;
 select branch_id into target from public.pos_primary_hubs where device_hash=sha256(convert_to(device_secret,'UTF8'));
 if target is null then raise exception 'Activated device required' using errcode='42501'; end if;
 if jsonb_typeof(events)<>'array' or jsonb_array_length(events)>100 then raise exception 'Event batch too large'; end if;
 update public.owner_branch_policy set applied_version=case when ack_version=version then ack_version else applied_version end,last_contact=now() where branch_id=target;
 for e in select * from jsonb_array_elements(events) loop
  insert into public.owner_branch_events(branch_id,id,event) values(target,e->>'id',e) on conflict do nothing;
 end loop;
 select policy into result from public.owner_branch_policy where branch_id=target and active;
 return result;
end $$;
revoke all on function public.is_branch_owner(uuid), public.owner_save_branch_policy(uuid,bigint,jsonb), public.hub_staff_exchange(text,bigint,jsonb) from public;
grant execute on function public.is_branch_owner(uuid), public.owner_save_branch_policy(uuid,bigint,jsonb) to authenticated;
grant execute on function public.hub_staff_exchange(text,bigint,jsonb) to anon;

create table public.owner_pos_grants (
 token_hash bytea primary key,
 branch_id uuid not null references public.branches,
 owner_id uuid not null references auth.users,
 expires_at timestamptz not null default now()+interval '2 minutes',
 consumed_at timestamptz
);
alter table public.owner_pos_grants enable row level security;
revoke all on public.owner_pos_grants from public,anon,authenticated;
create function public.owner_issue_pos_grant(target_branch uuid) returns text
language plpgsql security definer set search_path='' as $$
declare code text:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
begin
 if not public.is_branch_owner(target_branch) then raise exception 'Verified owner required' using errcode='42501'; end if;
 insert into public.owner_pos_grants(token_hash,branch_id,owner_id) values(sha256(convert_to(code,'UTF8')),target_branch,auth.uid());
 return code;
end $$;
create function public.hub_redeem_owner_grant(device_secret text,authorization_code text) returns uuid
language plpgsql security definer set search_path='' as $$
declare target uuid; grant_row public.owner_pos_grants%rowtype;
begin
 select branch_id into target from public.pos_primary_hubs where device_hash=sha256(convert_to(device_secret,'UTF8'));
 if target is null then raise exception 'Activated device required' using errcode='42501'; end if;
 select * into grant_row from public.owner_pos_grants where token_hash=sha256(convert_to(authorization_code,'UTF8')) and branch_id=target for update;
 if not found or grant_row.consumed_at is not null or grant_row.expires_at<=now() then raise exception 'Expired or consumed owner code' using errcode='42501'; end if;
 if not exists(select 1 from public.branches b join public.restaurant_memberships m on m.restaurant_id=b.restaurant_id
 where b.id=target and m.user_id=grant_row.owner_id and m.role='owner') then raise exception 'Owner membership removed' using errcode='42501'; end if;
 update public.owner_pos_grants set consumed_at=now() where token_hash=grant_row.token_hash;
 return grant_row.owner_id;
end $$;
revoke all on function public.owner_issue_pos_grant(uuid),public.hub_redeem_owner_grant(text,text) from public;
grant execute on function public.owner_issue_pos_grant(uuid) to authenticated;
grant execute on function public.hub_redeem_owner_grant(text,text) to anon;

create function public.owner_activate_staff_policy(target_branch uuid,expected_version bigint) returns void
language plpgsql security definer set search_path='' as $$
declare p public.owner_branch_policy%rowtype;
begin
 if not public.is_branch_owner(target_branch) then raise exception 'Verified owner required' using errcode='42501'; end if;
 select * into p from public.owner_branch_policy where branch_id=target_branch for update;
 if not found or p.version<>expected_version then raise exception 'Refresh branch policy'; end if;
 if not exists(select 1 from jsonb_array_elements(p.policy->'staff') s
  where s->>'role'='Cashier' and s->>'active'='true' and s->'credential' is not null)
 then raise exception 'Prepare an active personal Cashier account and PIN before adoption'; end if;
 update public.owner_branch_policy set active=true,updated_by=auth.uid(),updated_at=now() where branch_id=target_branch;
 insert into public.owner_policy_history(branch_id,actor_id,version,action) values(target_branch,auth.uid(),p.version,'adopted');
end $$;
revoke all on function public.owner_activate_staff_policy(uuid,bigint) from public;
grant execute on function public.owner_activate_staff_policy(uuid,bigint) to authenticated;
