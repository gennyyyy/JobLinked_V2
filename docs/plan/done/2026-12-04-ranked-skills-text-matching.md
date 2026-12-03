# Ranked Skills Text Matching (Amendment to ADR-069)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Make the profile-ranked Browse Jobs skill signal work for real data — where employers list generic structured skills (`Communication`, `Teamwork`) and the actual stack (`JavaScript`, `SQL`, `React`) lives in the description/requirements text.

**Architecture:** Extend the existing `rankPool` skills sub-check in `server/src/matching/score.js`: a profile skill counts as matched when it is in the job's structured `skills` (exact, unchanged) **or** appears in the job's title/description/requirements text (case-insensitive, word-boundary). The ranked pool in `GET /jobs?ranked=1` additionally selects `description` and strips it from response rows, mirroring the existing `requirements` handling.

**Tech Stack:** Express + pg, Vitest. No schema, no frontend, no contract-envelope changes.

**Evidence (real DB, 2026-12-04):** 1,164 published jobs; structured job skills are dominated by generic values (Computer Literacy 262, MS Excel 254, …); the two developer postings carry only soft skills, while their `requirements` name "JavaScript and SQL" / "HTML, CSS, and JavaScript". Profiles have free-text skills (`python`, `javascript`, `c#`, …). Exact structured matching therefore scores zero for programming profiles and sales/retail jobs win on education-field/barangay/recency.

## Global Constraints

- JavaScript only, no TypeScript. No schema changes. Do not touch frontend files.
- Do not weaken existing ranking behavior: structured exact matches still count; tags stay excluded from skill matching ("highlights, not requirements").
- Word boundaries: `java` must not match `javascript`; `c#` must match `C#`/`C# .NET`; skill terms are regex-escaped.
- `npm test` and `npm run lint` green before the final commit.

## Review Focus

1. **Substring false positive** — “java” vs “javascript”, “node” vs “node.js”: boundary regex must accept one and reject the other. Pinned in Task 1.
2. **Legacy/blank job text** — job with no description/requirements: must not throw and must not match skills it never mentions. Pinned in Task 1.
3. **Description leak** — ranked responses must not carry `description` (ADR-065 payload rule), same as `requirements`. Pinned in Task 2.
4. **AI-match fallback drift** — `rankPool` is shared; its deterministic order may legitimately change (richer matching). Existing aiMatch tests must stay green. Pinned in Task 2 verification.
5. **Skill-signal inflation** — a generic skill like “Communication” now matches many descriptions; a profile with only generic skills must not reorder arbitrarily — matches are uniform, so order stays recency-driven. Pinned in Task 1.

---

### Task 1: Text-aware skills sub-check in `rankPool`

**Files:**
- Modify: `server/src/matching/score.js`
- Test: `server/src/matching/score.test.js`

**Interfaces:**
- `rankPool(jobs, profile)` signature and return shape unchanged. Job rows now may carry `description` (string | null); absent/`null` is treated as empty.

- [ ] **Step 1: Failing tests** — add to `score.test.js` (extend the `job()` factory with `description: ''` if not present):

```js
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
```

- [ ] **Step 2: Verify they fail**

Run: `npx vitest run server/src/matching/score.test.js`
Expected: FAIL — text-mention tests get `No profile signals matched` (or wrong order).

- [ ] **Step 3: Implement in `score.js`**

1. Next to the existing `uniqueSkills`, compile one escaped boundary matcher per profile skill (once per `rankPool` call, after `skills` is computed):

```js
// 'java' must not match 'javascript'; 'c#' must match 'C# .NET'. Terms are
// lowercased already, so the haystack is lowercased too.
const skillMatchers = skills.map((skill) => new RegExp(
  `(^|[^a-z0-9])${skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`));
```

2. Inside the per-job map, replace the skills block's match expression:

```js
const listed = new Set(uniqueSkills(job.skills));
// Employers often leave structured skills generic and name the stack in the
// description/requirements. ponytail: tags stay out (highlights, not skills).
const haystack = normalize([job.title, job.description, job.requirements].join(' ')).toLowerCase();
const matched = skills.filter((skill, i) => listed.has(skill) || skillMatchers[i].test(haystack)).length;
```

Keep the weight, `points += WEIGHTS.skills * (matched / skills.length)`, and the `Skills match X of Y` clause unchanged.

- [ ] **Step 4: Verify green**

Run: `npx vitest run server/src/matching/score.test.js server/src/matching/matchCache.test.js`
Expected: PASS — all new + pre-existing (including “does not score posting tags as skills”).

- [ ] **Step 5: Commit**

```bash
git add server/src/matching/score.js server/src/matching/score.test.js
git commit -m "Match profile skills against job text, not just the skills list"
```

### Task 2: Ranked pool selects and strips `description`

**Files:**
- Modify: `server/src/routes/jobs.js` (ranked branch, ~lines 210-235)
- Test: `server/src/routes/jobs.ranked.test.js`

**Interfaces:**
- Consumes: Task 1's text-aware `rankPool`.
- Produces: unchanged `GET /jobs?ranked=1` envelope/row shape; `description` selected for scoring and deleted before `embed` is returned.

- [ ] **Step 1: Failing assertions** — in `jobs.ranked.test.js`, extend the existing ranked happy-path test: pool SQL must contain `j.description`, and every response row must not have `description` (same loop that checks `requirements`). Also add a fixture where the matching job's skill appears only in its `requirements` text (structured skills generic) and assert it still ranks first — this pins the route → scorer wiring.

- [ ] **Step 2: Verify fail**

Run: `npx vitest run server/src/routes/jobs.ranked.test.js`
Expected: FAIL on the SQL/description assertions (scoring fixture may already pass via Task 1 once pool rows carry description — hence the SQL assertion).

- [ ] **Step 3: Implement**

In the ranked pool query add `j.description` after `j.requirements`; in the strip step add `delete job.description;` next to `delete job.requirements;` (comment: both fed the scorer only).

- [ ] **Step 4: Verify green incl. AI fallback**

Run: `npx vitest run server/src/routes/ server/src/__tests__/ server/src/routes/aiMatch.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/jobs.js server/src/routes/jobs.ranked.test.js
git commit -m "Feed job descriptions to ranked skill matching"
```

### Task 3: Docs amendment (architect)

- [ ] Append Amendment 2026-12-04 to `docs/arch/adr-069-profile-ranked-browse.md` (real-data rationale, text matching rule, tags still excluded) and update the `ranked=1` sentence in `docs/arch/rework/02-api-contract.md` (skills signal counts structured skills or title/description/requirements text; ranked mode strips `description` too).
- [ ] Commit with the docs.

### Final verification

- [ ] `npm test` green; `npm run lint` clean.
- [ ] Not pushed/deployed by this plan — deploying is a separate, explicit decision.
