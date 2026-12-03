# Browse Jobs Profile Ranking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the normal Browse Jobs page (not AI matching), job-seekers see results ordered by how well each job matches their profile — skills first, education second, plus the barangay/preferred-position/recency signals the existing ranker already computes.

**Architecture:** Reuse and extend the existing, tested deterministic ranker `server/src/matching/score.js` (`rankPool`) with one new **education** signal. `GET /api/jobs` gains an opt-in `ranked=1` param (job-seeker only) that runs the same filter/count as today, ranks the filtered pool in JS, and slices pages from the ranked order. Frontend change is one request param sent only by `JobsBrowser` for logged-in seekers outside AI mode.

**Tech Stack:** Express + pg (server), React + Vite (web), Vitest. **No database schema changes.**

**Spec:** The approved in-chat design (2026-12-03) — summarized in §Design below; this plan is self-contained.

## Confirmed brief

- **What:** profile-ranked ordering of Browse Jobs results for logged-in job-seekers; silent reorder (no toggle, no badge). Ranked results still respect active filters, keyword search, and pagination.
- **How:** extend `rankPool` with an education signal; `ranked=1` opt-in param on `GET /api/jobs`; `JobsBrowser` sends it only when the viewer is a job-seeker and AI-match mode is off.
- **Done when:** a logged-in seeker's browse list puts skills/education-matching jobs first, total/page counts are unchanged, everyone else (anonymous, employer, super-admin, seeker Dashboard, Saved, public bulletin, AI mode) is byte-for-byte unaffected, and `npm test` + `npm run lint` pass.
- **Out of scope:** reason badges on cards, sort toggle, Saved-jobs ordering, AI-match pool composition, fuzzy matching of free-text education fields/`education_summary`.

## Design (approved)

### Contract: GET /api/jobs?ranked=1

- `ranked=1` is allowed **only** for an authenticated `job-seeker`. Anonymous or any other role sending it → `400 BAD_REQUEST` (`ranked=1 requires a signed-in job-seeker`), before any DB work. A `ranked` value other than `1` (non-empty) → `400 BAD_REQUEST` (`ranked must be 1`). Absent/empty `ranked` → today's behavior exactly.
- Response shape unchanged: `{ jobs, total, page, pageSize }`. `total` still comes from the existing count query over the same WHERE. Only row **order** changes.
- Rows keep the ADR-065 card column list; `j.requirements` is selected **only** for scoring and **stripped** from response rows (no text blob in payloads).
- Ranked branch ignores the `order` param (documented in the contract) and always uses a bounded pool: `LIMIT 3000` (same cap as AI-match `MAX_CANDIDATES`), no OFFSET.

### Scoring: extend `rankPool` (existing file `server/src/matching/score.js`)

Weights become `{ skills: 0.55, education: 0.3, barangay: 0.2, position: 0.1, recency: 0.15 }`. Magnitudes only — the existing `points / active` ratio renormalizes, and signals the seeker lacks drop out (empty profile still orders by recency; proven behavior, keep it).

Education clause = fraction of its **usable** sub-checks met (same shape as skills `matched / skills.length`):

1. **Field match** (usable when the seeker has a non-empty profile `field`): `job_seekers.field` equals `job_vacancies.field` — both are controlled `job_field` vocabulary values, compare normalized + lowercased (same normalize as skills). Clause text: `Education field matches`.
2. **Level meets requirement** (usable when the job has a parsed `Education:` requirement line with required rank ≥ 1 **and** the seeker has at least one education row with a mapped rank): seeker's highest mapped level ≥ required level. Clause text: `Meets education requirement`.

Education-line parse (in `score.js`, JS side — the ranked pool rows carry `requirements`):

```js
const EDUCATION_LINE = /^\s*Education:\s*(.*)$/im;
```

Ordinal ladders (hardcoded mirrors; the frontend list lives in `src/shared/constants.js` `JOB_EDUCATION_LEVELS`, seeker levels are the seeded `education_level` reference values — `db/seed.sql`):

