# Clarify the skills tag-box explanation

Status: approved 2026-11-28 — implement via `frontend`.

## Confirmed brief

- **What:** only the helper text under the three skills tag boxes changes so users know
  to start typing; suggestions appear as they type. Tag-box behavior, placeholders,
  suggestion source, and validation are unchanged.
- **Copy:**
  - Registration (`JobSeekerBackgroundStep`): `Start typing to see matching skills from
    PESO's list; press Enter to add. Optional.` (TagField still appends `Up to 20.`)
  - Profile (`Profile.jsx`): `Start typing to see matching skills from PESO's list;
    press Enter to add.`
  - Employer job post (`JobPostFormDialog`): `Start typing to see matching skills from
    PESO's list; press Enter to add. Any skill you type counts towards matching.`
- **Done-when:** all three render the new copy; focused Vitest runs and `npm run lint`
  pass.
- **Out of scope:** picker/dropdown, datalist behavior, placeholders, validation.

## Changes

- `src/features/auth/JobSeekerBackgroundStep.jsx` — the `TagField` `help` prop.
- `src/features/job-seeker/Profile.jsx` — the skills `TagField` `help` prop.
- `src/features/employer/JobPostFormDialog.jsx` — the skills `TagField` `help` prop.

## Tests

No test asserts these strings. Verify by rendering; run:

`npx vitest run src/features/auth/__tests__/JobSeekerRegister.test.jsx src/features/job-seeker/__tests__/Profile.skills.test.jsx src/features/job-seeker/__tests__/Profile.a11y.test.jsx src/features/employer/__tests__/JobPostFormDialog.vocabulary.test.jsx`
then `npm run lint`.
