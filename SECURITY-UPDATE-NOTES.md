# Family Tree security release notes

## Safe deployment order

1. Run `supabase-security-hardening.sql` in the Supabase SQL Editor.
   - Adds the authenticated claimable-person ID RPC.
   - Keeps the old claimable view temporarily so the currently deployed frontend continues to work.
   - Hardens normal-user self-registration and relative creation at approval time.
   - Aligns edit-form reads with the exact immediate-family permission helper.
   - Makes public family-tree views read-only and pins SECURITY DEFINER functions that previously used only `search_path=public`.
2. Merge and deploy this branch. Confirm the GitHub Pages workflow succeeds.
3. Only after the new frontend is live, run `supabase-security-hardening-cleanup.sql` to remove the legacy claimable-person view.
4. Re-run the Supabase Security Advisor and verify the claimable-view finding is gone.

## Manual Supabase Auth setting

The Security Advisor reports that leaked-password protection is disabled. Enable it in the Supabase Dashboard under **Authentication → Settings → Password Security** (wording may vary). This is an Auth configuration setting, not part of the SQL migration.

## Role-based verification

- Public visitor: can view public family-tree fields and photos, but cannot read notes, emails, account IDs, edit history, or change requests.
- Normal user: can edit their own record and unclaimed immediate family (parents, spouse, children); cannot edit account-linked relatives, siblings, grandchildren, or unrelated people.
- Normal user: can add spouse and children; can link parents only by selecting existing people; cannot create parent records during parent linking.
- Admin: can manage family records and approve/decline requests, but cannot change user roles.
- Super Admin: can manage roles and perform GEDCOM import.
- Normal user cannot create orphan person records or add private notes/photos through the relative-creation request flow.

## Validation status

- The SQL migration was executed inside a transaction and rolled back to validate syntax and the live-function patch logic. Production data and schema were not changed by that test.
- The latest known successful main-branch build is GitHub Actions run #26.
- This branch still needs a real build check before merging.

Never commit `.env`, Supabase service-role keys, database passwords, or access tokens.
