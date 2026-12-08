alter table public.pos_activation_audit drop constraint pos_activation_audit_action_check;
alter table public.pos_activation_audit add constraint pos_activation_audit_action_check
  check (action in ('issued','revoked','replaced','activated','released'));

create table public.pos_counter_release_receipts (
  device_hash bytea primary key,
  restaurant_id uuid not null,
  branch_id uuid not null
);
alter table public.pos_counter_release_receipts enable row level security;
revoke all on public.pos_counter_release_receipts from public, anon, authenticated;

create function public.pos_release_counter(device_secret text, expected_restaurant uuid, expected_branch uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  digest bytea;
begin
  if device_secret is null or length(device_secret) <> 64 or device_secret !~ '^[0-9a-f]+$'
    or expected_restaurant is null or expected_branch is null then
    return jsonb_build_object('error', 'assignment_mismatch');
  end if;
  digest := sha256(convert_to(device_secret, 'UTF8'));
  -- Serialize with activation and return the same receipt if the client lost the response.
  perform 1 from public.branches where id = expected_branch and restaurant_id = expected_restaurant for update;
  if not found then return jsonb_build_object('error', 'assignment_mismatch'); end if;
  if exists (select 1 from public.pos_counter_release_receipts
    where device_hash = digest and restaurant_id = expected_restaurant and branch_id = expected_branch) then
    if exists (select 1 from public.pos_primary_hubs where device_hash = digest) then
      return jsonb_build_object('error', 'assignment_mismatch');
    end if;
    return jsonb_build_object('released', true);
  end if;
  delete from public.pos_primary_hubs where branch_id = expected_branch and device_hash = digest;
  if not found then return jsonb_build_object('error', 'assignment_mismatch'); end if;
  insert into public.pos_counter_release_receipts values (digest, expected_restaurant, expected_branch);
  insert into public.pos_activation_audit (branch_id, action) values (expected_branch, 'released');
  return jsonb_build_object('released', true);
end $$;

revoke all on function public.pos_release_counter(text,uuid,uuid) from public, anon, authenticated;
grant execute on function public.pos_release_counter(text,uuid,uuid) to anon;
