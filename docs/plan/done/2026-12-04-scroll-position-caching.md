# Scroll Position Caching Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Execution is dispatched to the `frontend` agent with this plan path.

**Goal:** Returning to a job list after viewing a job restores the scroll position the user had, instead of landing at the top.

**Architecture:** One new component, `ScrollManager`, mounted once in `App.jsx`. It keeps a module-level `Map` keyed by `pathname + search`, saves the window scroll position synchronously on every location change, and restores it when the new location is a job list route that has a saved value. Job details (and every other page) always open at top because they are never saved.

**Tech Stack:** React 19, react-router-dom v7 (custom `StaticUrlRouter`, see `src/shared/lib/StaticUrlRouter.jsx`), Vitest + Testing Library.

**Spec:** Approved in-chat design (this session). Bounded change: no separate spec file.

## Context the implementer needs

- Every in-app navigation pushes a **new** history entry with a frozen URL (`StaticUrlRouter`, ADR-041). Job detail back-links (`<Link to="/job-seeker/jobs">` at `src/features/job-seeker/JobDetail.jsx:78`, `<Link to="/jobs">` at `src/features/public-site/PublicJobDetail.jsx:66`) are PUSH navigations, so neither browser-native scroll restore nor React Router's `<ScrollRestoration />` (data-router-only; this app uses `<Router>` + `<Routes>`) can apply.
- All pages scroll on `window` (`min-h-screen` layouts; `JobSeekerLayout` does not pass `fixedContent` to `TopNavLayout`).
- Route components are lazy-loaded under `Suspense` in `App.jsx`; when a list first renders its chunk may still be loading, so the document is short and the browser clamps `scrollTo` past its height. Restoration therefore retries for ~1s.
- `PageTitle` (`src/App.jsx:234`) is the existing pattern for a component mounted inside `StaticUrlRouter` that reacts to `useLocation()`.

## Global Constraints

- JavaScript/JSX only, no TypeScript.
- New tests: `*.test.jsx` under `src/shared/lib/__tests__/`, Vitest + jsdom + Testing Library (`src/test/setup.js` is shared setup).
- No new dependencies.
- No changes to `db/schema.sql`, no API changes, no routing/URL behavior changes.
- Verification commands: `npm test` and `npm run lint` must pass.

## Review Focus

1. Saved position exceeds the list's final height (fewer jobs after data/filter change) — expected: browser clamps to bottom of list, no error, no loop. Pinned by Test 1 (jsdom documents are always too short, so Test 1 is the clamp case).
2. Rapid double navigation (open job, immediately back, open another) — expected: the final location governs what is saved and restored. Pinned by Test 2.
3. Hash navigation (`/jobseeker/settings` → `Navigate to="/job-seeker/profile#account-overview"`) must not restore — expected: scrolls to top. Pinned by Test 3.
4. Future list pages (e.g. employer profile job list) are not restored until their path is added to `RESTORE_ROUTES` — documented extension, one string, no test.
5. iOS momentum scroll firing after navigation — expected: sync-save reads `window.scrollY` at effect time (before any programmatic scroll), so the value is intact. Covered by the manual smoke step; not reproducible in jsdom.

---

### Task 1: ScrollManager component, mount, tests

**Files:**
- Create: `src/shared/lib/ScrollManager.jsx`
- Modify: `src/App.jsx` (mount next to `<PageTitle />`, inside `<StaticUrlRouter>` and outside `<Suspense>`, around line 96)
- Test: `src/shared/lib/__tests__/ScrollManager.test.jsx`

**Interfaces:**
- Consumes: `useLocation` from `react-router-dom` (works under `StaticUrlRouter`; same as `PageTitle`).
- Produces: nothing downstream — leaf component.

