# Jobs sidebar: hide the scrollbar

**Confirmed brief (2026-12-04):**

- **What:** the Search/AI side panel in `src/shared/components/JobsBrowser.jsx` (the `<aside>`, ~line 488) must not show a visible scrollbar; the native scrollbar inside the rounded `.surface` card spoils its appearance.
- **How:** add the repo's existing `no-scrollbar` utility (`src/index.css:90`, currently unused) to that `<aside>`. Keep the existing `lg:max-h-[calc(100vh-110px)] lg:overflow-y-auto` so wheel/trackpad still reaches the lower filters when the window is too short. No layout, logic, API, or state changes. Mobile is unaffected (no height cap below `lg`).
- **Out of scope:** filter content/order, AI matching behavior, other panels, panel sizing.
- **Done when:** no visible scrollbar on the panel at desktop widths; `npm test` passes.

**Owner:** frontend agent (arch sign-off: trivial, no structural or schema impact).
