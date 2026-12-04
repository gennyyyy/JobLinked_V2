# Bug Hunt — Second Pass (2026-12-04)

Read-only verification after the 54-finding fix pass. No source changed.

## Verification

- `npm run build` → PASS (1.15s).
- `npm --prefix server test` → 129 passed / 1 skipped files; 1253 passed / 6 skipped tests.
- `npm test` → 307 passed / 1 skipped files; 2487 passed / 7 skipped tests.
- `npm run lint` → clean.
- `git diff --check` → only a CRLF warning.
- `npm --prefix server run test:integration` → 6 skipped (no local Postgres).
- Fix range `ba54f5c..HEAD`: 34 commits, 160 files; **no** `db/`, `package.json`, `server/package.json`, or `vercel.json` changes.
- Leftovers scan: no production references to `supabase.js`, `SidebarAccount`, `listCompanies`, `scoreJob`, or `expires_at`; client `matchJob` remains only in `jobDisplay.js` + tests.

## Findings

### NP-01 — Impossible calendar dates still 500 (Medium)

`Date.parse('2026-02-31')` rolls over to March, so the new `validDate` / `Date.parse` guards accept impossible dates. PostgreSQL rejects them with SQLSTATE **22008**, which the error middleware does not map.

- **Files:** `server/src/util.js` (`validDate`), `server/src/routes/auth.js:48,158`, `server/src/routes/profiles.js:50,427,449`, `server/src/routes/jobs.js:509,610`, `server/src/routes/admin-jobs.js:125`, `server/src/routes/applications.js:168`, `server/src/routes/admin.js:331-338` (audit-log `from`/`to`, regex only), `server/src/app.js:158` (backstop list lacks `22008`).
- **Repro:** `PATCH /api/seekers/me {birthdate:'2026-02-31'}`, `PATCH /api/jobs/:id {deadline:'2026-02-31'}`, `POST /api/applications/:id/status {interviewAt:'2026-02-31T10:00:00+08:00'}`, or `GET /api/admin/audit-logs?from=2026-02-31` → 500.
- **Evidence:** Node prints a finite timestamp for `2026-02-31`; `reports.js` already has the correct `validDay` round-trip helper (line ~109) but it is not shared.
- **Direction:** calendar round-trip validator for every date field + add `22008` to the SQLSTATE backstop. Tests: one 400 per field.

### NP-02 — Employer JobPosts can leave an empty page after deleting the last row (Low)

`src/features/employer/JobPosts.jsx:348-356` removes the row locally and decrements `total`, but never steps back from page >1. Deleting the only row on page 2 leaves an empty table under a live pager. `NotificationsPage` already implements the correct page-fallback pattern (`NotificationsPage.jsx:207-210`); reuse it here.

### NP-03 — Notifications mark-read can leave an empty page (Low)

`src/shared/components/NotificationsPage.jsx:149-160` (single) and `:175-193` (bulk) remove rows from the unread view and decrement totals, but only delete (`:207-210`) steps the page back. Marking the last unread row on page >1 leaves an empty list with `total > 0`. Apply the same page fallback to both mark-read handlers.

### NP-04 — Reports shows the previous range under the new dates while loading (Low)

`src/features/super-admin/Reports.jsx:39-47` does not clear `summary` or set a loading state when `from`/`to` change, so the old aggregates remain under the new period label until the request resolves (or forever if it fails). Set `summary = null` / `loading = true` at fetch start; the existing guard already hides content when invalid.

### NP-05 — A failed post-save refresh reports a committed profile save as failed (Low)

`src/features/employer/CompanyProfile.jsx:280-283`: `setCompany((await getEmployer()) || updated)` runs inside the same `try` as the PATCH. If `getEmployer()` fails after the update committed, the catch shows “Failed to save profile” and the change was actually saved. Wrap the refresh in its own try/catch (fall back to `updated`) or move it outside the failure path.

### NP-06 — Settings copy still promises reference-data editing (Low)

`src/shared/components/AccountSettings.jsx` renders the admin PageHeading description “Configure the reference values and legal documents…”. After BH-26 the Settings page has legal documents only. The shared component is used by every portal, so specialize the description (or the Settings page passes its own) without changing other portals.

### NP-07 — User Management stat tiles silently show zeros on stats failure (Low)

`src/features/super-admin/UserManagement.jsx:250,424-431`: `getUserStats().catch(() => null)` leaves `stats = null`, and every tile renders `0` with no indication. A failed aggregate is indistinguishable from an empty directory. Show “—”/an inline notice when `stats` is null (the table itself still works).

