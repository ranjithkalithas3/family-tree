-- Mirror the currently deployed photos bucket and object RLS rules in the disposable QA stack.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('photos', 'photos', true, 5242880, ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO UPDATE SET
  name=EXCLUDED.name,
  public=EXCLUDED.public,
  file_size_limit=EXCLUDED.file_size_limit,
  allowed_mime_types=EXCLUDED.allowed_mime_types;

-- The local migration connection is not automatically a member of the
-- storage table owner role. Grant membership in this disposable local DB
-- so the following policy DDL runs as the actual table owner.
GRANT supabase_storage_admin TO postgres;
SET ROLE supabase_storage_admin;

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

CREATE POLICY "Owners and admins read photo rows" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id='photos' AND (owner=auth.uid() OR public.is_admin()));

RESET ROLE;
