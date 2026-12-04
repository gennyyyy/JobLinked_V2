import { describe, it, expect } from 'vitest';
import { renderAccountExportPdf } from './accountExportPdf.js';

const SAMPLE = {
  exported_at: '2026-12-04T00:00:00.000Z',
  role: 'job-seeker',
  profile: { first_name: 'Ana', last_name: 'Cruz', email: 'ana@example.com' },
  consents: { terms_version: '2026-11-01T00:00:00.000Z', terms_accepted_at: null },
  applications: [{
    job_title: 'Sales Associate', company_name: 'Acme Store', status: 'Interview',
    applied_at: '2026-11-21T00:00:00.000Z',
    status_history: [{ status: 'Applied', remarks: null, changed_at: '2026-11-21T00:00:00.000Z' }],
  }],
  education: [],
  documents: { resumes: [{ file_name: 'cv.pdf', uploaded_at: '2026-11-30T00:00:00.000Z' }] },
};

describe('renderAccountExportPdf', () => {
  it('renders the envelope to a real PDF buffer', async () => {
    const buf = await renderAccountExportPdf(SAMPLE);
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(500);
  });

  it('renders an empty envelope without throwing', async () => {
    const buf = await renderAccountExportPdf({ exported_at: SAMPLE.exported_at, role: 'employer' });
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
