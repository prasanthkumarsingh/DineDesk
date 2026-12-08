create table public.pos_setup_codes (
  code_hash bytea primary key,
  branch_id uuid not null references public.branches,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  consumed_at timestamptz
);
create unique index pos_setup_one_open_code on public.pos_setup_codes(branch_id)
  where revoked_at is null and consumed_at is null;

create table public.pos_primary_hubs (
  branch_id uuid primary key references public.branches,
  device_hash bytea unique not null,
  code_hash bytea unique not null references public.pos_setup_codes,
  activated_at timestamptz not null default now()
);

create table public.pos_activation_audit (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches,
  actor_id uuid,
  action text not null check (action in ('issued','revoked','replaced','activated')),
  occurred_at timestamptz not null default now()
);

create table public.pos_activation_limits (
  operation text primary key,
  window_start timestamptz not null,
  attempts integer not null
);

alter table public.pos_setup_codes enable row level security;
alter table public.pos_primary_hubs enable row level security;
alter table public.pos_activation_audit enable row level security;
alter table public.pos_activation_limits enable row level security;
revoke all on public.pos_setup_codes, public.pos_primary_hubs, public.pos_activation_audit,
  public.pos_activation_limits from public, anon, authenticated;

create function public.pos_require_company_admin()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.company_staff where user_id = auth.uid() and role = 'admin') then
    raise exception 'Company admin access required' using errcode = '42501';
  end if;
end $$;

