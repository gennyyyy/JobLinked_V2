# Apply Migration 025 — fix Applicants/Employees 500 (production `resumes` table missing)

> **For agentic workers:** Task 2 is an operator (human) step — the deploy runbook
> (`docs/ops/deploy-runbook.md` ~line 157) forbids running `db/apply-migrations.sh`
> or probes against production from a laptop. Agents may run Task 1 and Task 3 checks.
> Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Restore 200s on `GET /api/applications/company/:companyId` (Applicants page and Employees tracking page) by applying migration 025 to the production database.

**Architecture:** No code change. Commit `a4dc4ee` (ADR-066) added a `from resumes r` subquery to `appSelect(true)`; the production DB dropped `public.resumes` under migration 023 (ADR-062, deployed earlier) and never received migration 025. Postgres raises 42P01 → the generic 500 handler in `server/src/app.js`.

**Tech Stack:** psql + `db/apply-migrations.sh` (existing tooling). Nothing new.

**Spec:** `docs/plan/2026-12-01-resume-upload-restore.md` — Task 7 Step 3 (the unchecked deploy step this plan executes), plus `docs/ops/deploy-runbook.md` §Migration ledger.

## Evidence (why this is the root cause)

- `git show a4dc4ee`: the `resumes` correlated subquery was added to `appSelect(true)` — the variant used by `/applications/company/:companyId` (`server/src/routes/applications.js:100`).
- `db/migrations/023_resume_purge.sql` dropped `public.resumes` on production when ADR-062 deployed.
- `db/migrations/025_resume_restore.sql` recreates it — but the runbook schedules it as a **deploy-time** step ("Run migration 025 during the deploy"), never run from a laptop; `server/.env` additionally warns: never run migrations/probes against the tunnel URL from here.
- The dev API on :4000 queries production through `ssh -N joblinked-db` (`scripts/ensure-tunnel.mjs` forwards 127.0.0.1:5433). The 500s return in ~300 ms — not the 503 `db_unavailable` branch — so the DB is reachable and answered with an SQL error, not a connection failure.
- Both reported pages call this one endpoint: `Applicants.jsx:87` and `Employees.jsx:214` → `listByCompany` → `GET /api/applications/company/:id`.
- All auth/validation paths in this route return 4xx; the only awaited DB call is the `appSelect(true)` query, so the 500 comes from that query.

## Review Focus

- Terminal evidence first: if the dev terminal shows a different SQLSTATE (e.g. 42703 column missing) instead of 42P01, STOP — the fix below is wrong and the plan changes.
- A second `./db/apply-migrations.sh` run must print `[migrations] nothing to apply` (ledger guard).
- An employer viewing an applicant with no resume row must get `resume: null`, not an error.
- Status updates (`POST /applications/:id/status`) and per-job lists (`/applications/job/:jobId`) share `appSelect(true)` — they were failing with the same root cause and must 200 after the fix.

---

### Task 1: Confirm the SQLSTATE (zero-risk, agent can do)

- [x] **Step 1:** In the dev-server terminal (`npm run dev` window that runs the API), find the `unhandled_error` JSON line logged for `GET /api/applications/company/b886ea28-4173-4e63-96df-342393f01a2c`.

Expected: `"code":"42P01"` with `"message":"relation \"resumes\" does not exist"`.
If it shows a different code/message, stop and re-diagnose before Task 2.

### Task 2: Apply migration 025 on the deploy host (operator)

- [x] **Step 1:** On the deploy host (where production runs — the machine behind the `joblinked-db` SSH alias): `git pull` so `db/migrations/025_resume_restore.sql` is present.
- [x] **Step 2:** Run the ledger script:

```bash
DATABASE_URL=postgres://… ./db/apply-migrations.sh
```

Expected output: `[migrations] apply 025_resume_restore.sql`, then `pending: none`.

The migration is additive and idempotent: `create table if not exists public.resumes` (empty — files were irreversibly deleted under ADR-062) plus a unique index on `seeker_id` and `resumes_file_path_idx`. No data migration; rollback is simply `drop table public.resumes`.

### Task 3: Verify (agent can run the psql checks from the deploy host; the user refreshes the browser)

- [x] **Step 1:** Runbook checks on the prod DB:

```bash
psql "$DATABASE_URL" -c "select conname from pg_constraint where conrelid = 'public.resumes'::regclass and conname = 'resumes_seeker_id_key'"   # must return 1 row
psql "$DATABASE_URL" -c "select indexname from pg_indexes where tablename = 'resumes' and indexname = 'resumes_file_path_idx'"                 # must return 1 row
```

- [x] **Step 2:** `./db/apply-migrations.sh --status` → `pending: none`.
- [x] **Step 3:** User refreshes `localhost:5173`: Applicants page and Employees tracking page load their lists (endpoint returns 200 with `resume: <object|null>` per applicant row).
- [x] **Step 4:** Spot-check the sibling endpoints that shared the same root cause: open an applicant detail (status update path) and a per-job applicants view — both 200.

---

## Out of scope

- No server code change — the 500 is the correct signal for schema drift; masking it would hide future drift.
- No change to the dev-via-tunnel setup (`npm run dev` → prod DB) — existing deliberate configuration, flagged by its own `.env` warning.
