-- 023_resume_purge.sql — purge the resume subsystem (ADR-062)
-- Apply: psql -d joblinked -f db/migrations/023_resume_purge.sql
alter table public.job_applications drop column if exists resume_id;
drop table if exists public.resumes;            -- resumes_* indexes drop with it
-- Rollback: none (data is deleted, not archived).
