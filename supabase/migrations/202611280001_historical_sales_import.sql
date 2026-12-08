create table public.historical_sales_branch_grants (
  user_id uuid not null references public.company_staff on delete cascade,
  branch_id uuid not null references public.branches on delete cascade,
  primary key (user_id, branch_id)
);

create table public.historical_sales_imports (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  branch_id uuid not null,
  fingerprint text not null,
  actor_id uuid not null,
  imported_at timestamptz not null default now(),
  unique (restaurant_id, fingerprint),
  unique (branch_id, id),
  foreign key (restaurant_id, branch_id) references public.branches (restaurant_id, id)
);

create table public.historical_sales_rows (
  branch_id uuid not null,
  import_id uuid not null,
  section text not null,
  source_id text not null,
  fields jsonb not null,
  primary key (branch_id, section, source_id),
  foreign key (branch_id, import_id) references public.historical_sales_imports (branch_id, id)
);

alter table public.historical_sales_branch_grants enable row level security;
alter table public.historical_sales_imports enable row level security;
alter table public.historical_sales_rows enable row level security;
revoke all on public.historical_sales_branch_grants, public.historical_sales_imports,
  public.historical_sales_rows from public, anon, authenticated;
grant select on public.historical_sales_imports, public.historical_sales_rows to authenticated;
create policy historical_import_report_read on public.historical_sales_imports for select to authenticated
  using (public.can_read_restaurant_sales(restaurant_id));
create policy historical_rows_report_read on public.historical_sales_rows for select to authenticated
  using (import_id in (select i.id from public.historical_sales_imports i));

create function public.can_import_historical_sales(restaurant uuid, branch uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.company_can_view_restaurant_sales(restaurant) and exists (
    select 1 from public.historical_sales_branch_grants g
    join public.branches b on b.id = g.branch_id
    where b.restaurant_id = restaurant and b.id = branch and g.user_id = auth.uid()
  )
$$;

create function public.historical_sales_targets() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('restaurantId', r.id, 'restaurant', r.name,
    'branchId', b.id, 'branch', b.name) order by r.name, b.name), '[]')
  from public.branches b join public.restaurants r on r.id = b.restaurant_id
  join public.historical_sales_branch_grants g on g.branch_id = b.id and g.user_id = auth.uid()
  where public.can_import_historical_sales(r.id, b.id)
$$;

create function public.historical_sales_import(target_restaurant uuid, target_branch uuid, tables jsonb,
  confirmation text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  expected constant jsonb := '{
    "Menu":{"item_id":"id","item_name":"text","category":"text","unit":"text","list_price_inr":"money","sample_tax_pct":"percent","status":"text"},
    "Orders":{"order_id":"id","business_date":"date","opened_at_local":"timestamp","channel":"text","table_code":"optional","operator_code":"text","status":"text"},
    "Lines":{"line_id":"id","order_id":"id","item_id":"id","item_name_at_sale":"text","qty":"quantity","unit_price_inr":"money","line_total_inr":"money"},
    "Bills":{"bill_id":"id","order_id":"id","business_date":"date","issued_at_local":"timestamp","subtotal_inr":"money","discount_inr":"money","net_sales_inr":"money","tax_inr":"money","bill_total_inr":"money","status":"text"},
    "Payments":{"payment_id":"id","bill_id":"id","paid_at_local":"timestamp","method":"text","amount_inr":"money"},
    "Daily":{"business_date":"date","orders":"count","bills":"count","net_sales_inr":"money","tax_inr":"money","billed_inr":"money","collected_inr":"money"}
  }';
  section_name text;
  specification jsonb;
  col text;
  field_type text;
  row_entry record;
  value text;
  problem text;
  issues jsonb := '[]';
  payload_hash text;
  preview_token text;
  batch public.historical_sales_imports%rowtype;
  result jsonb;
  normalized jsonb;
