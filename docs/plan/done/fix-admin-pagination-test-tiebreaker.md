# Fix stale SQL assertions in admin.pagination.test.js

Status: approved by user 2026-11-29 ("go dispatch it"). Handed to `test-engineer`.

## Problem

`server/src/__tests__/admin.pagination.test.js` has 2 failing assertions after commit
`220932f` "Make job list pagination deterministic (tiebreaker on id)":

| Test | Line | Current assertion |
|---|---|---|
| C2 — `GET /admin/jobs` envelope with employer embed | 75 | `/order by j\.created_at desc limit \$\d+ offset \$\d+/` |
| M1 — `GET /employers/:employerId/jobs` applicant_count | 163 | same |

Routes behind them (`server/src/routes/admin-jobs.js:29`, `server/src/routes/jobs.js:206`)
emit `order by j.created_at desc, j.id desc limit $n offset $n`.

The tiebreaker is intended: it makes pagination deterministic (see
`docs/plan/done/2026-11-28-jobs-list-pagination-stability.md`). The tests are stale.

## Decision

Update the two assertions to expect the tiebreaker. Do NOT change the routes, do NOT revert
the tiebreaker, do NOT weaken assertions (no deleting, no bare `/order by/`, no `.or` fallbacks).

Precedent for the target shape — `server/src/__tests__/jobs.list.test.js:26`:

```js
expect(list.sql).toMatch(/order by j\.created_at desc,\s*j\.id desc/i)
```

Keep the pinned `limit $n offset $n` part so the test still proves SQL-side pagination;
the assertion should still fail if the tiebreaker or pagination clause disappears.

## Scope

Single file: `server/src/__tests__/admin.pagination.test.js`, lines ~75 and ~163 only.

- Do NOT touch lines 38, 62, 87, 101 — their queries have no tiebreaker and they pass.
- Do NOT touch routes, schema, or any other test.

## Acceptance

- `npx vitest run server/src/__tests__/admin.pagination.test.js` → 28/28 pass.
- `npm run lint` → clean.
- The two assertions still contain `limit \$\d+ offset \$\d+` (pagination still proven).
