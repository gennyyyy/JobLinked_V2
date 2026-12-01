# Resume Restore — profile upload + employer viewing — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring back the resume upload on the job-seeker profile page and let employers open the current resume of their applicants.

**Architecture:** One resume per account (ADR-049 replace-in-place semantics) stored in a fresh `resumes` table (migration 025). Applications carry no resume link: the applicants list embeds the seeker's current resume row and file access reuses the employer application-link rule already gating applicant education/experience reads. Upload is direct-on-pick, profile page only. No autofill, no builder, no super-admin list, no job-page changes.

**Tech Stack:** Express + pg + multer (server), React/Vite + Tailwind (web), PostgreSQL migration, Vitest.

**Spec:** `docs/arch/adr-066-resume-restore.md` — read it first; this plan implements it.

**Restore sources in git history** (the pre-purge code is the reference; adapt, don't blind-copy):
- `git show b8aa0b1~1:server/src/routes/profiles.js` — resume routes + files-route branch
- `git show b8aa0b1~1:src/shared/services/documents.js` — resume service functions
- `git show ce3fa21~1:src/features/job-seeker/Profile.jsx` — resumes tab, `ResumeActions`, delete dialog
- `git show b8aa0b1~1:src/shared/components/SeekerProfileCard.jsx` — View Resume button
- `git show a433325~1:db/schema.sql` / `:supabase/migration.sql` — old table DDL (drop `is_active`; `resume_id` NOT restored)

## Global Constraints

- JavaScript/JSX only, no TypeScript.
- `job_applications` is NOT touched: no `resume_id` column, no apply-flow change, no `JobDetail.jsx` change (ADR-066 decision 2).
- Upload surface is the profile page ONLY. No resume autofill (user confirmed 2026-12-01). No registration upload, no job-page attach select, no super-admin resumes list. `server/src/routes/resumes.js` (`POST /api/resumes/generate`) stays untouched.
- Migration 025 creates an EMPTY table (files were irreversibly deleted under ADR-062; approved). No data migration, no `is_active` column.
- Employer file access = the application-link join rule (`job_applications` ⋈ `job_vacancies` on `company_id` + `seeker_id`), identical to `credByLink` in `server/src/routes/applications.js:173-188`.
- Keep API error shape `{ error: { code, message } }`; uuid IDs are validated with `isUuid`, never raw.
- Employer accreditation documents and profile images keep working unchanged.
- Supabase is auth-only; no browser-side storage calls.
- Every commit leaves `npm --prefix server test`, `npm test`, and `npm run lint` green.

## Review Focus

- Employer of an applicant whose resume was uploaded AFTER applying must see "View Resume" — access is the application link, not apply-time attach.
- Seeker replaces the resume → employer re-opening sees the NEW file (same row id, updated file). Old file must be unlinked from disk.
- Seeker deletes the resume → employer's applicants list shows no resume and the button is absent; the application itself is unaffected.
- An employer with no application link (or another seeker) guessing a resume path gets 403; a nonexistent path gets 404; traversal gets 400.
- A fake PDF (wrong magic bytes) is rejected by `uploadSingle` before any DB write, leaving no orphan row or file.

---

## Directory Structure Blueprint

- Create: `db/migrations/025_resume_restore.sql`
- Modify: `db/schema.sql`, `supabase/migration.sql`
- Modify: `server/src/routes/profiles.js`, `server/src/routes/applications.js`, `server/src/routes/account.js`, `server/src/upload.js` (comments only)
- Create: `server/src/__tests__/resume-upload.test.js`
- Modify: `server/src/routes/account.erase.test.js`, `server/src/routes/account.export.test.js`, `server/src/__tests__/applications.crud.test.js`
- Modify: `src/shared/services/documents.js`, `src/shared/components/SeekerProfileCard.jsx`
- Modify: `src/features/job-seeker/Profile.jsx`
- Create: `src/features/job-seeker/__tests__/ProfileResumeUpload.test.jsx`, `src/features/job-seeker/__tests__/ProfileResumeDelete.test.jsx`
- Modify: `src/features/job-seeker/__tests__/Profile.a11y.test.jsx`, `src/shared/components/__tests__/SeekerProfileCard.test.jsx`
- Modify: `docs/ops/deploy-runbook.md`, `db/README.md`, `scripts/backup-uploads.mjs`, `scripts/backup.sh`, `scripts/e2e-feature-probes.mjs`

---

### Task 1: DB — migration 025 + schema parity

**Files:**
- Create: `db/migrations/025_resume_restore.sql`
- Modify: `db/schema.sql` (re-add the `resumes` table before `job_applications`; restore the "Resumes + applications" section comment; update the bucket comment near the documents block to name resumes + documents again)
- Modify: `supabase/migration.sql` (re-add the `resumes` table + owner-only RLS policies from `git show a433325~1:supabase/migration.sql` ~450-477, WITHOUT `resume_id` on `job_applications` and WITHOUT the storage-bucket policies — the API serves files from disk, not Supabase storage)

**Interfaces:**
- Produces: `public.resumes(id uuid pk default gen_random_uuid(), seeker_id uuid not null → job_seekers on delete cascade, file_path text not null, file_name text not null, uploaded_at timestamptz not null default now(), unique (seeker_id))` + `create index resumes_file_path_idx on public.resumes(file_path)`.

- [ ] **Step 1: Write the migration**

```sql
-- 025_resume_restore.sql — restore the resumes table (ADR-066; reverses migration 023)
-- Apply: psql -d joblinked -f db/migrations/025_resume_restore.sql
create table if not exists public.resumes (
  id          uuid        primary key default gen_random_uuid(),
  seeker_id   uuid        not null references public.job_seekers(id) on delete cascade,
  file_path   text        not null,
  file_name   text        not null,
  uploaded_at timestamptz not null default now(),
  unique (seeker_id)
);
create index if not exists resumes_file_path_idx on public.resumes(file_path);
-- Rollback: drop table public.resumes;  (table is new — no data to preserve)
```

- [ ] **Step 2: Mirror the table into `db/schema.sql` and `supabase/migration.sql`** (same columns; RLS policies owner-only: `using (auth.uid() = seeker_id)` for select/update/delete, `with check (auth.uid() = seeker_id)` for insert — copy the shape from the pre-purge file).

- [ ] **Step 3: Apply to the local dev DB** with the project's established command (`psql "$DATABASE_URL" -f db/migrations/025_resume_restore.sql`, or `db/apply-migrations.sh` which registers the file in `schema_migrations`). Verify: `\d resumes` shows the table with the unique constraint and the file_path index.

- [ ] **Step 4: Run `npm --prefix server test`** — full pass (integration DB tests unaffected).

- [ ] **Step 5: Commit** — `feat(db): restore the resumes table (ADR-066)`

### Task 2: Server — resume routes + files-route branch (profiles.js)

**Files:**
- Modify: `server/src/routes/profiles.js`

**Interfaces:**
- Consumes: existing `auth`, `requireRole`, `uploadSingle('resumes')`, `relPath`, `withTransaction`, `audit`, `isUuid`, `err`, `ah`, `pool`, `fs`, `path`, `uploadDir` — all already imported in this file for the documents routes.
- Produces (exact):
  - `POST /api/files/resumes` → 201 `{ path: 'resumes/<seekerId>/<file>', resume: <row> }`; replace-in-place: re-upload keeps the row id, updates `file_path`/`file_name`/`uploaded_at`, unlinks the old file after commit.
  - `DELETE /api/files/resumes/:id` → 200 `{ deleted: true }`; 404 when not found or not owned.
  - `GET /api/files/resumes/mine` → `[<row>]` (0 or 1 rows, `order by uploaded_at desc`).
  - `GET /api/files/:bucket/*` accepts `bucket = 'resumes'`: seeker owns their file; employer needs an application link; super-admin passes; everyone else 403; unknown file 404; bad path 400.

- [ ] **Step 1: Write the failing tests** — create `server/src/__tests__/resume-upload.test.js` following the harness style of `server/src/__tests__/upload.documents.limits.test.js` (import the app helper from `server/src/__tests__/helpers/app.js`, which already mounts profilesRoutes):
  - seeker uploads a valid PDF → 201, `path` matches `^resumes/.+/`, `resume.file_name` set; `select count(*) from resumes where seeker_id = <seeker>` → 1
  - second upload → same `resume.id`, updated `file_path`, and the FIRST file no longer exists on disk (`fs.existsSync` false)
  - `GET /api/files/resumes/mine` → array with the row
  - file access matrix: owner seeker 200; employer WITHOUT a link → 403; employer WITH link (fixture: job + application) → 200 with pdf content-type; other seeker → 403; super-admin → 200; unknown path → 404; `../../etc/passwd` traversal → 400 (mirror `files.route-guard.test.js` cases)
  - `DELETE` → 200 `{ deleted: true }`, file unlinked, row gone; repeat DELETE → 404
  - limits: 6 MB pdf → 400; 3 MB pdf → 400 (2 MB pdf cap); 4 MB docx → 201; text bytes named `.pdf` → 400 (magic-byte check) and `select count(*) from resumes where seeker_id = <seeker>` → 0 (no orphan row)
- [ ] **Step 2: Run `npx vitest run server/src/__tests__/resume-upload.test.js`** (from `server/`) — expect FAIL (404 on all resume routes).
- [ ] **Step 3: Implement the routes** — restore from `git show b8aa0b1~1:server/src/routes/profiles.js`, adapted: drop `is_active = true` from insert/update (column gone); drop any `job_applications` repoint logic (replace-in-place needs none); audit actions `resume.upload` / `resume.delete` (same audit helper as documents); POST keeps the advisory-lock transaction and the orphan-compensation `unlinkSync(req.file.path)` on failure; DELETE validates `:id` with `isUuid`, unlinks the file, and empties the per-user dir best-effort (same pattern as documents).
- [ ] **Step 4: Extend the files route** — change the guard at `server/src/routes/profiles.js:424` to `if (!['documents', 'resumes'].includes(bucket))`; add the resumes ownership branch inside the non-admin block (from the pre-purge source: lookup row by `file_path` → 404 if none → take `file_name` → if `seeker_id !== req.user.id` require `role === 'employer'` + the application-link join `select 1 from job_applications a join job_vacancies j on j.id = a.job_id where j.company_id = $1 and a.seeker_id = $2 limit 1` → else 403). Keep the shared `document.view` audit line and the private Cache-Control headers exactly as they are.
- [ ] **Step 5: Run the test file again** — all pass.
- [ ] **Step 6: Run `npm --prefix server test`** — full pass (no regressions in documents/file-guard suites).
- [ ] **Step 7: Commit** — `feat(server): resume upload, delete, and linked-employer file access (ADR-066)`

### Task 3: Server — applicants embed + account erasure/export (applications.js, account.js)

**Files:**
- Modify: `server/src/routes/applications.js` (appSelect, ~line 10-20)
- Modify: `server/src/routes/account.js` (erasure seeker branch ~116-144; export seeker envelope ~250-260)
- Modify: `server/src/upload.js` (comment only, line ~123: `relPath` serves resumes + documents)

**Interfaces:**
- Consumes: `resumes` table from Task 1.
- Produces: applicants rows (employer/admin lists — `seekerJoin` variants of `appSelect`) gain `resume: { id, file_name, file_path, uploaded_at } | null`; seeker export envelope gains `documents.resumes = [{ file_name, uploaded_at }]`; erasure deletes resume rows and unlinks their files.

- [ ] **Step 1: Write the failing tests** — extend `server/src/__tests__/applications.crud.test.js`: a fixture seeker WITH a resume row → employer list row carries `resume.file_name`; a seeker WITHOUT → `resume` is null. Extend `account.erase.test.js` (erase unlinks the resume file and deletes the row) and `account.export.test.js` (seeker envelope has `documents.resumes` with `file_name`/`uploaded_at`).
- [ ] **Step 2: Run the three files** — expect FAIL.
- [ ] **Step 3: Implement.** In `appSelect`, inside the `seekerJoin` branch only (so `/applications/mine` stays lean):
  `(select json_build_object('id', r.id, 'file_name', r.file_name, 'file_path', r.file_path, 'uploaded_at', r.uploaded_at) from resumes r where r.seeker_id = a.seeker_id limit 1) as resume`
  — `unique (seeker_id)` makes `limit 1` deterministic. In erasure: before the scrub, `select file_path from resumes where seeker_id = $1`; after, `delete from public.resumes where seeker_id = $1` and unlink the captured paths best-effort (same helper as employer documents). Do NOT add a `resume_id` scrub (column dropped by migration 023). In export: add the resumes query and the `documents: { resumes }` key.
- [ ] **Step 4: Run the three files again** — pass.
- [ ] **Step 5: Run `npm --prefix server test`** — full pass.
- [ ] **Step 6: Commit** — `feat(server): embed current resume in applicants list; erasure/export wiring (ADR-066)`

### Task 4: Web — services + profile tab (documents.js, Profile.jsx)

**Files:**
- Modify: `src/shared/services/documents.js`
- Modify: `src/features/job-seeker/Profile.jsx`

**Interfaces:**
- Consumes: Task 2 endpoints; `validateFile` (already exported by documents.js; allows pdf/doc/docx/png/jpg with 2 MB pdf / 5 MB total caps).
- Produces: `uploadResume(file) → path:string`, `listResumes() → [row]`, `deleteResume(id) → { deleted: true }`; profile tab `resumes` with direct upload on pick.

- [ ] **Step 1: Add the three service functions** to `documents.js` (shape from the pre-purge file, modernized signatures):

```js
export async function uploadResume(file) {
  const form = new FormData();
  form.append('file', file);
  const { path } = await api.post('files/resumes', form);
  return path;
}
export async function listResumes() {
  return api.get('files/resumes/mine');
}
export async function deleteResume(resumeId) {
  return api.del(`files/resumes/${resumeId}`);
}
```

- [ ] **Step 2: Write the failing tests** — `ProfileResumeUpload.test.jsx`: picking a valid file calls `uploadResume` and renders the card with `file_name`; picking a `.txt` shows the `validateFile` error and does NOT call `uploadResume`. `ProfileResumeDelete.test.jsx`: Delete → confirm dialog → `deleteResume` called → EmptyState. Update `Profile.a11y.test.jsx`: the tab list now INCLUDES a "My resumes" tab (flip the purged assertion at ~line 36).
- [ ] **Step 3: Run the three files** — expect FAIL.
- [ ] **Step 4: Implement the tab in `Profile.jsx`:**
  - `PROFILE_TABS` (line 48): insert before the `account` entry: `{ value: 'resumes', label: 'My resumes', title: 'My resume', description: 'Upload the PDF or DOCX employers will see with your applications.' }`
  - `showSave={activeTab !== 'account' && activeTab !== 'resumes'}` (line 411)
  - Add state/handlers: `resumes` array, `resumeBusy`, `uploadError`, `pendingDelete`; load via `listResumes()` in the existing mount effect (job-seeker only); `pickResume(file)` = `validateFile(file)` → on error set `uploadError`, else `uploadResume(file)` then reload the list; `handleDeleteResume` = `deleteResume(pendingDelete.id)` then reload.
  - Add `<TabsContent value="resumes">` BEFORE the account tab (before line 664), restoring the pre-purge structure from `git show ce3fa21~1:src/features/job-seeker/Profile.jsx` with these deliberate changes: NO `ResumeAutofill` (deleted subsystem stays dead); NO staged draft ("Save my profile to upload it" is not restored — upload is direct on pick); the file field is INLINE JSX (the shared `ResumeFileField` component was deleted and has one call site): input `id="resume-upload"`, label exactly `Choose a resume`, `accept=".pdf,.doc,.docx"`, help `PDF up to 2 MB · DOC or DOCX up to 5 MB.`; `ResumeActions` restored from the same git source (View/Download via `signedUrl('resumes', …)` opened inside the click gesture; Replace clicks `input#resume-upload`; Delete opens the confirm dialog).
  - Copy (exact strings): Notice — "Only you, authorized PESO personnel, and employers you have applied to can open your resume." / Delete dialog — "Are you sure you want to delete this resume? Employers you applied to will no longer see it." / EmptyState — "No resume added." + "Add a PDF, DOC, or DOCX file up to 5 MB." / note under the field — "Replacing or deleting your resume updates what employers see for your applications."
  - Imports: add `FileText` (plus whatever `ResumeActions` needs — `MoreHorizontal`) to the lucide import (line 3); add `Notice` to the `design` import (line 14); import `uploadResume, listResumes, deleteResume, validateFile, signedUrl` from `@/shared/services/documents`.
- [ ] **Step 5: Run the three files again** — pass.
- [ ] **Step 6: Run `npm test` and `npm run lint`** — full pass.
- [ ] **Step 7: Commit** — `feat(profile): restore resume upload tab (ADR-066)`

### Task 5: Web — employer view (SeekerProfileCard)

**Files:**
- Modify: `src/shared/components/SeekerProfileCard.jsx`

**Interfaces:**
- Consumes: `applicant.resume` (embedded by Task 3's appSelect — flows through `listByCompany` used by both `Applicants.jsx:87` and `Employees.jsx:214`; NO changes to those files).
- Produces: "View Resume" button, rendered only when `applicant.resume?.file_path`.

- [ ] **Step 1: Write the failing test** — extend `SeekerProfileCard.test.jsx`: with `resume: { file_path, file_name }` on the applicant fixture → a "View Resume" button renders; clicking it calls `signedUrl('resumes', file_path)`; without `resume` → no button (flip the purged assertion at line 44).
- [ ] **Step 2: Run it** — expect FAIL.
- [ ] **Step 3: Implement** — restore `openResume` + the button from `git show b8aa0b1~1:src/shared/components/SeekerProfileCard.jsx`: `openResume` guards on `applicant.resume?.file_path`, calls `signedUrl("resumes", applicant.resume.file_path)`, `window.open(url, "_blank", "noopener")`; `resumeError` state surfaced via the existing `InlineError`; button keeps the pre-purge classes + `FileText` icon.
- [ ] **Step 4: Run it again** — pass; then `npm test` + `npm run lint` full pass.
- [ ] **Step 5: Commit** — `feat(employer): view applicant resume from the profile card (ADR-066)`

### Task 6: Docs sweep

**Files:**
- Modify: `docs/ops/deploy-runbook.md` (re-add the `UPLOAD_DIR/resumes/` backup/restore pairing + a post-deploy smoke line: seeker uploads → employer opens)
- Modify: `db/README.md` (~42, ~77: PDFs on disk = employer documents and seeker resumes)
- Modify: `scripts/backup-uploads.mjs:2`, `scripts/backup.sh:5` (comments: documents + resumes)
- Modify: `scripts/e2e-feature-probes.mjs:113` (re-add `resume` to the applicant-detail regex)

- [ ] **Step 1:** Apply the edits. NO copy changes to AI briefs, `constants.js` FAQ, `HowItWorks`, or `RoleManagement` (out of scope per ADR-066 §4).
- [ ] **Step 2:** `npm run lint` clean; commit — `docs: resume files return to backup/ops notes (ADR-066)`

### Task 7: Verification

- [ ] **Step 1:** `npm --prefix server test`, `npm test`, `npm run lint` — all green.
- [ ] **Step 2:** Manual smoke (agent with a browser or the user): seeker uploads a resume on the profile page → card appears; replace with a second file → still one card, new name; employer opens Applicants → candidate shows "View Resume" → opens the NEW file; seeker deletes → employer's list shows no resume; DB check: one row per seeker (`select seeker_id, count(*) from resumes group by 1` — max 1); `uploads/resumes/` holds only the current file per seeker.
- [ ] **Step 3:** Apply migration 025 to the staging/prod DB during deploy (`psql "$DATABASE_URL" -f db/migrations/025_resume_restore.sql`), then confirm `\d resumes`.

## Open questions resolved

- Applications carry no resume link; employer access = application-link rule. ✓ (user chose Option B, 2026-12-01)
- Scope: profile upload + employer viewing + erasure/export wiring; NO autofill, NO super-admin list, NO builder, NO job-page upload/attach. ✓ (user confirmed, 2026-12-01)
- Upload is direct-on-pick, profile page only. ✓
- Retention purge unchanged — verified: pre-purge purge transaction never touched resumes and its never-verified-user delete excludes seekers. ✓
- Migration 025 starts empty; no data recovery. ✓
