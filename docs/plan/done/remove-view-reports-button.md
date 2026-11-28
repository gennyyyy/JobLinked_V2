# Remove "View reports" button from super-admin dashboard

Status: approved (same scope as docs/plan/remove-explore-jobs-button.md, user 2026-11-29).
Handed to `frontend`.

## Confirmed brief

- **What:** remove the "View reports" button from the super-admin overview header.
- **How:** delete the `action` prop on `PageHeading`; remove the now-unused `LinkButton`
  import and `ChartNoAxesCombined` lucide icon import.
- **Done when:** `npm run lint` and `npm test` pass, and the button is gone from `/super-admin`.
- **Out of scope:** Reports page, its route, and its sidebar entry.

## Scope

Single file: `src/features/super-admin/Dashboard.jsx`

1. ~line 63 — remove the whole `action={...}` prop from `PageHeading`; keep `title`/`description`.
2. ~line 9 — drop `LinkButton` from the `@/shared/components/design` import.
3. ~line 3 — drop `ChartNoAxesCombined` from the `lucide-react` import. Keep every other icon
   still in use (`BriefcaseBusiness`, `Building2`, `CheckCircle2`, `ClipboardCheck`, `ShieldCheck`,
   `Users`, `ArrowRight`).

No API, database, schema, or route changes.

## Acceptance

- `npm run lint` — no `no-unused-vars` errors.
- `npm test` — passes.
- `/super-admin` renders without the button; stat cards, chart, and panels unchanged.

## Notes

- This is the only in-page link to `/super-admin/reports`, but the route stays reachable from the
  sidebar nav (`src/shared/constants.js:55`, "Reports & insights"), so nothing is orphaned.
  Do not add a replacement link.
- `PageHeading({ title, action })` renders only in its action branch; without `action` it emits a
  `sr-only` `<h1>` and no visible block, so no empty gap remains. Its `description` prop is already
  ignored — do not "fix" that, out of scope.
- No test references this button. The "View Reports" string in RoleManagement.test.jsx is a
  permission label and must not be touched.
