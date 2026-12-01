import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('../db.js', async () => { const h = await import('./helpers/db.js'); return { pool: h.pool, query: h.query, clientQuery: h.clientQuery, connect: h.connect }; });
vi.mock('../ba.js', async () => { const h = await import('./helpers/auth.js'); return { auth: h.baAuth }; });

// upload.js resolves UPLOAD_DIR at import time — point it at a scratch dir
// before anything imports it, so this suite never writes into server/uploads/.
const TMP_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'joblinked-resume-'));
process.env.UPLOAD_DIR = TMP_UPLOAD_DIR;
process.env.RETENTION_DISABLE = '1';

const { on, reset, callsOf } = await import('./helpers/db.js');
const { loginAs, resetAuth } = await import('./helpers/auth.js');
const { makeApp } = await import('./helpers/app.js');
const { uploadDir } = await import('../upload.js');

const SEEKER = '11111111-1111-1111-1111-111111111111';
const EMPLOYER = '22222222-2222-2222-2222-222222222222';
const OTHER_SEEKER = '33333333-3333-3333-3333-333333333333';
const ADMIN = '44444444-4444-4444-4444-444444444444';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const app = makeApp();

// --- Fake resumes table -----------------------------------------------------
// The mocked pool answers the resume statements from an in-memory store so the
// suite can exercise replace-in-place, list, delete, and file ownership without
// a live Postgres. Rules are registered fresh in beforeEach (helpers/db reset).
let resumes;
let seq;
let linked;
let failInsert;

const seedDb = () => {
  resumes = [];
  seq = 0;
  linked = false;
  failInsert = false;
  on((sql) => /pg_advisory_xact_lock/.test(sql), () => ({ rows: [] }));
  on((sql) => /\bresumes\b/.test(sql), (params, sql) => {
    const text = String(sql);
    if (/insert into resumes/.test(text)) {
      if (failInsert) throw new Error('db down');
      const row = {
        id: `cccccccc-cccc-4ccc-8ccc-${String(++seq).padStart(12, '0')}`,
        seeker_id: params[0], file_path: params[1], file_name: params[2],
        uploaded_at: `2026-12-01T00:00:0${seq}.000Z`,
      };
      resumes.push(row);
      return { rows: [row] };
    }
    if (/update resumes/.test(text)) {
      const row = resumes.find((r) => r.seeker_id === params[2]);
      if (!row) return { rows: [] };
      Object.assign(row, { file_path: params[0], file_name: params[1], uploaded_at: `2026-12-01T01:00:0${++seq}.000Z` });
      return { rows: [row] };
    }
    if (/delete from resumes/.test(text)) {
      const i = resumes.findIndex((r) => r.id === params[0] && r.seeker_id === params[1]);
      if (i < 0) return { rows: [], rowCount: 0 };
      const [row] = resumes.splice(i, 1);
      return { rows: [{ file_path: row.file_path }], rowCount: 1 };
    }
    if (/from resumes where file_path = \$1/.test(text)) {
      return { rows: resumes.filter((r) => r.file_path === params[0]) };
    }
    // `select file_path …` / list mine: both filter by seeker_id.
    return { rows: resumes.filter((r) => r.seeker_id === params[0]) };
  });
  // ADR-066: employer file access = an application on one of the employer's jobs.
  on((sql) => /from job_applications a join job_vacancies/.test(sql), () => ({ rows: linked ? [{ ok: 1 }] : [] }));
};

const pdf = (bytes = 0) => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(bytes)]);
const docx = (bytes = 0) => Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('[Content_Types].xml'), Buffer.alloc(bytes),
]);
const upload = (token, buffer, filename, contentType = 'application/pdf') =>
  request(app).post('/api/files/resumes')
    .set('Cookie', token)
    .attach('file', buffer, { filename, contentType });
const view = (token, rel) => request(app).get(`/api/files/${rel}`).set('Cookie', token);
const absOf = (rel) => path.join(uploadDir, rel);
const filesOf = (userId) => {
  const dir = path.join(uploadDir, 'resumes', userId);
  return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
};

beforeEach(() => {
  reset(); resetAuth(); seedDb();
  // Every case starts from an empty disk as well as an empty fake table.
  fs.rmSync(TMP_UPLOAD_DIR, { recursive: true, force: true });
});
afterAll(() => { fs.rmSync(TMP_UPLOAD_DIR, { recursive: true, force: true }); });

