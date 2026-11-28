import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { cacheHit } from '../matching/matchCache.js';

// Optional local override for benchmarking (docs/plan/2026-11-29-ai-limits-benchmark-overrides.md).
// Junk, zero, or unset keeps the production default below.
const positiveEnvInt = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

// ponytail: in-memory store (single instance). Use a Redis store if the API ever runs multi-instance.
// 429s use the same { error: { code, message } } shape as the rest of the API.
const limited = (res) => res.status(429).json({
  error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later.' },
});

// Auth paths are hit by both anonymous login/signup (IP-bucketed, so a NAT of
// abusers still shares one 100/15min) AND authenticated callers that pass
// through /api/auth/* (those get their own per-user bucket so one noisy user
// cannot exhaust the IP bucket and lock out the building). attachPrincipal
// runs app-wide before authLimiter (see app.js), so req.user is populated
// whenever a valid bearer token is present.
export const authKeyGenerator = (req) => req.user?.id || ipKeyGenerator(req.ip);

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => limited(res),
  keyGenerator: authKeyGenerator,
});

export const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 50,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => limited(res),
});

// Keyed by user id: this runs after `auth`, so `req.user.id` is always set for
// real traffic. The ip fallback only covers the impossible-but-defensive case.
// ipKeyGenerator is the library helper for that fallback (v8 throws on raw req.ip).
export const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => limited(res),
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
});

// C1: general throttle for every other /api route — 1000 req/15min for an
// authenticated user, 300 for anonymous calls, keyed by user id when
// available and IP otherwise. The principal is attached
// app-level by attachPrincipal (auth.js) before this limiter runs, so the key
// is the authenticated user (NAT'd users get separate buckets), never the
// shared proxy IP. Auth + uploads keep their own stricter buckets: the skip
// mirrors exactly what authLimiter/uploadLimiter already cover, so those
// paths are never double-counted.
const stricterLimiterPaths = (req) =>
  req.path.startsWith('/auth') ||
  (req.method === 'POST' && (req.path === '/documents' || req.path.startsWith('/files/')));

// Authenticated users get a bigger bucket: 300 was tuned before the admin
// console started fetching several lists per mount (~8 endpoints in one page
// load), which drained a shared 300 in seconds. Still a hard abuse ceiling for
// everyone — no admin skip. Anonymous/IP traffic keeps the original 300 so the
// cost of a token-less flood is unchanged.
export const apiLimitFor = (req) => (req.user?.id ? 1000 : 300);

export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: apiLimitFor,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => limited(res),
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
  skip: stricterLimiterPaths,
});

// count against the 30/15min budget: replaying an identical request from
// matchCache is free, while unique prompts stay throttled. Keyed by user id
// like aiLimiter; the limit is own-bucket-only, so it never double-counts with
// apiLimiter (which sees the same misses and has its own 300 budget).
export const jobMatchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: positiveEnvInt('JOB_MATCH_LIMIT', 30),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => limited(res),
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
  skip: cacheHit,
});
