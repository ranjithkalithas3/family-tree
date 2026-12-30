-- Read-only snapshots of live authorization-sensitive functions.
-- Test fixture only: applied only to a disposable local Supabase database.
-- Never execute this fixture against the hosted production project.

CREATE OR REPLACE FUNCTION public.approve_change_request(request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  req public.change_requests%rowtype;
  new_person_id uuid;
  v_family_id uuid;
  anchor_id uuid;
  anchor_sex text;
  rel_kind text;
  requester_role text;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Only admins can approve';
  end if;

  select * into req
  from public.change_requests
  where id = request_id and status = 'pending'
  for update;

  if not found then
    raise exception 'Request not found or already processed';
  end if;

  select coalesce(
    (select ur.role from public.user_roles ur
     where ur.user_id = req.requested_by),
    'user'
  ) into requester_role;

  if req.operation = 'claim' and req.target_type = 'person' then
    if exists (
      select 1 from public.persons
      where user_id = req.requested_by and id <> req.target_id
    ) then
      raise exception 'User already linked to a different person';
    end if;

    update public.persons
       set user_id = req.requested_by
     where id = req.target_id
       and user_id is null
       and is_living is true;

    if not found then
      raise exception 'Person is already linked, deceased, or unavailable to claim';
    end if;

  elsif req.operation = 'update' and req.target_type = 'person' then
    if requester_role = 'user' then
      if not public.requester_can_edit_person(req.requested_by, req.target_id) then
        raise exception 'Requester is not allowed to update this person';
      end if;

      if req.payload ? 'photo_url' then
        raise exception 'Normal users cannot change person photos';
      end if;

      if req.payload ? 'notes'
         and not exists (
           select 1 from public.persons
            where id = req.target_id and user_id = req.requested_by
         ) then
        raise exception 'Normal users can change notes only on their own person record';
      end if;
    end if;

    update public.persons set
      given_name = coalesce(req.payload->>'given_name', given_name),
      surname = coalesce(req.payload->>'surname', surname),
      sex = coalesce(req.payload->>'sex', sex),
      birth_date = coalesce(req.payload->>'birth_date', birth_date),
      birth_place = coalesce(req.payload->>'birth_place', birth_place),
      death_date = coalesce(req.payload->>'death_date', death_date),
      death_place = coalesce(req.payload->>'death_place', death_place),
      notes = coalesce(req.payload->>'notes', notes),
      photo_url = coalesce(req.payload->>'photo_url', photo_url)
    where id = req.target_id;

    if not found then raise exception 'Person not found'; end if;

  elsif req.operation = 'delete' and req.target_type = 'person' then
    if requester_role = 'user' then
      raise exception 'Normal users cannot request person deletion';
    end if;

    delete from public.persons where id = req.target_id;
    if not found then raise exception 'Person not found'; end if;

  elsif req.operation = 'create' and req.target_type = 'person' then
    if requester_role = 'user' then
      if coalesce((req.payload->>'link_to_requester')::boolean,false) then
        if req.payload ? 'relationship' then
          raise exception 'Self-registration cannot include a relationship';
        end if;
        if exists (
          select 1 from jsonb_object_keys(req.payload) as keys(k)
          where k <> all (array['given_name','surname','sex','birth_date','birth_place','is_living','link_to_requester'])
        ) then
          raise exception 'Self-registration contains unsupported or private fields';
        end if;
        if coalesce((req.payload->>'is_living')::boolean,true) is not true then
          raise exception 'Self-registration must be for a living person';
        end if;
        if exists(select 1 from public.persons where user_id=req.requested_by) then
          raise exception 'User is already linked to a person';
        end if;
      else
        if req.payload ? 'link_to_requester' then
          raise exception 'Only self-registration can set link_to_requester';
        end if;
        if not (req.payload ? 'relationship') then
          raise exception 'Normal users may create only their own profile, spouse, or child';
        end if;
        if coalesce(req.payload->'relationship'->>'kind','') not in ('spouse','child') then
          raise exception 'Normal users can add only spouses and children. Parents must be linked from existing persons.';
        end if;
        if exists (
          select 1 from jsonb_object_keys(req.payload) as keys(k)
          where k <> all (array['given_name','surname','sex','birth_date','birth_place','is_living','relationship'])
        ) then
          raise exception 'Relative creation contains unsupported or private fields';
        end if;
        if coalesce((req.payload->>'is_living')::boolean,true) is not true then
          raise exception 'Normal users can add living spouses and children only through this form';
        end if;
      end if;
      if coalesce(trim(req.payload->>'given_name'),'')='' then
        raise exception 'Given name is required';
      end if;
      if coalesce(req.payload->>'sex','U') not in ('M','F','U') then
        raise exception 'Invalid sex value';
      end if;
    end if;

    if req.payload ? 'relationship' then
      rel_kind := req.payload->'relationship'->>'kind';

      if requester_role = 'user'
         and coalesce(rel_kind, '') not in ('spouse', 'child') then
        raise exception 'Normal users can add only spouses and children. Parents must be linked from existing persons.';
      end if;
    end if;

    if coalesce((req.payload->>'link_to_requester')::boolean, false)
       and exists (
         select 1 from public.persons where user_id = req.requested_by
       ) then
      raise exception 'User is already linked to a person';
    end if;

    insert into public.persons (
      given_name, surname, sex, birth_date, birth_place,
      death_date, death_place, is_living, notes, photo_url,
      user_id, created_by, updated_by
    ) values (
      coalesce(nullif(req.payload->>'given_name',''), 'Unknown'),
      coalesce(req.payload->>'surname',''),
      coalesce(req.payload->>'sex','U'),
      nullif(req.payload->>'birth_date',''),
      nullif(req.payload->>'birth_place',''),
      nullif(req.payload->>'death_date',''),
      nullif(req.payload->>'death_place',''),
      coalesce((req.payload->>'is_living')::boolean, true),
      nullif(req.payload->>'notes',''),
      nullif(req.payload->>'photo_url',''),
      case when coalesce((req.payload->>'link_to_requester')::boolean, false)
        then req.requested_by else null end,
      req.requested_by,
      req.requested_by
    ) returning id into new_person_id;

    if req.payload ? 'relationship' then
      rel_kind := req.payload->'relationship'->>'kind';
      anchor_id := nullif(req.payload->'relationship'->>'anchor_id','')::uuid;

      if anchor_id is null then
        raise exception 'Relationship anchor is required';
      end if;

      if requester_role = 'user'
         and not exists (
           select 1 from public.persons
            where id = anchor_id and user_id = req.requested_by
         ) then
        raise exception 'Normal users can add spouses and children only to their own linked person record';
      end if;

      select sex into anchor_sex
      from public.persons where id = anchor_id;

      if not found then raise exception 'Relationship anchor not found'; end if;

      if rel_kind = 'spouse' then
        if (anchor_sex = 'M' and req.payload->>'sex' <> 'F')
           or (anchor_sex = 'F' and req.payload->>'sex' <> 'M') then
          raise exception 'Spouse sex must be opposite to the selected person';
        end if;
        if coalesce(req.payload->>'sex','U') not in ('M','F') then
          raise exception 'Select male or female for a spouse relationship';
        end if;
        insert into public.families (husband_id, wife_id, created_by, updated_by)
        values (
          case when req.payload->>'sex' = 'M' then new_person_id else anchor_id end,
          case when req.payload->>'sex' = 'F' then new_person_id else anchor_id end,
          req.requested_by, req.requested_by
        );

      elsif rel_kind = 'child' then
        select id into v_family_id
        from public.families
        where husband_id = anchor_id or wife_id = anchor_id
        limit 1;

        if v_family_id is null then
          insert into public.families (husband_id, wife_id, created_by, updated_by)
          values (
            case when anchor_sex = 'F' then null else anchor_id end,
            case when anchor_sex = 'F' then anchor_id else null end,
            req.requested_by, req.requested_by
          ) returning id into v_family_id;
        end if;

        insert into public.family_children (family_id, child_id)
        values (v_family_id, new_person_id)
        on conflict do nothing;

      elsif rel_kind = 'parent' then
        select fc.family_id into v_family_id
        from public.family_children fc
        where fc.child_id = anchor_id
        limit 1;

        if v_family_id is null then
          insert into public.families (husband_id, wife_id, created_by, updated_by)
          values (
            case when req.payload->>'sex' = 'M' then new_person_id else null end,
            case when req.payload->>'sex' = 'F' then new_person_id else null end,
            req.requested_by, req.requested_by
          ) returning id into v_family_id;

          insert into public.family_children (family_id, child_id)
          values (v_family_id, anchor_id);
        else
          if req.payload->>'sex' = 'M' then
            update public.families set husband_id = new_person_id
            where id = v_family_id and husband_id is null;
          elsif req.payload->>'sex' = 'F' then
            update public.families set wife_id = new_person_id
            where id = v_family_id and wife_id is null;
          else
            raise exception 'Select male or female for a parent relationship';
          end if;
        end if;

      elsif rel_kind = 'sibling' then
        select fc.family_id into v_family_id
        from public.family_children fc
        where fc.child_id = anchor_id
        limit 1;

        if v_family_id is not null then
          insert into public.family_children (family_id, child_id)
          values (v_family_id, new_person_id)
          on conflict do nothing;
        end if;
      else
        raise exception 'Unsupported relationship type';
      end if;
    end if;

  else
    raise exception 'Unsupported change request';
  end if;

  update public.change_requests
     set status = 'approved',
         reviewed_by = auth.uid(),
         reviewed_at = now()
   where id = request_id;

  return jsonb_build_object('success', true);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.create_parent(p_person uuid, p_name text, p_sex text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE new_id UUID;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Only admins can make direct family changes'; END IF;
  IF COALESCE(trim(p_name), '') = '' OR p_sex NOT IN ('M', 'F') THEN RAISE EXCEPTION 'Name is required'; END IF;
  IF EXISTS (SELECT 1 FROM family_children c JOIN families f ON f.id = c.family_id WHERE c.child_id = p_person
             AND CASE WHEN p_sex = 'M' THEN f.husband_id ELSE f.wife_id END IS NOT NULL) THEN
    RAISE EXCEPTION 'That parent is already set';
  END IF;
  PERFORM set_config('app.family', 'on', true);
  INSERT INTO persons (given_name, surname, sex, created_by) VALUES (trim(p_name), '', p_sex, auth.uid()) RETURNING id INTO new_id;
  PERFORM set_config('app.family', 'off', true);
  RETURN new_id;
END $function$
;

CREATE OR REPLACE FUNCTION public.get_editable_person_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  with me as (select id from public.persons where user_id=auth.uid() limit 1),
  related as (
    select id from me
    union select f.husband_id from public.families f join me on f.wife_id=me.id where f.husband_id is not null
    union select f.wife_id from public.families f join me on f.husband_id=me.id where f.wife_id is not null
    union select f.husband_id from public.family_children fc join public.families f on f.id=fc.family_id join me on fc.child_id=me.id where f.husband_id is not null
    union select f.wife_id from public.family_children fc join public.families f on f.id=fc.family_id join me on fc.child_id=me.id where f.wife_id is not null
    union select fc.child_id from public.family_children fc join public.families f on f.id=fc.family_id join me on me.id in (f.husband_id,f.wife_id)
  )
  select coalesce(array_agg(distinct r.id),array[]::uuid[])
  from related r join public.persons p on p.id=r.id
  where p.user_id is null or p.user_id=auth.uid();
$function$
;

CREATE OR REPLACE FUNCTION public.my_family_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  with me as (select id from public.persons where user_id=auth.uid() limit 1),
  related as (
    select f.husband_id id from public.families f join me on f.wife_id=me.id where f.husband_id is not null
    union select f.wife_id from public.families f join me on f.husband_id=me.id where f.wife_id is not null
    union select f.husband_id from public.family_children fc join public.families f on f.id=fc.family_id join me on fc.child_id=me.id where f.husband_id is not null
    union select f.wife_id from public.family_children fc join public.families f on f.id=fc.family_id join me on fc.child_id=me.id where f.wife_id is not null
    union select fc.child_id from public.family_children fc join public.families f on f.id=fc.family_id join me on me.id in (f.husband_id,f.wife_id)
  )
  select distinct r.id from related r join public.persons p on p.id=r.id where r.id is not null;
$function$
;

CREATE OR REPLACE FUNCTION public.requester_can_edit_person(p_requester_id uuid, p_person_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  with me as (
    select id from public.persons where user_id = p_requester_id limit 1
  ),
  related as (
    select id from me
    union
    select f.husband_id
      from public.families f join me on f.wife_id = me.id
     where f.husband_id is not null
    union
    select f.wife_id
      from public.families f join me on f.husband_id = me.id
     where f.wife_id is not null
    union
    select f.husband_id
      from public.family_children fc
      join public.families f on f.id = fc.family_id
      join me on fc.child_id = me.id
     where f.husband_id is not null
    union
    select f.wife_id
      from public.family_children fc
      join public.families f on f.id = fc.family_id
      join me on fc.child_id = me.id
     where f.wife_id is not null
    union
    select fc.child_id
      from public.family_children fc
      join public.families f on f.id = fc.family_id
      join me on me.id in (f.husband_id, f.wife_id)
  )
  select exists (
    select 1
      from public.persons p
     where p.id = p_person_id
       and (p.user_id is null or p.user_id = p_requester_id)
       and p.id in (select id from related)
  );
$function$
;

CREATE OR REPLACE FUNCTION public.save_family(p_person uuid, p_father uuid, p_mother uuid, p_spouse uuid, p_spouse_name text, p_children jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  me public.persons%rowtype;
  fam uuid;
  sp uuid := p_spouse;
  sp_sex text;
  as_wife boolean;
  kid jsonb;
  kid_id uuid;
  old public.families%rowtype;
  fa uuid;
  mo uuid;
  v_admin boolean;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  v_admin := public.is_admin();
  select * into me from public.persons where id=p_person;
  if not found then raise exception 'Person not found'; end if;
  if not v_admin and me.user_id is distinct from auth.uid() then
    raise exception 'You can manage family links only for your own linked person';
  end if;

  if p_father is not null and not exists(select 1 from public.persons where id=p_father and sex<>'F') then
    raise exception 'Choose an existing male father record';
  end if;
  if p_mother is not null and not exists(select 1 from public.persons where id=p_mother and sex<>'M') then
    raise exception 'Choose an existing female mother record';
  end if;
  if p_father=p_person or p_mother=p_person or (p_father is not null and p_father=p_mother) then
    raise exception 'Invalid parent selection';
  end if;

  if jsonb_typeof(coalesce(p_children,'[]'::jsonb))<>'array' then
    raise exception 'Children must be supplied as a list';
  end if;

  perform set_config('app.family','on',true);

  if p_father is not null or p_mother is not null then
    select f.* into old from public.families f
      join public.family_children c on c.family_id=f.id
     where c.child_id=me.id limit 1;
    if old.husband_id is not null and old.wife_id is not null then
      raise exception 'Both parents are already set';
    end if;
    if old.husband_id is not null and p_father is not null and old.husband_id<>p_father then
      raise exception 'Father is already set and cannot be replaced here';
    end if;
    if old.wife_id is not null and p_mother is not null and old.wife_id<>p_mother then
      raise exception 'Mother is already set and cannot be replaced here';
    end if;
    fa:=coalesce(old.husband_id,p_father);
    mo:=coalesce(old.wife_id,p_mother);

    if exists (
      with recursive descendants(id) as (
        select me.id
        union
        select fc.child_id from descendants d
          join public.families f on d.id in (f.husband_id,f.wife_id)
          join public.family_children fc on fc.family_id=f.id
      )
      select 1 from descendants where id in (p_father,p_mother)
    ) then raise exception 'You or your descendant cannot be your parent'; end if;

    select id into fam from public.families
     where husband_id is not distinct from fa and wife_id is not distinct from mo
     limit 1;
    if fam is null then
      insert into public.families(husband_id,wife_id,created_by,updated_by)
      values(fa,mo,auth.uid(),auth.uid()) returning id into fam;
    end if;

    if old.id is distinct from fam then
      delete from public.family_children where child_id=me.id;
      insert into public.family_children(family_id,child_id,child_order)
      values(fam,me.id,(select coalesce(max(child_order),0)+1 from public.family_children where family_id=fam));
      if old.id is not null then
        delete from public.families f where f.id=old.id
          and (f.husband_id is null or f.wife_id is null)
          and not exists(select 1 from public.family_children where family_id=f.id);
      end if;
    end if;
  end if;

  if sp is not null then
    select sex into sp_sex from public.persons where id=sp;
    if not found then raise exception 'Selected spouse not found'; end if;
  end if;
  as_wife:=me.sex='F' or (me.sex='U' and coalesce(sp_sex,'')='M');
  fam:=null;

  if sp is null and coalesce(trim(p_spouse_name),'')<>'' then
    insert into public.persons(given_name,surname,sex,created_by)
    values(left(trim(p_spouse_name),150),'',
      case me.sex when 'M' then 'F' when 'F' then 'M' else 'U' end,auth.uid())
    returning id into sp;
  elsif sp is not null then
    if sp=me.id or exists (
      select 1 from public.family_children c join public.families f on f.id=c.family_id
      where (c.child_id=me.id and (sp in (f.husband_id,f.wife_id)
             or sp in (select child_id from public.family_children where family_id=f.id)))
         or (c.child_id=sp and me.id in (f.husband_id,f.wife_id))
    ) then raise exception 'A parent, child, brother or sister cannot be the husband or wife'; end if;
    select id into fam from public.families
     where (husband_id=me.id and wife_id=sp) or (husband_id=sp and wife_id=me.id)
     limit 1;
  end if;

  if sp is not null and fam is null then
    insert into public.families(husband_id,wife_id,created_by,updated_by)
    values(case when as_wife then sp else me.id end,
           case when as_wife then me.id else sp end,auth.uid(),auth.uid())
    returning id into fam;
  end if;

  if jsonb_array_length(coalesce(p_children,'[]'::jsonb))>0 then
    if fam is null then
      select id into fam from public.families where me.id in (husband_id,wife_id) limit 1;
    end if;
    if fam is null then
      insert into public.families(husband_id,wife_id,created_by,updated_by)
      values(case when as_wife then null else me.id end,
             case when as_wife then me.id end,auth.uid(),auth.uid())
      returning id into fam;
    end if;
    for kid in select * from jsonb_array_elements(p_children) loop
      continue when coalesce(trim(kid->>'name'),'')='';
      if coalesce(kid->>'sex','U') not in ('M','F','U') then raise exception 'Invalid child sex'; end if;
      insert into public.persons(given_name,surname,sex,birth_date,created_by)
      values(left(trim(kid->>'name'),150),'',coalesce(kid->>'sex','U'),
             nullif(trim(kid->>'birth_date'),''),auth.uid())
      returning id into kid_id;
      insert into public.family_children(family_id,child_id,child_order)
      values(fam,kid_id,(select coalesce(max(child_order),0)+1 from public.family_children where family_id=fam));
    end loop;
  end if;

  perform set_config('app.family','off',true);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.set_user_role(p_user uuid, p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = auth.uid() AND r.role::text = 'super_admin') THEN
    RAISE EXCEPTION 'Only the super admin can change roles';
  END IF;
  IF p_role NOT IN ('admin', 'user') THEN RAISE EXCEPTION 'Unknown role'; END IF;
  IF EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = p_user AND r.role::text = 'super_admin') THEN
    RAISE EXCEPTION 'The super admin cannot be changed';
  END IF;
  INSERT INTO user_roles (user_id, role) VALUES (p_user, p_role)
  ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role;
  UPDATE user_roles SET promoted_by = auth.uid(), promoted_at = now() WHERE user_id = p_user;
END $function$
;

REVOKE ALL ON FUNCTION public.requester_can_edit_person(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.requester_can_edit_person(uuid,uuid) TO authenticated;


-- Deployed GEDCOM import RPC snapshot for isolated security tests.
CREATE OR REPLACE FUNCTION public.import_gedcom(p_persons jsonb, p_families jsonb, p_force_replace boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  person_id_map jsonb := '{}'::jsonb;
  person_row jsonb;
  family_row jsonb;
  new_id uuid;
  child_idx integer;
  child_temp_id text;
  husband_temp text;
  wife_temp text;
  existing_count integer;
begin
  if auth.uid() is null or not public.is_super_admin() then
    raise exception 'Only the Super Admin can import';
  end if;
  if jsonb_typeof(p_persons) is distinct from 'array'
     or jsonb_typeof(p_families) is distinct from 'array' then
    raise exception 'Persons and families must be JSON arrays';
  end if;
  select count(*) into existing_count from public.persons;
  if p_force_replace and existing_count > 0 then
    delete from public.edit_history;
    delete from public.change_requests;
    begin delete from public.name_words; exception when undefined_table then null; end;
    delete from public.family_children;
    delete from public.persons;
    delete from public.families;
  end if;
  for person_row in select value from jsonb_array_elements(p_persons) loop
    insert into public.persons (
      given_name, surname, sex, birth_date, birth_place, death_date, death_place,
      is_living, notes, created_by, updated_by
    ) values (
      coalesce(nullif(person_row->>'given_name',''), 'Unknown'),
      coalesce(person_row->>'surname',''), coalesce(person_row->>'sex','U'),
      nullif(person_row->>'birth_date',''), nullif(person_row->>'birth_place',''),
      nullif(person_row->>'death_date',''), nullif(person_row->>'death_place',''),
      coalesce((person_row->>'is_living')::boolean, true), nullif(person_row->>'notes',''), auth.uid(), auth.uid()
    ) returning id into new_id;
    if nullif(person_row->>'temp_id','') is not null then
      person_id_map := jsonb_set(person_id_map, array[person_row->>'temp_id'], to_jsonb(new_id::text), true);
    end if;
  end loop;
  for family_row in select value from jsonb_array_elements(p_families) loop
    husband_temp := nullif(family_row->>'husband_temp_id','');
    wife_temp := nullif(family_row->>'wife_temp_id','');
    insert into public.families (husband_id, wife_id, marriage_date, marriage_place, marriage_status, created_by, updated_by)
    values (
      case when husband_temp is not null and person_id_map ? husband_temp then (person_id_map->>husband_temp)::uuid else null end,
      case when wife_temp is not null and person_id_map ? wife_temp then (person_id_map->>wife_temp)::uuid else null end,
      nullif(family_row->>'marriage_date',''), nullif(family_row->>'marriage_place',''),
      nullif(family_row->>'marriage_status',''), auth.uid(), auth.uid()
    ) returning id into new_id;
    if jsonb_typeof(family_row->'children_temp_ids') = 'array' and jsonb_array_length(family_row->'children_temp_ids') > 0 then
      for child_idx in 0..jsonb_array_length(family_row->'children_temp_ids') - 1 loop
        child_temp_id := family_row->'children_temp_ids'->>child_idx;
        if person_id_map ? child_temp_id then
          insert into public.family_children (family_id, child_id, child_order)
          values (new_id, (person_id_map->>child_temp_id)::uuid, child_idx) on conflict do nothing;
        end if;
      end loop;
    end if;
  end loop;
  return jsonb_build_object('persons_imported', jsonb_array_length(p_persons), 'families_imported', jsonb_array_length(p_families));
end;
$function$;
REVOKE ALL ON FUNCTION public.import_gedcom(jsonb,jsonb,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_gedcom(jsonb,jsonb,boolean) TO authenticated, service_role;
