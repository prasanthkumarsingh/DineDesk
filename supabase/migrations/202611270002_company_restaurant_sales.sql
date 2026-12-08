-- Grants are explicit and scoped to one company account and restaurant.
create table public.company_restaurant_sales_grants (
 user_id uuid not null references public.company_staff(user_id) on delete cascade,
 restaurant_id uuid not null references public.restaurants(id) on delete cascade,
 primary key(user_id,restaurant_id)
);
alter table public.company_restaurant_sales_grants enable row level security;
revoke all on public.company_restaurant_sales_grants from public,anon,authenticated;

create function public.company_can_view_restaurant_sales(target_restaurant uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.company_restaurant_sales_grants g
 join auth.users u on u.id=g.user_id
 where g.user_id=auth.uid() and g.restaurant_id=target_restaurant and u.email_confirmed_at is not null)
$$;
create function public.can_read_restaurant_sales(target_restaurant uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select public.verified_sales_owner(target_restaurant) or public.company_can_view_restaurant_sales(target_restaurant)
$$;
revoke all on function public.company_can_view_restaurant_sales(uuid),public.can_read_restaurant_sales(uuid) from public;
grant execute on function public.company_can_view_restaurant_sales(uuid),public.can_read_restaurant_sales(uuid) to authenticated;

create or replace view public.owner_sales_invoice_facts with (security_invoker=true) as
select r.branch_id,r.entity_id as order_id,i->>'id' as bill_id,i as invoice,
 c.body->'settings' as settings,
 public.sales_business_date(i->>'businessDate',i->>'time',c.body->'settings') as business_date,
 nullif(i->>'businessDate','') is null as inferred_date,
 coalesce((i->>'gross')::numeric,(select round(sum(coalesce((l->>'gross')::numeric,(l->>'rate')::numeric*(l->>'qty')::numeric))) from jsonb_array_elements(i->'lines') l),0) as gross,
 coalesce((i->>'subtotal')::numeric,0) as net,coalesce((i->>'tax')::numeric,0) as tax,
 coalesce((i->>'total')::numeric,0) as billed,
 coalesce((select sum((p->>'amount')::numeric) from jsonb_array_elements(i->'payments') p where p->>'status'='succeeded' and p->>'verification' is distinct from 'mock' and p->>'settlement' is distinct from 'simulated'),0) as recorded_paid,
 coalesce((select sum(coalesce((x->>'net')::numeric,0)+coalesce((x->>'tax')::numeric,0)+coalesce((x->>'charges')::numeric,0)) from jsonb_array_elements(i->'credits') x),0) as credited,
 coalesce((select sum((x->>'amount')::numeric) from jsonb_array_elements(i->'charges') x),0) as charges
from public.branch_business_records r
left join public.branch_business_records c on c.branch_id=r.branch_id and c.kind='configuration' and c.entity_id='current'
cross join lateral jsonb_array_elements(r.body->'invoices') i where r.kind='order'
and public.can_read_restaurant_sales((select b.restaurant_id from public.branches b where b.id=r.branch_id));

create or replace view public.owner_sales_entry_facts with (security_invoker=true) as
select f.branch_id,'bill'::text as kind,f.bill_id as id,f.bill_id,f.order_id,f.business_date,
 null::text as method,f.billed as amount,f.gross,
 coalesce((f.invoice->>'discount')::numeric,f.gross-f.net) as discount,
 f.net,f.tax,f.charges,f.billed,1::bigint as bills,
 ''::text as reason,null::numeric as quantity,
 case when f.billed-f.credited-f.recorded_paid>0 then 'Unpaid' else 'Paid' end as status,
 greatest(0,f.billed-f.credited-f.recorded_paid) as unpaid,f.inferred_date
from public.owner_sales_invoice_facts f where f.invoice->>'status' is distinct from 'void'
union all
select f.branch_id,'credit',x->>'id',f.bill_id,f.order_id,
 public.sales_business_date(x->>'businessDate',x->>'time',f.settings),null,
 coalesce((x->>'net')::numeric,0)+coalesce((x->>'tax')::numeric,0)+coalesce((x->>'charges')::numeric,0),0,0,
 -coalesce((x->>'net')::numeric,0),-coalesce((x->>'tax')::numeric,0),-coalesce((x->>'charges')::numeric,0),
 -(coalesce((x->>'net')::numeric,0)+coalesce((x->>'tax')::numeric,0)+coalesce((x->>'charges')::numeric,0)),0,x->>'reason',null,'Credit recorded',0,nullif(x->>'businessDate','') is null
from public.owner_sales_invoice_facts f cross join lateral jsonb_array_elements(f.invoice->'credits') x where f.invoice->>'status' is distinct from 'void'
union all
select f.branch_id,
 case when p->>'verification'='mock' or p->>'settlement'='simulated' then 'simulation' when p->>'status'='succeeded' then 'collection' else 'unconfirmed' end,
 p->>'id',f.bill_id,f.order_id,public.sales_business_date(p->>'businessDate',p->>'time',f.settings),p->>'method',(p->>'amount')::numeric,
 0,0,0,0,0,0,0,'',null,concat(p->>'status','; ',p->>'verification','; settlement: ',p->>'settlement'),0,nullif(p->>'businessDate','') is null
from public.owner_sales_invoice_facts f cross join lateral jsonb_array_elements(f.invoice->'payments') p
union all
select f.branch_id,'refund',x->>'id',f.bill_id,f.order_id,public.sales_business_date(x->>'businessDate',x->>'time',f.settings),
 (select p->>'method' from jsonb_array_elements(f.invoice->'payments') p where p->>'id'=x->>'paymentId'),(x->>'amount')::numeric,
 0,0,0,0,0,0,0,x->>'reason',null,concat('Refund recorded; provider: ',coalesce(x->>'providerStatus','unconfirmed')),0,nullif(x->>'businessDate','') is null
from public.owner_sales_invoice_facts f cross join lateral jsonb_array_elements(f.invoice->'refunds') x
union all
select r.branch_id,'kot-cancellation',concat(t->>'id',':',n.ordinality),null,r.entity_id,
 public.sales_business_date(null,t->>'time',c.body->'settings'),null,null,0,0,0,0,0,0,0,
 concat(n.value->>'name',': ',n.value->>'note'),abs((n.value->>'qty')::numeric),'Kitchen adjustment; not an extra sale',0,true
from public.branch_business_records r
left join public.branch_business_records c on c.branch_id=r.branch_id and c.kind='configuration' and c.entity_id='current'
cross join lateral jsonb_array_elements(r.body->'tickets') t
cross join lateral jsonb_array_elements(t->'changes') with ordinality n
where r.kind='order' and n.value->>'action'='CANCEL'
and public.can_read_restaurant_sales((select b.restaurant_id from public.branches b where b.id=r.branch_id))
union all
select r.branch_id,'audit',r.entity_id,coalesce(r.body->>'invoiceId',r.body->'details'->>'billId'),r.body->'details'->>'orderId',
 public.sales_business_date(r.body->>'businessDate',r.body->>'time',c.body->'settings'),null,null,0,0,0,0,0,0,0,
 coalesce(r.body->>'reason',r.body->'details'->>'reason',''),null,r.body->>'action',0,nullif(r.body->>'businessDate','') is null
from public.branch_business_records r left join public.branch_business_records c on c.branch_id=r.branch_id and c.kind='configuration' and c.entity_id='current'
where r.kind in ('audit','exception')
and public.can_read_restaurant_sales((select b.restaurant_id from public.branches b where b.id=r.branch_id));

create function public.restaurant_sales_report_core(target_restaurant uuid,target_branch uuid default null,
 date_preset text default 'Today',from_date date default null,to_date date default null,
 period_group text default 'day',detail_page integer default 0,detail_limit integer default 50,
 reference_time timestamptz default now(),detail_kind text default 'all') returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare answer jsonb; clock_time timestamptz:=coalesce(reference_time,now());
begin
 if not public.can_read_restaurant_sales(target_restaurant) then raise exception 'Verified restaurant owner required' using errcode='42501';end if;
 if target_branch is not null and not exists(select 1 from public.branches b where b.id=target_branch and b.restaurant_id=target_restaurant) then raise exception 'Branch permission required' using errcode='42501';end if;
 if date_preset not in ('Today','Yesterday','This month','This year','Custom dates') or period_group not in ('day','month','year') or date_preset is null or period_group is null then raise exception 'Unsupported report filter';end if;
 if date_preset='Custom dates' and (from_date is null or to_date is null or from_date>to_date or to_date-from_date>3660) then raise exception 'Select a valid date range of at most ten years';end if;
 if detail_page is null or detail_limit is null or detail_page<0 or detail_page>1000000 or detail_limit not between 1 and 500 then raise exception 'Invalid detail page';end if;
 if detail_kind is null or detail_kind not in ('all','bills','collections','adjustments') then raise exception 'Invalid evidence filter';end if;
 with scope as materialized (
  select b.id,b.name,r.name as restaurant,c.body->'settings' as settings,
   s.last_contact,s.last_received,s.pending,s.invalid,s.backfill_complete,
   s.last_received is not null and exists(select 1 from public.branch_business_records x where x.branch_id=b.id and x.kind in ('order','configuration')) as has_data,
   c.entity_id is not null and jsonb_typeof(c.body->'settings') is not distinct from 'object' as has_configuration,
   public.sales_business_date(null,clock_time::text,c.body->'settings') as today
  from public.branches b join public.restaurants r on r.id=b.restaurant_id
  left join public.branch_business_records c on c.branch_id=b.id and c.kind='configuration' and c.entity_id='current'
  left join public.branch_business_status s on s.branch_id=b.id
  where b.restaurant_id=target_restaurant and (target_branch is null or b.id=target_branch)
 ), branches as materialized (
  select s.*, s.has_data and s.has_configuration and (date_preset='Custom dates' or s.today is not null) as can_report,
   case date_preset when 'Today' then today when 'Yesterday' then today-1 when 'This month' then date_trunc('month',today)::date when 'This year' then date_trunc('year',today)::date else from_date end as date_from,
   case date_preset when 'Today' then today when 'Yesterday' then today-1 when 'This month' then (date_trunc('month',today)+interval '1 month -1 day')::date when 'This year' then (date_trunc('year',today)+interval '1 year -1 day')::date else to_date end as date_to
  from scope s
 ), facts as materialized (
  select e.*,b.name as branch,b.date_from,b.date_to from public.owner_sales_entry_facts e join branches b on b.id=e.branch_id where b.can_report
 ), selected as materialized (select * from facts where business_date between date_from and date_to),
 branch_totals as (
  select b.id,b.name,b.date_from,b.date_to,case when b.has_configuration and b.today is not null then coalesce(b.settings->>'timezone','Asia/Kolkata') end as timezone,
   b.last_contact,b.last_received,b.pending,b.invalid,b.backfill_complete,b.has_data,
   array_remove(array[
    case when not b.has_data then 'No data received' end,
    case when not b.has_configuration then 'Branch configuration not received' end,
    case when b.today is null then 'Branch business calendar unavailable or invalid' end,
    case when b.backfill_complete is distinct from true then 'Historical backfill incomplete' end,
    case when b.pending is null or b.pending>0 then 'Pending records or backlog unknown' end,
    case when b.invalid is null or b.invalid>0 then 'Delivery errors or error status unknown' end,
    case when b.last_contact is null or b.last_contact<clock_time-interval '30 seconds' then 'Delivery acknowledgement stale; local changes may be missing' end,
    case when exists(select 1 from facts f where f.branch_id=b.id and f.business_date is null) then 'Records with unusable business dates' end,
    case when exists(select 1 from facts f where f.branch_id=b.id and f.kind in ('bill','credit','collection','refund') and f.inferred_date) then 'Historical financial dates inferred from timestamps and received settings' end
   ],null) as coverage_reasons,
   case when b.can_report then coalesce(sum(e.gross),0) end as gross,
   case when b.can_report then coalesce(sum(e.discount),0) end as discounts,
   case when b.can_report then coalesce(sum(e.net),0) end as net,
   case when b.can_report then coalesce(sum(e.tax),0) end as tax,
   case when b.can_report then coalesce(sum(e.charges),0) end as charges,
   case when b.can_report then coalesce(sum(e.billed),0) end as billed,
   case when b.can_report then coalesce(sum(e.bills),0) end as bill_count,
   case when b.can_report then coalesce(sum(e.amount) filter(where e.kind='collection'),0) end as recorded_collections,
   case when b.can_report then coalesce(sum(e.amount) filter(where e.kind='refund'),0) end as refunds,
   case when b.can_report then coalesce(sum(e.unpaid),0) end as unpaid
  from branches b left join selected e on e.branch_id=b.id group by b.id,b.name,b.date_from,b.date_to,b.settings,b.last_contact,b.last_received,b.pending,b.invalid,b.backfill_complete,b.has_data,b.has_configuration,b.can_report,b.today
 ), methods as (
  select distinct e.method from selected e where e.method is not null
  union select distinct x from branches b cross join lateral jsonb_array_elements_text(b.settings->'enabledTenders') x where b.can_report
 ), payments as (
  select m.method,coalesce(sum(e.amount) filter(where e.kind='collection'),0) as recorded,
   coalesce(sum(e.amount) filter(where e.kind='refund'),0) as refunds,
   coalesce(sum(e.amount) filter(where e.kind='unconfirmed'),0) as unconfirmed,
   coalesce(sum(e.amount) filter(where e.kind='simulation'),0) as simulated,
   'Recorded only; provider settlement not confirmed by these records'::text as settlement
  from methods m left join selected e on e.method=m.method group by m.method
 ), buckets as (
  select distinct to_char(d,case period_group when 'year' then 'YYYY' when 'month' then 'YYYY-MM' else 'YYYY-MM-DD' end) as period
  from branches b cross join lateral generate_series(b.date_from::timestamp,b.date_to::timestamp,interval '1 day') d
 ), series as (
  select k.period,coalesce(sum(e.gross),0) as gross,coalesce(sum(e.discount),0) as discounts,
   coalesce(sum(e.net),0) as net,coalesce(sum(e.tax),0) as tax,coalesce(sum(e.billed),0) as billed,coalesce(sum(e.bills),0) as bill_count,
   coalesce(sum(e.amount) filter(where e.kind='collection'),0) as recorded_collections,coalesce(sum(e.amount) filter(where e.kind='refund'),0) as refunds
  from buckets k left join selected e on to_char(e.business_date,case period_group when 'year' then 'YYYY' when 'month' then 'YYYY-MM' else 'YYYY-MM-DD' end)=k.period group by k.period
 ), drill as materialized (select * from selected where detail_kind='all' or detail_kind='bills' and kind='bill' or detail_kind='collections' and kind in ('collection','unconfirmed','simulation') or detail_kind='adjustments' and kind in ('credit','refund','audit','kot-cancellation')),
 detail as (select * from drill order by business_date desc,branch_id,kind,id offset detail_page::bigint*detail_limit limit detail_limit),
 totals as (select sum(gross) as gross,sum(discounts) as discounts,sum(net) as net,sum(tax) as tax,sum(charges) as charges,sum(billed) as billed,sum(bill_count) as bill_count,sum(recorded_collections) as recorded_collections,sum(refunds) as refunds,sum(unpaid) as unpaid from branch_totals)
 select jsonb_build_object(
  'restaurantId',target_restaurant,'restaurant',(select name from public.restaurants where id=target_restaurant),
  'referenceTime',clock_time,'preset',date_preset,'group',period_group,
  'sourceVersion',(select encode(sha256(convert_to(coalesce(string_agg(concat(x.branch_id,':',x.kind,':',x.entity_id,':',x.version,':',x.body_hash),'|' order by x.branch_id,x.kind,x.entity_id),''),'UTF8')),'hex') from public.branch_business_records x join branches b on b.id=x.branch_id where x.kind in ('configuration','order','audit','exception')),
  'partial',coalesce((select bool_or(cardinality(coverage_reasons)>0) from branch_totals),true),
  'summary',(select to_jsonb(t) from totals t),
  'branches',coalesce((select jsonb_agg(to_jsonb(b) order by b.name,b.id) from branch_totals b),'[]'),
  'payments',coalesce((select jsonb_agg(to_jsonb(p) order by p.method) from payments p),'[]'),
  'series',case when exists(select 1 from branches where can_report) then coalesce((select jsonb_agg(to_jsonb(s) order by s.period) from series s),'[]') else '[]'::jsonb end,
  'details',coalesce((select jsonb_agg(to_jsonb(d) order by d.business_date desc,d.branch_id,d.kind,d.id) from detail d),'[]'),
  'detailCount',(select count(*) from drill),'page',detail_page,'pageSize',detail_limit,
  'unusableDates',(select count(*) from facts where business_date is null),
  'inferredFinancialDates',(select count(*) from facts where inferred_date and kind in ('bill','credit','collection','refund'))
 ) into answer;
 return answer;
end $$;
revoke all on function public.sales_business_date(text,text,jsonb) from public;
create or replace function public.owner_sales_report(target_restaurant uuid,target_branch uuid default null,
 date_preset text default 'Today',from_date date default null,to_date date default null,
 period_group text default 'day',detail_page integer default 0,detail_limit integer default 50,
 reference_time timestamptz default now(),detail_kind text default 'all') returns jsonb
language plpgsql stable security invoker set search_path='' as $$
begin
 if not public.verified_sales_owner(target_restaurant) then raise exception 'Sales report access denied' using errcode='42501';end if;
 return public.restaurant_sales_report_core(target_restaurant,target_branch,date_preset,from_date,to_date,period_group,detail_page,detail_limit,reference_time,detail_kind);
end $$;
create or replace function public.company_sales_report(target_restaurant uuid,target_branch uuid default null,
 date_preset text default 'Today',from_date date default null,to_date date default null,
 period_group text default 'day',detail_page integer default 0,detail_limit integer default 50,
 reference_time timestamptz default now(),detail_kind text default 'all') returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.company_can_view_restaurant_sales(target_restaurant) then raise exception 'Sales report access denied' using errcode='42501';end if;
 return public.restaurant_sales_report_core(target_restaurant,target_branch,date_preset,from_date,to_date,period_group,detail_page,detail_limit,reference_time,detail_kind);
end $$;

revoke all on function public.restaurant_sales_report_core(uuid,uuid,text,date,date,text,integer,integer,timestamptz,text),public.company_sales_report(uuid,uuid,text,date,date,text,integer,integer,timestamptz,text) from public,anon,authenticated;
grant execute on function public.company_sales_report(uuid,uuid,text,date,date,text,integer,integer,timestamptz,text) to authenticated;

grant execute on function public.restaurant_sales_report_core(uuid,uuid,text,date,date,text,integer,integer,timestamptz,text) to authenticated;
