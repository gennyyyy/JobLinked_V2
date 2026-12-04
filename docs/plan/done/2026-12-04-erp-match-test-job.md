# ERP Match Test Job — Approved Fixture Brief

**Status:** Approved 2026-12-04 by the user. One-off test data; no schema change, no app code.

**Goal:** Add one published vacancy that is a known-good match for the existing CV seeker profile, so AI matching and profile-ranked Browse Jobs can be tested for accuracy.

## Confirmed brief

- **What:** one published test vacancy, **ERP Systems Manager (Microsoft Dynamics 365)**, under the existing approved employer **TechBridge IT Solutions**.
- **How:** direct SQL insert into `public.job_vacancies` (plus one status-history row). No migration, no app-code change, no new employer/account.
- **Done when:** the row reads back as published; the real `rankPool` puts it at **rank 1** for the seeker profile; `GET /api/jobs` includes it.
- **Out of scope:** schema changes, seed-script changes, UI changes, employer/account creation. The next `server/scripts/seed-demo.mjs --yes` run will purge it because TechBridge is a demo employer.
- **Assumptions:** local Postgres `myapp_db` (the DB behind the running API on `localhost:4000`); the CV seeker profile is `c58e5f65-f39f-4f71-bb8b-f2fda99a2d22`.

## Target profile (read-only facts)

| Signal | Value |
|---|---|
| Seeker id | `c58e5f65-f39f-4f71-bb8b-f2fda99a2d22` |
| Field | `Information Technology` |
| Barangay | `Pulong Buhangin` |
| Preferred position | null (signal inactive) |
| Skills | `Communication, Computer, Accounting, Inventory, Sales, programming, python, sql, Dynamics 365, Power BI` |
| Education | one row, level `post-graduate` |

## Fixture row

Fixed id: `c0de0000-0000-4000-8000-000000000001` (idempotency key for this fixture).

| Column | Value |
|---|---|
| `company_id` | `b886ea28-4173-4e63-96df-342393f01a2c` (TechBridge IT Solutions; active + approved) |
| `title` | `ERP Systems Manager (Microsoft Dynamics 365)` |
| `field` | `Information Technology` |
| `office` | `TechBridge IT Solutions - Pulong Buhangin` |
| `location` | `Pulong Buhangin` |
| `employment_type` | `Full-time` |
| `work_arrangement` | `On-site` |
| `salary_min` / `salary_max` | `60000` / `90000` |
| `vacancies` | `1` |
| `deadline` | `current_date + 30` |
| `tags` | `{Career Growth}` |
| `status` | `published` |
| `created_at` / `updated_at` / `published_at` | `now() - interval '5 days'` (inside the newest-100 AI pool, not the newest post) |

**Skills** (all 10 profile skills, exact spellings the matcher compares case-insensitively):

```text
Communication, Computer, Accounting, Inventory, Sales, Programming, Python, SQL, Dynamics 365, Power BI
```

**Description** (first 300 chars are what the AI sees; keep Dynamics 365, Power BI, SQL, Python, accounting, inventory, sales inside that window):

```text
TechBridge IT Solutions is hiring an ERP Systems Manager in Pulong Buhangin, Santa Maria, Bulacan. Own Microsoft Dynamics 365 Business Central and Finance & Operations; lead accounting, inventory, and sales improvements; build Power BI reports; write SQL queries; use Python for reporting automation and light programming. Strong communication and computer skills required.
```

**Requirements** (first two lines drive the education/experience signals):

```text
Education: College Graduate
Experience: 5 years
Bachelor's degree in Accountancy, Finance, Information Technology, or a related field.
Hands-on experience with Microsoft Dynamics 365 (Business Central or Finance & Operations), Power BI, SQL, and Python.
Working knowledge of accounting, inventory, and sales processes.
Excellent communication and computer skills.
```

**Benefits** (newline-separated text, matching the existing demo rows):

```text
SSS
PhilHealth
Pag-IBIG
13th Month Pay
HMO / Health Insurance
Training & Development
```

**Instructions:** `Apply through JobLinked. Upload your resume and include your ERP certifications.`

## Acceptance checks

1. **Readback:** one row with the fixed id, `status = 'published'`, `deadline >= current_date`, employer `status = 'active'` and `accreditation_status = 'approved'`, `array_length(skills, 1) = 10`.
2. **Normal ranking:** running the real `rankPool` (`server/src/matching/score.js`) with the full eligible published pool and profile `{ skills, field: 'Information Technology', barangay_district: 'Pulong Buhangin', preferred_position: null, education: [{ level: 'post-graduate' }] }` returns the fixture at **rank 1**, reason `Skills match 10 of 10 · Education field matches · Meets education requirement`.
3. **AI-path ranking:** running `rankPool` with the AI-route profile shape (no `field`, no `education`) also returns the fixture at **rank 1**.
4. **AI pool membership:** the fixture is within the newest 100 eligible published jobs ordered by `created_at desc, id desc`.
5. **API visibility:** `GET http://localhost:4000/api/jobs?pageSize=100` includes the fixture id.

## Guardrails

- Do not modify `db/schema.sql`, migrations, seed scripts, app code, tests, or config.
- Do not delete, update, or re-create other rows.
- Do not print `DATABASE_URL`, passwords, or tokens.
- Idempotent: if the fixed id already exists, verify it instead of inserting a duplicate.

## Verification (2026-12-04)

- Row `c0de0000-0000-4000-8000-000000000001` inserted once; re-run was a no-op. Published, employer TechBridge IT Solutions active + approved, 10 skills, 1 status-history row, deadline 2027-01-03.
- Real `rankPool`, normal profile (skills + field + barangay + education): **rank 1 of 1165**, reason `Skills match 10 of 10 · Education field matches · Meets education requirement`.
- Real `rankPool`, AI-route profile shape (skills + barangay + preferred position only): **rank 1 of 1165**, reason `Skills match 10 of 10`.
- Newest-100 eligible pool position: **2** (AI candidate pool includes it).
- `GET http://localhost:4000/api/jobs?pageSize=100`: HTTP 200, `total = 1165`, fixture id present.
- No repository file, schema, migration, seed script, or app code was modified by the fixture.
