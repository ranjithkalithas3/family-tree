# Family Tree Complete Test Report

## Current audit stage

**Result: PASS — initial cloud browser smoke suite.**

Workflow: [Family Tree Cloud QA — run #1](https://github.com/ranjithkalithas3/family-tree/actions/runs/52721045810)

## Execution summary

- Browser projects: Chromium desktop and Pixel 7 mobile emulation.
- Tests executed: 8
- Passed: 8
- Failed: 0
- Blocked: 0 in this smoke suite.
- TypeScript and Vite production build: passed.
- Artifact: `family-tree-qa-report-1` (HTML report, screenshots/traces if generated, and test output).
- Test data created: none.
- Cleanup required: none.

## Test coverage completed

| Test | Desktop | Mobile |
|---|---:|---:|
| Public family tree route loads without authentication | PASS | PASS |
| Login page exposes email and password controls | PASS | PASS |
| Public page has no horizontal viewport overflow | PASS | PASS |
| Unknown routes safely return to public tree | PASS | PASS |

## Safety verification

- Workflow uses placeholder Supabase URL and key.
- All Supabase REST and Auth HTTP calls are intercepted and mocked by Playwright.
- No production Supabase URL, anon key, service-role key or database credentials are provided to this workflow.
- No authentication accounts, persons, families, relationships or storage objects were created.
- No production database was accessed or modified.

## Not yet tested — full audit still required

These are explicitly **NOT TESTED**, not passed:

- Real sign-up, sign-in, sign-out and password reset against Supabase Auth.
- Normal-user, Admin and Super Admin authorization.
- Parent linking, spouse/child creation and edit ownership rules.
- Direct REST/RPC authorization bypass attempts.
- RLS policies, SQL grants, SECURITY DEFINER functions and search_path safety.
- Storage upload/download permissions.
- Database mutation and cleanup verification using disposable mock records.
- Full CRUD and family-tree relationship scenarios.

## Next stage

A complete database and permission audit requires an isolated Supabase environment. The next implementation stage should start a disposable local Supabase stack inside GitHub Actions, apply the repository schema and hardening SQL, create synthetic test accounts and family records, run API/RLS plus Playwright tests, and clean up only the current run's data. Production must remain inaccessible throughout.

Do not describe the application as fully security-audited based on this smoke suite alone.


## Second-stage work in progress

A separate GitHub Actions job is being added to initialize a disposable local Supabase stack, apply the repository's database schema and security hardening SQL, and verify RLS, public read views, and function grants. This job uses no hosted Supabase project credentials. Its result will be added after the workflow run completes.


## Local Supabase schema verification

- Result: PASS.
- A disposable local Supabase stack started in GitHub Actions.
- The repository schema, deployed authorization-function fixtures, local public read views and non-approval hardening SQL were applied locally.
- PostgreSQL checks confirmed RLS on core tables, anonymous denial for the claimable-person RPC, authenticated access for that RPC, read-only public views, and no table-level raw person/family SELECT grants.
- The stack was stopped after verification.
- No hosted Supabase credentials or production database operations were used.

The next workflow stage runs synthetic authentication accounts and permission-boundary integration tests, with explicit cleanup.
