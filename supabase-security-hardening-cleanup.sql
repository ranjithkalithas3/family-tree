-- Run only after the frontend using get_claimable_person_ids() is deployed successfully.
DROP VIEW IF EXISTS public.public_claimable_persons;
NOTIFY pgrst, 'reload schema';