## Residual risks / not code bugs

- **No live-Postgres verification:** the integration suite skipped (no local DB). All new SQL (reports summary, user stats, role-move column maps, notification counts, audit search, employment filters) is covered only by fake-DB SQL-shape assertions. Run the integration suite against a `*_test` database before deploy.
- **Manual smoke list not run** (no seeded dev DB): the six High behaviors are test-covered but not exercised live.
- **Exports cap at 10,000 rows** (`collectPages`) — deliberate, noted in code.
- **Broadcast mail now 100 concurrent sends per batch** — bounded but worth watching SMTP/proxy limits.
- **Other agent's uncommitted work:** `PublicShell.jsx` footer now says “Joblinked V2” (brand casing drift from “JobLinked”) and registration error styling is in flight; left untouched.
- **Flake signal:** `JobPostFormDialog.vocabulary` and `JobPosts.experience` failed once under full-suite parallel load earlier, then passed in isolation and in the last two full runs. Monitor; not reproducible.

*Second pass complete — no source, schema, or config changed.*

---

## Third pass — completeness check (2026-12-04, later)

Re-ran after the worktree settled: `npm run build` PASS, server 1253 passed / 6 skipped, web 2487 passed / 7 skipped, `npm run lint` clean. No DB/dependency/config drift; the only dirty files remain another agent's registration-error/branding edits.

**All 54 fix markers are present in HEAD** (spot-verified: `withVisibleRemarks`, `deadlineFloorError`, `applicantViewer`, `roleReferenceCount`, provider-role sync, `validDate`, per-user saved-jobs key, value-based token erasure, mounted `EmailChangePanel`, `getUserStats`). Contract docs match the new envelopes/endpoints. NP-01…NP-07 are all still reproducible as written; none were accidentally fixed.

Additional low findings from this pass:

- **NP-08 (Low, docs):** `docs/arch/rework/02-api-contract.md` still documents `POST /api/audit` (client-observed login/password events, action allow-list), but no `audit` router exists or is mounted in `server/src/app.js`, and the SPA no longer calls it. Stale contract entry; no runtime caller.
- **NP-09 (Low, dead code):** `matchJob` (`src/shared/utils/jobDisplay.js:72`) is now production-dead after BH-28/39 (only its unit test imports it), and `markAllRead` (`src/shared/services/notifications.js:18`) has no production caller since the notifications page moved to per-row bulk marking. No behavior impact.
- **NP-10 (Low, docs):** the audit-log contract claims `from`/`to` invalid values are always 400; NP-01 shows impossible calendar dates still 500, so the contract is currently false for that input class.

No other functional bugs surfaced in this pass. Residual risks from the second pass stand (no live-Postgres run; manual smoke not performed).

---

## Fix pass (2026-12-04, later)

NP-01�NP-05 and NP-07 implemented per `docs/plan/done/2026-12-04-real-bug-fixes-pass2.md`. One commit per task:

| Finding | Commit | Result |
|---|---|---|
| NP-01 | `c176524` | Shared `validDay` (strict YYYY-MM-DD + calendar round-trip) on birthdate, deadline, interviewAt date part, seeker child dates, audit-log dates; SQLSTATE `22008` added to the backstop. 22 new red tests, contract updated. |
| NP-02 | `4b488bb` | Employer job delete steps back when it empties page >1. |
| NP-03 | `aa91906` | Notification mark-read (single/bulk) steps back on the unread view. |
| NP-04 | `a2817fa` | Report aggregates render only for the range they were fetched for (derived-range; `react-hooks/set-state-in-effect` forbids the effect-setState version). |
| NP-05 | `10d6992` | Company save keeps the PATCH response when the post-save refresh fails. |
| NP-07 | `ca07ea6` | Stat tiles render `�` instead of zeros when the aggregate fails. |

Verification after the last commit: server **1277 passed / 6 skipped** (130 files), web **2517 passed / 7 skipped** (311 files), `npm run lint` clean, `npm run build` OK, no `db/`, `package.json`, or `vercel.json` changes in `ba54f5c..HEAD`. Integration suite still skipped (no local test DB; `server/.env` points at production).

Not fixed by design: NP-06/08/09/10 (copy, stale contract, dead exports, third-pass docs note) � reclassified as not bugs in `2026-12-04-findings-verification.md`.
