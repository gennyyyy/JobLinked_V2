# AI Job Matching — Align `candidateIds` Cap With the Client's Whole-Pool Load

**Date:** 2026-11-29
**Status:** Approved by architect, dispatched to backend agent
**Related:** API contract `docs/arch/rework/02-api-contract.md` (reconciliation 2026-11-29), ADR-023

## Confirmed brief

- **What:** AI job matching always shows "AI assistance is unavailable — showing skills-based ranking." on a DB with >200 published jobs.
- **How:** One server-side constant change + tests; no API response-shape change, no client change, no schema change.
- **Done when:** A request with the full published pool (1,187 ids on the dev DB) passes validation, and >3000 ids is rejected.
- **Out of scope:** changing `JobsBrowser` load bounds, the limiter, the model prompt, match cache.

## Root cause (evidence, 2026-11-29)

- Browser DevTools: `POST /api/ai/job-match` → **400 `BAD_REQUEST`** (not a provider failure).
- `server/src/routes/aiMatch.js` `MAX_CANDIDATES = 200`; `validate()` rejects any candidate list over the cap.
- `src/shared/components/JobsBrowser.jsx` `loadAll()` fetches the whole published set
  (up to `MAX_LOAD_PAGES (30) × LOAD_PAGE_SIZE (100)` = 3000 ids) because filtering/ranking are in-memory.
- Dev DB has 1,187 published jobs → every match request carried 1,187 ids → 400 → client `.catch()` shows the notice.
- E2E reproduction: same server, 10 candidate ids → `200 mode: "ai"`. Contract doc had recorded the obsolete
  assumption that the client pool is ≤100.

## Change (all in `server/src/routes/aiMatch.js`)

- `MAX_CANDIDATES`: `200` → `3000` (client hard ceiling; the model still receives only the top 30 via `MAX_MODEL_RANK`).
- Tests in `server/src/routes/aiMatch.test.js`:
  1. A request with 1,501+ ids (or exactly 3,000) passes validation and returns 200 (provider mocked).
  2. A request with 3,001 ids returns `400 BAD_REQUEST`.

## Acceptance

- New tests pass; AI-related suites green; `npm test` (report unrelated failures separately, do not fix other agents' files) and `npm run lint` clean.
- Manual smoke (owner): browser match click → AI reasons appear, no notice.
