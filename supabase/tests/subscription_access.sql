begin;
do $$
declare
 r uuid:=gen_random_uuid();
 today date:=(now() at time zone 'Asia/Kolkata')::date;
 window_data jsonb;
begin
 insert into public.restaurants(id,name) values(r,'Subscription test');
 assert public.subscription_window(r)->>'status'='inactive';
 insert into public.company_subscription_terms(restaurant_id,plan,starts_on,ends_on,trial)
 values (r,'Previous',today-30,today-1,false),(r,'Scheduled',today+2,today+30,false);
 assert public.subscription_window(r)->>'status'='expired';
 insert into public.company_subscription_terms(restaurant_id,plan,starts_on,ends_on,trial)
 values (r,'Today',today,today,true);
 window_data:=public.subscription_window(r);
 assert window_data->>'status'='active';
 assert (window_data->>'daysLeft')::int=0;
 assert (window_data->>'expiresAt')::timestamptz=((today+1)::timestamp at time zone 'Asia/Kolkata');
 insert into public.company_subscription_terms(restaurant_id,plan,starts_on,ends_on,trial)
 values (r,'Bridge',today+1,today+1,false);
 assert (public.subscription_window(r)->>'daysLeft')::int=30;
 assert public.pos_subscription_status(repeat('0',64))->>'status'='unbound';
 assert not has_function_privilege('anon','public.subscription_window(uuid)','execute');
 assert not has_function_privilege('authenticated','public.subscription_window(uuid)','execute');
 assert not has_function_privilege('anon','public.owner_subscription_status(uuid)','execute');
 begin
  perform public.owner_subscription_status(r);
  raise exception 'Owner check failed';
 exception when insufficient_privilege then null;
 end;
end $$;
rollback;
