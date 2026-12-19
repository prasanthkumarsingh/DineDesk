-- Suspension is independent of both term dates and Owner Portal access.
create table public.company_subscription_stops (
 restaurant_id uuid primary key references public.restaurants,
 reason text not null
);
alter table public.company_subscription_stops enable row level security;
revoke all on public.company_subscription_stops from public,anon,authenticated;

create function public.company_set_subscription_stop(target_restaurant uuid, stop_access boolean,
 change_reason text, expected_latest bigint) returns void
language plpgsql security definer set search_path='' as $$
declare latest bigint;
begin
 perform public.pos_require_company_admin();
 if stop_access is null or coalesce(length(btrim(change_reason)),0) not between 1 and 500 then
  raise exception 'Enter a reason of 1 to 500 characters';
 end if;
 perform 1 from public.restaurants where id=target_restaurant for update;
 select id into latest from public.company_subscription_terms where restaurant_id=target_restaurant
 order by starts_on desc limit 1;
 if latest is null or latest is distinct from expected_latest then
  raise exception 'Subscription changed. Refresh and try again.';
 end if;
 if stop_access then
  insert into public.company_subscription_stops values(target_restaurant,btrim(change_reason)) on conflict do nothing;
 else
  delete from public.company_subscription_stops where restaurant_id=target_restaurant;
 end if;
 if not found then raise exception 'Access has already changed. Refresh and try again.'; end if;
 insert into public.company_audit(restaurant_id,actor_id,action,reason)
 values(target_restaurant,auth.uid(),case when stop_access then 'Subscription stopped' else 'Subscription resumed' end,btrim(change_reason));
end $$;
revoke all on function public.company_set_subscription_stop(uuid,boolean,text,bigint) from public,anon;
grant execute on function public.company_set_subscription_stop(uuid,boolean,text,bigint) to authenticated;

create or replace function public.company_save_subscription(target_restaurant uuid, plan_name text, start_date date,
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
 if exists(select from public.company_subscription_stops where restaurant_id=target_restaurant) then
  raise exception 'Resume the subscription before adding a term.';
 end if;
 -- The last day is the day before the anniversary. Feb 29 covers through Feb 28.
 if start_date is null or not isfinite(start_date) or is_trial is distinct from false
    or end_date is distinct from (date_trunc('month',start_date::timestamp)+interval '1 year')::date
       + extract(day from start_date)::int - 2 then
  raise exception 'Subscriptions must cover one calendar year.';
 end if;
 insert into public.company_subscription_terms(restaurant_id,plan,starts_on,ends_on,trial)
 values(target_restaurant,btrim(plan_name),start_date,end_date,is_trial);
 insert into public.company_audit(restaurant_id,actor_id,action,reason)
 values(target_restaurant,auth.uid(),case when previous.id is null then 'Subscription assigned' else 'Subscription renewed' end,
 format('%s · %s through %s', btrim(plan_name), start_date, end_date));
end $$;

create or replace function public.subscription_window(target uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with recursive calendar as (
   select (now() at time zone 'Asia/Kolkata')::date as today
 ), coverage(last_day) as (
   select t.ends_on from public.company_subscription_terms t, calendar
   where t.restaurant_id=target and today between t.starts_on and t.ends_on
   union all
   select t.ends_on from coverage c join public.company_subscription_terms t
     on t.restaurant_id=target and t.starts_on=c.last_day+1
 ), effective as (select max(last_day) as until_day from coverage)
 select jsonb_build_object(
   'restaurantId',target,'checkedAt',now(),
   'endsOn',coalesce(until_day,(select max(ends_on) from public.company_subscription_terms
       where restaurant_id=target and ends_on<today)),
   'status',case when exists(select from public.company_subscription_stops where restaurant_id=target) then 'stopped'
     when until_day is not null then 'active'
     when exists(select from public.company_subscription_terms where restaurant_id=target and ends_on<today) then 'expired'
     else 'inactive' end,
   'daysLeft',until_day-today,
   'expiresAt',(until_day+1)::timestamp at time zone 'Asia/Kolkata')
 from effective,calendar
$$;

create or replace function public.company_directory(search_text text default '', subscription_filter text default '',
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
   term.plan,term.starts_on,coalesce(coverage.ends_on,term.ends_on) as ends_on,
   stop.reason as stop_reason,
   coalesce(stop.restaurant_id is null and coverage.ends_on between today and today+7,false) as expiring,
   case when stop.restaurant_id is not null then 'Stopped' when term.id is null then 'Not configured' when term.starts_on>today then 'Scheduled'
    when term.ends_on<today then 'Expired' when coverage.ends_on<=today+7 then 'Expiring soon'
    when term.trial then 'Trial' else 'Active' end as subscription,
   (block.restaurant_id is not null) as blocked,block.reason as block_reason
  from candidates r
  left join branch_summary bs on bs.restaurant_id=r.id
  left join lateral (
   select t.* from public.company_subscription_terms t where t.restaurant_id=r.id
   order by (t.starts_on<=today) desc, case when t.starts_on<=today then t.starts_on end desc, t.starts_on limit 1
  ) term on true
  left join public.company_subscription_stops stop on stop.restaurant_id=r.id
  left join lateral (
   select (public.subscription_window(r.id)->>'endsOn')::date as ends_on
  ) coverage on term.starts_on<=today and term.ends_on>=today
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
