# Bug-Hunt Fixes (2026-12-04) Implementation Plan

> **Status:** Implemented, tested, and verified 2026-12-04. All 27 tasks plus four follow-up corrections landed; see the audit's “Fix status” table (`docs/arch/audit/2026-12-04-bug-hunt.md`) for commits and suite evidence.

> **For agentic workers:** REQUIRED: implement task-by-task via dispatched subagents (OpenCode roster: `backend` / `frontend`), one task per dispatch, with the plan file and the audit as the only specs. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all 54 findings from `docs/arch/audit/2026-12-04-bug-hunt.md` in six sequenced waves, without schema changes and without regressing existing behavior.

**Architecture:** Waves follow the audit's fix order (High → visibility/moderation → validation → data/scale → compliance/UX → hygiene). Repeated guards collapse into shared helpers where the audit names the same pattern (CSV encoder, deadline floor, admin publish transition, SQLSTATE mapping); everything else is a local fix at the layer that owns it. All six product decisions below chose schema-free options, so no migration is required anywhere in this plan.

**Tech Stack:** Express + pg + Vitest (server, `npm --prefix server test`); React 19 + Vitest/RTL (web, `npm test`); JavaScript only.

**Spec:** `docs/arch/audit/2026-12-04-bug-hunt.md` (read it first — every task argues from its BH-IDs) plus the decision record below. API contract changes are mirrored in `docs/arch/rework/02-api-contract.md` inside the same task.

## Decision record (confirmed 2026-12-04)

| ID | Decision |
|---|---|
| D1 (BH-02) | `employer_notes` stays internal. Seeker-facing surfaces exclude it; no schema change. |
| D2 (BH-07) | Applicant/seeker PII admin reads require `users.manage`; `dashboard.view` keeps stats only. |
| D3 (BH-26) | Delete the two dead Settings reference-data editors; lists stay code constants + DB CHECK. |
| D4 (BH-06/29) | Read-time gate: public job surfaces require employer `status='active'` + `accreditation_status='approved'`; badges render truthfully from embedded status; no auto-unpublish. |
| D5 (BH-46) | Mount the existing EmailChangePanel in the portal account tabs; delete the other dead files. |
| D6 (BH-14) | Broadcast copy corrected (in-app only; no expiry field); no schema change. |

**Assumptions (reversible, stated so a reviewer can veto):**
- A1 (BH-32): education stays optional everywhere — registration already treats it as optional; the profile save stops requiring it.
- A2 (BH-52): portal logo links to the role home; `PublicRoute`/ADR-021 behavior unchanged.
- A3 (BH-20): interview times travel with an explicit `+08:00` offset; inputs render Manila wall time.
- A4 (BH-48): public "Job seekers" count switches to active accounts only (the number will drop).
- A5 (BH-09): an expired published job 404s for public/seeker viewers; owner/admin keep access.
- A6 (BH-27): saved-jobs key becomes per-user (`joblinked.savedJobs.<userId>`), migrated once from the legacy key.
- A7 (BH-51): Login consumes the apply intent only inside event handlers; the already-signed-in redirect goes straight to the portal home.

## Global Constraints

- JavaScript only, no TypeScript. No `db/schema.sql` or migration changes anywhere in this plan. If a task proves a schema change is unavoidable, **stop and escalate** — do not improvise one.
- Concurrent agents own these files — do not start a task touching them until that plan has landed, and re-read current files at every dispatch regardless:
  - `src/features/job-seeker/Profile.jsx`, `src/features/auth/*Step*.jsx` → wait for `docs/plan/2026-12-04-remove-jobseeker-full-name-field.md` (+ registration-error-highlight plan) → gates Tasks 25.
  - `server/src/matching/score.js` and the `jobs.js` ranked branch → wait for `docs/plan/2026-12-04-ranked-skills-text-matching.md` → gates Task 27.
- Every task ends with its named regression tests passing and the relevant suite(s) green: server tasks `npm --prefix server test`, web tasks `npm test`, plus `npm run lint` before every commit.
- Never delete or weaken an existing test; no new eslint suppressions.
- One commit per task; imperative subject naming the BH-ID(s), e.g. `Fix job notification fan-out parameter indexing (BH-01)`.

## Review Focus

Failure modes the audit implies that no single existing test covers — each is pinned by the task named:

1. Repeated query keys (`?skills=a&skills=b`, `?role=constructor`) must answer 400, never 500 → Task 13.
2. A promoted super-admin must reach admin routes on their next request → Task 3.
3. Deleting a custom role referenced only by a pending invite must 409 and leave the invite's grant intact → Task 4.
4. A direct link to an expired published job must 404 for public/seeker viewers and 200 for owner/admin → Task 7.
5. With the Turnstile script blocked, sign-in must proceed without a captcha header → Task 15.

## File structure (new files only where a boundary is missing)

| New | Responsibility |
|---|---|
| `src/shared/utils/csv.js` (+ test) | The one browser CSV encoder (quote-doubling + formula prefix), shared by every client export. |
| `src/shared/utils/__tests__/csv.test.js` | Encoder contract. |

Everything else modifies existing files; no server module is created.

---

## Wave 1 — High severity

### Task 1: Notification fan-out parameter indexing (BH-01)

**Files:**
- Modify: `server/src/routes/jobs.js` (`notifyMatchingSeekers`, ~lines 372-390)
- Test: `server/src/__tests__/notify-matching.test.js`

**Interfaces:** Produces: unchanged function signature; emitted SQL now binds `title` at `$vals.length + 1` and `message` at `$vals.length + 2` (link stays at `$vals.length`).

- [ ] **Step 1: Failing test** — in `notify-matching.test.js`, add a shared assertion used by every case: collect all `$n` matches from the emitted SQL and expect `Math.max(...ns) === params.length`. Existing param-order tests (link idx 2, title 3, message 4 for the skills+location case) stay.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- notify-matching` → FAIL (SQL references one past `params.length`).
- [ ] **Step 3: Implement** — fix the two placeholder indices; replace the fully silent `catch` with `logger.error('job_notify_failed', { jobId: job?.id, message: e?.message })` (import `logger`).
- [ ] **Step 4: Verify pass** — `npm --prefix server test -- notify-matching notify-duplicate-guard jobs.notify-cap` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Fix job notification fan-out parameter indexing (BH-01)"`

### Task 2: Internal notes stay internal (BH-02, D1)

