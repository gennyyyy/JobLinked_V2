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
