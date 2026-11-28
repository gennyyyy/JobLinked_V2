# Browse state survives back navigation (URL + sessionStorage)

Confirmed with user 2026-11-29. Bug: searching/filtering Browse Jobs, opening a
job, then pressing the browser back button returns to a reset browse screen.

## Root cause

`JobsBrowser` keeps `query`, `filters`, and `page` only in component `useState`.
The URL never carries them, so navigating to a job detail unmounts the browser
and browser back remounts it with empty initial state. The public bulletin has
the same bug; it only seeds `keyword`/`location` read-only from the URL.

## What

1. **URL is the source of truth for search state** in `JobsBrowser` (shared by
   the public bulletin, Browse Jobs, and Saved jobs):
   - Param names: `keyword` (text search), `location` (barangay — the names
     `HomeHero` already writes), `field`, `type`, `salary`, `experience`, `page`.
   - On mount, hydrate `query`/`filters`/`page` from the params.
   - On state change, write the params back with `setSearchParams(..., { replace: true })`,
     omitting empty values and page 1 so a clean browse URL stays clean.
   - Remove the `initialQuery`/`initialBarangay` props — the URL is the seed.
2. **AI mode + prompt are session-personal, not link state**: persist
   `{ open: aiMode, prompt: matchingPrompt }` in `sessionStorage` under
   `joblinked.jobsAi` (same `joblinked.*` convention as `savedJobs`). Restore on
   mount; restoring a prompt re-fires the existing `matchJobs` effect (accepted:
   one AI request on return). Clear the entry when both are at defaults.
3. **PublicJobs** drops the `key={searchParams.toString()}` remount hack and the
   initial props; it renders `<JobsBrowser jobHref={...} />`. (The key must go —
   with URL writes it would remount on every keystroke and drop focus.)
4. `HomeHero` keeps writing `keyword`/`location` — no change there.

## Files

- `src/shared/components/JobsBrowser.jsx` — URL hydration + sync helpers,
  sessionStorage persistence for AI state, remove initial props, `useSearchParams`.
- `src/features/public-site/PublicJobs.jsx` — remove key + initial props.
- `src/shared/components/__tests__/JobsBrowser.test.jsx` — update seeding tests
  to URL params; add: hydration from params, writes on change, remount with the
  same URL restores results (the back-navigation invariant).
- `src/features/public-site/__tests__/PublicJobs.test.jsx` — update mock
  (no initial props; assert HomeHero-style `keyword`/`location` URLs work).
- `src/features/job-seeker/__tests__/OpportunityList.matching.test.jsx` — clear
  sessionStorage between tests; add: seeded sessionStorage restores AI tab +
  prompt and re-sends the request; toggling off clears storage.
- Other `JobsBrowser` test files only as their assertions break.

## Done when

- Typing/filtering/paging writes params to the URL (`replace`, no history spam).
- Mounting the browser on a URL with params restores search, filters, and page —
  so browser back from a job detail restores the previous result set.
- AI tab and active prompt survive leaving to a job detail and coming back
  within the tab session; "Turn off" / switching to Search clears the stored state.
- `npm test` (client project) and `npm run lint` pass.

## Out of scope

- The `JobDetail` "Back to all jobs" link (it deliberately goes to the clean list).
- Server, API, ranking algorithm, matching content strings.
- Cross-tab/localStorage persistence of browse state; ranking results are not
  cached (a restored prompt re-ranks with one request, by design).