```js
// Job requirement option → required rank. ponytail: 'College Graduate' and
// 'College Level' both map to 5 (education rows carry no graduate flag);
// split them if attainment status is ever recorded. Read reference_data
// sort_order instead if admins gain the ability to add levels.
const REQUIRED_RANKS = {
  'elementary graduate': 1,
  'high school graduate': 2,
  'senior high school graduate': 3,
  'vocational / tesda graduate': 4,
  'college level': 5,
  'college graduate': 5,
  'post-graduate': 6,
};
// Seeker education row level → attained rank. Unknown level → no contribution.
const ATTAINED_RANKS = {
  'elementary': 1,
  'high school': 2,
  'senior high school': 3,
  'vocational': 4,
  'college': 5,
  'post-graduate': 6,
};
```

- `No Formal Education Required` (or no line) → required rank 0 → sub-check **inactive** (constrains nobody; must not create a uniform boost).
- `ponytail:` free-text `education.field` ("BS Information Technology") and `education_summary` are ignored as unreliable — only profile `field` (controlled vocabulary) participates. Upgrade path: token overlap when profiles are rich enough to matter.
- Reasons still flow through `capReason` and stay capped at 30/200 — the AI-match fallback already renders them; browse mode simply does not (silent reorder).

### Ranked branch flow (inside `GET /jobs`, after `whereSql` is built and `total` computed)

1. Pool query: same FROM/JOIN/WHERE as the list query, columns `JOB_CARD_COLS, j.requirements`, employer/logo join columns identical, `order by j.created_at desc, j.id desc limit 3000` (cap constant `RANK_POOL_CAP = 3000` with a ponytail comment: real pagination over the pool if it ever grows).
2. Profile queries: `select skills, field, barangay_district, preferred_position from job_seekers where id = $1` and `select level, field from education where seeker_id = $1`.
3. `const ranked = rankPool(poolRows, profile)` → `order` array of ids; build `Map(id → row)`; slice `[ (page-1)*size, page*size )`.
4. Strip: `jobs = slice.map(({ requirements, ...rest }) => embed(rest))`; respond `{ jobs, total, page: safePage, pageSize: safeSize }`.

### Frontend

- `src/shared/services/jobs.js`: `listJobs` gains `ranked = false`; appends `ranked=1` when truthy.
- `src/shared/components/JobsBrowser.jsx` browse fetch adds `ranked: isJobSeeker && !aiActive ? 1 : null` (falsy values are simply not appended). AI mode keeps its newest-100 pool; Saved uses `listJobsByIds` (untouched); `Dashboard.jsx` and public bulletin untouched.

## Global Constraints

- JavaScript/JSX only — no TypeScript (repo rule).
- Browser never touches the DB; ranking happens server-side (`server/` owns SQL).
- Do not modify `db/schema.sql` — zero migrations in this plan.
- Tests are Vitest; run with `npm test`, lint with `npm run lint` (both must pass before each commit is considered done).
- Follow existing file conventions: server route tests in `server/src/routes/jobs.<feature>.test.js`; shared scoring tests in `server/src/matching/score.test.js`.
- Keep every export the AI-match path uses intact (`rankPool`, `capReason`) — `server/src/routes/aiMatch.js` and its tests must pass unchanged (its profile query does not fetch education, so the new clause is inactive there).

## Review Focus

The failure modes this design implies but no single test naturally covers — each pinned by a named test in its owning task:

1. **Empty/sparse profile with `ranked=1`** → list still loads in recency order, no 500, no divide-by-zero in the renormalization. Pinned: Task 1 `rankPool` empty-profile test + Task 2 route test with empty profile/education rows.
2. **Legacy vacancy with no skills, no field, no Education line** → scores 0 on education/skills, still appears in the list (never dropped). Pinned: Task 1 `rankPool` legacy-job test.
3. **Pagination across a ranked pool** → page 2 is the next-ranked slice, no duplicates across pages, `total` agrees with the count query. Pinned: Task 2 slice assertion (page 2 of a 3-row pool).
4. **`requirements` blob leak** → ranked responses never carry `requirements` on a job row. Pinned: Task 2 strip assertion.
5. **AI-match regression** → `rankPool` called without education still produces identical order to today. Pinned: Task 1 existing tests still pass unchanged + Task 1 new test that an education-less profile ignores jobs' education signals.