describe('POST /api/files/resumes', () => {
  it('stores a PDF, answers 201, and inserts one resume row', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const res = await upload(token, pdf(), 'cv.pdf');
    expect(res.status).toBe(201);
    expect(res.body.path).toMatch(/^resumes\//);
    expect(res.body.resume.file_name).toBe('cv.pdf');
    expect(res.body.resume.seeker_id).toBe(SEEKER);
    expect(resumes.filter((r) => r.seeker_id === SEEKER)).toHaveLength(1);
    expect(fs.existsSync(absOf(res.body.path))).toBe(true);
  });

  it('re-upload keeps the row id, updates the path, and unlinks the old file', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const first = await upload(token, pdf(), 'old.pdf');
    const oldAbs = absOf(first.body.path);
    const second = await upload(token, pdf(), 'new.pdf');
    expect(second.status).toBe(201);
    expect(second.body.resume.id).toBe(first.body.resume.id);
    expect(second.body.path).not.toBe(first.body.path);
    expect(second.body.resume.file_name).toBe('new.pdf');
    expect(fs.existsSync(oldAbs)).toBe(false);
    expect(fs.existsSync(absOf(second.body.path))).toBe(true);
    expect(resumes.filter((r) => r.seeker_id === SEEKER)).toHaveLength(1);
  });

  it('unlinks the multer file when the row write fails (no orphan)', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    failInsert = true;
    const res = await upload(token, pdf(), 'cv.pdf');
    expect(res.status).toBe(500);
    expect(filesOf(SEEKER)).toHaveLength(0);
  });

  it('403 for an employer (no file written)', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    const res = await upload(token, pdf(), 'cv.pdf');
    expect(res.status).toBe(403);
    expect(filesOf(EMPLOYER)).toHaveLength(0);
    expect(callsOf(/insert into resumes/)).toHaveLength(0);
  });

  it('rejects a 6 MB PDF (multipart cap) with no row', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const res = await upload(token, pdf(6 * 1024 * 1024), 'big.pdf');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(resumes).toHaveLength(0);
    expect(filesOf(SEEKER)).toHaveLength(0);
  });

  it('rejects a 3 MB PDF (2 MB PDF cap) with no row', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const res = await upload(token, pdf(3 * 1024 * 1024), 'big.pdf');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/PDF files must be 2 MB or smaller/);
    expect(resumes).toHaveLength(0);
    expect(filesOf(SEEKER)).toHaveLength(0);
  });

  it('accepts a 4 MB DOCX', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const res = await upload(token, docx(4 * 1024 * 1024), 'cv.docx', DOCX_MIME);
    expect(res.status).toBe(201);
    expect(res.body.resume.file_name).toBe('cv.docx');
  });

  it('rejects text bytes named .pdf (magic bytes) with no row', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const res = await upload(token, Buffer.from('just text, not a pdf'), 'fake.pdf');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/does not match its extension/);
    expect(resumes).toHaveLength(0);
    expect(filesOf(SEEKER)).toHaveLength(0);
  });
});

describe('GET /api/files/resumes/mine', () => {
  it('returns the seeker current resume', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const up = await upload(token, pdf(), 'cv.pdf');
    const res = await request(app).get('/api/files/resumes/mine').set('Cookie', token);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].id).toBe(up.body.resume.id);
    expect(res.body[0].file_name).toBe('cv.pdf');
  });

  it('returns an empty list before the first upload', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const res = await request(app).get('/api/files/resumes/mine').set('Cookie', token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('403 for an employer', async () => {
    const token = loginAs({ id: EMPLOYER, role: 'employer' });
    const res = await request(app).get('/api/files/resumes/mine').set('Cookie', token);
    expect(res.status).toBe(403);
  });
});

describe('GET /api/files/resumes/<path> access matrix', () => {
  let rel;
  beforeEach(async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const up = await upload(token, pdf(), 'cv.pdf');
    rel = up.body.path;
  });

  it('owner seeker reads their own file', async () => {
    const res = await view(loginAs({ id: SEEKER, role: 'job-seeker' }), rel);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
  });

  it('employer WITHOUT an application link gets 403', async () => {
    const res = await view(loginAs({ id: EMPLOYER, role: 'employer' }), rel);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('employer WITH an application link reads the resume', async () => {
    linked = true;
    const res = await view(loginAs({ id: EMPLOYER, role: 'employer' }), rel);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
  });

  it('another seeker gets 403', async () => {
    const res = await view(loginAs({ id: OTHER_SEEKER, role: 'job-seeker' }), rel);
    expect(res.status).toBe(403);
  });

  it('super-admin reads any resume', async () => {
    const res = await view(loginAs({ id: ADMIN, role: 'super-admin' }), rel);
    expect(res.status).toBe(200);
  });

  it('unknown resume path is 404', async () => {
    const res = await view(loginAs({ id: ADMIN, role: 'super-admin' }), 'resumes/nope/missing.pdf');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('traversal outside the resumes bucket is 400', async () => {
    const res = await view(loginAs({ id: ADMIN, role: 'super-admin' }), 'resumes/..%2F..%2Fpackage.json');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe('Invalid path');
  });
});

describe('DELETE /api/files/resumes/:id', () => {
  it('deletes the row, unlinks the file, and repeat delete is 404', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const up = await upload(token, pdf(), 'cv.pdf');
    const abs = absOf(up.body.path);
    const del = await request(app).delete(`/api/files/resumes/${up.body.resume.id}`).set('Cookie', token);
    expect(del.status).toBe(200);
    expect(del.body).toEqual({ deleted: true });
    expect(fs.existsSync(abs)).toBe(false);
    expect(resumes).toHaveLength(0);
    const again = await request(app).delete(`/api/files/resumes/${up.body.resume.id}`).set('Cookie', token);
    expect(again.status).toBe(404);
    expect(again.body.error.code).toBe('NOT_FOUND');
  });

  it('404 for another seeker (not owned) and the row survives', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const up = await upload(token, pdf(), 'cv.pdf');
    const other = loginAs({ id: OTHER_SEEKER, role: 'job-seeker' });
    const res = await request(app).delete(`/api/files/resumes/${up.body.resume.id}`).set('Cookie', other);
    expect(res.status).toBe(404);
    expect(resumes).toHaveLength(1);
    expect(fs.existsSync(absOf(up.body.path))).toBe(true);
  });

  it('404 for a malformed id', async () => {
    const token = loginAs({ id: SEEKER, role: 'job-seeker' });
    const res = await request(app).delete('/api/files/resumes/not-a-uuid').set('Cookie', token);
    expect(res.status).toBe(404);
    expect(callsOf(/delete from resumes/)).toHaveLength(0);
  });
});
