-- Branch-scoped setup permission. Historical access remains independently granted.
create table public.branch_workbook_setup_grants (
 user_id uuid not null references auth.users on delete cascade,
 branch_id uuid not null references public.branches on delete cascade,
 primary key (user_id,branch_id)
);
alter table public.branch_workbook_setup_grants enable row level security;
revoke all on public.branch_workbook_setup_grants from public, anon, authenticated;

create table public.branch_workbook_receipts (
 branch_id uuid not null references public.branches on delete cascade,
 fingerprint text not null,
 policy_version bigint,
 floor_version bigint,
 policy_applied boolean not null default false,
 floor_applied boolean not null default false,
 primary key (branch_id,fingerprint)
);
alter table public.branch_workbook_receipts enable row level security;
revoke all on public.branch_workbook_receipts from public, anon, authenticated;

create function public.ack_branch_workbook() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.applied_version is distinct from old.applied_version then
  if tg_table_name='owner_branch_policy' then
   update public.branch_workbook_receipts set policy_applied=true
    where branch_id=new.branch_id and policy_version=new.applied_version;
  else
   update public.branch_workbook_receipts set floor_applied=true
    where branch_id=new.branch_id and floor_version=new.applied_version;
  end if;
 end if;
 return new;
end $$;
create trigger branch_workbook_policy_ack after update of applied_version on public.owner_branch_policy
 for each row execute function public.ack_branch_workbook();
create trigger branch_workbook_floor_ack after update of applied_version on public.branch_floor
 for each row execute function public.ack_branch_workbook();

create function public.can_import_branch_setup(restaurant uuid, branch uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
  select 1 from public.branch_workbook_setup_grants g
  join public.branches b on b.id=g.branch_id
  join public.company_staff s on s.user_id=g.user_id and s.role='admin'
  join auth.users u on u.id=g.user_id and u.email_confirmed_at is not null
  where g.user_id=auth.uid() and b.id=branch and b.restaurant_id=restaurant
 )
$$;

create function public.branch_workbook_targets() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('restaurantId',r.id,'restaurant',r.name,
  'branchId',b.id,'branch',b.name,'historyAllowed',public.can_import_historical_sales(r.id,b.id))
  order by r.name,b.name,b.id),'[]')
 from public.branches b join public.restaurants r on r.id=b.restaurant_id
 where public.can_import_branch_setup(r.id,b.id)
$$;

