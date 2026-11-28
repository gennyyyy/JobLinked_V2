# Animation Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a phased motion layer to portal chrome — sidebar buttons, header, badges, toasts, entrances, route transitions — using only existing native-CSS tooling.

**Architecture:** Reuse what exists: `tw-animate-css` utilities (already used by the UI primitives), Tailwind v4 transition classes, the global `prefers-reduced-motion` reset in `src/index.css`, and React Router 7's `viewTransition` prop for the View Transitions API. One ADR (064) amends ADR-045's "portals stay static" line. No new dependencies, no JS animation runtime, transform/opacity only.

**Tech Stack:** Tailwind CSS v4 + `tw-animate-css@1.4` (installed), React Router 7 `viewTransition`, CSS only.

**Spec:** `docs/arch/adr-064-portal-motion-system.md` (Proposed — implement only after sign-off flips it to Accepted) + governing ADR-045, ADR-051.

## Global Constraints

- Native CSS + installed `tw-animate-css` only; **no new dependencies** (ADR-045/051 rejection stands).
- Animate only `transform` and `opacity`. Durations: 120–200 ms feedback, ≤250 ms entrances. No `will-change`.
- No per-component reduced-motion code — the global reset in `src/index.css` (`prefers-reduced-motion: reduce`, ~line 814) already kills all transitions/animations.
- Do not touch: letter-reveal CSS, scroll-fade utilities, parallax markers, `.job-card`, UI primitives' existing transitions (button/dialog/dropdown/sheet/tabs/switch), public-site motion.
- No database, API, server, or state-management changes. No schema changes.
- Before editing any file, grep its tests for exact className assertions; jsdom ignores CSS animations, so only string assertions can break.
- Every task: run the touched component's test file, then `npm test` and `npm run lint`, then commit.
- Commits: short imperative subjects (`Add sidebar nav motion`).

## Component List (the deliverable list — what gets animated)

**Tier 1 — Micro-feedback (P1)**

| # | Component | File | Current state | Animation to add |
|---|-----------|------|---------------|------------------|
| 1 | Sidebar nav links (all 3 portals) | `src/shared/components/TopNavLayout.jsx:190-223` | `transition-colors hover:bg-muted` only | Icon nudges right 2px on hover (`group/nav` + `group-hover/nav:translate-x-0.5`); active pill pops in (`data-active:animate-in fade-in zoom-in-[0.98] duration-150` — project has a `data-active` custom variant); badge count pops on change (`key={badge}` + `animate-in zoom-in-50 fade-in duration-150`) |
| 2 | Sidebar account block | `src/shared/components/SidebarAccount.jsx` | `transition-colors` on link + logout | Avatar scales 105% on link hover (`group` + `group-hover:scale-105 transition-transform`); logout button press feedback already via Button primitive |
| 3 | Header search buttons + search overlay | `src/shared/components/TopNavLayout.jsx:252-271` + search panel below | static | Search field hover border tint (`hover:border-input/80 transition-colors`); overlay/results panel entrance (`animate-in fade-in slide-in-from-top-2 duration-150`) |
| 4 | Flash toasts | `src/shared/components/Flash.jsx` | no animation (grep: zero transition classes) | Entrance `animate-in fade-in slide-in-from-top-2 duration-150`. Exit: skip (unmount is instant — ponytail note) |
| 5 | Stat cards (3 portal dashboards) | `src/features/super-admin/Dashboard.jsx`, `src/features/employer/Dashboard.jsx`, job-seeker dashboard | static containers | Shared `@utility lift-card` in `src/index.css` (hover `translateY(-2px)` + `shadow-surface` → deeper shadow, `transition` 150 ms); apply to stat-card containers |
| 6 | JobCard container | `src/shared/components/JobCard.jsx` | internals animated; verify container | Verify/apply existing `.job-card` hover-lift class to the card container |

**Tier 2 — One-shot entrances (P2)**

| # | Component | File | Current state | Animation to add |
|---|-----------|------|---------------|------------------|
| 7 | Portal page content (all pages via one edit) | `src/shared/components/TopNavLayout.jsx` `<main>` (below line 280) | instant swap | `key={pathname}` on `<main>` + `animate-in fade-in slide-in-from-bottom-2 duration-200` — every portal page inherits a 200 ms fade-rise, zero per-feature edits |
| 8 | Empty states | `src/components/ui/empty.jsx` | static | Root gets `animate-in fade-in duration-200` once on mount |
| 9 | Application timeline | `src/shared/components/ApplicationTimeline.jsx` | static | Container `animate-in fade-in duration-200` only — no per-dot stagger (skip) |