**Files:**
- Modify: `server/src/routes/applications.js` (seeker-facing select), `server/src/routes/account.js` (seeker export), `src/features/job-seeker/Applications.jsx`
- Test: `server/src/routes/applications.seeker-privacy.test.js` (new; follow the fixture style of `applications.crud.test.js`), `src/features/job-seeker/__tests__/Applications.test.jsx`
- Contract doc: `docs/arch/rework/02-api-contract.md` (`/applications/mine` payload no longer carries `employer_notes`)

**Interfaces:** Consumes: existing `appSelect(seekerJoin, withHistory)`. Produces: `appSelect(false, …)` returns explicit columns `a.id, a.job_id, a.seeker_id, a.status, a.applied_at, a.updated_at, a.interview_at, a.interview_instructions` (+ history embed) — everything `/applications/mine`, `/applications/:id/history` ownership checks, and the seeker UI read today, minus `employer_notes`.

- [ ] **Step 1: Failing tests** — server: seeker GET `/applications/mine` rows have no `employer_notes` key while employer GET `/applications/company/:id` rows still do; seeker `/account/export` applications lack `employer_notes`. Web: an application with `employer_notes` renders no "Note from employer" block.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- applications.seeker-privacy` and `npm test -- Applications` → FAIL.
- [ ] **Step 3: Implement** — explicit column list for the `seekerJoin=false` variant (ownership check in `/applications/:id/history` still reads `a.seeker_id`/`a.job_id` from it); drop the key from the export object; delete the seeker dialog's notes block.
- [ ] **Step 4: Verify pass** — both suites green; `npm --prefix server test -- applications` full family PASS.
- [ ] **Step 5: Commit** — `git commit -m "Keep employer recruitment notes internal (BH-02)"`

### Task 3: Promotion syncs the provider role (BH-03)

**Files:**
- Modify: `server/src/routes/admin-users.js` (`POST /admin/users/:id/role`)
- Test: `server/src/__tests__/admin.users.promotion.test.js` (new; mint principals the way `helpers/auth.js` does)

**Interfaces:** Produces: invariant `auth."user"."role' = 'super-admin'` ⇔ target DB role is super-admin, maintained by the role-move route (invite route already complies).

- [ ] **Step 1: Failing test** — promote employer→super-admin: within the same request, `auth."user"."role"` becomes `'super-admin'`; demote super-admin→employer: it becomes `null`; round-trip preserves both.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- admin.users.promotion` → FAIL (column untouched).
- [ ] **Step 3: Implement** — inside the existing `withTransaction`, after the upsert, `update auth."user" set "role" = $2 where "id" = $1` with `'super-admin'`/`null` per the new role (the invite route already writes this table directly in a transaction, so this is the established pattern).
- [ ] **Step 4: Verify pass** — `npm --prefix server test -- admin.users` PASS (incl. existing `b2-role-move` suite).
- [ ] **Step 5: Commit** — `git commit -m "Sync Better Auth role on admin role moves (BH-03)"`

### Task 4: Custom-role deletion guards (BH-04)

**Files:**
- Modify: `server/src/routes/admin-reference.js`
- Test: `server/src/__tests__/admin.roles.delete.test.js` (new)

**Interfaces:** Produces: `roleReferenceCount(id)` — one SQL count over `super_admins ∪ employers ∪ job_seekers ∪ admin_invites` where `custom_role_id = $1`. Both delete paths consume it.

- [ ] **Step 1: Failing tests** — `DELETE /admin/roles/:id` referenced only by an `admin_invites` row → 409 and the invite's `custom_role_id` intact; `DELETE /admin/reference/:id` on an assigned custom_role → 409 `Role is still assigned to N account(s); unassign it first`; on an unreferenced custom_role → 200; existing tagged-admin 404 oracle guard unchanged.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- admin.roles.delete` → FAIL.
- [ ] **Step 3: Implement** — add `roleReferenceCount`; `DELETE /admin/roles/:id` swaps its three-table count for it; `DELETE /admin/reference/:id` calls it for `custom_role` rows before deleting (after the existing oracle guard).
- [ ] **Step 4: Verify pass** — `npm --prefix server test -- admin.roles admin.permissions` PASS.
- [ ] **Step 5: Commit** — `git commit -m "Guard custom-role deletion against assignments and invites (BH-04)"`

### Task 5: Shared browser CSV encoder (BH-05)

**Files:**
- Create: `src/shared/utils/csv.js`, `src/shared/utils/__tests__/csv.test.js`
- Modify: `src/features/super-admin/Applications.jsx`, `Logs.jsx`, `Employees.jsx`, `Reports.jsx` (swap the inline quoter)
- Test: `src/features/super-admin/__tests__/ReportsCsv.test.jsx` (extend)

**Interfaces:** Produces: `toCSV(rows: (string|number)[][]) -> string` — semantics identical to `server/src/routes/reports.js:97-102`: skip leading spaces; if the first significant char is `=`, `+`, `-`, `@`, `\t`, `\r` prefix an apostrophe; double embedded `"`; wrap every cell in quotes; join `,` then `\n`.

- [ ] **Step 1: Failing tests** — unit: cells `=cmd` → `"'=cmd"`, `+1`, `-x`, `@x`, tab/CR-prefixed get the apostrophe, `a"b` → `"a""b"`, plain text unchanged; component: Applications export with job title `=HYPERLINK("x")` produces a leading `'`.
- [ ] **Step 2: Verify fail** — `npm test -- csv ReportsCsv` → FAIL.
- [ ] **Step 3: Implement** — one module, four call-site swaps (delete each inline `.map(cell => \`"\${...}"\`)` helper).
- [ ] **Step 4: Verify pass** — `npm test -- csv ReportsCsv Applications Logs Employees` PASS.
- [ ] **Step 5: Commit** — `git commit -m "Escape CSV formula injection in browser exports (BH-05)"`

### Task 6: Employer-status visibility gate + truthful badges (BH-06, BH-29; D4)

