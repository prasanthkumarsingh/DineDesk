-- Subscription dates are inclusive calendar dates in Asia/Kolkata.
create table public.company_subscription_terms (
 id bigint generated always as identity primary key,
 restaurant_id uuid not null references public.restaurants,
 plan text not null check (length(btrim(plan)) between 1 and 100),
 starts_on date not null,
 ends_on date not null check (ends_on >= starts_on),
 trial boolean not null,
 recorded_at timestamptz not null default now(),
 unique (restaurant_id, starts_on)
);
create table public.company_owner_workspace_blocks (
 restaurant_id uuid primary key references public.restaurants,
 reason text not null
);
alter table public.company_subscription_terms enable row level security;
alter table public.company_owner_workspace_blocks enable row level security;
revoke all on public.company_subscription_terms, public.company_owner_workspace_blocks from public, anon, authenticated;
alter table public.company_audit add column reason text;
create index company_audit_restaurant_recent on public.company_audit (restaurant_id, created_at desc);
create index company_audit_recent on public.company_audit (created_at desc);

-- Scope: verified Owner Portal workspace and its owner-authorized APIs.
-- Hub authentication, delivery, local shifts and billing are independent.
create or replace function public.verified_sales_owner(target_restaurant uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.restaurant_memberships m join auth.users u on u.id=m.user_id
 where m.restaurant_id=target_restaurant and m.user_id=auth.uid() and m.role='owner' and u.email_confirmed_at is not null)
 and not exists(select 1 from public.company_owner_workspace_blocks b where b.restaurant_id=target_restaurant)
$$;

create function public.company_save_subscription(target_restaurant uuid, plan_name text, start_date date,
 end_date date, is_trial boolean, expected_latest bigint) returns void
language plpgsql security definer set search_path='' as $$
declare previous public.company_subscription_terms;
begin
 perform public.pos_require_company_admin();
 perform 1 from public.restaurants where id=target_restaurant for update;
 if not found then raise exception 'Restaurant not found'; end if;
 select * into previous from public.company_subscription_terms where restaurant_id=target_restaurant order by starts_on desc limit 1;
 if previous.id is distinct from expected_latest then raise exception 'Subscription changed. Refresh and review the dates.'; end if;
 if previous.id is not null and (start_date is null or start_date<=previous.ends_on) then
  raise exception 'Renewal must start after the latest term ends';
 end if;
 insert into public.company_subscription_terms(restaurant_id,plan,starts_on,ends_on,trial)
 values(target_restaurant,btrim(plan_name),start_date,end_date,is_trial);
 insert into public.company_audit(restaurant_id,actor_id,action,reason)
 values(target_restaurant,auth.uid(),case when previous.id is null then 'Subscription assigned' else 'Subscription renewed' end,
 format('%s · %s through %s', btrim(plan_name), start_date, end_date));
end $$;

create function public.company_set_workspace_block(target_restaurant uuid, block_access boolean, change_reason text) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.pos_require_company_admin();
 if block_access is null or coalesce(length(btrim(change_reason)),0) not between 1 and 500 then
  raise exception 'Enter a reason of 1 to 500 characters';
 end if;
 perform 1 from public.restaurants where id=target_restaurant for update;
 if not found then raise exception 'Restaurant not found'; end if;
 if block_access then
  insert into public.company_owner_workspace_blocks values(target_restaurant,btrim(change_reason)) on conflict do nothing;
 else
  delete from public.company_owner_workspace_blocks where restaurant_id=target_restaurant;
 end if;
 if not found then raise exception 'Access has already changed. Refresh and try again.'; end if;
 insert into public.company_audit(restaurant_id,actor_id,action,reason)
 values(target_restaurant,auth.uid(),case when block_access then 'Owner workspace blocked' else 'Owner workspace unblocked' end,btrim(change_reason));
end $$;

create function public.company_operation_timestamp(value text) returns timestamptz
language plpgsql immutable set search_path='' as $$
begin
 if value ~* '^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$' then return value::timestamptz; end if;
 return null;
exception when invalid_datetime_format or datetime_field_overflow then return null;
end $$;