**Tier 3 — Route transitions (P3)**

| # | Component | File | Current state | Animation to add |
|---|-----------|------|---------------|------------------|
| 10 | Portal route changes | `src/shared/components/TopNavLayout.jsx` NavLinks (sidebar), feature `Link`s to portal routes | instant swap | Add `viewTransition` prop to sidebar NavLinks; CSS cross-fade default in `src/index.css` (`::view-transition-old(root)/::view-transition-new(root)` 120 ms). Firefox = instant swap (accepted fallback) |

**Explicitly NOT animated (decided, do not add):**

- Sliding active-indicator between sidebar items (needs measured layout animation — ADR-064 Rejected; revisit only if pop-in feels cheap)
- NotificationBell bell-shake (badge pop only; its dropdown entrance already exists at line 138)
- Count-up numbers, table-row stagger, list add/remove exit animations, hover tilt/3D, scroll-triggered portal entrances (headings already covered by ADR-051 letter reveal)
- Public site, UI primitives, skeletons, charts (recharts animates itself) — already done
- Auth screens — verify existing `.hero-enter` still applies; no new work

## Tasks

### Task 1: Flip ADR-064 to Accepted (gate)

- [ ] Confirm with the human partner that ADR-064 + this plan capture what they want.
- [ ] Edit `docs/arch/adr-064-portal-motion-system.md` Status → `Accepted (signed off <date>)`.
- [ ] Commit: `docs: accept ADR-064 portal motion system`.

No implementation may start before this task is done.

### Task 2: Tier 1 — sidebar nav micro-feedback

**Files:**
- Modify: `src/shared/components/TopNavLayout.jsx:190-223` (NavLink block), lines 252-271 (search buttons), search-results panel container
- Test: existing `src/shared/components/__tests__/` — grep for TopNavLayout/SidebarAccount test assertions first

**Interfaces:**
- Produces: `group/nav` class name on NavLink root; icon uses `group-hover/nav:translate-x-0.5 transition-transform`; badge wrapper uses `key={badge}` and `animate-in zoom-in-50 fade-in duration-150`. Later tasks rely on nothing from this task.

- [ ] **Step 1: Grep** `src/shared/components/__tests__` and feature `__tests__` for `transition-colors hover:bg-muted` / className assertions tied to the NavLink block. If any test asserts the exact class string, update it in the same task.
- [ ] **Step 2: Edit** the NavLink className: add `group/nav`, add `data-active:animate-in data-active:fade-in-0 data-active:duration-150` on the active pill styling (active state already conditionally applies `bg-blue-soft font-medium text-primary`), add `transition-transform group-hover/nav:translate-x-0.5` to the `<Icon>`, add `key={badge}` + `animate-in zoom-in-50 fade-in duration-150` to the badge `<span>` (only renders when `badge > 0`, so key-replay fires on unread change).
- [ ] **Step 3: Edit** the workspace search button (`TopNavLayout.jsx:265`): add `transition-colors hover:border-input hover:bg-muted`.
- [ ] **Step 4: Edit** the search-results panel container (locate `searchOpen` render below line 280): add `animate-in fade-in slide-in-from-top-2 duration-150`.
- [ ] **Step 5: Run** `npm test -- src/shared/components` → all PASS; `npm run lint` → clean.
- [ ] **Step 6: Commit** `Add sidebar nav and search motion`.

### Task 3: Tier 1 — SidebarAccount, Flash, stat-card lift

**Files:**
- Modify: `src/shared/components/SidebarAccount.jsx` (avatar hover), `src/shared/components/Flash.jsx` (toast entrance), `src/index.css` (new `@utility lift-card`), `src/features/super-admin/Dashboard.jsx`, `src/features/employer/Dashboard.jsx`, job-seeker dashboard file (locate stat-card containers), `src/shared/components/JobCard.jsx` (verify container has `.job-card`)

**Interfaces:**
- Produces: `lift-card` utility in `src/index.css` — hover lift (`-translate-y-0.5`, deeper `box-shadow`, `transition` 150 ms). Job-seeker Dashboard and any later card may consume it.

