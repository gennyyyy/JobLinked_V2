# ADR-068 — Second AI provider for rate-limit fallback

- **Status:** Accepted 2026-12-03
- **Amends:** ADR-041 (`docs/arch/rework/08-ai-provider-and-matching.md`) §1 (provider layer) and §3 (failure taxonomy)
- **Plan:** `docs/plan/2026-12-03-ai-provider-fallback.md`
- **Owner:** `server` / `aiProvider.js`

## Context

Every AI call — `/api/ai/help`, `POST /api/ai/job-match`, resume extract — goes
through `server/src/aiProvider.js`, one OpenAI-compatible provider configured by
`OPENROUTER_API_KEY` / `OPENROUTER_BASE_URL` / `OPENROUTER_MODEL` (ADR-041).

Dev and prod now point that triple at Google Gemini directly
(`https://generativelanguage.googleapis.com/v1beta/openai`,
`gemini-3.1-flash-lite-preview`). Gemini enforces RPM and daily RPD quotas; when
one is exhausted it answers HTTP 429 and every AI call degrades to deterministic
ranking (job match) or 502 (help chat) until the quota resets. The operator needs
an automatic second provider when the rate limit is hit.

OpenCode Console (`https://opencode.ai/inference/openai/v1`) is OpenAI-compatible
and usable from an external server client with a Console API key. It is the
fallback provider.

## Decision

### 1. Env-only second provider, all-or-nothing triple

New server env: `AI_FALLBACK_API_KEY`, `AI_FALLBACK_BASE_URL`,
`AI_FALLBACK_MODEL`. The fallback is active **only** when all three are non-empty;
a partial triple is ignored, with one warn-once per process when the key is set
but base or model is missing. No key = exactly the pre-ADR behavior.

The existing `OPENROUTER_*` contract and `resolveConfig()` / `isConfigured()`
return shapes are unchanged (tests and routes depend on them). A new
`resolveFallbackConfig()` returns `null` or `{ key, base, model }`.

### 2. Trigger is HTTP 429 only, one retry

In `callChat`, if the primary answers 429 and the fallback is configured:
cancel the primary body and retry the same request once against the fallback
config. Any other primary failure — network, timeout, 5xx, malformed, empty — is
final. Routes already degrade deterministically (ADR-041 §3); making two
providers' outages additive would only double the wait.

- The fallback result keeps the existing shape: `{ kind: 'OK', reply }` or
  `{ kind: 'UPSTREAM_FAILURE', status }`. No new failure kind, no route or API
  contract change.
- Worst case latency doubles when the primary 429s and the fallback then times
  out (the per-attempt `timeoutMs` applies to each attempt). Accepted.
- No cooldown / circuit state (`ponytail:`). Add a sticky N-minute cooldown only
  if logs show a daily-cap 429 making every request pay a wasted primary
  round-trip.

### 3. Budget: one stamp per `callChat`

The retry does **not** take a second budget stamp. The process-wide
20-calls/60 s budget (ADR-041 §4) keeps counting user-facing provider calls, not
network attempts, so a 429 burst cannot starve the fallback path.

### 4. Logging stays content-free and additive

One final `ai provider call` line per `callChat` with `status` and `ms` as today.
When a fallback retry happened, the line additionally carries `fallback: true`,
and `status` reflects the fallback attempt. Keys, prompts, messages, and provider
bodies are never logged.

### 5. Prod wiring is env + restart

The VPS API is one persistent Node process (ADR-037) whose systemd unit loads
`/srv/joblinked/server/.env` (mode 600). Production wiring is: add the primary
Gemini triple and the fallback triple to that file, `sudo systemctl restart
joblinked-api`, verify. No deploy-time code path, no client env, no schema
change. `docs/ops/deploy-runbook.md` §1 documents the variables and the
verification curls.

The fallback model id is operator configuration. If an id is unknown to the
gateway, only fallback calls fail (upstream 4xx) and behavior equals "no
fallback" — a safe failure mode, and the reason the runbook includes a
one-request fallback check.

### 6. Data policy

The fallback provider receives the same payload class as the primary: public job
fields plus the seeker's typed preference text, or the help-chat messages. No
identity, profile row, resume, or application data (ADR-041 §5). The operator
must review OpenCode's retention and training terms under the same rule that
applies to any provider swap.

## Amendment 2026-12-03 — fallback provider swapped to NVIDIA NIM

- Production fallback is no longer OpenCode: `AI_FALLBACK_BASE_URL=https://integrate.api.nvidia.com/v1`,
  `AI_FALLBACK_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b` (id verified against
  NVIDIA's live `https://integrate.api.nvidia.com/v1/models` list, 2026-12-03).
- Why: OpenCode's Go catalog — including the originally intended `beam` — serves
  only coding-agent clients that send a session ID; its free models require the
  OpenCode app itself; its pay-as-you-go models require credit balance the
  operator chose not to fund. NVIDIA NIM's hosted endpoint is OpenAI-compatible
  and free to obtain (build.nvidia.com → Get API Key, `nvapi-…`). Prototype-grade
  ~40 RPM trial limits are acceptable for a provider that only fires on primary
  429s, under the 20-calls/60s process budget.
- Nothing else changes: the all-three-or-inert triple, the 429-only single retry
  (operator declined widening to 5xx after observing Google 5xx flakiness in
  prod the same day), the one budget stamp, content-free logging, and the §6
  data-policy rule now apply to NVIDIA exactly as they applied to OpenCode.
- Known ceiling (tested 2026-12-03): `nvidia/nemotron-3.5-lightning-30b-a3b` is a
  reasoning model — with a tiny `max_tokens` the answer lands in
  `reasoning_content` and `content` stays null (an `empty` provider failure).
  At realistic budgets (≥400; `callChat` uses 1200) it answers in `content`
  normally. If prod ever logs `empty` from fallback attempts, either send
  `chat_template_kwargs: { thinking: false }` (verified supported by the
  endpoint) or pick a non-reasoning fallback model.

## Amendment 2026-12-03 (second) — congestion trigger

- Operator approved widening the fallback trigger from 429-only to congestion
  failures: the primary now earns the single fallback retry when it fails with
  HTTP 429, a 5xx status, a timeout, or a network error. Evidence: repeated
  prod observations on `/api/ai/help` within minutes the same day — a 9 s OK
  call, a 10 s timeout, and two 5xx responses.
- This supersedes the same-day 429-only decision (including the first
  amendment's note that 5xx widening was declined).
- Still excluded, final with no retry: `config`, `budget`, `malformed`,
  `empty`, and any 4xx other than 429 (e.g. 401/403/404).
- Worst-case latency note: on a primary timeout the wait can double — the
  per-attempt `timeoutMs` applies to each attempt (primary then fallback).
- Everything else is unchanged: the all-three-or-inert fallback triple, one
  budget stamp per `callChat`, content-free logging with `fallback: true` only
  when the retry ran.

## Consequences

- Rate-limited Gemini (429) now serves AI results from the fallback provider
  instead of degrading; every other failure path is byte-for-byte unchanged.
- Two provider configurations to keep correct; `.env.example` and the runbook
  state the all-three-or-nothing rule.
- Non-429 quota errors (if Gemini ever returns one) do not trigger the fallback.
  Extend the trigger only with an observed real case.
- No new dependency, no schema change, no client change, no new route.
