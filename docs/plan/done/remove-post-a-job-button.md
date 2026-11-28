# Remove "Post a Job" button from employer dashboard

Status: approved (same scope as docs/plan/remove-explore-jobs-button.md, user 2026-11-29).
Handed to `frontend`.

## Confirmed brief

- **What:** remove the "Post a Job" button from the employer overview header.
- **How:** delete the `action` prop on `PageHeading`; remove the now-unused `LinkButton`
  import and `Plus` lucide icon import.
- **Done when:** `npm run lint` and `npm test` pass, and the button is gone.
- **Out of scope:** every other link to `/employer/job-posts` on the page:
  - applicants `EmptyState` `href` / "Create a vacancy" (~line 100)
  - "Manage jobs" panel action (~line 106)
  - vacancy title links (~line 113)
  - "Write a great job post" (~line 141)
  Also out of scope: `JobPosts.jsx` (its own "Post a Job" at ~line 399 stays), routes, API, schema.

## Scope

Single file: `src/features/employer/Dashboard.jsx`

1. ~line 52 — remove the whole `action={...}` prop from `PageHeading`; keep `title`/`description`.
2. ~line 9 — drop `LinkButton` from the `@/shared/components/design` import.
3. ~line 3 — drop `Plus` from the `lucide-react` import. Keep `BriefcaseBusiness` (stat card,
   ~line 62) and every other icon still in use.

## Acceptance

- `npm run lint` — no `no-unused-vars` errors.
- `npm test` — passes.
- `/employer` renders without the button; the accreditation `Notice` and all other content unchanged.

## Notes

- `PageHeading({ title, action })` renders only in its action branch; without `action` it emits a
  `sr-only` `<h1>` and no visible block, so no empty gap is left. Its `description` prop is already
  ignored — do not "fix" that, out of scope.
- No test references the employer dashboard button.
