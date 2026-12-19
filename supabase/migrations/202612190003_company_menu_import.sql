-- Keep full setup grants separate from company-wide menu maintenance.
create function public.can_import_branch_menu(restaurant uuid, branch uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
  select 1 from public.branches b
  join public.company_staff s on s.user_id=auth.uid() and s.role='admin'
  join auth.users u on u.id=s.user_id and u.email_confirmed_at is not null
  where b.id=branch and b.restaurant_id=restaurant
 )
$$;

revoke all on function public.can_import_branch_menu(uuid,uuid) from public,anon,authenticated;

create or replace function public.branch_workbook_targets() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('restaurantId',r.id,'restaurant',r.name,
  'branchId',b.id,'branch',b.name,'setupAllowed',public.can_import_branch_setup(r.id,b.id),
  'historyAllowed',public.can_import_historical_sales(r.id,b.id))
  order by lower(r.name),r.id,lower(b.name),b.id),'[]')
 from public.branches b join public.restaurants r on r.id=b.restaurant_id
 where public.can_import_branch_menu(r.id,b.id)
$$;

create or replace function public.branch_workbook_status(target_restaurant uuid,target_branch uuid,fingerprint text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p public.owner_branch_policy; f public.branch_floor; receipt public.branch_workbook_receipts;
begin
 if not public.can_import_branch_menu(target_restaurant,target_branch) then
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

create or replace function public.import_branch_workbook(target_restaurant uuid,target_branch uuid,tables jsonb,confirmation text default null)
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
 -- Without a setup grant only menu rows and categories may be populated.
 if not public.can_import_branch_menu(target_restaurant,target_branch) or
    (not public.can_import_branch_setup(target_restaurant,target_branch) and
      (jsonb_typeof(tables->'Menu Setup') is distinct from 'array'
       or tables->'Menu Setup'='[]'::jsonb
       or exists(select 1 from jsonb_each(tables) e(k,v)
                 where k not in ('Menu Setup','Categories') and v<>'[]'::jsonb))) then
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
   or (s='Branch' and jsonb_array_length(tables->s)<>1 and
       (tables->s<>'[]'::jsonb or coalesce(tables->'Menu Setup','[]')='[]'::jsonb)) then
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
