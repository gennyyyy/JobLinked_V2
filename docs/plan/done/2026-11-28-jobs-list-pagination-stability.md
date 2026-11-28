# Jobs List Pagination Stability — Implementation Plan

> **For agentic workers:** Execute tasks as scoped. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Browse Jobs shows every open published job (1,153) instead of a wobbling 999/1,000, and pagination is deterministic across page boundaries.

**Root cause (verified this session):**
1. `server/src/routes/jobs.js:157` — `order by j.${orderCol} ${orderDir}` has no tiebreaker. Seeded jobs share identical `created_at` (5–11 per timestamp). OFFSET pagination then duplicates/skips tied rows between page fetches; the client de-dupes by id → 999 instead of 1,000 (was 1,000 on earlier reloads — the wobble).
2. `src/shared/components/JobsBrowser.jsx` — `MAX_LOAD_PAGES = 10` × 100 caps the loaded set at 1,000 even though the API exposes `total` = 1,153, contradicting the component's own "needs the whole published set" invariant. 153 jobs are unreachable by any filter/search.

**Architecture:** Add the `id` tiebreaker (the "total order, no clock" pattern the server matcher already uses) to every `created_at desc` job list ORDER BY; raise the client page cap to 30 (loop still stops early at `collected >= total`).

**Evidence (verified):** sequential 10-page client fetch collected 999 distinct jobs (page 6 returned 100 rows, 99 fresh). The duplicated row sits in a 5-row tie group at `2026-11-22T00:33:45.710Z`. DB `created_at` distribution shows max 11 per timestamp; no inserts in the last 2 h, so the drift is pure ORDER BY non-determinism, not data churn.

## Global Constraints

- No schema.sql changes. No DB changes.
- JS/JSX only. Vitest + supertest for server tests (mocked DB via `helpers/db.js`).
- Shared worktree: touch only the files listed in your task. Commit only those files.
- Out of scope: re-seeding, changing created_at values, the other dropdowns' missing tests.

---

### Task 1: Deterministic job list ordering + regression test

**Files:**
- Modify: `server/src/routes/jobs.js:157` and `:206`
- Modify: `server/src/routes/admin-jobs.js:29`
- Modify: `server/src/routes/applications.js:116`
- Modify: `server/src/routes/reports.js:40`
- Test: `server/src/__tests__/jobs.list.test.js` (new) OR extend `jobs.crud.test.js`

**Interfaces:**
- Produces: every job list ORDER BY is a total order (created_at desc, then id desc) — or follows the user's sort direction for the public list (created_at desc, id desc / asc accordingly).
- Consumes: nothing.

- [ ] **Step 1: Add the tiebreaker to all five ORDER BY sites**

- `jobs.js:157`: `` `order by j.${orderCol} ${orderDir}, j.id ${orderDir} ...` `` (follows the requested direction)
- `jobs.js:206`: `` `order by j.created_at desc, j.id desc ...` ``
- `admin-jobs.js:29`: `` `order by j.created_at desc, j.id desc ...` ``
- `applications.js:116`: `` `order by j.created_at desc, j.id desc` ``
- `reports.js:40`: `` `bound('order by j.created_at desc, j.id desc')` ``

- [ ] **Step 2: Add a regression test**

Use the existing mocked-DB pattern (`vi.mock('../db.js', ...)`, `on()` matchers, `makeApp()`). Mock the public list query and assert the SQL actually executed contains the tiebreaker (`/order by j\.created_at desc,\s*j\.id desc/i` for the default sort, and for the public list `/order by j\.created_at (asc|desc),\s*j\.id (asc|desc)/i`). Also assert the response still returns `jobs` and `total` correctly. Follow the conventions in `jobs.crud.test.js` and `admin.pagination.test.js`.

- [ ] **Step 3: Verify**

`npx vitest run server/src/__tests__/jobs.list.test.js` (or whichever file) → pass. Then re-run the live pagination check (sequential 10-page fetch) → 1,153 distinct, zero duplicates. Show both outputs.

- [ ] **Step 4: Commit**

Commit only the server files + the new test: `Make job list pagination deterministic (tiebreaker on id)`

---

### Task 2: Raise the Browse Jobs load cap

**Files:**
- Modify: `src/shared/components/JobsBrowser.jsx` (MAX_LOAD_PAGES, line ~21)

**Interfaces:**
- Produces: Browse Jobs can load the full open published set (≤ 3,000).
- Consumes: nothing.

- [ ] **Step 1: Raise the cap**

`const MAX_LOAD_PAGES = 10` → `const MAX_LOAD_PAGES = 30`. The loop already stops at `collected.length >= total`, so this only lifts the ceiling; no other change. Keep the comment explaining the API's pageSize clamp.

- [ ] **Step 2: Verify**

`npx vitest run src/shared/components/__tests__/JobsBrowser.test.jsx src/features/job-seeker/__tests__/Jobs.a11y.test.jsx` → pass. After the API fix lands, re-run the live client load → "1153 matching vacancies" and no wobble across reloads.

- [ ] **Step 3: Commit**

`Raise Browse Jobs load cap to cover the full open job set`

---

### Final verification (architect, after both tasks)

1. Live: sequential 10–12 page fetch → distinct count = total (1,153), zero duplicates across pages.
2. Live: reload Browse Jobs 3× → "1153 matching vacancies" each time (no 999/1,000 wobble).
3. `npm run lint` clean.
4. Confirm commits touch only the listed files.
