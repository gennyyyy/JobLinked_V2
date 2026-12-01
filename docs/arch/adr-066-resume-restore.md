# ADR-066: Restore the resume file — profile upload + employer viewing

Date: 2026-12-01
Status: Accepted
Supersedes: ADR-062 (resume purge) — partial reversal, by user product decision 2026-12-01.
Carries forward: ADR-049 (one resume per account), and the application-link access rule (Addendum A of the credential reads).

## Context

ADR-062 (2026-11-28) removed the resume subsystem on the grounds that the structured profile made an uploaded file redundant. The product owner reverses that call on 2026-12-01: employers should again be able to open a resume file when evaluating applicants, and job seekers should again be able to upload one — on the profile page only. Migration 023 dropped the `resumes` table and `job_applications.resume_id`, and stored files were irreversibly deleted, so the restore starts from an empty table with no data migration.

## Decision

1. **One resume per job-seeker account** (ADR-049 semantics carried forward): `resumes(seeker_id)` unique, replace-in-place — re-uploading keeps the row id, updates `file_path`/`file_name`/`uploaded_at`, and unlinks the old file. The `is_active` compat column is not rebuilt (the table is created fresh).
2. **Applications carry no resume link.** `job_applications.resume_id` stays deleted. The employer's applicant views embed the seeker's **current** resume row, and file access is gated by the same rule that already gates applicant education/experience reads: an employer may read a resume of any seeker with a `job_applications` row linking them to one of the employer's jobs. Seekers read their own; super-admins read all. This means an employer gains access to an applicant's resume when either (a) an application link exists and the seeker has a resume — including resumes uploaded after applying — and loses it when the seeker deletes the resume.
3. **Upload lives only on the profile page.** Direct upload on file pick (no staged "save my profile" two-step). No resume upload or attach select on the job page, none in registration.
4. **Not restored:** PDF-to-profile autofill (parsing stays deleted), the super-admin seeker-resumes list UI, the registration "Create a Resume" builder, job-page attach select. The stateless `POST /api/resumes/generate` generator is unrelated to this decision and remains untouched.
5. **Safety wiring returns with the table:** account erasure deletes resume rows and unlinks their files; account export includes resumes again; backup/restore docs and comments name resumes again. The retention purge needs no change — verified against pre-purge code, its never-verified-user delete excludes seekers, so resume rows and files never die by retention.

## Consequences

- Employers see the current resume of every linked applicant; replacing it updates what they see going forward; deleting it removes it from their view (applications themselves are unaffected).
- The uploaded file is again a PII artifact on disk: backup/restore and erasure-unlink paths must keep covering `UPLOAD_DIR/resumes/`.
- The profile remains the structured source of truth; the resume file is an additional evaluation artifact, not a data duplicate to parse.
- Migration 025 creates the table empty; no historical data is recoverable.
