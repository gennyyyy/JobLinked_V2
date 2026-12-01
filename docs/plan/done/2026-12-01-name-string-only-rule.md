# Name String-Only Rule Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every person-name field on registration forms and profile pages accepts letters and real-name marks only — digits and symbols are rejected on the client and again at every server entry point that stores names.

**Architecture:** One shared client validator (`nameError`) in the existing `src/shared/utils/names.js`, one shared server validator (`nameFieldError`) in the existing `server/src/nameChange.js` (the module that already owns `NAME_FIELDS`). Each of the seven client forms and four server routes calls its validator; no per-form regexes. Required checks stay where they are; this plan only adds the character rule.

**Tech Stack:** React 19 + Vite + Vitest + Testing Library (client), Express + Vitest (server), plain JS (no TypeScript).

**Spec (brief confirmed with user, Dec 1 2026):**
- Charset: Unicode letters (`\p{L}`, includes ñ) plus spaces, hyphen `-`, apostrophe `'`. Period `.` is additionally allowed in `middle_name`/`suffix` only (Jr., M.). Digits and every other symbol are rejected.
- Scope: all person-name fields, client **and** server.
- Done when: a name like `Juan123` or `Ju@n` typed into any of the seven client surfaces shows a letters-only error and blocks submit; posting a digit/symbol name to profiles PATCH, admin invite, admin user PATCH, `/auth/pending-signup`, or `/auth/provision` returns `400`; `npm test`, `npm --prefix server test`, and `npm run lint` all pass.

**Out of scope:** `company_name`, `representative_position`, `nationality`, and other non-person-name text fields; length limits; cleanup of already-stored data; display casing (existing `titleCase`/`LOWERCASE_FIELDS` behavior unchanged).

## Global Constraints

