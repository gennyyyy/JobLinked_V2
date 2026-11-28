# AI Job Matching — Stop Caching Failure Fallbacks; Raise Provider Timeout

**Date:** 2026-11-28
**Status:** Approved by architect + user ("yes"), dispatched to backend agent
**Related:** ADR-023 (AI provider), `docs/arch/rework/08-ai-provider-and-matching.md`

## Confirmed brief

- **What:** Fix job matching silently staying on deterministic ranking after the AI provider recovers.
- **How:** Two small server changes only — no API contract change, no schema change, no new deps.
- **Done when:** New/updated Vitest specs pass and `npm test` + `npm run lint` are green.
- **Out of scope:** cache TTL change, Redis/shared cache, provider-level retries, help-chat changes, client changes.

## Root cause (evidence, 2026-11-28)

- Matching route `POST /api/ai/job-match` computes deterministic ranking, then tries the AI ranking
  (`server/src/routes/aiMatch.js`, `TIMEOUT_MS = 8_000`). Any provider failure/timeout keeps
  `mode: 'deterministic'` and the route caches the result for 15 min (`matchCache.js` TTL).
- Therefore one transient provider failure (observed real >8 s congestion spikes; happy path with
  30 real jobs = 1.2–1.6 s, 3/3 attempts, valid JSON) pins that search to the fallback for 15 minutes,
  across retries. Help chat has no such cache, which is why it recovered first.
- Live race evidence: model `gemini-3.1-flash-lite-preview` returns a valid ranking array in
  ~1 s for the route's exact system prompt + 30 real jobs (15.6 KB); one earlier attempt at the
  8 s budget timed out.

## Changes (all in `server/src/routes/aiMatch.js`)

1. `TIMEOUT_MS`: `8_000` → `15_000`. Costs nothing on the happy path; absorbs observed spikes.
2. Cache only stable results. `buildMatch` returns an extra `cacheable` flag that the route
   **destructures out before responding** (must never reach the client JSON):
   - `mode: 'ai'` → cacheable.
   - Deterministic because AI is not configured (missing key or missing model for custom base) → cacheable.
   - Deterministic because the AI call failed / timed out / unparseable while AI IS configured → **not cacheable**; next request retries.
   - Preserve existing inflight dedupe and cache-read path unchanged.

## Acceptance

- `server/src/routes/aiMatch.test.js` additions:
  1. AI configured + provider failure → two identical requests both invoke the provider (no cache replay) and both respond `mode: 'deterministic'`.
  2. AI unconfigured (no key) → second identical request is served from cache (provider never called).
  3. Response JSON never contains a `cacheable` property.
- Existing aiMatch/matchCache/aiProvider specs still pass. `npm test` and `npm run lint` green.
- Manual smoke (owner): restart API, run a job-match search — expect `mode: 'ai'`.
