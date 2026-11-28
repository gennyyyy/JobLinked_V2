# Demo data reset for presentation day

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One idempotent script that purges all test accounts/posts (keeping super-admins, verified real accounts, and `jarvit@email.com`) and seeds half-scale presentation mock data: 5 employers × 10 posts + 50 seekers (100% profile completion) per barangay.

**Architecture:** Single file `server/scripts/seed-demo.mjs`. Direct Postgres inserts via `pg` (no HTTP signup — avoids rate limits, deterministic), Better Auth rows written to match `auth."user"`/`auth."account"` schema; one precomputed bcrypt hash reused for the shared demo password. Purge runs first (keep-set aware), guarded `--dry-run` by default, `--yes` to execute. Résumés do not exist system-wide (ADR-062 purge complete, migration 023 applied 2026-11-28) — the script references no résumé tables or files.

**Tech Stack:** Node ESM script, `pg` (already a server dependency), `bcrypt` (already in ba.js). No new dependencies. No schema changes, no app code changes.

**Spec/brief:** confirmed in chat 2026-11-28 (keep-set, half scale, shared credentials, all four extras). This file is the plan of record.

## Global Constraints

- Demo email domain: `@demo.joblinked.test` — reserved, doubles as the purge marker.
- Shared password: `Demo1234!` — one bcrypt(10) hash computed per run, reused for all 1,320 accounts.
- Scale: per barangay (24 barangays from `src/shared/constants.js` `SANTA_MARIA_BARANGAYS`): 5 employers, 10 job posts each (50 published/barangay), 50 seekers. Totals: 120 employers, 1,200 posts, 1,200 seekers, ~400 applications.
- Fixed service location (ADR fixed-service-location): province `Bulacan`, municipality `Santa Maria`, postal `3022`.
- Lot/block values digits-only (matches the new frontend validation).
- Vocabulary source of truth: `db/seed.sql` — 15 `job_field` values, 60 `skill` values, 8 employment types. No invented terms.
- Employers must be accredited (`employer_accreditations` row `approved` + `decided_by` a kept super-admin id; trigger syncs `employers.accreditation_status`) and jobs must carry the real status chain (draft→pending→approved→published with `job_status_history` rows, `published_at` staggered over the past 14 days, deadlines 7–60 days out).
- Seekers hit 100% on `profileCompletion()` (Dashboard.jsx): first_name, last_name, phone, barangay_district, birthdate, employment_status, preferred_position, preferred_location, skills (non-empty), street_address.
- Live Postgres (server/.env `DATABASE_URL`, port 5433, db `myapp_db`) is the target. Current counts: 55 employers, 110 seekers, 102 published jobs, 107 applications, 170 auth users, 6 super-admins.
- Keep-set (survivors): (1) all `public.super_admins` ids; (2) `auth."user"` rows with `emailVerified = true` AND email NOT LIKE `%@demo.joblinked.test`; (3) `jarvit@email.com` regardless of anything.
- Résumés are gone for good (ADR-062 purge, migration 023 applied 2026-11-28): no `resumes` table, no `resume_id` column, no résumé rows or files to seed or purge.
- Script is script-only: `npm test` and `npm run lint` must stay green; nothing outside `server/scripts/` and `docs/` may change.

## Review Focus

1. **Keep-set correctness.** `jarvit@email.com` is kept even if unverified; super-admins kept even if unverified; a demo-domain account with `emailVerified = true` must NOT match keep-rule 2 (domain exclusion precedes verification). Test: dry-run prints the would-keep list — assert it contains 6 super-admins + jarvit and zero `@demo.joblinked.test` rows.
2. **Destructive safety.** Script defaults to dry-run; live purge requires `--yes`. Test: running with no flags prints counts and changes nothing (row counts identical before/after).
3. **Expired jobs must not break Browse.** Expired-dated jobs stay `published` (the API filters past-deadline jobs — `jobs.expired.test.js`); admin dashboard's expired counter reads them. Test: seeded expired count ≤ 5% of posts and Browse Jobs (`GET /api/jobs`) returns only future-deadline rows for one sample page.
4. **2FA landing before presentation.** 2FA-all-roles plan is approved but unimplemented today; no seeded account needs 2FA rows. If it lands first, sign-in smoke tests must be re-run against the new flow before demo day. Note in script header, no code.

