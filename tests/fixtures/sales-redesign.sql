-- September reference data for the disposable owner-sales browser database.
insert into public.branches(id, restaurant_id, name) values
 ('d0010000-0000-4000-8000-000000000091', :'restaurant', 'Market Street'),
 ('d0010000-0000-4000-8000-000000000092', :'restaurant', 'Station Road')
on conflict do nothing;

insert into public.historical_sales_imports(id, restaurant_id, branch_id, fingerprint, actor_id)
values ('d0010000-0000-4000-8000-000000000093', :'restaurant',
 'd0010000-0000-4000-8000-000000000091', 'sales-redesign-browser-fixture', :'company')
on conflict do nothing;

with bills as (
 select 'SEP-' || lpad(n::text, 3, '0') as bill_id, date '2026-09-01' + (n - 1) / 6 as business_date,
   case when n = 1 then 25000 else 0 end as discount
 from generate_series(1, 180) n
), totals as (
 select *, 38000 - discount as net, (38000 - discount) / 20 as tax from bills
), running as (
 select *, sum(net + tax) over (order by bill_id) as end_paise from totals
), tenders(method, start_paise, end_paise) as (
 values ('Card', 0, 2251725), ('Cash', 2251725, 3989725), ('UPI', 3989725, 7155750)
), rows as (
 select 'Bills' as section, bill_id as source_id, jsonb_build_object(
   'bill_id', bill_id, 'order_id', 'ORDER-' || bill_id, 'business_date', business_date,
   'subtotal_inr', 380, 'discount_inr', discount / 100.0, 'net_sales_inr', net / 100.0,
   'tax_inr', tax / 100.0, 'bill_total_inr', (net + tax) / 100.0) as fields
 from running
 union all
 select 'Lines', 'LINE-' || bill_id, jsonb_build_object(
   'line_id', 'LINE-' || bill_id, 'order_id', 'ORDER-' || bill_id,
   'item_name_at_sale', 'Lunch platter', 'qty', 1, 'unit_price_inr', 380, 'line_total_inr', 380)
 from running
 union all
 select 'Payments', bill_id || '-' || method, jsonb_build_object(
   'payment_id', bill_id || '-' || method, 'bill_id', bill_id, 'method', method,
   'paid_at_local', business_date || 'T14:00:00+05:30',
   'amount_inr', (least(running.end_paise, tenders.end_paise) -
     greatest(running.end_paise - net - tax, start_paise)) / 100.0)
 from running join tenders on running.end_paise > start_paise and running.end_paise - net - tax < tenders.end_paise
)
insert into public.historical_sales_rows(branch_id, import_id, section, source_id, fields)
select 'd0010000-0000-4000-8000-000000000091', 'd0010000-0000-4000-8000-000000000093',
 section, source_id, fields from rows
on conflict do nothing;
