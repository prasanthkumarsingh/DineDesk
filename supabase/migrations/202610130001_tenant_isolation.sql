-- Shared project: identity comes from auth.uid(), never client-supplied tenant claims.
create table public.tenants (id uuid primary key, name text not null);
create table public.outlets (id uuid primary key, tenant_id uuid not null references public.tenants(id), name text not null, unique(tenant_id,id));
create table public.tenant_members (tenant_id uuid not null references public.tenants(id), user_id uuid not null references auth.users(id), role text not null check(role in ('owner','manager')), primary key(tenant_id,user_id));
create table public.outlet_events (tenant_id uuid not null, outlet_id uuid not null, id uuid not null, payload jsonb not null, received_at timestamptz not null default now(), primary key(tenant_id,id), foreign key(tenant_id,outlet_id) references public.outlets(tenant_id,id));
create table public.sync_cursors (tenant_id uuid not null, outlet_id uuid not null, device_id uuid not null, cursor text not null, primary key(tenant_id,outlet_id,device_id), foreign key(tenant_id,outlet_id) references public.outlets(tenant_id,id));
alter table public.tenants enable row level security;
alter table public.outlets enable row level security;
alter table public.tenant_members enable row level security;
alter table public.outlet_events enable row level security;
alter table public.sync_cursors enable row level security;
create policy member_self on public.tenant_members for select to authenticated using(user_id=auth.uid());
create policy tenant_read on public.tenants for select to authenticated using(exists(select 1 from public.tenant_members m where m.tenant_id=tenants.id and m.user_id=auth.uid()));
create policy outlet_read on public.outlets for select to authenticated using(exists(select 1 from public.tenant_members m where m.tenant_id=outlets.tenant_id and m.user_id=auth.uid()));
create policy events_member on public.outlet_events for all to authenticated using(exists(select 1 from public.tenant_members m where m.tenant_id=outlet_events.tenant_id and m.user_id=auth.uid())) with check(exists(select 1 from public.tenant_members m where m.tenant_id=outlet_events.tenant_id and m.user_id=auth.uid()));
create policy cursors_member on public.sync_cursors for all to authenticated using(exists(select 1 from public.tenant_members m where m.tenant_id=sync_cursors.tenant_id and m.user_id=auth.uid())) with check(exists(select 1 from public.tenant_members m where m.tenant_id=sync_cursors.tenant_id and m.user_id=auth.uid()));
grant select on public.tenants,public.outlets,public.tenant_members to authenticated;
grant select,insert,update,delete on public.outlet_events,public.sync_cursors to authenticated;
-- Owners are provisioned with server-side admin tooling, never from a local staff login.
insert into storage.buckets(id,name,public) values('outlet-files','outlet-files',false) on conflict do nothing;
create policy tenant_files_read on storage.objects for select to authenticated using(bucket_id='outlet-files' and exists(select 1 from public.tenant_members m where m.tenant_id::text=(storage.foldername(name))[1] and m.user_id=auth.uid()));
create policy tenant_files_insert on storage.objects for insert to authenticated with check(bucket_id='outlet-files' and exists(select 1 from public.tenant_members m where m.tenant_id::text=(storage.foldername(name))[1] and m.user_id=auth.uid()));
