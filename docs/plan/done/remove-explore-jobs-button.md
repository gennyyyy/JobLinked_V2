# Remove "Explore jobs" button from job-seeker dashboard

Status: approved by user 2026-11-29. Handed to `frontend`.

## Confirmed brief

- **What:** remove the "Explore jobs" button from the job-seeker dashboard header.
- **How:** delete the `action` prop on `PageHeading`; remove the now-unused `LinkButton` import.
- **Done when:** `npm run lint` and `npm test` pass, and the button is gone from the dashboard.
- **Out of scope:** every other link to `/job-seeker/jobs` on the page ("View all" panel link
  on applications, "All recommendations", the applications `EmptyState` link) and all routing.

## Scope

Single file: `src/features/job-seeker/Dashboard.jsx`

1. Line 120 — `PageHeading action={<LinkButton href="/job-seeker/jobs">...Explore jobs</LinkButton>}`
   - Remove the whole `action={...}` prop. Keep `title` and `description`.
2. Line 14 — drop `LinkButton` from the `@/shared/components/design` import (no other use).
3. Leave `BriefcaseBusiness` in the lucide import: still used on job cards (~line 190).

No API, database, schema, or route changes.

## Acceptance

- `npm run lint` — no `no-unused-vars` errors.
- `npm test` — passes.
- `/job-seeker` renders without the button; the rest of the page unchanged.

## Notes

- `PageHeading({ title, action })` returns `null`-ish sr-only `<h1>` when `action` is missing,
  and its own JSX wrapper only renders in the action branch. So deleting the prop removes the
  whole header block and leaves no empty gap. Its `description` prop is already ignored —
  do not "fix" that, it is out of scope.
- The greeting title is `sr-only` today, so the visible delta is exactly one button.
- No test references the button label.