-- Index the newest operational timestamp per order without scanning historical
-- JSON payloads on each dashboard refresh. Ignore timestamps after receipt.
create function public.company_order_activity(body jsonb, received_at timestamptz) returns timestamptz
language sql immutable set search_path='' as $$
 select max(event_time) from (
  select public.company_operation_timestamp(i->>'time') as event_time
  from jsonb_array_elements(case when jsonb_typeof(body->'invoices')='array' then body->'invoices' else '[]' end) i
  where i->>'status' is distinct from 'void'
  union all
  select public.company_operation_timestamp(t->>'time')
  from jsonb_array_elements(case when jsonb_typeof(body->'tickets')='array' then body->'tickets' else '[]' end) t
  where t->>'kind' is null
 ) events where event_time<=received_at
$$;

create index company_branch_latest_operation on public.branch_business_records
 (branch_id,public.company_order_activity(body,received_at) desc nulls last) where kind='order';

create function public.company_directory(search_text text default '', subscription_filter text default '',
 access_filter text default '', activation_filter text default '', activity_filter text default '',
 page_index integer default 0, target_restaurant uuid default null, include_overview boolean default false, sales_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
 needle text := lower(btrim(coalesce(search_text,'')));
 result jsonb;
begin
 perform public.pos_require_company_admin();
 if page_index is null or page_index not between 0 and 1000000 then raise exception 'Invalid page'; end if;
 with candidates as materialized (
  select r.* from public.restaurants r
  where (target_restaurant is null or r.id=target_restaurant)
  and (not sales_only or public.company_can_view_restaurant_sales(r.id))
  and (include_overview or needle='' or strpos(lower(r.name),needle)>0 or strpos(lower(r.restaurant_code),needle)>0
   or exists(select 1 from public.branches b where b.restaurant_id=r.id
    and (strpos(lower(b.name),needle)>0 or strpos(b.id::text,needle)>0)))
 ), branch_data as materialized (
  select b.restaurant_id,b.id,b.name,h.activated_at,s.last_contact,
   case when h.branch_id is not null then (
    select public.company_order_activity(rec.body,rec.received_at) from public.branch_business_records rec
    where rec.branch_id=b.id and rec.kind='order'
    order by public.company_order_activity(rec.body,rec.received_at) desc nulls last limit 1
   ) end as last_activity
  from candidates r join public.branches b on b.restaurant_id=r.id
  left join public.pos_primary_hubs h on h.branch_id=b.id
  left join public.branch_business_status s on s.branch_id=b.id
 ), branch_summary as (
  select b.restaurant_id,jsonb_agg(to_jsonb(b)-'restaurant_id' order by b.name,b.id) as branches,
   count(*) as branch_count,count(b.activated_at) as activated_count,max(b.last_activity) as last_activity
  from branch_data b group by b.restaurant_id
 ), facts as materialized (
  select r.id,r.name,r.restaurant_code,
   coalesce(bs.branches,'[]') as branches, coalesce(bs.branch_count,0) as branch_count,coalesce(bs.activated_count,0) as activated_count,bs.last_activity,
   coalesce(bs.last_activity>=now()-interval '720 hours',false) as recent,
   term.plan,term.starts_on,term.ends_on,
   coalesce(term.starts_on<=today and term.ends_on between today and today+7,false) as expiring,
   case when term.id is null then 'Not configured' when term.starts_on>today then 'Scheduled'
    when term.ends_on<today then 'Expired' when term.ends_on<=today+7 then 'Expiring soon'
    when term.trial then 'Trial' else 'Active' end as subscription,
   (block.restaurant_id is not null) as blocked,block.reason as block_reason
  from candidates r
  left join branch_summary bs on bs.restaurant_id=r.id
  left join lateral (
   select t.* from public.company_subscription_terms t where t.restaurant_id=r.id
   order by (t.starts_on<=today) desc, case when t.starts_on<=today then t.starts_on end desc, t.starts_on limit 1
  ) term on true
  left join public.company_owner_workspace_blocks block on block.restaurant_id=r.id
 ), filtered as materialized (
  select f.* from facts f
  where (subscription_filter='' or subscription_filter=f.subscription)
   and (access_filter='' or access_filter=case when f.blocked then 'blocked' else 'unblocked' end)
   and (activation_filter='' or activation_filter=case when f.activated_count>0 then 'activated' else 'inactive' end)
   and (activity_filter='' or activity_filter=case when f.recent then 'recent' else 'no-recent' end)
   and (needle='' or strpos(lower(f.name),needle)>0 or strpos(lower(f.restaurant_code),needle)>0
    or exists(select 1 from jsonb_array_elements(f.branches) b
     where strpos(lower(b->>'name'),needle)>0 or strpos(b->>'id',needle)>0))
 )
 select jsonb_build_object(
  'today',today,'refreshed_at',now(),'total',(select count(*) from filtered),
  'rows',(select coalesce(jsonb_agg(to_jsonb(p) order by lower(p.name),p.id),'[]')
    from (select * from filtered order by lower(name),id limit 20 offset page_index*20) p),
  'metrics',case when include_overview then (select jsonb_build_object('total',count(*),'recent',count(*) filter(where recent),
   'expiring',count(*) filter(where expiring),'blocked',count(*) filter(where blocked)) from facts) end,
  'attention',case when include_overview then (select coalesce(jsonb_agg(to_jsonb(a) order by a.blocked desc,a.ends_on nulls last,a.name,a.id),'[]')
   from (select id,name,restaurant_code,blocked,expiring,ends_on from facts where blocked or expiring or subscription='Expired'
    order by blocked desc,ends_on nulls last,name,id limit 10) a) end,
  'terms',case when target_restaurant is not null then (select coalesce(jsonb_agg(to_jsonb(t) order by starts_on desc),'[]')
   from public.company_subscription_terms t where t.restaurant_id=target_restaurant) end
 ) into result;
 return result;
end $$;

-- Keep the onboarding API available and scope detail reads to one restaurant.
create function public.company_owner_access(target_restaurant uuid)
returns table (restaurant_id uuid, owner_active boolean, email text, expires_at timestamptz, invite_status text)
language plpgsql stable security definer set search_path='' as $$
begin
 perform public.pos_require_company_admin();
 return query
  select r.id, exists(select 1 from public.restaurant_memberships m where m.restaurant_id=r.id and m.role='owner'),
   i.email,i.expires_at,case when i.id is null then null when i.accepted_at is not null then 'Accepted'
    when i.revoked_at is not null then 'Revoked' when i.expires_at<=now() then 'Expired' else 'Pending' end
  from public.restaurants r left join lateral (
   select x.* from public.owner_invitations x where x.restaurant_id=r.id
   order by (x.revoked_at is null and x.accepted_at is null and x.expires_at>now()) desc,x.expires_at desc,x.id
   limit 1
  ) i on true where r.id=target_restaurant;
end $$;
revoke all on function public.company_owner_access(uuid) from public,anon;
grant execute on function public.company_owner_access(uuid) to authenticated;

create function public.company_dashboard_activity(target_restaurant uuid default null, page_index integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.pos_require_company_admin();
 if page_index is null or page_index not between 0 and 1000000 then raise exception 'Invalid page'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at desc,a.id desc),'[]') from (
  select log.id,log.action,log.reason,log.created_at,log.actor_id,log.performed_by,r.name
  from (
   select 'company:'||c.id as id,c.restaurant_id,c.action,c.reason,c.created_at,c.actor_id,c.performed_by
   from public.company_audit c where target_restaurant is null or c.restaurant_id=target_restaurant
   union all
   select 'pos:'||p.id,b.restaurant_id,'POS '||p.action,b.name,p.occurred_at,p.actor_id,p.performed_by
   from public.pos_activation_audit p join public.branches b on b.id=p.branch_id
   where target_restaurant is null or b.restaurant_id=target_restaurant
  ) log join public.restaurants r on r.id=log.restaurant_id
  order by log.created_at desc,log.id desc limit 21 offset page_index*20
 ) a);
end $$;

revoke all on function public.company_operation_timestamp(text), public.company_order_activity(jsonb,timestamptz),
 public.company_directory(text,text,text,text,text,integer,uuid,boolean,boolean),
 public.company_save_subscription(uuid,text,date,date,boolean,bigint),
 public.company_set_workspace_block(uuid,boolean,text), public.company_dashboard_activity(uuid,integer) from public, anon;
grant execute on function public.company_directory(text,text,text,text,text,integer,uuid,boolean,boolean),
 public.company_save_subscription(uuid,text,date,date,boolean,bigint),
 public.company_set_workspace_block(uuid,boolean,text), public.company_dashboard_activity(uuid,integer) to authenticated;
