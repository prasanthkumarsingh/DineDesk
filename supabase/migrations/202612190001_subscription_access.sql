-- Resolve the uninterrupted term only. A future term after a gap requires a new check.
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
   'status',case when until_day is not null then 'active'
     when exists(select from public.company_subscription_terms where restaurant_id=target and ends_on<today) then 'expired'
     else 'inactive' end,
   'daysLeft',until_day-today,
   'expiresAt',(until_day+1)::timestamp at time zone 'Asia/Kolkata')
 from effective,calendar
$$;
revoke all on function public.subscription_window(uuid) from public,anon,authenticated;

create or replace function public.owner_subscription_status(target_restaurant uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if public.verified_sales_owner(target_restaurant) is not true then
   raise exception 'Owner access required' using errcode='42501';
 end if;
 return public.subscription_window(target_restaurant);
end $$;
revoke all on function public.owner_subscription_status(uuid) from public,anon;
grant execute on function public.owner_subscription_status(uuid) to authenticated;

create or replace function public.pos_subscription_status(device_secret text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare restaurant uuid;
begin
 select b.restaurant_id into restaurant from public.pos_primary_hubs h
 join public.branches b on b.id=h.branch_id
 where length(device_secret)=64 and h.device_hash=sha256(convert_to(device_secret,'UTF8'));
 if restaurant is null then return jsonb_build_object('status','unbound'); end if;
 return public.subscription_window(restaurant);
end $$;
revoke all on function public.pos_subscription_status(text) from public;
grant execute on function public.pos_subscription_status(text) to anon,authenticated;
