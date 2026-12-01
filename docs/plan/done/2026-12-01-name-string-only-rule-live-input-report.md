# Name String-Only Rule — Live Input Masking Report

**Status:** Done — non-letter characters are blocked from entering person-name inputs as typed (and on paste).

**Date:** 2026-12-01
**Follows:** [`2026-12-01-name-string-only-rule.md`](./2026-12-01-name-string-only-rule.md) (submit-time validator + server 400 backstop, unchanged)

## What changed

- `src/shared/utils/names.js` — new `sanitizeName(value, allowPeriod = false)` masks the value on change: Unicode letters (`\p{L}`), spaces, hyphen, apostrophe; period added only when `allowPeriod`. Everything else is removed (`Juan123` → `Juan`, `Ju@n` → `Jun`). Mirrors the `nameError` charset exactly.
- The mask runs in the same change path each form already uses for phone normalisation, on the seven person-name surfaces:
  1. `src/features/auth/JobSeekerRegister.jsx` — `set()`: `firstName`/`lastName`; `middleName`/`suffix` allow periods.
  2. `src/features/auth/EmployerRegister.jsx` — `set()`: `repFirstName`/`repLastName`; `repMiddleName`/`repSuffix` allow periods.
  3. `src/features/auth/CompleteRegistration.jsx` — the four direct name setters.
  4. `src/features/job-seeker/Profile.jsx` — `setField()`: `firstName`/`lastName`; `middleName`/`suffix` and the legacy `name` allow periods. No other field is touched.
  5. `src/features/employer/CompanyProfile.jsx` — `field(name)` onChange, restricted to the existing `REPRESENTATIVE_NAME_FIELDS`; company `name`, industry, address, emails, phones untouched.
  6. `src/features/super-admin/Profile.jsx` — `changeName()`.
  7. `src/features/super-admin/UserManagement.jsx` — `setInviteField()`: `first_name`/`last_name`; `middle_name`/`suffix` allow periods. Email/phone/company name untouched.
- Nothing sanitizes on mount or initial state: a stored legacy value displays as stored and is still policed by the submit-time validator and the server 400.

## Tests

- New: `sanitizeName` unit tests in `src/shared/utils/__tests__/names.test.js` (digits/symbols removed, spaces/hyphen/apostrophe/ñ kept, `Jr.` stripped by default and kept with `allowPeriod`, `null`/number → `''`).
- Rewritten (typed an invalid name to assert the error, now assert the mask and the flow continuing): `JobSeekerRegister`, `EmployerRegister`, `CompleteRegistration`, `Profile.required`, `CompanyProfile.required`, `Profile.name` (super-admin), `UserManagement.invite`.
- Kept as-is: every test that seeds a stored value through mocks (locked ADR-058 cases, legacy full names, stored `Ju@n`/`Santos2`) — the submit-time backstop still catches values that never passed through an input. The validator unit tests and all server route tests are untouched.

## Verification

- `npm test` → 289 test files passed, 1 skipped (290); 2152 tests passed, 7 skipped (2159).
- `npm run lint` → clean.
- No server file, schema, or dependency changed.

## Concerns

- A name typed entirely of stripped characters leaves the field empty, so the existing required-field message appears on submit — same behaviour as before the mask.
- The mask allows consecutive spaces (matching `nameError`); trimming still happens on save.
- Stored pre-rule values (e.g. `Santos2` seeded by an earlier release) still display unmasked until the user edits that field, by design.

**Commit:** `feat: block non-letter characters in name inputs as typed`

---

## Fix report — 2026-12-01 (review follow-up, test-only)

**Status:** Done — closed the super-admin submit-guard gap and added the mask boundary assertions. No source change; no test deleted.

**Changed (tests only):**

- `src/features/super-admin/__tests__/Profile.name.test.jsx` — new `still blocks the save when an unlocked field holds a stored invalid name`: seeds `first_name: 'Adrian2'` with no `name_changed_at` (fields unlocked), edits the last name, Saves → the letters-only message renders on First Name (`aria-invalid="true"`) and `updateProfile` is not called. This is the reachable submit-guard path the four deleted tests used to cover; the locked ADR-058 case still asserts the opposite and stays.
- `src/features/employer/__tests__/CompanyProfile.required.test.jsx` — new `never masks the company name` (`Acme 2.0` typed into Company Name survives unchanged) and `keeps a period typed into the representative suffix` (`Jr.` → `Jr.`).
- `src/features/auth/__tests__/JobSeekerRegister.test.jsx` — new `keeps a period typed into the suffix` (`Jr.` survives, i.e. `allowPeriod` is wired on the wizard).
- `src/features/job-seeker/__tests__/Profile.required.test.jsx` — new `strips a digit typed into the legacy full name` (`Juan123` → `Juan`), covering the fifth masked field.

**Covering commands and output:**

- `npm test -- src/features/super-admin src/features/employer src/features/auth src/features/job-seeker` → `Test Files 81 passed (81)`, `Tests 506 passed (506)`.
- `npm test` → `Test Files 289 passed | 1 skipped (290)`, `Tests 2157 passed | 7 skipped (2164)` (5 new tests vs. the previous 2152 passed).
- `npm run lint` → clean, no output.

**Commit:** `test: cover super-admin submit guard and mask boundaries`
