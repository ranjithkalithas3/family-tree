-- Family Tree security hardening migration
-- Review first, then run in Supabase SQL Editor. No family rows or user accounts are deleted.
-- This migration intentionally blocks direct UPDATE by normal users. Their app workflow
-- continues to submit change_requests for admin review.

BEGIN;

-- Normal users must not directly edit their own record or spouse/children records.
DROP POLICY IF EXISTS "Users edit own person" ON public.persons;
DROP POLICY IF EXISTS "Users edit own spouse and children" ON public.persons;

-- Tamil-name edits are family-record edits: admins/super-admins only.
CREATE OR REPLACE FUNCTION public.set_tamil_name(p_id UUID, p_given TEXT, p_surname TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only an admin can update Tamil names';
  END IF;
  UPDATE public.persons
     SET given_name_ta = NULLIF(left(trim(p_given), 100), ''),
         surname_ta = NULLIF(left(trim(p_surname), 100), '')
   WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Person not found'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.set_tamil_name(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_tamil_name(UUID, TEXT, TEXT) TO authenticated;

-- Only the super admin may enumerate registered accounts. Admins see only admin identities;
-- ordinary users receive no account directory.
CREATE OR REPLACE FUNCTION public.list_users()
RETURNS TABLE (user_id UUID, name TEXT, email TEXT, role TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT x.user_id, x.name, x.email, x.role
  FROM (
    SELECT u.id AS user_id,
      COALESCE(NULLIF(trim(concat_ws(' ', p.given_name, p.surname)), ''), split_part(u.email::text, '@', 1)) AS name,
      u.email::text AS email, COALESCE(r.role::text, 'user') AS role
    FROM auth.users u
    LEFT JOIN public.user_roles r ON r.user_id = u.id
    LEFT JOIN LATERAL (SELECT given_name, surname FROM public.persons WHERE persons.user_id = u.id LIMIT 1) p ON TRUE
  ) x
  WHERE auth.uid() IS NOT NULL
    AND (public.is_super_admin() OR (public.is_admin() AND x.role IN ('admin','super_admin')))
  ORDER BY CASE x.role WHEN 'super_admin' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, lower(x.name), x.email
$$;
REVOKE ALL ON FUNCTION public.list_users() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_users() TO authenticated;

-- Role changes stay super-admin-only. Existing function already enforces this.
REVOKE ALL ON FUNCTION public.set_user_role(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_user_role(UUID, TEXT) TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- IMPORTANT REMAINING ITEMS (not silently changed by this migration):
-- 1. Public SELECT currently exposes broad persons columns and family data. Before revoking
--    anon table access, update all public pages/API queries to use a deliberately limited
--    public view; otherwise the public tree will stop working. This needs a coordinated UI change.
-- 2. The photos bucket is public. Existing photo URLs remain public; changing it to private
--    requires signed-URL support and a reviewed migration of existing photo usage.
-- 3. claim_person currently lets any signed-in user claim any unclaimed living person.
--    Do not treat this as verified identity. Replace with an admin-approved claim request
--    workflow before relying on it for identity-sensitive records.
-- 4. Super-admin account creation/deactivation requires a trusted server-side function
--    using the Supabase service role. Never put the service-role key in this static app.
-- 5. Review every SECURITY DEFINER RPC and the historical broad GRANT EXECUTE statement
--    against the exact intended callers before production deployment.
