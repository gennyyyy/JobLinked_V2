# Terminated badge renders red

Approved by: user (confirmed 2026-12-01)
Owner: frontend agent

## Confirmed brief

**What**
"Terminated" status badges render red instead of the current blue default. Nothing else changes:
no label text, no other status color, no layout, no data.

**Where (root cause)**
`src/shared/components/design.jsx` -> `StatusBadge` (line ~49).
It normalizes the status, then picks a tone from three arrays: `good`, `pending`, `bad`.
`terminated` is absent from all three, so it falls through to the blue default
`bg-blue-soft text-primary`. Fixing that one array fixes every Terminated badge at once,
because all screens render through this component:
- `src/features/super-admin/Employment.jsx`
- `src/features/super-admin/Applications.jsx`
- `src/features/employer/Applicants.jsx`
- `src/features/employer/Employees.jsx`
- `src/features/job-seeker/Applications.jsx`

**How**
Add `"terminated"` to the existing `bad` array in `StatusBadge`, which already maps to
`bg-danger-soft text-destructive` (red). One word. Do not create a new tone, prop,
variant, or per-screen override.

**Done when**
1. `src/shared/components/__tests__/StatusBadge.test.jsx` asserts
   `<StatusBadge status="Terminated" />` renders text `Terminated` with a className
   containing `bg-danger-soft`.
2. `npm test` passes.
3. `npm run lint` passes.

**Out of scope**
- Any other status tone or label.
- `Separated` / `Rejected` mappings (leave as they are).
- Server, database, or API changes.

## Verification (2026-12-01, re-run by architect)

- `npx vitest run src/shared/components/__tests__/StatusBadge.test.jsx` -> 1 passed.
- `npm run lint` -> exit 0.
- `npm test` -> 3 failed / 2091 passed. All three failures are server-side ADR-066 resume
  work in progress by another agent (`server/src/routes/account.js`,
  `server/src/routes/applications.js`, `server/src/upload.js`); none import `StatusBadge`.
- Item 2 of "Done when" is therefore unmet by unrelated work. Keep this file in
  `docs/plan/` and move it to `docs/plan/done/` once the full suite is green again.

## Assumptions
- Red applies everywhere a Terminated badge appears, not one screen.
- Existing danger tone tokens (`danger-soft`, `text-destructive`) are the correct red per
  the repo's Tailwind theme; no new color is introduced.
