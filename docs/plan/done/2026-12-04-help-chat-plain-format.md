# Help Chat Plain-Text Replies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Assistant replies in the help chat render as readable plain text — no raw `*`, `**`, `#`, or backtick markers — with line breaks preserved.

**Architecture:** Two-part fix, no new dependencies. (1) Root cause: the AI provider defaults to markdown, so each role brief gains one plain-text formatting instruction. (2) Guarantee: `HelpChat` strips leftover markdown markers from assistant replies and preserves line breaks (`whitespace-pre-line`), since LLM obedience is never 100%. User messages stay verbatim.

**Tech Stack:** React 19 + JSX (no TypeScript), Tailwind v4, Express, Vitest + Testing Library.

**Spec:** Bounded fix; no new spec. Context docs: `docs/arch/rework/07-ai-help-chat.md`, `docs/superpowers/specs/2026-11-05-ai-job-matching-and-help-design.md` §5.

## Global Constraints

- JavaScript/JSX only; no TypeScript. Follow nearby code style.
- No new dependencies (no `react-markdown`, no `marked`).
- API contract unchanged: `POST /api/ai/help` → `{ reply: string }`; reply stays raw server-side (strip is a display concern).
- User-typed messages render verbatim — never stripped.
- No `dangerouslySetInnerHTML`; stripped content renders as React text nodes (auto-escaped).
- No DB/schema changes.
- Run tests: root `npm test`; server `npm --prefix server test`; finish with `npm run lint`.

## Review Focus

1. Reply that is entirely a bulleted list (`* item` / `- item` lines) → markers removed, every line kept, no leading spaces. Pinned by Task 2 test 1.
2. Numbered steps (`1.`, `2.`) → untouched, one per line. Pinned by Task 2 test 1.
3. Stray asterisk in prose (`5 * 10`) → deliberately stripped too (known ceiling). Pinned by Task 2 test 2 and the `ponytail:` comment.
4. Error/failure paths (502/503/429 fallbacks, greeting, privacy notice) → untouched; existing tests in `HelpChat.test.jsx` already pin them, expect no regressions.

---

### Task 1: Plain-text formatting instruction in the role briefs (server)

**Files:**
- Modify: `server/src/ai/briefs.js`
- Modify: `server/src/ai/briefs.test.js`

**Interfaces:**
- Consumes: nothing (pure string constants).
- Produces: `BRIEFS` map with the added paragraph in all three briefs; Task 2's client strip depends on this instruction only behaviorally, not by import.

- [ ] **Step 1: Update the three briefs in `server/src/ai/briefs.js`**

Insert this exact paragraph as its own paragraph in each of the three brief strings, immediately before the final paragraph that begins `Answer only questions about`:

```
Format every reply as plain text: short numbered steps (1., 2., 3.) or short sentences. Never use markdown — no asterisks, bold, italics, headings, bullet dashes, or code backticks.
```

- [ ] **Step 2: Mirror the paragraph into the three pinned copies in `server/src/ai/briefs.test.js`**

The test compares briefs with `toBe` against pinned constants (`JOB_SEEKER_BRIEF`, `EMPLOYER_BRIEF`, `SUPER_ADMIN_BRIEF`). Insert the same paragraph at the same position in all three constants.

- [ ] **Step 3: Run server tests**

Run: `npm --prefix server test`
Expected: PASS — briefs tests compare equal copies; all other suites unaffected.

- [ ] **Step 4: Commit**

```bash
git add server/src/ai/briefs.js server/src/ai/briefs.test.js
git commit -m "Ask help AI for plain-text replies"
```

### Task 2: Strip leftover markers and preserve line breaks (client)

**Files:**
- Modify: `src/shared/components/HelpChat.jsx`
- Modify: `src/shared/components/__tests__/HelpChat.test.jsx`

**Interfaces:**
- Consumes: `askHelp(messages)` from `src/shared/services/ai.js` (unchanged); `{ reply }` from the mocked service in tests.
- Produces: local helper only — nothing new exported. Assistant messages in state hold already-stripped text.

- [ ] **Step 1: Write the two failing tests in `src/shared/components/__tests__/HelpChat.test.jsx`**

Append inside the `describe('HelpChat', ...)` block:

```js
it('renders the assistant reply as plain text without markdown markers', async () => {
  askHelp.mockResolvedValue({
    reply: '**Apply** from Browse Jobs:\n## Steps\n1. Open a posting\n* Click `Apply`\n',
  })
  render(<HelpChat />)
  await open()
  await ask('How do I apply?')

  const bubble = await screen.findByText(/Click Apply/)
  expect(bubble).toHaveClass('whitespace-pre-line')
  expect(bubble.textContent).toContain('1. Open a posting')
  expect(bubble.textContent).not.toMatch(/[*#`]/)
})

it('strips stray asterisks in prose too (known ceiling)', async () => {
  askHelp.mockResolvedValue({ reply: 'Bonus is 5 * 10 points' })
  render(<HelpChat />)
  await open()
  await ask('How do I apply?')

  const bubble = await screen.findByText(/points/)
  expect(bubble.textContent).toBe('Bonus is 5 10 points')
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/shared/components/__tests__/HelpChat.test.jsx`
Expected: FAIL — first test: bubble lacks `whitespace-pre-line` and text still contains `*`/`##`/backticks; second test: text still `Bonus is 5 * 10 points`.

- [ ] **Step 3: Implement in `src/shared/components/HelpChat.jsx`**

Add the helper near the other module constants (above the component), and apply it at the single call site where an assistant reply enters state:

```js
// Light marker cleanup, not a markdown parser: the server brief now asks for
// plain text; this only removes the asterisks, hashes, backticks, and bullet
// dashes the model still emits sometimes. ponytail: regex strip — swap for a
// real renderer if replies ever need links or true formatting.
function stripMarkdown(text) {
  return text
    .replace(/[*#`]+/g, '')
    .replace(/^\s*[-+]\s+/gm, '')
    .replace(/^[ \t]+/gm, '');
}
```

In `send()`, change the assistant append:

```js
setMessages((m) => [...m, { role: "assistant", content: stripMarkdown(reply) }]);
```

In the transcript map (line ~128), add `whitespace-pre-line` to the assistant branch only:

```jsx
${m.role === "user" ? "bg-primary text-primary-foreground" : "border bg-muted text-muted-foreground whitespace-pre-line"}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/shared/components/__tests__/HelpChat.test.jsx`
Expected: PASS — all existing tests (error paths, focus, scroll-lock) still green, two new tests green.

- [ ] **Step 5: Run the full root suite and lint**

Run: `npm test && npm run lint`
Expected: PASS, no lint errors.

- [ ] **Step 6: Commit**

```bash
git add src/shared/components/HelpChat.jsx src/shared/components/__tests__/HelpChat.test.jsx
git commit -m "Strip markdown markers from help chat replies"
```
