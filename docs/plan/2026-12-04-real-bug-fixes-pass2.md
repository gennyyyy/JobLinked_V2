# Second-Pass Real-Bug Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the six open real findings from the second/third audit passes (NP-01…NP-05 + NP-07); everything else already landed or was reclassified as not-a-bug.

**Architecture:** No schema, no new endpoints, no dependency changes. Server-side: promote the proven `validDay` calendar validator from `reports.js` to `util.js` and tighten every date-only input; add SQLSTATE `22008` to the error backstop. Client-side: reuse the existing NotificationsPage page-fallback pattern at the two other sites that remove rows, stop stale Report aggregates, isolate a post-save refresh, and render stats honestly when the aggregate fails.

**Tech Stack:** Express + pg (server), React/Vite (web), Vitest + Testing Library, jsdom.

**Spec:** `docs/arch/audit/2026-12-04-bug-hunt-second-pass.md` (findings NP-01…NP-07) and `docs/arch/audit/2026-12-04-findings-verification.md` (confidentiality ledger; scope = verdicts ≥95%).

## Global Constraints

- JavaScript/JSX only (no TypeScript). No DB schema changes; nothing under `db/` changes.
- One commit per task; never delete/weaken existing tests; no new eslint suppressions.
- Do not touch these uncommitted files owned by another agent: `src/features/auth/EmployerCompanyStep.jsx`, `src/features/auth/JobSeekerAddressStep.jsx`, `src/features/job-seeker/__tests__/Profile.a11y.test.jsx`, `src/features/job-seeker/__tests__/Profile.preferences.test.jsx`, `src/index.css`, `src/shared/components/PublicShell.jsx`.
- `server/.env` points at PRODUCTION via SSH tunnel — never run DB migrations, live probes, or `test:integration` against it.
- API contract doc (`docs/arch/rework/02-api-contract.md`): update only if a route's request contract changes (Task 1 tightens date formats — update the audit-logs date line and the birthdate/deadline lines if they state format).

## Review Focus

- `'2026-02-29'` — 2026 is not a leap year; must 400 exactly like Feb 31. (Task 1 tests use both.)
- `'2026-2-3'` — unpadded dates were previously accepted by `Date.parse`; the strict `YYYY-MM-DD` + calendar check now 400s them. Intended tightening; confirm valid padded dates still pass everywhere.
- `interviewAt` with valid date part but impossible time (`2026-02-10T25:00:00+08:00`) — `Date.parse` is already NaN there; the new date-part check must not loosen that.
- Deleting/marking the only row of page 1 when it is also the only row overall — must stay on page 1 and render the empty state, not a blank page.
- `stats === null` — tiles must show "—", not zeros; the users table must still render.

---

### Task 1: NP-01 — impossible calendar dates reach Postgres → 500 (Medium)

**Files:**
- Modify: `server/src/util.js` (add `validDay` export near `validDate`, line ~22)
- Modify: `server/src/routes/reports.js:108-115` (delete local `validDay`; import from `util.js`; keep `DATE_RE` local)
- Modify: `server/src/routes/auth.js:48,158` — birthdate
- Modify: `server/src/routes/profiles.js:50` (birthdate), `profiles.js:426-427` (`start_date`/`end_date` for education/experience/employment)
- Modify: `server/src/routes/jobs.js:509,610` — deadline (create + patch)
- Modify: `server/src/routes/admin-jobs.js:125` — deadline patch
- Modify: `server/src/routes/applications.js:165-171` — interviewAt
- Modify: `server/src/routes/admin.js:330-339` — audit-logs `from`/`to`
- Modify: `server/src/app.js:158` — add `'22008'` to the backstop array
- Test: `server/src/routes/auth.provision.test.js`, `server/src/routes/profiles.patch.test.js`, `server/src/routes/jobs.create.test.js`, `server/src/__tests__/admin.jobs.patch.test.js`, `server/src/__tests__/applications.crud.test.js`, `server/src/routes/admin.audit-logs.test.js`

**Interfaces:**
- Consumes: existing `validDate` import lines (all files already import from `../util.js`; `admin-jobs.js` uses inline `Date.parse` — add `validDay` to its `../util.js` import).
- Produces: `validDay(value: string) -> boolean` — strict `YYYY-MM-DD` format plus calendar round-trip (UTC year/month/day must equal input). Semantics identical to `reports.js:111-115` today.