create function public.company_add_branch(target_restaurant uuid, branch_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare added uuid;
begin
  perform public.pos_require_company_admin();
  perform 1 from public.restaurants where id = target_restaurant for update;
  if not found then raise exception 'Restaurant not found'; end if;
  if (select count(*) from public.branches where restaurant_id = target_restaurant) >= 50 then
    raise exception 'A restaurant can have up to 50 branches';
  end if;
  insert into public.branches (restaurant_id, name)
    values (target_restaurant, btrim(branch_name)) returning id into added;
  insert into public.company_audit (restaurant_id, actor_id, action)
    values (target_restaurant, auth.uid(), 'branch_added');
  return added;
end $$;

create function public.company_owner_access()
returns table (restaurant_id uuid, owner_active boolean, email text, expires_at timestamptz, invite_status text)
language plpgsql security definer set search_path = '' as $$
begin
  perform public.pos_require_company_admin();
  return query
    select r.id, exists (select 1 from public.restaurant_memberships m where m.restaurant_id = r.id and m.role = 'owner'),
      i.email, i.expires_at,
      case when i.id is null then null when i.accepted_at is not null then 'Accepted'
        when i.revoked_at is not null then 'Revoked' when i.expires_at <= now() then 'Expired' else 'Pending' end
    from public.restaurants r
    left join lateral (
      select x.* from public.owner_invitations x where x.restaurant_id = r.id
      order by (x.revoked_at is null and x.accepted_at is null and x.expires_at > now()) desc, x.expires_at desc, x.id
      limit 1
    ) i on true;
end $$;

create function public.company_pos_status(target_restaurant uuid)
returns table (branch_id uuid, status text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  perform public.pos_require_company_admin();
  return query
    select b.id, case when h.branch_id is not null then 'Activated'
      when c.code_hash is not null then 'Code issued' else 'Not activated' end, c.expires_at
    from public.branches b
    left join public.pos_primary_hubs h on h.branch_id = b.id
    left join public.pos_setup_codes c on c.branch_id = b.id and c.expires_at > now()
      and c.consumed_at is null and c.revoked_at is null
    where b.restaurant_id = target_restaurant;
end $$;

create function public.company_pos_code(target_restaurant uuid, target_branch uuid, operation text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  setup_code text;
  expiry timestamptz;
  changed boolean;
begin
  perform public.pos_require_company_admin();
  if operation is null or operation not in ('issue','revoke') then raise exception 'Invalid action'; end if;

  -- This branch lock serializes issuance, revocation and redemption.
  perform 1 from public.branches where restaurant_id = target_restaurant and id = target_branch for update;
  if not found then raise exception 'Branch not found'; end if;
  if exists (select 1 from public.pos_primary_hubs where branch_id = target_branch) then
    raise exception 'This branch already has a primary POS. Contact DineDesk for assisted replacement.';
  end if;

  changed := exists (select 1 from public.pos_setup_codes
    where branch_id = target_branch and revoked_at is null and consumed_at is null and expires_at > clock_timestamp());
  update public.pos_setup_codes set revoked_at = clock_timestamp()
    where branch_id = target_branch and revoked_at is null and consumed_at is null;
  if operation = 'revoke' then
    if changed then
      insert into public.pos_activation_audit (branch_id, actor_id, action)
        values (target_branch, auth.uid(), 'revoked');
    end if;
    return '{}'::jsonb;
  end if;

  setup_code := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  expiry := clock_timestamp() + interval '15 minutes';
  insert into public.pos_setup_codes (code_hash, branch_id, expires_at)
    values (sha256(convert_to(setup_code, 'UTF8')), target_branch, expiry);
  insert into public.pos_activation_audit (branch_id, actor_id, action)
    values (target_branch, auth.uid(), case when changed then 'replaced' else 'issued' end);
  return jsonb_build_object('code', setup_code, 'expiresAt', expiry);
end $$;

create function public.pos_setup_exchange(
  setup_code text, device_secret text default null, expected_restaurant uuid default null, expected_branch uuid default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  code_digest bytea;
  device_digest bytea;
  code_row public.pos_setup_codes%rowtype;
  hub public.pos_primary_hubs%rowtype;
  branch public.branches%rowtype;
  attempt_count integer;
  bucket timestamptz := date_trunc('minute', clock_timestamp());
  action text := case when device_secret is null then 'preview' else 'confirm' end;
  binding jsonb;
begin
  -- Fixed-size global buckets bound anonymous work without trusting client-supplied IP headers.
  -- Return errors as values so failed attempts count toward the limit.
  insert into public.pos_activation_limits as l values (action, bucket, 1)
    on conflict (operation) do update set
      window_start = greatest(l.window_start, excluded.window_start),
      attempts = case when l.window_start < excluded.window_start then 1 else least(l.attempts + 1, 601) end
    returning attempts into attempt_count;
  if attempt_count > 600 then return jsonb_build_object('error', 'rate_limit'); end if;

  if setup_code is null or length(setup_code) <> 64 or setup_code !~ '^[0-9a-f]+$'
    or (device_secret is not null and (length(device_secret) <> 64 or device_secret !~ '^[0-9a-f]+$')) then
    return jsonb_build_object('error', 'invalid_code');
  end if;

  code_digest := sha256(convert_to(setup_code, 'UTF8'));
  select * into code_row from public.pos_setup_codes where code_hash = code_digest;
  if not found then return jsonb_build_object('error', 'invalid_code'); end if;
  if device_secret is not null then
    perform 1 from public.branches where id = code_row.branch_id for update;
    select * into code_row from public.pos_setup_codes where code_hash = code_digest;
    device_digest := sha256(convert_to(device_secret, 'UTF8'));
  end if;
  select * into branch from public.branches where id = code_row.branch_id;
  binding := jsonb_build_object('restaurantId', branch.restaurant_id, 'branchId', branch.id,
    'restaurantName', (select name from public.restaurants where id = branch.restaurant_id),
    'branchName', branch.name);

  if device_secret is not null and
    (expected_restaurant is distinct from branch.restaurant_id or expected_branch is distinct from branch.id) then
    return jsonb_build_object('error', 'branch_mismatch');
  end if;
  select * into hub from public.pos_primary_hubs where branch_id = branch.id;
  if found then
    if hub.device_hash = device_digest and hub.code_hash = code_digest then
      return binding;
    end if;
    return jsonb_build_object('error', 'branch_active');
  end if;
  if code_row.revoked_at is not null or code_row.consumed_at is not null or code_row.expires_at <= clock_timestamp() then
    return jsonb_build_object('error', 'invalid_code');
  end if;
  if device_secret is null then return binding || jsonb_build_object('expiresAt', code_row.expires_at); end if;

  insert into public.pos_primary_hubs (branch_id, device_hash, code_hash)
    values (branch.id, device_digest, code_digest) on conflict do nothing;
  if not found then return jsonb_build_object('error', 'device_active'); end if;
  update public.pos_setup_codes set consumed_at = clock_timestamp() where code_hash = code_digest;
  insert into public.pos_activation_audit (branch_id, action) values (branch.id, 'activated');
  return binding;
end $$;

revoke all on function public.pos_require_company_admin(), public.company_add_branch(uuid,text),
  public.company_owner_access(), public.company_pos_status(uuid), public.company_pos_code(uuid,uuid,text),
  public.pos_setup_exchange(text,text,uuid,uuid) from public, anon, authenticated;
grant execute on function public.company_add_branch(uuid,text), public.company_owner_access(),
  public.company_pos_status(uuid), public.company_pos_code(uuid,uuid,text) to authenticated;
grant execute on function public.pos_setup_exchange(text,text,uuid,uuid) to anon;
