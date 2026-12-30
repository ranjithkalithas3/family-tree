-- Local-only compatibility views for reproducing the deployed public API surface.
-- These expose only the columns the frontend is allowed to read.
CREATE OR REPLACE VIEW public.public_persons AS
SELECT id, given_name, surname, sex, birth_date, birth_place,
       death_date, death_place, is_living, photo_url,
       given_name_ta, surname_ta
FROM public.persons;

CREATE OR REPLACE VIEW public.public_families AS
SELECT id, husband_id, wife_id, marriage_date, marriage_place,
       marriage_status, spouse_order, created_at
FROM public.families;

CREATE OR REPLACE VIEW public.public_family_children AS
SELECT family_id, child_id, child_order, sort_order
FROM public.family_children;

GRANT SELECT ON public.public_persons, public.public_families,
                public.public_family_children TO anon, authenticated;

-- Match the deployed API grant model: clients read public views, not raw person/family tables.
REVOKE SELECT ON public.user_roles, public.persons, public.families,
                public.family_children FROM anon, authenticated;
REVOKE SELECT ON public.change_requests, public.edit_history FROM anon;
GRANT SELECT ON public.change_requests, public.edit_history TO authenticated;

-- Match production's column-level public SELECT grants without table-level SELECT.
GRANT SELECT (id, given_name, surname, sex, birth_date, birth_place,
              death_date, death_place, is_living, photo_url,
              given_name_ta, surname_ta)
ON public.persons TO anon, authenticated;

GRANT SELECT (id, husband_id, wife_id, marriage_date, marriage_place,
              marriage_status, spouse_order, created_at)
ON public.families TO anon, authenticated;

GRANT SELECT (family_id, child_id, child_order, sort_order)
ON public.family_children TO anon, authenticated;
