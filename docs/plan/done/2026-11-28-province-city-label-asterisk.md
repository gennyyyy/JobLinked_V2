# Remove asterisks from fixed Province/City labels and drop “State”

Status: approved 2026-11-28 — implement via `frontend`.

## Confirmed brief

- **What:** the fixed, auto-filled Province and City/Municipality fields lose their red
  required asterisks, and the label `Province / State` becomes `Province` in all four
  forms. Values, validation, and field names (`provinceState` / `province_state`) are
  unchanged.
- **Scope:** job-seeker registration, employer registration, job-seeker Profile address
  tab, employer Company Profile contact & location tab.
- **Done-when:** all four forms render `Province` and `City / Municipality` with no
  asterisk; tests that asserted the old label or marker are updated; focused Vitest runs
  and `npm run lint` pass.
- **Out of scope:** editable fields, other labels, API, schema.

## Changes

- `src/features/auth/JobSeekerAddressStep.jsx` — `Province / State{reqMark}` → `Province`;
  `City / Municipality{reqMark}` → `City / Municipality`.
- `src/features/auth/EmployerCompanyStep.jsx` — same two labels.
- `src/features/job-seeker/Profile.jsx` — remove `required` from the fixed
  City/Municipality and Province/State `SelectField`s; label `Province / State` → `Province`.
- `src/features/employer/CompanyProfile.jsx` — remove `required` from the fixed
  City/Municipality and Province/State `SelectField`s; label `Province / State` → `Province`.

## Tests

- `src/features/job-seeker/__tests__/Profile.address.test.jsx` — change
  `/^Province \/ State/` queries to `/^Province/`.
- `src/features/job-seeker/__tests__/Profile.required.test.jsx` — update the stored-label
  query; move City/Municipality and Province out of the required-marker list and assert
  they have no marker.
- `src/features/employer/__tests__/CompanyProfile.address.test.jsx` — change
  `/^Province \/ State/` queries to `/^Province/`.
- `src/features/employer/__tests__/CompanyProfile.required.test.jsx` — move
  City/Municipality and Province out of the required-marker list and assert no marker.

## Acceptance

`npx vitest run src/features/auth/__tests__/JobSeekerRegister.test.jsx src/features/auth/__tests__/EmployerRegister.test.jsx src/features/job-seeker/__tests__/Profile.address.test.jsx src/features/job-seeker/__tests__/Profile.required.test.jsx src/features/employer/__tests__/CompanyProfile.address.test.jsx src/features/employer/__tests__/CompanyProfile.required.test.jsx`
then `npm run lint`, both passing.
