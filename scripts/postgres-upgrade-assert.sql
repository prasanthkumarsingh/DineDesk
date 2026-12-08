do $$declare p public.owner_branch_policy%rowtype; person jsonb;begin
 select * into strict p from public.owner_branch_policy where branch_id='d0030000-0000-4000-8000-000000000001';person:=p.policy->'staff'->0;
 if p.version<>8 or p.applied_version<>7 then raise exception 'Upgrade manufactured or lost acknowledgement';end if;
 if person->>'id'<>'existing-person' or person->>'name'<>'Existing Mira' then raise exception 'Upgrade changed employee identity';end if;
 if person->'permissions'->'discount'<>'{"mode":"allowed","bps":500,"paise":10000}'::jsonb or person->'permissions'->'reprint'->>'mode'<>'blocked' then raise exception 'Upgrade reset owner choices';end if;
 if person->'permissions'->'kot-send'->>'mode'<>'allowed' or person->'permissions'->'hardware'->>'mode'<>'allowed' then raise exception 'Upgrade locked out normal operations';end if;
 if p.policy->>'branchId'<>'d0030000-0000-4000-8000-000000000001' then raise exception 'Upgrade omitted scope';end if;
end$$;
-- Remove only this disposable fixture so older whole-table count tests remain isolated.
delete from public.owner_policy_history where branch_id='d0030000-0000-4000-8000-000000000001';
delete from public.owner_branch_policy where branch_id='d0030000-0000-4000-8000-000000000001';
delete from public.branches where id='d0030000-0000-4000-8000-000000000001';
delete from public.restaurant_memberships where restaurant_id='d0020000-0000-4000-8000-000000000001';
delete from public.restaurants where id='d0020000-0000-4000-8000-000000000001';
delete from auth.users where id='d0010000-0000-4000-8000-000000000001';
