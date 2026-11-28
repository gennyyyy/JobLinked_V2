# Loosen AI matching limits for benchmarking (env-driven)

Confirmed with user 2026-11-29. Goal: benchmark AI match accuracy without our
own limits producing 429s, silent provider-budget fallbacks, or 15s timeouts.
Temporary — production defaults must stay unchanged.

## What

Make three limits read an env override with the current value as the default,
and set generous values in the local (gitignored) `server/.env`:

| Env var | Default (unchanged) | Local benchmark value |
|---|---|---|
| `JOB_MATCH_LIMIT` (requests per 15 min per user) | 30 | 1000 |
| `AI_PROVIDER_BUDGET_CALLS` (calls per 60 s, process-wide) | 20 | 1000 |
| `AI_MATCH_TIMEOUT_MS` (provider timeout) | 15000 | 30000 |

## How

- `server/src/middleware/rateLimit.js`: `jobMatchLimiter` limit becomes
  `positiveEnvInt('JOB_MATCH_LIMIT', 30)`. Window, keying, cache-hit skip
  unchanged. Keep one small local helper.
- `server/src/aiProvider.js`: `takeBudget()` reads
  `positiveEnvInt('AI_PROVIDER_BUDGET_CALLS', 20)` per call (env is read per
  call in this module), keeping the in-process rolling window.
- `server/src/routes/aiMatch.js`: `TIMEOUT_MS` becomes
  `positiveEnvInt('AI_MATCH_TIMEOUT_MS', 15_000)`.
- `server/.env` (local, gitignored): append the three vars with the benchmark
  values and a comment marking them as temporary local overrides.
- No new test files: the existing route tests exercise the defaults
  (`remaining = 29/28`, 20-call budget, 30-cap) and must keep passing. Tests do
  not load `server/.env`, so the local overrides cannot skew them.

## Done when

- Defaults unchanged when the env vars are unset (existing tests prove this).
- With the local values, one user can issue far more than 30 match requests per
  15 min and the provider budget/timeout no longer cause silent fallbacks.
- The API restarts cleanly (dev runner picks the changes up) and the benchmark
  values are active (verify with a couple of requests: no 429, and a slow
  provider call up to 30s still returns `mode: ai` when the model answers).
- `npx vitest run server/src/routes/aiMatch.test.js` and `npm run lint` pass.

## Out of scope

- The 429 client copy, client-side ranking cache, candidate-pool changes.
- Production defaults; general `apiLimiter`/`authLimiter`/upload limits.
- Removing the env knobs after benchmarking (they are harmless and default-safe).
