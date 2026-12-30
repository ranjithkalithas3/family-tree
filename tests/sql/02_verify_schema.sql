\set ON_ERROR_STOP on
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.persons'::regclass AND relrowsecurity) THEN
    RAISE EXCEPTION 'RLS is not enabled on persons';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.families'::regclass AND relrowsecurity) THEN
    RAISE EXCEPTION 'RLS is not enabled on families';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.family_children'::regclass AND relrowsecurity) THEN
    RAISE EXCEPTION 'RLS is not enabled on family_children';
  END IF;
  IF to_regclass('public.public_persons') IS NULL
     OR to_regclass('public.public_families') IS NULL
     OR to_regclass('public.public_family_children') IS NULL THEN
    RAISE EXCEPTION 'Required public read views are missing';
  END IF;
  IF has_function_privilege('anon','public.get_claimable_person_ids()','EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous role can execute get_claimable_person_ids';
  END IF;
  IF NOT has_function_privilege('authenticated','public.get_claimable_person_ids()','EXECUTE') THEN
    RAISE EXCEPTION 'Authenticated role cannot execute get_claimable_person_ids';
  END IF;
  IF has_table_privilege('anon','public.public_persons','INSERT')
     OR has_table_privilege('authenticated','public.public_persons','UPDATE')
     OR has_table_privilege('anon','public.public_families','DELETE') THEN
    RAISE EXCEPTION 'Public view write permissions are too broad';
  END IF;
END $$;
SELECT 'local schema and security checks passed' AS result;
