# Account Data Export as PDF — Implementation Plan

> **For agentic workers:** A fresh implementer can execute this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Do not touch files outside the listed set.

**Goal:** The existing "Download my data" account export downloads a human-readable **PDF** instead of raw JSON.

**Architecture:** The RA 10173 export endpoint (`GET /api/account/export`, `server/src/routes/account.js:227`) already builds a privacy-reviewed data envelope per role. Add a `?format=pdf|json` param (same pattern as the admin CSV export in `server/src/routes/reports.js:203-215`); `pdf` renders the same envelope with `pdfkit` (already a server dependency, proven in `server/src/resumeDoc.js`) and streams an `application/pdf` attachment. The frontend already has the button (`src/shared/components/AccountSettings.jsx`) and a raw-binary fetch helper (`api.blob`, `src/shared/lib/api.js:171`); only `exportAccount()` changes.

**Tech Stack:** Express, `pdfkit@0.21.0` (installed), React 19 + Vitest/Vitest projects (web + server), supertest.

**No new ADR, no schema change, no new dependency.** This follows ADR-030/031 (format-param export, stdlib path) and preserves the T2/ADR-060/ADR-066 privacy contract already pinned by `server/src/routes/account.export.test.js`.

## Alignment brief (confirmed with the user)

- **What:** Logged-in job-seeker and employer get their own full profile + history as a PDF; the existing button on the profile/account-settings panel is the entry point. Today it downloads `joblinked-export.json`.
- **How:** Reuse the existing envelope builder untouched. Add PDF rendering server-side; keep JSON as the default so the existing contract tests pass unchanged. Frontend requests `format=pdf` and saves the server-provided blob.
- **Done when:** A signed-in seeker or employer clicks "Download my data" and the browser downloads `joblinked-export.pdf`, readable in any PDF viewer, containing their sections; `npm test` and `npm run lint` are green at the repo root.
- **Out of scope:** Schema changes, new dependencies, CSV/DOCX output, changing what data each role exports, allowing super-admin exports (the server's existing 403 for staff stays — deliberate data-subject scope).
- **Assumption:** `format=json` remains available and default; only the frontend's choice changes. This keeps Hyrum's-law compatibility for the existing tested contract.

## Global Constraints

- JavaScript/JSX only, no TypeScript. Follow nearby code for naming/formatting.
- No changes to `db/schema.sql` or any migration.
- No new npm dependencies (`pdfkit` is already in `server/package.json`).
- Existing JSON export behavior, privacy guarantees, and 401/404/403 guards must not change.
- Keep the server's existing role refusal: job-seeker + employer only; super-admin stays 403.
- Run `npm test` (repo root — runs both web and server Vitest projects) and `npm run lint` before declaring done.

## File Structure

- **Create:** `server/src/accountExportPdf.js` — pure formatting module; `renderAccountExportPdf(data) -> Promise<Buffer>`. No DB, no req/res.
- **Create:** `server/src/accountExportPdf.test.js` — renderer smoke tests (magic bytes, empty envelope).
- **Modify:** `server/src/routes/account.js` — format param + PDF branch on the export route only.
- **Modify:** `server/src/routes/account.export.test.js` — add PDF route tests + bad-format guard.
- **Modify:** `src/shared/services/account.js` — `exportAccount()` uses `api.blob('account/export?format=pdf')`.
- **Modify:** `src/shared/services/__tests__/account.test.js` — assert the PDF blob download.
- **Do not modify:** `src/shared/components/AccountSettings.jsx` (button + "downloaded" message stay valid), `db/schema.sql`, any server dependency manifest.

---

### Task 1: PDF renderer module

**Files:**
- Create: `server/src/accountExportPdf.js`
- Test: `server/src/accountExportPdf.test.js`

**Interfaces:**
- Consumes: the export envelope object built by `account.js` (shapes defined at `server/src/routes/account.js:284-320`; keys: `exported_at`, `role`, `profile`, `consents`, plus per-role arrays/objects).
- Produces: `export async function renderAccountExportPdf(data) -> Promise<Buffer>` — one PDF buffer; throws only on a real pdfkit failure.

- [ ] **Step 1: Write the failing test**

`server/src/accountExportPdf.test.js`:

```js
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run server/src/accountExportPdf.test.js` (from repo root)
Expected: FAIL — cannot resolve `./accountExportPdf.js`.

- [ ] **Step 3: Implement the renderer**

`server/src/accountExportPdf.js` — copy the buffer-collection pattern from `server/src/resumeDoc.js:69-84` (chunks array + `data`/`end`/`error` promise; A4; margins top/bottom 50, left/right 56). Then:

- Header: `JobLinked — Data Export` (18pt), then `Role: <data.role>` and `Exported: <data.exported_at>` in muted 10pt, then a 1px rule (same stroke approach as `resumeDoc.js:110-112`).
- Walk `Object.entries(data)` **in insertion order**, skipping `exported_at` and `role`. Render each remaining top-level key as a section: heading = key with `_` replaced by space, uppercased, muted, `characterSpacing: 3`, then a 1px rule (copy the `section()` shape from `resumeDoc.js:116-127`).
- Value formatter (one small recursive function):
  - object → each entry as `<Label>: <value>` where Label = key with `_`→space, first letter uppercased; nested objects indent 12pt; nested arrays handled by the array rule.
  - array of objects → numbered blocks: `1.`, `2.`, … then that object's entries as `<Label>: <value>` at 12pt indent.
  - array of primitives → join with ` · `.
  - empty array/object → `—`. `null`/`undefined` → `—`. Boolean → `Yes`/`No`. Everything else → `String(value)` (dates stay ISO strings on purpose — no `Date` parsing, same reason as `resumeDoc.js:22`).
- Page-break guard before each rendered line/block: if `doc.y > doc.page.height - doc.page.margins.bottom - 60` call `doc.addPage()` (same guard idea as `resumeDoc.js:118`).
- `doc.end()` after the walk; resolve the buffer from the promise.
- No raw JSON is printed anywhere; all output is labelled text.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run server/src/accountExportPdf.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/accountExportPdf.js server/src/accountExportPdf.test.js
git commit -m "feat: render account data export as PDF"
```

---

### Task 2: `?format=pdf` on the export route

**Files:**
- Modify: `server/src/routes/account.js` (import at top; route at lines 227-323)
- Test: `server/src/routes/account.export.test.js`

**Interfaces:**
- Consumes: `renderAccountExportPdf(body)` from Task 1.
- Produces: `GET /api/account/export?format=pdf` → `200`, `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="joblinked-export.pdf"`, body is the PDF buffer. `format` omitted or `json` → existing JSON response unchanged. Any other format → `400 { error: { code: 'BAD_REQUEST', message: 'format must be json or pdf' } }`.

- [ ] **Step 1: Write the failing tests**

Append to `server/src/routes/account.export.test.js` (reuse its existing `app`, mocks, `SEEKER_PROFILE`, and `on()` helpers):

```js
describe('GET /api/account/export — format', () => {
  it('returns a PDF attachment when format=pdf', async () => {
    mocks.resolveRole.mockResolvedValue({ role: 'job-seeker', profile: SEEKER_PROFILE });
    const r = await request(app)
      .get('/api/account/export?format=pdf')
      .set('Authorization', 'Bearer t')
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('application/pdf');
    expect(r.headers['content-disposition']).toBe('attachment; filename="joblinked-export.pdf"');
    expect(r.body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('400s an unsupported format', async () => {
    const r = await request(app)
      .get('/api/account/export?format=xlsx')
      .set('Authorization', 'Bearer t');
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('BAD_REQUEST');
    expect(r.body.error.message).toBe('format must be json or pdf');
    expect(mocks.resolveRole).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run server/src/routes/account.export.test.js`
Expected: the PDF test fails (JSON returned / wrong content-type); the 400 test fails (currently `?format=xlsx` is ignored and returns 200 JSON).

- [ ] **Step 3: Implement**

In `server/src/routes/account.js`:

1. Add `import { renderAccountExportPdf } from '../accountExportPdf.js';` with the other imports.
2. At the top of the `/account/export` handler, before `resolveRole` (mirror `server/src/routes/reports.js:205-207`):

```js
const format = String(req.query.format || 'json');
if (format !== 'json' && format !== 'pdf') {
  return err(res, 400, 'BAD_REQUEST', 'format must be json or pdf');
}
```

3. Replace the final line (`res.set('Content-Disposition', ...).json(body);`) with:

```js
if (format === 'pdf') {
  const pdf = await renderAccountExportPdf(body);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="joblinked-export.pdf"');
  return res.send(pdf);
}
res.set('Content-Disposition', 'attachment; filename="joblinked-export.json"').json(body);
```

Do not alter any query, envelope field, privacy guard, or the staff 403.

- [ ] **Step 4: Run the full export test file**

Run: `npx vitest run server/src/routes/account.export.test.js`
Expected: PASS — all pre-existing JSON tests (unchanged) plus the 2 new tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/account.js server/src/routes/account.export.test.js
git commit -m "feat: account export supports format=pdf"
```

---

### Task 3: Frontend downloads the PDF

**Files:**
- Modify: `src/shared/services/account.js` (only `exportAccount`, lines 18-30)
- Test: `src/shared/services/__tests__/account.test.js`

**Interfaces:**
- Consumes: `api.blob(path)` (`src/shared/lib/api.js:171`) — resolves to a `Blob` with the server's content type; on non-2xx it throws `Error` with `.status` (JSON error body parsed).
- Produces: `exportAccount()` still returns `Promise<void>` and triggers a browser download named `joblinked-export.pdf`.

- [ ] **Step 1: Write the failing/updated test**

In `src/shared/services/__tests__/account.test.js`, replace the existing `exportAccount` "downloads the JSON envelope as joblinked-export.json" test with:

```js
it('downloads the PDF blob as joblinked-export.pdf', async () => {
  const pdfBlob = new Blob(['%PDF-1.4'], { type: 'application/pdf' })
  api.blob.mockResolvedValueOnce(pdfBlob)
  await exportAccount()
  expect(api.blob).toHaveBeenCalledWith('account/export?format=pdf')
  const blob = URL.createObjectURL.mock.calls[0][0]
  expect(blob).toBe(pdfBlob)
  const clicked = document.querySelectorAll('a')
  expect(clicked[clicked.length - 1].download).toBe('joblinked-export.pdf')
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:joblinked-export')
})
```

Update the api module mock at the top of that test file to expose `blob: vi.fn()` (it currently mocks `api.get` / the api object — add `blob` alongside; keep the existing `clearApiCache` mock). Drop the now-unused Blob text-reading assertion.

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run src/shared/services/__tests__/account.test.js`
Expected: FAIL — `api.blob` not called; filename still `joblinked-export.json`.

- [ ] **Step 3: Implement**

`src/shared/services/account.js` — replace `exportAccount` body:

```js
// Server sets the attachment type + filename; the browser only needs the blob.
export async function exportAccount() {
  const blob = await api.blob('account/export?format=pdf')
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'joblinked-export.pdf'
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
```

Do not modify `AccountSettings.jsx` — the button and "Your data export was downloaded." message remain correct.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/shared/services/__tests__/account.test.js`
Expected: PASS.

- [ ] **Step 5: Verify the whole change**

Run from repo root:
- `npm test` — expect all web + server projects green.
- `npm run lint` — expect clean.

- [ ] **Step 6: Commit**

```bash
git add src/shared/services/account.js src/shared/services/__tests__/account.test.js
git commit -m "feat: download account data export as PDF"
```

## Self-review

- **Spec coverage:** PDF deliverable → Tasks 1-3. Not-raw-JSON → frontend no longer stringifies/JSON-downloads. Scope/placement/who → unchanged existing envelope + button; staff refusal explicitly preserved (flagged to user, confirmed).
- **No schema work, no dependencies, no unrelated files.**
- **Type consistency:** `renderAccountExportPdf(data) -> Promise<Buffer>` used identically in Tasks 1-2; `api.blob('account/export?format=pdf')` matches the implemented route param.
- **Review focus (tests pin these):** empty groups render `—` not a crash (Task 1 test 2); binary body is not JSON-parsed (blob path, Task 3); unknown format fails fast before any DB read (Task 2 test 2); existing JSON contract and privacy guards unchanged (pre-existing tests must stay green).
