# Nationwide Employer Address Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow employers to register and save an address anywhere in the Philippines (PSGC province/city dropdowns); job seekers stay locked to Santa Maria, Bulacan; job-posting locations stay Santa Maria barangays.

**Architecture:** The "Santa Maria only" rule is enforced by force-writes, not validation, in exactly two server spots (`auth.js` provision, `profiles.js` shared patch helper) and by disabled selects in three client spots. Scope the server force-writes to `role === 'job-seeker'` so employer values flow through unchanged, and swap the employer-side locked selects for a lazy-loaded PSGC dataset. No schema change, no new endpoint, no ERD impact.

**Tech Stack:** React (JS) + Tailwind tokens, Express, Vitest, static JSON asset (dynamic import).

**Spec:** Approved in-chat design, 2026-12-01 (this session). Confirmed brief:

- **What:** Employer registered address opens to all of the Philippines. Seeker registration and job-post location stay Santa Maria-only. Employer address entry = full PSGC dropdown for province → city/municipality.
- **How:** PSGC as a committed client-side data file (NOT reference_data, NOT a new endpoint — no server feature consumes PSGC; the seeker guard is a string force-write). Server keeps seekers locked by keeping the existing force-write, role-scoped.
- **Done when:** An employer can register/save with a non-SM province/city (e.g., Cebu) and the row stores it; a seeker sending city=quezon via API still gets `santa maria` stored; `npm test` and `npm run lint` pass.
- **Out of scope:** seeker forms, `JobPostFormDialog`, reports, matching, schema, ERD, AI briefs copy, foreign (non-PH) employers — `country` keeps defaulting to `Philippines` server-side and no country validation is added.

## Global Constraints

- PostgreSQL, Express, plain JS/JSX — TypeScript is not used in this repo (AGENTS.md).
- Address values persist lowercase via the existing `LOWERCASE_PERSON`/`LOWERCASE_FIELDS` convention; UI options use PSGC official Title Case and hydrate by `titleCase()` comparison.
- PSGC barangays are NOT shipped (~42k rows). Barangay is the 24-item `SANTA_MARIA_BARANGAYS` select when city = Santa Maria, free text otherwise. Postal code stays free text (PSGC has no zip codes).
- Job seeker surface unchanged: `JobSeekerRegister.jsx`, `JobSeekerAddressStep.jsx`, `jobSeekerRegistration.js` must not be modified.
- `db/schema.sql`, `db/seed.sql`, `server/src/routes/reference.js`, and the Lucidchart ERD prompt are untouched.
- Tests live next to source (`*.test.js`/`*.test.jsx`), run with `npm test`; lint with `npm run lint`.

## Review Focus

Existing failure modes no single task's happy path exercises — each pinned by the test named here:

1. **Back-compat rows:** every existing employer row stores `city_municipality='santa maria'`; the profile form must hydrate it to the "Santa Maria / Bulacan" PSGC selection with the SM barangay dropdown — not empty selects. → Test in Task 4 (`CompanyProfile.address.test.jsx`).
2. **NCR cities:** PSGC gives Metro Manila cities no parent province; they must appear grouped under a `Metro Manila` province key. → Test in Task 1 (`psgc.shape.test.js`).
3. **API bypass on seekers:** a client sending `city_municipality: 'quezon city'` at provision must still store `santa maria` (force-write survives, role-scoped). → Test in Task 2 (`auth.provision.test.js`).
4. **Employer postal is unconstrained:** PSGC carries no zips; postal must accept any string including empty, for employers only. → Test in Task 2 (`profiles.patch.test.js`).
5. **Barangay for non-SM employer city:** must be a required free-text field, not the 24-SM dropdown. → Test in Task 3 (`EmployerRegister.test.jsx`).

---

### Task 1: PSGC client dataset

**Files:**
- Create: `src/shared/data/psgc.json`
- Create: `src/shared/data/psgc.js`
- Test: `src/shared/data/__tests__/psgc.shape.test.js`

**Interfaces:**
- Consumes: PSGC upstream data (see Step 1).
- Produces: `loadPsgc(): Promise<{ provinces: string[], citiesByProvince: Record<string, string[]> }>` — memoized (resolves from cache after first call). `provinces` sorted alphabetically with `'Metro Manila'` included; every city appears exactly once under its province; `'Santa Maria'` present under `'Bulacan'`. Later tasks call `await loadPsgc()`.

- [ ] **Step 1: Produce `psgc.json` from a pinned upstream**

