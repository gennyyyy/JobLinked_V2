import { describe, it, expect } from 'vitest';
import { rankPool, capReason } from './score.js';
import { normalize } from '../aiProvider.js';

// Minimal job row shape produced by the aiMatch route's SELECT.
const job = (overrides = {}) => ({
  id: 'job-1',
  title: 'Welder',
  description: '',
  tags: [],
  skills: [],
  location: 'Poblacion',
  field: '',
  requirements: '',
  created_at: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const reasonFor = (result, jobId) => result.reasons.find((r) => r.jobId === jobId)?.reason;

describe('rankPool', () => {
  it('skills-overlap dominates', () => {
    const profile = {
      skills: ['Welding', 'Fabrication', 'Blueprint'],
      barangay_district: 'Poblacion',
      preferred_position: 'Welder',
    };
    const jobs = [
      // Full skills overlap but old, different barangay, unrelated title.
      job({ id: 'skills', title: 'Factory Helper', skills: ['welding', 'fabrication', 'blueprint'], location: 'Mabini', created_at: '2026-01-01T00:00:00.000Z' }),
      // Everything except skills: newest, same barangay, title affinity.
      job({ id: 'signals', title: 'Senior Welder', tags: [], skills: [], location: 'Poblacion', created_at: '2026-02-01T00:00:00.000Z' }),
    ];

    const result = rankPool(jobs, profile);

    expect(result.order).toEqual(['skills', 'signals']);
    expect(reasonFor(result, 'skills')).toBe('Skills match 3 of 3');
  });

  it('barangay tiebreak', () => {
    const profile = { skills: [], barangay_district: 'Poblacion' };
    const jobs = [
      job({ id: 'elsewhere', location: 'Mabini' }),
      job({ id: 'nearby', location: 'Poblacion' }),
    ];

    const result = rankPool(jobs, profile);

    expect(result.order).toEqual(['nearby', 'elsewhere']);
    expect(reasonFor(result, 'nearby')).toBe('Same barangay');
  });

  it('handles an empty profile with recency-only ordering', () => {
    const jobs = [
      job({ id: 'old', created_at: '2026-01-01T00:00:00.000Z' }),
      job({ id: 'new', created_at: '2026-03-01T00:00:00.000Z' }),
      job({ id: 'mid', created_at: '2026-02-01T00:00:00.000Z' }),
    ];

    const result = rankPool(jobs, {});

    expect(result.order).toEqual(['new', 'mid', 'old']);
    expect(result.reasons).toEqual([
      { jobId: 'new', reason: 'Ranked by posting date' },
      { jobId: 'mid', reason: 'Ranked by posting date' },
      { jobId: 'old', reason: 'Ranked by posting date' },
    ]);
  });

  it('reasons are capped at 200 normalized chars', () => {
    // A designed over-long reason: 400 non-space chars plus ragged whitespace.
    const designed = `  ${'x'.repeat(150)}\n\n\t${'y'.repeat(250)}  `;

    const reason = capReason(designed);

    expect(reason).toHaveLength(200);
    expect(reason).toBe(normalize(reason));
    expect(reason).not.toMatch(/\s{2,}/);
  });

  it('stability with ties', () => {
    const jobs = [
      job({ id: 'c' }),
      job({ id: 'a' }),
      job({ id: 'b' }),
    ];

    // Equal scores and timestamps -> id order, regardless of input order.
    expect(rankPool(jobs, {}).order).toEqual(['a', 'b', 'c']);
    expect(rankPool([jobs[2], jobs[0], jobs[1]], {}).order).toEqual(['a', 'b', 'c']);
  });

  it('builds explainable reasons with counts and matching', () => {
    const profile = { skills: ['welding', 'tig', 'blueprint'], barangay_district: 'Poblacion' };
    const jobs = [job({ id: 'j', skills: ['Welding', 'TIG'], location: 'Poblacion' })];

    expect(reasonFor(rankPool(jobs, profile), 'j')).toBe('Skills match 2 of 3 · Same barangay');
  });

  it('matches preferred position against title tokens', () => {
    const profile = { preferred_position: 'Senior Welder' };
    const jobs = [
      job({ id: 'cashier', title: 'Cashier' }),
      job({ id: 'welder', title: 'Senior Welder - Tig' }),
    ];

    const result = rankPool(jobs, profile);

    expect(result.order).toEqual(['welder', 'cashier']);
    expect(reasonFor(result, 'welder')).toBe('Title matches your preferred position');
  });

  it('counts duplicate profile skills once', () => {
    const profile = { skills: ['welding', 'Welding', 'tig'] };
    const jobs = [job({ id: 'j', skills: ['welding', 'tig'] })];

    expect(reasonFor(rankPool(jobs, profile), 'j')).toBe('Skills match 2 of 2');
  });

  it('does not score posting tags as skills', () => {
    const profile = { skills: ['welding'] };
    const jobs = [
      job({ id: 'tagged', tags: ['Welding'], skills: [] }),
      job({ id: 'listed', skills: ['Welding'], tags: [] }),
    ];

    const result = rankPool(jobs, profile);

    expect(result.order).toEqual(['listed', 'tagged']);
    expect(reasonFor(result, 'tagged')).toBe('No profile signals matched');
    expect(reasonFor(result, 'listed')).toBe('Skills match 1 of 1');
  });

  it('scores a legacy vacancy without a skills column as zero skill match', () => {
    const profile = { skills: ['welding', 'tig'] };
    const jobs = [job({ id: 'legacy', skills: undefined, tags: [] })];

    const result = rankPool(jobs, profile);

    expect(result.order).toEqual(['legacy']);
    expect(reasonFor(result, 'legacy')).toBe('No profile signals matched');
  });

  it('caps reasons at 30 while ordering every job', () => {
    const jobs = Array.from({ length: 35 }, (_, i) => job({
      id: `job-${String(i).padStart(2, '0')}`,
      created_at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
    }));

    const { order, reasons } = rankPool(jobs, {});

    expect(order).toHaveLength(35);
    expect(reasons).toHaveLength(30);
    expect(reasons.map((r) => r.jobId)).toEqual(order.slice(0, 30));
    for (const { reason } of reasons) {
      expect(reason).toBe(normalize(reason));
      expect(reason.length).toBeGreaterThan(0);
      expect(reason.length).toBeLessThanOrEqual(200);
    }
  });
});

describe('rankPool education signal', () => {
  const eduProfile = (over = {}) => ({
    field: 'Information Technology',
    education: [{ level: 'College', field: 'BSIT' }],
    barangay_district: '',
    ...over,
  });

  it('education field match ranks a matching job above a non-matching one', () => {
    const jobs = [
      job({ id: 'other', field: 'Agriculture', created_at: '2026-02-01T00:00:00.000Z' }),
      job({ id: 'it', field: 'Information Technology', created_at: '2026-01-01T00:00:00.000Z' }),
    ];
    expect(rankPool(jobs, eduProfile()).order).toEqual(['it', 'other']);
  });

  it('level meets requirement: College seeker beats the Post-Graduate-only job', () => {
    const jobs = [
      job({ id: 'pg', requirements: 'Education: Post-Graduate', created_at: '2026-02-01T00:00:00.000Z' }),
      job({ id: 'college', requirements: 'Education: College Level', created_at: '2026-01-01T00:00:00.000Z' }),
    ];
    expect(rankPool(jobs, eduProfile({ field: '' })).order).toEqual(['college', 'pg']);
  });

  it("'No Formal Education Required' behaves like no line (clause inactive)", () => {
    const profile = eduProfile({ field: '' });
    const jobs = [
      job({ id: 'none', requirements: 'Education: No Formal Education Required', created_at: '2026-01-01T00:00:00.000Z' }),
      job({ id: 'bare', requirements: '', created_at: '2026-01-01T00:00:00.000Z' }),
    ];
    // Identical everything else → stable id order proves no uniform boost.
    expect(rankPool(jobs, profile).order).toEqual(['bare', 'none']);
  });

  it('legacy job without skills/field/education line still appears, scored zero', () => {
    const profile = eduProfile();
    const jobs = [job({ id: 'legacy', skills: undefined, field: null, requirements: null })];
    const result = rankPool(jobs, profile);
    expect(result.order).toEqual(['legacy']);
    expect(reasonFor(result, 'legacy')).toBe('No profile signals matched');
  });

  it('profile without education keys ignores job education signals (AI fallback unchanged)', () => {
    const profile = { skills: ['welding'], barangay_district: 'Poblacion', preferred_position: '' };
    const jobs = [
      job({ id: 'edu', field: 'Information Technology', requirements: 'Education: College Graduate' }),
      job({ id: 'weld', title: 'Welder', skills: ['Welding'], created_at: '2026-02-01T00:00:00.000Z' }),
    ];
    expect(rankPool(jobs, profile).order).toEqual(['weld', 'edu']);
    // Skills + same barangay (job factory default location) — no education clause text.
    expect(reasonFor(rankPool(jobs, profile), 'weld')).toBe('Skills match 1 of 1 · Same barangay');
  });

  it('empty profile with education signal present still orders by recency', () => {
    const jobs = [
      job({ id: 'old', created_at: '2026-01-01T00:00:00.000Z' }),
      job({ id: 'new', created_at: '2026-03-01T00:00:00.000Z' }),
    ];
    expect(rankPool(jobs, {}).order).toEqual(['new', 'old']);
  });
});

describe('rankPool skill text matching', () => {
  it('counts a profile skill mentioned in requirements text', () => {
    const profile = { skills: ['javascript'] };
    const jobs = [
      job({ id: 'sales', title: 'Sales Associate', skills: ['Sales', 'Communication'],
            requirements: 'Customer service experience', created_at: '2026-02-01T00:00:00.000Z' }),
      job({ id: 'dev', title: 'Web Developer', skills: ['Teamwork'],
            requirements: 'HTML, CSS, and JavaScript; React a plus', created_at: '2026-01-01T00:00:00.000Z' }),
    ];
    const result = rankPool(jobs, profile);
    expect(result.order).toEqual(['dev', 'sales']);
    expect(reasonFor(result, 'dev')).toBe('Skills match 1 of 1');
  });

  it('does not match java inside javascript', () => {
    const profile = { skills: ['java'] };
    const jobs = [job({ id: 'js', description: 'Modern JavaScript everywhere', requirements: '' })];
    expect(reasonFor(rankPool(jobs, profile), 'js')).toBe('No profile signals matched');
  });

  it('matches punctuation skills like c# in text', () => {
    const profile = { skills: ['c#'] };
    const jobs = [job({ id: 'dotnet', requirements: 'C# .NET and SQL Server' })];
    expect(reasonFor(rankPool(jobs, profile), 'dotnet')).toBe('Skills match 1 of 1');
  });

  it('a blank-text legacy job still matches on structured skills only', () => {
    const profile = { skills: ['welding'] };
    const jobs = [job({ id: 'legacy', skills: ['Welding'], description: null, requirements: null })];
    expect(reasonFor(rankPool(jobs, profile), 'legacy')).toBe('Skills match 1 of 1');
  });

  it('generic-skill-only profile keeps recency order (uniform matches do not reorder)', () => {
    const profile = { skills: ['communication'] };
    const jobs = [
      job({ id: 'old', description: 'Good communication required', created_at: '2026-01-01T00:00:00.000Z' }),
      job({ id: 'new', description: 'Good communication required', created_at: '2026-03-01T00:00:00.000Z' }),
    ];
    expect(rankPool(jobs, profile).order).toEqual(['new', 'old']);
  });
});
