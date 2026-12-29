# Security update notes

## Included in this update
- Normal users can no longer directly edit their own person row or immediate-family rows in the UI; eligible edits use the existing admin-approval workflow.
- SQL migration removes the corresponding direct-update RLS policies.
- Tamil-name RPC is restricted to admin/super-admin.
- User directory RPC now exposes all accounts only to super-admin; admins see only admin/super-admin identities.
- Disabled the ZIP auto-import GitHub Action, which had write permissions and extracted arbitrary ZIP contents into the repository.

## Deployment order
1. Back up the Supabase database (and export current RLS policies).
2. Review `supabase-security-hardening.sql`; run it in Supabase SQL Editor. It does not delete data.
3. Upload/merge this source ZIP into GitHub and deploy the frontend.
4. Test as public visitor, normal user, admin and super-admin using separate accounts.

## Important limitations
This is a focused hardening update, not a claim that every security issue is resolved. Public anonymous table reads and public photo URLs still need a coordinated safe-view/private-storage migration. `claim_person` still lacks identity verification. Super-admin Auth user creation/deactivation needs a trusted server-side Edge Function; do not expose a service-role key in Vite/React. Review all SECURITY DEFINER functions before treating the deployment as production-secure.

Never commit `.env`, Supabase service-role keys, database passwords, or access tokens.
