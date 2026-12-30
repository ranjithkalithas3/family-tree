-- Family Tree security hardening (audited release SQL)
-- The earlier preliminary statements above are retained for compatibility;
-- these final definitions are authoritative and preserve the confirmed access model.

BEGIN;

-- Replace the claimable-person SECURITY DEFINER view with an ID-only RPC.
CREATE OR REPLACE FUNCTION public.get_claimable_person_ids()
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
  SELECT p.id
  FROM public.persons p
  WHERE auth.uid() IS NOT NULL
    AND p.user_id IS NULL
    AND p.is_living IS TRUE
    AND NOT EXISTS (
      SELECT 1 FROM public.persons mine WHERE mine.user_id = auth.uid()
    )
  ORDER BY p.given_name, p.surname, p.id;
$function$;

REVOKE ALL ON FUNCTION public.get_claimable_person_ids() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_claimable_person_ids() TO authenticated;
-- Keep the old claimable view temporarily so the currently deployed frontend remains compatible.
-- Drop it only after the new frontend using get_claimable_person_ids() is deployed.

-- Public views are read-only, including any column-level DML grants.
DO $view_grants$
DECLARE v record; cols text;
BEGIN
  FOR v IN
    SELECT c.oid::regclass AS view_name
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='v'
      AND c.relname IN ('public_persons','public_families','public_family_children')
  LOOP
    SELECT string_agg(format('%I',a.attname),', ' ORDER BY a.attnum)
      INTO cols
      FROM pg_attribute a
     WHERE a.attrelid=v.view_name AND a.attnum>0 AND NOT a.attisdropped;
    IF cols IS NOT NULL THEN
      EXECUTE format(
        'REVOKE INSERT (%1$s), UPDATE (%1$s), REFERENCES (%1$s) ON TABLE %2$s FROM anon, authenticated',
        cols,v.view_name
      );
    END IF;
    EXECUTE format(
      'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE %s FROM anon, authenticated',
      v.view_name
    );
    EXECUTE format('GRANT SELECT ON TABLE %s TO anon, authenticated',v.view_name);
  END LOOP;
END;
$view_grants$;

