# Public browse jobs: login-first block in AI matching

Confirmed with user 2026-11-29. Context: the public `/jobs` page is public, but
`POST /api/ai/job-match` requires an authenticated **job-seeker**. Signed-out
visitors currently see the AI form, get a 401, and read the misleading
"AI assistance is unavailable" banner. Add a login-first block instead.

## What

In `JobsBrowser` (shared by public `/jobs`, `/job-seeker/jobs`, saved):
- AI tab with **no signed-in user** → block: "Log in to use AI job matching"
  plus a "Log in" `LinkButton` to `/login`. No request is fired.
- AI tab with a **signed-in non-job-seeker** (employer/admin) → message:
  "AI job matching is available to job-seeker accounts." No request.
- AI tab with a **job-seeker** → the existing form and behavior, unchanged.
- A 401 on the match request shows the login-required copy; a 403 shows the
  seeker-only copy; other failures keep `MATCH_UNAVAILABLE`.

## How

- `src/shared/content/matching.js`: add `MATCH_LOGIN_REQUIRED` and
  `MATCH_SEEKER_ONLY` strings (all matching copy stays centralized).
- `src/shared/components/JobsBrowser.jsx`:
  - `const isJobSeeker = user?.role === 'job-seeker'`.
  - AI tab renders the form only when `isJobSeeker`; otherwise the block
    (signed-out vs non-seeker copy). Use `LinkButton` from design for the login
    link.
  - Guard the `matchJobs` effect with `isJobSeeker` (and add it to deps), so a
    restored sessionStorage prompt never fires for non-seekers.
  - Render the results-side AI status line only for `isJobSeeker` (a restored
    prompt must not show a mode line to a signed-out visitor).
  - In the request catch, branch on `err.status`: 401 → `MATCH_LOGIN_REQUIRED`,
    403 → `MATCH_SEEKER_ONLY`, else `MATCH_UNAVAILABLE`. Clear ranking as today.
  - Job-seeker behavior (form, submit, turn-off, storage, URL state) unchanged.
- Tests:
  - `src/shared/components/__tests__/JobsBrowser.test.jsx`: signed-out visitor
    sees the login block and a `/login` link, and `matchJobs`/the service is
    never called; an employer/admin sees the seeker-only copy, no request.
  - `src/features/job-seeker/__tests__/OpportunityList.matching.test.jsx`: make
    the existing `useAuth` mock return a job-seeker by default (existing AI
    coverage continues to pass); add 401 → login-required notice and 403 →
    seeker-only notice cases.
  - Other JobsBrowser tests only if their assertions break.

## Done when

- On `/jobs` signed out: the AI tab shows the block, and no request reaches
  `ai/job-match`.
- Signed-in job-seeker: identical AI behavior as today (tests keep passing).
- 401/403 no longer render the provider-unavailable copy.
- `npm test` (client project) and `npm run lint` pass.

## Out of scope

- Allowing anonymous AI matching server-side.
- Login return path (`/login` still lands on the role portal, not `/jobs`).
- The authenticated job-seeker browse page's behavior.
