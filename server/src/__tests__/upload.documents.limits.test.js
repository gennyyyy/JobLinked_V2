import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

// upload.js resolves UPLOAD_DIR at import time — point it at a scratch dir
// before anything imports it, so this suite never writes into server/uploads/.
const TMP_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'joblinked-upload-limits-'));
process.env.UPLOAD_DIR = TMP_UPLOAD_DIR;
process.env.RETENTION_DISABLE = '1';

const { on, reset, callsOf } = await import('./helpers/db.js');
const { loginAs, resetAuth } = await import('./helpers/auth.js');
const { makeApp } = await import('./helpers/app.js');
const { uploadDir } = await import('../upload.js');

const app = makeApp();
const EMPLOYER = '22222222-2222-4222-8222-222222222222';
const DOC_TYPE = 'Business Permit';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const filesIn = (userId) => {
  const dir = path.join(uploadDir, 'documents', userId);
  return fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) : [];
};
const pdf = (bytes = 0) => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(bytes)]);
const upload = (token, buffer, filename, contentType = 'application/pdf') =>
  request(app).post('/api/documents')
    .set('Cookie', token)
    .field('doc_type', DOC_TYPE)
    .attach('file', buffer, { filename, contentType });

beforeEach(() => { reset(); resetAuth(); });
afterAll(() => { fs.rmSync(TMP_UPLOAD_DIR, { recursive: true, force: true }); });

// Re-points the coverage deleted with the resume upload suite: limits live in
// upload.js, shared by both document routes, and every rejection must leave no
// orphan in UPLOAD_DIR/documents.
describe('POST /api/documents upload limits', () => {
  it('rejects a disallowed extension before any file is written', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    const res = await upload(token, pdf(), 'permit.exe', 'application/x-msdownload');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(res.body.error.message).toMatch(/Only PDF, DOC, DOCX, PNG, or JPG/);
    expect(filesIn(EMPLOYER)).toHaveLength(0);
    expect(callsOf(/insert into employer_documents/)).toHaveLength(0);
  });

  it('rejects a PDF over 2 MB and unlinks the written file', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    const res = await upload(token, pdf(2 * 1024 * 1024), 'permit.pdf');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/PDF files must be 2 MB or smaller/);
    expect(filesIn(EMPLOYER)).toHaveLength(0);
    expect(callsOf(/insert into employer_documents/)).toHaveLength(0);
  });

  it('rejects DOC and DOCX over 5 MB without leaving a file', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    for (const [filename, contentType] of [['permit.doc', 'application/msword'], ['permit.docx', DOCX_MIME]]) {
      const res = await upload(token, Buffer.alloc(5 * 1024 * 1024 + 1), filename, contentType);
      expect(res.status).toBe(400);
      expect(filesIn(EMPLOYER)).toHaveLength(0);
    }
    expect(callsOf(/insert into employer_documents/)).toHaveLength(0);
  });

  it('unlinks the multer file when the document insert fails', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    on(/insert into employer_documents/, () => { throw new Error('db down'); });
    const res = await upload(token, pdf(), 'permit.pdf');
    expect(res.status).toBe(500);
    expect(filesIn(EMPLOYER)).toHaveLength(0);
  });
});
