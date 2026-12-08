create function public.company_create_restaurant(restaurant_name text, branch_names text[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  restaurant uuid;
begin
  if not exists (select 1 from public.company_staff where user_id = auth.uid()) then
    raise exception 'Company admin access required' using errcode = '42501';
  end if;
  if coalesce(cardinality(branch_names), 0) not between 1 and 50 then
    raise exception 'Enter between 1 and 50 branch names' using errcode = '22023';
  end if;
  insert into public.restaurants (name) values (btrim(restaurant_name)) returning id into restaurant;
  insert into public.branches (restaurant_id, name)
    select restaurant, btrim(branch_name) from unnest(branch_names) as branch_name;
  insert into public.company_audit (restaurant_id, actor_id, action)
    values (restaurant, auth.uid(), 'restaurant_created');
  return restaurant;
end;
$$;

create function public.company_invite_owner(target_restaurant uuid, owner_email text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  normalized_email text := lower(btrim(owner_email));
  invite_token uuid := gen_random_uuid();
begin
  if not exists (select 1 from public.company_staff where user_id = auth.uid()) then
    raise exception 'Company admin access required' using errcode = '42501';
  end if;
  if normalized_email is null or length(normalized_email) > 254
    or normalized_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;
  perform 1 from public.restaurants where id = target_restaurant for update;
  if not found then
    raise exception 'Restaurant not found' using errcode = '22023';
  end if;
  update public.owner_invitations set revoked_at = now()
    where restaurant_id = target_restaurant and email = normalized_email
    and accepted_at is null and revoked_at is null;
  insert into public.owner_invitations (restaurant_id, email, token_hash)
    values (target_restaurant, normalized_email, sha256(uuid_send(invite_token)));
  insert into public.company_audit (restaurant_id, actor_id, action)
    values (target_restaurant, auth.uid(), 'owner_invited');
  return invite_token;
end;
$$;

create function public.accept_owner_invitation(invite_token uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  invitation public.owner_invitations%rowtype;
  caller uuid := auth.uid();
  verified_email text;
begin
  select lower(email) into verified_email from auth.users
    where id = caller and email_confirmed_at is not null for share;
  select * into invitation from public.owner_invitations i where i.token_hash = sha256(uuid_send(invite_token)) for update;
  if not found or verified_email is distinct from invitation.email or invitation.revoked_at is not null
    or invitation.accepted_at is not null or invitation.expires_at <= now() then
    raise exception 'Invitation is unavailable for this account' using errcode = '42501';
  end if;
  insert into public.restaurant_memberships (restaurant_id, user_id, role)
    values (invitation.restaurant_id, caller, 'owner')
    on conflict (restaurant_id, user_id) do update set role = excluded.role;
  update public.owner_invitations set accepted_at = now() where id = invitation.id;
  insert into public.company_audit (restaurant_id, actor_id, action)
    values (invitation.restaurant_id, caller, 'owner_accepted');
  return invitation.restaurant_id;
end;
$$;

revoke all on function public.company_create_restaurant(text, text[]),
  public.company_invite_owner(uuid, text), public.accept_owner_invitation(uuid)
  from public, anon, authenticated;
grant execute on function public.company_create_restaurant(text, text[]),
  public.company_invite_owner(uuid, text), public.accept_owner_invitation(uuid) to authenticated;
