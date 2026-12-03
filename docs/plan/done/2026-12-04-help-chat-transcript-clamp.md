# Help chat transcript clamp (client honors the 1000-char contract)

**Date:** 2026-12-04
**Status:** Done — implemented by `frontend`, verified 2026-12-04: root `npm test` 293 files / 2202 tests passed (7 skipped), `npm run lint` clean, focused clamp test green.
**Related:** ADR-023 (`docs/arch/rework/07-ai-help-chat.md`), server contract `server/src/routes/ai.js` `validate()`

## Confirmed brief

- **What:** `POST /api/ai/help` rejects any message `content` over 1000 chars with `400 'Invalid messages payload'`. `HelpChat` appends the assistant's reply to the transcript **unclamped**, and the help route calls `callChat` with the default `maxTokens: 1200`, so a long reply poisons the transcript: every send after it carries a >1000-char assistant message and 400s forever (only a reload recovers). The widget then leaks the raw server message. Clamp the client to the server contract.
- **How:** in `src/shared/services/ai.js` `askHelp` — clamp every message's `content` to 1000 chars before the POST (one `map` + `slice`; the last-10 window in the component stays unchanged). In `src/shared/components/HelpChat.jsx` — add `maxLength={1000}` to the input so typing past the limit is visible instead of silently truncated. No server, route, API-contract, or schema changes.
- **Done when:** one focused test proves a >1000-char history entry is clamped before the POST body (follow the file's existing test/mock pattern); `npm test` and `npm run lint` green; manually, a long assistant reply followed by a second message must not 400.
- **Out of scope:** server-side changes, transcript persistence, retry/re-send logic, the job-match "unavailable" panel behavior, prod provider diagnosis (owner runs the VPS commands).

## Notes for the implementer

- Clamp inside `askHelp` so both history and the user's own text are covered at the single place that owns the call; the component's trim guard stays as is.
- A clamped message keeps a non-empty prefix, so the server's trim/non-empty rule can never be violated by the clamp.
- JavaScript/JSX only (no TypeScript), follow nearby file conventions.