-- Share the existing policy versioning, validation and audit path with the importer.
create function public.write_branch_policy(target_branch uuid,expected_version bigint,new_policy jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare next_version bigint; old_policy jsonb; r uuid;
begin
 perform public.validate_owner_branch_configuration(new_policy);
 select restaurant_id into r from public.branches where id=target_branch for update;
 select version,policy into next_version,old_policy from public.owner_branch_policy where branch_id=target_branch;
 if coalesce(next_version,0)<>expected_version then raise exception 'Policy changed; refresh'; end if;
 next_version:=coalesce(next_version,0)+1;
 insert into public.owner_branch_policy(branch_id,version,policy,updated_by)
 values(target_branch,next_version,jsonb_build_object('version',next_version,'restaurantId',r,'branchId',target_branch,'staff',new_policy->'staff') || case when new_policy ? 'business' then jsonb_build_object('business',new_policy->'business') else '{}' end,auth.uid())
 on conflict(branch_id) do update set version=excluded.version,policy=excluded.policy,updated_by=excluded.updated_by,updated_at=now(),last_error=null,error_version=null;
 insert into public.owner_policy_history(branch_id,actor_id,version,changes) values(target_branch,auth.uid(),next_version,jsonb_build_object('before',(select coalesce(jsonb_agg(s-'credential'),'[]') from jsonb_array_elements(coalesce(old_policy->'staff','[]')) s),'after',(select jsonb_agg(s-'credential') from jsonb_array_elements(new_policy->'staff') s),'before_business',old_policy->'business','business',new_policy->'business'));
 return next_version;
end $$;

create or replace function public.owner_save_branch_policy(target_branch uuid,expected_version bigint,new_policy jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
begin
 if not public.is_branch_owner(target_branch) then raise exception 'Verified restaurant owner required' using errcode='42501'; end if;
 return public.write_branch_policy(target_branch,expected_version,new_policy);
end $$;

create function public.branch_workbook_status(target_restaurant uuid,target_branch uuid,fingerprint text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p public.owner_branch_policy; f public.branch_floor; receipt public.branch_workbook_receipts;
begin
 if not public.can_import_branch_setup(target_restaurant,target_branch) then
  raise exception 'Branch setup import permission required' using errcode='42501';
 end if;
 select * into p from public.owner_branch_policy where branch_id=target_branch;
 select * into f from public.branch_floor where branch_id=target_branch;
 select * into receipt from public.branch_workbook_receipts w where w.branch_id=target_branch
  and w.fingerprint=branch_workbook_status.fingerprint;
 if not found then raise exception 'Import receipt not found'; end if;
 return jsonb_build_object(
  'applied',(receipt.policy_version is null or receipt.policy_applied)
     and (receipt.floor_version is null or receipt.floor_applied),
  'error',concat_ws(' ',
   case when p.error_version=receipt.policy_version then p.last_error end,
   case when f.version=receipt.floor_version and not receipt.floor_applied then f.last_error end));
end $$;

create function public.import_branch_workbook(target_restaurant uuid,target_branch uuid,tables jsonb,confirmation text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 spec constant jsonb := '{"Branch":["display_name"],"Categories":["category"],"Menu Setup":["item_code","item_name","category","price_inr","available"],"Sections":["section"],"Tables":["table_code","table_name","section","seats"]}';
 p public.owner_branch_policy;
 f public.branch_floor;
 snapshot jsonb;
 business jsonb;
 menu jsonb;
 floor_tables jsonb;
 sections text[];
 categories text[];
 old_categories text[];
 issues jsonb := '[]';
 changes jsonb := '[]';
 history_tables jsonb;
 history jsonb;
 history_counts jsonb;
 s text;
 key_column text;
 col text;
 r jsonb;
 fields jsonb;
 seen text[];
 code text;
 label text;
 old jsonb;
 next jsonb;
 action text;
 problem text;
 next_display_name text;
 menu_changed boolean := false;
 floor_changed boolean := false;
 token text;
 receipt text;
 saved_receipt public.branch_workbook_receipts;
 last_policy bigint;
 last_floor bigint;
begin
 if not public.can_import_branch_setup(target_restaurant,target_branch) then
  raise exception 'Branch setup import permission required' using errcode='42501';
 end if;
 if jsonb_typeof(tables) is distinct from 'object' or octet_length(tables::text)>12000000 then
  raise exception 'Provide labeled tables within the 12 MB data limit';
 end if;
 select coalesce(jsonb_object_agg(k,v),'{}') into history_tables
  from jsonb_each(tables) e(k,v) where k in ('Menu','Orders','Lines','Bills','Payments','Daily');
 if exists(select 1 from jsonb_each(history_tables) e(k,v) where v<>'[]'::jsonb) then
  if public.can_import_historical_sales(target_restaurant,target_branch) then
   history:=public.historical_sales_import(target_restaurant,target_branch,history_tables);
  else
   history:=jsonb_build_object('errors',jsonb_build_array(jsonb_build_object(
    'section','Orders','row',1,'field','Access','message','Historical sales import permission required for this branch')));
  end if;
  if history ? 'errors' then
   issues:=history->'errors';
   history:=null;
  end if;
  if history is not null then
   select jsonb_object_agg(k,jsonb_build_object('added',total-unchanged,'unchanged',unchanged))
   into history_counts
   from (
    select k, count(*) total, count(*) filter (where history ? 'alreadyImported' or
      (k='Menu' and exists(select 1 from public.historical_sales_rows h where h.branch_id=target_branch
        and h.section='Menu' and h.source_id=item->'fields'->>'item_id'))) unchanged
    from jsonb_each(history_tables) e(k,v) cross join lateral jsonb_array_elements(v) item
    where k<>'Daily' group by k
   ) counts;
  end if;
 end if;
 if confirmation is not null then
  perform 1 from public.branches where id=target_branch for update;
 end if;
 receipt:=encode(sha256(convert_to(tables::text,'UTF8')),'hex');
 select * into saved_receipt from public.branch_workbook_receipts where branch_id=target_branch and fingerprint=receipt;
 if found and issues='[]' then
  select jsonb_agg(jsonb_build_object('section',k,'row',item->'row','code',item->'fields'->>(spec->k->>0),
   'label',coalesce(item->'fields'->>'item_name',item->'fields'->>'table_name',item->'fields'->>(spec->k->>0)),
   'action','unchanged')) into changes
  from jsonb_each(tables) e(k,v) cross join lateral jsonb_array_elements(v) item where spec ? k;
  return jsonb_build_object('changes',coalesce(changes,'[]'),'errors',issues,'history',history-'confirmation',
   'historyCounts',history_counts,'saved',true,'fingerprint',receipt,'policyVersion',saved_receipt.policy_version,
   'floorVersion',saved_receipt.floor_version);
 end if;
 if confirmation is not null then
  select * into p from public.owner_branch_policy where branch_id=target_branch for update;
  select * into f from public.branch_floor where branch_id=target_branch for update;
 else
  select * into p from public.owner_branch_policy where branch_id=target_branch;
  select * into f from public.branch_floor where branch_id=target_branch;
 end if;
 select body into snapshot from public.branch_business_records
  where branch_id=target_branch and kind='configuration' and entity_id='current';
 business:=coalesce(p.policy->'business','{}');
 -- A pending policy is the desired state. Otherwise compare against the counter's current state.
 menu:=case when p.version is distinct from p.applied_version then business->'menu' end;
 menu:=coalesce(menu,p.applied_configuration->'menu',snapshot->'menu',business->'menu','[]');
 floor_tables:=coalesce(f.tables,'[]');
 sections:=coalesce(f.sections,array[]::text[]);
 old_categories:=array(select distinct m->>'category' from jsonb_array_elements(menu) m);
 categories:=old_categories;
 foreach s in array array['Branch','Categories','Menu Setup','Sections','Tables'] loop
  if jsonb_typeof(tables->s) is distinct from 'array' or jsonb_array_length(tables->s)>2000
   or (s='Branch' and jsonb_array_length(tables->s)<>1) then
   issues:=issues||jsonb_build_array(jsonb_build_object('section',s,'row',1,'field','Sheet',
    'message',case when s='Branch' then 'Provide one branch details row' else 'Provide the sheet with at most 2,000 rows' end));
   continue;
  end if;
  seen:=array[]::text[];
  key_column:=spec->s->>0;
  for r in select value from jsonb_array_elements(tables->s) loop
   exit when jsonb_array_length(issues)>=100;
   fields:=r->'fields';
   code:=fields->>key_column;
   label:=code;
   problem:=null;
   action:='unchanged';
   for col in select jsonb_array_elements_text(spec->s) loop
    if jsonb_typeof(fields->col) is distinct from 'string' or coalesce(length(btrim(fields->>col)),0) not between 1 and 120 then
     problem:='Enter a value of 1 to 120 characters';
     exit;
    end if;
   end loop;
   if problem is null then
    col:=key_column;
    if code=any(seen) then
     problem:='Duplicate code or name';
    elsif s='Branch' then
     old:=case when p.version is distinct from p.applied_version then business->'settings'->'restaurant' end;
     old:=coalesce(old,p.applied_configuration->'settings'->'restaurant',snapshot->'settings'->'restaurant',business->'settings'->'restaurant');
     next:=to_jsonb(code);
     if old is distinct from next then
      action:=case when old is null then 'added' else 'updated' end;
      next_display_name:=code;
      menu_changed:=true;
     end if;
    elsif s='Categories' then
     if not code=any(categories) then
      if exists(select 1 from jsonb_array_elements(
       case when jsonb_typeof(tables->'Menu Setup')='array' then tables->'Menu Setup' else '[]'::jsonb end
      ) m where m->'fields'->>'category'=code) then
       categories:=array_append(categories,code);
       action:='added';
      else
       problem:='Assign at least one menu item to this new category';
      end if;
     end if;
    elsif s='Sections' then
     if not code=any(sections) then sections:=array_append(sections,code); action:='added'; floor_changed:=true; end if;
    elsif s='Menu Setup' then
     label:=fields->>'item_name';
     select m into old from jsonb_array_elements(menu) m where m->>'id'=code;
     if old->>'archived'='true' then problem:='This item code is archived';
     elsif not (fields->>'category'=any(categories)) then col:='category'; problem:='Use a listed menu category';
     elsif fields->>'price_inr' !~ '^[0-9]{1,8}(\.[0-9]{1,2})?$' then col:='price_inr'; problem:='Enter a rupee price with up to two decimals';
     elsif lower(fields->>'available') not in ('yes','no') then col:='available'; problem:='Enter Yes or No';
     else
      next:=coalesce(old,'{"veg":false,"eligible":true,"station":"Kitchen","icon":"","variants":[{"name":"Regular","extra":0}],"modifiers":[]}')
       ||jsonb_build_object('id',code,'name',label,'category',fields->>'category',
       'price',((fields->>'price_inr')::numeric*100)::bigint,'active',lower(fields->>'available')='yes');
      if old is distinct from next then
       action:=case when old is null then 'added' else 'updated' end;
       menu:=(select coalesce(jsonb_agg(m),'[]') from jsonb_array_elements(menu) m where m->>'id'<>code)||jsonb_build_array(next);
       menu_changed:=true;
      end if;
     end if;
    else
     label:=fields->>'table_name';
     select t into old from jsonb_array_elements(floor_tables) t where t->>'id'=code;
     if old->>'archived'='true' then problem:='This table code is archived';
     elsif not (fields->>'section'=any(sections)) then col:='section'; problem:='Use a listed floor section';
     elsif fields->>'seats' !~ '^[1-9][0-9]{0,2}$' then col:='seats'; problem:='Enter a seat count from 1 to 999';
     elsif exists(select 1 from jsonb_array_elements(floor_tables) t
        where t->>'id'<>code and t->>'archived' is distinct from 'true'
         and lower(btrim(coalesce(t->>'name',t->>'id')))=lower(btrim(label))) then
      col:='table_name'; problem:='Table names must be unique';
     else
      next:=coalesce(old,'{}')||jsonb_build_object('id',code,'name',label,'section',fields->>'section','seats',(fields->>'seats')::int);
      if old is distinct from next then
       action:=case when old is null then 'added' else 'updated' end;
       floor_tables:=(select coalesce(jsonb_agg(t),'[]') from jsonb_array_elements(floor_tables) t where t->>'id'<>code)||jsonb_build_array(next);
       floor_changed:=true;
      end if;
     end if;
    end if;
   end if;
   if problem is not null then
    action:='rejected';
    issues:=issues||jsonb_build_array(jsonb_build_object('section',s,'row',r->'row','field',col,'message',problem));
   end if;
   seen:=array_append(seen,code);
   changes:=changes||jsonb_build_array(jsonb_build_object('section',s,'row',r->'row','code',code,'label',label,'action',action));
  end loop;
 end loop;
 if menu_changed and (not coalesce(p.active,false) or
   (snapshot->'menu' is null and p.applied_configuration->'menu' is null)) then
  issues:=issues||jsonb_build_array(jsonb_build_object('section','Branch','row',1,'field','Counter',
   'message','Have the restaurant owner adopt the branch policy and let the counter send its current menu before importing setup.'));
 elsif menu_changed and p.version is distinct from p.applied_version then
  issues:=issues||jsonb_build_array(jsonb_build_object('section','Menu Setup','row',1,'field','Counter',
   'message','Wait for the counter to acknowledge the previous policy change.'));
 end if;
 if floor_changed and (f.branch_id is null or (f.version<>f.applied_version and f.last_error is null)) then
  issues:=issues||jsonb_build_array(jsonb_build_object('section','Tables','row',1,'field','Counter',
   'message','Wait for the counter to send its current floor or acknowledge the previous floor change.'));
 end if;
 if jsonb_array_length(floor_tables)>2000 or cardinality(sections)>2000 then
  issues:=issues||jsonb_build_array(jsonb_build_object('section','Tables','row',1,'field','Floor','message','The resulting floor exceeds 2,000 tables or sections'));
 end if;
 token:=encode(sha256(convert_to(jsonb_build_array(auth.uid(),target_restaurant,target_branch,receipt,
  p.version,f.version,menu,floor_tables,sections,business,history->>'confirmation',changes)::text,'UTF8')),'hex');
 if issues='[]' and confirmation is not null then
  if confirmation<>token then raise exception 'The workbook or branch changed. Preview again before confirming.'; end if;
  if history ? 'confirmation' then
   history:=public.historical_sales_import(target_restaurant,target_branch,history_tables,history->>'confirmation');
   if history ? 'errors' then return jsonb_build_object('changes',changes,'errors',history->'errors'); end if;
  end if;
  if menu_changed then
   -- The existing delivery path applies every supplied setting and clears scheduled channel overrides.
   -- Carry only workbook-owned fields into this version of the policy.
   business:=(business-'availability'-'tables'-'settings')||
    jsonb_build_object('menu',menu,'revision',coalesce((business->>'revision')::bigint,0)+1);
   if next_display_name is not null then
    business:=business||jsonb_build_object('settings',jsonb_build_object('restaurant',next_display_name));
   end if;
   last_policy:=public.write_branch_policy(target_branch,p.version,jsonb_build_object('staff',p.policy->'staff','business',business));
  end if;
  if floor_changed then
   last_floor:=public.save_branch_floor(target_restaurant,target_branch,f.version,floor_tables,'Import branch workbook',sections);
  end if;
  insert into public.branch_workbook_receipts(branch_id,fingerprint,policy_version,floor_version)
   values(target_branch,receipt,last_policy,last_floor);
 end if;
 return jsonb_build_object('changes',changes,'errors',issues,'history',history-'confirmation','historyCounts',history_counts,
  'confirmation',case when confirmation is null and issues='[]' then token end,
  'saved',confirmation is not null and issues='[]',
  'fingerprint',case when confirmation is not null and issues='[]' then receipt end,
  'policyVersion',last_policy,'floorVersion',last_floor);
end $$;

revoke all on function public.can_import_branch_setup(uuid,uuid),public.write_branch_policy(uuid,bigint,jsonb),public.ack_branch_workbook(),
 public.branch_workbook_targets(),public.branch_workbook_status(uuid,uuid,text),
 public.import_branch_workbook(uuid,uuid,jsonb,text) from public, anon, authenticated;
grant execute on function public.branch_workbook_targets(),public.branch_workbook_status(uuid,uuid,text),
 public.import_branch_workbook(uuid,uuid,jsonb,text) to authenticated;

create function public.read_imported_bill(target_restaurant uuid,target_branch uuid,bill_code text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare bill jsonb;
begin
 if not public.can_read_restaurant_sales(target_restaurant) or not exists(
  select 1 from public.branches where id=target_branch and restaurant_id=target_restaurant
 ) then raise exception 'Sales report access required' using errcode='42501'; end if;
 select fields into bill from public.historical_sales_rows
  where branch_id=target_branch and section='Bills' and source_id=bill_code;
 if not found then raise exception 'Imported bill not found'; end if;
 return jsonb_build_object('bill',bill,
  'lines',(select coalesce(jsonb_agg(fields order by source_id),'[]') from public.historical_sales_rows
    where branch_id=target_branch and section='Lines' and fields->>'order_id'=bill->>'order_id'),
  'payments',(select coalesce(jsonb_agg(fields order by fields->>'paid_at_local',source_id),'[]') from public.historical_sales_rows
    where branch_id=target_branch and section='Payments' and fields->>'bill_id'=bill_code));
end $$;
revoke all on function public.read_imported_bill(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.read_imported_bill(uuid,uuid,text) to authenticated;
