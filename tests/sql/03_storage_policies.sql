-- Mirror the currently deployed photos bucket and object RLS rules in the disposable QA stack.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('photos', 'photos', true, 5242880, ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT (id) DO UPDATE SET
  name=EXCLUDED.name,
  public=EXCLUDED.public,
  file_size_limit=EXCLUDED.file_size_limit,
  allowed_mime_types=EXCLUDED.allowed_mime_types;

-- Supabase permits the postgres role to create policies on storage.objects
-- through its policy_grants setting. The internal supabase_storage_admin role
-- is reserved and cannot be granted to postgres.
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

CREATE POLICY "Owners and admins read photo rows" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id='photos' AND (owner=auth.uid() OR public.is_admin()));