---

### Task 1: Extend `rankPool` with the education signal

**Files:**
- Modify: `server/src/matching/score.js`
- Test: `server/src/matching/score.test.js`

**Interfaces:**
- Consumes: existing `rankPool(jobs = [], profile = {})` (unchanged call signature), `normalize` from `../aiProvider.js`.
- Produces: `rankPool` with profile keys `field` (string) and `education` (array of `{ level, field }` rows, as returned by `select level, field from education`). Exported `WEIGHTS` may stay private; nothing new is exported. Return shape unchanged: `{ order: jobId[], reasons: { jobId, reason }[] }`.

- [x] **Step 1: Write the failing tests** — add to `score.test.js` (reuse the existing `job()` row factory; it needs a `field` and `requirements` default — extend the factory with `field: ''`, `requirements: ''`):

```js
describe('rankPool education signal', () => {
  const eduProfile = (over = {}) => ({
    field: 'Information Technology',
    education: [{ level: 'College', field: 'BSIT' }],
    barangay_district: '',
    ...over,
  });

  it('education field match ranks a matching job above a non-matching one', () => {
    const jobs = [
      job({ id: 'other', field: 'Agriculture', created_at: '2026-02-01T00:00:00.000Z' }),
      job({ id: 'it', field: 'Information Technology', created_at: '2026-01-01T00:00:00.000Z' }),
    ];
    expect(rankPool(jobs, eduProfile()).order).toEqual(['it', 'other']);
  });

  it('level meets requirement: College seeker beats the Post-Graduate-only job', () => {
    const jobs = [
      job({ id: 'pg', requirements: 'Education: Post-Graduate', created_at: '2026-02-01T00:00:00.000Z' }),
      job({ id: 'college', requirements: 'Education: College Level', created_at: '2026-01-01T00:00:00.000Z' }),
    ];
    expect(rankPool(jobs, eduProfile({ field: '' })).order).toEqual(['college', 'pg']);
  });

  it("'No Formal Education Required' behaves like no line (clause inactive)", () => {
    const profile = eduProfile({ field: '' });
    const jobs = [
      job({ id: 'none', requirements: 'Education: No Formal Education Required', created_at: '2026-01-01T00:00:00.000Z' }),
      job({ id: 'bare', requirements: '', created_at: '2026-01-01T00:00:00.000Z' }),
    ];
    // Identical everything else → stable id order proves no uniform boost.
    expect(rankPool(jobs, profile).order).toEqual(['bare', 'none']);
  });

  it('legacy job without skills/field/education line still appears, scored zero', () => {
    const profile = eduProfile();
    const jobs = [job({ id: 'legacy', skills: undefined, field: null, requirements: null })];
    const result = rankPool(jobs, profile);
    expect(result.order).toEqual(['legacy']);
    expect(reasonFor(result, 'legacy')).toBe('No profile signals matched');
  });

  it('profile without education keys ignores job education signals (AI fallback unchanged)', () => {
    const profile = { skills: ['welding'], barangay_district: 'Poblacion', preferred_position: '' };
    const jobs = [
      job({ id: 'edu', field: 'Information Technology', requirements: 'Education: College Graduate' }),
      job({ id: 'weld', title: 'Welder', created_at: '2026-02-01T00:00:00.000Z' }),
    ];
    expect(rankPool(jobs, profile).order).toEqual(['weld', 'edu']);
    // Skills + same barangay (job factory default location) — no education clause text.
    expect(reasonFor(rankPool(jobs, profile), 'weld')).toBe('Skills match 1 of 1 · Same barangay');
  });

  it('empty profile with education signal present still orders by recency', () => {
    const jobs = [
      job({ id: 'old', created_at: '2026-01-01T00:00:00.000Z' }),
      job({ id: 'new', created_at: '2026-03-01T00:00:00.000Z' }),
    ];
    expect(rankPool(jobs, {}).order).toEqual(['new', 'old']);
  });
});
```