-- Keep edit-form reads aligned with the exact direct-edit eligibility helper.
CREATE OR REPLACE FUNCTION public.get_person_edit_data(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  p public.persons%rowtype;
  v_admin boolean;
  v_own boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  v_admin := public.is_admin();
  SELECT * INTO p FROM public.persons WHERE id=p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Person not found'; END IF;
  v_own := p.user_id=auth.uid();

  IF NOT v_admin AND NOT (p_id=ANY(public.get_editable_person_ids())) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  RETURN jsonb_build_object(
    'id',p.id,'given_name',p.given_name,'surname',p.surname,'sex',p.sex,
    'birth_date',p.birth_date,'birth_place',p.birth_place,
    'death_date',p.death_date,'death_place',p.death_place,
    'is_living',p.is_living,
    'notes',CASE WHEN v_admin OR v_own THEN p.notes ELSE NULL END,
    'photo_url',p.photo_url,'given_name_ta',p.given_name_ta,
    'surname_ta',p.surname_ta
  );
END;
$function$;

-- Reapply the intended Tamil-name rule: normal users may edit only their
-- own person and unclaimed immediate family; account-linked relatives remain view-only.
CREATE OR REPLACE FUNCTION public.set_tamil_name(p_id uuid,p_given text,p_surname text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF NOT public.is_admin() AND NOT (p_id=ANY(public.get_editable_person_ids())) THEN
    RAISE EXCEPTION 'You cannot edit this person Tamil name';
  END IF;
  UPDATE public.persons
     SET given_name_ta=NULLIF(left(trim(p_given),100),''),
         surname_ta=NULLIF(left(trim(p_surname),100),''),
         updated_by=auth.uid()
   WHERE id=p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Person not found'; END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.set_tamil_name(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_tamil_name(uuid,text,text) TO authenticated;

-- Add server-side request validation to the live approval function without
-- replacing its existing claim/update/delete/relationship transaction logic.
DO $approval_guard$
DECLARE
  v_definition text;
  v_marker text;
  v_replacement text;
BEGIN
  SELECT pg_get_functiondef('public.approve_change_request(uuid)'::regprocedure)
    INTO v_definition;

  v_marker := '  elsif req.operation = ''create'' and req.target_type = ''person'' then';
  IF position(v_marker IN v_definition)=0 THEN
    RAISE EXCEPTION 'Could not locate create branch in approve_change_request; no function changes applied';
  END IF;

  v_replacement := v_marker || E'
    if requester_role = ''user'' then
      if coalesce((req.payload->>''link_to_requester'')::boolean,false) then
        if req.payload ? ''relationship'' then
          raise exception ''Self-registration cannot include a relationship'';
        end if;
        if exists (
          select 1 from jsonb_object_keys(req.payload) as keys(k)
          where k <> all (array[''given_name'',''surname'',''sex'',''birth_date'',''birth_place'',''is_living'',''link_to_requester''])
        ) then
          raise exception ''Self-registration contains unsupported or private fields'';
        end if;
        if coalesce((req.payload->>''is_living'')::boolean,true) is not true then
          raise exception ''Self-registration must be for a living person'';
        end if;
        if exists(select 1 from public.persons where user_id=req.requested_by) then
          raise exception ''User is already linked to a person'';
        end if;
      else
        if req.payload ? ''link_to_requester'' then
          raise exception ''Only self-registration can set link_to_requester'';
        end if;
        if not (req.payload ? ''relationship'') then
          raise exception ''Normal users may create only their own profile, spouse, or child'';
        end if;
        if coalesce(req.payload->''relationship''->>''kind'','''') not in (''spouse'',''child'') then
          raise exception ''Normal users can add only spouses and children. Parents must be linked from existing persons.'';
        end if;
        if exists (
          select 1 from jsonb_object_keys(req.payload) as keys(k)
          where k <> all (array[''given_name'',''surname'',''sex'',''birth_date'',''birth_place'',''is_living'',''relationship''])
        ) then
          raise exception ''Relative creation contains unsupported or private fields'';
        end if;
        if coalesce((req.payload->>''is_living'')::boolean,true) is not true then
          raise exception ''Normal users can add living spouses and children only through this form'';
        end if;
      end if;
      if coalesce(trim(req.payload->>''given_name''),'''')='''' then
        raise exception ''Given name is required'';
      end if;
      if coalesce(req.payload->>''sex'',''U'') not in (''M'',''F'',''U'') then
        raise exception ''Invalid sex value'';
      end if;
    end if;
';

  v_definition := replace(v_definition,v_marker,v_replacement);

  v_marker := '        if req.payload->>''sex'' not in (''M'',''F'') then';
  IF position(v_marker IN v_definition)=0 THEN
    RAISE EXCEPTION 'Could not locate spouse sex validation in approve_change_request; no function changes applied';
  END IF;

  v_replacement := E'        if (anchor_sex = ''M'' and req.payload->>''sex'' <> ''F'')
           or (anchor_sex = ''F'' and req.payload->>''sex'' <> ''M'') then
          raise exception ''Spouse sex must be opposite to the selected person'';
        end if;
' || v_marker;

  v_definition := replace(v_definition,v_marker,v_replacement);

  -- A NULL sex must not bypass the binary spouse-role validation.
  v_marker := '        if req.payload->>''sex'' not in (''M'',''F'') then';
  IF position(v_marker IN v_definition)=0 THEN
    RAISE EXCEPTION 'Could not locate spouse sex validation in approve_change_request';
  END IF;
  v_replacement := '        if coalesce(req.payload->>''sex'',''U'') not in (''M'',''F'') then';
  v_definition := replace(v_definition,v_marker,v_replacement);

  -- Preserve the selected anchor in a one-parent family when the anchor's sex is unknown.
  v_marker := '            case when anchor_sex = ''M'' then anchor_id else null end,';
  IF position(v_marker IN v_definition)=0 THEN
    RAISE EXCEPTION 'Could not locate child-family anchor assignment in approve_change_request';
  END IF;
  v_replacement := '            case when anchor_sex = ''F'' then null else anchor_id end,';
  v_definition := replace(v_definition,v_marker,v_replacement);
  v_marker := '            case when anchor_sex = ''F'' then anchor_id else null end,';
  IF position(v_marker IN v_definition)=0 THEN
    RAISE EXCEPTION 'Could not locate child-family second anchor assignment in approve_change_request';
  END IF;
  v_replacement := '            case when anchor_sex = ''F'' then anchor_id else null end,';
  v_definition := replace(v_definition,v_marker,v_replacement);

  EXECUTE v_definition;
END;
$approval_guard$;

-- Photo storage: match the frontend rule that only administrators can change
-- person photos. Remove legacy permissive policies first because permissive RLS
-- policies are OR-combined; adding a restrictive policy alone is not sufficient.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('photos', 'photos', true, 5242880, ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO UPDATE SET
  name=EXCLUDED.name,
  public=EXCLUDED.public,
  file_size_limit=EXCLUDED.file_size_limit,
  allowed_mime_types=EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Signed-in users upload photos" ON storage.objects;
DROP POLICY IF EXISTS "Owners and admins replace photos" ON storage.objects;
DROP POLICY IF EXISTS "Admins upload family photos" ON storage.objects;
DROP POLICY IF EXISTS "Admins replace family photos" ON storage.objects;
DROP POLICY IF EXISTS "Admins delete family photos" ON storage.objects;
DROP POLICY IF EXISTS "Owners and admins read photo rows" ON storage.objects;

CREATE POLICY "Admins upload family photos" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id='photos' AND public.is_admin());

CREATE POLICY "Admins replace family photos" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id='photos' AND public.is_admin())
  WITH CHECK (bucket_id='photos' AND public.is_admin());

CREATE POLICY "Admins delete family photos" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id='photos' AND public.is_admin());

CREATE POLICY "Admins read photo rows" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id='photos' AND public.is_admin());

-- Pin the search path on the remaining SECURITY DEFINER functions that
-- previously used only "public". Existing pinned functions are unchanged.
DO $search_path_hardening$
DECLARE fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prosecdef
      AND COALESCE(p.proconfig,ARRAY[]::text[]) @> ARRAY['search_path=public']
  LOOP
    EXECUTE format(
      'ALTER FUNCTION %s SET search_path TO pg_catalog, public, pg_temp',
      fn.signature
    );
  END LOOP;
END;
$search_path_hardening$;

COMMIT;
NOTIFY pgrst,'reload schema';

-- Verification:
-- SELECT to_regclass('public.public_claimable_persons') IS NULL AS old_view_removed;
-- SELECT has_function_privilege('anon','public.get_claimable_person_ids()','EXECUTE') AS anon_can_call,
--        has_function_privilege('authenticated','public.get_claimable_person_ids()','EXECUTE') AS authenticated_can_call;
