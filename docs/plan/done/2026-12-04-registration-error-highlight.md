# Registration missed-field highlight: red instead of blue

Status: approved by user 2026-12-04.

## Brief

- What: on the job-seeker and employer registration forms, fields that failed validation must show a red
  indicator instead of the blue focus border/ring. Error text stays red.
- How: restore the lost `.register-form` rule (red border, soft red fill, red ring, red accent) for any
  field that currently shows an inline error. It is unlayered so it outranks `.form-field` focus styles
  and the shared `Input` utilities; it clears itself when the error clears. Render the missing
  `barangayDistrict` inline error so that required field can also highlight.
- Done when: empty-submit on each registration step paints every inline-error field red (including
  barangay), typing fixes a field and removes its red state, `src/features/auth/__tests__/scrollToError.test.jsx`
  passes, and `npm run lint` is clean.
- Out of scope: other forms/pages, validation rules, copy, API, database.

## Root cause

Commit f7b145c (Next.js → Vite port) replaced `src/index.css` and dropped this rule while the forms and
`scrollToError.test.jsx` kept the `.register-form` hook:

```css
.register-form div:has(> p.text-danger.text-xs) :is(input, select) {
  border-color: var(--color-danger);
  background-color: var(--color-danger-subtle);
  box-shadow: 0 0 0 1px var(--color-danger);
  accent-color: var(--color-danger);
}
```

Current tokens have `--color-danger` and `--color-danger-soft` (no `-subtle`).

## Changes

1. `src/index.css` — add, unlayered, right after `@layer components { ... }`:

   ```css
   /* Missed required registration fields: paint the box whose inline error is showing red.
      Unlayered so it outranks .form-field focus styles and Input utilities; clears when the error does. */
   .register-form div:has(> p.text-danger.text-xs) :is(input, select) {
     border-color: var(--color-danger);
     background-color: var(--color-danger-soft);
     box-shadow: 0 0 0 1px var(--color-danger);
     accent-color: var(--color-danger);
   }
   ```

   Do not move it inside `@layer components`; utilities would win back the blue focus ring.

2. `src/features/auth/JobSeekerAddressStep.jsx` — after the `barangayDistrict` `FormSelect`, inside the
   same wrapper `div` (so the error `<p>` is a direct child):

   ```jsx
   {errors.barangayDistrict && <p className="text-danger text-xs mt-1">{errors.barangayDistrict}</p>}
   ```

3. `src/features/auth/EmployerCompanyStep.jsx` — same addition after its `barangayDistrict` `FormSelect`.

## Acceptance

- `npx vitest run src/features/auth/__tests__/scrollToError.test.jsx`
- `npm run lint`
- Grep the rule into `src/index.css`; `git diff` shows only the three files above.
- Manual (dev server): submit empty steps → all inline-error fields red; `barangay` gets its message
  and red highlight; fixing a field restores normal styling.
