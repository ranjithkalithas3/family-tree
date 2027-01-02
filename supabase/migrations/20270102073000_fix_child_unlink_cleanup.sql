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