- [x] **Step 2: Run the new tests, verify they fail**

Run: `npx vitest run server/src/matching/score.test.js`
Expected: FAIL — education tests fail on order assertions; pre-existing tests still pass.

- [x] **Step 3: Implement in `score.js`**

Changes (signature untouched):

1. `WEIGHTS` gains `education: 0.3` (others unchanged).
2. Add the `EDUCATION_LINE` regex and the two rank tables exactly as written in §Design (keys lowercase; compare with `normalize(x).toLowerCase()`).
3. Profile prep: `const profileField = normalize(seeker.field)` (lowercase compare), and `const attained = Math.max(0, ...(Array.isArray(seeker.education) ? seeker.education.map((e) => ATTAINED_RANKS[normalize(e?.level).toLowerCase()] ?? 0) : []))` — `0` when no usable row. Include `profileField`/`attained` in the `hasProfileSignal` check.
4. Per job (inside the existing `rows.map`): compute the education sub-checks —
   - `fieldUsable = profileField !== ''`; `fieldMet = fieldUsable && normalize(job.field).toLowerCase() === profileField`.
   - Parse `const reqLine = job.requirements == null ? '' : (String(job.requirements).match(EDUCATION_LINE)?.[1] ?? '')`; `required = REQUIRED_RANKS[normalize(reqLine).toLowerCase()] ?? 0`; `levelUsable = required > 0 && attained > 0`; `levelMet = levelUsable && attained >= required`.
   - `usable = (fieldUsable ? 1 : 0) + (levelUsable ? 1 : 0)`; when `usable > 0`: `active += WEIGHTS.education`, `points += WEIGHTS.education * ((fieldMet + levelMet) / usable)`, and push clauses `'Education field matches'` (when `fieldMet`) and `'Meets education requirement'` (when `levelMet`).
5. Nothing else changes: recency, barangay, position, skills, `compareRanked`, reason capping.

- [x] **Step 4: Run the whole scoring suite, verify green**

Run: `npx vitest run server/src/matching/score.test.js server/src/matching/matchCache.test.js`
Expected: PASS — all new and pre-existing tests (including AI-fallback ones).

- [x] **Step 5: Commit**

```bash
git add server/src/matching/score.js server/src/matching/score.test.js
git commit -m "Add education signal to job ranking scorer"
```

### Task 2: `GET /jobs?ranked=1` ranked branch

**Files:**
- Modify: `server/src/routes/jobs.js` (the `router.get('/jobs', ...)` handler, lines ~118-213)
- Test: `server/src/routes/jobs.ranked.test.js` (new)

**Interfaces:**
- Consumes: `rankPool` from `../matching/score.js` (Task 1), `JOB_CARD_COLS`, `embed`, `pageParams`, existing `whereSql` construction.
- Produces: `GET /api/jobs?ranked=1` — 400 for non-seekers/anonymous or non-`1` values; for seekers the response envelope and row shape are unchanged minus `requirements`.

- [x] **Step 1: Write the failing tests** — create `server/src/routes/jobs.ranked.test.js` following the harness in `jobs.skills.test.js` (hoisted `poolQuery` mock, mocked `../db.js`, mocked `../auth.js` whose `optionalAuth` injects a **mutable** user: `optionalAuth: (req, _res, next) => { req.user = mocks.user; next(); }`, `mocks.user` starts `null`). Route the pool/mock selection by SQL content: `from education` → education rows; `from job_seekers` → profile row; first call → count row; else → pool rows.

