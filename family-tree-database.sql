-- Family Tree: complete database script (safe to run again)
-- ============================================================
-- Family Tree App — Complete SQL Schema v2
-- ============================================================

-- ------------------------------------------------------------
-- 1. TABLES
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_roles (
  user_id      UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role         TEXT NOT NULL CHECK (role IN ('super_admin', 'admin', 'user')) DEFAULT 'user',
  promoted_by  UUID REFERENCES auth.users(id),
  promoted_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS persons (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  given_name    TEXT NOT NULL,
  surname       TEXT DEFAULT '',
  sex           TEXT CHECK (sex IN ('M', 'F', 'U')) DEFAULT 'U',
  birth_date    TEXT,
  birth_place   TEXT,
  death_date    TEXT,
  death_place   TEXT,
  is_living     BOOLEAN DEFAULT TRUE,
  notes         TEXT,
  photo_url     TEXT,
  user_id       UUID REFERENCES auth.users(id),
  created_by    UUID REFERENCES auth.users(id),
  updated_by    UUID REFERENCES auth.users(id),
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE persons ADD COLUMN IF NOT EXISTS photo_url TEXT;
CREATE INDEX IF NOT EXISTS idx_persons_user_id ON persons(user_id);
CREATE INDEX IF NOT EXISTS idx_persons_name ON persons(lower(given_name), lower(surname));
CREATE UNIQUE INDEX IF NOT EXISTS persons_user_id_unique
  ON persons(user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS families (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  husband_id      UUID REFERENCES persons(id) ON DELETE SET NULL,
  wife_id         UUID REFERENCES persons(id) ON DELETE SET NULL,
  marriage_date   TEXT,
  marriage_place  TEXT,
  marriage_status TEXT,
  notes           TEXT,
  created_by      UUID REFERENCES auth.users(id),
  updated_by      UUID REFERENCES auth.users(id),
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS family_children (
  family_id   UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  child_id    UUID NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
  child_order INT DEFAULT 0,
  PRIMARY KEY (family_id, child_id)
);
CREATE INDEX IF NOT EXISTS idx_family_children_child ON family_children(child_id);

CREATE TABLE IF NOT EXISTS change_requests (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by   UUID NOT NULL REFERENCES auth.users(id),
  target_type    TEXT NOT NULL CHECK (target_type IN ('person', 'family', 'relationship')),
  target_id      UUID,
  operation      TEXT NOT NULL CHECK (operation IN ('create', 'update', 'delete', 'claim')),
  payload        JSONB NOT NULL,
  summary        TEXT,
  status         TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'declined')) DEFAULT 'pending',
  reviewed_by    UUID REFERENCES auth.users(id),
  reviewed_at    TIMESTAMPTZ,
  decline_reason TEXT,
  created_at     TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_change_requests_status ON change_requests(status);
CREATE INDEX IF NOT EXISTS idx_change_requests_user ON change_requests(requested_by);
CREATE INDEX IF NOT EXISTS idx_change_requests_target ON change_requests(target_id);

CREATE TABLE IF NOT EXISTS edit_history (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID REFERENCES auth.users(id),
  action            TEXT NOT NULL,
  target_type       TEXT,
  target_id         UUID,
  before_state      JSONB,
  after_state       JSONB,
  change_request_id UUID REFERENCES change_requests(id),
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

-- ------------------------------------------------------------
-- 2. HELPER FUNCTIONS
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION get_my_role() RETURNS TEXT
LANGUAGE SQL SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT COALESCE((SELECT role FROM user_roles WHERE user_id = auth.uid()), 'user');
$$;

CREATE OR REPLACE FUNCTION is_admin() RETURNS BOOLEAN
LANGUAGE SQL SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT get_my_role() IN ('admin', 'super_admin');
$$;

CREATE OR REPLACE FUNCTION is_super_admin() RETURNS BOOLEAN
LANGUAGE SQL SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT get_my_role() = 'super_admin';
$$;

CREATE OR REPLACE FUNCTION get_my_person_id() RETURNS UUID
LANGUAGE SQL SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT id FROM persons WHERE user_id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION get_editable_person_ids()
RETURNS UUID[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = public STABLE AS $$
DECLARE
  my_person_id UUID;
  result UUID[];
BEGIN
  SELECT id INTO my_person_id FROM persons WHERE user_id = auth.uid() LIMIT 1;
  IF my_person_id IS NULL THEN RETURN ARRAY[]::UUID[]; END IF;

  WITH
    my_spouses AS (
      SELECT husband_id AS pid FROM families WHERE wife_id = my_person_id AND husband_id IS NOT NULL
      UNION
      SELECT wife_id FROM families WHERE husband_id = my_person_id AND wife_id IS NOT NULL
    ),
    my_parents AS (
      SELECT f.husband_id AS pid FROM families f
        JOIN family_children fc ON fc.family_id = f.id
        WHERE fc.child_id = my_person_id AND f.husband_id IS NOT NULL
      UNION
      SELECT f.wife_id FROM families f
        JOIN family_children fc ON fc.family_id = f.id
        WHERE fc.child_id = my_person_id AND f.wife_id IS NOT NULL
    ),
    my_siblings AS (
      SELECT fc.child_id AS pid FROM family_children fc
        WHERE fc.family_id IN (
          SELECT fc2.family_id FROM family_children fc2 WHERE fc2.child_id = my_person_id
        ) AND fc.child_id <> my_person_id
    ),
    my_children AS (
      SELECT fc.child_id AS pid FROM family_children fc
        WHERE fc.family_id IN (
          SELECT id FROM families WHERE husband_id = my_person_id OR wife_id = my_person_id
        )
    ),
    my_grandchildren AS (
      SELECT fc.child_id AS pid FROM family_children fc
        WHERE fc.family_id IN (
          SELECT f.id FROM families f
            WHERE f.husband_id IN (SELECT pid FROM my_children)
               OR f.wife_id IN (SELECT pid FROM my_children)
        )
    ),
    my_great_grandchildren AS (
      SELECT fc.child_id AS pid FROM family_children fc
        WHERE fc.family_id IN (
          SELECT f.id FROM families f
            WHERE f.husband_id IN (SELECT pid FROM my_grandchildren)
               OR f.wife_id IN (SELECT pid FROM my_grandchildren)
        )
    )
  SELECT array_agg(DISTINCT pid) INTO result FROM (
    SELECT pid FROM my_spouses
    UNION SELECT pid FROM my_parents
    UNION SELECT pid FROM my_siblings
    UNION SELECT pid FROM my_children
    UNION SELECT pid FROM my_grandchildren
    UNION SELECT pid FROM my_great_grandchildren
  ) t WHERE pid IS NOT NULL;

  RETURN COALESCE(result, ARRAY[]::UUID[]);
END;
$$;

-- ------------------------------------------------------------
-- 3. TRIGGERS
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  NEW.updated_by = auth.uid();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS persons_updated_at ON persons;
CREATE TRIGGER persons_updated_at BEFORE UPDATE ON persons
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS families_updated_at ON families;
CREATE TRIGGER families_updated_at BEFORE UPDATE ON families
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE OR REPLACE FUNCTION auto_promote_first_user()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM user_roles WHERE role = 'super_admin') THEN
    INSERT INTO user_roles (user_id, role) VALUES (NEW.id, 'super_admin');
  ELSE
    INSERT INTO user_roles (user_id, role) VALUES (NEW.id, 'user')
    ON CONFLICT (user_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION auto_promote_first_user();

CREATE OR REPLACE FUNCTION prevent_user_id_change()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT is_admin() AND OLD.user_id IS DISTINCT FROM NEW.user_id THEN
    RAISE EXCEPTION 'Only admins can change person ownership';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS prevent_user_id_change_trigger ON persons;
CREATE TRIGGER prevent_user_id_change_trigger
  BEFORE UPDATE ON persons
  FOR EACH ROW EXECUTE FUNCTION prevent_user_id_change();

CREATE OR REPLACE FUNCTION enforce_self_insert()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT is_admin() THEN
    IF NEW.user_id IS NULL OR NEW.user_id <> auth.uid() THEN
      RAISE EXCEPTION 'Users can only add persons linked to themselves. Admin required for others.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS enforce_self_insert_trigger ON persons;
CREATE TRIGGER enforce_self_insert_trigger
  BEFORE INSERT ON persons
  FOR EACH ROW EXECUTE FUNCTION enforce_self_insert();

-- ------------------------------------------------------------
-- 4. RLS POLICIES
-- ------------------------------------------------------------
ALTER TABLE user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE persons ENABLE ROW LEVEL SECURITY;
ALTER TABLE families ENABLE ROW LEVEL SECURITY;
ALTER TABLE family_children ENABLE ROW LEVEL SECURITY;
ALTER TABLE change_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE edit_history ENABLE ROW LEVEL SECURITY;

-- user_roles
DROP POLICY IF EXISTS "Roles readable by signed-in users" ON user_roles;
CREATE POLICY "Roles readable by signed-in users" ON user_roles
  FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "Only super_admin manages roles" ON user_roles;
CREATE POLICY "Only super_admin manages roles" ON user_roles
  FOR ALL TO authenticated USING (is_super_admin()) WITH CHECK (is_super_admin());

-- persons
DROP POLICY IF EXISTS "Signed-in users can view persons" ON persons;
CREATE POLICY "Signed-in users can view persons" ON persons
  FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "Public can view persons" ON persons;
CREATE POLICY "Public can view persons" ON persons
  FOR SELECT TO anon USING (TRUE);

DROP POLICY IF EXISTS "Admins manage persons" ON persons;
CREATE POLICY "Admins manage persons" ON persons
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

DROP POLICY IF EXISTS "Users edit own person" ON persons;
CREATE POLICY "Users edit own person" ON persons
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can add themselves" ON persons;
CREATE POLICY "Users can add themselves" ON persons
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

-- families
DROP POLICY IF EXISTS "Signed-in users can view families" ON families;
CREATE POLICY "Signed-in users can view families" ON families
  FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "Public can view families" ON families;
CREATE POLICY "Public can view families" ON families
  FOR SELECT TO anon USING (TRUE);

DROP POLICY IF EXISTS "Admins manage families" ON families;
CREATE POLICY "Admins manage families" ON families
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- family_children
DROP POLICY IF EXISTS "Signed-in users can view family_children" ON family_children;
CREATE POLICY "Signed-in users can view family_children" ON family_children
  FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "Public can view family_children" ON family_children;
CREATE POLICY "Public can view family_children" ON family_children
  FOR SELECT TO anon USING (TRUE);

DROP POLICY IF EXISTS "Admins manage family_children" ON family_children;
CREATE POLICY "Admins manage family_children" ON family_children
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- change_requests
DROP POLICY IF EXISTS "Users see own requests + admins see all" ON change_requests;
CREATE POLICY "Users see own requests + admins see all" ON change_requests
  FOR SELECT TO authenticated USING (requested_by = auth.uid() OR is_admin());

DROP POLICY IF EXISTS "Users can submit change requests" ON change_requests;
CREATE POLICY "Users can submit change requests" ON change_requests
  FOR INSERT TO authenticated WITH CHECK (requested_by = auth.uid() AND status = 'pending');

DROP POLICY IF EXISTS "Admins can review" ON change_requests;
CREATE POLICY "Admins can review" ON change_requests
  FOR UPDATE TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- edit_history
DROP POLICY IF EXISTS "Admins see edit history" ON edit_history;
CREATE POLICY "Admins see edit history" ON edit_history
  FOR SELECT TO authenticated USING (is_admin());

DROP POLICY IF EXISTS "Any signed-in user writes history" ON edit_history;
CREATE POLICY "Any signed-in user writes history" ON edit_history
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

-- ------------------------------------------------------------
-- 5. RPCs
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION import_gedcom(p_persons JSONB, p_families JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  person_id_map JSONB := '{}';
  row JSONB;
  new_id UUID;
  child_idx INT;
  child_temp_id TEXT;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Only admins can import'; END IF;
  FOR row IN SELECT * FROM jsonb_array_elements(p_persons) LOOP
    INSERT INTO persons (given_name, surname, sex, birth_date, birth_place, death_date, death_place, is_living, notes, created_by, updated_by)
    VALUES (
      COALESCE(NULLIF(row->>'given_name',''), 'Unknown'),
      COALESCE(row->>'surname',''),
      COALESCE(row->>'sex','U'),
      row->>'birth_date', row->>'birth_place',
      row->>'death_date', row->>'death_place',
      COALESCE((row->>'is_living')::BOOLEAN, TRUE),
      row->>'notes', auth.uid(), auth.uid()
    ) RETURNING id INTO new_id;
    person_id_map := jsonb_set(person_id_map, ARRAY[row->>'temp_id'], to_jsonb(new_id::text));
  END LOOP;
  FOR row IN SELECT * FROM jsonb_array_elements(p_families) LOOP
    INSERT INTO families (husband_id, wife_id, marriage_date, marriage_place, marriage_status, created_by, updated_by)
    VALUES (
      CASE WHEN row->>'husband_temp_id' <> '' THEN (person_id_map->>(row->>'husband_temp_id'))::UUID ELSE NULL END,
      CASE WHEN row->>'wife_temp_id' <> '' THEN (person_id_map->>(row->>'wife_temp_id'))::UUID ELSE NULL END,
      row->>'marriage_date', row->>'marriage_place', row->>'marriage_status',
      auth.uid(), auth.uid()
    ) RETURNING id INTO new_id;
    IF row ? 'children_temp_ids' THEN
      FOR child_idx IN 0..jsonb_array_length(row->'children_temp_ids')-1 LOOP
        child_temp_id := row->'children_temp_ids'->>child_idx;
        IF person_id_map ? child_temp_id THEN
          INSERT INTO family_children (family_id, child_id, child_order)
          VALUES (new_id, (person_id_map->>child_temp_id)::UUID, child_idx)
          ON CONFLICT DO NOTHING;
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('persons_imported', jsonb_array_length(p_persons), 'families_imported', jsonb_array_length(p_families));
END;
$$;

CREATE OR REPLACE FUNCTION approve_change_request(request_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  req change_requests%ROWTYPE;
  new_person_id UUID;
  v_family_id UUID;
  anchor_id UUID;
  anchor_sex TEXT;
  rel_kind TEXT;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Only admins can approve'; END IF;
  SELECT * INTO req FROM change_requests WHERE id = request_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found or already processed'; END IF;

  IF req.operation = 'claim' AND req.target_type = 'person' THEN
    IF EXISTS (SELECT 1 FROM persons WHERE user_id = req.requested_by AND id <> req.target_id) THEN
      RAISE EXCEPTION 'User already linked to a different person';
    END IF;
    UPDATE persons SET user_id = req.requested_by WHERE id = req.target_id;

  ELSIF req.operation = 'update' AND req.target_type = 'person' THEN
    UPDATE persons SET
      given_name = COALESCE(req.payload->>'given_name', given_name),
      surname = COALESCE(req.payload->>'surname', surname),
      sex = COALESCE(req.payload->>'sex', sex),
      birth_date = COALESCE(req.payload->>'birth_date', birth_date),
      birth_place = COALESCE(req.payload->>'birth_place', birth_place),
      death_date = COALESCE(req.payload->>'death_date', death_date),
      death_place = COALESCE(req.payload->>'death_place', death_place),
      notes = COALESCE(req.payload->>'notes', notes),
      photo_url = COALESCE(req.payload->>'photo_url', photo_url)
    WHERE id = req.target_id;

  ELSIF req.operation = 'delete' AND req.target_type = 'person' THEN
    DELETE FROM persons WHERE id = req.target_id;

  ELSIF req.operation = 'create' AND req.target_type = 'person' THEN
    INSERT INTO persons (given_name, surname, sex, birth_date, birth_place, death_date, death_place, notes, photo_url, created_by, updated_by)
    VALUES (
      req.payload->>'given_name',
      COALESCE(req.payload->>'surname',''),
      COALESCE(req.payload->>'sex','U'),
      req.payload->>'birth_date', req.payload->>'birth_place',
      req.payload->>'death_date', req.payload->>'death_place',
      req.payload->>'notes', req.payload->>'photo_url',
      req.requested_by, req.requested_by
    ) RETURNING id INTO new_person_id;

    IF req.payload ? 'relationship' THEN
      rel_kind := req.payload->'relationship'->>'kind';
      anchor_id := (req.payload->'relationship'->>'anchor_id')::UUID;
      SELECT sex INTO anchor_sex FROM persons WHERE id = anchor_id;

      IF rel_kind = 'spouse' THEN
        INSERT INTO families (husband_id, wife_id, created_by, updated_by)
        VALUES (
          CASE WHEN req.payload->>'sex' = 'M' THEN new_person_id ELSE anchor_id END,
          CASE WHEN req.payload->>'sex' = 'F' THEN new_person_id ELSE anchor_id END,
          req.requested_by, req.requested_by
        );
      ELSIF rel_kind = 'child' THEN
        SELECT id INTO v_family_id FROM families WHERE husband_id = anchor_id OR wife_id = anchor_id LIMIT 1;
        IF v_family_id IS NULL THEN
          INSERT INTO families (husband_id, wife_id, created_by, updated_by)
          VALUES (
            CASE WHEN anchor_sex = 'M' THEN anchor_id ELSE NULL END,
            CASE WHEN anchor_sex = 'F' THEN anchor_id ELSE NULL END,
            req.requested_by, req.requested_by
          ) RETURNING id INTO v_family_id;
        END IF;
        INSERT INTO family_children (family_id, child_id) VALUES (v_family_id, new_person_id) ON CONFLICT DO NOTHING;
      ELSIF rel_kind = 'parent' THEN
        SELECT fc.family_id INTO v_family_id FROM family_children fc WHERE child_id = anchor_id LIMIT 1;
        IF v_family_id IS NULL THEN
          INSERT INTO families (husband_id, wife_id, created_by, updated_by)
          VALUES (
            CASE WHEN req.payload->>'sex' = 'M' THEN new_person_id ELSE NULL END,
            CASE WHEN req.payload->>'sex' = 'F' THEN new_person_id ELSE NULL END,
            req.requested_by, req.requested_by
          ) RETURNING id INTO v_family_id;
          INSERT INTO family_children (family_id, child_id) VALUES (v_family_id, anchor_id);
        ELSE
          IF req.payload->>'sex' = 'M' THEN
            UPDATE families SET husband_id = new_person_id WHERE id = v_family_id AND husband_id IS NULL;
          ELSIF req.payload->>'sex' = 'F' THEN
            UPDATE families SET wife_id = new_person_id WHERE id = v_family_id AND wife_id IS NULL;
          END IF;
        END IF;
      ELSIF rel_kind = 'sibling' THEN
        SELECT fc.family_id INTO v_family_id FROM family_children fc WHERE child_id = anchor_id LIMIT 1;
        IF v_family_id IS NOT NULL THEN
          INSERT INTO family_children (family_id, child_id) VALUES (v_family_id, new_person_id) ON CONFLICT DO NOTHING;
        END IF;
      END IF;
    END IF;
  END IF;

  UPDATE change_requests SET status = 'approved', reviewed_by = auth.uid(), reviewed_at = NOW() WHERE id = request_id;
  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION decline_change_request(request_id UUID, reason TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'Only admins can decline'; END IF;
  UPDATE change_requests SET status = 'declined', reviewed_by = auth.uid(), reviewed_at = NOW(), decline_reason = reason
  WHERE id = request_id AND status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found or already processed'; END IF;
  RETURN jsonb_build_object('success', true);
END;
$$;

GRANT EXECUTE ON FUNCTION get_my_person_id() TO authenticated;
GRANT EXECUTE ON FUNCTION get_editable_person_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION import_gedcom(JSONB, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION approve_change_request(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION decline_change_request(UUID, TEXT) TO authenticated;

-- ------------------------------------------------------------
-- 6. PHOTO STORAGE
-- ------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public) VALUES ('photos', 'photos', TRUE)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Signed-in users upload photos" ON storage.objects;
CREATE POLICY "Signed-in users upload photos" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'photos');

DROP POLICY IF EXISTS "Owners and admins replace photos" ON storage.objects;
CREATE POLICY "Owners and admins replace photos" ON storage.objects
  FOR UPDATE TO authenticated USING (bucket_id = 'photos' AND (owner = auth.uid() OR public.is_admin()));

DROP POLICY IF EXISTS "Owners and admins read photo rows" ON storage.objects;
CREATE POLICY "Owners and admins read photo rows" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'photos' AND (owner = auth.uid() OR public.is_admin()));

-- ------------------------------------------------------------
-- 7. DATA API PERMISSIONS (required on new Supabase projects)
-- Row Level Security policies above still control the rows.
-- ------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT ON public.user_roles, public.persons, public.families, public.family_children, public.change_requests, public.edit_history TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_roles, public.persons, public.families, public.family_children, public.change_requests, public.edit_history TO authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated, service_role;

-- Admin-only direct parent linking. Normal users link existing parents through save_family.
CREATE OR REPLACE FUNCTION public.link_my_parents(p_father UUID, p_mother UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me UUID; fam UUID;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only admins can make direct family changes';
  END IF;
  SELECT id INTO me FROM persons WHERE user_id = auth.uid() LIMIT 1;
  IF me IS NULL THEN RAISE EXCEPTION 'Add yourself to the tree first'; END IF;
  IF p_father IS NULL AND p_mother IS NULL THEN RAISE EXCEPTION 'Choose a father or mother'; END IF;
  IF EXISTS (SELECT 1 FROM family_children WHERE child_id = me) THEN
    RAISE EXCEPTION 'Your parents are already set. Ask an admin to change them';
  END IF;
  IF EXISTS (
    WITH RECURSIVE d(id) AS (
      SELECT me
      UNION
      SELECT fc.child_id FROM d
      JOIN families f ON d.id IN (f.husband_id, f.wife_id)
      JOIN family_children fc ON fc.family_id = f.id
    )
    SELECT 1 FROM d WHERE id IN (p_father, p_mother)
  ) OR EXISTS (
    SELECT 1 FROM families f WHERE me IN (f.husband_id, f.wife_id)
      AND (f.husband_id IN (p_father, p_mother) OR f.wife_id IN (p_father, p_mother))
  ) THEN RAISE EXCEPTION 'You, your spouse or your descendant cannot be your parent'; END IF;

  SELECT id INTO fam FROM families
   WHERE (p_father IS NULL OR husband_id = p_father) AND (p_mother IS NULL OR wife_id = p_mother)
   ORDER BY (husband_id IS NOT DISTINCT FROM p_father AND wife_id IS NOT DISTINCT FROM p_mother) DESC
   LIMIT 1;
  IF fam IS NULL THEN
    INSERT INTO families (husband_id, wife_id) VALUES (p_father, p_mother) RETURNING id INTO fam;
  END IF;
  INSERT INTO family_children (family_id, child_id, child_order)
  VALUES (fam, me, (SELECT COALESCE(MAX(child_order), 0) + 1 FROM family_children WHERE family_id = fam));
END $$;
REVOKE ALL ON FUNCTION public.link_my_parents(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_my_parents(UUID, UUID) TO authenticated;

-- Lets a signed-in user link their account to an existing, unclaimed, living person (no approval)
CREATE OR REPLACE FUNCTION public.prevent_user_id_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() AND OLD.user_id IS DISTINCT FROM NEW.user_id
     AND NOT (OLD.user_id IS NULL AND NEW.user_id = auth.uid()
              AND COALESCE(current_setting('app.claiming', true), '') = 'on') THEN
    RAISE EXCEPTION 'Only admins can change person ownership';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.claim_person(p_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  IF EXISTS (SELECT 1 FROM persons WHERE user_id = auth.uid()) THEN RAISE EXCEPTION 'Your account is already linked'; END IF;
  PERFORM set_config('app.claiming', 'on', true);
  UPDATE persons SET user_id = auth.uid() WHERE id = p_id AND user_id IS NULL AND is_living;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is already linked or cannot be claimed'; END IF;
  PERFORM set_config('app.claiming', 'off', true);
END $$;
REVOKE ALL ON FUNCTION public.claim_person(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_person(UUID) TO authenticated;

-- Import is for the super admin only
DO $do$
DECLARE def TEXT := pg_get_functiondef('public.import_gedcom(jsonb,jsonb)'::regprocedure);
BEGIN
  IF position('NOT is_admin()' IN def) > 0 THEN
    EXECUTE replace(def, 'NOT is_admin()', 'NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = ''super_admin'')');
  END IF;
END $do$;

CREATE OR REPLACE FUNCTION public.enforce_self_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() AND COALESCE(current_setting('app.family', true), '') <> 'on'
     AND (NEW.user_id IS NULL OR NEW.user_id <> auth.uid()) THEN
    RAISE EXCEPTION 'Users can only add persons linked to themselves. Admin required for others.';
  END IF;
  RETURN NEW;
END $$;

-- Parents, husband/wife and children for one person: own record, or any record for admins
CREATE OR REPLACE FUNCTION public.save_family(p_person UUID, p_father UUID, p_mother UUID,
  p_spouse UUID, p_spouse_name TEXT, p_children JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me persons%ROWTYPE; fam UUID; sp UUID := p_spouse; sp_sex TEXT; as_wife BOOLEAN; kid JSONB; kid_id UUID;
BEGIN
  SELECT * INTO me FROM persons WHERE id = p_person;
  IF me.id IS NULL OR NOT (is_admin() OR COALESCE(me.user_id = auth.uid(), false)) THEN
    RAISE EXCEPTION 'You can only change your own family';
  END IF;
  PERFORM set_config('app.family', 'on', true);

  IF p_father IS NOT NULL OR p_mother IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM family_children WHERE child_id = me.id) THEN RAISE EXCEPTION 'Parents are already set'; END IF;
    IF EXISTS (
      WITH RECURSIVE d(id) AS (SELECT me.id UNION
        SELECT fc.child_id FROM d JOIN families f ON d.id IN (f.husband_id, f.wife_id)
        JOIN family_children fc ON fc.family_id = f.id)
      SELECT 1 FROM d WHERE id IN (p_father, p_mother)
    ) THEN RAISE EXCEPTION 'You or your descendant cannot be your parent'; END IF;
    SELECT id INTO fam FROM families
     WHERE (p_father IS NULL OR husband_id = p_father) AND (p_mother IS NULL OR wife_id = p_mother)
     ORDER BY (husband_id IS NOT DISTINCT FROM p_father AND wife_id IS NOT DISTINCT FROM p_mother) DESC LIMIT 1;
    IF fam IS NULL THEN INSERT INTO families (husband_id, wife_id) VALUES (p_father, p_mother) RETURNING id INTO fam; END IF;
    INSERT INTO family_children (family_id, child_id, child_order)
    VALUES (fam, me.id, (SELECT COALESCE(MAX(child_order), 0) + 1 FROM family_children WHERE family_id = fam));
  END IF;

  IF sp IS NOT NULL THEN SELECT sex INTO sp_sex FROM persons WHERE id = sp; END IF;
  as_wife := me.sex = 'F' OR (me.sex = 'U' AND COALESCE(sp_sex, '') = 'M');
  fam := NULL;

  IF sp IS NULL AND COALESCE(trim(p_spouse_name), '') <> '' THEN
    INSERT INTO persons (given_name, surname, sex, created_by)
    VALUES (trim(p_spouse_name), '', CASE me.sex WHEN 'M' THEN 'F' WHEN 'F' THEN 'M' ELSE 'U' END, auth.uid())
    RETURNING id INTO sp;
  ELSIF sp IS NOT NULL THEN
    IF sp = me.id OR EXISTS (
      SELECT 1 FROM family_children c JOIN families f ON f.id = c.family_id
      WHERE (c.child_id = me.id AND (sp IN (f.husband_id, f.wife_id)
              OR sp IN (SELECT child_id FROM family_children WHERE family_id = f.id)))
         OR (c.child_id = sp AND me.id IN (f.husband_id, f.wife_id))
    ) THEN RAISE EXCEPTION 'A parent, child, brother or sister cannot be the husband or wife'; END IF;
    SELECT id INTO fam FROM families
     WHERE (husband_id = me.id AND wife_id = sp) OR (husband_id = sp AND wife_id = me.id) LIMIT 1;
  END IF;

  IF sp IS NOT NULL AND fam IS NULL THEN
    INSERT INTO families (husband_id, wife_id)
    VALUES (CASE WHEN as_wife THEN sp ELSE me.id END, CASE WHEN as_wife THEN me.id ELSE sp END)
    RETURNING id INTO fam;
  END IF;

  IF jsonb_array_length(COALESCE(p_children, '[]'::jsonb)) > 0 THEN
    IF fam IS NULL THEN SELECT id INTO fam FROM families WHERE me.id IN (husband_id, wife_id) LIMIT 1; END IF;
    IF fam IS NULL THEN
      INSERT INTO families (husband_id, wife_id)
      VALUES (CASE WHEN as_wife THEN NULL ELSE me.id END, CASE WHEN as_wife THEN me.id END) RETURNING id INTO fam;
    END IF;
    FOR kid IN SELECT * FROM jsonb_array_elements(p_children) LOOP
      CONTINUE WHEN COALESCE(trim(kid->>'name'), '') = '';
      INSERT INTO persons (given_name, surname, sex, birth_date, created_by)
      VALUES (trim(kid->>'name'), '', COALESCE(kid->>'sex', 'U'), NULLIF(kid->>'birth_date', ''), auth.uid())
      RETURNING id INTO kid_id;
      INSERT INTO family_children (family_id, child_id, child_order)
      VALUES (fam, kid_id, (SELECT COALESCE(MAX(child_order), 0) + 1 FROM family_children WHERE family_id = fam));
    END LOOP;
  END IF;
  PERFORM set_config('app.family', 'off', true);
END $$;
REVOKE ALL ON FUNCTION public.save_family(UUID, UUID, UUID, UUID, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_family(UUID, UUID, UUID, UUID, TEXT, JSONB) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_family(p_person UUID, p_father UUID, p_mother UUID,
  p_spouse UUID, p_spouse_name TEXT, p_children JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me persons%ROWTYPE; fam UUID; sp UUID := p_spouse; sp_sex TEXT; as_wife BOOLEAN; kid JSONB; kid_id UUID; old families%ROWTYPE; fa UUID; mo UUID;
BEGIN
  SELECT * INTO me FROM persons WHERE id = p_person;
  IF me.id IS NULL OR NOT (is_admin() OR COALESCE(me.user_id = auth.uid(), false)) THEN
    RAISE EXCEPTION 'You can only change your own family';
  END IF;
  PERFORM set_config('app.family', 'on', true);

  IF p_father IS NOT NULL OR p_mother IS NOT NULL THEN
    SELECT f.* INTO old FROM families f JOIN family_children c ON c.family_id = f.id WHERE c.child_id = me.id LIMIT 1;
    IF old.husband_id IS NOT NULL AND old.wife_id IS NOT NULL THEN RAISE EXCEPTION 'Both parents are already set'; END IF;
    fa := COALESCE(old.husband_id, p_father);
    mo := COALESCE(old.wife_id, p_mother);
    IF EXISTS (
      WITH RECURSIVE d(id) AS (SELECT me.id UNION
        SELECT fc.child_id FROM d JOIN families f ON d.id IN (f.husband_id, f.wife_id)
        JOIN family_children fc ON fc.family_id = f.id)
      SELECT 1 FROM d WHERE id IN (p_father, p_mother)
    ) THEN RAISE EXCEPTION 'You or your descendant cannot be your parent'; END IF;
    IF old.id IS NULL THEN
      SELECT id INTO fam FROM families
       WHERE (fa IS NULL OR husband_id = fa) AND (mo IS NULL OR wife_id = mo)
       ORDER BY (husband_id IS NOT DISTINCT FROM fa AND wife_id IS NOT DISTINCT FROM mo) DESC LIMIT 1;
    ELSE
      SELECT id INTO fam FROM families WHERE husband_id IS NOT DISTINCT FROM fa AND wife_id IS NOT DISTINCT FROM mo LIMIT 1;
    END IF;
    IF fam IS NULL THEN INSERT INTO families (husband_id, wife_id) VALUES (fa, mo) RETURNING id INTO fam; END IF;
    IF old.id IS DISTINCT FROM fam THEN
      DELETE FROM family_children WHERE child_id = me.id;
      INSERT INTO family_children (family_id, child_id, child_order)
      VALUES (fam, me.id, (SELECT COALESCE(MAX(child_order), 0) + 1 FROM family_children WHERE family_id = fam));
      DELETE FROM families f WHERE f.id = old.id AND (f.husband_id IS NULL OR f.wife_id IS NULL)
        AND NOT EXISTS (SELECT 1 FROM family_children WHERE family_id = f.id);
    END IF;
  END IF;

  IF sp IS NOT NULL THEN SELECT sex INTO sp_sex FROM persons WHERE id = sp; END IF;
  as_wife := me.sex = 'F' OR (me.sex = 'U' AND COALESCE(sp_sex, '') = 'M');
  fam := NULL;

  IF sp IS NULL AND COALESCE(trim(p_spouse_name), '') <> '' THEN
    INSERT INTO persons (given_name, surname, sex, created_by)
    VALUES (trim(p_spouse_name), '', CASE me.sex WHEN 'M' THEN 'F' WHEN 'F' THEN 'M' ELSE 'U' END, auth.uid())
    RETURNING id INTO sp;
  ELSIF sp IS NOT NULL THEN
    IF sp = me.id OR EXISTS (
      SELECT 1 FROM family_children c JOIN families f ON f.id = c.family_id
      WHERE (c.child_id = me.id AND (sp IN (f.husband_id, f.wife_id)
              OR sp IN (SELECT child_id FROM family_children WHERE family_id = f.id)))
         OR (c.child_id = sp AND me.id IN (f.husband_id, f.wife_id))
    ) THEN RAISE EXCEPTION 'A parent, child, brother or sister cannot be the husband or wife'; END IF;
    SELECT id INTO fam FROM families
     WHERE (husband_id = me.id AND wife_id = sp) OR (husband_id = sp AND wife_id = me.id) LIMIT 1;
  END IF;

  IF sp IS NOT NULL AND fam IS NULL THEN
    INSERT INTO families (husband_id, wife_id)
    VALUES (CASE WHEN as_wife THEN sp ELSE me.id END, CASE WHEN as_wife THEN me.id ELSE sp END)
    RETURNING id INTO fam;
  END IF;

  IF jsonb_array_length(COALESCE(p_children, '[]'::jsonb)) > 0 THEN
    IF fam IS NULL THEN SELECT id INTO fam FROM families WHERE me.id IN (husband_id, wife_id) LIMIT 1; END IF;
    IF fam IS NULL THEN
      INSERT INTO families (husband_id, wife_id)
      VALUES (CASE WHEN as_wife THEN NULL ELSE me.id END, CASE WHEN as_wife THEN me.id END) RETURNING id INTO fam;
    END IF;
    FOR kid IN SELECT * FROM jsonb_array_elements(p_children) LOOP
      CONTINUE WHEN COALESCE(trim(kid->>'name'), '') = '';
      INSERT INTO persons (given_name, surname, sex, birth_date, created_by)
      VALUES (trim(kid->>'name'), '', COALESCE(kid->>'sex', 'U'), NULLIF(kid->>'birth_date', ''), auth.uid())
      RETURNING id INTO kid_id;
      INSERT INTO family_children (family_id, child_id, child_order)
      VALUES (fam, kid_id, (SELECT COALESCE(MAX(child_order), 0) + 1 FROM family_children WHERE family_id = fam));
    END LOOP;
  END IF;
  PERFORM set_config('app.family', 'off', true);
END $$;
REVOKE ALL ON FUNCTION public.save_family(UUID, UUID, UUID, UUID, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_family(UUID, UUID, UUID, UUID, TEXT, JSONB) TO authenticated;

-- Admins and the super admin see every registered user; everyone else sees only who the admins are
CREATE OR REPLACE FUNCTION public.list_users()
RETURNS TABLE (user_id UUID, name TEXT, email TEXT, role TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT x.user_id, x.name, x.email, x.role FROM (
    SELECT u.id AS user_id,
      COALESCE(NULLIF(trim(concat_ws(' ', p.given_name, p.surname)), ''), split_part(u.email::text, '@', 1)) AS name,
      u.email::text AS email, COALESCE(r.role::text, 'user') AS role
    FROM auth.users u
    LEFT JOIN user_roles r ON r.user_id = u.id
    LEFT JOIN LATERAL (SELECT given_name, surname FROM persons WHERE persons.user_id = u.id LIMIT 1) p ON TRUE
  ) x
  WHERE auth.uid() IS NOT NULL AND (is_admin() OR x.role IN ('admin', 'super_admin'))
  ORDER BY CASE x.role WHEN 'super_admin' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, lower(x.name), x.email
$$;

CREATE OR REPLACE FUNCTION public.set_user_role(p_user UUID, p_role TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
END $$;
REVOKE ALL ON FUNCTION public.list_users() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_user_role(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_users() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_user_role(UUID, TEXT) TO authenticated;

-- ===== test-report-fixes =====
-- 1. Reject impossible dates (checked only when a date is added or changed)
CREATE OR REPLACE FUNCTION public.gedcom_date(t TEXT)
RETURNS DATE LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE m TEXT[]; mon INT;
BEGIN
  m := regexp_match(upper(coalesce(t, '')), '(?:(\d{1,2}) )?(?:([A-Z]{3}) )?(\d{4})');
  IF m IS NULL THEN RETURN NULL; END IF;
  mon := COALESCE((strpos('JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC', m[2]) + 2) / 3, 1);
  RETURN make_date(m[3]::int, GREATEST(mon, 1), COALESCE(m[1]::int, 1));
EXCEPTION WHEN others THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.check_person_dates()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF gedcom_date(NEW.birth_date) > current_date THEN RAISE EXCEPTION 'Birth date cannot be in the future'; END IF;
  IF gedcom_date(NEW.death_date) > current_date THEN RAISE EXCEPTION 'Death date cannot be in the future'; END IF;
  IF extract(year FROM gedcom_date(NEW.death_date)) < extract(year FROM gedcom_date(NEW.birth_date))
     OR (NEW.birth_date ~ '^\d{1,2} ' AND NEW.death_date ~ '^\d{1,2} ' AND gedcom_date(NEW.death_date) < gedcom_date(NEW.birth_date)) THEN RAISE EXCEPTION 'Death date cannot be before birth date'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_check_person_dates ON public.persons;
CREATE TRIGGER trg_check_person_dates BEFORE INSERT OR UPDATE OF birth_date, death_date ON public.persons
  FOR EACH ROW EXECUTE FUNCTION public.check_person_dates();

-- 2. Remove family records left empty when people are deleted
CREATE OR REPLACE FUNCTION public.clean_empty_families()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM families f WHERE (f.husband_id IS NULL OR f.wife_id IS NULL)
    AND NOT EXISTS (SELECT 1 FROM family_children c WHERE c.family_id = f.id);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_clean_empty_families ON public.persons;
CREATE TRIGGER trg_clean_empty_families AFTER DELETE ON public.persons
  FOR EACH STATEMENT EXECUTE FUNCTION public.clean_empty_families();

-- 3. One-time cleanup of records already left behind (removes no people)
DELETE FROM public.families f WHERE (f.husband_id IS NULL OR f.wife_id IS NULL)
  AND NOT EXISTS (SELECT 1 FROM public.family_children c WHERE c.family_id = f.id);

-- ===== create-parent =====
-- Creates a missing father or mother by name: own record, or any record for admins
CREATE OR REPLACE FUNCTION public.create_parent(p_person UUID, p_name TEXT, p_sex TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_id UUID;
BEGIN
  IF NOT (is_admin() OR EXISTS (SELECT 1 FROM persons WHERE id = p_person AND user_id = auth.uid())) THEN
    RAISE EXCEPTION 'You can only change your own family';
  END IF;
  IF COALESCE(trim(p_name), '') = '' OR p_sex NOT IN ('M', 'F') THEN RAISE EXCEPTION 'Name is required'; END IF;
  IF EXISTS (SELECT 1 FROM family_children c JOIN families f ON f.id = c.family_id WHERE c.child_id = p_person
             AND CASE WHEN p_sex = 'M' THEN f.husband_id ELSE f.wife_id END IS NOT NULL) THEN
    RAISE EXCEPTION 'That parent is already set';
  END IF;
  PERFORM set_config('app.family', 'on', true);
  INSERT INTO persons (given_name, surname, sex, created_by) VALUES (trim(p_name), '', p_sex, auth.uid()) RETURNING id INTO new_id;
  PERFORM set_config('app.family', 'off', true);
  RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.create_parent(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_parent(UUID, TEXT, TEXT) TO authenticated;
NOTIFY pgrst, 'reload schema';

-- ===== unlink =====
-- Preserve both parents' links to their children when spouses are unlinked.
-- The couple relationship is removed, but each child remains linked to both
-- parent records through separate single-parent family rows.
CREATE OR REPLACE FUNCTION public.unlink_relative(p_person UUID, p_other UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  fam RECORD;
  child RECORD;
  removed_is_husband BOOLEAN;
  new_family UUID;
  spouse_found BOOLEAN := false;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;

  IF p_person IS NULL OR p_other IS NULL OR p_person = p_other THEN
    RAISE EXCEPTION 'Invalid people selected';
  END IF;

  -- Lock and process every matching couple row (legacy data may contain duplicates).
  FOR fam IN
    SELECT f.id, f.husband_id, f.wife_id
    FROM public.families f
    WHERE (f.husband_id = p_person AND f.wife_id = p_other)
       OR (f.husband_id = p_other AND f.wife_id = p_person)
    FOR UPDATE
  LOOP
    spouse_found := true;
    removed_is_husband := fam.husband_id = p_other;

    -- Keep the person whose profile is open attached to the original family.
    UPDATE public.families
       SET husband_id = CASE WHEN husband_id = p_other THEN NULL ELSE husband_id END,
           wife_id = CASE WHEN wife_id = p_other THEN NULL ELSE wife_id END,
           updated_by = auth.uid()
     WHERE id = fam.id;

    -- Preserve the removed spouse's parent relationship to every child.
    FOR child IN
      SELECT fc.child_id, fc.child_order
      FROM public.family_children fc
      WHERE fc.family_id = fam.id
    LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM public.family_children existing_child
        JOIN public.families existing_family ON existing_family.id = existing_child.family_id
        WHERE existing_child.child_id = child.child_id
          AND (existing_family.husband_id = p_other OR existing_family.wife_id = p_other)
      ) THEN
        INSERT INTO public.families(husband_id, wife_id, created_by, updated_by)
        VALUES (
          CASE WHEN removed_is_husband THEN p_other ELSE NULL END,
          CASE WHEN removed_is_husband THEN NULL ELSE p_other END,
          auth.uid(), auth.uid()
        )
        RETURNING id INTO new_family;

        INSERT INTO public.family_children(family_id, child_id, child_order)
        VALUES (new_family, child.child_id, child.child_order);
      END IF;
    END LOOP;

    -- A spouse-only family has no remaining relationship after unlinking.
    DELETE FROM public.families f
    WHERE f.id = fam.id
      AND f.husband_id IS NULL
      AND f.wife_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.family_children fc WHERE fc.family_id = f.id
      );
  END LOOP;

  -- Child unlinking remains a separate operation and removes only that child's
  -- membership from the family shared with the profile owner.
  IF NOT spouse_found THEN
    -- Remove only the selected child's membership from each family shared
    -- with the profile owner. Clean up only family rows made empty by this
    -- specific unlink; never sweep unrelated single-parent family rows.
    FOR fam IN
      SELECT f.id
      FROM public.families f
      JOIN public.family_children fc ON fc.family_id = f.id
      WHERE p_person IN (f.husband_id, f.wife_id)
        AND fc.child_id = p_other
      FOR UPDATE OF f
    LOOP
      DELETE FROM public.family_children
      WHERE family_id = fam.id AND child_id = p_other;

      DELETE FROM public.families f
      WHERE f.id = fam.id
        AND (f.husband_id IS NULL OR f.wife_id IS NULL)
        AND NOT EXISTS (
          SELECT 1 FROM public.family_children fc WHERE fc.family_id = f.id
        );
    END LOOP;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.unlink_relative(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unlink_relative(UUID, UUID) TO authenticated;
NOTIFY pgrst, 'reload schema';

-- ===== tamil-names =====
ALTER TABLE public.persons ADD COLUMN IF NOT EXISTS given_name_ta TEXT;
ALTER TABLE public.persons ADD COLUMN IF NOT EXISTS surname_ta TEXT;
NOTIFY pgrst, 'reload schema';

-- ===== tamil-alias =====
ALTER TABLE public.persons ADD COLUMN IF NOT EXISTS given_name_ta TEXT;
ALTER TABLE public.persons ADD COLUMN IF NOT EXISTS surname_ta TEXT;

-- Any signed-in user can set the Tamil name of any person; nothing else can be changed through this
CREATE OR REPLACE FUNCTION public.set_tamil_name(p_id UUID, p_given TEXT, p_surname TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  UPDATE persons SET given_name_ta = NULLIF(left(trim(p_given), 100), ''),
                     surname_ta = NULLIF(left(trim(p_surname), 100), '')
   WHERE id = p_id;
END $$;
REVOKE ALL ON FUNCTION public.set_tamil_name(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_tamil_name(UUID, TEXT, TEXT) TO authenticated;
NOTIFY pgrst, 'reload schema';

-- ===== tamil-words =====
CREATE TABLE IF NOT EXISTS public.name_words (en TEXT PRIMARY KEY, ta TEXT NOT NULL);
ALTER TABLE public.name_words ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone reads spellings" ON public.name_words;
CREATE POLICY "Anyone reads spellings" ON public.name_words FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admins manage spellings" ON public.name_words;
CREATE POLICY "Admins manage spellings" ON public.name_words FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
GRANT SELECT ON public.name_words TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.name_words TO authenticated;
NOTIFY pgrst, 'reload schema';

-- ===== family-edit =====
-- Husband / wife and children of the signed-in person who have no login of their own
CREATE OR REPLACE FUNCTION public.my_family_ids()
RETURNS SETOF UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (SELECT id FROM persons WHERE user_id = auth.uid()),
  fam AS (SELECT f.* FROM families f, me WHERE f.husband_id = me.id OR f.wife_id = me.id),
  rel AS (
    SELECT husband_id AS id FROM fam UNION SELECT wife_id FROM fam
    UNION SELECT c.child_id FROM family_children c JOIN fam ON fam.id = c.family_id
  )
  SELECT p.id FROM rel JOIN persons p ON p.id = rel.id WHERE p.user_id IS NULL
$$;
GRANT EXECUTE ON FUNCTION public.my_family_ids() TO anon, authenticated;

DROP POLICY IF EXISTS "Users edit own spouse and children" ON public.persons;
CREATE POLICY "Users edit own spouse and children" ON public.persons FOR UPDATE TO authenticated
  USING (user_id IS NULL AND id IN (SELECT public.my_family_ids()))
  WITH CHECK (user_id IS NULL AND id IN (SELECT public.my_family_ids()));

CREATE OR REPLACE FUNCTION public.set_marriage_date(p_person UUID, p_spouse UUID, p_spouse_name TEXT, p_date TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE fam UUID;
BEGIN
  IF NOT (is_admin() OR EXISTS (SELECT 1 FROM persons WHERE id = p_person AND user_id = auth.uid())) THEN
    RAISE EXCEPTION 'You can only change your own marriage';
  END IF;
  SELECT f.id INTO fam FROM families f
    JOIN persons s ON s.id = CASE WHEN f.husband_id = p_person THEN f.wife_id ELSE f.husband_id END
   WHERE p_person IN (f.husband_id, f.wife_id)
     AND (s.id = p_spouse OR (p_spouse IS NULL AND lower(s.given_name) = lower(trim(p_spouse_name))))
   ORDER BY f.created_at DESC LIMIT 1;
  IF fam IS NULL THEN RAISE EXCEPTION 'Marriage not found'; END IF;
  UPDATE families SET marriage_date = NULLIF(p_date, '') WHERE id = fam;
END $$;
REVOKE ALL ON FUNCTION public.set_marriage_date(UUID, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_marriage_date(UUID, UUID, TEXT, TEXT) TO authenticated;
NOTIFY pgrst, 'reload schema';

-- ===== spouse-order =====
ALTER TABLE public.families ADD COLUMN IF NOT EXISTS spouse_order INT;

CREATE OR REPLACE FUNCTION public.set_spouse_order(p_person UUID, p_families UUID[])
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (is_admin() OR EXISTS (SELECT 1 FROM persons WHERE id = p_person AND user_id = auth.uid())) THEN
    RAISE EXCEPTION 'You can only change your own family';
  END IF;
  UPDATE families SET spouse_order = array_position(p_families, id)
   WHERE id = ANY(p_families) AND p_person IN (husband_id, wife_id);
END $$;
REVOKE ALL ON FUNCTION public.set_spouse_order(UUID, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_spouse_order(UUID, UUID[]) TO authenticated;
NOTIFY pgrst, 'reload schema';

-- ===== child-order =====
ALTER TABLE public.family_children ADD COLUMN IF NOT EXISTS sort_order INT;

CREATE OR REPLACE FUNCTION public.set_child_order(p_person UUID, p_children UUID[])
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (is_admin() OR EXISTS (SELECT 1 FROM persons WHERE id = p_person AND user_id = auth.uid())) THEN
    RAISE EXCEPTION 'You can only change your own family';
  END IF;
  UPDATE family_children c SET sort_order = array_position(p_children, c.child_id)
   WHERE c.child_id = ANY(p_children)
     AND c.family_id IN (SELECT id FROM families WHERE p_person IN (husband_id, wife_id));
END $$;
REVOKE ALL ON FUNCTION public.set_child_order(UUID, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_child_order(UUID, UUID[]) TO authenticated;
NOTIFY pgrst, 'reload schema';

-- ===== capital-names =====
-- Capital first letter for every word and initial in a name; other letters stay as typed
CREATE OR REPLACE FUNCTION public.cap_name(t TEXT)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE r TEXT := ''; c TEXT; start BOOLEAN := TRUE;
BEGIN
  IF t IS NULL THEN RETURN NULL; END IF;
  FOREACH c IN ARRAY regexp_split_to_array(t, '') LOOP
    r := r || CASE WHEN start THEN upper(c) ELSE c END;
    start := c IN (' ', '.', '-', '(', '/');
  END LOOP;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.cap_person_names()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.given_name := public.cap_name(trim(NEW.given_name));
  NEW.surname := public.cap_name(trim(NEW.surname));
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_cap_person_names ON public.persons;
CREATE TRIGGER trg_cap_person_names
  BEFORE INSERT OR UPDATE OF given_name, surname ON public.persons
  FOR EACH ROW EXECUTE FUNCTION public.cap_person_names();

-- fix names already saved
UPDATE public.persons SET given_name = given_name, surname = surname;

-- =====================================================================
-- SUPER ADMIN ACCOUNT  (login name: admin)
-- No password is stored in this file.
--  1. Run this whole file.
--  2. Supabase > Authentication > Users > Add user > Create new user
--     E-mail: admin@family-tree.local   Password: your own
--     Tick "Auto Confirm User".
--  3. Run this file again (or only the last INSERT below).
-- =====================================================================
-- New sign-ups are always ordinary users, so a stranger cannot become super admin by signing up first
CREATE OR REPLACE FUNCTION public.auto_promote_first_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO user_roles (user_id, role) VALUES (NEW.id, 'user')
  ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END $$;

INSERT INTO public.user_roles (user_id, role)
SELECT id, 'super_admin' FROM auth.users WHERE lower(email) = 'admin@family-tree.local'
ON CONFLICT (user_id) DO UPDATE SET role = 'super_admin';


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


-- ===== reject future person dates =====
-- Enforce the India-local future-date rule at the database boundary.
CREATE OR REPLACE FUNCTION public.person_date_is_future(p_value TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v TEXT := upper(btrim(coalesce(p_value, '')));
  m TEXT[];
  parsed_date DATE;
  month_no INTEGER;
BEGIN
  IF v = '' THEN RETURN false; END IF;
  IF v ~ '^\d{4}-\d{2}-\d{2}$' THEN
    parsed_date := v::date;
  ELSIF v ~ '^\d{1,2} (JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) \d{4}$' THEN
    m := regexp_match(v, '^(\d{1,2}) (JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) (\d{4})$');
    month_no := CASE m[2] WHEN 'JAN' THEN 1 WHEN 'FEB' THEN 2 WHEN 'MAR' THEN 3 WHEN 'APR' THEN 4 WHEN 'MAY' THEN 5 WHEN 'JUN' THEN 6 WHEN 'JUL' THEN 7 WHEN 'AUG' THEN 8 WHEN 'SEP' THEN 9 WHEN 'OCT' THEN 10 WHEN 'NOV' THEN 11 WHEN 'DEC' THEN 12 END;
    parsed_date := make_date(m[3]::INTEGER, month_no, m[1]::INTEGER);
  ELSIF v ~ '^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) \d{4}$' THEN
    m := regexp_match(v, '^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) (\d{4})$');
    month_no := CASE m[1] WHEN 'JAN' THEN 1 WHEN 'FEB' THEN 2 WHEN 'MAR' THEN 3 WHEN 'APR' THEN 4 WHEN 'MAY' THEN 5 WHEN 'JUN' THEN 6 WHEN 'JUL' THEN 7 WHEN 'AUG' THEN 8 WHEN 'SEP' THEN 9 WHEN 'OCT' THEN 10 WHEN 'NOV' THEN 11 WHEN 'DEC' THEN 12 END;
    parsed_date := make_date(m[2]::INTEGER, month_no, 1);
  ELSIF v ~ '^\d{4}$' THEN
    parsed_date := make_date(v::INTEGER, 1, 1);
  ELSE RETURN false;
  END IF;
  RETURN parsed_date > (now() AT TIME ZONE 'Asia/Kolkata')::DATE;
EXCEPTION WHEN others THEN RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_future_person_dates()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF public.person_date_is_future(NEW.birth_date) THEN RAISE EXCEPTION 'Birth date cannot be in the future'; END IF;
  IF public.person_date_is_future(NEW.death_date) THEN RAISE EXCEPTION 'Death date cannot be in the future'; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS persons_reject_future_dates ON public.persons;
CREATE TRIGGER persons_reject_future_dates
BEFORE INSERT OR UPDATE OF birth_date, death_date ON public.persons
FOR EACH ROW EXECUTE FUNCTION public.reject_future_person_dates();
REVOKE ALL ON FUNCTION public.person_date_is_future(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.person_date_is_future(TEXT) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.reject_future_person_dates() FROM PUBLIC, anon, authenticated;