- [ ] **Step 1: Write the failing tests** — one per route, each asserting HTTP **400** (not 500) for `'2026-02-31'` and `'2026-02-29'`:
  - `auth.provision.test.js`: provision with `birthdate: '2026-02-31'` → 400.
  - `profiles.patch.test.js`: `PATCH /api/seekers/me` `{birthdate:'2026-02-31'}` → 400; education/experience POST `{start_date:'2026-02-29'}` → 400.
  - `jobs.create.test.js`: create `{deadline:'2026-02-31'}` → 400; `jobs.crud.test.js` (or create file): patch same → 400.
  - `admin.jobs.patch.test.js`: admin patch `{deadline:'2026-02-31'}` → 400.
  - `applications.crud.test.js`: `POST /api/applications/:id/status` `{interviewAt:'2026-02-31T10:00:00+08:00'}` → 400; also assert `'2026-02-10T25:00:00+08:00'` → 400 (time part stays invalid).
  - `admin.audit-logs.test.js`: `GET /api/admin/audit-logs?from=2026-02-31` → 400.
  - One util-level unit test: `validDay('2026-02-31') === false`, `validDay('2026-02-29') === false`, `validDay('2024-02-29') === true`, `validDay('2026-2-3') === false`.
- [ ] **Step 2: Run them** — `npm --prefix server test -- --run <files>`. Expected: the new cases FAIL (current code returns 500/accepted).
- [ ] **Step 3: Implement** — move `validDay` to `util.js` unchanged; in every listed call site replace the `!validDate(x)` / `isNaN(Date.parse(x))` guard with `!validDay(x)` for date-only fields (birthdate, deadline, start_date/end_date, audit from/to). For `interviewAt`: keep the `Number.isFinite(Date.parse(...))` guard and add a date-part check `const m = /^(\d{4}-\d{2}-\d{2})/.exec(v); !m || !validDay(m[1])` → 400. Add `'22008'` to the `app.js:158` array.
- [ ] **Step 4: Run the touched suites** — expected PASS; also run `reports.summary.test.js` (validDay moved, behavior unchanged).
- [ ] **Step 5: Commit** — `git commit -m "Reject impossible calendar dates before they reach Postgres (NP-01)"`

### Task 2: NP-02 — employer JobPosts delete leaves an empty page (Low)

