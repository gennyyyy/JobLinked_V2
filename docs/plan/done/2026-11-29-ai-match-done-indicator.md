# AI matching: unmistakable done indicator

Date: 2026-11-29
Status: Approved by user (Browse Jobs → AI tab; status strip above results)
Owner: frontend agent

## Confirmed brief

A job seeker types a preference in Browse Jobs → AI and clicks **Match jobs**.
Today the only feedback is a disabled button, a silent reorder, and two tiny grey
lines reading `AI-assisted ranking active` / `Skills-based ranking`. It is not
clear that the request ran at all — and when the provider is absent the
`deterministic` fallback looks identical to the idle state.

Replace both grey lines with **one status strip above the results list**, reusing
the existing `Flash` banner:

| State | Strip |
|---|---|
| Request in flight (submit, filter change, page change) | spinner + `Matching your preferences…` |
| Done, `ranking.mode === 'ai'` | teal check + `AI matching complete — ranked N jobs.` |
| Done, `ranking.mode === 'deterministic'` | amber warning + `AI assistance is unavailable — showing skills-based ranking.` |
| `matchNotice` (401 / 403 / request error) | amber warning + the existing notice text |
| No prompt, or no candidates | nothing |

The **Match jobs** button reads `Matching…` and stays disabled while a request is
in flight. The sidebar keeps only **Turn off**.

No API, schema, or server change: `mode` is already in the `POST /api/ai/job-match`
response.

## How

### 1. `src/shared/content/matching.js`

- Keep `MATCHING_NAME`, `MATCHING_NOTICE`, `DIALOG_AI_NOTICE`, `MATCH_UNAVAILABLE`,
  `MATCH_LOGIN_REQUIRED`, `MATCH_SEEKER_ONLY` unchanged.
- Add:
  - `export const MATCH_RUNNING = 'Matching your preferences…'`
  - `export const MATCH_BUTTON_BUSY = 'Matching…'`
  - `export const matchDoneLabel = (count) => \`AI matching complete — ranked ${count} ${count === 1 ? 'job' : 'jobs'}.\``
- Delete `MODE_AI`, `MODE_STANDARD`, `matchModeLabel` — no consumer remains.

### 2. `src/shared/components/Flash.jsx`

Add one `pending` variant, same tone as `info`, with a spinning loader:

```js
pending: { role: "status", tone: "border-primary/10 bg-blue-soft text-navy", Icon: Loader2, spin: true },
```

Render the icon class as `cn("size-4 shrink-0", spin && "animate-spin")`; every
other variant is unchanged. (Import `Loader2` from `lucide-react`.)

### 3. `src/shared/components/JobsBrowser.jsx`

- Import `Flash` from `./Flash`; import `MATCH_RUNNING`, `MATCH_BUTTON_BUSY`,
  `matchDoneLabel` from `@/shared/content/matching`; drop `matchModeLabel`.
- Set `matchBusy` when the ranking effect dispatches a request, so automatic
  re-ranks (filter/page change) show pending too. The hooks lint rule forbids a
  synchronous `setState` in an effect body — use the existing deferred pattern in
  this file:
  ```js
  Promise.resolve().then(() => {
    if (seq === matchSeq.current) setMatchBusy(true)
  })
  ```
  before calling `matchJobs(...)`. The existing `.finally` already clears it.
- Derive one feedback object (above the results render):
  ```js
  const matchFeedback = !isJobSeeker || !matchingPrompt ? null
    : matchNotice ? { variant: 'warning', text: matchNotice }
    : matchBusy || (!ranking && candidates.length > 0) ? { variant: 'pending', text: MATCH_RUNNING }
    : !ranking ? null
    : ranking.mode === 'ai' ? { variant: 'success', text: matchDoneLabel(candidates.length) }
    : { variant: 'warning', text: MATCH_UNAVAILABLE }
  ```
- Render it directly above the `{count} …` line, replacing both current status
  paragraphs (`isJobSeeker && matchingPrompt` and `matchNotice`):
  ```jsx
  {matchFeedback && (
    <Flash variant={matchFeedback.variant} className="mb-4">{matchFeedback.text}</Flash>
  )}
  ```
- Sidebar, inside the AI form: delete the `<p role="status">…matchModeLabel…</p>`
  and keep the bordered row with only the **Turn off** button, right-aligned.
- Button: `{matchBusy ? MATCH_BUTTON_BUSY : 'Match jobs'}` with the existing
  `disabled={!aiDraft.trim() || matchBusy}`.

**Preserve** the uncommitted change already in the worktree that removes the
`Send` icon from the Match jobs button (another agent's work) — do not restore it.

### 4. Tests

`src/shared/content/__tests__/matching.copy.test.js`
- Drop `MODE_AI`, `MODE_STANDARD`, `matchModeLabel` imports and assertions.
- Assert the new strings verbatim:
  - `MATCH_RUNNING === 'Matching your preferences…'`
  - `MATCH_BUTTON_BUSY === 'Matching…'`
  - `matchDoneLabel(1) === 'AI matching complete — ranked 1 job.'`
  - `matchDoneLabel(15) === 'AI matching complete — ranked 15 jobs.'`
- Add `'AI-assisted ranking active'` to `RETIRED` so the old label cannot return.

`src/features/job-seeker/__tests__/OpportunityList.matching.test.jsx`
- Success test: exactly one `AI matching complete — ranked 3 jobs.` (3 candidates),
  never `AI-assisted ranking active`.
- Deterministic test: one fallback notice (`MATCH_UNAVAILABLE`), no done text.
- Login/seeker/error tests: notices still render (now via `Flash`).
- Search-tab test: assert the done strip disappears with the prompt.
- Add a pending test: use the existing `deferred()` helper, assert
  `Matching your preferences…` and button name `Matching…` while unresolved,
  then resolve and assert the done strip.

Do not change `JobsBrowser.test.jsx` or `Jobs.loading.test.jsx` expectations
beyond what the new copy forces.

## Done when

- Submitting a prompt shows the pending strip, then the teal completion strip with
  the ranked count; with no provider configured the amber fallback strip is
  unmistakable.
- No `AI-assisted ranking active` / `Skills-based ranking` mode line appears twice
  or anywhere in `src`.
- `npx vitest run src/features/job-seeker/__tests__/OpportunityList.matching.test.jsx src/shared/content/__tests__/matching.copy.test.js src/shared/components/__tests__/JobsBrowser.test.jsx src/features/job-seeker/__tests__/Jobs.loading.test.jsx` passes.
- `npm test -- --run` passes (report any pre-existing unrelated failures with
  evidence).
- `npm run lint` is clean.

## Out of scope

- The floating `HelpChat` assistant and its briefs.
- Server ranking, cache, limiter, or the `{mode, ranking, reasons}` contract.
- Job-card match reasons, pagination, saved jobs.
- Any database change.

## Verification (2026-11-29)

- Targeted: `npx vitest run .../OpportunityList.matching.test.jsx .../matching.copy.test.js .../JobsBrowser.test.jsx .../Jobs.loading.test.jsx` → 4 files, 45 tests passed.
- Full: `npm test -- --run` → 282 files passed, 1 skipped; 2013 tests passed, 7 skipped.
- `npm run lint` → clean.
- Diff review confirmed: one `Flash` strip, pending/success/warning states, the
  old mode lines removed, and the other agent's uncommitted `Send`-icon removal
  preserved.
