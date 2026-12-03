import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The provider logs through the shared logger; capture its calls so the
// "never logs message content" contract is asserted on what is actually
// emitted, not on a guessed format.
const logs = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('./logger.js', () => ({ default: logs }));

const { isConfigured, resolveConfig, resolveFallbackConfig, normalize, callChat, providerCallBudget } =
  await import('./aiProvider.js');

const ENV_KEYS = [
  'OPENROUTER_API_KEY',
  'OPENROUTER_MODEL',
  'OPENROUTER_BASE_URL',
  'AI_FALLBACK_API_KEY',
  'AI_FALLBACK_BASE_URL',
  'AI_FALLBACK_MODEL',
  'AI_PROVIDER_BUDGET_CALLS',
];
const KEY = 'sk-test-key';
const FALLBACK_KEY = 'oc-test-key';
const FALLBACK_BASE = 'https://opencode.ai/inference/openai/v1';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const MESSAGE = { role: 'user', content: 'find me a welding job nearby' };

const fetchMock = vi.fn();
let savedEnv;

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  providerCallBudget.reset();
  for (const fn of Object.values(logs)) fn.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  vi.unstubAllGlobals();
});

const okResponse = (content) => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) });
const rateLimited = () => ({ ok: false, status: 429 });
const call = () => callChat({ messages: [MESSAGE] });
const configureFallback = () => {
  process.env.AI_FALLBACK_API_KEY = FALLBACK_KEY;
  process.env.AI_FALLBACK_BASE_URL = FALLBACK_BASE;
  process.env.AI_FALLBACK_MODEL = FALLBACK_MODEL;
};

