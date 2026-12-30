-- Read-only snapshot of deployed approval security functions.
-- Test fixture only: applied to disposable local Supabase, never production.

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

REVOKE ALL ON FUNCTION public.requester_can_edit_person(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.requester_can_edit_person(uuid,uuid) TO authenticated;