begin
  if not public.can_import_historical_sales(target_restaurant, target_branch) then
    raise exception 'Historical sales import permission required for this restaurant and branch' using errcode = '42501';
  end if;
  if jsonb_typeof(tables) is distinct from 'object' or octet_length(tables::text) > 12000000 then
    raise exception 'Provide labeled tables within the 12 MB data limit';
  end if;
  for section_name, specification in select key, val from jsonb_each(expected) e(key,val) loop
    if section_name = 'Daily' and not tables ? section_name then continue; end if;
    if jsonb_typeof(tables->section_name) is distinct from 'array' then
      issues := issues || jsonb_build_array(jsonb_build_object('section',section_name,'row',1,'field','Table','message','Missing labeled table'));
      continue;
    end if;
    if jsonb_array_length(tables->section_name) > 50000 then raise exception 'A table exceeds 50,000 rows'; end if;
    if section_name in ('Menu','Orders','Lines','Bills','Payments') and jsonb_array_length(tables->section_name) = 0 then
      issues := issues || jsonb_build_array(jsonb_build_object('section',section_name,'row',1,'field','Table','message','Add at least one data row'));
    end if;
    for row_entry in select * from jsonb_array_elements(tables->section_name) with ordinality as t(entry, position) loop
      for col, field_type in select key, val from jsonb_each_text(specification) e(key,val) loop
        value := row_entry.entry->'fields'->>col;
        problem := case
          when jsonb_typeof(row_entry.entry->'fields'->col) is distinct from 'string'
            or value is null or btrim(value) <> value or (value = '' and field_type <> 'optional') then 'Enter a value'
          when field_type in ('id','text','optional') and length(value) > 160 then 'Use at most 160 characters'
          when field_type = 'date' and (value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
            or public.sales_business_date(value, null, null) is null) then 'Use a valid business date (YYYY-MM-DD)'
          when field_type = 'timestamp' and (
            value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[ T]([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
            or public.sales_business_date(left(value,10), null, null) is null) then 'Use a valid local date and time (YYYY-MM-DD HH:MM)'
          when field_type = 'percent' then
            case when value !~ '^[0-9]{1,3}(\.[0-9]{1,2})?$' then 'Enter a percentage from 0 to 100'
                 when value::numeric > 100 then 'Enter a percentage from 0 to 100' end
          when section_name = 'Orders' and col = 'status' and lower(value) <> 'closed' then 'Only closed orders can be imported'
          when section_name = 'Bills' and col = 'status' and lower(value) <> 'paid' then 'Only paid bills can be imported'
          when field_type = 'quantity' then
            case when value !~ '^[0-9]{1,7}(\.[0-9]{1,3})?$' then 'Enter a positive quantity with up to three decimals'
                 when value::numeric <= 0 then 'Quantity must be positive' end
          when field_type = 'money' and value !~ '^[0-9]{1,9}(\.[0-9]{1,2})?$' then 'Enter a nonnegative rupee amount with up to two decimals'
          when field_type = 'count' and value !~ '^[0-9]{1,7}$' then 'Enter a whole number'
        end;
        if problem is not null then
          issues := issues || jsonb_build_array(jsonb_build_object('section',section_name,'row',row_entry.entry->'row','field',col,'message',problem));
          if jsonb_array_length(issues) >= 100 then return jsonb_build_object('errors',issues); end if;
        end if;
      end loop;
    end loop;
  end loop;
  if issues <> '[]' then return jsonb_build_object('errors',issues); end if;

  -- Canonical values, independent of Office file metadata, row ordering and numeric spelling.
  with entries as materialized (
    select e.key as section, r->'row' as row_number, r->'fields' as f
    from jsonb_each(tables) e cross join lateral jsonb_array_elements(
      case when expected ? e.key then e.value else '[]'::jsonb end) r
  ), records as materialized (
    select e.section, e.row_number,
      case e.section when 'Menu' then 'item_id' when 'Orders' then 'order_id'
        when 'Lines' then 'line_id' when 'Bills' then 'bill_id'
        when 'Payments' then 'payment_id' else 'business_date' end as id_field,
      (select jsonb_object_agg(s.key, case when s.value in ('quantity','money','count','percent')
        then to_jsonb(trim_scale((e.f->>s.key)::numeric)::text)
        when s.value = 'timestamp' then to_jsonb(to_char((e.f->>s.key)::timestamp,'YYYY-MM-DD HH24:MI:SS'))
        else e.f->s.key end)
       from jsonb_each_text(expected->e.section) s) as f
    from entries e
  ), indexed as materialized (
    select *, f->>id_field as id, coalesce(f->>'business_date',left(f->>'paid_at_local',10)) as date,
      count(*) over (partition by section,f->>id_field) as copies
    from records
  ), bills_by_order as (
    select f->>'order_id' as order_id, sum((f->>'subtotal_inr')::numeric) as subtotal
    from indexed where section = 'Bills' group by 1
  ), lines_by_order as (
    select f->>'order_id' as order_id, sum((f->>'line_total_inr')::numeric) as subtotal
    from indexed where section = 'Lines' group by 1
  ), paid_by_bill as (
    select f->>'bill_id' as bill_id, sum((f->>'amount_inr')::numeric) as amount
    from indexed where section = 'Payments' group by 1
  ), bill_days as (
    select date, count(*) as bills, sum((f->>'net_sales_inr')::numeric) as net,
      sum((f->>'tax_inr')::numeric) as tax, sum((f->>'bill_total_inr')::numeric) as billed
    from indexed where section = 'Bills' group by date
  ), order_days as (
    select date, count(*) as orders from indexed where section = 'Orders' group by date
  ), method_totals as (
    select f->>'method' as method, sum((f->>'amount_inr')::numeric) as amount
    from indexed where section = 'Payments' group by 1
  ), payment_days as (
    select date, sum((f->>'amount_inr')::numeric) as collected
    from indexed where section = 'Payments' group by date
  ), validation as (
    select i.section,i.row_number,v.field,v.message from indexed i
    left join indexed o on o.section = 'Orders' and o.id = i.f->>'order_id' and o.copies = 1
    left join indexed m on m.section = 'Menu' and m.id = i.f->>'item_id' and m.copies = 1
    left join indexed b on b.section = 'Bills' and b.id = i.f->>'bill_id' and b.copies = 1
    left join lines_by_order l on l.order_id = i.id and i.section = 'Orders'
    left join bills_by_order bo on bo.order_id = i.id and i.section = 'Orders'
    left join paid_by_bill p on p.bill_id = i.id and i.section = 'Bills'
    left join bill_days d on d.date = i.date and i.section = 'Daily'
    left join order_days od on od.date = i.date and i.section = 'Daily'
    left join payment_days pd on pd.date = i.date and i.section = 'Daily'
    cross join lateral (values
      (i.id_field, 'Duplicate ID or business date', i.copies > 1),
      ('order_id','Order reference is missing or duplicated',i.section in ('Lines','Bills') and o.id is null),
      ('item_id','Menu item reference is missing or duplicated',i.section = 'Lines' and m.id is null),
      ('bill_id','Bill reference is missing or duplicated',i.section = 'Payments' and b.id is null),
      ('business_date','Bill and order business dates must match',i.section = 'Bills' and o.date <> i.date),
      ('business_date','Payment date precedes the bill date',i.section = 'Payments' and i.date < b.date),
      ('order_id','Order requires lines and bills with matching subtotals',i.section = 'Orders' and (l.subtotal is null or bo.subtotal is null or l.subtotal <> bo.subtotal)),
      ('line_total_inr','Quantity times unit price must equal line total',i.section = 'Lines'
        and round((i.f->>'qty')::numeric * (i.f->>'unit_price_inr')::numeric,2) <> (i.f->>'line_total_inr')::numeric),
      ('net_sales_inr','Subtotal minus discount must equal net sales',i.section = 'Bills'
        and (i.f->>'subtotal_inr')::numeric - (i.f->>'discount_inr')::numeric <> (i.f->>'net_sales_inr')::numeric),
      ('bill_total_inr','Net sales plus tax must equal bill total',i.section = 'Bills'
        and (i.f->>'net_sales_inr')::numeric + (i.f->>'tax_inr')::numeric <> (i.f->>'bill_total_inr')::numeric),
      ('bill_total_inr','Payments must add up to the bill total',i.section = 'Bills'
        and (p.amount is null or p.amount <> (i.f->>'bill_total_inr')::numeric)),
      ('orders','Daily order count differs from Orders',i.section = 'Daily' and coalesce(od.orders,0) <> (i.f->>'orders')::numeric),
      ('bills','Daily bill count differs from Bills',i.section = 'Daily' and coalesce(d.bills,0) <> (i.f->>'bills')::numeric),
      ('net_sales_inr','Daily net sales differ from Bills',i.section = 'Daily' and coalesce(d.net,0) <> (i.f->>'net_sales_inr')::numeric),
      ('tax_inr','Daily tax differs from Bills',i.section = 'Daily' and coalesce(d.tax,0) <> (i.f->>'tax_inr')::numeric),
      ('billed_inr','Daily bill total differs from Bills',i.section = 'Daily' and coalesce(d.billed,0) <> (i.f->>'billed_inr')::numeric),
      ('collected_inr','Daily collections differ from Payments',i.section = 'Daily' and coalesce(pd.collected,0) <> (i.f->>'collected_inr')::numeric)
    ) v(field,message,failed) where v.failed
    union all
    select 'Daily', '1'::jsonb, 'business_date', 'Missing summary for '||d.date
    from (select date from bill_days union select date from payment_days) d
    where jsonb_array_length(coalesce(tables->'Daily','[]')) > 0
      and not exists (select 1 from indexed i where i.section = 'Daily' and i.date = d.date)
  )
  select
    coalesce((select jsonb_agg(to_jsonb(v)) from (select section,row_number as row,field,message
      from validation order by section,row_number,field limit 100) v),'[]'),
    (select jsonb_agg(jsonb_build_object('section',section,'id',id,'fields',f) order by section,id)
      from indexed where section <> 'Daily'),
    jsonb_build_object(
      'branch',(select name from public.branches where id = target_branch),
      'from',(select min(date) from (select date from bill_days union select date from payment_days) d),
      'to',(select max(date) from (select date from bill_days union select date from payment_days) d),
      'days',(select count(*) from (select date from bill_days union select date from payment_days) d),
      'menuItems',(select count(*) from indexed where section = 'Menu'),
      'menu',(select jsonb_agg(jsonb_build_object('id',id,'name',f->>'item_name') order by id) from indexed where section = 'Menu'),
      'orders',(select count(*) from indexed where section = 'Orders'),
      'bills',(select sum(bills) from bill_days), 'net',(select sum(net) from bill_days),
      'tax',(select sum(tax) from bill_days), 'total',(select sum(billed) from bill_days),
      'collected',(select sum(collected) from payment_days),
      'payments',(select jsonb_agg(to_jsonb(m) order by method) from method_totals m)
    )
  into issues, normalized, result;
  if issues <> '[]' then return jsonb_build_object('errors',issues); end if;

  payload_hash := encode(sha256(convert_to(normalized::text,'UTF8')),'hex');
  preview_token := encode(sha256(convert_to(
    target_restaurant::text || '/' || target_branch::text || '/' || auth.uid()::text || '/' || payload_hash,'UTF8')),'hex');
  if confirmation is not null then
    if confirmation <> preview_token then raise exception 'Import changed. Preview it again before confirming.'; end if;
    perform pg_advisory_xact_lock(hashtextextended('historical-sales/'||target_restaurant::text||'/'||payload_hash,0));
    perform pg_advisory_xact_lock(hashtextextended('historical-sales/'||target_branch::text,0));
  end if;
  select * into batch from public.historical_sales_imports i
    where i.restaurant_id = target_restaurant and i.fingerprint = payload_hash;
  if found then
    if batch.branch_id <> target_branch then
      return jsonb_build_object('errors',jsonb_build_array(jsonb_build_object(
        'section','Import','row',1,'field','File','message','These sales have already been imported for this restaurant.')));
    end if;
    return result || jsonb_build_object('alreadyImported',true,'importId',batch.id,'importedAt',batch.imported_at);
  end if;

  with live_orders as materialized (
    select entity_id, body from public.branch_business_records
    where branch_id = target_branch and kind = 'order'
  ), live_ids as materialized (
    select 'Orders' as section, entity_id as id from live_orders
    union all select 'Bills', i->>'id' from live_orders o cross join lateral jsonb_array_elements(o.body->'invoices') i
    union all select 'Payments', p->>'id' from live_orders o cross join lateral jsonb_array_elements(o.body->'invoices') i
      cross join lateral jsonb_array_elements(i->'payments') p
    union all select 'Lines', l->>'id' from live_orders o cross join lateral jsonb_array_elements(o.body->'order'->'lines') l
  ), source_rows as (
    select t.key as section, r->'row' as row, case t.key when 'Menu' then 'item_id' when 'Orders' then 'order_id'
      when 'Lines' then 'line_id' when 'Bills' then 'bill_id' else 'payment_id' end as field, r->'fields' as f
    from jsonb_each(tables) t cross join lateral jsonb_array_elements(
      case when expected ? t.key and t.key <> 'Daily' then t.value else '[]'::jsonb end) r
  )
  select coalesce(jsonb_agg(to_jsonb(conflicts)),'[]') into issues from (
    select s.section,s.row,s.field,
      case when h.source_id is not null and h.fields is distinct from n->'fields'
        then 'ID exists with different values in the target branch'
        else 'ID already exists in the target branch' end as message
    from source_rows s
    join jsonb_array_elements(normalized) n on n->>'section' = s.section and n->>'id' = s.f->>s.field
    left join public.historical_sales_rows h on h.branch_id = target_branch
      and h.section = s.section and h.source_id = s.f->>s.field
    where (h.source_id is not null and (s.section <> 'Menu' or h.fields is distinct from n->'fields'))
      or exists (select 1 from live_ids l where l.section = s.section and l.id = s.f->>s.field)
    order by (h.fields is distinct from n->'fields') desc,s.section,s.row limit 100
  ) conflicts;
  if issues <> '[]' then return jsonb_build_object('errors',issues); end if;
  if confirmation is null then
    return result || jsonb_build_object('confirmation',preview_token);
  end if;

  insert into public.historical_sales_imports (restaurant_id,branch_id,fingerprint,actor_id)
    values (target_restaurant,target_branch,payload_hash,auth.uid()) returning * into batch;
  insert into public.historical_sales_rows (branch_id,import_id,section,source_id,fields)
    select target_branch,batch.id,n->>'section',n->>'id',n->'fields' from jsonb_array_elements(normalized) n
    where n->>'section' <> 'Menu' or not exists (
      select 1 from public.historical_sales_rows h where h.branch_id = target_branch and
        h.section = 'Menu' and h.source_id = n->>'id'
    );
  return result || jsonb_build_object('importId',batch.id,'importedAt',batch.imported_at);
end
$$;

revoke all on function public.can_import_historical_sales(uuid,uuid),
  public.historical_sales_targets(), public.historical_sales_import(uuid,uuid,jsonb,text) from public, anon, authenticated;
grant execute on function public.historical_sales_targets(),
  public.historical_sales_import(uuid,uuid,jsonb,text) to authenticated;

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
and public.can_read_restaurant_sales((select b.restaurant_id from public.branches b where b.id=r.branch_id))
union all
select b.branch_id,'bill',b.source_id,b.source_id,b.fields->>'order_id',(b.fields->>'business_date')::date,
 null,(b.fields->>'bill_total_inr')::numeric*100,(b.fields->>'subtotal_inr')::numeric*100,
 (b.fields->>'discount_inr')::numeric*100,(b.fields->>'net_sales_inr')::numeric*100,
 (b.fields->>'tax_inr')::numeric*100,0,(b.fields->>'bill_total_inr')::numeric*100,1,
 'Historical import',null,'Paid',0,false
from public.historical_sales_rows b where b.section='Bills'
union all
select p.branch_id,'collection',p.source_id,b.source_id,b.fields->>'order_id',left(p.fields->>'paid_at_local',10)::date,
 p.fields->>'method',(p.fields->>'amount_inr')::numeric*100,
 0,0,0,0,0,0,0,'Historical import',null,'Recorded',0,false
from public.historical_sales_rows p join public.historical_sales_rows b
 on b.branch_id=p.branch_id and b.section='Bills' and b.source_id=p.fields->>'bill_id'
where p.section='Payments';

create or replace function public.restaurant_sales_report_core(target_restaurant uuid,target_branch uuid default null,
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
   exists(select 1 from public.historical_sales_imports i where i.branch_id=b.id) as has_history,
   s.last_contact,s.last_received,s.pending,s.invalid,s.backfill_complete,
   s.last_received is not null and exists(select 1 from public.branch_business_records x where x.branch_id=b.id and x.kind in ('order','configuration')) as has_data,
   c.entity_id is not null and jsonb_typeof(c.body->'settings') is not distinct from 'object' as has_configuration,
   public.sales_business_date(null,clock_time::text,c.body->'settings') as today,
   coalesce(public.sales_business_date(null,clock_time::text,c.body->'settings'),
     case when exists(select 1 from public.historical_sales_imports i where i.branch_id=b.id)
       then (clock_time at time zone 'Asia/Kolkata')::date end) as report_today
  from public.branches b join public.restaurants r on r.id=b.restaurant_id
  left join public.branch_business_records c on c.branch_id=b.id and c.kind='configuration' and c.entity_id='current'
  left join public.branch_business_status s on s.branch_id=b.id
  where b.restaurant_id=target_restaurant and (target_branch is null or b.id=target_branch)
 ), branches as materialized (
  select s.*, ((s.has_data and s.has_configuration) or s.has_history) and (date_preset='Custom dates' or s.report_today is not null) as can_report,
   case date_preset when 'Today' then report_today when 'Yesterday' then report_today-1 when 'This month' then date_trunc('month',report_today)::date when 'This year' then date_trunc('year',report_today)::date else from_date end as date_from,
   case date_preset when 'Today' then report_today when 'Yesterday' then report_today-1 when 'This month' then (date_trunc('month',report_today)+interval '1 month -1 day')::date when 'This year' then (date_trunc('year',report_today)+interval '1 year -1 day')::date else to_date end as date_to
  from scope s
 ), facts as materialized (
  select e.*,b.name as branch,b.date_from,b.date_to from public.owner_sales_entry_facts e join branches b on b.id=e.branch_id
  where b.can_report and ((b.has_data and b.has_configuration)
    or (e.kind in ('bill','collection') and e.reason='Historical import'))
 ), selected as materialized (select * from facts where business_date between date_from and date_to),
 branch_totals as (
  select b.id,b.name,b.date_from,b.date_to,case when (b.has_configuration and b.today is not null) or b.has_history then coalesce(b.settings->>'timezone','Asia/Kolkata') end as timezone,
   b.last_contact,b.last_received,b.pending,b.invalid,b.backfill_complete,b.has_data,
   array_remove(array[
    case when not b.has_data then case when b.has_history then 'No POS business data received' else 'No data received' end end,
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
  from branches b left join selected e on e.branch_id=b.id group by b.id,b.name,b.date_from,b.date_to,b.settings,b.last_contact,b.last_received,b.pending,b.invalid,b.backfill_complete,b.has_data,b.has_configuration,b.has_history,b.can_report,b.today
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
  'sourceVersion',(select encode(sha256(convert_to(coalesce(string_agg(concat(x.branch_id,':',x.kind,':',x.entity_id,':',x.version,':',x.body_hash),'|' order by x.branch_id,x.kind,x.entity_id),''),'UTF8')),'hex') from (
    select x.branch_id,x.kind,x.entity_id,x.version,x.body_hash from public.branch_business_records x
      where x.kind in ('configuration','order','audit','exception')
    union all select i.branch_id,'historical-import',i.id::text,1,i.fingerprint from public.historical_sales_imports i
  ) x join branches b on b.id=x.branch_id),
  'businessDays',(select count(distinct business_date) from selected where kind in ('bill','collection')),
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