Exact decisions (do not redesign):
- Module top: `const cache = new Map()` and `const RESTORE_ROUTES = ['/jobs', '/job-seeker/jobs', '/job-seeker/saved']`.
- Key format: `${location.pathname}${location.search}`.
- Do NOT set `history.scrollRestoration = 'manual'` — native auto-restore on POP converges to the same value ours sets; leaving it alone preserves current reload/POP behavior.
- No scroll event listener. The location-change effect saves synchronously: navigation re-renders happen before any programmatic scroll, so `window.scrollY` at effect time is still the user's position.
- Retry loop: after the first `restore` attempt, `setTimeout(…, 50)` retries while `window.scrollY < savedY`, max 20 attempts (≈1s deadline). Plain `setTimeout`, not rAF, so Vitest fake timers control it.
- Hash rule: if `location.hash` is non-empty, always `window.scrollTo(0, 0)` and never restore.

- [ ] **Step 1: Write the failing tests**

`src/shared/lib/__tests__/ScrollManager.test.jsx`, following the router setup pattern in `src/shared/lib/__tests__/StaticUrlRouter.test.jsx` (render `<StaticUrlRouter entry=…>` with `<Routes>`; drive navigation via a small probe component using `useNavigate` — do not import lazy page components). Spy on `window.scrollTo` (`vi.spyOn(window, 'scrollTo').mockImplementation(() => {})` — jsdom does not implement it) and define `window.scrollY` per scenario with `Object.defineProperty(window, 'scrollY', { configurable: true, value: N })` (pattern used in `src/shared/components/__tests__/TermsModal.test.jsx`).

1. `restores the saved position when a list route is re-entered` — entry `/job-seeker/jobs`, scrollY 800; navigate to `/job-seeker/jobs/42` (expect a `scrollTo(0, 0)` call); navigate back to `/job-seeker/jobs` (expect `scrollTo(0, 800)`).
2. `opens a job detail at the top even when that job was viewed before` — continue from test 1's flow: on the detail set scrollY 500, go back to the list (restores 800), then navigate to `/job-seeker/jobs/42` again (expect the last `scrollTo` call for that navigation to be `(0, 0)`, not 500).
3. `does not restore when the target location has a hash` — save a scroll for `/job-seeker/profile` (scrollY 350, navigate away, navigate back to plain `/job-seeker/profile` first to prove restore works is optional — minimum: navigate to `/job-seeker/profile#account-overview` and expect `(0, 0)`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/shared/lib/__tests__/ScrollManager.test.jsx`
Expected: FAIL — cannot resolve `../ScrollManager` (module does not exist yet).

- [ ] **Step 3: Implement `ScrollManager.jsx` per the exact decisions above**

Default-export component; ~35 lines. `useEffect` keyed on `location`:
1. If a previous key exists in a ref, `cache.set(prevKey, window.scrollY)`.
2. If `location.hash` → `scrollTo(0, 0)`.
3. Else if `RESTORE_ROUTES.includes(location.pathname)` and `cache.has(key)` → `restore(savedY)` (immediate attempt + `setTimeout` retries per the decisions above).
4. Else → `scrollTo(0, 0)`.
5. Store the current key in the ref.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/shared/lib/__tests__/ScrollManager.test.jsx`
Expected: PASS (3 tests). Use `vi.useFakeTimers({ toFake: ['setTimeout'] })` if needed to exhaust retries deterministically.

- [ ] **Step 5: Mount in App.jsx**

Add `import ScrollManager from './shared/lib/ScrollManager'` and render `<ScrollManager />` directly after `<PageTitle />` (line ~96). No other App changes.

- [ ] **Step 6: Full suite + lint**

Run: `npm test && npm run lint`
Expected: PASS / clean.

- [ ] **Step 7: Commit**

```bash
git add src/shared/lib/ScrollManager.jsx src/shared/lib/__tests__/ScrollManager.test.jsx src/App.jsx
git commit -m "Restore job list scroll position after viewing a job"
```

- [ ] **Step 8: Manual smoke (done-when)**

Start the dev server only if none is listening on the configured port (probe first; one server per port). Then verify in the browser:
1. `/job-seeker/jobs` — scroll down, open a job, click "Back to all jobs" → the list returns to the same scroll position.
2. Open a job from Saved Jobs and go back → same behavior on `/job-seeker/saved`.
3. Public site: `/jobs` → job → back → position kept.
4. Open the same job twice in a row → detail opens at top both times.
5. Reload the page → behavior unchanged (browser-native reload restore still works).
6. `/jobseeker/settings` → lands on profile account-overview section as before (hash rule).
