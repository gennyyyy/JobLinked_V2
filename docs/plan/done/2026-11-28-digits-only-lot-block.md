# Restrict Lot and Block to digits

Status: approved 2026-11-28 — implement via `frontend`.

## Confirmed brief

- **What:** Lot and Block accept digits only. Any typed or pasted non-digit is stripped as
  the value changes (`12A-3` → `123`, `4b` → `4`). Both fields stay optional; mobile
  keyboards show a numeric pad.
- **Scope:** registration Step 2 (`JobSeekerAddressStep`) and the Profile address form
  (`Profile.jsx`).
- **How:** keep `type="text"`, add `inputMode="numeric"`, sanitize in `onChange` with the
  existing repo pattern `value.replace(/\D/g, '')`. Values stay strings; no API, payload,
  validation-rule, or schema changes (DB columns remain `text`).
- **Done-when:** tests enter `12A-3` / `4b`, assert the fields show `123` / `4`, and
  registration plus Profile save the sanitized strings; focused Vitest runs and
  `npm run lint` pass.
- **Out of scope:** server-side validation, schema, existing saved values.

## Changes

- `src/features/auth/JobSeekerAddressStep.jsx` — Lot and Block inputs: add
  `inputMode="numeric"`; `onChange` becomes
  `set("lot", e.target.value.replace(/\D/g, ""))` / same for `block`.
- `src/features/job-seeker/Profile.jsx` — Lot and Block `TextField`s: add
  `inputMode="numeric"`; `onChange` becomes
  `setField('lot', event.target.value.replace(/\D/g, ''))` / same for `block`.

## Tests

- `src/features/auth/__tests__/JobSeekerRegister.test.jsx` — add a focused test: reach
  Step 2, type `12A-3` in Lot and `4b` in Block, assert the inputs show `123` and `4`,
  complete registration, and assert the parked payload has `extra.lot === '123'` and
  `extra.block === '4'`.
- `src/features/job-seeker/__tests__/Profile.address.test.jsx` — in the save test (or a
  new focused one), set Lot `12A-3` and Block `4b`, assert the inputs show `123` and `4`,
  save, and assert `updateProfile` received `lot: '123'` and `block: '4'`.

## Acceptance

`npx vitest run src/features/auth/__tests__/JobSeekerRegister.test.jsx src/features/job-seeker/__tests__/Profile.address.test.jsx`
then `npm run lint`, both passing.