Build the trimmed dataset (provinces + municipalities/cities only — no regions, no barangays) from one of these sources, pinned by snapshot vintage in a header comment inside the JSON (e.g., `"_source": "PSGC via pcofilada/psgc vX (2025Q4); trimmed to provinces+cities; NCR grouped as 'Metro Manila'"`):

- `pcofilada/psgc` (npm; exports `provinces`, `municipalities` arrays), or
- `jgngo/psgc-data` (GitHub JSON).

Shape:

```json
{
  "_source": "…vintage comment…",
  "provinces": ["Abra", "Agusan del Norte", "…", "Metro Manila", "…", "Zamboanga Sibugay"],
  "citiesByProvince": { "Abra": ["Bangued", "…"], "Bulacan": ["Santa Maria", "…"], "Metro Manila": ["Caloocan City", "…"] }
}
```

Rules: NCR cities (no parent province in PSGC) go under the key `'Metro Manila'`; province-independent cities (HUCs) use the upstream's parent-province mapping; city names keep PSGC official names (Title Case, incl. "City" suffixes as upstream spells them); no barangay-level entries.

- [ ] **Step 2: Write the failing shape test** (`psgc.shape.test.js`)

```js
import { loadPsgc } from '../psgc.js';
// asserts: provinces.length >= 80 and includes 'Metro Manila' and 'Bulacan';
// citiesByProvince['Bulacan'] includes 'Santa Maria';
// every province key of citiesByProvince is in provinces; no province key
// maps to an empty array; no city string is a duplicate across provinces;
// JSON has no top-level key beyond _source/provinces/citiesByProvince.
```

- [ ] **Step 3: Run test — expect FAIL** (`Cannot find module` / `loadPsgc is not a function`) → then implement `psgc.js` as a memoized `loadPsgc()` using a dynamic `import('./psgc.json')` so only chunks that need it download the ~15KB gzipped payload. Run again — expect PASS. Commit.

### Task 2: Server scope — role-scoped force-write

**Files:**
- Modify: `server/src/routes/auth.js:124-128`
- Modify: `server/src/routes/profiles.js:72-75`
- Test: `server/src/routes/auth.provision.test.js` (extend)
- Test: `server/src/routes/profiles.patch.test.js` (extend)

**Interfaces:**
- Consumes: existing `person` normalization loop (auth.js) and existing patch allowlist (profiles.js) — no new helpers.
- Produces: behavior only. Seekers: city/province/postal force-set to `santa maria`/`bulacan`/`3022` exactly as today (provision AND patch). Employers: client-supplied `city_municipality`, `province_state`, `postal_code` pass through the existing lowercase normalization, unforced, unconstrained.

- [ ] **Step 1: Write failing tests**

In `auth.provision.test.js` (mirror the existing test harness in that file):

- employer provision with body `{ role: 'employer', ..., city_municipality: 'Cebu City', province_state: 'Cebu', postal_code: '6000' }` → returned/inserted row stores `city_municipality: 'cebu city'`, `province_state: 'cebu'`, `postal_code: '6000'`.
- job-seeker provision with body `city_municipality: 'quezon city'` → row still stores `city_municipality: 'santa maria'`, `province_state: 'bulacan'`, `postal_code: '3022'` (Review Focus 3).

In `profiles.patch.test.js` (extend the employer patch case): PATCH employer `city_municipality: 'Davao City'`, `postal_code: ''` → stored as `davao city` / `''` (Review Focus 4). PATCH seeker `city_municipality: 'quezon city'` → stored `santa maria`.

- [ ] **Step 2: Run both files — expect the new cases FAIL** (current code overwrites employer values to `santa maria`).

- [ ] **Step 3: Implement.** In `auth.js`, wrap lines 124-128's three assignments in `if (role === 'job-seeker') { … }` and update the ADR-062 comment to say the fixed scope now applies to seekers only; employers keep their normalized input. In `profiles.js`, guard lines 72-75 the same way (`role` is in scope in the patch helper). Delete nothing else.

- [ ] **Step 4: Run both test files — expect PASS. Commit.**

### Task 3: Employer registration forms — PSGC selects

**Files:**
- Modify: `src/features/auth/EmployerRegister.jsx` (imports `FIXED_*` at line 19; STEP0_FIELDS at line 19, address step markup)
- Modify: `src/features/auth/EmployerCompanyStep.jsx` (same swap; barangay select at line ~62)
- Modify: `src/features/auth/__tests__/EmployerRegister.test.jsx` (test at line 192)

