# Jobs List Performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every jobs-list screen renders from one server-filtered request with card-sized rows instead of the serial load-the-whole-set loop.

**Architecture:** Additive API capabilities (`fields=card`, `experience`/`salaryMax` filters, `POST /jobs/by-ids`) on the existing Express routes; `JobsBrowser` drops its 30-page serial load-all and maps each filter to a query param; surfaces whose dialogs consume full text fetch the single row on open. Spec: `docs/arch/adr-065-server-filtered-job-lists.md`.

**Tech Stack:** Express + node-postgres (server), React 19 + Vite + Vitest/Testing Library (client). No new dependencies. No DB migrations.

**Spec:** `docs/arch/adr-065-server-filtered-job-lists.md`

## Global Constraints

- JavaScript/JSX only — no TypeScript. Follow nearby code style.
- Browser API calls go through `src/shared/services/*` using `src/shared/lib/api.js`. No direct fetch in components.
- No `db/schema.sql` or migration changes (architect approval required for any — none are needed by this plan).
- No new npm dependencies.
- Tests: Vitest + Testing Library, `*.test.jsx`/`*.test.js` near the code. Every task runs `npm test` and `npm run lint` before its commit.
- Tailwind classes use theme tokens from `src/index.css`.
- Visual design must not change: same cards, same filters, same empty states.

## Review Focus