**Files:**
- Modify: `server/src/routes/jobs.js` (list where-clause, `by-ids`, `loadJob`/`canViewJob`, `embed`, `POST /applications` exists-guard lives in `server/src/routes/applications.js`), `server/src/routes/aiMatch.js` (pool query), `src/shared/components/JobCard.jsx`, `src/features/public-site/PublicJobDetail.jsx`, `src/features/public-site/PublicEmployerProfile.jsx`
- Test: `server/src/routes/jobs.visibility.test.js` (unit cases), `server/src/__tests__/jobs.employer-status.test.js` (new route/SQL contract), `server/src/__tests__/applications.crud.test.js` (extend), `src/shared/components/__tests__/JobCard.test.jsx`, `src/features/public-site/__tests__/PublicJobDetail.sections.test.jsx` (extend)
- Contract doc: `docs/arch/rework/02-api-contract.md` — embed now carries `employers.accreditation_status`; public surfaces exclude non-accredited/inactive employers' jobs.

**Interfaces:** Consumes: employer join already present in every job query. Produces: `embed().employers.accreditation_status` on every job row; `canViewJob(job, user)` enforces employer active+approved for non-owner/non-admin viewers.

- [ ] **Step 1: Failing tests** — server: anonymous and job-seeker `GET /jobs`, `/jobs/by-ids`, `GET /jobs/:id`, and `POST /ai/job-match` omit a published job whose employer is `suspended` or accreditation ≠ `approved`; super-admin and (active, accredited) owner still see theirs; `POST /applications` to such a job → 400 `This job is not accepting applications`. Web: `JobCard` shows "Verified employer" only when `employers.accreditation_status === 'approved'`; `PublicJobDetail`/`PublicEmployerProfile` render `VerifiedBadge` conditionally on the fetched status (employer profile already has the field; detail gets it via embed).
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- jobs.visibility applications.crud` and `npm test -- JobCard PublicJobDetail` → FAIL.
- [ ] **Step 3: Implement** — add `and e.status = 'active' and e.accreditation_status = 'approved'` to the public branches of the four queries (list where-clause only for non-super-admin callers, `by-ids`, aiMatch pool); extend `canViewJob` with the same check using the employer columns added to `loadJob`'s select; add the exists-guard to the application INSERT…SELECT; add `e.accreditation_status` to every select feeding `embed` and to `embed()` itself; frontend conditionals.
- [ ] **Step 4: Verify pass** — `npm --prefix server test -- jobs applications aiMatch` PASS; `npm test -- JobCard PublicJobDetail PublicEmployerProfile` PASS.
- [ ] **Step 5: Commit** — `git commit -m "Gate public jobs on employer status and accreditation (BH-06, BH-29)"`

---

## Wave 2 — Visibility & moderation correctness

### Task 7: Expired detail 404 (BH-09; A5)

**Files:**
- Modify: `server/src/routes/jobs.js` (`canViewJob`)
- Test: `server/src/routes/jobs.expired.test.js` (extend)

**Interfaces:** Consumes: `loadJob` row (has `deadline`). Produces: non-owner/non-admin `GET /jobs/:id` on a published job with `deadline < current_date` → 404; owner/admin → 200.

- [ ] **Step 1: Failing tests** — anon and seeker GET of an expired published job → 404; owner and super-admin → 200; non-expired behavior unchanged.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- jobs.expired` → FAIL.
- [ ] **Step 3: Implement** — one added clause in `canViewJob` (`job.deadline && job.deadline < today-Manila` → false for non-owner/admin). No frontend change needed (A5: seeker-side `deadlinePassed` UI becomes unreachable but harmless — leave it).
- [ ] **Step 4: Verify pass** — `npm --prefix server test -- jobs.expired jobs.visibility` PASS.
- [ ] **Step 5: Commit** — `git commit -m "Hide expired vacancies from public detail (BH-09)"`

### Task 8: Deadline floor on publish (BH-10)

