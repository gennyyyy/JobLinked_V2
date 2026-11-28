# Remove skills-overlap display from jobseeker job cards

Date: 2026-11-29
Status: Approved by user (option: "Badge + match sentence")

## Brief

Jobseekers gain nothing from the skills-overlap readout on job cards; it adds
noise and can confuse. Remove it from every jobseeker-facing job card. Match
ordering (invisible) and the "why this matched" note stay.

## Scope

Remove from both surfaces:

- `src/shared/components/JobCard.jsx` (Jobs browser card)
  - `{match.score}% skills overlap` badge
  - `{match.matched.length} of {match.total} listed skills match: …` line
  - now-dead `showMatch` and `match` props, `hasMatch`
- `src/features/job-seeker/Dashboard.jsx` (recommendations card)
  - same badge and line, plus `match`/`hasListedSkills` locals and the
    `matchJob` import if unused after removal

Keep:

- `matchJob` in `shared/utils/jobDisplay.js` and its sorting use in
  `JobsBrowser.jsx` (`matchJob(b, user).score - matchJob(a, user).score`)
- `matchReason` ("why this matched") line
- `matchJob` unit tests

Update tests that assert the removed UI:

- `src/shared/components/__tests__/JobCard.test.jsx` (badge/line assertions)
- `src/features/job-seeker/__tests__/Dashboard.test.jsx` (badge/line assertions)

No API, schema, or backend change.

## Done when

- No jobseeker card renders "skills overlap" or "listed skills match"
- `npm test` passes
- `npm run lint` passes

## Verification (2026-11-29)

- Targeted: `npx vitest run .../JobCard.test.jsx .../Dashboard.test.jsx` → 20/20 passed.
- Full: `npm test -- --run` → 276 files passed, 1 failed. The 2 failures are in
  `server/src/__tests__/admin.pagination.test.js` and are **pre-existing and
  unrelated**: commit `220932f` added `, j.id desc` tiebreakers to
  `server/src/routes/jobs.js` and `admin-jobs.js` without updating that test's
  SQL string assertions. Those files are unmodified in this worktree.
- `npm run lint` → clean.
- `grep` for the removed strings in `src` → only the tests' absence assertions.
- Kept intact: `matchJob` sorting in `JobsBrowser.jsx:278`, the `matchReason`
  line, `jobDisplay.js` unit tests, employer/public-site cards.