- [ ] **Step 1: Grep** tests for SidebarAccount/Flash/Dashboard className assertions.
- [ ] **Step 2: Edit** `SidebarAccount.jsx`: wrap profile Link content in `group`, avatar `<span>` gets `transition-transform group-hover:scale-105`.
- [ ] **Step 3: Edit** `Flash.jsx`: toast root gets `animate-in fade-in slide-in-from-top-2 duration-150`.
- [ ] **Step 4: Add** `@utility lift-card` to `src/index.css` (hover `-translate-y-0.5`, `transition: transform .15s, box-shadow .15s`, deeper shadow on hover) and apply to the stat-card containers in the three portal dashboards.
- [ ] **Step 5: Verify** `JobCard.jsx` root container uses `.job-card`; add it if missing (class already exists in `src/index.css:764`).
- [ ] **Step 6: Run** `npm test -- src/shared/components src/features` (affected files) → PASS; `npm run lint` → clean.
- [ ] **Step 7: Commit** `Add card lift, toast entrance, avatar hover`.

### Task 4: Tier 2 — portal page entrance + empty states + timeline

**Files:**
- Modify: `src/shared/components/TopNavLayout.jsx` (`<main>`), `src/components/ui/empty.jsx`, `src/shared/components/ApplicationTimeline.jsx`

**Interfaces:**
- Produces: nothing consumed downstream; pure presentation classes.

- [ ] **Step 1: Grep** tests asserting on `<main>` / empty.jsx root classes.
- [ ] **Step 2: Edit** TopNavLayout: `key={pathname}` + `animate-in fade-in slide-in-from-bottom-2 duration-200` on the content `<main>` so every portal page fades-rises once per navigation. Keep the existing `transition-[margin]` on the outer wrapper untouched.
- [ ] **Step 3: Edit** `empty.jsx` root: `animate-in fade-in duration-200`.
- [ ] **Step 4: Edit** `ApplicationTimeline.jsx` container: `animate-in fade-in duration-200`. No per-dot stagger.
- [ ] **Step 5: Run** `npm test` (full — page-entrance touches every portal page render) → PASS; `npm run lint` → clean. Pay attention to `src/features/super-admin/__tests__/UserManagement.*.test.jsx` (heaviest portal suite).
- [ ] **Step 6: Commit** `Add one-shot page and empty-state entrances`.

### Task 5: Tier 3 — View Transitions on portal routes

**Files:**
- Modify: `src/shared/components/TopNavLayout.jsx` (sidebar NavLinks — add `viewTransition` prop), `src/index.css` (root cross-fade)

**Interfaces:**
- Produces: nothing consumed downstream.

- [ ] **Step 1: Add** `viewTransition` to the sidebar `NavLink`s in `TopNavLayout.jsx` (React Router 7 prop; no-op in browsers without the API).
- [ ] **Step 2: Add** to `src/index.css`: `::view-transition-old(root), ::view-transition-new(root) { animation-duration: 120ms; }` — default cross-fade, shorter than the default 250 ms.
- [ ] **Step 3: Run** `npm test` → PASS (jsdom has no View Transitions API; prop is inert in tests); `npm run lint` → clean.
- [ ] **Step 4: Commit** `Add view transitions to portal navigation`.

### Task 6: Verification pass

- [ ] Run `npm test` and `npm run lint` — full green.
- [ ] Start/reuse the dev server (probe port first per repo convention; API on 4000): click through one page per portal — sidebar hover/active/badge, toast, empty state, page entrance, route transition.
- [ ] Verify reduced motion: enable OS-level `prefers-reduced-motion`, confirm all new motion is disabled (global reset covers it) and content is fully visible.
- [ ] Commit any stragglers; report files changed.

## Review Focus

The five inputs most likely to bite a person using this software:

1. **`prefers-reduced-motion` users** — the global reset must still win over every new class (it uses `!important`); expected: static UI, fully visible. Test: manual check in Task 6, plus keep the reset block untouched (no task may edit it).
2. **Interrupted page entrance** (rapid nav clicks while `key={pathname}` remounts `<main>`) — `animate-in` with `animation-fill-mode: both` must never leave content invisible if the animation is cut short; ≤200 ms keeps the window trivial. Test: existing UserManagement suite (re-mounts content repeatedly) passing in Task 4 Step 5.
3. **Badge change while dropdown open** — `key={badge}` remounts only the badge span; must not close the NotificationBell dropdown or steal focus. Test: NotificationBell suites still pass in Task 2 Step 5.
4. **Firefox / no View Transitions support** — `viewTransition` prop must be inert (React Router guarantees it), instant swap, no blank frame, no console error. Test: Task 5 Step 3 suite green; manual smoke optional.
5. **Focus visibility after motion** — no task may alter `:focus-visible` outlines or remove focus styles; entrance animations on interactive containers must not obscure the focused element. Test: axe-based suites (`*.a11y.test.jsx`, `Login.mfa.test.jsx`) green in every task's test run.

## Handoff

After sign-off, dispatch `frontend` agent with this plan path. One task per dispatch, in order. Verification before "done": tests run and output seen.
