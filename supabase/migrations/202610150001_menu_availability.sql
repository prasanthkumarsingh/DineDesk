-- Operational writes are accepted only by the outlet hub using server credentials.
create table public.item_channel_availability (
 tenant_id uuid not null, outlet_id uuid not null, menu_item_id text not null,
 channel text not null check(channel in ('Dine-in','Takeaway','Home Delivery','Swiggy','Zomato')),
 is_enabled boolean not null, revision bigint not null check(revision>=0),
 updated_at timestamptz not null, updated_by text not null,
 external_status text not null default 'Not connected' check(external_status in ('Not connected','Pending sync','Synced','Failed')),
 external_error text, external_reference text, sync_revision bigint not null,
 primary key(tenant_id,outlet_id,menu_item_id,channel),
 foreign key(tenant_id,outlet_id) references public.outlets(tenant_id,id)
);
create table public.menu_availability_audit (
 tenant_id uuid not null,outlet_id uuid not null,command_id uuid not null,body jsonb not null,
 primary key(tenant_id,outlet_id,command_id),foreign key(tenant_id,outlet_id) references public.outlets(tenant_id,id)
);
create table public.menu_availability_requests (
 id uuid primary key,tenant_id uuid not null,outlet_id uuid not null,actor uuid not null references auth.users(id),
 command jsonb not null,status text not null default 'pending' check(status in ('pending','accepted','failed')),
 error text,created_at timestamptz not null default now(),resolved_at timestamptz,
 foreign key(tenant_id,outlet_id) references public.outlets(tenant_id,id)
);
alter table public.tenant_members add column permissions text[] not null default array['menu-availability'];
alter table public.item_channel_availability enable row level security;
alter table public.menu_availability_audit enable row level security;
alter table public.menu_availability_requests enable row level security;
create policy availability_read on public.item_channel_availability for select to authenticated using(exists(select 1 from public.tenant_members m where m.tenant_id=item_channel_availability.tenant_id and m.user_id=auth.uid()));
create policy availability_audit_read on public.menu_availability_audit for select to authenticated using(exists(select 1 from public.tenant_members m where m.tenant_id=menu_availability_audit.tenant_id and m.user_id=auth.uid()));
create policy availability_requests_read on public.menu_availability_requests for select to authenticated using(exists(select 1 from public.tenant_members m where m.tenant_id=menu_availability_requests.tenant_id and m.user_id=auth.uid()));
grant select on public.item_channel_availability,public.menu_availability_audit,public.menu_availability_requests to authenticated;
grant select on public.tenant_members to service_role;
grant select,insert,update on public.outlet_events to service_role;
grant all on public.item_channel_availability,public.menu_availability_audit,public.menu_availability_requests to service_role;

create function public.queue_menu_availability(tenant uuid,outlet uuid,command jsonb) returns uuid
language plpgsql security definer set search_path=public as $$
declare command_id uuid := (command->>'id')::uuid;
begin
 if not exists(select 1 from tenant_members m where m.tenant_id=tenant and m.user_id=auth.uid() and 'menu-availability'=any(m.permissions)) then raise exception 'Menu-availability permission required'; end if;
 if coalesce(command->>'type','') not in ('availability','availabilityRetry') or command->'payload'->>'tenantId' is distinct from tenant::text or command->'payload'->>'outletId' is distinct from outlet::text then raise exception 'Invalid availability scope or command'; end if;
 insert into menu_availability_requests(id,tenant_id,outlet_id,actor,command) values(command_id,tenant,outlet,auth.uid(),command) on conflict(id) do nothing;
 return command_id;
end $$;
revoke all on function public.queue_menu_availability(uuid,uuid,jsonb) from public;
grant execute on function public.queue_menu_availability(uuid,uuid,jsonb) to authenticated;

-- A batch (including all five channel rows) commits together. Old event retries cannot
-- overwrite newer state; the event envelope revision also orders provider status changes.
create function public.accept_hub_events(batch jsonb) returns void
language plpgsql security definer set search_path=public as $$
declare e jsonb; a jsonb; t uuid; o uuid; r bigint;
begin
 for e in select value from jsonb_array_elements(batch) loop
  t:=(e->>'tenant_id')::uuid;o:=(e->>'outlet_id')::uuid;r:=(e->'payload'->>'revision')::bigint;
  insert into outlet_events(tenant_id,outlet_id,id,payload) values(t,o,(e->>'id')::uuid,e->'payload') on conflict(tenant_id,id) do nothing;
  for a in select value from jsonb_array_elements(coalesce(e->'payload'->'payload'->'availability','[]')) loop
   if a->>'tenant_id' is distinct from t::text or a->>'outlet_id' is distinct from o::text then raise exception 'Availability scope mismatch'; end if;
   insert into item_channel_availability(tenant_id,outlet_id,menu_item_id,channel,is_enabled,revision,updated_at,updated_by,external_status,external_error,external_reference,sync_revision)
   values(t,o,a->>'menu_item_id',a->>'channel',(a->>'is_enabled')::boolean,(a->>'revision')::bigint,(a->>'updated_at')::timestamptz,a->>'updated_by',a->>'external_status',a->>'external_error',a->>'external_reference',r)
   on conflict(tenant_id,outlet_id,menu_item_id,channel) do update set is_enabled=excluded.is_enabled,revision=excluded.revision,updated_at=excluded.updated_at,updated_by=excluded.updated_by,external_status=excluded.external_status,external_error=excluded.external_error,external_reference=excluded.external_reference,sync_revision=excluded.sync_revision
   where item_channel_availability.sync_revision<excluded.sync_revision;
  end loop;
  if e->'payload'->'payload'->'audit' is not null then
   insert into menu_availability_audit values(t,o,(e->>'id')::uuid,e->'payload'->'payload'->'audit') on conflict do nothing;
  end if;
 end loop;
end $$;
revoke all on function public.accept_hub_events(jsonb) from public,authenticated,anon;
grant execute on function public.accept_hub_events(jsonb) to service_role;
