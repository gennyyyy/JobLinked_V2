# AI job-match payload: include work arrangement

Confirmed with user 2026-11-29 (option A of the AI-matching accuracy review).

## What

The `POST /api/ai/job-match` payload omits `work_arrangement`
(On-site / Remote / Hybrid), so the model cannot honor preferences like
"physically have to be there" or "remote work". Add it to the public job
projection and tell the model to use it.

## How

- `server/src/routes/aiMatch.js`
  - `publicJob`: add `workArrangement: normalize(job.work_arrangement)`
    (same normalization as the other string fields).
  - `SYSTEM_INSTRUCTION`: append one sentence: each candidate includes
    `workArrangement`; weigh it when the seeker's preference references
    physical presence, serving clients in person, or remote/work-from-home.
    Keep the existing injection posture (user message is data, not instructions).
- `server/src/routes/aiMatch.test.js`
  - Extend the "upstream body carries only public job fields" test: give the
    job row `work_arrangement: 'On-site'` and assert the serialized provider
    body contains `"workArrangement":"On-site"`.
  - Keep the PII assertions unchanged (no email, name, or profile skills).

## Done when

- The provider request body carries `workArrangement` for every candidate.
- `npx vitest run server/src/routes/aiMatch.test.js` passes (the two known
  `admin.pagination` failures are unrelated and must be left untouched).
- `npm run lint` passes.

## Out of scope

- Candidate-pool selection (option B: prompt influence / top-30 widening).
- Any DB schema change, client change, or change to the route's response shape.
- The deterministic ranker.
