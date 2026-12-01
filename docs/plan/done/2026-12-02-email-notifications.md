# Email Notification Integration — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Send branded emails for the three confirmed trigger events (application status change → seeker, new application → employer, admin broadcast → opted-in users), gated by the existing per-kind `user_preferences` toggles.

**Architecture:** Extend `notifyUser()` in `util.js` with an optional `email` payload so selected call sites opt into mail; add three notification builders to `mailer.js` reusing the existing `emailLayout`/`ctaButton`/`deliver` plumbing; broadcast emails send sequentially in the background after the existing fan-out insert. No DDL, no new dependencies.

**Tech Stack:** Node/ESM, Express, nodemailer (existing), Vitest + supertest, React (existing Vite app).

**Spec:** `docs/arch/adr-067-email-notifications.md` (decision record) + the confirmed brief below.

## Confirmed brief (from alignment interview)

- Triggers: application status changes, new application → employer, admin system announcements. Both seekers and employers receive.
- Email content: essentials + one CTA link — greeting, what happened, job title & company context, one button to the relevant portal page. Reuses the existing branded layout (logo, footer).
- Opt-out: users hand-pick which notification kinds they receive via email. Implemented by reusing the existing `user_preferences` toggles (`application_updates`, `community_announcements`) — one toggle per kind gates in-app + email together.
- Done when: Vitest covers template content, preference gating, and fire-and-forget contract; `npm test` and `npm run lint` pass; dev server logs emails (`dev_mail`) for manual eyeballing.
- Out of scope: job-alert digests, unsubscribe footers, new providers, queue infrastructure.

## Global Constraints

- JavaScript/JSX only (no TypeScript). No new npm dependencies. **No changes to `db/schema.sql`** — nothing in this plan needs DDL.
- All mail goes through `deliver()` in `server/src/mailer.js` (kind-based logging, fail-closed in production, `dev_mail` log in dev).
- Every error response keeps the house shape `{ error: { code, message } }`; route handlers stay wrapped in `ah(...)`.
- All user-controlled strings (name, job title, status, title, message) are HTML-escaped in the html part and whitespace-collapsed in the text part (reuse `escapeHtml` / the `displayName` pattern in `mailer.js`).
- ADR-060 privacy: employer-facing emails must never contain applicant names.
- Fire-and-forget by contract: an email failure must never fail the API action; no `await` of mail in a request path that surfaces errors.
- Subject lines cap at 64 visible characters of user data (see `subjectTitle` in Task 1).

## Review Focus

The five inputs most likely to bite, each pinned by a test in the owning task:

1. Job titles / announcement text containing quotes, `<`, `&`, or emoji → must appear escaped in html, intact in text (Task 1 tests).
2. A 200-character job title → subject stays ≤ ~80 chars total, truncated with `…` (Task 1 test).
3. A `user_id` with no row in `super_admins`/`employers`/`job_seekers` (orphan) → email resolves `null`, mail skipped, action still succeeds (Task 2 test).
4. SMTP rejection mid-broadcast → remaining recipients still get mail, route still returns 200 with unchanged shape (Task 3 test).
5. Duplicate PATCH to the same status emails twice — accepted (mirrors existing in-app behavior, documented in ADR-067); no test.

---

### Task 1: Notification email builders in `mailer.js`

**Files:**
- Modify: `server/src/mailer.js` (append after `sendVerificationEmail`; add helpers near `authEmail`)
- Test: `server/src/mailer.notify.test.js` (new)

**Interfaces:**
- Consumes: existing `deliver`, `emailLayout`, `ctaButton`, `rawLink`, `noteBox`, `escapeHtml`, `displayName`, `LOGO_CID` (all already in `mailer.js`).
- Produces (used by Tasks 2–3):
  - `sendApplicationStatusEmail({ to, name, status, jobTitle, url })` → `Promise<boolean>`; kind `application_status`; subject `Application ${status}: ${subjectTitle(jobTitle)}`; body greeting + `Your application for “${jobTitle}” is now ${status}.` + CTA `View my applications`.
  - `sendNewApplicationEmail({ to, name, jobTitle, url })` → `Promise<boolean>`; kind `new_application`; subject `New applicant: ${subjectTitle(jobTitle)}`; body `A new applicant applied for “${jobTitle}”.` + CTA `Review applicants`. **No applicant name anywhere** (ADR-060).
  - `sendSystemAnnouncementEmail({ to, name, title, message, url })` → `Promise<boolean>`; kind `system_announcement`; subject `subjectTitle(title)`; body `title` paragraph + `message` paragraph + CTA `Open JobLinked` only when `url` is truthy.

- Shared private helper `subjectTitle(t)`: collapse whitespace, trim, slice to 63 chars + `…` when longer.
- Shared private helper `notificationEmail({ name, heading, body, cta, url, footerNote })`: same document shape as `authEmail` — greeting `Hi ${displayName(name)},`, heading paragraph (15px), optional body paragraph, `ctaButton` + `rawLink` only when `url` truthy, sign-off `— The JobLinked team`, per-kind footer note:
  - status: `You’re receiving this because of an update to one of your JobLinked applications.`
  - new application: `You’re receiving this because someone applied to one of your JobLinked job posts.`
  - announcement: `You’re receiving this because an announcement was sent to JobLinked members.`
  Text part mirrors it: `Hi ${name}\n\n${heading}\n\n${body?}\n\n${url}\n\n— The JobLinked team`.