**Files:**
- Modify: `server/src/routes/jobs.js` (POST published, PATCH entering published, `/:id/status` published) and `server/src/routes/admin-jobs.js` (consumed via Task 10's shared transition)
- Test: `server/src/routes/jobs.create.test.js`, `server/src/routes/jobs.status.test.js` (extend)

**Interfaces:** Produces: `deadlineFloorError(deadline)` in `jobs.js` — `null` when empty/null; `'deadline must be today or later'` when `deadline <` today in `Asia/Manila` (computed with `toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })`). Rule: enforced only on creation-with-published and transitions into `published`; content-only edits of an already-published job are not gated.

- [ ] **Step 1: Failing tests** — POST `{status:'published', deadline: yesterday}` → 400; PATCH draft→published with yesterday → 400; `/:id/status` published with yesterday → 400; content-only edit of a published job carrying a stale deadline → 200; null/future deadlines → 201/200.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- jobs.create jobs.status` → FAIL.
- [ ] **Step 3: Implement** — helper + three call sites (admin path wired in Task 10).
- [ ] **Step 4: Verify pass** — both suites PASS.
- [ ] **Step 5: Commit** — `git commit -m "Reject publishing vacancies with past deadlines (BH-10)"`

### Task 9: PESO remarks off the employer allowlist (BH-11)

**Files:**
- Modify: `server/src/routes/jobs.js` (POST `JOB_COLS` loop and PATCH loop skip `remarks` for non-super-admin)
- Test: `server/src/routes/jobs.employer-remarks.test.js` (new)

**Interfaces:** Produces: employer writes can never create or alter `remarks`; super-admin writes (own `JOB_COLS` allowlist in `admin-jobs.js`) unchanged; `writeStatus` semantics unchanged.

- [ ] **Step 1: Failing tests** — employer POST with `remarks` → stored row keeps `remarks = null`; employer PATCH `{remarks:'x'}` → existing admin remarks preserved; super-admin PATCH `{remarks}` still writes.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- jobs.employer-remarks` → FAIL.
- [ ] **Step 3: Implement** — in both loops: `if (c === 'remarks' && req.user.role !== 'super-admin') continue;`
- [ ] **Step 4: Verify pass** — `npm --prefix server test -- jobs` PASS.
- [ ] **Step 5: Commit** — `git commit -m "Make PESO remarks admin-only on job writes (BH-11)"`

### Task 10: One admin publish transition (BH-35)

**Files:**
- Modify: `server/src/routes/admin-jobs.js`
- Test: `server/src/__tests__/admin.jobs.patch.test.js` (extend; publish cases)

**Interfaces:** Consumes: `deadlineFloorError` (Task 8), `notifyMatchingSeekers`, `notifyUser`. Produces: `adminEnterPublished(client, job, adminId)` — the single path for entering `published` from both the generic PATCH and `/admin/jobs/:id/publish`.

- [ ] **Step 1: Failing tests** — admin PATCH `{status:'published'}` on a held job resolves open `job_prohibited_flags` and notifies the employer (currently neither); `/publish` on a job whose employer is unaccredited → 409; `/publish` with a past deadline → 400 (Task 8 rule); unpublish path unchanged.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- admin.jobs.patch` → FAIL.
- [ ] **Step 3: Implement** — extract the transition (accreditation check via `employers.accreditation_status`, deadline floor, flag resolution, employer notification); call it from both sites; keep the PATCH's fee-hold override (admin reviewed) but still resolve flags.
- [ ] **Step 4: Verify pass** — `npm --prefix server test -- admin.jobs admin-jobs` PASS.
- [ ] **Step 5: Commit** — `git commit -m "Unify admin publish invariants and side effects (BH-35)"`

### Task 11: Application history ascending (BH-08)

**Files:**
- Modify: `server/src/routes/applications.js` (history route `order by changed_at asc`)
- Test: `server/src/__tests__/applications.crud.test.js` (extend the history case)

**Interfaces:** Produces: `GET /applications/:id/history` oldest-first, so `ApplicationTimeline`'s existing "last item = current" rendering is correct with zero frontend changes.

- [ ] **Step 1: Failing test** — history with Applied→Interview rows returns `[{Applied},{Interview}]` in that order.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- applications.crud` → FAIL.
- [ ] **Step 3: Implement** — swap the sort direction; confirm no other consumer relies on desc (grep `getApplicationHistory` — only `ApplicationTimeline`).
- [ ] **Step 4: Verify pass** — `npm --prefix server test -- applications` PASS; `npm test -- ApplicationTimeline` still PASS.
- [ ] **Step 5: Commit** — `git commit -m "Return application history oldest-first (BH-08)"`

### Task 12: Applicant PII behind users.manage (BH-07; D2)

**Files:**
- Modify: `server/src/routes/admin.js` (three route chains), `docs/arch/rework/02-api-contract.md`
- Test: `server/src/__tests__/permission-enforcement.test.js`, `server/src/__tests__/admin.guards.test.js` (extend)

**Interfaces:** Produces: `/admin/applications`, `/admin/employees`, `/admin/seekers/:id/{education,experience,employment}` require `users.manage`; `/admin/stats` and `/admin/companies` unchanged.

- [ ] **Step 1: Failing tests** — custom role holding only `dashboard.view` → 403 on all three families and 200 on `/admin/stats`; same role plus `users.manage` → 200. Seeded break-glass admin unaffected.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- permission-enforcement admin.guards` → FAIL.
- [ ] **Step 3: Implement** — swap the chain member to `requirePermission('users.manage')`. Ops note (goes in the commit body + contract doc): existing custom roles that used these pages must be re-granted `users.manage`.
- [ ] **Step 4: Verify pass** — both suites PASS.
- [ ] **Step 5: Commit** — `git commit -m "Require users.manage for applicant PII reads (BH-07)"`

---

## Wave 3 — Validation & error mapping

### Task 13: Input-validation family + SQLSTATE backstop (BH-22, 23, 24, 25, 36)

**Files:**
- Modify: `server/src/routes/admin-jobs.js`, `server/src/routes/profiles.js`, `server/src/routes/admin-users.js`, `server/src/routes/auth.js`, `server/src/routes/admin-reference.js`, `server/src/app.js`, `server/src/util.js`
- Test: `server/src/__tests__/validation-backstop.test.js` (new; one route-level case per item)

**Interfaces:** Produces: `validDate(v)` in `util.js` (Date.parse + finite check, same rule `profiles.js` uses for `birthdate`) reused by auth + profiles; SQLSTATE→400 mapping in the error middleware for `22P02`, `22007`, `22003`, `23514`; `e.status === 415` handled like 400.

- [ ] **Step 1: Failing tests** — exact requests, all expecting 400 (not 500):
  `PATCH /api/admin/jobs/:id {salary_min:'abc'}`; `POST /api/seekers/me/experience {start_date:'not-a-date'}`; `{start_date:'2024-01-01', end_date:'2023-01-01'}`; education `{start_year:2024, end_year:2020}`; `PATCH /api/admin/users/<seekerId> {accreditation_status:'approved'}`; `POST /api/auth/pending-signup {birthdate:'not-a-date'}`; `POST /api/admin/reference/skill {value:'ok', sort_order:'abc'}`; `POST /api/admin/users/:id/role {role:'constructor'}` → 400; JSON body with `charset=iso-8859-1` → 400.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- validation-backstop` → FAIL (500s today).
- [ ] **Step 3: Implement** — admin-jobs salary guard mirrors `jobs.js:534-537`; seekerChild date parse + order checks (both POST and PATCH, education years too); admin-users EDITABLE becomes table-aware (`accreditation_*` only when `table === 'employers'` → else 400); auth validates `birthdate` via `validDate`; admin-reference POST mirrors the PATCH value/sort rules; `USER_TABLES` lookups use `Object.hasOwn` (list filter + role move); middleware maps 415 and the four SQLSTATEs to `err(res, 400, 'BAD_REQUEST', 'Invalid request')`.
- [ ] **Step 4: Verify pass** — `npm --prefix server test` full suite PASS (the backstop must not swallow deliberate 4xx contracts).
- [ ] **Step 5: Commit** — `git commit -m "Validate admin/seeker input and map SQLSTATEs to 400 (BH-22..25, BH-36)"`

### Task 14: Interview fields — explicit clear + Manila offset (BH-20, 21; A3)

**Files:**
- Modify: `server/src/routes/applications.js` (status route body semantics), `src/features/employer/Applicants.jsx`
- Test: `server/src/__tests__/applications.crud.test.js` (extend), `src/features/employer/__tests__/Applicants.interview.test.jsx` (extend)

**Interfaces:** Produces: presence semantics via `Object.hasOwn(body, key)` for `interviewAt`, `interviewInstructions`, `employerNotes` (present → apply as given, `null` clears; absent → untouched); client sends `interviewAt` as `\`${YYYY-MM-DDTHH:mm}:00+08:00\`` and renders stored ISO as Manila wall time in the input.

- [ ] **Step 1: Failing tests** — server: status→Interview with `interviewAt` stores it; status→Applied with explicit `interviewAt: null` clears `interview_at`/`interview_instructions`; status→Applied with the key absent leaves them untouched. Web: given a stored UTC ISO, the input shows the Manila wall time; submitted payload ends `+08:00`; leaving Interview sends explicit nulls.
- [ ] **Step 2: Verify fail** — both suites FAIL.
- [ ] **Step 3: Implement** — swap the three `!== null` checks for `Object.hasOwn`; client input value via `new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila', … })` → `YYYY-MM-DD HH:mm` → `'T'` join; payload appends the offset.
- [ ] **Step 4: Verify pass** — both suites PASS.
- [ ] **Step 5: Commit** — `git commit -m "Clearable, timezone-explicit interview scheduling (BH-20, BH-21)"`

### Task 15: Captcha fail-open (BH-16)

**Files:**
- Modify: `src/shared/components/Turnstile.jsx` (add `onFail`), `src/features/auth/Login.jsx`, `ForgotPassword.jsx`, `JobSeekerRegister.jsx`, `EmployerRegister.jsx`
- Test: `src/features/auth/__tests__/Login.test.jsx`, `ForgotPassword.test.jsx` (extend; both already mock the turnstile module)

**Interfaces:** Consumes: `useCaptcha().fail()` (exists, unused). Produces: script-load failure → `fail()` → `unavailable=true`; forms gate on `captcha.required && !captcha.token && !captcha.unavailable` and submit without the `x-captcha-response` header.

- [ ] **Step 1: Failing tests** — mock `loadTurnstile` rejection in Login: submit succeeds and `signIn` is called without a captcha token; same shape for ForgotPassword.
- [ ] **Step 2: Verify fail** — `npm test -- Login ForgotPassword` → FAIL (blocked today).
- [ ] **Step 3: Implement** — thread `onFail={captcha.fail}`; adjust the four gates.
- [ ] **Step 4: Verify pass** — `npm test -- Login ForgotPassword JobSeekerRegister EmployerRegister` PASS.
- [ ] **Step 5: Commit** — `git commit -m "Fail open when the captcha widget cannot load (BH-16)"`

---

## Wave 4 — Data, scale, product decisions

### Task 16: Role moves carry the profile (BH-13)

**Files:**
- Modify: `server/src/routes/admin-users.js` (role move insert + upsert SET list)
- Test: `server/src/__tests__/admin.users.promotion.test.js` (extend; same file as Task 3)

**Interfaces:** Consumes: source `profile` from `findUserTable`. Produces: per-target explicit column maps (no information_schema reflection):
- → employer: name parts, phone, all address fields, plus (when the source was an employer) `company_name, industry, company_email, website, description, representative_*`; missing columns take schema defaults.
- → job-seeker: name parts, phone, address, `nationality, birthdate, headline, education_summary, experience_summary, skills, employment_status, field, preferred_position, preferred_location`.
- → super-admin: name parts only.
- When the target is employer and no `employer_accreditations` row exists for the id → insert a pending one (mirrors provision).

- [ ] **Step 1: Failing tests** — seeker→employer: row carries copied phone/address and a pending accreditation row; employer→seeker→employer round-trip preserves fields; the `on conflict (id)` branch restores the same columns.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- admin.users.promotion` → FAIL.
- [ ] **Step 3: Implement** — build `insertColumns`/`upsertSet` from the map; accreditation insert inside the same transaction.
- [ ] **Step 4: Verify pass** — `npm --prefix server test -- admin.users` PASS (incl. B2 round-trip suite).
- [ ] **Step 5: Commit** — `git commit -m "Preserve profile data and accreditation on role moves (BH-13)"`

### Task 17: First-login employer fallback → recovery page (BH-12)

**Files:**
- Modify: `src/features/employer/CompanyProfile.jsx`
- Test: `src/features/employer/__tests__/CompanyProfile.required.test.jsx` (extend)

**Interfaces:** Consumes: `/complete-registration?role=employer` (existing consent flow). Produces: no `provision()` call from this page.

- [ ] **Step 1: Failing test** — `getEmployer()` → null renders a notice linking to `/complete-registration?role=employer`; `provision` is never called.
- [ ] **Step 2: Verify fail** — `npm test -- CompanyProfile` → FAIL.
- [ ] **Step 3: Implement** — replace the else-branch provision call with the notice + link (the consent checkbox lives on the recovery page; the old path silently dropped website/description and could hit CONSENT_REQUIRED).
- [ ] **Step 4: Verify pass** — `npm test -- CompanyProfile` PASS.
- [ ] **Step 5: Commit** — `git commit -m "Route employer first-login through complete-registration (BH-12)"`

### Task 18: Employment oversight stats + server paging (BH-17)

**Files:**
- Modify: `server/src/routes/admin.js` (add `GET /admin/employees/stats`; add `status` + `employment_type` filters to `/admin/employees`), `src/shared/services/admin.js`, `src/features/super-admin/Employment.jsx`
- Test: `server/src/__tests__/admin.stats.test.js` or `admin.pagination.test.js` (extend), `src/features/super-admin/__tests__/Employment.test.jsx` (extend)
- Contract doc: `docs/arch/rework/02-api-contract.md`

**Interfaces:** Produces: `GET /admin/employees/stats` → `{ total, active, terminated, employers, barangays, types: string[] }` (SQL aggregates over all rows; chain = `users.manage` per Task 12). `/admin/employees` accepts validated `status` ('Accepted'|'Terminated') and `employment_type` filters plus `page/pageSize`.

- [ ] **Step 1: Failing tests** — with 30 accepted rows: stats report 30/`active:30`; page 2 returns rows 9-16 (pageSize 8); status filter narrows; type filter narrows. Frontend: stats render from the endpoint, Pager drives server pages.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- admin.stats` + `npm test -- Employment` → FAIL.
- [ ] **Step 3: Implement** — SQL with `count(*) filter (where …)`; page passes `page/pageSize/status/type`; page derives type options from `stats.types`.
- [ ] **Step 4: Verify pass** — both suites PASS.
- [ ] **Step 5: Commit** — `git commit -m "Employment oversight on server aggregates and paging (BH-17)"`

### Task 19: Notifications envelope + unread total (BH-18 notifications)

**Files:**
- Modify: `server/src/routes/notifications.js`, `src/shared/services/notifications.js`, `src/shared/components/NotificationBell.jsx`, `NotificationsPage.jsx`, `src/shared/components/TopNavLayout.jsx`
- Test: `server/src/routes/notifications.routes.test.js` (extend), `src/shared/components/__tests__/NotificationBell.test.jsx`, `NotificationsPage` tests (extend)
- Contract doc: `docs/arch/rework/02-api-contract.md` — **envelope change**: `GET /notifications/mine` → `{ data, total, unread, page, pageSize }`.

**Interfaces:** Produces: params `page` (default 1), `pageSize` (default 50, max 200), `search` (ilike over title/message), `unreadOnly` unchanged; `unread` counts all unread regardless of paging/filtering.

- [ ] **Step 1: Failing tests** — with 60 rows: `total:60`, `unread` correct, page 2 returns the older 10; `search` narrows `data` but not `unread`; `unreadOnly` filters data only. Web: bell badge uses `unread`; page Pager drives server pages and shows server `total`.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- notifications.routes` + `npm test -- NotificationBell NotificationsPage TopNavLayout` → FAIL.
- [ ] **Step 3: Implement** — envelope + count queries (`count(*) filter (where not is_read)`); service returns envelope; bell/page/threaded call sites updated (TopNavLayout badge = `unread`).
- [ ] **Step 4: Verify pass** — both suites PASS.
- [ ] **Step 5: Commit** — `git commit -m "Paginate notifications and expose a true unread total (BH-18)"`

### Task 20: Admin/employer lists on server paging (+ search) (BH-18, 40, 41)

**Files:**
- Modify: `server/src/routes/admin.js` (`search` on audit-logs over actor/action/entity), `server/src/routes/admin-jobs.js` (`search` over title/company), `server/src/routes/admin-reference.js`? no — `server/src/routes/profiles.js`? no — accreditation search lives in `admin.js`'s accreditations route; `server/src/routes/jobs.js` (`search` on `/employers/:employerId/jobs`, owner/admin only, ilike over title/description/requirements/office/location)
- Modify: `src/features/super-admin/Accreditation.jsx`, `JobPosts.jsx`, `Applications.jsx`, `Logs.jsx`, `src/features/employer/JobPosts.jsx`, `src/shared/services/admin.js`, `src/shared/services/jobs.js`
- Test: extend `server/src/__tests__/admin.pagination.test.js`, `jobs.employer-list.test.js`; web: `Accreditation.test.jsx`, `JobPosts.search.test.jsx` (employer), `Logs.test.jsx`, `Applications.test.jsx`
- Contract doc: `docs/arch/rework/02-api-contract.md`

**Interfaces:** Produces: every listed page passes `page` on Pager change and renders the server `total`; new `search` params as above (validated/escaped via `likeFilter`).

- [ ] **Step 1: Failing tests** — server: each new `search` matches its documented columns and escapes `%`/`_`; page 2 of each list returns different rows. Web: Pager change triggers a fetch with the new page; employer search over a description-only keyword returns the job.
- [ ] **Step 2: Verify fail** — relevant suites FAIL.
- [ ] **Step 3: Implement** — server params first, then per-page wiring (keep each page's diff to: state `page` → fetch key → `total` from envelope). Employer JobPosts drops the client-side search over card rows.
- [ ] **Step 4: Verify pass** — `npm --prefix server test -- admin.pagination jobs.employer-list` + `npm test -- Accreditation JobPosts Logs Applications` PASS.
- [ ] **Step 5: Commit** — `git commit -m "Server-side paging and search for admin and employer lists (BH-18, BH-40, BH-41)"`

### Task 21: Reports from SQL (BH-19, BH-45)

**Files:**
- Modify: `server/src/routes/reports.js` (add `GET /admin/reports/summary`), `src/shared/services/admin.js`, `src/features/super-admin/Reports.jsx` (drop `'Hired'`), `src/features/super-admin/Dashboard.jsx` (drop `'Hired'`)
- Test: `server/src/routes/reports.summary.test.js` (new), `src/features/super-admin/__tests__/ReportsCsv.test.jsx` (extend)
- Contract doc: `docs/arch/rework/02-api-contract.md`

**Interfaces:** Produces: `GET /admin/reports/summary?from&to` (dates `YYYY-MM-DD`, validated, span ≤ 3660 days) → `{ vacancies, openings, applications, placements, months: [{month, applications, placements}], barangaySeekers/barangayVacancies/barangayApplications/barangayPlacements: [{key, count}], employmentTypes: [{name, value}] }`. Definitions match the audit: vacancies = published with `created_at` in range; applications by `applied_at`; placements = in-range applications with status `Placed` (the `'Hired'` branch is dead — removed); months = month buckets spanning from..to (cap 24).

- [ ] **Step 1: Failing tests** — seeded rows across two months and three barangays: every aggregate matches; out-of-range rows excluded; months span the selected range (not "last 6 calendar months"); invalid range → 400. Web: page renders from the endpoint; barangay table zips the constant 24 list with `barangay*` aggregates; CSV export uses the summary rows through the Task 5 encoder.
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- reports.summary` + `npm test -- ReportsCsv` → FAIL.
- [ ] **Step 3: Implement** — SQL aggregates with `date_trunc('month', …)` bucketing; page swaps its client-side `useMemo` math for the endpoint.
- [ ] **Step 4: Verify pass** — both suites PASS.
- [ ] **Step 5: Commit** — `git commit -m "Compute PESO reports in SQL over the selected range (BH-19, BH-45)"`

### Task 22: Copy/label/frontend batch (BH-14, 15, 42, 43, 44, 50, 51, 52; D6, A2, A7)

**Files:**
- Modify: `src/features/super-admin/Broadcast.jsx` (D6), `Dashboard.jsx` (BH-15, BH-45), `src/features/employer/JobPostDetailDialog.jsx` (BH-42), `src/features/super-admin/Accreditation.jsx` (BH-43), `src/features/auth/EmployerStatus.jsx` (BH-44), `src/shared/services/legal.js` (BH-50), `src/features/auth/Login.jsx` (BH-51; A7), `src/shared/components/design.jsx` + `TopNavLayout.jsx` (BH-52; A2)
- Test: `Broadcast.test.jsx`, `Dashboard.test.jsx`, `Legal.test.jsx`/`Legal.documents.test.jsx`, `Login.test.jsx`, `TopNavLayout.permissions.test.jsx` (extend each)

**Interfaces:** Produces: `Logo` gains an optional `to` prop (default `'/'`; PublicShell keeps `'/'`); `updateLegal` clears the cached promise for that key.

- [ ] **Step 1: Failing tests** —
  BH-14: Broadcast Notice/Dialog no longer claim the PESO Services page; the expiry field is gone (and no `expires_at` rendering remains).
  BH-15: dashboard activity rows render `target_name`, `actor_name || actor_email`, `created_at` (no `undefined · undefined` / `Invalid Date`).
  BH-42: pending job shows "Pending" not "Draft" in the detail dialog.
  BH-43: accreditation documents cell always reads "View documents".
  BH-44: EmployerStatus badge shows title-cased labels from the shared accreditation map.
  BH-50: after `updateLegal('privacy', …)`, `getLegal('privacy')` resolves the new body without a reload.
  BH-51: already-signed-in visitor to `/login` navigates to the portal home; a stashed apply intent is NOT consumed by that render (it still works via the sign-in handlers).
  BH-52: portal logo links to `/${role}` (e.g. `/employer`); public logo still `/`.
- [ ] **Step 2: Verify fail** — `npm test -- Broadcast Dashboard Legal Login TopNavLayout` → FAIL.
- [ ] **Step 3: Implement** — item by item; Login: delete the `takeApplyIntent()` call from the render-redirect path (handlers keep theirs).
- [ ] **Step 4: Verify pass** — `npm test` full suite PASS.
- [ ] **Step 5: Commit** — `git commit -m "Correct broadcast copy, admin activity fields, and portal labels (BH-14..52 batch)"`

### Task 23: Data scoping batch (BH-26, 27, 48, 49; D3, A4, A6)

**Files:**
- Modify: `src/features/super-admin/Settings.jsx` (D3: remove `CATEGORIES` + `ReferenceCategory`; keep legal-docs section), `src/shared/services/admin.js` (drop `listReferenceData/add/remove` only if now unused — check `RoleManagement` doesn't use them), `src/shared/lib/savedJobs.js` + `src/shared/components/JobsBrowser.jsx` + `src/features/job-seeker/Dashboard.jsx` (BH-27; A6), `server/src/routes/jobs.js` (BH-48), `server/src/routes/account.js` (BH-49)
- Test: `src/features/super-admin/__tests__/Settings.test.jsx` (update), `src/shared/lib/__tests__/savedJobs.test.js` + `JobsBrowser.test.jsx` + `Dashboard.test.jsx` (extend), `server/src/routes/jobs.public-stats.test.js`, `server/src/routes/account.erase.test.js` (extend)

**Interfaces:** Produces: `getSavedJobIds(userId)` / `toggleSavedJob(id, userId)` / `isJobSaved(id, userId)` keyed `joblinked.savedJobs.<userId>`; first read per user migrates the legacy key (copy then remove); no user → empty list.

- [ ] **Step 1: Failing tests** —
  BH-26: Settings renders legal docs only; no employment/education editors; their service functions unused.
  BH-27: two users on one device see separate lists; legacy key migrates once; signed-out → empty; Dashboard "Saved opportunities" counts the user's list.
  BH-48: `/api/public/stats` counts `job_seekers where status='active'`.
  BH-49: erasure deletes `auth."verification"` rows whose `value` = the user id (Better Auth stores `reset-password:<token>` identifiers; the current email-based delete matches nothing).
- [ ] **Step 2: Verify fail** — `npm test -- Settings savedJobs JobsBrowser Dashboard` + `npm --prefix server test -- jobs.public-stats account.erase` → FAIL.
- [ ] **Step 3: Implement** — Settings edit; savedJobs signature change with one-time migration; stats `where status='active'`; erasure `delete … where "value" = $1` (keep it alongside the identifier delete only if trivial — otherwise replace it).
- [ ] **Step 4: Verify pass** — both suites PASS.
- [ ] **Step 5: Commit** — `git commit -m "Per-user saved jobs, honest public stats, complete token erasure, remove dead editors (BH-26..49)"`

---

## Wave 5 — Compliance & profile UX

### Task 24: Erasure + export completeness (BH-30, BH-31)

**Files:**
- Modify: `server/src/routes/account.js`
- Test: `server/src/routes/account.erase.test.js`, `server/src/routes/account.export.test.js` (extend)
- Contract doc: `docs/arch/rework/02-api-contract.md` (export envelope grows)

**Interfaces:** Produces: seeker scrub sets `nationality = 'Filipino'` (schema default; the column is `not null`); export adds `education`, `experience`, `employment` arrays.

- [ ] **Step 1: Failing tests** — erase: every personal column neutralized including `nationality`; export: the three arrays present with the seeker's rows (education incl. `start_year`/`end_year`; employment incl. `is_current`).
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- account.erase account.export` → FAIL.
- [ ] **Step 3: Implement** — one column added to the scrub UPDATE; three SELECTs joined into the export body.
- [ ] **Step 4: Verify pass** — both suites PASS.
- [ ] **Step 5: Commit** — `git commit -m "Complete RA 10173 erasure and export payloads (BH-30, BH-31)"`

### Task 25: Profile save UX (BH-32, 33, 34, 53, 54; A1) — GATED on the full-name plan landing

**Files:**
- Modify: `src/features/job-seeker/Profile.jsx`, `src/shared/components/TagField.jsx`, `src/features/auth/JobSeekerBackgroundStep.jsx`, `src/features/employer/CompanyProfile.jsx`
- Test: `src/features/job-seeker/__tests__/Profile.required.test.jsx`, `Profile.skills.test.jsx`, `src/shared/components/__tests__/` TagField coverage (extend `Profile.skills.test.jsx` or add), `src/features/auth/__tests__/JobSeekerRegister.test.jsx` (extend), `src/features/employer/__tests__/CompanyProfile.required.test.jsx` (extend)

**Interfaces:** Consumes: post-full-name-plan `Profile.jsx` (split names only). Produces: TagField commits its draft on blur (`onBlur` → `addTag` when non-empty) — all call sites inherit the fix.

- [ ] **Step 1: Failing tests** —
  BH-32: profile save succeeds with zero education rows (no forced Education tab); a server save failure renders the banner above the form via `TabbedProfileLayout`'s `error` prop and the form stays mounted with edits intact (the early `return <InlineError>` is gone).
  BH-53: success toast appears only after `updateProfile` resolves; failure shows the error toast and keeps edits.
  BH-34: type "communication", blur (or click Save) → chip committed and present in the PATCH payload.
  BH-54: registration education select shows a disabled placeholder; value stays `''` until chosen (validation no longer contradicts the visible UI).
  BH-33: after CompanyProfile save, `company.has_logo`/`logo_updated_at` survive (re-fetch via `getEmployer()`).
- [ ] **Step 2: Verify fail** — `npm test -- Profile JobSeekerRegister CompanyProfile` → FAIL.
- [ ] **Step 3: Implement** — item by item; TagField `onBlur={addTag}` covers the Save-click case (blur fires first).
- [ ] **Step 4: Verify pass** — `npm test` full suite PASS.
- [ ] **Step 5: Commit** — `git commit -m "Profile save stays on the form; tags commit on blur; truthful education select (BH-32..54)"`

---

## Wave 6 — Hygiene

### Task 26: Server hygiene (BH-37, BH-38, BH-46, BH-47; D5)

**Files:**
- Modify: `server/src/routes/jobs.js` (BH-37: strip `remarks` from public list/detail payloads for non-owner/non-admin), `server/src/routes/auth.js` (BH-38: wrap the `/auth/me` email sync in try/catch — `23505` → log + skip), `src/shared/components/AccountSettings.jsx` consumers (D5: mount `EmailChangePanel` in the three portal account tabs — seeker `Profile.jsx` account tab, `CompanyProfile.jsx` account tab, super-admin `Profile.jsx` security tab; Settings page excluded), delete `src/shared/lib/supabase.js` (+ remove its `vi.mock` lines from the ~10 auth test files), delete `src/shared/components/SidebarAccount.jsx` + its test, delete `listCompanies` from `src/shared/services/admin.js` if unused, `src/features/super-admin/UserManagement.jsx` + `server/src/routes/admin.js` (BH-47: `GET /admin/users/stats` → `{seekers, employers, admins, active, suspended}`; delete `loadAll`/`allUsers`; chunk the broadcast SMTP loop in batches of 100)
- Test: `server/src/routes/jobs.visibility.test.js` (extend for remarks), `server/src/routes/auth.me.email-sync.test.js` (extend: duplicate email → 200, email unchanged), `admin.users.stats` cases in `server/src/routes/admin.stats.test.js`, `src/features/super-admin/__tests__/UserManagement.*.test.jsx` (update stats source), `AccountSettings.email.test.jsx` (panel reachable from a portal tab)

**Interfaces:** Consumes: Task 12's `users.manage` chain for the stats endpoint.

- [ ] **Step 1: Failing tests** — as listed; plus a grep-verified assertion that no production import of `shared/lib/supabase` or `SidebarAccount` remains (their test mocks removed).
- [ ] **Step 2: Verify fail** — `npm --prefix server test -- jobs.visibility auth.me.email-sync admin.stats` + `npm test -- UserManagement AccountSettings` → FAIL.
- [ ] **Step 3: Implement** — item by item; the EmailChangePanel mount is the D5 decision (backend `verify-password` route stays).
- [ ] **Step 4: Verify pass** — both full suites PASS; `npm run lint` clean (deleted files must not leave dangling imports).
- [ ] **Step 5: Commit** — `git commit -m "Public payload hygiene, email-sync resilience, mount email change, admin stats endpoint (BH-37..47)"`

### Task 27: Ranking ownership (BH-28, BH-39; A8) — GATED on the ranked-skills plan landing

**Files:**
- Modify: `src/shared/components/JobsBrowser.jsx` (search mode: render server order; delete the `matchJob` re-sort), `src/features/job-seeker/Dashboard.jsx` ("Picked for your skills" uses the server `ranked=1` list instead of the local `scoreJob` heuristic — the third ranker dies)
- Test: `src/features/job-seeker/__tests__/OpportunityList.matching.test.jsx`, `src/shared/components/__tests__/JobsBrowser.test.jsx`, `src/features/job-seeker/__tests__/Dashboard.test.jsx` (update order assertions)

**Interfaces:** Consumes: server `ranked=1` order (post text-matching amendment). Produces: search mode shows exactly the server's page order; the dashboard's two picks come from the same ranked feed minus applied jobs; AI mode and saved mode unchanged (`matchJob` remains for saved-mode filtering/sorting only).

- [ ] **Step 1: Failing tests** — with a mocked server order `[b, a]`, the rendered card order is `[b, a]` even when `matchJob` would sort `[a, b]`; dashboard recommendations render the server-ranked top 2 (excluding applied jobs), not the `scoreJob` order.
- [ ] **Step 2: Verify fail** — `npm test -- OpportunityList JobsBrowser Dashboard` → FAIL.
- [ ] **Step 3: Implement** — `records` for `!saved` returns `candidates` as-is; Dashboard passes `ranked: 1` to `listJobs` and drops `scoreJob`/`splitPref`.
- [ ] **Step 4: Verify pass** — all three suites PASS.
- [ ] **Step 5: Commit** — `git commit -m "Render server-ranked order everywhere on the seeker side (BH-28, BH-39)"`

### Final verification (after the last wave)

- [ ] `npm test` green; `npm run lint` clean; `npm --prefix server test` green.
- [ ] Manual smoke of the six High fixes against a seeded dev DB: publish a matching job → seeker notification appears (BH-01); employer internal note invisible to the seeker (BH-02); promote → admin routes reachable (BH-03); delete invite-referenced role → 409 (BH-04); open an exported CSV with a `=`-prefixed job title in Excel → inert text (BH-05); suspend an employer → their jobs vanish from `/jobs` and applications are refused (BH-06).
- [ ] `docs/arch/rework/02-api-contract.md` diffs reviewed against every envelope change made in Tasks 2, 6, 12, 18, 19, 20, 21, 24.

---

## Sequencing & dispatch notes

- Order inside a wave is the task order; waves 1-3 are backend-heavy (`backend` agent), Tasks 5/15/17/22/23/25/27 are frontend-heavy (`frontend` agent). One task per dispatch; the next dependent task waits for the previous result.
- Cross-task dependencies: Task 8's helper is consumed by Task 10; Task 5's encoder by Task 21; Task 12's chain by Tasks 18/26; Task 6's embed by the Task 6 frontend half itself (single dispatch, backend first then frontend files in the same task).
- Gated tasks (25, 27) start only after their blocking plans land; re-verify with `git log --oneline -5` at dispatch.
- Anything discovered that needs a schema change or a public-contract change beyond the ones listed → stop, report back, wait for architect approval.
