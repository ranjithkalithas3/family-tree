# Family Tree — Cloud QA and Security Test Report

## Latest execution

<badge>PASS</badge> GitHub Actions run [#20 — Family Tree Cloud QA](https://github.com/ranjithkalithas3/family-tree/actions/runs/52725084554)

- Overall workflow: **SUCCESS**
- Browser smoke tests: **8 passed, 0 failed**
- Local Supabase permission/security integration tests: **27 passed, 0 failed**
- Cleanup: **PASS**
- Production database access: **none**
- Production records/users changed: **none**

## Browser coverage

Playwright ran Chromium in desktop and Pixel 7 mobile emulation.

| Test | Desktop | Mobile |
|---|---:|---:|
| Public tree route renders | PASS | PASS |
| Login form renders | PASS | PASS |
| No horizontal viewport overflow | PASS | PASS |
| Unknown route fallback | PASS | PASS |

## Database and permission coverage

The GitHub Actions runner started a disposable, unlinked local Supabase stack. It applied the repository's database schema, the local public-view fixtures, snapshots of authorization-sensitive deployed functions, and the hardening SQL excluding the already-applied approval-function patch.

The integration suite created six synthetic Auth accounts (three normal users plus Admin, Super Admin and one additional linked-user account) and a synthetic family graph. The test suite checked:

1. Anonymous access to public person views.
2. Private person fields are not exposed through public views.
3. Anonymous access to raw persons table is denied.
4. Normal users cannot read private person columns.
5. Public views reject writes.
6. Anonymous users cannot execute the claimable-person RPC.
7. Editable IDs are limited to own record and immediate eligible family.
8. Unclaimed parent edit-form access works without exposing private notes.
9. Sibling edit-form access is denied.
10. Account-linked parent edit-form access is denied.
11. Own person update works.
12. Unclaimed parent update works.
13. Unclaimed spouse and child updates work.
14. Sibling and grandchild updates are denied.
15. Account-linked parent update is denied.
16. Tamil-name update for an eligible parent works.
17. Tamil-name update for a sibling is denied.
18. Existing-parent linking works.
19. Normal-user parent creation through the RPC is denied.
20. Direct creation of an unlinked person by a normal user is denied.
21. Normal users cannot approve their own requests.
22. Admin approval of a valid spouse request works.
23. Admin approval of a valid child request works.
24. Normal users cannot promote users.
25. Admin cannot promote users.
26. Super Admin can promote a user to Admin.
27. Cleanup removes test-created records and accounts.

**Result: 27/27 passed.**

## Cleanup verification

- Test-created family relationships were removed.
- Test-created person records were removed.
- Test-created change requests and role records were removed.
- Test Auth accounts were deleted.
- Cleanup verification passed.
- Disposable local Supabase stack was stopped.
- No mock data was written to the hosted production project.

## Artifacts

- [Database security report and JSON results](https://github.com/ranjithkalithas3/family-tree/actions/runs/52725084554)
- [Browser report, screenshots and traces](https://github.com/ranjithkalithas3/family-tree/actions/runs/52725084554)

Download the artifacts from the run's **Artifacts** section:
- `family-tree-database-security-report-20`
- `family-tree-browser-report-20`

## Scope limitations — not yet tested

This is a meaningful automated permission and schema test, but it is not yet a complete audit of every application feature.

Not yet covered:
- Full UI end-to-end registration/login/password-reset flows against real Supabase Auth.
- Every app page and all form validation scenarios.
- Photo upload, replacement, download and storage ownership.
- GEDCOM import/export with malicious and malformed files.
- Search, Tamil name UI, family-tree navigation and all responsive interactions.
- Firefox and WebKit.
- Exhaustive review of every SECURITY DEFINER function and every RLS policy.
- Load, performance and concurrency testing.

Do not treat the current result as proof that every feature or every security boundary is defect-free.

## Environment safety

The database test job:
- Initializes a fresh local Supabase project inside the GitHub-hosted runner.
- Does not link the CLI to the production project.
- Uses only local Supabase URL and generated local keys.
- Stops the local stack after each run.
- Does not deploy, merge, or change production schema.

## Recommended next stage

Continue with broader UI workflows, storage security, malformed GEDCOM import tests, direct RPC parameter tampering, and a function-by-function SECURITY DEFINER review. Keep the same disposable local database and cleanup requirements.
