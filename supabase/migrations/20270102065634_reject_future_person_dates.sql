-- Enforce the India-local future-date rule at the database boundary.
-- This protects every write path, including SECURITY DEFINER family-save RPCs.
CREATE OR REPLACE FUNCTION public.person_date_is_future(p_value TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v TEXT := upper(btrim(coalesce(p_value, '')));
  m TEXT[];
  parsed_date DATE;
  month_no INTEGER;
BEGIN
  IF v = '' THEN
    RETURN false;
  END IF;

  IF v ~ '^\d{4}-\d{2}-\d{2}$' THEN
    parsed_date := v::date;
  ELSIF v ~ '^\d{1,2} (JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) \d{4}$' THEN
    m := regexp_match(v, '^(\d{1,2}) (JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) (\d{4})$');
    month_no := CASE m[2]
      WHEN 'JAN' THEN 1 WHEN 'FEB' THEN 2 WHEN 'MAR' THEN 3
      WHEN 'APR' THEN 4 WHEN 'MAY' THEN 5 WHEN 'JUN' THEN 6
      WHEN 'JUL' THEN 7 WHEN 'AUG' THEN 8 WHEN 'SEP' THEN 9
      WHEN 'OCT' THEN 10 WHEN 'NOV' THEN 11 WHEN 'DEC' THEN 12
    END;
    parsed_date := make_date(m[3]::INTEGER, month_no, m[1]::INTEGER);
  ELSIF v ~ '^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) \d{4}$' THEN
    m := regexp_match(v, '^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) (\d{4})$');
    month_no := CASE m[1]
      WHEN 'JAN' THEN 1 WHEN 'FEB' THEN 2 WHEN 'MAR' THEN 3
      WHEN 'APR' THEN 4 WHEN 'MAY' THEN 5 WHEN 'JUN' THEN 6
      WHEN 'JUL' THEN 7 WHEN 'AUG' THEN 8 WHEN 'SEP' THEN 9
      WHEN 'OCT' THEN 10 WHEN 'NOV' THEN 11 WHEN 'DEC' THEN 12
    END;
    parsed_date := make_date(m[2]::INTEGER, month_no, 1);
  ELSIF v ~ '^\d{4}$' THEN
    parsed_date := make_date(v::INTEGER, 1, 1);
  ELSE
    -- Preserve GEDCOM partial/approximate formats that cannot be compared
    -- to a calendar day; the UI/API validates all supported exact formats.
    RETURN false;
  END IF;

  RETURN parsed_date > (now() AT TIME ZONE 'Asia/Kolkata')::DATE;
EXCEPTION
  WHEN others THEN
    RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_future_person_dates()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF public.person_date_is_future(NEW.birth_date) THEN
    RAISE EXCEPTION 'Birth date cannot be in the future';
  END IF;
  IF public.person_date_is_future(NEW.death_date) THEN
    RAISE EXCEPTION 'Death date cannot be in the future';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS persons_reject_future_dates ON public.persons;
CREATE TRIGGER persons_reject_future_dates
BEFORE INSERT OR UPDATE OF birth_date, death_date
ON public.persons
FOR EACH ROW
EXECUTE FUNCTION public.reject_future_person_dates();

REVOKE ALL ON FUNCTION public.person_date_is_future(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.person_date_is_future(TEXT) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.reject_future_person_dates() FROM PUBLIC, anon, authenticated;
