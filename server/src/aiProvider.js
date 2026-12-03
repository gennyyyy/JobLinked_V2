import logger from './logger.js';

// Shared provider layer for OpenAI-compatible chat completions (ADR-023:
// a missing key must never stop the API booting, so env is read per call).
const DEFAULT_BASE = 'https://openrouter.ai/api/v1';
// Only this base has a model we can vouch for; every other base must name one.
const DEFAULT_MODEL = 'openai/gpt-4o-mini';
const BUDGET_CALLS = 20;
const BUDGET_WINDOW_MS = 60_000;

const env = (name) => String(process.env[name] ?? '').trim() || null;

// Optional local override for benchmarking (docs/plan/2026-11-29-ai-limits-benchmark-overrides.md).
// Junk, zero, or unset keeps the production default.
const positiveEnvInt = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

// Key set + custom base + no model can only ever produce an upstream 4xx, so
// the failure map wants one warning "at first use", never a per-request spam.
let warnedMissingModel = false;
// Same "once at first use" rule for a half-configured fallback triple.
let warnedPartialFallback = false;

export const resolveConfig = () => {
  const base = env('OPENROUTER_BASE_URL') || DEFAULT_BASE;
  const key = env('OPENROUTER_API_KEY');
  const model = env('OPENROUTER_MODEL') || (base === DEFAULT_BASE ? DEFAULT_MODEL : null);
  if (key && !model && base !== DEFAULT_BASE && !warnedMissingModel) {
    warnedMissingModel = true;
    logger.warn('OPENROUTER_MODEL unset for a custom provider base — AI calls will fall back to deterministic results; set OPENROUTER_MODEL to a model id for this base');
  }
  return { key, base, model };
};

export const isConfigured = () => resolveConfig().key !== null;

// ADR-068: env-only second provider, all three or inert. No default base or
// model — a wrong guess would silently send payloads to the wrong host.
export const resolveFallbackConfig = () => {
  const key = env('AI_FALLBACK_API_KEY');
  const base = env('AI_FALLBACK_BASE_URL');
  const model = env('AI_FALLBACK_MODEL');
  if (key && (!base || !model) && !warnedPartialFallback) {
    warnedPartialFallback = true;
    logger.warn('AI_FALLBACK_BASE_URL/AI_FALLBACK_MODEL unset — AI rate-limit fallback is off; set AI_FALLBACK_API_KEY, AI_FALLBACK_BASE_URL and AI_FALLBACK_MODEL together');
  }
  return key && base && model ? { key, base, model } : null;
};

export const normalize = (text) => (text == null ? '' : String(text).replace(/\s+/g, ' ').trim());

// ponytail: in-process rolling window (single instance, same caveat as
// aiLimiter). A Redis counter is needed only if the API ever runs multi-instance.
const stamps = [];

const takeBudget = () => {
  const now = Date.now();
  while (stamps.length && now - stamps[0] >= BUDGET_WINDOW_MS) stamps.shift();
  // Env is read per call, same as the config above (ADR-023).
  if (stamps.length >= positiveEnvInt('AI_PROVIDER_BUDGET_CALLS', BUDGET_CALLS)) return false;
  stamps.push(now);
  return true;
};

// Exported for tests only — production callers never touch the budget.
export const providerCallBudget = { reset: () => { stamps.length = 0; } };

const failure = (status = null) => ({ kind: 'UPSTREAM_FAILURE', status });

// One OpenAI-compatible attempt. Primary and fallback run through this same
// code so headers, body shape, timeout, and failure mapping cannot drift.
// `shouldRetry` marks congestion failures (429, 5xx, timeout, network —
// ADR-068 amended); everything else is final.
const attemptChat = async (config, { messages, maxTokens, timeoutMs, responseFormat }) => {
  const body = { model: config.model, messages, max_tokens: maxTokens };
  if (responseFormat) body.response_format = responseFormat;

  let upstream;
  try {
    upstream = await fetch(`${config.base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const aborted = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    return { status: aborted ? 'timeout' : 'network', result: failure(), shouldRetry: true };
  }

  if (!upstream.ok) {
    try { await upstream.body?.cancel?.(); } catch { /* already gone */ }
    return {
      status: `${Math.floor(upstream.status / 100)}xx`,
      result: failure(upstream.status),
      shouldRetry: upstream.status === 429 || Math.floor(upstream.status / 100) === 5,
    };
  }

  let data;
  try { data = await upstream.json(); } catch { return { status: 'malformed', result: failure() }; }

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || content.trim() === '') return { status: 'empty', result: failure() };
  return { status: 'OK', result: { kind: 'OK', reply: content.trim() } };
};

export async function callChat({ messages, maxTokens = 1200, timeoutMs = 10_000, responseFormat = null } = {}) {
  const started = Date.now();
  // Trust-boundary discipline: log only the status class and latency, never
  // the prompt, messages, reply, or provider body.
  const finish = (status, result, fallback = false) => {
    const fields = { status, ms: Date.now() - started };
    if (fallback) fields.fallback = true;
    if (status === 'OK') logger.info('ai provider call', fields);
    else logger.warn('ai provider call failed', fields);
    return result;
  };

  const config = resolveConfig();
  // A missing key or a custom base with no model is a config failure, not a
  // network one: fail fast instead of spending budget on a guaranteed 4xx.
  if (!config.key || !config.model) return finish('config', failure());
  if (!takeBudget()) return finish('budget', failure());

  const fallbackConfig = resolveFallbackConfig();
  const request = { messages, maxTokens, timeoutMs, responseFormat };
  let outcome = await attemptChat(config, request);

  // ADR-068 (amended): a congested primary — 429, 5xx, timeout, or network
  // error — earns one retry. The budget stamp taken above covers both
  // attempts; other failures (config, budget, malformed, empty, 4xx ≠ 429)
  // stay final.
  if (outcome.shouldRetry && fallbackConfig) {
    outcome = await attemptChat(fallbackConfig, request);
    return finish(outcome.status, outcome.result, true);
  }
  return finish(outcome.status, outcome.result);
}
