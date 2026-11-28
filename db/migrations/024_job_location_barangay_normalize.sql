-- =============================================================================
-- 024_job_location_barangay_normalize.sql — collapse
-- job_vacancies.location to the bare barangay name
-- (docs/plan/2026-11-28-browse-jobs-barangay-filter.md).
--
-- Why: three seed scripts wrote "Barangay, Santa Maria, Bulacan" (1,246 rows)
-- while the employer form, db/seed-dev.sql and the Browse Jobs barangay
-- dropdown all use the bare barangay ("Poblacion"). The Browse Jobs filter
-- compares exactly, so every barangay selection returned zero jobs. Bare is
-- the canonical vocabulary; the municipality/province suffix is the defect.
--
-- Body: keep everything before the first comma for rows that still carry one.
-- Only comma-bearing rows are touched, so a second run is a no-op.
--
-- Apply: the normal runner (db/apply-migrations.sh) handles this at deploy.
-- Locally, psql is not on PATH; apply via node + pg with DATABASE_URL from
-- server/.env in one transaction, then record this file in
-- public.schema_migrations.
-- =============================================================================
BEGIN;

UPDATE public.job_vacancies
SET location = btrim(split_part(location, ',', 1))
WHERE location LIKE '%,%';

COMMIT;

-- =============================================================================
-- ROLLBACK
-- =============================================================================
-- Not reversible on purpose: the "..., Santa Maria, Bulacan" suffix was the
-- defect and the bare barangay is the canonical form. To restore the old
-- display form, re-derive it from job_vacancies.location || ', Santa Maria, Bulacan'
-- (municipality/province are fixed constants for this LGU).
