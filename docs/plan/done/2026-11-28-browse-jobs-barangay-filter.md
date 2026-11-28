# Browse Jobs Barangay Filter Fix — Implementation Plan

> **For agentic workers:** Execute tasks as scoped. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Selecting a barangay in the Browse Jobs sidebar returns that barangay's jobs. `job_vacancies.location` stores one canonical format: the bare barangay name.

**Architecture:** Root cause is a data-vocabulary mismatch: three seed scripts wrote `"Barangay, Santa Maria, Bulacan"` (1,246 rows) while the live employer form writes the bare barangay (`"Pulong Buhangin"`, 1 row). The filter compares exactly (`job.location === filters.barangay`), so almost every barangay selection returns zero jobs. Fix = unify the data (migration + seed scripts) and make the client compare tolerant (first comma-part, case-insensitive) so format drift can never silently break it again.

**Evidence (verified this session against the live DB):**
- `select location, count(*) from job_vacancies group by 1` → 24 full-format variants (~1,246 rows) + 1 bare name.
- Filter: `src/shared/components/JobsBrowser.jsx:162` — `job.location === filters.barangay`.
- Dropdown vocabulary: `SANTA_MARIA_BARANGAYS` (bare names), same constant the employer form saves.
- Writers: `server/scripts/seed-demo.mjs:531`, `server/scripts/seed-jobs-spike.mjs:156`, `server/scripts/seed-jobs-loadtest.mjs:146` (full format) vs live form `setForm({ ...form, location: b })` (bare).
- `db/seed-dev.sql:73` uses bare `'Poblacion'` — bare is canonical.
- Local ledger `public.schema_migrations` has 001–022 recorded; `023_resume_purge.sql` is NOT applied — do not apply or record it here.

## Global Constraints

- No `db/schema.sql` changes. This is a data-only migration.
- Migration must be idempotent (only rows still containing a comma are touched) and documented per the `012_normalize_fixes.sql` header style.
- `psql` is NOT on PATH locally. Apply the migration and record the ledger row via `node` + `pg` using `DATABASE_URL` from `server/.env` (pattern proven this session; JS/JSX only, no TypeScript).
- Shared worktree: touch only the files listed in your task. Commit only those files. Never revert other agents' changes.
- Do not modify `server/src/matching/score.js` — it compares bare-to-bare and starts working once data is normalized.
- Out of scope: 023_resume_purge application, the other four dropdowns' missing tests, production/remote DB rollout (normal `db/apply-migrations.sh` runner handles it at deploy).

---

### Task 1: Normalize location data + seed writers

**Files:**
- Create: `db/migrations/024_job_location_barangay_normalize.sql`
- Modify: `server/scripts/seed-demo.mjs:531`, `server/scripts/seed-jobs-spike.mjs:156`, `server/scripts/seed-jobs-loadtest.mjs:146`

**Interfaces:**
- Produces: `location` column contains only bare barangay names matching `SANTA_MARIA_BARANGAYS` values; seed scripts write the same format.
- Consumes: nothing from Task 2.

- [ ] **Step 1: Write `db/migrations/024_job_location_barangay_normalize.sql`**

Header in the style of `012_normalize_fixes.sql` (purpose, apply command, idempotency, rollback note). Body:

```sql
BEGIN;

UPDATE public.job_vacancies
SET location = btrim(split_part(location, ',', 1))
WHERE location LIKE '%,%';

COMMIT;

-- ROLLBACK: not reversible on purpose — the "... , Santa Maria, Bulacan"
-- suffix was the defect; the bare barangay is the canonical form.
```

- [ ] **Step 2: Apply to the local DB via node/pg**

Temp script outside the repo (e.g. `C:\Users\genny_\AppData\Local\Temp\opencode\apply-024.mjs`): read `DATABASE_URL` from `server/.env`, `createRequire('E:/code_ni_hans/peso_project/server/')` for `pg`, then in one transaction run the migration body and:

```sql
INSERT INTO public.schema_migrations (name)
VALUES ('024_job_location_barangay_normalize.sql')
ON CONFLICT (name) DO NOTHING;
```

Do NOT record `023_resume_purge.sql`.

- [ ] **Step 3: Fix the three seed writers**