**Files:**
- Modify: `src/features/employer/JobPosts.jsx:348-356` (`confirmDeleteJobPost`)
- Test: the existing `src/features/employer/__tests__/JobPosts*.test.jsx` file covering delete (create `JobPosts.delete-paging.test.jsx` next to it if none exists, following neighbors' mock setup)

**Interfaces:**
- Produces: after a successful delete, if the page lost its last row and `page > 1`, the component steps back one page and refetches (same behavior as `NotificationsPage.jsx:207-210`).

- [ ] **Step 1: Failing test** — mock a 2-page list (`pageSize` as the component uses), delete the single row on page 2, assert a refetch for page 1 occurs and the empty page is not rendered. Expected FAIL (today `page` stays 2).
- [ ] **Step 2: Implement** — in `confirmDeleteJobPost`, after `setTotal`: `if (page > 1 && jobs.length === 1) setPage(p => p - 1)` (reads whatever local state names the current page in this file), else keep current behavior. Do not change other handlers.
- [ ] **Step 3: Run the file's tests + lint** — expected PASS.
- [ ] **Step 4: Commit** — `git commit -m "Step back a page when deleting the last employer job row (NP-02)"`

### Task 3: NP-03 — Notifications mark-read empties a page (Low)

**Files:**
- Modify: `src/shared/components/NotificationsPage.jsx:149-160` (single mark-read), `:175-193` (bulk mark-read)
- Test: existing NotificationsPage test file under `src/shared/components/__tests__/`

**Interfaces:**
- Consumes: the delete path's proven pattern (`NotificationsPage.jsx:207-210`).
- Produces: single and bulk mark-read on an unread-filtered page >1 step back one page when the operation empties the page.

- [ ] **Step 1: Failing tests** — one for single mark-read, one for bulk: unread page 2 with one row, mark it read, assert page steps back to 1 and refetches. Expected FAIL.
- [ ] **Step 2: Implement** — mirror the delete path: `if (filters.page > 1 && <rows consumed> === rows.length) setFilters(f => ({ ...f, page: f.page - 1 }))` in both handlers. Bulk uses `succeeded.length === rows.length` only when the filter is unread; if the view is "all", no fallback needed (rows remain visible).
- [ ] **Step 3: Run the component tests** — expected PASS, existing delete-fallback test still passes.
- [ ] **Step 4: Commit** — `git commit -m "Step back a page when marking the last unread notification read (NP-03)"`

### Task 4: NP-04 — Reports shows the previous range's numbers under new dates (Low)

**Files:**
- Modify: `src/features/super-admin/Reports.jsx:39-47` (fetch effect)
- Test: existing Reports test file under `src/features/super-admin/__tests__/` (create `Reports.range-loading.test.jsx` if none, reusing Dashboard.test.jsx mock setup)

- [ ] **Step 1: Failing test** — change `from`/`to` while the first request is pending; assert the summary area enters its loading/empty state immediately (old numbers not rendered). Expected FAIL.
- [ ] **Step 2: Implement** — at effect start: `setSummary(null); setLoading(true)` before the request; keep the existing `cancelled` guard and `.finally`.
- [ ] **Step 3: Run the file's tests** — expected PASS.
- [ ] **Step 4: Commit** — `git commit -m "Clear stale report aggregates while a new range loads (NP-04)"`

### Task 5: NP-05 — failed post-save refresh misreports a committed company save (Low)

**Files:**
- Modify: `src/features/employer/CompanyProfile.jsx:280-283` (save handler)
- Test: existing CompanyProfile test file under `src/features/employer/__tests__/` (create `CompanyProfile.save-refresh.test.jsx` if none)

- [ ] **Step 1: Failing test** — mock `PATCH` success + `getEmployer()` rejection; assert the save success feedback appears and `company` falls back to the PATCH response (`updated`), not the error path. Expected FAIL.
- [ ] **Step 2: Implement** — move the refresh out of the PATCH `try`: `setCompany(updated)` first, then `try { setCompany((await getEmployer()) || updated); } catch { /* keep updated */ }` with a one-line comment.
- [ ] **Step 3: Run the file's tests** — expected PASS.
- [ ] **Step 4: Commit** — `git commit -m "Do not report a saved company profile as failed when the refresh errors (NP-05)"`

### Task 6: NP-07 — User Management stat tiles show zeros when stats fail (Low, real at 90%)

**Files:**
- Modify: `src/features/super-admin/UserManagement.jsx:250` (`getUserStats().catch(() => null)` stays), and the tile render block (~:424-431)
- Test: `src/features/super-admin/__tests__/UserManagement.accountActions.test.jsx` (already mocks `getUserStats`)

- [ ] **Step 1: Failing test** — `getUserStats` rejects; tiles render `—` (not `0`). Expected FAIL.
- [ ] **Step 2: Implement** — tile value: `stats ? stats.total : '—'` (same shape for each tile). No error banner; the table path is unchanged.
- [ ] **Step 3: Run the file's tests** — expected PASS.
- [ ] **Step 4: Commit** — `git commit -m "Show an em dash instead of zeros when user stats fail to load (NP-07)"`

### Task 7: Final verification

- [ ] `npm --prefix server test` → all pass (no new skips).
- [ ] `npm test` → all pass.
- [ ] `npm run lint` → clean.
- [ ] `npm run build` → succeeds.
- [ ] `git log --oneline ba54f5c..HEAD` confirms one commit per task and zero `db/`, `package.json`, `vercel.json` changes (`git diff --stat ba54f5c..HEAD`).
- [ ] Append a fix-status note to `docs/arch/audit/2026-12-04-bug-hunt-second-pass.md` and commit as the last commit.

**Out of scope (not bugs, documented):** NP-06/08/09/10 copy/dead-code/docs cleanups; BH-20/25/36 remainder (already fixed or equal to NP-01); any live-Postgres verification.