```js
const seeker = { id: 's1', role: 'job-seeker' };

describe('GET /jobs ranked=1', () => {
  it("400s for anonymous and non-seeker callers before any profile query", async () => {
    mocks.user = null;
    let r = await get('?ranked=1');
    expect(r.status).toBe(400);
    mocks.user = { id: 'e1', role: 'employer' };
    r = await get('?ranked=1');
    expect(r.status).toBe(400);
    expect(mocks.poolQuery).not.toHaveBeenCalled();
  });

  it('400s on a ranked value other than 1', async () => {
    mocks.user = seeker;
    const r = await get('?ranked=true');
    expect(r.status).toBe(400);
  });

  it('ranks by profile: skills match first, total and envelope unchanged, requirements stripped', async () => {
    mocks.user = seeker; // { id: 's1', role: 'job-seeker' }
    // count → { c: 2 }; job_seekers → { skills: ['welding'], field: '', barangay_district: '', preferred_position: '' };
    // education → []; pool → two rows, same created_at: 'match' has skills ['Welding'], 'newer' has none.
    const r = await get('?ranked=1&fields=card');
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body).toMatchObject({ total: 2, page: 1, pageSize: 10 });
    expect(body.jobs.map((j) => j.id)).toEqual(['match', 'newer']);
    for (const j of body.jobs) expect(j).not.toHaveProperty('requirements');
    // Pool select: card cols + requirements, capped, no OFFSET.
    const poolSql = mocks.poolQuery.mock.calls.map((c) => c[0]).find((s) => s.includes('j.requirements'));
    expect(poolSql).toContain('from job_vacancies');
    expect(poolSql).toContain('limit');
    expect(poolSql).not.toContain('offset');
  });

  it('slices the ranked order across pages (page 2 = next-ranked rows, no repeats)', async () => {
    mocks.user = seeker;
    // Pool of 3 rows id 'a' (matches), 'b', 'c' (no matches), pageSize 2, page 2 → ['c'].
    const r = await get('?ranked=1&page=2&pageSize=2');
    const body = await r.json();
    expect(body.jobs.map((j) => j.id)).toEqual(['c']);
  });

  it('seeker without ranked=1 keeps the unranked path (no profile queries, OFFSET present)', async () => {
    mocks.user = seeker;
    await get('');
    const sqls = mocks.poolQuery.mock.calls.map((c) => c[0]);
    expect(sqls.some((s) => s.includes('job_seekers'))).toBe(false);
    expect(sqls.some((s) => s.includes('offset'))).toBe(true);
  });
});
```

- [x] **Step 2: Run the tests, verify they fail**

Run: `npx vitest run server/src/routes/jobs.ranked.test.js`
Expected: FAIL — ranked=1 currently ignored (400 tests fail with 200s).

- [x] **Step 3: Implement in `jobs.js`**

Inside `router.get('/jobs', ...)`:

1. Right after the `fields` check: `if (q.ranked != null && q.ranked !== '' && q.ranked !== '1') return err(res, 400, 'BAD_REQUEST', 'ranked must be 1');` then `if (q.ranked === '1' && req.user?.role !== 'job-seeker') return err(res, 400, 'BAD_REQUEST', 'ranked=1 requires a signed-in job-seeker');`
2. After `whereSql` and the existing `total` count query, branch on `ranked = q.ranked === '1'`:
   - Pool query: same `from ... where` as the list query with columns `` `${JOB_CARD_COLS}, j.requirements` `` plus the same `e.company_name, e.logo_path, i.updated_at as logo_updated_at`, ordered `order by j.created_at desc, j.id desc limit ${RANK_POOL_CAP}` (`const RANK_POOL_CAP = 3000;` module scope, `// ponytail: fixed cap — real pagination over the pool if pools ever grow past it`).
   - Profile: `Promise.all` of the two selects from §Design (`req.user.id` param).
   - `const { order } = rankPool(poolRows, profile)`; `const byId = new Map(poolRows.map((r) => [String(r.id), r]))`; slice; strip `requirements`; `embed` each; respond `{ jobs, total, page: safePage, pageSize: safeSize }`.
   - The unranked path keeps today's code untouched.
3. `import { rankPool } from '../matching/score.js';`

