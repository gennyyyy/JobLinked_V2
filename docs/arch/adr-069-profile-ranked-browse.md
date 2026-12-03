# ADR-069: Profile-ranked Browse Jobs

**Status:** Accepted
**Date:** 2026-12-03

## Context

Browse Jobs (`GET /api/jobs`, rendered by `src/shared/components/JobsBrowser.jsx`) is newest-first (`order=created_at.desc`) and ignores who is looking at it. A logged-in job-seeker with a filled profile — skills, education records, field, barangay, preferred position — still sees an undifferentiated list, while the AI-match tab is the only place their profile affects ordering.

A deterministic ranker already exists: `server/src/matching/score.js` `rankPool(jobs, profile)` scores skills overlap, same barangay, preferred-position title match, and recency with renormalizing weights (a signal the profile lacks drops out, so sparse profiles still order by recency) and explainable reasons. It is used today as the AI-match fallback. Education — the profile data the PESO audience most often has beyond skills — is not scored.

The ask: the **normal** Browse Jobs page should order results by how well each job matches the seeker's profile, skills and education included, without changing the AI-match experience or any other consumer of the list endpoint.

## Decision

1. **Ranking is an opt-in list parameter, not an auth-based side effect.** `GET /api/jobs?ranked=1` is accepted only from an authenticated `job-seeker` (anonymous or other roles get `400`), so the super-admin ledger, employer lists, public bulletin, seeker Dashboard widget, and Saved jobs keep their current order without each having to opt out. The response envelope (`{ jobs, total, page, pageSize }`) and row shape are unchanged; `order` is ignored on the ranked branch.
2. **One ranker, extended — not a second scoring system.** `rankPool` gains an education signal: (a) the seeker's profile `field` matches the job's `field` (both are the controlled `job_field` vocabulary), and (b) the seeker's highest education level meets the job's optional `Education:` line in `requirements` (parsed the same way the `Experience:` line already is). Weights become skills `0.55`, education `0.3`, barangay `0.2`, preferred position `0.1`, recency `0.15`; the existing renormalization keeps sparse profiles sane. The AI-match fallback shares the ranker and simply passes no education data, so its behavior is unchanged.
3. **The server ranks the filtered pool, then paginates the ranked order.** The ranked branch runs the same WHERE and count as the unranked list, fetches the filtered pool capped at 3,000 rows (`RANK_POOL_CAP`, same bound as the AI-match candidate cap), ranks it, and slices the requested page. Pages therefore never disagree with `total`, and page 2 is the next-ranked slice — not a re-rank of page 2 alone.
4. **No schema change.** The education requirement stays a convention line inside `requirements`; education levels stay the seeded `education_level` values. The ordinal ladders are hardcoded mirrors of the two existing vocabularies.
5. **Silent reorder.** Browse mode does not render match reasons or a sort toggle; the determinism and reasons remain available to the AI-match path, which already renders them.

**Known ceilings (marked in code):**
- `College Graduate` and `College Level` both map to rank 5: education rows carry no graduate/attainment flag. Upgrade if attainment status is ever recorded.
- Free-text education-row `field` ("BS Information Technology") and `education_summary` are ignored as unreliable; only the controlled profile `field` participates. Upgrade path: token overlap once profiles are rich enough to matter.
- Ranking happens in JS over at most 3,000 rows per view. If the published pool outgrows that, move scoring into SQL or paginate the pool itself.

## Consequences

- Logged-in seekers see best-match-first on Browse Jobs with zero UI change; filters, search, and paging still work exactly as before, and `total` stays the true filtered count.
- Every other `GET /jobs` consumer is byte-for-byte unaffected: they never send `ranked=1`, and the param is rejected for non-seekers.
- The AI-match fallback inherits the education signal for free — identical behavior today because its profile query does not fetch education, one profile-column addition away from parity if wanted.
- Ranked views pay one pool-sized read (bounded 3,000 rows, card columns plus `requirements`) instead of a page-sized read; `requirements` is stripped before the response, so ADR-065's no-text-blob payload rule still holds.
- A seeker with an empty profile gets recency ordering — the same list as everyone else, not an error or an empty screen.
- The ranking signal set stays explainable and testable: pure function, no clock read, deterministic tie-break by id, unit-tested ladders.

## Amendment 2026-12-04: skills match job text, not just the structured list

**Context.** Real data exposed a gap: employers leave structured `skills` generic (`Communication`, `Teamwork`, `Computer Literacy`) and name the actual stack in the title/description/requirements (`JavaScript and SQL`, `HTML, CSS, and JavaScript`). A seeker whose profile lists `c# / python / javascript` therefore scored zero skill overlap on every posting; ranking collapsed to education field/barangay/recency and sales-retail postings surfaced first — visibly "unaligned" to the seeker.

**Decision.** The skills signal counts a profile skill as matched when the normalized, lowercased skill appears in the job's structured `skills` (exact, unchanged) **or** in its `title` + `description` + `requirements` text using a per-skill escaped, word-boundary regex (`java` must not match `javascript`; `c#` matches `C# .NET`). Matching stays case-insensitive and deduped. The ranked pool additionally selects `j.description` for scoring and strips it from rows, exactly like `requirements`. Posting `tags` remain excluded — still "highlights, not skills."

**Consequences.** Programming and other stack-specific profiles now get real skill credit; generic skills (`Communication`) match broadly, which is directionally correct and, for profiles made only of generic skills, matches every job uniformly so recency still decides. The shared AI-match fallback inherits richer deterministic ordering (its tests stay green). The ranked view reads one extra text column for at most 3,000 rows; the payload contract is unchanged. Ceiling: substring-boundary matching, no synonyms/stemming (`developer` ≠ `development`) — add a skill alias map if the vocabulary demands it.
