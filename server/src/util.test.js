import { describe, it, expect, vi } from 'vitest';

vi.mock('./db.js', () => ({ pool: { query: vi.fn() } }));

import { validDay } from './util.js';

// NP-01: Date.parse rolls an impossible day into the next month
// ('2026-02-31' → March 3), so a date-only boundary must round-trip the
// calendar and reject anything that is not exactly YYYY-MM-DD.
describe('validDay', () => {
  it('rejects an impossible calendar day', () => {
    expect(validDay('2026-02-31')).toBe(false);
  });

  it('rejects Feb 29 in a non-leap year', () => {
    expect(validDay('2026-02-29')).toBe(false);
  });

  it('accepts a real leap day', () => {
    expect(validDay('2024-02-29')).toBe(true);
  });

  it('rejects an unpadded date', () => {
    expect(validDay('2026-2-3')).toBe(false);
  });
});
