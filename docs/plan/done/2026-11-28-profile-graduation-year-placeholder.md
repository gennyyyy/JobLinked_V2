# Add the graduation-year placeholder to the Profile education form

Status: approved 2026-11-28 — implement via `frontend`.

## Confirmed brief

- **What:** the Profile education form’s “Graduation Year” input gets the same
  `placeholder="e.g. 2024"` hint the registration form already shows. Registration is
  unchanged.
- **How:** one prop on the existing `TextField` in `Profile.jsx`; no behavior or validation
  change.
- **Done-when:** the placeholder renders on the Profile Graduation Year field; focused
  Vitest runs and `npm run lint` pass.
- **Out of scope:** the registration field, input mode, validation, server, schema.

## Changes

- `src/features/job-seeker/Profile.jsx` — add `placeholder="e.g. 2024"` to the
  `<TextField label="Graduation Year" …>` in the education tab.

## Tests

No test asserts this placeholder. Run:

`npx vitest run src/features/job-seeker/__tests__/Profile.address.test.jsx src/features/job-seeker/__tests__/Profile.required.test.jsx`
then `npm run lint`.
