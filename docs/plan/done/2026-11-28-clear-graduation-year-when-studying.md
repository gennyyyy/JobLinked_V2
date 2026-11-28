# Clear graduation year when “currently studying” is checked

Status: approved 2026-11-28 — implement via `frontend`.

## Confirmed brief

- **What:** checking “Currently studying here” must clear the Graduation Year input in
  the job-seeker registration Step 3 form and in the Profile education form. The input
  remains disabled while checked. Unchecking leaves it empty so the user re-enters a year.
- **How:** only the checkbox `onChange` changes; set `year: ''` when checking, keep the
  current value when unchecking. No validation, API, payload, or schema changes:
  registration already posts `end_year: null` and Profile already stores `null` when
  `studying` is true.
- **Done-when:** tests type a year, check the box, and assert the field is empty (and still
  disabled); registration posts `end_year: null`; Profile adds with `end_year: null`;
  focused Vitest runs and `npm run lint` pass.
- **Out of scope:** other fields, other forms, server, database.

## Changes

- `src/features/auth/JobSeekerBackgroundStep.jsx` — checkbox `onChange` becomes
  `setEducation((p) => ({ ...p, studying: e.target.checked, year: e.target.checked ? "" : p.year }))`.
- `src/features/job-seeker/Profile.jsx` — checkbox `onChange` becomes
  `setEduForm((p) => ({ ...p, studying: e.target.checked, year: e.target.checked ? '' : p.year }))`.

## Tests

- `src/features/auth/__tests__/JobSeekerRegister.test.jsx` — in “skips year validation
  when currently studying and posts end_year null”, type `2023` into the Graduation Year
  input before clicking the checkbox; assert the field has value `''` and is disabled;
  keep the existing `end_year: null` payload assertion.
- `src/features/job-seeker/__tests__/Profile.address.test.jsx` — add a focused test: open
  Education, fill Level + School, type a graduation year, click “Currently studying here”,
  assert the field is empty and disabled, submit and assert `addEducation` is called with
  `end_year: null`.

## Acceptance

`npx vitest run src/features/auth/__tests__/JobSeekerRegister.test.jsx src/features/job-seeker/__tests__/Profile.address.test.jsx`
then `npm test` and `npm run lint`, all passing.