describe('aiProvider', () => {
  it('resolves openrouter defaults without env', () => {
    expect(resolveConfig()).toEqual({
      key: null,
      base: 'https://openrouter.ai/api/v1',
      model: 'openai/gpt-4o-mini',
    });
    expect(isConfigured()).toBe(false);
  });

  it('picks the code default model only for the openrouter base', () => {
    process.env.OPENROUTER_API_KEY = KEY;
    process.env.OPENROUTER_BASE_URL = 'https://integrate.api.nvidia.com/v1';

    expect(resolveConfig()).toEqual({
      key: KEY,
      base: 'https://integrate.api.nvidia.com/v1',
      model: null,
    });
    expect(isConfigured()).toBe(true);

    process.env.OPENROUTER_MODEL = 'nvidia/test-model';
    expect(resolveConfig().model).toBe('nvidia/test-model');
  });

  it('warns exactly once when a custom base has a key but no model', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    process.env.OPENROUTER_BASE_URL = 'https://integrate.api.nvidia.com/v1';

    // Fresh module instance: the "once" flag is module state, and earlier
    // specs in this file already legitimately triggered it.
    vi.resetModules();
    const fresh = await import('./aiProvider.js');

    expect(fresh.resolveConfig().model).toBeNull();
    expect(fresh.isConfigured()).toBe(true);
    expect(logs.warn).toHaveBeenCalledTimes(1);
    expect(String(logs.warn.mock.calls[0][0])).toMatch(/OPENROUTER_MODEL/);
  });

  it('returns OK for a valid completion', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    fetchMock.mockResolvedValueOnce(okResponse('hi'));

    await expect(call()).resolves.toEqual({ kind: 'OK', reply: 'hi' });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body)).toEqual({
      model: 'openai/gpt-4o-mini',
      messages: [MESSAGE],
      max_tokens: 1200,
    });
  });

  it('maps upstream 401/403/404/429/5xx to UPSTREAM_FAILURE, not errors', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    for (const status of [401, 403, 404, 429, 500, 503]) {
      fetchMock.mockResolvedValueOnce({ ok: false, status });
      await expect(call()).resolves.toEqual({ kind: 'UPSTREAM_FAILURE', status });
    }
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('maps timeout and malformed bodies to UPSTREAM_FAILURE', async () => {
    process.env.OPENROUTER_API_KEY = KEY;

    // A fetch that honours the abort signal, so the 5 ms timeout actually fires.
    fetchMock.mockImplementationOnce((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError')));
    }));
    await expect(callChat({ messages: [MESSAGE], timeoutMs: 5 }))
      .resolves.toEqual({ kind: 'UPSTREAM_FAILURE', status: null });

    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => JSON.parse('not json') });
    await expect(call()).resolves.toEqual({ kind: 'UPSTREAM_FAILURE', status: null });
  });

  it('stays under the global minute budget and reports exhaustion without calling fetch', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    fetchMock.mockResolvedValue(okResponse('hi'));

    for (let i = 0; i < 20; i += 1) {
      expect((await call()).kind).toBe('OK');
    }
    expect(fetchMock).toHaveBeenCalledTimes(20);

    fetchMock.mockClear();
    await expect(call()).resolves.toEqual({ kind: 'UPSTREAM_FAILURE', status: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retries once on the fallback provider after a primary 429', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    configureFallback();
    fetchMock.mockResolvedValueOnce(rateLimited()).mockResolvedValueOnce(okResponse('fallback reply'));

    await expect(callChat({
      messages: [MESSAGE],
      maxTokens: 42,
      responseFormat: { type: 'json_object' },
    })).resolves.toEqual({ kind: 'OK', reply: 'fallback reply' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [primaryUrl] = fetchMock.mock.calls[0];
    const [fallbackUrl, fallbackInit] = fetchMock.mock.calls[1];
    expect(primaryUrl).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(fallbackUrl).toBe(`${FALLBACK_BASE}/chat/completions`);
    expect(fallbackInit.method).toBe('POST');
    expect(fallbackInit.headers.Authorization).toBe(`Bearer ${FALLBACK_KEY}`);
    expect(fallbackInit.headers['Content-Type']).toBe('application/json');
    expect(fallbackInit.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(fallbackInit.body)).toEqual({
      model: FALLBACK_MODEL,
      messages: [MESSAGE],
      max_tokens: 42,
      response_format: { type: 'json_object' },
    });

    // One final log line, marked as a fallback call; status is the retry's.
    expect(logs.info).toHaveBeenCalledTimes(1);
    expect(logs.info.mock.calls[0][1]).toMatchObject({ status: 'OK', fallback: true });
    expect(logs.warn).not.toHaveBeenCalled();
  });

  it('does not retry a primary 429 when no fallback is configured', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    fetchMock.mockResolvedValueOnce(rateLimited());

    await expect(call()).resolves.toEqual({ kind: 'UPSTREAM_FAILURE', status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logs.warn).toHaveBeenCalledTimes(1);
    expect(logs.warn.mock.calls[0][1]).not.toHaveProperty('fallback');
  });

  it('retries a primary 5xx once on the fallback provider', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    configureFallback();
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce(okResponse('fallback reply'));

    await expect(call()).resolves.toEqual({ kind: 'OK', reply: 'fallback reply' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(logs.info).toHaveBeenCalledTimes(1);
    expect(logs.info.mock.calls[0][1]).toMatchObject({ status: 'OK', fallback: true });
  });

  it('retries a primary timeout once on the fallback provider', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    configureFallback();
    // A fetch that honours the abort signal, so the 5 ms timeout actually fires.
    fetchMock
      .mockImplementationOnce((_url, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('timed out', 'TimeoutError')));
      }))
      .mockResolvedValueOnce(okResponse('fallback reply'));

    await expect(callChat({ messages: [MESSAGE], timeoutMs: 5 }))
      .resolves.toEqual({ kind: 'OK', reply: 'fallback reply' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries a primary network error once on the fallback provider', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    configureFallback();
    fetchMock
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(okResponse('fallback reply'));

    await expect(call()).resolves.toEqual({ kind: 'OK', reply: 'fallback reply' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a non-429 4xx even when the fallback is configured', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    configureFallback();
    fetchMock.mockResolvedValueOnce({ ok: false, status: 401 });

    await expect(call()).resolves.toEqual({ kind: 'UPSTREAM_FAILURE', status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logs.warn).toHaveBeenCalledTimes(1);
    expect(logs.warn.mock.calls[0][1]).not.toHaveProperty('fallback');
  });

  it('returns the final failure when the fallback also fails', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    configureFallback();
    for (const status of [429, 500]) {
      fetchMock.mockReset();
      fetchMock.mockResolvedValueOnce({ ok: false, status }).mockResolvedValueOnce({ ok: false, status });

      await expect(call()).resolves.toEqual({ kind: 'UPSTREAM_FAILURE', status });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(logs.warn).toHaveBeenCalledTimes(1);
      expect(logs.warn.mock.calls[0][1]).toMatchObject({ status: `${Math.floor(status / 100)}xx`, fallback: true });
      logs.warn.mockClear();
    }
  });

  it('resolves the fallback config only when all three vars are set', () => {
    const names = ['AI_FALLBACK_API_KEY', 'AI_FALLBACK_BASE_URL', 'AI_FALLBACK_MODEL'];
    const values = [FALLBACK_KEY, FALLBACK_BASE, FALLBACK_MODEL];

    expect(resolveFallbackConfig()).toBeNull();
    // Every partial subset (including none) is inert; only all three resolve.
    for (let mask = 0; mask < 8; mask += 1) {
      names.forEach((name, i) => {
        if (mask & (1 << i)) process.env[name] = values[i];
        else delete process.env[name];
      });
      const resolved = resolveFallbackConfig();
      if (mask === 7) expect(resolved).toEqual({ key: FALLBACK_KEY, base: FALLBACK_BASE, model: FALLBACK_MODEL });
      else expect(resolved).toBeNull();
    }
  });

  it('spends one budget stamp on a 429 retry, not two', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    process.env.AI_PROVIDER_BUDGET_CALLS = '2';
    configureFallback();
    fetchMock
      .mockResolvedValueOnce(rateLimited())
      .mockResolvedValueOnce(okResponse('via fallback'))
      .mockResolvedValueOnce(okResponse('second call'));

    await expect(call()).resolves.toEqual({ kind: 'OK', reply: 'via fallback' });
    // Still within the 2-call window: the retry consumed no second stamp.
    await expect(call()).resolves.toEqual({ kind: 'OK', reply: 'second call' });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Third call is the budget failure; it never reaches fetch.
    await expect(call()).resolves.toEqual({ kind: 'UPSTREAM_FAILURE', status: null });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('normalize collapses whitespace', () => {
    expect(normalize('  hello \n\t world  ')).toBe('hello world');
    expect(normalize('a\n\nb')).toBe('a b');
    expect(normalize(null)).toBe('');
    expect(normalize(42)).toBe('42');
  });

  it('never logs message content', async () => {
    process.env.OPENROUTER_API_KEY = KEY;
    const secret = 'my-very-private-application-story';
    const reply = 'a model reply body';

    fetchMock.mockResolvedValueOnce(okResponse(reply));
    await callChat({ messages: [{ role: 'user', content: secret }] });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500 });
    await callChat({ messages: [{ role: 'user', content: secret }] });

    const lines = Object.values(logs)
      .flatMap((fn) => fn.mock.calls)
      .map((args) => JSON.stringify(args));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain(secret);
      expect(line).not.toContain(reply);
    }

    // Status class + latency only.
    for (const [, fields] of [...logs.info.mock.calls, ...logs.warn.mock.calls]) {
      expect(Object.keys(fields).sort()).toEqual(['ms', 'status']);
      expect(Number.isFinite(fields.ms)).toBe(true);
    }
  });
});
