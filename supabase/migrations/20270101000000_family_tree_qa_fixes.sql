-- Family Tree QA report fixes (2027-01-01)
-- Preserve all internal whitespace in names and allow unrelated family edits
-- when the person's two parent links are already complete.

CREATE OR REPLACE FUNCTION public.cap_name(t text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $function$
DECLARE
  result text := '';
  ch text;
  i integer;
  capitalize_next boolean := true;
BEGIN
  IF t IS NULL THEN
    RETURN NULL;
  END IF;

  -- Work character-by-character. Whitespace is copied exactly; only the
  -- first character and characters after name separators are capitalized.
  FOR i IN 1..char_length(t) LOOP
    ch := substr(t, i, 1);
    result := result || CASE WHEN capitalize_next THEN upper(ch) ELSE ch END;
    capitalize_next := ch IN (' ', '.', '-', '(', '/');
  END LOOP;

  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.save_family(
  p_person uuid,
  p_father uuid,
  p_mother uuid,
  p_spouse uuid,
  p_spouse_name text,
  p_children jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  me public.persons%rowtype;
  fam uuid;
  sp uuid := p_spouse;
  sp_sex text;
  as_wife boolean;
  kid jsonb;
  kid_id uuid;
  old public.families%rowtype;
  fa uuid;
  mo uuid;
  v_admin boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in required';
  END IF;

  v_admin := public.is_admin();

  SELECT * INTO me FROM public.persons WHERE id = p_person;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Person not found';
  END IF;

  IF NOT v_admin AND me.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'You can manage family links only for your own linked person';
  END IF;

  IF p_father IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.persons WHERE id = p_father AND sex <> 'F'
  ) THEN
    RAISE EXCEPTION 'Choose an existing male father record';
  END IF;

  IF p_mother IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.persons WHERE id = p_mother AND sex <> 'M'
  ) THEN
    RAISE EXCEPTION 'Choose an existing female mother record';
  END IF;

  IF p_father = p_person OR p_mother = p_person
     OR (p_father IS NOT NULL AND p_father = p_mother) THEN
    RAISE EXCEPTION 'Invalid parent selection';
  END IF;

  IF jsonb_typeof(coalesce(p_children, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Children must be supplied as a list';
  END IF;

  PERFORM set_config('app.family', 'on', true);

  IF p_father IS NOT NULL OR p_mother IS NOT NULL THEN
    SELECT f.* INTO old
    FROM public.families f
    JOIN public.family_children c ON c.family_id = f.id
    WHERE c.child_id = me.id
    LIMIT 1;

    -- Existing parents are immutable in this editor, but their presence must
    -- not block adding a spouse or children. Reject only an attempted change.
    IF old.husband_id IS NOT NULL
       AND p_father IS NOT NULL
       AND old.husband_id <> p_father THEN
      RAISE EXCEPTION 'Father is already set and cannot be replaced here';
    END IF;

    IF old.wife_id IS NOT NULL
       AND p_mother IS NOT NULL
       AND old.wife_id <> p_mother THEN
      RAISE EXCEPTION 'Mother is already set and cannot be replaced here';
    END IF;

    fa := coalesce(old.husband_id, p_father);
    mo := coalesce(old.wife_id, p_mother);

    IF EXISTS (
      WITH RECURSIVE descendants(id) AS (
        SELECT me.id
        UNION
        SELECT fc.child_id
        FROM descendants d
        JOIN public.families f ON d.id IN (f.husband_id, f.wife_id)
        JOIN public.family_children fc ON fc.family_id = f.id
      )
      SELECT 1 FROM descendants WHERE id IN (p_father, p_mother)
    ) THEN
      RAISE EXCEPTION 'You or your descendant cannot be your parent';
    END IF;

    SELECT id INTO fam
    FROM public.families
    WHERE husband_id IS NOT DISTINCT FROM fa
      AND wife_id IS NOT DISTINCT FROM mo
    LIMIT 1;

    IF fam IS NULL THEN
      INSERT INTO public.families(husband_id, wife_id, created_by, updated_by)
      VALUES (fa, mo, auth.uid(), auth.uid())
      RETURNING id INTO fam;
    END IF;

    IF old.id IS DISTINCT FROM fam THEN
      DELETE FROM public.family_children WHERE child_id = me.id;

      INSERT INTO public.family_children(family_id, child_id, child_order)
      VALUES (
        fam,
        me.id,
        (SELECT coalesce(max(child_order), 0) + 1
         FROM public.family_children WHERE family_id = fam)
      );

      IF old.id IS NOT NULL THEN
        DELETE FROM public.families f
        WHERE f.id = old.id
          AND (f.husband_id IS NULL OR f.wife_id IS NULL)
          AND NOT EXISTS (
            SELECT 1 FROM public.family_children WHERE family_id = f.id
          );
      END IF;
    END IF;
  END IF;

  IF sp IS NOT NULL THEN
    SELECT sex INTO sp_sex FROM public.persons WHERE id = sp;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected spouse not found';
    END IF;
  END IF;

  as_wife := me.sex = 'F' OR (me.sex = 'U' AND coalesce(sp_sex, '') = 'M');
  fam := NULL;

  IF sp IS NULL AND coalesce(trim(p_spouse_name), '') <> '' THEN
    INSERT INTO public.persons(given_name, surname, sex, created_by)
    VALUES (
      left(trim(p_spouse_name), 150),
      '',
      CASE me.sex WHEN 'M' THEN 'F' WHEN 'F' THEN 'M' ELSE 'U' END,
      auth.uid()
    )
    RETURNING id INTO sp;
  ELSIF sp IS NOT NULL THEN
    IF sp = me.id OR EXISTS (
      SELECT 1
      FROM public.family_children c
      JOIN public.families f ON f.id = c.family_id
      WHERE (
        c.child_id = me.id
        AND (
          sp IN (f.husband_id, f.wife_id)
          OR sp IN (SELECT child_id FROM public.family_children WHERE family_id = f.id)
        )
      ) OR (
        c.child_id = sp
        AND me.id IN (f.husband_id, f.wife_id)
      )
    ) THEN
      RAISE EXCEPTION 'A parent, child, brother or sister cannot be the husband or wife';
    END IF;

    SELECT id INTO fam
    FROM public.families
    WHERE (husband_id = me.id AND wife_id = sp)
       OR (husband_id = sp AND wife_id = me.id)
    LIMIT 1;
  END IF;

  IF sp IS NOT NULL AND fam IS NULL THEN
    INSERT INTO public.families(husband_id, wife_id, created_by, updated_by)
    VALUES (
      CASE WHEN as_wife THEN sp ELSE me.id END,
      CASE WHEN as_wife THEN me.id ELSE sp END,
      auth.uid(),
      auth.uid()
    )
    RETURNING id INTO fam;
  END IF;

  IF jsonb_array_length(coalesce(p_children, '[]'::jsonb)) > 0 THEN
    IF fam IS NULL THEN
      SELECT id INTO fam
      FROM public.families
      WHERE me.id IN (husband_id, wife_id)
      LIMIT 1;
    END IF;

    IF fam IS NULL THEN
      INSERT INTO public.families(husband_id, wife_id, created_by, updated_by)
      VALUES (
        CASE WHEN as_wife THEN NULL ELSE me.id END,
        CASE WHEN as_wife THEN me.id END,
        auth.uid(),
        auth.uid()
      )
      RETURNING id INTO fam;
    END IF;

    FOR kid IN SELECT * FROM jsonb_array_elements(p_children) LOOP
      CONTINUE WHEN coalesce(trim(kid->>'name'), '') = '';

      IF coalesce(kid->>'sex', 'U') NOT IN ('M', 'F', 'U') THEN
        RAISE EXCEPTION 'Invalid child sex';
      END IF;

      INSERT INTO public.persons(given_name, surname, sex, birth_date, created_by)
      VALUES (
        left(trim(kid->>'name'), 150),
        '',
        coalesce(kid->>'sex', 'U'),
        nullif(trim(kid->>'birth_date'), ''),
        auth.uid()
      )
      RETURNING id INTO kid_id;

      INSERT INTO public.family_children(family_id, child_id, child_order)
      VALUES (
        fam,
        kid_id,
        (SELECT coalesce(max(child_order), 0) + 1
         FROM public.family_children WHERE family_id = fam)
      );
    END LOOP;
  END IF;

  PERFORM set_config('app.family', 'off', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.save_family(uuid, uuid, uuid, uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_family(uuid, uuid, uuid, uuid, text, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