1. **Experience bucket values must be byte-identical across client and server** — the bucket `'1–3 years'` uses an EN DASH, not a hyphen; a mismatch silently returns zero results. Pinned in Task 1 (server) and Task 4 (client imports the same constant). Test in Task 1 asserts the en-dash bucket matches.
2. **Fast typing must not let a stale response overwrite newer results** — debounce keyword + sequence guard; last request wins. Test in Task 4.
3. **Jobs with no `Experience:` line must be excluded when an experience filter is active** (matches today's client behavior — empty bucket never matches). Test in Task 1; do not "fix" this into inclusion.
4. **A saved job that has since expired must vanish from Saved jobs** (published + unexpired visibility, same as today's load-all). Test in Task 2.
5. **Saved-ids overflow**: the by-ids cap is 500; the client truncates to the first 500 before calling so a heavy saver gets their first 500 saved jobs, not a 400. Test in Task 4.

## The card columns contract (single source of truth for Tasks 1–3, 5, 6)

Every card-slim response row contains exactly:

```
id, title, field, office, skills, tags, location, employment_type,
work_arrangement, salary_min, salary_max, vacancies, deadline,
created_at, status, company_id,
experience_label   // server-computed: substring(requirements, Experience: line); null when absent
+ employers: { id, company_name, logo_path, logo_updated_at }   // via the existing embed()
```

`experience_label` was added during implementation (amendment commit `492f7d8`): `JobCard` renders the experience badge from it, so the badge survives every card-slim list without shipping `requirements`.

Exception (Task 2 only): `POST /jobs/by-ids` rows additionally include `requirements` (keeps the saved-mode experience filter working on a bounded payload).

Explicitly excluded from card rows: `description`, `benefits`, `instructions`, `updated_at`, `remarks`, and any other full-text/meta columns.

---

### Task 1: Server — card mode + new filters on `GET /jobs`

**Files:**
- Modify: `server/src/routes/jobs.js` (the `router.get('/jobs', ...)` handler, lines ~90–161)
- Test: `server/src/__tests__/jobs.list.test.js`

**Interfaces:**
- Consumes: existing `pageParams`, `likeEscape`, `embed`, `listStatusFor`, `ORDER_COLS` (same file).
- Produces (Tasks 4–6 rely on this exact contract):
  - `GET /jobs?fields=card` → same `{ jobs, total, page, pageSize }` envelope, rows per the card-columns contract above.
  - `GET /jobs?experience=<bucket>` where bucket ∈ `['No experience', 'Entry level', '1–3 years', '3+ years']` (EN DASH in the third). Unknown value → `400 BAD_REQUEST`.
  - `GET /jobs?salaryMin=15000&salaryMax=25000` → salary-overlap filter. `salaryMax` without a numeric `salaryMin` → `400 BAD_REQUEST`.
  - `search` now matches `j.title`, `j.description`, **and** `e.company_name`.
  - `location` is now an **exact** match on the first comma-part: `lower(btrim(split_part(j.location, ',', 1))) = lower($n)` (this is what the client always meant; no current API caller passes `location`).
  - `field` is an exact match on `j.field` (added during implementation — the original plan omitted it while Task 4's rewrite sends it). No vocabulary guard: `job_field` values are dynamic reference data and unknown values correctly yield zero rows.
  - Non-`card` or empty `fields` values: only `fields=card` is valid; any other non-empty value → `400 BAD_REQUEST`.

- [ ] **Step 1: Write the failing tests** in `server/src/__tests__/jobs.list.test.js` (follow the file's existing stub/pool patterns):
  - `card mode returns only card columns` — request with `fields=card`, assert every returned row has all card keys, and none of `description`, `requirements`, `benefits`, `instructions`.
  - `card mode rejects unknown fields values` — `fields=full` → 400.
  - `experience filter matches the Experience line` — seed rows whose `requirements` contain `Experience: 2 years`, `Experience: No experience required`, `Experience: 5 years`, and one with no `Experience:` line; assert `experience='1–3 years'` (en dash) returns only the 2-year row, `experience='No experience'` returns the no-experience-required row, and the requirement-less row is excluded for every bucket.
  - `salaryMin+salaryMax is an overlap filter` — job with `salary_min=10000, salary_max=18000` matches `15000-25000`; job with null `salary_min` matches nothing.
  - `salaryMax without salaryMin is 400`.
  - `search matches company name`.
  - `location is an exact barangay match` — `location=Guyong` does not match `'Guyong Norte'` and does match `'Guyong, Santa Maria, Bulacan'`.
- [ ] **Step 2: Run tests to verify they fail.** Run: `npx vitest run server/src/__tests__/jobs.list.test.js`. Expected: new cases FAIL, existing cases PASS.
- [ ] **Step 3: Implement** in the `/jobs` handler:
  - Column list swap when `fields=card` (explicit column names, never `select j.*`):
    ```js
    const JOB_CARD_COLS = 'j.id, j.title, j.field, j.office, j.skills, j.tags, j.location, j.employment_type, j.work_arrangement, j.salary_min, j.salary_max, j.vacancies, j.deadline, j.created_at, j.status, j.company_id';
    ```
    used in place of `j.*` in the page query; the employer joins and `embed()` stay as-is.
  - Experience: define once at module level and reference in the where builder:
    ```sql
    -- expLine: the text after "Experience:" on that line (mirrors jobDisplay.js /^\s*Experience:\s*(.*)$/im)
    substring(j.requirements from '(?n)^[[:space:]]*Experience:[[:space:]]*(.*)')
    ```
    Bucket where-fragment for param `$n`:
    ```sql
    (case
      when $n = 'No experience' then
        (expLine) is not null and ((expLine) ilike any(array['%no experience%','%fresh grad%','%entry%'])
          or coalesce((regexp_match(expLine, '\d+'))[1], '')::int = 0)
      when $n = 'Entry level' then coalesce((regexp_match(expLine, '\d+'))[1], '')::int = 1
      when $n = '1–3 years' then coalesce((regexp_match(expLine, '\d+'))[1], '')::int between 2 and 3
      when $n = '3+ years' then coalesce((regexp_match(expLine, '\d+'))[1], '')::int > 3
    end)
    ```
    (expand `expLine` textually where used, or compute in a lateral — builder style is a series of `and` fragments, so inline it; add a `// ponytail: regex-on-requirements, structured experience_level column is the upgrade if this needs indexing` comment). Rows where the regex yields NULL must evaluate to false for every bucket. Validate the param against the four buckets before touching SQL, mirroring the `employmentType` guard.
  - Salary: when `salaryMax` is present (and `salaryMin` is numeric): `(coalesce(j.salary_max, j.salary_min) >= $low and j.salary_min <= $high)` — rows with null `salary_min` are excluded (NULL comparison), matching the client.
  - Search: extend the existing search fragment to `(j.title ilike $a or j.description ilike $a or e.company_name ilike $a)`.
  - Location: replace the substring fragment with `lower(btrim(split_part(j.location, ',', 1))) = lower($n)`.
  - `fields` guard: `if (q.fields && q.fields !== 'card') return err(res, 400, 'BAD_REQUEST', "fields must be 'card'")`.
  - Keep everything else (status pinning, deadline guard, ordering, pagination) untouched.
- [ ] **Step 4: Run tests to verify they pass.** Run: `npx vitest run server/src/__tests__/jobs.list.test.js`. Expected: ALL PASS (old + new).
- [ ] **Step 5: Commit.** `git add server/src/routes/jobs.js server/src/__tests__/jobs.list.test.js && git commit -m "feat(api): card mode + experience/salaryMax filters on GET /jobs"`

---

### Task 2: Server — `POST /jobs/by-ids` for Saved jobs

**Files:**
- Modify: `server/src/routes/jobs.js` (new route next to `GET /jobs`)
- Test: `server/src/__tests__/jobs.by-ids.test.js` (new)

**Interfaces:**
- Consumes: `isUuid`, `embed`, `JOB_CARD_COLS` (export it from Task 1's module scope — Task 4's saved mode and Task 2 consume it).
- Produces: `POST /jobs/by-ids` with JSON body `{ ids: string[] }` → `{ jobs: [...] }` where rows are card columns **plus `requirements`**, ordered `created_at desc`. Errors: non-array body, > 500 ids, or any non-UUID id → `400 BAD_REQUEST`. Duplicate ids are deduped server-side.

- [ ] **Step 1: Write the failing tests** (`jobs.by-ids.test.js`, mirror `jobs.list.test.js` stubs):
  - `returns card rows plus requirements for published ids`.
  - `hides unpublished and expired jobs` — a saved-but-since-expired id returns no row.
  - `rejects more than 500 ids`, `rejects a non-uuid id with 400`, `accepts duplicate ids once`.
  - `orders by created_at desc`.
- [ ] **Step 2: Run to verify fail.** Run: `npx vitest run server/src/__tests__/jobs.by-ids.test.js`. Expected: FAIL (route missing → 404).
- [ ] **Step 3: Implement** in `jobs.js`:
  - No auth middleware (public data, same as `GET /jobs` anon).
  - Validate: `Array.isArray`, `ids.length <= 500`, `ids.every(isUuid)`; dedupe with `Set`.
  - Query: card columns + `j.requirements`, the standard employer/logo joins, `where j.id = any($1::uuid[]) and j.status = 'published' and (j.deadline is null or j.deadline >= current_date)`, `order by j.created_at desc, j.id desc`. No pagination, no count.
- [ ] **Step 4: Run to verify pass.** Same command. Expected: PASS.
- [ ] **Step 5: Commit.** `git add -A server/src && git commit -m "feat(api): POST /jobs/by-ids for saved-job lists"`

---

### Task 3: Server + service — `fields=card` on the employer jobs list

**Files:**
- Modify: `server/src/routes/jobs.js` (`router.get('/employers/:employerId/jobs', ...)` — swap `j.*` for the card columns when requested)
- Modify: `src/shared/services/jobs.js` (`listEmployerJobs` gains a `fields` pass-through param)
- Test: `server/src/routes/admin.jobs.company-filter.test.js`-adjacent — add cases to the existing employer-jobs tests (locate the file covering `/employers/:id/jobs`; if none, create `server/src/__tests__/jobs.employer-list.test.js`)

**Interfaces:**
- Produces: `GET /employers/:employerId/jobs?fields=card` → same envelope/`counts`, rows = card columns + `applicant_count` + employers embed. Default (no param) unchanged — Task 5's employer edit flow keeps full rows.

- [ ] **Step 1: Write the failing test**: `employer card rows exclude full text and keep applicant_count and counts`.
- [ ] **Step 2: Run to verify fail.** Run: `npx vitest run <that test file>`. Expected: FAIL.
- [ ] **Step 3: Implement**: same `fields=card` guard pattern as Task 1; apply to the page query only (the `count(*)` and sidebar `counts` queries are untouched); add `fields = ''` to `listEmployerJobs`'s param object (additive, callers unaffected).
- [ ] **Step 4: Run to verify pass** (same command).
- [ ] **Step 5: Commit.** `git commit -m "feat(api): fields=card opt-in on employer jobs list"`

---

### Task 4: Client — `JobsBrowser` rewrite (the core fix)

**Files:**
- Modify: `src/shared/components/JobsBrowser.jsx` (delete lines ~18–23 consts `LOAD_PAGE_SIZE`/`MAX_LOAD_PAGES`, rewrite the load effect ~138–163, records memo ~251–280, render counts/Pager ~416–462)
- Modify: `src/shared/services/jobs.js` (`listJobs` gains `fields`, `experience`, `salaryMax` pass-through; new `listJobsByIds(ids)` → `api.post('jobs/by-ids', { ids })`)
- Modify: `src/shared/constants.js` — export `EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Contractual', 'Seasonal', 'Casual', 'Job Order', 'Project-based', 'Internship']`
- Modify (one-line imports, dedupe of inline copies): `src/features/employer/JobPostFormDialog.jsx` and `src/features/super-admin/Reports.jsx` import `EMPLOYMENT_TYPES` instead of their inline arrays
- Test: `src/shared/components/__tests__/JobsBrowser.test.jsx` (update existing mocks/calls; add the cases below)

**Interfaces:**
- Consumes: Task 1's `fields=card` + `experience` + `salaryMax` + extended `search`; Task 2's `POST /jobs/by-ids`; existing `getReferenceValues('job_field')` from `src/shared/services/reference.js`; `SANTA_MARIA_BARANGAYS` and the new `EMPLOYMENT_TYPES` from `@/shared/constants`; existing `matchJobs(prompt, ids)` (unchanged signature); existing `getSavedJobIds/toggleSavedJob/subscribeSavedJobs` from `@/shared/lib/savedJobs`.
- Produces: no exported API changes — this is a behavioral rewrite of one component.

- [ ] **Step 1: Rewrite the data layer inside `JobsBrowser.jsx`:**
  - Delete the load-all loop. Two load paths:
    - **Browse mode** (`!saved`): one effect keyed on `[debouncedQuery, filters, page]` calling
      ```js
      listJobs({
        search: debouncedQuery, location: filters.barangay, field: filters.field,
        employmentType: filters.type, experience: filters.experience,
        salaryMin: filters.salary ? Number(filters.salary.split('-')[0]) : null,
        salaryMax: filters.salary ? Number(filters.salary.split('-')[1]) : null,
        fields: 'card', page, pageSize: PAGE_SIZE, order: 'created_at.desc',
      })
      ```
      storing `{ jobs, total }` in state. Sequence-guard with a `reqSeq` ref (stale responses ignored) and `cancelled` cleanup, same pattern as the current `matchSeq`. `loading` true on every fetch (skeleton, as today).
    - **Saved mode**: effect keyed on `savedIds` calling `listJobsByIds(savedIds.slice(0, 500))` — truncate, don't error (Review Focus #5).
  - Debounce: inline 3-line debounced value (`useEffect` + `setTimeout` 300ms, cleared on change) for `query` only; select filters fire immediately. No new dependency.
  - Facets: `fieldOptions` from a `getReferenceValues('job_field')` effect (the reference service already page-caches; on failure the select just stays empty — same graceful behavior as today); `typeOptions = EMPLOYMENT_TYPES`; `EXPERIENCE_OPTIONS` stays the existing local constant.
  - `records` memo keeps only what the server can't do: browse mode = `jobs.filter(isBrowsable)` (gate stays for shape; accreditation never arrives on public rows today) then the AI-rank ordering sort (unchanged); saved mode = the existing client-side filter chain over saved rows (title/company text, barangay, field, type, experience, salary — all still valid: saved rows include `requirements`).
  - Match effect: `candidates` becomes the current page's browsable rows (browse mode) — `matchJobs(matchingPrompt, candidates.map(j => j.id))`; deps change from the whole set to `candidates`/`matchingPrompt`/`matchNonce` as today. Everything else in the effect stays.
  - Render: `visible = records` in browse mode (server already sliced); `{total} matching vacancies` from the response total; `Pager ... total={total}`. Saved mode unchanged (`visible = records`, count from `records.length`).
- [ ] **Step 2: Update `JobsBrowser.test.jsx`** (existing cases assert the 2-page serial load — rewrite to the new contract; keep the file's helper `job()` fixtures but give them card-shaped shapes where list-driven):
  - `browse mode issues exactly one listJobs call` with the exact param object above (assert `toHaveBeenLastCalledWith`).
  - `keyword changes are debounced` — advance fake timers, assert one call for a burst of keystrokes, last value wins (Review Focus #2).
  - `saved mode fetches by ids and truncates at 500` (mock `listJobsByIds`).
  - `match endpoint receives only the current page ids`.
  - `Pager totals come from the response, not row count` — 15 rows with `total: 40` renders 3 pages.
- [ ] **Step 3: Run the component suite.** Run: `npx vitest run src/shared/components/__tests__/ src/features/job-seeker/__tests__/ src/features/public-site/__tests__/PublicJobs.test.jsx`. Expected: all PASS (update the dependent mocks in `Jobs.a11y.test.jsx`, `Jobs.loading.test.jsx`, `OpportunityList.matching.test.jsx`, `SavedJobs.test.jsx`, `JobsBrowser.layout.test.jsx` to the new call shape — same `vi.mock` module, adjusted arguments).
- [ ] **Step 4: Run lint + full tests.** Run: `npm run lint && npm test`. Expected: clean.
- [ ] **Step 5: Commit.** `git commit -m "feat(jobs): server-filtered pagination in JobsBrowser"`

---

### Task 5: Employer — card list rows, edit dialog fetches the full row

**Files:**
- Modify: `src/features/employer/JobPosts.jsx` (pass `fields: 'card'` at both `listEmployerJobs` call sites, lines ~93 and ~125; edit-open path fetches `getJob(post.id)` before populating the form, lines ~150–163)
- Modify: `src/features/public-site/PublicEmployerProfile.jsx` (pass `fields: 'card'`)
- Test: `src/features/employer/__tests__/JobPosts.*.test.jsx` (the edit-flow fixtures: `JobPosts.benefits`, `JobPosts.education`, `JobPosts.experience`, `JobPosts.vocabulary` mock `getJob` returning the same full row the list used to carry)

**Interfaces:**
- Consumes: Task 3's `fields=card`; existing `getJob(id)` from `src/shared/services/jobs.js` (full row, unchanged).
- Produces: employer list payload is card-sized; edit form data comes from the fresh single-row fetch.

- [ ] **Step 1: Write/adjust failing tests**: in one edit-flow test, assert the form dialog populates after `getJob` resolves (mock it); assert `listEmployerJobs` was called with `fields: 'card'`.
- [ ] **Step 2: Run to verify fail**: `npx vitest run src/features/employer/__tests__`. Expected: new assertions FAIL.
- [ ] **Step 3: Implement**: add the param at both call sites; on edit click `const { data: full } = await getJob(post.id)` (guard: on error, fall back to the list row and log) then populate as today. PublicEmployerProfile: add `fields: 'card'` to its existing `listEmployerJobs` call (it renders cards only — verified).
- [ ] **Step 4: Run to verify pass**: `npx vitest run src/features/employer/__tests__ src/features/public-site/__tests__` then `npm run lint`.
- [ ] **Step 5: Commit.** `git commit -m "feat(employer): card-slim job list, edit dialog fetches full row"`

---

### Task 6: Admin — card ledger rows, review dialog fetches the full row

**Files:**
- Modify: `server/src/routes/admin-jobs.js` (line ~28: swap `j.*` for card columns; keep the `json_build_object('id', e.id, 'company_name', e.company_name, 'accreditation_status', e.accreditation_status) as employers` embed exactly as-is)
- Modify: `src/features/super-admin/JobPosts.jsx` (Review click → `getJob(job.id)` → open the dialog with the full row; dialog currently renders `job.description`, `job.requirements`, `job.remarks` from list data)
- Test: admin route test file covering `GET /admin/jobs` (extend the existing `server/src/routes/admin.*` jobs test; plus `src/features/super-admin/__tests__/JobPosts.test.jsx` if present — locate and update mocks)

**Interfaces:**
- Consumes: Task 1's card-columns contract; existing `getJob` (`canViewJob` already admits super-admin for any status — verified in `jobs.js`).
- Produces: admin ledger rows card-sized; review dialog data fresh per open.

- [ ] **Step 1: Write failing tests**: route test — `admin jobs list rows are card-slim and keep the accreditation embed`; component test — review dialog populates from `getJob` (mocked).
- [ ] **Step 2: Run to verify fail**: `npx vitest run server/src/routes src/features/super-admin`. Expected: new assertions FAIL.
- [ ] **Step 3: Implement** both sides as in Task 5.
- [ ] **Step 4: Run to verify pass** (same command) + `npm run lint`.
- [ ] **Step 5: Commit.** `git commit -m "feat(admin): card-slim jobs ledger, review dialog fetches full row"`

---

### Task 7: Verification sweep

**Files:** none created; read-only verification + fixture fixes if the suite surfaces stragglers.

- [ ] **Step 1:** `npm test` — full suite green.
- [ ] **Step 2:** `npm run lint` — clean.
- [ ] **Step 3:** Smoke test per repo dev-server rules (probe port, reuse if listening): `npm run dev`, then load `/jobs` and `/job-seeker/jobs` in a browser and confirm: cards render, filters change results via network calls (devtools: one `GET /jobs?...fields=card` per view), Saved jobs lists saved rows, AI match ranks the visible page. Report observed request count and response size for the jobs list.
- [ ] **Step 4:** Grep for stragglers of the old pattern: `grep -rn "MAX_LOAD_PAGES\|LOAD_PAGE_SIZE" src/` → zero hits; `grep -rn "listJobs(" src/` → every call site passes `fields: 'card'` or is the seeker Dashboard (deliberately excluded, see below).
- [ ] **Step 5:** Commit any fixture fixes: `git commit -m "test: align remaining jobs-list fixtures"`

## Explicit exclusions (decided, do not "improve" these)

- **Seeker Dashboard** (`src/features/job-seeker/Dashboard.jsx`): stays on full rows — its relevance scoring consumes `description`/`requirements` and it already makes one request. Porting that scoring server-side is a separate, unrequested feature.
- **`GET /jobs/:id` detail**: unchanged, full row.
- **DB indexes/schema**: no changes (existing indexes are sufficient for this access pattern).
- **Employer `JobPosts` pageSize 500 client-side filtering**: unchanged behavior, only the payload slims.

## Sign-off

Structure approved by the Lead Architect pending the user's plan review. Implementation may only begin after the user approves this plan and picks an execution method (subagent-driven recommended: Tasks 1–3 are server, Task 4 is the client core, Tasks 5–6 are leaf surfaces — one agent per task with a review between).
