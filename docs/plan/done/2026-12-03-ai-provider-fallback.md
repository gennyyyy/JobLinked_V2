# AI provider fallback on Gemini 429 + prod Gemini key

**Date:** 2026-12-03
**Status:** Done — implemented by `backend`, deployed, and prod-verified 2026-12-04: journal shows a primary call `status:"OK"` (460 ms) and a fallback call `status:"OK"` (3858 ms, `fallback:true`), no `empty`/`timeout`/`5xx`; fallback model is now `nvidia/nemotron-3.5-bolt-e4b` (Amendment 3).
**Related:** ADR-068 (`docs/arch/adr-068-ai-provider-fallback.md`), ADR-041 (`docs/arch/rework/08-ai-provider-and-matching.md`), `docs/ops/deploy-runbook.md`

## Confirmed brief

- **What:** (1) the production VPS gains the working Gemini primary env triple, and (2) `aiProvider.js` gains a second, OpenAI-compatible fallback provider used when the primary answers HTTP 429 (rate limit).
- **How:** env-only second provider (`AI_FALLBACK_API_KEY` / `AI_FALLBACK_BASE_URL` / `AI_FALLBACK_MODEL`, all three or inert); one retry inside `callChat` on primary 429; existing `OPENROUTER_*` contract, routes, client, and schema untouched.
- **Done when:** `npm --prefix server test` and `npm run lint` are green with the new specs; the owner's VPS run shows prod AI calls succeeding.
- **Out of scope:** more than two providers, key rotation, cooldown/circuit state, retries on non-429 failures, route/API changes, schema changes, client changes.

## Contract