- [ ] **Step 1: Write the failing test** — `server/src/mailer.notify.test.js`, mocking nodemailer the established way (`vi.doMock('nodemailer', ...)` with a `sendMail: vi.fn().mockResolvedValue({})` transport, as `server/src/ba.test.js:327` does; set `process.env.SMTP_HOST` in the test, restore after):

```js
// one test per builder + these assertions:
// - sendMail called once; mail.kind matches; to matches
// - subject is exactly `Application shortlisted: Senior Dev` for status,
//   `New applicant: Senior Dev` for new-application, subjectTitle(title) for announcement
// - html contains the escaped job title (`O&#x27;Brien &amp; Sons` for a title `O'Brien & Sons`)
//   and does NOT contain the raw `O'Brien & Sons` in the html part
// - html contains the CTA label text and the url
// - a 200-char title yields a subject of length ≤ 80 with a trailing `…`
// - announcement with url=null: html has no `ctaButton` href and text part has no trailing url line
```

- [ ] **Step 2: Run test to verify it fails** — `npx vitest run src/mailer.notify.test.js` (from `server/`). Expected: FAIL (exports don't exist).
- [ ] **Step 3: Implement the three exports + `subjectTitle` + `notificationEmail` in `server/src/mailer.js`** per the Interfaces block.
- [ ] **Step 4: Run test to verify it passes** — same command, Expected: PASS. Then `npx vitest run src/ba.test.js` to confirm no auth-mail regression.
- [ ] **Step 5: Commit** — `git add server/src/mailer.js server/src/mailer.notify.test.js && git commit -m "Add notification email builders to mailer"`

### Task 2: Email opt-in in `notifyUser` + trigger-site wiring

**Files:**
- Modify: `server/src/util.js` (`notifyUser`, line 70) — add `email` option
- Modify: `server/src/routes/applications.js:78` and `:169` — pass `email`
- Test: extend `server/src/__tests__/notifications.preferences.test.js` (add a `describe('notifyUser email')` block)

**Interfaces:**
- Consumes: Task 1's `sendApplicationStatusEmail` / `sendNewApplicationEmail` (imported from `../mailer.js` — no circular import: `mailer.js` imports only `logger`, `appOrigin`, nodemailer) and `appOrigin` from `./appOrigin.js`.
- Produces: `notifyUser(userId, { type, title, message, link = null, email = null })` where `email` is `null` or `{ kind, jobTitle?, status? }`. Existing callers unchanged and send no mail (default `null`).

Behavior inside `notifyUser` (all inside the existing try/catch):
1. Run the existing preference gate first, unchanged. If the gate suppresses the in-app insert, the email is suppressed with it (same toggle gates both channels). If an unknown type passes the gate, and `email` was passed, the email still sends.
2. When `email` is set and the gate passed: resolve recipient with the audit-actor pattern (`admin.js:254-259`), one query:

```sql
select coalesce((select email from super_admins s where s.id = $1),
                (select email from employers  e where e.id = $1),
                (select email from job_seekers j where j.id = $1)) as email,
       coalesce((select s.full_name from super_admins s where s.id = $1),
                (select e.full_name from employers  e where e.id = $1),
                (select j.full_name from job_seekers j where j.id = $1)) as name