- [x] **Step 4: Run the route + regression suites, verify green**

Run: `npx vitest run server/src/routes/ server/src/__tests__/`
Expected: PASS — new file plus every existing jobs test (list, skills, visibility, expired, by-ids, …) and aiMatch tests untouched.

- [x] **Step 5: Commit**

```bash
git add server/src/routes/jobs.js server/src/routes/jobs.ranked.test.js
git commit -m "Rank job list by seeker profile behind ranked=1"
```

### Task 3: Frontend sends `ranked=1` for seekers in browse mode

**Files:**
- Modify: `src/shared/services/jobs.js:7` (`listJobs` signature)
- Modify: `src/shared/components/JobsBrowser.jsx:182-194` (browse fetch)
- Test: `src/shared/components/__tests__/JobsBrowser.test.jsx` (call-shape assertions near lines 139 and 530)

**Interfaces:**
- Consumes: `GET /api/jobs?ranked=1` (Task 2); `useAuth().user.role === 'job-seeker'` (already computed as `isJobSeeker` at line 106).
- Produces: `listJobs({ ..., ranked = false })` appends `ranked=1` when truthy.

- [x] **Step 1: Write the failing test updates** — in `JobsBrowser.test.jsx`, for the seeker-authenticated browse test assert the `listJobs` call includes `ranked: 1`; for the anonymous/public test assert `expect.objectContaining` does **not** include a `ranked` key (or the spy call lacks `ranked`). Update the two existing exact call-shape assertions (lines ~139, ~530) to match the new call for whichever role that test authenticates as. AI-mode tests (pool fetch during matching) assert `ranked` is absent.

- [x] **Step 2: Run, verify fail**

Run: `npx vitest run src/shared/components/__tests__/JobsBrowser.test.jsx`
Expected: FAIL on the ranked assertions.

- [x] **Step 3: Implement**

- `jobs.js`: add `ranked = false` to the destructured defaults; append `ranked=1` to the query string when `ranked` is truthy (follow the file's existing query-building pattern).
- `JobsBrowser.jsx` browse fetch (line ~182): add `ranked: isJobSeeker && !aiActive ? 1 : null`.

- [x] **Step 4: Run, verify pass**

Run: `npx vitest run src/shared/components/__tests__/JobsBrowser.test.jsx src/shared/services/__tests__/jobs.test.js`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/shared/services/jobs.js src/shared/components/JobsBrowser.jsx src/shared/components/__tests__/JobsBrowser.test.jsx
git commit -m "Browse jobs ranked by profile for seekers"
```

### Task 4: Docs — ADR + API contract

**Files:**
- Create: `docs/arch/adr-069-profile-ranked-browse.md`
- Modify: `docs/arch/rework/02-api-contract.md:121` (the `GET /api/jobs` bullet)

**Interfaces:** none — documentation only.

- [x] **Step 1: Write ADR-069** — follow the house ADR style of `adr-065-server-filtered-job-lists.md` (Context / Decision / Consequences). Record: silent profile-ranked default for seekers via opt-in `ranked=1`; education ladder mirrors with the two ponytail ceilings ('College Graduate' ≡ 'College Level' rank 5; free-text education fields ignored); 3000 pool cap; AI-match fallback shares the ranker.

- [x] **Step 2: Update the contract bullet** — append to the `GET /api/jobs?...` line in `02-api-contract.md`: `ranked=1` (job-seeker only; others → 400) reorders the filtered pool by profile signals (skills > education > barangay > preferred position > recency; renormalizing weights, sparse profiles fall back to recency), ignores `order`, caps the pool at 3000, and strips `requirements` from rows; response envelope unchanged.

- [x] **Step 3: Commit**

```bash
git add docs/arch/adr-069-profile-ranked-browse.md docs/arch/rework/02-api-contract.md
git commit -m "Document profile-ranked browse ordering (ADR-069)"
```

### Final verification (after all tasks)

- [x] `npm test` — full suite green.
- [x] `npm run lint` — clean.