| Variable | Production value | Notes |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | the Google Gemini API key | unchanged variable name (ADR-041); Google `AQ.` key |
| `OPENROUTER_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` | OpenAI-compatible endpoint |
| `OPENROUTER_MODEL` | `gemini-3.1-flash-lite-preview` | as proven in dev |
| `AI_FALLBACK_API_KEY` | OpenCode Console API key | all three fallback vars required together; any missing = fallback off |
| `AI_FALLBACK_BASE_URL` | `https://opencode.ai/inference/openai/v1` | OpenAI-compatible gateway; `callChat` posts `{base}/chat/completions` |
| `AI_FALLBACK_MODEL` | `beam` (owner's choice) | bare model id, never the client-side `oc/` prefix; verify with the curl in §VPS steps — swap to `gemini-3.5-flash-lite` if it does not resolve |

Behavior:

- Primary 429 + fallback configured → cancel primary body, retry once against fallback with the same body/headers/timeout. Final result is the fallback's result, same `{ kind:'OK' | 'UPSTREAM_FAILURE' }` shape.
- Primary 429 + no fallback → today's `4xx` failure, no retry.
- Any other primary failure (network, timeout, 5xx, malformed, empty) → no retry, today's behavior.
- Budget: one `takeBudget()` stamp per `callChat`; the retry does not consume a second stamp.
- Logging: same single `ai provider call` line; add `fallback: true` when the retry happened; `status` reflects the final attempt. No keys/prompts/bodies ever logged.
- `resolveConfig()`, `isConfigured()`, `normalize()`, and the budget exports keep their current shapes. New export `resolveFallbackConfig()` → `null` unless all three fallback envs are set; warn once per process if the key is set but base/model is missing.

## Backend scope

Files:

1. `server/src/aiProvider.js`
   - add `resolveFallbackConfig()` and the 429-only retry in `callChat`; extract the per-attempt fetch/parse into a small local helper so the primary and fallback paths share one code path.
   - keep content-free logging; add the `fallback: true` field only when the retry ran.
2. `server/src/aiProvider.test.js` — add specs (follow the file's existing fetch-mock pattern):
   - primary 429 + fallback configured → exactly two fetches; second uses fallback base/model/key; result `OK`.
   - primary 429 + no fallback → one fetch, `UPSTREAM_FAILURE` with status 429.
   - primary 500 + fallback configured → one fetch (429-only trigger).
   - fallback 429 → final `UPSTREAM_FAILURE`; still `4xx`.
   - `resolveFallbackConfig()` → null on unset and on each partial triple; object when complete.
   - budget: a 429→fallback call consumes one stamp, not two.
3. `server/.env.example` — add a commented fallback block: all-three-or-inert rule, OpenCode base URL, note that the model is the bare gateway id (verify against `https://opencode.ai/inference/openai/v1/models`), and that free-tier models require the OpenCode client. Example model `gemini-3.5-flash-lite`.
4. `docs/ops/deploy-runbook.md` — replace the vague `OPENROUTER_API_KEY etc.` table row with two rows (primary triple, fallback triple) and add a short "AI provider (Gemini primary, OpenCode fallback)" subsection containing the paste-ready commands from §VPS steps.

Do not touch: `server/.env` (real secrets), route files, client code, `db/`, benchmark overrides in `server/.env`.

## VPS steps (owner runs after the code is deployed)

1. On the VPS, append/replace the six lines in `/srv/joblinked/server/.env` (owned by `joblinked`, mode 600). Ensure exactly one of each — remove stale `OPENROUTER_*` duplicates:

```sh
sudo -u joblinked -H bash -c 'cat >> /srv/joblinked/server/.env <<"EOF"
OPENROUTER_API_KEY=<google-gemini-key>
OPENROUTER_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
OPENROUTER_MODEL=gemini-3.1-flash-lite-preview
AI_FALLBACK_API_KEY=<opencode-console-key>
AI_FALLBACK_BASE_URL=https://opencode.ai/inference/openai/v1
AI_FALLBACK_MODEL=beam
EOF'
```

2. Restart and check the boot:

```sh
sudo systemctl restart joblinked-api
sleep 2
curl -sS 'http://127.0.0.1:4000/api/health?deep=true'   # {"ok":true,"db":"ok","auth":"ok"}
journalctl -u joblinked-api -n 20 --no-pager            # no CORS/TRUST_PROXY warnings
```

3. Prove both providers answer (replace the key variables; do not paste keys into shell history on shared hosts):

```sh
curl -sS https://generativelanguage.googleapis.com/v1beta/openai/chat/completions \
  -H "Authorization: Bearer $GEMINI_KEY" -H 'Content-Type: application/json' \
  -d '{"model":"gemini-3.1-flash-lite-preview","messages":[{"role":"user","content":"ping"}],"max_tokens":5}'

curl -sS https://opencode.ai/inference/openai/v1/chat/completions \
  -H "Authorization: Bearer $OPENCODE_KEY" -H 'Content-Type: application/json' \
  -d '{"model":"beam","messages":[{"role":"user","content":"ping"}],"max_tokens":5}'
```

Both must return a completion. If the OpenCode call does not resolve `beam`, set `AI_FALLBACK_MODEL=gemini-3.5-flash-lite` and restart.

4. One real app AI call (help chat or job match); `journalctl -u joblinked-api` must show `ai provider call` with `"status":"OK"`. From a dev checkout, `npm run prod:smoke` must exit 0.

## Acceptance

- `npm --prefix server test` green (full server suite), `npm run lint` green.
- New specs above pass and would fail if the 429 retry or the all-three-or-inert rule were removed.
- Owner's §VPS steps paged through; prod AI call confirmed by a journal line, not assumption.

## Amendment 2026-12-03 (post-deploy)

- Fallback provider swapped OpenCode → NVIDIA NIM: `AI_FALLBACK_BASE_URL=https://integrate.api.nvidia.com/v1`,
  `AI_FALLBACK_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b` (id verified against
  NVIDIA's live model list). Reason: OpenCode Go/free models are not callable
  from a server client (session-ID/app requirement) and pay-as-you-go needed
  unfunded credits. Trigger stays 429-only per operator decision (5xx widening
  offered and declined). No code change; docs updated.
- VPS wiring is a 3-line env swap + restart + one verification curl (same shape
  as the OpenCode check, against integrate.api.nvidia.com).

## Amendment 2026-12-03 (second) — congestion trigger

Operator approved widening the retry trigger from 429-only to congestion
failures (ADR-068, second amendment): the fallback now fires when the primary
fails with HTTP 429, 5xx, timeout, or network error, after repeated prod
observations on `/api/ai/help` (9 s OK, 10 s timeout, two 5xx within minutes).
Still excluded: `config`, `budget`, `malformed`, `empty`, and 4xx other than
429. Worst-case latency note: on a primary timeout the wait can double — the
per-attempt `timeoutMs` applies to each attempt. Code change confined to
`attemptChat`'s retry flag and its tests; the retry mechanics in `callChat`,
budget stamping, and logging are byte-identical.

## Amendment 2026-12-04 (third) — fallback model swap (reasoning-model empties)

Prod `journalctl` (Dec 3, 18:52–18:55) showed `"status":"empty","fallback":true`
three times in a row: the fallback (NVIDIA NIM) returned HTTP 200 with no
`choices[0].message.content`. `nvidia/nemotron-3.5-lightning-30b-a3b` spends its
`max_tokens` on `reasoning_content` on the large job-match prompt, so `content`
comes back empty and `/ai/job-match` degrades to deterministic ("AI matching is
unavailable"). Per ADR-068 "empty" stays final, so the fix is the model, not the
retry.

Model sweep with the service key against `https://integrate.api.nvidia.com/v1`
(2026-12-04): Gemma 3-12b/4b → 404 not entitled for this account; Kimi k3.1-pro →
503 router overload; Nemotron ultra / GLM 5.3 / MiniMax / Step / Inkling → 200 but
carry `reasoning_content` (same starvation risk); **`nvidia/nemotron-3.5-bolt-e4b`
and `poolside/laguna-xs-2.1` → 200 with content and no reasoning field.**

Action: `AI_FALLBACK_MODEL=nvidia/nemotron-3.5-bolt-e4b` (first-party sibling,
no reasoning tokens), restore the service, and verify one real help + match call
in the journal (`status:"OK"`, no `empty`). No code change.

## Notes / risks

- `beam` could not be verified against OpenCode's public model list (108 ids, no match) from the dev machine; the failure mode is contained (fallback call fails upstream, behavior equals no fallback), and step 3 above settles it with one request.
- Non-429 quota errors would not trigger the fallback; no observed case, no speculative handling.
