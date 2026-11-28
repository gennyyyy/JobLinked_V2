# ADR-064: Portal motion system — micro-interactions, one-shot entrances, route transitions

**Status:** Proposed (pending sign-off 2026-11-29)
**Date:** 2026-11-29
**Owner:** Lead Architect

## Context

ADR-045 scoped app motion to the public marketing surface ("portals stay static")
and mandated native CSS, compositor-only properties, no animation JS libraries
(framer-motion/GSAP rejected). ADR-051 later made one-shot letter-reveal headings
system-wide, amending ADR-045's portals-static line for headings only. Meanwhile
the UI primitives (`src/components/ui/`) already carry interaction motion via
`tw-animate-css`: Button press feedback (`active:translate-y-px`), Dialog /
AlertDialog / DropdownMenu / Sheet open-close transitions, Switch, Tabs, table-row
hover. The portal chrome in `TopNavLayout.jsx` (sidebar nav links, header search,
badges) and shared components (`Flash`, empty states, stat cards) is static apart
from bare `transition-colors` hovers.

Request: animate portal components — sidebar buttons "and all that."

## Decision

- **Reuse, don't add.** Native CSS + installed `tw-animate-css` only. No new
  dependencies. No JS animation runtime (framer-motion/GSAP remain rejected per
  ADR-045/051).
- **Three tiers, phased:**
  1. **Micro-feedback** — hover/press/active states: sidebar nav icon nudge,
     active-pill pop-in, badge count pop (`key={badge}` CSS replay), avatar
     hover, stat-card lift, search-field hover tint, Flash toast entrance.
  2. **One-shot entrances** — portal page content gets a ≤200 ms fade-rise on
     mount, implemented once in `TopNavLayout.jsx` (`<main key={pathname}>`),
     so 15+ feature pages inherit it without per-file edits. Empty states fade
     in on mount.
  3. **Route transitions** — native View Transitions API via React Router 7's
     `viewTransition` prop on portal links; CSS default cross-fade. Browsers
     without support (Firefox) swap instantly — accepted fallback per ADR-045's
     "fallback = static" rule.
- **Compositor-only:** transform and opacity only; durations 120–200 ms for
  feedback, ≤250 ms for entrances; no `will-change`.
- **Reduced motion:** the global reset at `src/index.css` (media
  `prefers-reduced-motion: reduce`) already disables every new transition and
  animation with zero per-component work. The letter-reveal fade-only exception
  (ADR-051) is unaffected.
- **Scope line amended:** ADR-045's "portals stay static" is amended to "portals
  receive interaction feedback and one-shot entrances." Parallax and
  scroll-driven effects remain public-site-only. Letter-reveal (ADR-051) is
  untouched.

## Rejected

- **Sliding active-indicator** between sidebar items (needs measured layout
  animation or shared element transitions for v1; active-pill pop-in covers the
  perception of motion). Revisit if the pop feels cheap in review.
- **Framer-motion for exit animations** (list add/remove): dependency + main-thread
  cost contra ADR-045; no user demand for exit choreography in data lists.
- **Count-up numbers on stat cards** — JS-driven animation, contra compositor-only.
- **Table-row stagger on load** — flickers with pagination/filter churn on
  data-heavy admin tables.
- **Bell shake on NotificationBell** — ornament; badge pop suffices.

## Consequences

- Portal chrome gains consistent tactile feedback; portals remain task-focused
  (all new motion ≤250 ms, plays once, never blocks interaction).
- No runtime, no bundle growth (classes only); View Transitions is
  progressive enhancement (no-op where unsupported).
- jsdom tests ignore CSS animations — existing Vitest suites are unaffected
  unless they assert exact className strings (checked per task with grep before
  edits).
- Pure presentation: no database, API, or state-management impact. No schema
  changes.
