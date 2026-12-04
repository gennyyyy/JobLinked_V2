# Balance Jobseeker Profile Personal Fields — Implementation Plan

**Goal:** Move Contact Number into the row to the left of Employment Status so the personal tab forms two balanced 2×2 blocks.

**Architecture:** Frontend-only JSX reorder in `src/features/job-seeker/Profile.jsx`. No logic, validation, API, or test-behavior change.

## Confirmed Brief

- **What:** Remove the standalone Contact Number grid (currently the first row of the personal tab) and render the same `TextField` inside the Birthday / Nationality / Employment Status grid, immediately before Employment Status.
- **Resulting rows:** First / Middle, Last / Suffix, Birthday / Nationality, Contact Number / Employment Status, then full-width Professional Headline.
- **Out of scope:** field behavior, validation, labels, tests, other tabs, other roles.
- **Done when:** `npx vitest run src/features/job-seeker/__tests__` passes and `npm run lint` is clean.

## Tasks

### Task 1: Move the Contact Number field

**Files:**
- Modify: `src/features/job-seeker/Profile.jsx`

- [ ] Delete the `<div className="grid gap-4 sm:grid-cols-2">` wrapper that contains only the Contact Number `TextField`, and move the `TextField` unchanged into the grid with Birthday / Nationality / Employment Status, placed immediately before the Employment Status `SelectField`.
- [ ] Keep every prop, handler, and label exactly as-is. Leave all other fields and grids untouched.

### Task 2: Verify

- [ ] **Run:** `npx vitest run src/features/job-seeker/__tests__`
Expected: all pass (fields are queried by label, not order).
- [ ] **Run:** `npm run lint`
Expected: clean.
