-- Return schedules are accepted and executed only by the outlet hub.
alter table public.item_channel_availability add column available_at timestamptz, add column resume_command_id uuid;
create or replace function public.accept_hub_events(batch jsonb) returns void
language plpgsql security definer set search_path=public as $$
declare e jsonb; a jsonb; t uuid; o uuid; r bigint;
begin
 for e in select value from jsonb_array_elements(batch) loop
  t:=(e->>'tenant_id')::uuid;o:=(e->>'outlet_id')::uuid;r:=(e->'payload'->>'revision')::bigint;
  insert into outlet_events(tenant_id,outlet_id,id,payload) values(t,o,(e->>'id')::uuid,e->'payload') on conflict(tenant_id,id) do nothing;
  for a in select value from jsonb_array_elements(coalesce(e->'payload'->'payload'->'availability','[]')) loop
   if a->>'tenant_id' is distinct from t::text or a->>'outlet_id' is distinct from o::text then raise exception 'Availability scope mismatch'; end if;
   insert into item_channel_availability(tenant_id,outlet_id,menu_item_id,channel,is_enabled,revision,updated_at,updated_by,external_status,external_error,external_reference,sync_revision,available_at,resume_command_id)
   values(t,o,a->>'menu_item_id',a->>'channel',(a->>'is_enabled')::boolean,(a->>'revision')::bigint,(a->>'updated_at')::timestamptz,a->>'updated_by',a->>'external_status',a->>'external_error',a->>'external_reference',r,(a->>'available_at')::timestamptz,(a->>'resume_command_id')::uuid)
   on conflict(tenant_id,outlet_id,menu_item_id,channel) do update set is_enabled=excluded.is_enabled,revision=excluded.revision,updated_at=excluded.updated_at,updated_by=excluded.updated_by,external_status=excluded.external_status,external_error=excluded.external_error,external_reference=excluded.external_reference,sync_revision=excluded.sync_revision,available_at=excluded.available_at,resume_command_id=excluded.resume_command_id
   where item_channel_availability.sync_revision<excluded.sync_revision;
  end loop;
  if e->'payload'->'payload'->'audit' is not null then
   insert into menu_availability_audit values(t,o,(e->>'id')::uuid,e->'payload'->'payload'->'audit') on conflict do nothing;
  end if;
 end loop;
end $$;
revoke all on function public.accept_hub_events(jsonb) from public,authenticated,anon;
grant execute on function public.accept_hub_events(jsonb) to service_role;
