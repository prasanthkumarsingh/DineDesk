create function public.owner_invitation_status(invite_token uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when lower(u.email) is distinct from i.email then 'different_email'
      when u.email_confirmed_at is not null then 'ready'
      else 'unavailable'
    end
    from public.owner_invitations i
    join auth.users u on u.id = auth.uid()
    where i.token_hash = sha256(uuid_send(invite_token))
      and i.revoked_at is null and i.accepted_at is null and i.expires_at > now()
  ), 'unavailable');
$$;

revoke all on function public.owner_invitation_status(uuid) from public, anon, authenticated;
grant execute on function public.owner_invitation_status(uuid) to authenticated;