- `seed-demo.mjs:531`: `` location: `${barangay}, ${MUNICIPALITY}, ${PROVINCE}` `` → `location: barangay`
- `seed-jobs-spike.mjs:156`: `` location: `${e.barangay_district}, Santa Maria, Bulacan` `` → `location: e.barangay_district`
- `seed-jobs-loadtest.mjs:146`: `` location: `${company.barangay}, Santa Maria, Bulacan` `` → `location: company.barangay`

Leave `preferred_location` lines (`seed-demo.mjs:615,890`) untouched — different column, full address is fine there. If `MUNICIPALITY`/`PROVINCE` become unused in `seed-demo.mjs` after the edit, remove the dead constants (lint will flag them).

- [ ] **Step 4: Verify**

```sql
select count(*) from job_vacancies where location like '%,%';        -- expect 0
select location, count(*) from job_vacancies group by 1 order by 1;  -- all bare barangay names
```

Plus: `node --check` each modified seed script, and `npm run lint` (repo-wide; must not introduce new errors).

- [ ] **Step 5: Commit**

`git add db/migrations/024_job_location_barangay_normalize.sql server/scripts/seed-demo.mjs server/scripts/seed-jobs-spike.mjs server/scripts/seed-jobs-loadtest.mjs` then commit: `Normalize job location to bare barangay names`

---

### Task 2: Tolerant barangay compare + regression test

**Files:**
- Modify: `src/shared/components/JobsBrowser.jsx` (helper near `isBrowsable` line ~31; filter line ~162)
- Modify: `src/features/job-seeker/__tests__/Jobs.a11y.test.jsx` (new test)

**Interfaces:**
- Produces: `jobBarangay(job)` module-local helper: `String(job.location || '').split(',')[0].trim().toLowerCase()`.
- Consumes: nothing from Task 1 (works with either data format).

- [ ] **Step 1: Add the helper and change the filter**

Near `isBrowsable`:

```js
// location is canonical bare barangay, but imported rows may carry
// "Barangay, Municipality, Province"; compare the barangay part only.
const jobBarangay = (job) => String(job.location || '').split(',')[0].trim().toLowerCase()
```

Change line ~162 to:

```js
.filter((job) => (!filters.barangay || jobBarangay(job) === filters.barangay.toLowerCase()))
```

No other behavior changes. Do not touch the other four filter lines.

- [ ] **Step 2: Add the regression test to `Jobs.a11y.test.jsx`**

Reuse the existing `job()` factory and `renderJobs()`:

```jsx
it('matches the barangay filter against full-address and bare locations', async () => {
  listJobs.mockResolvedValue({
    jobs: [
      job({ id: 'job-1', location: 'Poblacion, Santa Maria, Bulacan' }),
      job({ id: 'job-2', title: 'Cashier', location: 'Bagbaguin' }),
    ],
    total: 2,
  })
  await renderJobs()

  fireEvent.change(screen.getByLabelText('Barangay'), { target: { value: 'Poblacion' } })
  expect(screen.getByText('Barangay Health Worker')).toBeInTheDocument()
  expect(screen.queryByText('Cashier')).not.toBeInTheDocument()

  fireEvent.change(screen.getByLabelText('Barangay'), { target: { value: 'Bagbaguin' } })
  expect(screen.queryByText('Barangay Health Worker')).not.toBeInTheDocument()
  expect(screen.getByText('Cashier')).toBeInTheDocument()
})
```

- [ ] **Step 3: Verify**

`npx vitest run src/features/job-seeker/__tests__/Jobs.a11y.test.jsx` → all 7 tests pass (6 existing + 1 new).

- [ ] **Step 4: Commit**

`git add src/shared/components/JobsBrowser.jsx src/features/job-seeker/__tests__/Jobs.a11y.test.jsx` then commit: `Match Browse Jobs barangay filter against full-address locations`

---

### Final verification (architect, after both tasks)

1. `npx vitest run src/features/job-seeker/__tests__/Jobs.a11y.test.jsx src/features/job-seeker/__tests__/Jobs.loading.test.jsx src/features/public-site/__tests__/PublicJobs.test.jsx`
2. DB re-query: no comma locations; spot-check `Poblacion` count > 0.
3. Confirm the two commits contain only the listed files.
