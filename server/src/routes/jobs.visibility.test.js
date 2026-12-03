import { describe, it, expect } from 'vitest';

// server/src/auth.js constructs a Supabase client at import time; stub env first.
process.env.SUPABASE_URL ||= 'http://127.0.0.1';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-service-role-key';

const { canViewJob, listStatusFor } = await import('./jobs.js');

describe('canViewJob', () => {
  // Every loadJob row carries the employer's status/accreditation (BH-06/29);
  // a published job is public only while that employer is active + approved.
  const job = (status, company = 'emp-1', employer = {}) => ({
    id: 'j1', company_id: company, status,
    employer_status: 'active', accreditation_status: 'approved', ...employer,
  });

  it('lets anyone read a published job from an active, accredited employer', () => {
    expect(canViewJob(job('published'), null)).toBe(true);
    expect(canViewJob(job('published'), { id: 'sk-1', role: 'job-seeker' })).toBe(true);
  });

  it('hides a published job when the employer is suspended', () => {
    const suspended = job('published', 'emp-1', { employer_status: 'suspended' });
    expect(canViewJob(suspended, null)).toBe(false);
    expect(canViewJob(suspended, { id: 'sk-1', role: 'job-seeker' })).toBe(false);
    expect(canViewJob(suspended, { id: 'emp-1', role: 'employer' })).toBe(true);
    expect(canViewJob(suspended, { id: 'sa-1', role: 'super-admin' })).toBe(true);
  });

  it('hides a published job when the employer is pending or revoked', () => {
    for (const accreditation_status of ['pending', 'rejected', 'revoked', 'resubmission', 'none', null]) {
      const unaccredited = job('published', 'emp-1', { accreditation_status });
      expect(canViewJob(unaccredited, null)).toBe(false);
      expect(canViewJob(unaccredited, { id: 'sk-1', role: 'job-seeker' })).toBe(false);
      expect(canViewJob(unaccredited, { id: 'emp-1', role: 'employer' })).toBe(true);
      expect(canViewJob(unaccredited, { id: 'sa-1', role: 'super-admin' })).toBe(true);
    }
  });

  // BH-09/A5: a published vacancy past its deadline (Asia/Manila) is closed to
  // public/seeker viewers; the owner and a super-admin keep access. A null or
  // absent deadline never expires.
  it('hides an expired published job from anonymous and seeker viewers', () => {
    const expired = job('published', 'emp-1', { deadline: '2000-01-01' });
    expect(canViewJob(expired, null)).toBe(false);
    expect(canViewJob(expired, { id: 'sk-1', role: 'job-seeker' })).toBe(false);
    expect(canViewJob(expired, { id: 'emp-1', role: 'employer' })).toBe(true);
    expect(canViewJob(expired, { id: 'sa-1', role: 'super-admin' })).toBe(true);
  });

  it('keeps a future or absent deadline public', () => {
    for (const deadline of ['2999-01-01', null, undefined]) {
      const open = job('published', 'emp-1', { deadline });
      expect(canViewJob(open, null)).toBe(true);
      expect(canViewJob(open, { id: 'sk-1', role: 'job-seeker' })).toBe(true);
    }
  });

  it('an expired job stays hidden when the employer gate also fails', () => {
    const expiredSuspended = job('published', 'emp-1', { deadline: '2000-01-01', employer_status: 'suspended' });
    expect(canViewJob(expiredSuspended, null)).toBe(false);
    expect(canViewJob(expiredSuspended, { id: 'sk-1', role: 'job-seeker' })).toBe(false);
  });

  // Deviation from the spec snippet: the provided predicate returns false
  // here (no status !== 'published'), and fail-closed is the safe reading —
  // job_vacancies.status is NOT NULL DEFAULT 'draft', so this is a
  // hand-built object, never a loadJob() row.
  it('hides a job with no loaded status', () => {
    expect(canViewJob({ id: 'j1', company_id: 'emp-1' }, null)).toBe(false);
  });

  it('hides non-published jobs from anonymous visitors', () => {
    for (const status of ['draft', 'pending', 'rejected', 'closed', 'archived']) {
      expect(canViewJob(job(status), null)).toBe(false);
    }
  });

  it('lets the owning employer read their non-published job', () => {
    expect(canViewJob(job('draft'), { id: 'emp-1', role: 'employer' })).toBe(true);
  });

  it('hides a non-published job from other employers', () => {
    expect(canViewJob(job('draft'), { id: 'emp-2', role: 'employer' })).toBe(false);
  });

  it('hides a non-published job from a job seeker', () => {
    expect(canViewJob(job('draft'), { id: 'sk-1', role: 'job-seeker' })).toBe(false);
  });

  it('lets a super-admin read anything', () => {
    expect(canViewJob(job('rejected'), { id: 'sa-1', role: 'super-admin' })).toBe(true);
  });

  it('returns false for a missing job', () => {
    expect(canViewJob(null, { id: 'emp-1', role: 'employer' })).toBe(false);
  });
});

describe('listStatusFor', () => {
  it('pins anonymous callers to published even when a status is requested', () => {
    expect(listStatusFor('draft', null)).toBe('published');
  });

  it('pins a job-seeker to published', () => {
    expect(listStatusFor('draft', { id: 'sk-1', role: 'job-seeker' })).toBe('published');
  });

  it('pins an employer to published', () => {
    expect(listStatusFor('pending', { id: 'emp-1', role: 'employer' })).toBe('published');
  });

  it('honours a status for a super-admin', () => {
    expect(listStatusFor('draft', { id: 'sa-1', role: 'super-admin' })).toBe('draft');
  });

  it('defaults a super-admin with no status to published', () => {
    expect(listStatusFor(undefined, { id: 'sa-1', role: 'super-admin' })).toBe('published');
  });
});
