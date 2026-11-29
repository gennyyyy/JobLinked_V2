#!/usr/bin/env node
// Prod contract smoke (docs/plan/2026-11-29-prod-smoke.md).
// Catches stale API deploys: ADR-037 makes the API deploy manual on the VPS
// while the frontend auto-deploys on Vercel, so the SPA can ship against routes
// the live API does not have yet — the split-brain that 404'd /api/jobs/by-ids.
//
//   node scripts/prod-smoke.mjs [base-url]   # or PROD_API_URL, default below
//   npm run prod:smoke
//
// Exit 0 = every probe passed, 1 = at least one failed.
const base = (process.argv[2] || process.env.PROD_API_URL || 'https://api.joblinked.site').replace(/\/+$/, '');

const TIMEOUT_MS = 10_000;

const probes = [
  { method: 'GET', path: '/api/health?deep=true', expected: '200', ok: (r) => r.status === 200 },
  {
    method: 'POST',
    path: '/api/jobs/by-ids',
    body: { ids: [] },
    expected: '200 {jobs:[]}',
    ok: (r) => r.status === 200 && Array.isArray(r.json?.jobs) && r.json.jobs.length === 0,
  },
  // 401 not 404: the route exists and demands auth, rather than missing entirely.
  { method: 'GET', path: '/api/account/preferences', expected: '401', ok: (r) => r.status === 401 },
];

console.log(`Prod API smoke — ${base}\n`);

let failed = 0;
for (const probe of probes) {
  const label = `${probe.method} ${probe.path}`;
  let res;
  try {
    const r = await fetch(base + probe.path, {
      method: probe.method,
      headers: probe.body ? { 'Content-Type': 'application/json' } : undefined,
      body: probe.body ? JSON.stringify(probe.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await r.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      // Non-JSON body: the probe checks see json as undefined and fail normally.
    }
    res = { status: r.status, text, json };
  } catch (err) {
    failed++;
    console.log(`FAIL  ${label} — expected ${probe.expected}, got ${err.name}: ${err.message}`);
    continue;
  }

  if (probe.ok(res)) {
    console.log(`PASS  ${label} — ${res.status}`);
  } else {
    failed++;
    const body = res.text.replace(/\s+/g, ' ').trim().slice(0, 120);
    console.log(`FAIL  ${label} — expected ${probe.expected}, got ${res.status}${body ? ` ${body}` : ''}`);
  }
}

process.exitCode = failed ? 1 : 0;