---

### Task 1: Purge (keep-set aware, dry-run default)

**Files:**
- Create: `server/scripts/seed-demo.mjs`
- Reference: `db/schema.sql` (FK cascade map); résumé tables absent (migration 023 applied 2026-11-28)

**Interfaces:**
- Produces: `purge({ yes })` — deletes per the keep-set, returns counts; `resolveKeepSet()` — returns the keep CTE used by both purge and seed guards. `node scripts/seed-demo.mjs --purge-only` runs only this task.

- [ ] **Step 1: Implement the keep-set CTE.** One SQL fragment: kept ids = `super_admins.id` ∪ `auth."user"` ids where `emailVerified = true and email not like '%@demo.joblinked.test'` ∪ the auth id of `jarvit@email.com` (match on lower(email); create if missing later — Task 5).

- [ ] **Step 2: Implement deletes in FK-safe order, all `where id not in (keep-set)`**: `notifications`, `audit_logs` (purge unconditionally — log noise), `profile_images`, `user_preferences`, `admin_invites`, `pending_signups`; `job_seekers`, `employers` (each cascades: jobs, applications, accreditations, education, work_experience, employment_history, status history); `auth."user"` last (cascades `auth.account`, `auth.session`). Disk upload files stay (orphaned, invisible).

- [ ] **Step 3: Dry-run output.** Print per-table would-delete counts + full would-keep list (emails). No writes.

- [ ] **Step 4: Verify.** Run `node scripts/seed-demo.mjs --purge-only` (dry-run): expect ~50 employers, ~104 seekers, ~102 jobs, ~104 auth users would-delete; 6 super-admins + jarvit would-keep; zero demo-domain rows in keep list. Run again with `--purge-only --yes`, then re-query the five count queries from the brief's done-when — confirm tables are empty except keep-set rows and 0-1 jarvit rows.

- [ ] **Step 5: Commit** `feat(scripts): keep-set purge for demo reset`.

### Task 2: Seed employers + jobs

**Files:**
- Modify: `server/scripts/seed-demo.mjs`
- Reference: `src/shared/constants.js` (`INDUSTRIES`, barangay slugs: lowercase, spaces→hyphens), `db/seed.sql` (field/skill vocab), `schema.sql` job columns + `job_vacancies_employment_type_chk`

**Interfaces:**
- Consumes: `resolveKeepSet()` (Task 1) to pick `decided_by`.
- Produces: `seedEmployer(barangay, n)` / `seedJob(employer, n)`; ids recorded in an in-memory map for Tasks 3–5.

- [ ] **Step 1: Insert `auth."user"`** (role per row, `emailVerified: true`, name from generated Filipino name pool) **and `auth."account"`** (providerId `'credential'`, accountId = user id, `password` = the single precomputed bcrypt hash). **Before writing, run `select * from auth.account limit 1` against the live DB and match its exact column shape** (this is the insert-shape authority; the old spike scripts are Supabase-era and stale).

- [ ] **Step 2: Employers.** 5 per barangay: `employer.<slug>.01..05@demo.joblinked.test`; company names varied across `INDUSTRIES`; address fields barangay + fixed municipality/province/postal; `accreditation_status` NOT set directly — insert `employer_accreditations` row `approved`, `decided_by` = a kept super-admin id, let the trigger sync. Email `terms_accepted_at` = now.

