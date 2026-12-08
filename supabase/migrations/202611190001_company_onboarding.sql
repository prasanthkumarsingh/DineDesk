-- Customer onboarding. The operational tenant/outlet sync schema is independent.
create table public.restaurants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120)
);
create table public.branches (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  unique (restaurant_id, id),
  unique (restaurant_id, name)
);
create table public.company_staff (
  user_id uuid primary key references auth.users on delete cascade,
  role text not null check (role = 'admin')
);
create table public.restaurant_memberships (
  restaurant_id uuid references public.restaurants,
  user_id uuid references auth.users on delete cascade,
  role text not null check (role in ('owner', 'staff')),
  primary key (restaurant_id, user_id)
);
create table public.branch_permissions (
  restaurant_id uuid,
  branch_id uuid,
  user_id uuid,
  primary key (restaurant_id, user_id, branch_id),
  foreign key (restaurant_id, branch_id) references public.branches (restaurant_id, id),
  foreign key (restaurant_id, user_id) references public.restaurant_memberships on delete cascade
);
create table public.owner_invitations (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants,
  email text not null,
  token_hash bytea not null unique,
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  revoked_at timestamptz,
  check (accepted_at is null or revoked_at is null)
);
create unique index owner_invitation_pending on public.owner_invitations (restaurant_id, email)
  where accepted_at is null and revoked_at is null;
create table public.company_audit (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants,
  actor_id uuid not null,
  action text not null,
  created_at timestamptz not null default now()
);

alter table public.restaurants enable row level security;
alter table public.branches enable row level security;
alter table public.company_staff enable row level security;
alter table public.restaurant_memberships enable row level security;
alter table public.branch_permissions enable row level security;
alter table public.owner_invitations enable row level security;
alter table public.company_audit enable row level security;

revoke all on public.restaurants, public.branches, public.company_staff,
  public.restaurant_memberships, public.branch_permissions, public.owner_invitations,
  public.company_audit from public, anon, authenticated;
grant select on public.restaurants, public.branches, public.company_staff,
  public.restaurant_memberships, public.branch_permissions, public.company_audit to authenticated;
grant select (id, restaurant_id, email, expires_at, accepted_at, revoked_at)
  on public.owner_invitations to authenticated;

create policy own_company_staff on public.company_staff for select to authenticated
  using (user_id = (select auth.uid()));
create policy own_membership on public.restaurant_memberships for select to authenticated
  using (user_id = (select auth.uid()));
create policy own_branch_permissions on public.branch_permissions for select to authenticated
  using (user_id = (select auth.uid()));
create policy restaurant_visibility on public.restaurants for select to authenticated using (
  exists (select 1 from public.company_staff)
  or exists (select 1 from public.restaurant_memberships m where m.restaurant_id = restaurants.id)
);
create policy branch_visibility on public.branches for select to authenticated using (
  exists (select 1 from public.company_staff)
  or exists (select 1 from public.restaurant_memberships m
    where m.restaurant_id = branches.restaurant_id and m.role = 'owner')
  or exists (select 1 from public.branch_permissions p where p.branch_id = branches.id)
);
create policy company_invitations on public.owner_invitations for select to authenticated
  using (exists (select 1 from public.company_staff));
create policy company_audit_read on public.company_audit for select to authenticated
  using (exists (select 1 from public.company_staff));