```

3. If `email` is null → skip silently (orphan id). Else dispatch by `kind`, building `url` as `appOrigin() + (link ?? '')` and `await` the builder inside the try (call sites already `void notifyUser`, so the whole thing is background).
4. Call sites:
   - `applications.js:78` → add `email: { kind: 'new_application', jobTitle: job.title }`
   - `applications.js:169` → add `email: { kind: 'application_status', jobTitle: updated.job?.title, status }`

- [ ] **Step 1: Write the failing tests** in the new `describe('notifyUser email')` block (reuse `stubPref`/`stubInsert` + a `stubEmail` for the coalesce query regex `/select coalesce\(\(select email from super_admins/` and `vi.doMock` of `../mailer.js` exposing the two senders as `vi.fn().mockResolvedValue(true)` — mock before importing `../util.js`, matching the file's existing mock pattern at lines 4–5):

```js
// - application_update gated off → no mailer call (channel shared)
// - no preference row → mailer called with to=email, name, jobTitle, status, url ending in link
// - email null when no role row matches → no mailer call, no throw
// - mailer resolves false (or rejects) → notifyUser still resolves, insert still happened
// - default (no email field) → no mailer call  (pins the "other notifyUser sites stay silent" contract)
```

- [ ] **Step 2: Run test to verify it fails** — `npx vitest run src/__tests__/notifications.preferences.test.js`. Expected: FAIL (new block).
- [ ] **Step 3: Implement** the `email` option in `util.js` and the two call-site edits in `applications.js`.
- [ ] **Step 4: Run tests to verify they pass** — `npx vitest run src/__tests__/notifications.preferences.test.js src/__tests__/applications.crud.test.js`. Expected: PASS (crud test asserts the insert call shape; notifyUser signature addition is backwards compatible).
- [ ] **Step 5: Commit** — `git add server/src/util.js server/src/routes/applications.js server/src/__tests__/notifications.preferences.test.js && git commit -m "Send email on application status change and new application via notifyUser"`

### Task 3: Broadcast emails in the admin announcement route

**Files:**
- Modify: `server/src/routes/admin.js` (system-notifications route, lines 279–297; add `appOrigin` and mailer imports at top)
- Test: `server/src/routes/admin.broadcast-email.test.js` (new; copy the mock setup pattern from `src/__tests__/notifications.preferences.test.js` — db helper mock + `loginAs({ id, role: 'super-admin' })`)

**Interfaces:**
- Consumes: Task 1's `sendSystemAnnouncementEmail`; `appOrigin` from `../appOrigin.js`; `loginAs`/`makeApp` helpers.
- Produces: the route response stays exactly `{ sent: rowCount }` (contract unchanged, ADR-029 consumers safe). After the existing insert + audit, a `void` background async: one query for opted-in recipients, then a sequential send loop.

Recipient query (same predicate as the in-app fan-out at `admin.js:285-294`):

```sql
select u.email, u.full_name from (
  select id, email, full_name from job_seekers where status = 'active'
  union all select id, email, full_name from employers where status = 'active'
  union all select id, email, full_name from super_admins where status = 'active') u
left join public.user_preferences p on p.user_id = u.id
where coalesce(p.community_announcements, true)
```

Send loop: for each row, `try { await sendSystemAnnouncementEmail({ to, name, title, message, url: link ? appOrigin() + link : null }) } catch { /* next */ }`. Mark the loop with the ADR-067 ponytail comment (sequential; chunk/parallelize if member count grows). Rows with a falsy `email` are skipped.

- [ ] **Step 1: Write the failing test** — POST `/api/admin/system-notifications` as super-admin with four active users: A and B opted-in with emails, C opted-out, D opted-in but `email: null`; mock `nodemailer` transport. Assert: response 200 with `{ sent: 3 }` (inserts = A, B, D — C gated out by the existing fan-out), and eventually exactly 2 `sendMail` calls (A, B only — D skipped for missing email) each with the announcement subject; a `sendMail` that rejects for the first recipient still leaves the second mailed (mock rejects only on call 1).
- [ ] **Step 2: Run test to verify it fails** — `npx vitest run src/routes/admin.broadcast-email.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the background fetch + loop in `admin.js`.
- [ ] **Step 4: Run tests to verify they pass** — `npx vitest run src/routes/admin.broadcast-email.test.js src/__tests__/notifications.preferences.test.js`. Expected: PASS (the existing broadcast gate test at `notifications.preferences.test.js:72` keeps passing; response unchanged).
- [ ] **Step 5: Commit** — `git add server/src/routes/admin.js server/src/routes/admin.broadcast-email.test.js && git commit -m "Email opted-in users on admin system announcements"`

### Task 4: Account Settings copy — toggles cover email too

**Files:**
- Modify: `src/shared/components/AccountSettings.jsx` (the two toggle labels/description strings near lines 59–76)
- Test: `src/features/job-seeker/__tests__/Profile.accountSettings.test.jsx` (update exact-copy assertions if any match the old strings)

**Interfaces:**
- Consumes: existing `getPreferences`/`updatePreferences` services (unchanged).
- Produces: label copy clarifying the toggles now gate email as well, e.g. description text `Applies to in-app notifications and email.` under each toggle. No API, no state changes.

- [ ] **Step 1: Update the copy strings** in `AccountSettings.jsx` (description line under both toggles).
- [ ] **Step 2: Run the existing settings tests** — `npx vitest run src/features/job-seeker/__tests__/Profile.accountSettings.test.jsx src/features/employer/__tests__/CompanyProfile.accountSettings.test.jsx`. Update exact-copy assertions if they fail; expected end state PASS.
- [ ] **Step 3: Commit** — `git add src/shared/components/AccountSettings.jsx src/features/job-seeker/__tests__/Profile.accountSettings.test.jsx && git commit -m "Clarify notification toggles also control email"`

### Task 5: Full verification

**Files:** none changed — verification only.

- [ ] **Step 1:** `npm test` (repo root). Expected: full suite PASS.
- [ ] **Step 2:** `npm run lint`. Expected: no new errors.
- [ ] **Step 3:** Manual dev check — `npm run dev` (reuse a running server if one is already on the port), apply to a job, flip status; confirm `dev_mail` log entries with kind `application_status` / `new_application`, correct subject and url; toggle `application_updates` off via `PATCH /api/account/preferences`, repeat, confirm no mail; send an admin broadcast, confirm `system_announcement` mail for opted-in users only. Stop only servers started for this check.