- [ ] **Step 3: Jobs.** 10 per employer via the status chain: insert `draft` → `job_status_history` (draft, pending, approved — approved rows `changed_by` super-admin id) → update to `published` with `published_at` = now minus 0–14 days, `deadline` = today + 7–60 days. Titles/skills/field/benefits/description drawn from the matched vocabulary pair (e.g., `Food & Beverage` → Service Crew/Kitchen Staff/Cashier + `Cooking`, `Cashiering`…). Salaries PHP 16,000–60,000 (min ≤ max). `vacancies` 1–10. ~2% published with past `deadline` (expired set, ≤ 24 total), ~2% `closed` with `closed_at`.
- [ ] **Step 4: Verify.** Re-query totals: 120 employers, all `accreditation_status='approved'`; 1,200 jobs with `status='published'` count ≥ 1,150; zero jobs lacking a `job_status_history` chain; zero expired posts in `GET /api/jobs` (run the API's browse query directly: `where status='published' and (deadline is null or deadline >= current_date)`).

- [ ] **Step 5: Commit** `feat(scripts): seed demo employers, accreditation, and 1,200 job posts`.

### Task 3: Seed seekers (100% completion) + applications + notifications

**Files:**
- Modify: `server/scripts/seed-demo.mjs`

**Interfaces:**
- Consumes: employer/job maps (Task 2), auth-row insert helper (Task 2 Step 1).
- Produces: `seedSeeker(barangay, n)`; final totals map used by Task 4 verification.

- [ ] **Step 1: Seekers.** 50 per barangay: `seeker.<slug>.01..50@demo.joblinked.test`; every `profileCompletion()` check filled (phone PH-format, birthdate 18–60 y/o, `employment_status` from a realistic pool, `preferred_position`/`preferred_location` meaningful, 4–8 skills from the skill vocab, street_address filled, lot/block digits-only); `education` row each (level from `education_level` vocab, start ≤ end); `work_experience` rows for ~70%.

- [ ] **Step 2: Applications.** ~400 total, only against future-deadline published jobs, ≤1 per (job, seeker) pair — unique constraint enforced anyway, insert `on conflict do nothing`. Status mix: 60% Applied, 15% Under Review, 10% Interview (`interview_at` future), 10% Accepted, 5% Rejected; `application_status_history` row per non-Applied status; the `record_accepted_employment` trigger auto-creates `employment_history` — verify 40ish current rows exist.

- [ ] **Step 3: Notifications.** ~30 rows across a sample of demo accounts using the same type/title/message/link patterns `server/src/routes/notifications.js` emits (read them; don't invent).

- [ ] **Step 4: Verify.** Re-query: 1,200 seekers; count of seekers failing any `profileCompletion` check (SQL mirror of the 10 checks) = 0; applications = ~400 with the expected status histogram; zero applications referencing a non-published job.

- [ ] **Step 5: Commit** `feat(scripts): seed 1,200 completed seeker profiles, applications, notifications`.

### Task 4: Moderation extras + final verification

**Files:**
- Modify: `server/scripts/seed-demo.mjs`

**Interfaces:**
- Consumes: everything above; `UPLOAD_DIR` from server env.

- [ ] **Step 1: Live-moderation set.** (a) 1 extra employer with accreditation row `pending` (its jobs stay `pending`, none published); (b) 1 extra `pending` job from an accredited employer (chain stops before approve); (c) 1 `pending` `employer_document` row with a real file: write a minimal valid one-page PDF into `UPLOAD_DIR/documents/<companyId>/` and reference it via `relPath` semantics (`documents/<id>/<uuid>-<name>.pdf`). All three resolvable in the super-admin UI.

- [ ] **Step 2: Jarvit account.** If `jarvit@email.com` has no auth row after purge, create a job-seeker row pair for it (verified, password `Demo1234!`) — the account the user named must be usable.

- [ ] **Step 3: Final report.** Script prints the per-barangay table (employers, published/pending/closed/expired posts, seekers) and grand totals; asserts totals equal 120 / (1,150–1,200 published) / 1,200 / ~400.

- [ ] **Step 4: Sign-in smoke tests.** With `npm run dev` API up: `POST /api/auth/sign-in/email` for one demo employer and one demo seeker (`Demo1234!`) → expect 200 + role-correct token. Re-run against a dry-run→`--yes` full cycle once to prove end-to-end idempotency.

- [ ] **Step 5: Commit** `feat(scripts): moderation demo set + verification report`; final `npm test` + `npm run lint` green.

## Execution

Single implementer dispatch (backend agent) — tasks share one file and one in-memory state; sequential, no parallel agents. After verification output is seen, I sign off and the plan moves to `docs/plan/done/`.
