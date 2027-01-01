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
  IF has_table_privilege('anon','public.persons','SELECT')
     OR has_table_privilege('authenticated','public.persons','SELECT')
     OR has_table_privilege('anon','public.families','SELECT')
     OR has_table_privilege('authenticated','public.family_children','SELECT') THEN
    RAISE EXCEPTION 'Clients have direct SELECT on raw person/family tables';
  END IF;
  IF to_regclass('public.person_delete_audit') IS NULL THEN
    RAISE EXCEPTION 'Person deletion audit table is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.person_delete_audit'::regclass AND relrowsecurity) THEN
    RAISE EXCEPTION 'RLS is not enabled on person_delete_audit';
  END IF;
  IF has_table_privilege('anon','public.person_delete_audit','SELECT')
     OR NOT has_table_privilege('authenticated','public.person_delete_audit','SELECT') THEN
    RAISE EXCEPTION 'Person deletion audit table grants are incorrect';
  END IF;
  IF has_function_privilege('anon','public.admin_bulk_delete_people(uuid[])','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.admin_bulk_delete_people(uuid[])','EXECUTE') THEN
    RAISE EXCEPTION 'Admin bulk-delete RPC grants are incorrect';
  END IF;
  IF has_table_privilege('anon','public.change_requests','SELECT')
     OR has_table_privilege('anon','public.edit_history','SELECT') THEN
    RAISE EXCEPTION 'Anonymous users can read private workflow tables';
  END IF;
  IF NOT has_table_privilege('authenticated','public.change_requests','SELECT')
     OR NOT has_table_privilege('authenticated','public.edit_history','SELECT') THEN
    RAISE EXCEPTION 'Authenticated workflow table SELECT grants are missing';
  END IF;
END $$;
SELECT 'local schema and security checks passed' AS result;
