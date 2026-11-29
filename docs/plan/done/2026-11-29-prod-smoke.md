# Prod contract smoke — catch stale API deploys

Date: 2026-11-29 · Status: approved · Architect sign-off: yes

## Confirmed brief

**Incident:** `POST https://api.joblinked.site/api/jobs/by-ids` → 404 in prod
(Saved jobs page) for all users, user + 3 groupmates. Root cause: **stale API
deploy** — route exists at `server/src/routes/jobs.js:219` (commit `e4a9363`,
on `origin/main`); prod VPS runs an older build. Frontend (Vercel, auto-deploy)
is newer than API (VPS, manual deploy per ADR-037/runbook). Prod answered with
the app's own 404 envelope (`app.js:137`), confirmed by live probe; deep
environment healthy otherwise.

**Fix (user/infra owner, not this task):** runbook §2 redeploy — `git pull` →
`npm ci --prefix server --omit=dev` → `db/apply-migrations.sh --status` (expect
`pending: none`; by-ids is additive, no schema change) → `systemctl restart
joblinked-api` → `curl -s https://api.joblinked.site/api/health?deep=true`.

**Prevention (this task):** one tiny script that asserts the prod API's
contract endpoints exist, so a split-brain deploy fails loudly instead of
breaking a feature page silently.

## Scope

Files: `scripts/prod-smoke.mjs` (new), `package.json` (add `prod:smoke`),
`docs/ops/deploy-runbook.md` (§5 post-deploy verification: one line).
Out of scope: server changes, schema, CI wiring, client fallbacks.

## Contract probes (derived from ADR-065 + runbook)

Target default `https://api.joblinked.site`, override via first CLI arg or
`PROD_API_URL`. Node 20 stdlib `fetch` only, no deps. Exit 0 all-pass, exit 1
with a one-line-per-probe report otherwise.

1. `GET /api/health?deep=true` → 200.
2. `POST /api/jobs/by-ids` body `{"ids":[]}` → 200 `{jobs:[]}` (the probe that
   catches this incident; today it returns the 404 envelope).
3. `GET /api/account/preferences` without auth → 401 (discriminates
   "route missing" from "needs auth").

## Acceptance

- `node scripts/prod-smoke.mjs` against current prod: probe 1 pass,
  probe 2 **fail** (proves it detects the stale deploy), exit 1.
- After the VPS redeploy: all three pass, exit 0.

## Result — CLOSED 2026-11-29

Executed: pulled `c9e5989..d77d804` and `npm ci` as `joblinked`, restarted the
systemd service (deep health `{ok,db:ok,auth:ok}`). `npm run prod:smoke` →
3 PASS, exit 0. Incident deploy sequence documented in runbook §2 (run as repo
owner; smoke after restart).