**Interfaces:**
- Consumes: `loadPsgc()` from Task 1; existing `SANTA_MARIA_BARANGAYS`, `FormSelect`, `TextField`, validation in `employerRegistration.js`.
- Produces: behavior only — the payload shape sent to signUp/provision is unchanged (same keys, now real values).

- [ ] **Step 1: Rewrite the failing test**

Replace `'locks province and city to Bulacan / Santa Maria'` with:

- province and city selects are **enabled** (not disabled), defaulting to `Bulacan` / `Santa Maria`;
- selecting province `Cebu` repopulates the city options from PSGC (assert an option `Cebu City` exists and `Santa Maria` does not);
- with city `Santa Maria`, barangay is the `SANTA_MARIA_BARANGAYS` select; with city `Cebu City`, barangay renders as a **required text input** (Review Focus 5);
- postal code field is enabled and free-text.

- [ ] **Step 2: Run — expect FAIL.**

- [ ] **Step 3: Implement.** In both components: replace the three disabled fields with a `useEffect`-loaded `loadPsgc()` feeding a linked province → city select pair (city options = `citiesByProvince[province]`, reset city on province change), enabled postal text field, and the barangay swap rule from Global Constraints. Hydration/provision values: send the option's Title Case value; the server lowercases (Task 2 keeps that normalization). Apply the identical swap in `EmployerCompanyStep.jsx` (invite-accept flow must match self-signup). Keep `FIXED_*` imports only where the SM defaults are used as initial values.

- [ ] **Step 4: Run `EmployerRegister.test.jsx` — expect PASS. Commit.**

### Task 4: Employer company profile — PSGC selects + back-compat hydration

**Files:**
- Modify: `src/features/employer/CompanyProfile.jsx` (form init at lines 116-120 and 141-149; selects at lines ~321-330, ~483-496; ADR-062 comment at line 103)
- Test: `src/features/employer/__tests__/CompanyProfile.address.test.jsx` (extend)
- Test: `src/features/employer/__tests__/CompanyProfile.barangay.test.jsx` (extend)

**Interfaces:**
- Consumes: `loadPsgc()` from Task 1; existing save payload keys unchanged; existing legacy-value option pattern at line 321.
- Produces: behavior only.

- [ ] **Step 1: Extend the failing tests**

- Back-compat (Review Focus 1): an employer whose stored address is `santa maria`/`bulacan` hydrates the form to province select = `Bulacan`, city select = `Santa Maria`, barangay = the SM dropdown — with the barangay's stored value present.
- Open scope: an employer with stored `davao city`/`davao del sur` hydrates to that selection; barangay renders as required text with the stored value; saving `city_municipality: 'Cebu City'` PUTs the Title Case value and reports success (mock the PATCH).

- [ ] **Step 2: Run — expect FAIL.**

- [ ] **Step 3: Implement.** Same swap as Task 3, plus: hydrate province/city/postal from the **stored** row (titleCase-compare against PSGC options; fall back to the `Bulacan`/`Santa Maria` defaults only for empty values), keep the line-321 legacy-value pattern (append the stored barangay as an extra option when it isn't in `SANTA_MARIA_BARANGAYS` and city is Santa Maria), update the ADR-062 comment at line 103 to reference this plan.

- [ ] **Step 4: Run both CompanyProfile test files — expect PASS. Commit.**

### Task 5: Whole-suite verification

- [ ] Run `npm test` — expect: full suite PASS (new tests from Tasks 1-4 green; seeker tests, `termsGate.test.jsx`, `JobPostFormDialog.vocabulary.test.jsx` untouched and green).
- [ ] Run `npm run lint` — expect: no new errors.
- [ ] Manual probe (dev server): register an employer with province Cebu → city Cebu City → barangay "Lahug" → postal 6000; complete accreditation screen; confirm CompanyProfile shows the saved address. Register a seeker and confirm it still shows locked Santa Maria fields.
- [ ] Commit any fixups; move this plan file to `docs/plan/done/` only after the whole suite is green.

## Deliberately skipped (ponytail ledger)

- `reference_data` PSGC rows + public endpoint — add when a server-side or super-admin feature needs employer province (filtering, reports); then extend `reference.js`'s allowlist and seed via `psql`.
- Employer `country` validation ("from the Philippines") — the PSGC selects make a foreign address unreachable through the UI; add a server check only if the rule becomes contractual.
- AI help brief copy ("PESO Santa Maria") — rides along with the next copy sweep.
