import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';

const srv = (p) => readFileSync(path.join(process.cwd(), 'server', p), 'utf8');
const profiles = srv('src/routes/profiles.js');
const upload = srv('src/upload.js');

const between = (src, start, end) => src.slice(src.indexOf(start), src.indexOf(end));

describe('file-storage regressions (2026-11-05 audit)', () => {
  it('marks authenticated file downloads private and varies on Authorization', () => {
    const route = between(profiles, "router.get('/files/:bucket/*'", 'export default router');
    expect(route).toContain("Cache-Control', 'private, max-age=0, must-revalidate");
    expect(route).toContain("vary('Authorization')");
    expect(route).toContain('Content-Disposition');
    expect(route).toContain('res.sendFile(abs)');
  });

  it('resolves UPLOAD_DIR against the server package, never cwd', () => {
    expect(upload).not.toContain('path.join(process.cwd()');
    expect(upload).toContain('fileURLToPath(import.meta.url)');
    expect(upload).toContain("path.resolve(SERVER_ROOT, configured)");
  });

  it('checks magic bytes on both disk and memory uploads', () => {
    expect(upload).toContain('matchesSignature(readHead(req.file.path,');
    expect(upload).toContain('matchesSignature(req.file.buffer, ext)');
    expect(upload).toContain('File content does not match its extension.');
    expect(upload).toContain('Image content does not match its extension.');
  });
});
