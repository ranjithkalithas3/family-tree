-- Admin-only bulk person deletion with an immutable audit snapshot.
-- Preview and typed confirmation are performed by the client; authorization and
-- the complete delete operation are enforced here in one database transaction.
CREATE TABLE IF NOT EXISTS public.person_delete_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID,
  deleted_person_ids UUID[] NOT NULL,
  deleted_people JSONB NOT NULL,
  deleted_count INTEGER NOT NULL CHECK (deleted_count > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.person_delete_audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read person delete audit" ON public.person_delete_audit;
CREATE POLICY "Admins read person delete audit"
  ON public.person_delete_audit FOR SELECT
  TO authenticated USING (public.is_admin());
REVOKE ALL ON public.person_delete_audit FROM anon, authenticated;
GRANT SELECT ON public.person_delete_audit TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_bulk_delete_people(p_person_ids UUID[])
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ids UUID[];
  v_people JSONB;
  v_count INTEGER;
  v_audit_id UUID;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;

  SELECT array_agg(DISTINCT person_id ORDER BY person_id)
    INTO v_ids
    FROM unnest(COALESCE(p_person_ids, ARRAY[]::UUID[])) AS selected(person_id);

  IF v_ids IS NULL OR cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION 'Select at least one person';
  END IF;
  IF cardinality(v_ids) > 500 THEN
    RAISE EXCEPTION 'A maximum of 500 people can be deleted at once';
  END IF;

  IF EXISTS (SELECT 1 FROM public.persons p WHERE p.id = ANY(v_ids) AND p.user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'One or more selected people are linked to login accounts. Remove those people from the selection first';
  END IF;

  SELECT count(*), COALESCE(jsonb_agg(to_jsonb(p) ORDER BY p.given_name, p.surname, p.id), '[]'::jsonb)
    INTO v_count, v_people
    FROM public.persons p
   WHERE p.id = ANY(v_ids);

  IF v_count <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'Some selected people no longer exist. Refresh and try again';
  END IF;

  INSERT INTO public.person_delete_audit(actor_id, deleted_person_ids, deleted_people, deleted_count)
  VALUES (auth.uid(), v_ids, v_people, v_count)
  RETURNING id INTO v_audit_id;

  DELETE FROM public.persons WHERE id = ANY(v_ids);

  RETURN jsonb_build_object('audit_id', v_audit_id, 'deleted_count', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_bulk_delete_people(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_bulk_delete_people(UUID[]) TO authenticated;
NOTIFY pgrst, 'reload schema';