- Rule, copied verbatim — trimmed value must match `^[\p{L}'\- ]+$` (client) / same set with `.` added when the field is middle-name or suffix. Empty-after-trim returns `null` (required checks are the forms' existing job; do not duplicate them).
- Client error message (exact string): `Use letters only — numbers and symbols are not allowed.`
- Server error shape: `err(res, 400, 'BAD_REQUEST', '<field> may contain only letters, spaces, hyphens, and apostrophes.' + (allowPeriod ? ' Periods are allowed in this field.' : ''))` — use the existing `err` helper.
- Client tests use Vitest + Testing Library with `src/test/setup.js`; server tests run via `npm --prefix server test`.
- Do not modify `db/schema.sql` (no schema change is needed).
- Follow `AGENTS.md`: JSX + camelCase, API calls through `src/shared/services/`, Tailwind classes in JSX.

## Review Focus

1. **Whitespace trick** — `" Juan 123 "` must fail; the check runs on the trimmed value and `\s` is not in the allowed set except the plain space between letters. Test: `trims and still rejects digits inside` in Task 1.
2. **Suffix period leak** — a first/last name must not pass because of `allowPeriod`; `Jr.` belongs only in suffix/middle. Test: `rejects periods in first-name fields` in Task 1.
3. **Accented names stay valid** — `Muñoz`, `José` must pass so the rule does not block real Filipino/Hispanic names. Test: `accepts accented letters` in Task 1.
4. **Blank/optional fields stay valid** — optional `middle_name`/`suffix` left empty must still save (no false 400). Test: `does not reject empty values` in Task 1 and the empty-suffix path in Task 7's tests.
5. **Legacy parked rows** — a `pending_signups` row written before this rule resuming at `/auth/provision` gets validated too; a garbage pre-rule row now fails with 400 instead of writing digits to a role table. Test in Task 9.

---

### Task 1: Client validator `nameError`

**Files:**
- Modify: `src/shared/utils/names.js` (append export)
- Test: `src/shared/utils/__tests__/names.test.js` (extend existing describe block)

**Interfaces:**
- Consumes: nothing new.
- Produces: `nameError(value, allowPeriod = false) -> string | null` — every later client task imports this.

- [ ] **Step 1: Write the failing tests** (append to `names.test.js`):

```js
describe('nameError', () => {
  it('rejects digits and symbols', () => {
    expect(nameError('Juan123')).toBe('Use letters only — numbers and symbols are not allowed.')
    expect(nameError('Ju@n')).toBe('Use letters only — numbers and symbols are not allowed.')
    expect(nameError('Juan#')).toBe('Use letters only — numbers and symbols are not allowed.')
  })
  it('accepts letters, spaces, hyphens, apostrophes, accented letters', () => {
    expect(nameError('Dela Cruz')).toBeNull()
    expect(nameError("O'Brien")).toBeNull()
    expect(nameError('Santos-Del Rosario')).toBeNull()
    expect(nameError('Muñoz')).toBeNull()
  })
  it('allows periods only in middle/suffix fields', () => {
    expect(nameError('Jr.', true)).toBeNull()
    expect(nameError('M.', true)).toBeNull()
    expect(nameError('Jr.')).not.toBeNull()
  })
  it('trims, rejects whitespace tricks, passes blanks through', () => {
    expect(nameError('  Juan  ')).toBeNull()
    expect(nameError('Juan\t123')).not.toBeNull()
    expect(nameError('')).toBeNull()
    expect(nameError(null)).toBeNull()
  })
})
```

- [ ] **Step 2: Run to verify failure** — `npm test -- src/shared/utils/__tests__/names.test.js` → FAIL (`nameError is not defined`).
- [ ] **Step 3: Implement in `src/shared/utils/names.js`**

```js
// String-only person names: Unicode letters + spaces, hyphen, apostrophe.
// `allowPeriod` covers Jr./M.-style marks in middle_name/suffix only.
export function nameError(value, allowPeriod = false) {
  const v = String(value ?? '').trim();
  if (!v) return null;
  const ok = allowPeriod ? /^[\p{L}'\- .]+$/u : /^[\p{L}'\- ]+$/u;
  return ok.test(v) ? null : 'Use letters only — numbers and symbols are not allowed.';
}
```

- [ ] **Step 4: Run to verify pass** — same command → PASS.
- [ ] **Step 5: Commit** — `git add src/shared/utils/names.js src/shared/utils/__tests__/names.test.js && git commit -m "feat: shared nameError validator for string-only names"`

### Task 2: Job-seeker registration + employer registration validate()

**Files:**
- Modify: `src/features/auth/jobSeekerRegistration.js:34-35` (validate())
- Modify: `src/features/auth/employerRegistration.js:16-17` (validate())
- Modify: `src/features/auth/JobSeekerPersonalStep.jsx:24-36` (render middleName/suffix errors; add `data-invalid`)
- Modify: `src/features/auth/JobSeekerRegister.jsx:23-27` (add `middleName`, `suffix` to `STEP_FIELDS[0]`)
- Modify: `src/features/auth/EmployerRepresentativeStep.jsx:21-35` (render repMiddleName/repSuffix errors)
- Test: extend `src/features/auth/__tests__/jobSeekerRegistration.test.js` and `employerRegistration.test.js`; extend `src/features/auth/__tests__/JobSeekerRegister.test.jsx` and `EmployerRegister.test.jsx`

**Interfaces:**
- Consumes: `nameError` from `@/shared/utils/names`.
- Produces: `validate()` now returns `firstName`/`middleName`/`lastName`/`suffix` (job-seeker) and `repFirstName`/`repMiddleName`/`repLastName`/`repSuffix` (employer) keys for character violations. **Ruling (2026-12-01, post-review):** the original claim that the wizards render any `errors.<field>` was false — middle name and suffix inputs had no error paragraph, and the job-seeker step gate omitted them, so the step could advance with an invisible error and the final submit dead-ended. The three component changes above are therefore in scope, and the step gate plus a wizard-level visibility test are required.

- [ ] **Step 1: Failing tests** — for each validate(): build a minimal valid form, set `firstName: 'Juan123'` (and one case `suffix: 'Jr#'`), assert the returned error map carries the exact Task 1 message; assert a valid `suffix: 'Jr.'` produces no suffix error.
- [ ] **Step 2: Run** — `npm test -- src/features/auth` → FAIL.
- [ ] **Step 3: Implement** — after each existing required check, e.g. in `jobSeekerRegistration.js`:

Match the file's existing `if` style and assign each field its own error key:

```js
if (values.firstName?.trim() && nameError(values.firstName)) e.firstName = nameError(values.firstName);
if (values.lastName?.trim() && nameError(values.lastName)) e.lastName = nameError(values.lastName);
if (values.middleName?.trim() && nameError(values.middleName, true)) e.middleName = nameError(values.middleName, true);
if (values.suffix?.trim() && nameError(values.suffix, true)) e.suffix = nameError(values.suffix, true);
```

Same shape in `employerRegistration.js` for `repFirstName`/`repLastName` (`false`) and `repMiddleName`/`repSuffix` (`true`). Calling `nameError` twice per field is fine; if it offends, assign to a local first.

- [ ] **Step 4: Run** — `npm test -- src/features/auth` → PASS (existing required-only tests unaffected).
- [ ] **Step 5: Commit** — `git commit -am "feat: enforce string-only names in both registration wizards"`

### Task 3: CompleteRegistration fallback form

**Files:**
- Modify: `src/features/auth/CompleteRegistration.jsx` (`handleSubmit`, around line 88)
- Test: extend `src/features/auth/__tests__/CompleteRegistration.test.jsx`

**Interfaces:**
- Consumes: `nameError` from `@/shared/utils/names`.
- Produces: on an invalid name, `setError(nameError(...))` fires before `provision()` is called; the existing single `error` banner displays it. No new state.

- [ ] **Step 1: Failing test** — fill first name `Juan123`, submit; assert the banner shows the Task 1 message and `provision` was not called.
- [ ] **Step 2: Run** — `npm test -- src/features/auth/__tests__/CompleteRegistration.test.jsx` → FAIL.
- [ ] **Step 3: Implement** — in `handleSubmit` after the terms check:

```js
const nameIssue = nameError(firstName) || nameError(lastName)
  || nameError(middleName, true) || nameError(suffix, true);
if (nameIssue) { setError(nameIssue); return; }
```

- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -am "feat: validate names in complete-registration fallback form"`

### Task 4: Job-seeker Profile page

**Files:**
- Modify: `src/features/job-seeker/Profile.jsx:232-233` (validation block) and `:501,503` (pass `error={errors.middleName}` / `error={errors.suffix}` to those TextFields)
- Test: extend `src/features/job-seeker/__tests__/Profile.required.test.jsx`

**Interfaces:**
- Consumes: `nameError`.
- Produces: `next.firstName` / `next.lastName` / `next.middleName` / `next.suffix` carry the letters-only message in this order (`false` for first/last, `true` for middle/suffix); the existing save-block flow (errors map → no patch) unchanged. Ruling (2026-12-01): middle and suffix are part of "all name fields" and this form sends them, so they are included even though the original Task 4 text named only first/last; their TextFields get the `error` prop or the message would be invisible.
- Also validate the legacy single `form.name` (Full Name, saved as `patch.full_name` when no name parts exist) with `allowPeriod = true` — it can legitimately contain a suffix like `Jr.`. Finding from Task 4's own report; same confirmed scope.

- [ ] **Step 1: Failing tests** — profile form with `firstName: 'Juan123'`, click save; assert the field error text and that no PATCH was sent. Add one case for `middleName: 'Santos2'` showing the message and blocking the save.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** — after the two required checks: `else if (nameError(form.firstName)) next.firstName = nameError(form.firstName);`, the same for `lastName`, and `else if (nameError(form.middleName, true)) next.middleName = nameError(form.middleName, true);` plus the suffix equivalent. Import `nameError`.
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** — `git commit -am "feat: enforce string-only names on job-seeker profile"`

### Task 5: Employer CompanyProfile page

**Files:**
- Modify: `src/features/employer/CompanyProfile.jsx:198-199` (validate(), representative tab)
- Test: extend `src/features/employer/__tests__/CompanyProfile.required.test.jsx`

**Interfaces:**
- Consumes: `nameError` (the file already imports from `../../shared/utils/names` — extend that import).
- Produces: `next.first_name` / `next.last_name` / `next.middle_name` / `next.suffix` carry the letters-only message when non-empty and invalid.

- [ ] **Step 1: Failing test** — rep first name `Ju@n`, save; assert the error renders on the Representative tab and no save request fires. One extra case: `suffix: 'Jr..'` passes (periods allowed).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** — mirror Task 4's `else if` shape for the four fields (`first_name`/`last_name` with `false`, `middle_name`/`suffix` with `true`).
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** — `git commit -am "feat: enforce string-only names on employer representative profile"`

### Task 6: Super-admin Profile + UserManagement invite form

**Files:**
- Modify: `src/features/super-admin/Profile.jsx:45-46` (validation block)
- Modify: `src/features/super-admin/UserManagement.jsx` (invite submit handler, near line 379)
- Test: extend `src/features/super-admin/__tests__/Profile.email.test.jsx` pattern (add a `Profile.name.test.jsx`) and `UserManagement.invite.test.jsx`

**Interfaces:**
- Consumes: `nameError`.
- Produces: both forms refuse to submit when a non-empty name field violates the rule; server is not called.

- [ ] **Step 1: Failing tests** — Profile: `lastName: 'Reyes2'` → field error, no save. Invite: `first_name: 'An@a'` → error rendered near the field (follow the file's existing error display; if it has none, a form-level alert is acceptable), no invite request.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** — Profile: same `else if` shape for `firstName`/`lastName`. Invite: in the submit handler before the POST:

```js
const nameIssue = nameError(inviteForm.first_name) || nameError(inviteForm.last_name)
  || nameError(inviteForm.middle_name, true) || nameError(inviteForm.suffix, true);
if (nameIssue) { setInviteError(nameIssue); return; }
```

(Use the file's existing error state name; create one `useState('')` only if none exists.)
- [ ] **Step 4: Run** — `npm test -- src/features/super-admin` → PASS. **Step 5: Commit** — `git commit -am "feat: enforce string-only names in super-admin profile and invite forms"`

### Task 7: Server validator `nameFieldError` + profile route

**Files:**
- Modify: `server/src/nameChange.js` (append export)
- Modify: `server/src/routes/profiles.js` (generic patch loop, lines 66-70)
- Test: `server/src/nameChange.test.js` (new, colocated) and extend the existing profiles PATCH test file (`glob server/src/routes/profiles*.test.js`)

**Interfaces:**
- Consumes: nothing new.
- Produces: `nameFieldError(field, value) -> string | null` — Task 8 and Task 9 import it. Behavior: `undefined`/`null`/`''` → `null` (absent/clear/blank); any other non-string → the field's error message; trimmed string must match the Task 1 charset (period allowed when `field` is `middle_name`, `suffix`, or `full_name` — the legacy single-string name can carry `Jr.`); message is exactly `'<field> may contain only letters, spaces, hyphens, and apostrophes.'` (append `' Periods are allowed in this field.'` for those fields). **Ruling (2026-12-01, Task 8 review):** non-string values are rejected, superseding the earlier "non-string → null" line — a trust-boundary validator must not let a JSON number reach a text name column.

- [ ] **Step 1: Failing tests** — unit: `nameFieldError('first_name', 'Ana1')` → message with field prefix; `nameFieldError('middle_name', 'M.')` → `null`; `nameFieldError('suffix', '')` → `null`; `nameFieldError('first_name', 123)` → message (non-string rejection). Route: PATCH own profile with `{ first_name: 'ana1' }` → 400 `BAD_REQUEST`; PATCH with `{ middle_name: 'santos', suffix: 'jr.' }` → 200.
- [ ] **Step 2: Run** — `npm --prefix server test` → FAIL.
- [ ] **Step 3: Implement** — in `nameChange.js`:

```js
const NAME_OK = (allowPeriod) => allowPeriod ? /^[\p{L}'\- .]+$/u : /^[\p{L}'\- ]+$/u;

// String-only person names (mirrors the client's nameError). Empty/absent is
// the caller's required/optional business; this only polices characters.
export function nameFieldError(field, value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v) return null;
  const allowPeriod = field === 'middle_name' || field === 'suffix';
  return NAME_OK(allowPeriod).test(v) ? null
    : `${field} may contain only letters, spaces, hyphens, and apostrophes.${allowPeriod ? ' Periods are allowed in this field.' : ''}`;
}
```

In `profiles.js`'s else-branch (line 66-70), before assigning `patch[c]`:

```js
} else {
  // full_name is the legacy single-string name and can carry a suffix period.
  if (NAME_FIELDS.includes(c) || c === 'full_name') {
    const issue = nameFieldError(c, value);
    if (issue) return err(res, 400, 'BAD_REQUEST', issue);
  }
  patch[c] = ...
}
```

Import `nameFieldError` alongside the existing `NAME_FIELDS` import. Guard only string values (a non-string `value` keeps the existing pass-through).
- [ ] **Step 4: Run** — `npm --prefix server test` → PASS.
- [ ] **Step 5: Commit** — `git commit -am "feat: reject non-letter names in profile PATCH"`

### Task 8: Server admin routes (invite + user PATCH)

**Files:**
- Modify: `server/src/routes/admin-users.js` (invite route after line 247; PATCH after line 188)
- Test: extend `server/src/routes/admin.users.invite.test.js` and the admin user-PATCH test file (`glob server/src/routes/admin.users*.test.js`)

**Interfaces:**
- Consumes: `nameFieldError` from `../nameChange.js` (import already exists for the other symbols — extend it).
- Produces: 400 `BAD_REQUEST` on any invalid name in either route; no DB write occurs.

- [ ] **Step 1: Failing tests** — invite with `first_name: 'An1'` → 400 with field-prefixed message; invite with `suffix: 'Jr.'` still inserts (existing happy-path test stays green). PATCH with `{ last_name: 'Reyes!' }` → 400; PATCH with `{ middle_name: 'M.' }` → 200.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — invite, after the required check (line 247):

```js
for (const f of ['first_name', 'middle_name', 'last_name', 'suffix']) {
  const issue = nameFieldError(f, b[f]);
  if (issue) return err(res, 400, 'BAD_REQUEST', issue);
}
```

PATCH, after the `patch` object is built (line 188):

```js
for (const f of [...NAME_FIELDS, 'full_name']) {
  const issue = nameFieldError(f, patch[f]);
  if (issue) return err(res, 400, 'BAD_REQUEST', issue);
}
```

(`nameFieldError` returns `null` for `undefined`, so absent fields pass.)
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** — `git commit -am "feat: reject non-letter names on admin invite and user edit"`

### Task 9: Server auth routes (pending-signup + provision)

**Files:**
- Modify: `server/src/routes/auth.js` (pending-signup after line 38; provision before the `person` loop at line 119)
- Test: extend `server/src/routes/auth.provision.test.js` and the pending-signup test file (`glob server/src/routes/auth*test.js`)

**Interfaces:**
- Consumes: `nameFieldError` from `./nameChange.js`.
- Produces: 400 `BAD_REQUEST` before any write. Validating the **merged** `p` in provision (invite profile + body, or pending profile) covers legacy pre-rule rows in one check; those now fail closed instead of writing garbage to a role table.

- [ ] **Step 1: Failing tests** — pending-signup with `first_name: 'Juan!'` → 400, nothing parked in `pending_signups`. Provision: body `{ first_name: 'Ana2' }` → 400. Provision replaying a pending row whose profile has `last_name: 'x'` digits → 400.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — pending-signup (after the role check):

```js
for (const f of [...NAME_FIELDS, 'full_name']) {
  const issue = nameFieldError(f, b[f]);
  if (issue) return err(res, 400, 'BAD_REQUEST', issue);
}
```

Provision, after `p` is merged (line 117) and before the `person` loop:

```js
for (const f of [...NAME_FIELDS, 'full_name']) {
  const issue = nameFieldError(f, p[f]);
  if (issue) return err(res, 400, 'BAD_REQUEST', issue);
}
```

- [ ] **Step 4: Run** — `npm --prefix server test` → PASS.
- [ ] **Step 5: Commit** — `git commit -am "feat: reject non-letter names at signup entry points"`

### Task 10: Full verification

- [ ] **Step 1:** `npm test` → all client tests pass.
- [ ] **Step 2:** `npm --prefix server test` → all server tests pass.
- [ ] **Step 3:** `npm run lint` → clean.
- [ ] **Step 4:** `git log --oneline` shows one commit per task; report files changed.

---

## Sign-off

Structural proposal approved for implementation: single shared validator per layer, wired into the seven existing client forms and four existing server entry points; no schema change; no new dependencies. Backend/frontend agents may start from Task 1 in order.
