# AI matching: show only the AI's picks, paginated by picks

Date: 2026-11-29
Status: Approved by user (picks-only list; 100-job pool cap; large AI-down state)
Owner: backend agent (`server/src/routes/aiMatch.js`) + frontend agent (`src/shared/components/JobsBrowser.jsx`)

## Confirmed brief

While AI matching is active, the results list must contain **only the jobs the AI
picked**, in the AI's order, paginated at 15 per page. 15 picks → 1 page; 16
picks → 2 pages. The full filtered database is not paginated in AI mode.

- The AI candidate pool is the **newest 100 jobs matching the current filters**
  (one `GET /jobs` request at the list API's max page size). No whole-database
  loop. `ponytail:` comment the ceiling and the server-side upgrade path.
- **AI unavailable / not configured:** large results-area empty state —
  “AI matching is unavailable”, body copy, **Retry** and **Show all jobs**
  (turns matching off and restores the normal list/pager).
- **AI answered but picked nothing:** the existing “No jobs match that
  request.” empty state + Clear matching.
- Search mode, saved jobs, filters, and the sidebar are otherwise unchanged.
- One small server fix: a valid empty model answer (`[]`) must return
  `mode: 'ai'` with `reasons: []` (AI answered, no matches) instead of falling
  into `mode: 'deterministic'` (AI unavailable). No request/response shape
  change.

## Server change (backend agent)

File: `server/src/routes/aiMatch.js` only, plus its test.

In `parseModelRanking`, after the `Array.isArray(entries)` guard:

```js
if (!entries.length) return { ranking: [...deterministicOrder], reasons: [] };
```

Rationale: a parsed empty array is a definite “nothing is a reasonable match”
answer, not a provider failure. Non-empty replies with no usable entry still
return `null` (failure → deterministic). `buildMatch` then sets
`mode: 'ai'` and caches it (`result.mode === 'ai'` is already cacheable).

Tests in `server/src/routes/aiMatch.test.js`:
- provider returns `[]` → 200 `{ mode: 'ai', ranking: <deterministic order>,
  reasons: [] }`;
- the empty answer is cached (second identical request does not call the
  provider again), mirroring the existing cache test pattern;
- a malformed reply still yields `mode: 'deterministic'` (existing coverage).

Do not change validation, limits, cache keys, limiter, logging, or the payload.

## Frontend change (frontend agent)

File: `src/shared/components/JobsBrowser.jsx` (+ copy module + tests).

### Constants and state

- Add `const AI_POOL_SIZE = 100` with a `ponytail:` comment: the list API caps
  `pageSize` at 100; AI ranks this bounded newest-100 filtered pool. Upgrade
  path: accept filters on `POST /ai/job-match` and rank up to 3,000 server-side
  if pools ever exceed 100.
- Delete `ranking` and `matchNotice` state. Add:
  - `matchResult`: `null | { mode: 'ai' | 'deterministic', picks: [{ jobId, reason }] }`
  - `matchError`: `''` (request failure message)
  - `poolNonce`: number (retry a failed pool fetch)
- Keep `matchBusy`, `matchNonce`, `matchSeq`, `loading`, `error`, `total`, `jobs`.

### Filter → pool fetch (existing browse effect)

- Derive `const aiActive = Boolean(matchingPrompt) && !saved`.
- Fetch `page: aiActive ? 1 : page`, `pageSize: aiActive ? AI_POOL_SIZE : PAGE_SIZE`.
- Include `poolNonce` in the effect deps so Retry can refetch a failed pool.
- Keep the stale-bookmark page clamp only when `!aiActive`.
- On an AI pool fetch failure, the existing `error` state feeds the AI-down
  empty state (not `InlineError`) while `aiActive`.

### Match effect

- Guard unchanged: `saved || !isJobSeeker || !matchingPrompt || !candidates.length || loading`.
- `matchJobs(matchingPrompt, candidates.map((job) => job.id))` (signature unchanged).
- Success:
  ```js
  setMatchResult({
    mode: result?.mode === 'ai' ? 'ai' : 'deterministic',
    picks: (Array.isArray(result?.reasons) ? result.reasons : [])
      .map(({ jobId, reason }) => ({ jobId: String(jobId), reason }))
      .filter((pick) => pick.jobId),
  })
  setMatchError('')
  ```
- Failure: `setMatchResult(null)`; `setMatchError(401 → MATCH_LOGIN_REQUIRED,
  403 → MATCH_SEEKER_ONLY, else MATCH_UNAVAILABLE_BODY)`.
- Keep the deferred `setMatchBusy(true)` and the sequence guard.

### Derived AI view

```js
const aiActive = Boolean(matchingPrompt) && !saved && isJobSeeker
const aiFailure = aiActive && (matchError || error || (matchResult && matchResult.mode !== 'ai'))
const aiPending = aiActive && !aiFailure && (loading || matchBusy || (!matchResult && candidates.length > 0))
const aiRecords = /* picks joined to candidates, in pick order, isBrowsable already applied:
                    candidates map by id → map matchResult.picks → attach matchReason → drop missing */
const aiNoMatches = aiActive && !aiFailure && !loading && !matchBusy && !aiPending && aiRecords.length === 0
```

`aiRecords` is `null` until `matchResult.mode === 'ai'`. The pick order from
`reasons` is the display order; do **not** re-sort by skills/recency.

### Rendering

- Status strip (`Flash`): pending when `aiPending`; success with
  `matchDoneLabel(aiRecords.length)` when `matchResult.mode === 'ai'` and picks
  exist. No warning strip in AI mode — failures use the large empty state.
- `aiFailure` → `EmptyState`:
  - title `MATCH_UNAVAILABLE_TITLE`
  - description `matchError || error || MATCH_UNAVAILABLE_BODY`
  - action: **Retry** (`retryMatching`) + **Show all jobs** (`applyMatching('')`)
- `aiPending` → `JobListSkeleton count={4}`.
- `aiNoMatches` → `EmptyState` title “No jobs match that request.”,
  description “Clear the matching request to return to skills-based browsing.”,
  action **Clear matching** (`applyMatching('')`).
- `aiActive` with picks → card grid of `visibleRecords`; card
  `matchReason={job.matchReason}`; pager total = `aiRecords.length`.
- Hide the `{count} matching vacancies` line while `aiActive` (the strip carries
  the count). Search/saved rendering is unchanged.
- Card grid uses `visibleRecords = aiActive ? aiRecords.slice((safePage-1)*15,
  safePage*15) : records`; `safePage = aiActive ? Math.min(page,
  Math.max(1, Math.ceil(aiRecords.length / 15))) : page`.
- Pager: `total={aiActive ? aiRecords.length : total}`, `page={safePage}`,
  `onChange={setPage}`, `label="jobs"`. Picks-only total makes 15 → one page,
  16 → two pages.
- `applyMatching(prompt)`: also `setMatchResult(null)`, `setMatchError('')`,
  `setMatchBusy(false)`. Keep `setPage(1)` and `setMatchNonce` for a non-empty
  prompt.
- `updateFilter` / `resetFilters`: also clear `matchResult` and `matchError` so
  stale picks never flash before the pool refetch.
- `retryMatching()`: clear `matchError` and `error`; if `candidates.length`
  bump `matchNonce`, else bump `poolNonce`.
- `chooseMode(false)` / **Turn off** keep clearing the prompt.

### Copy

`src/shared/content/matching.js`:

- Keep `MATCH_RUNNING`, `MATCH_BUTTON_BUSY`, `matchDoneLabel`.
- Replace `MATCH_UNAVAILABLE` with:
  ```js
  export const MATCH_UNAVAILABLE_TITLE = 'AI matching is unavailable'
  export const MATCH_UNAVAILABLE_BODY = 'AI assistance is unavailable right now. Retry, or show all jobs without AI matching.'
  export const MATCH_RETRY = 'Retry'
  export const MATCH_SHOW_ALL = 'Show all jobs'
  ```
- `matchDoneLabel` stays: `AI matching complete — ranked ${count} ${count === 1 ? 'job' : 'jobs'}.`

### Tests

`src/features/job-seeker/__tests__/OpportunityList.matching.test.jsx`
- AI pool: `listJobs` is called with `pageSize: 100` and `page: 1` when a prompt
  is active; `matchJobs` receives every browsable pool id.
- Picks-only: mock picks `['j3']` → only the Warehouse Helper card renders.
- **Pagination:** build 16 browsable fixture jobs, mock 16 picks → page 1 shows
  15 cards and the pager reports 2 pages; click page 2 → the 16th card. This is
  the user's acceptance case.
- `mode: 'deterministic'` → large AI-down state with
  `MATCH_UNAVAILABLE_TITLE`/`MATCH_UNAVAILABLE_BODY`, Retry and Show all jobs;
  Retry re-calls `matchJobs`; Show all jobs restores the normal list and pager.
- `mode: 'ai', reasons: []` → “No jobs match that request.” + Clear matching.
- Pending strip while the deferred promise is unresolved; done strip after.
- Filter change re-fetches the 100-pool and re-ranks; only new picks render.
- Turn off restores the normal server pager/count.
- Update the copy test: remove `MATCH_UNAVAILABLE`, add the new strings, add
  `'AI assistance is unavailable — showing skills-based ranking.'` to `RETIRED`.

`src/shared/components/__tests__/JobsBrowser.test.jsx` /
`JobsBrowser.layout.test.jsx` / `Jobs.loading.test.jsx`: update only what the
new calls/copy force.

## Done when

- AI mode shows only the AI's picks; 15 picks = 1 page, 16 = 2 pages.
- AI-down shows the large empty state with Retry + Show all jobs; no unranked
  jobs appear in the AI view.
- Empty AI answer shows “No jobs match that request.”
- `npx vitest run <affected suites>` passes; `npm test -- --run` passes;
  `npm run lint` is clean.

## Verification (2026-11-29)

- Backend: `npm --prefix server run test -- src/routes/aiMatch.test.js` → 25/25
  passed. Empty `[]` → `mode: 'ai'`, `reasons: []`, cached; malformed replies
  still fall back to deterministic.
- Targeted client suites: 5 files, 54/54 passed (includes the 16-pick/2-page
  acceptance case, AI-down Retry/Show all, empty picks, page-2 resubmit, and the
  empty-pool filter-change regression).
- Full suite: `npm test -- --run` → 282 files passed, 1 skipped; 2021 tests
  passed, 7 skipped.
- `npm run lint` → clean.
- Diff review: search-mode count line and skills order restored; AI mode
  hidden/count-free; no server contract shape change.

## Out of scope

- Server-side filter contract / >100-job AI pools.
- The AI prompt semantics, model choice, ranking weights, cache, limiter.
- Search mode, saved jobs, job detail, dashboard.
- Schema or migration changes.
