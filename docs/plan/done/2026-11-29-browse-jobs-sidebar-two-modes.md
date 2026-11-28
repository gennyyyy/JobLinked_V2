# Browse Jobs sidebar: two modes, AI modal removed

Confirmed with user 2026-11-29.

## What

The Browse Jobs sidebar (`JobsBrowser`) gets a two-mode design so it is always
obvious whether results are AI-ranked:

- **Search mode** (default): the existing search input + filters, as today.
- **AI mode**: the AI preference textarea + send button render inline in the
  sidebar (no modal), with the existing provider notice, and the filters below.

The AI Dialog/modal is removed entirely.

## How

- `src/shared/components/JobsBrowser.jsx`
  - Add `aiMode` boolean state (`false` default).
  - Replace the current search-input + compact AI button row with a segmented
    2-button toggle: "Search" / "AI" (`aria-pressed` on each).
  - Search tab renders the existing `SearchInput`.
  - AI tab renders inline: `Textarea` (maxLength 500) + "Match jobs" submit
    button, the `DIALOG_AI_NOTICE` provider disclosure, and — when a prompt is
    active — the mode status + a "Turn off" button. Reuse the existing
    `applyMatching()` flow untouched (nonce/race guards, busy state,
    `MATCH_UNAVAILABLE` fallback).
  - Switching AI → Search while a prompt is active calls `applyMatching('')`
    so AI ranking clears immediately.
  - Filters render below the toggle in both modes, unchanged.
  - Keep the results-side `matchModeLabel` status line as secondary confirmation.
- `src/shared/components/PreferenceMatching.jsx` — delete (modal trigger and
  dialog both replaced; its non-compact variant was already unused).
- `src/features/job-seeker/__tests__/PreferenceMatching.ai.test.jsx` — delete
  (tests the removed dialog copy).
- `src/features/job-seeker/__tests__/OpportunityList.matching.test.jsx` —
  update to drive AI through the new AI tab instead of the modal; keep the
  existing coverage (AI ranking active, refining does not re-send the request,
  unavailable fallback) and add: switching to the Search tab clears AI ranking.

## Done when

- The sidebar toggle switches between Search and AI input without opening any
  dialog; no `PreferenceMatching`/Dialog import remains in the browse flow.
- Switching to Search mode clears an active AI ranking immediately.
- `npm test` and `npm run lint` pass.

## Out of scope

- Saved jobs variant (no sidebar) and its search.
- API, ranking algorithm, `matchJobs` service, and `matching` content strings.
- Any visual redesign of job cards, filters, or the pager.
