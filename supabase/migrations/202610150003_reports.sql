-- Latest committed outlet snapshot: replacement by revision makes replay idempotent.
create table public.report_outlet_access (
 tenant_id uuid not null, outlet_id uuid not null, user_id uuid not null references auth.users(id),
 primary key(tenant_id,outlet_id,user_id),foreign key(tenant_id,outlet_id) references public.outlets(tenant_id,id));
alter table public.report_outlet_access enable row level security;
create policy report_access_self on public.report_outlet_access for select to authenticated using(user_id=auth.uid());
grant select on public.report_outlet_access to authenticated;
create table public.report_snapshots (
 tenant_id uuid not null,outlet_id uuid not null,revision bigint not null,body jsonb not null,last_sync timestamptz not null default now(),pending integer not null default 0,
 primary key(tenant_id,outlet_id),foreign key(tenant_id,outlet_id) references public.outlets(tenant_id,id));
create index report_snapshot_sync on public.report_snapshots(tenant_id,last_sync);
alter table public.report_snapshots enable row level security;
revoke all on public.report_snapshots from public,anon,authenticated;
grant all on public.report_snapshots to service_role;
revoke insert,update,delete on public.report_outlet_access from anon,authenticated;
-- Only RPC exposes snapshots, including a separate export authorization check.
create function public.read_report_snapshots(exporting boolean default false) returns table(tenant_id uuid,outlet_id uuid,revision bigint,body jsonb,last_sync timestamptz,pending integer,outlet_name text)
language sql stable security definer set search_path=public as $$
 select r.*,o.name from report_snapshots r join outlets o on o.tenant_id=r.tenant_id and o.id=r.outlet_id join tenant_members m on m.tenant_id=r.tenant_id and m.user_id=auth.uid()
 where 'reports-view'=any(m.permissions) and (not exporting or 'reports-export'=any(m.permissions))
 and (m.role='owner' or exists(select 1 from report_outlet_access a where a.tenant_id=r.tenant_id and a.outlet_id=r.outlet_id and a.user_id=auth.uid())) order by r.tenant_id,r.outlet_id;
$$;
revoke all on function public.read_report_snapshots(boolean) from public;
grant execute on function public.read_report_snapshots(boolean) to authenticated;
create function public.accept_report_snapshot(snapshot jsonb,pending_count integer) returns void
language plpgsql security definer set search_path=public as $$
begin
 insert into report_snapshots(tenant_id,outlet_id,revision,body,pending)
 values((snapshot->>'tenantId')::uuid,(snapshot->>'outletId')::uuid,(snapshot->>'revision')::bigint,snapshot,greatest(0,pending_count))
 on conflict(tenant_id,outlet_id) do update set revision=excluded.revision,body=excluded.body,last_sync=now(),pending=excluded.pending
 where report_snapshots.revision<excluded.revision;
end $$;
revoke all on function public.accept_report_snapshot(jsonb,integer) from public,anon,authenticated;
grant execute on function public.accept_report_snapshot(jsonb,integer) to service_role;
-- Provision reports-view/reports-export explicitly in tenant_members.permissions.
-- Provision report_outlet_access for non-owner members using trusted admin tooling.
