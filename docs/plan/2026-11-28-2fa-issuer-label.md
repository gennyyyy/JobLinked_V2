# JobLinked 2FA Issuer Label Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Authenticator apps show "JobLinked" (instead of "Better Auth") as the 2FA entry label for new TOTP enrollments.

**Architecture:** better-auth's twoFactor plugin builds the TOTP URI label as `issuer || options?.issuer || appName` (`node_modules/better-auth/dist/plugins/two-factor/index.mjs:228`). Since neither the plugin option nor `appName` is set, it falls back to BA's default name "Better Auth". Setting the plugin-level `issuer` overrides exactly that label; the global `appName` stays untouched, so no other BA behavior changes.

**Tech Stack:** better-auth twoFactor plugin (already installed, no new dependency), Vitest.

**Spec:** Confirmed in session 2026-11-28 — issuer-only scope (not `appName`); users already enrolled keep the "Better Auth" label until they re-enroll, accepted.

## Global Constraints

- Change `server/src/ba.js` only — it is the single betterAuth() config point (its own header comment says so).
- Do not set BA's global `appName`; the scope is the 2FA label only (user-confirmed).
- JavaScript/JSX only, no TypeScript (repo guideline).
- Exact label string: `JobLinked`.

## Review Focus

- Already-enrolled users keep seeing "Better Auth" in their app — expected and user-accepted; no data migration. Nothing in the code should attempt to migrate existing `twoFactor` secrets.
- The label must be exactly `JobLinked` — pinned by the test's `toBe`.
- The twoFactor plugin's id is `two-factor` (not `twoFactor`) — the test looks the plugin up by this id.

---

### Task 1: Set the twoFactor issuer to JobLinked

**Files:**
- Modify: `server/src/ba.js:37`
- Test: `server/src/ba.test.js` (new `it` inside `describe('better-auth instance')`)

**Interfaces:**
- Consumes: the `loadAuth()` helper already defined at the top of `ba.test.js`.
- Produces: twoFactor plugin option `issuer: 'JobLinked'`, consumed by BA's TOTP-URI builder at enrollment time. No later task depends on it.

- [ ] **Step 1: Write the failing test**

Add to `describe('better-auth instance')` in `server/src/ba.test.js`:

```js
it('labels the TOTP issuer as JobLinked in the authenticator app', async () => {
  const auth = await loadAuth();

  const twoFactorPlugin = auth.options.plugins.find((plugin) => plugin.id === 'two-factor');
  expect(twoFactorPlugin?.options?.issuer).toBe('JobLinked');
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run server/src/ba.test.js`
Expected: the new test FAILS — `issuer` is currently `undefined` (`twoFactor()` is called bare).

- [ ] **Step 3: Set the issuer in `server/src/ba.js`**

Change line 37 from:

```js
const plugins = [admin(), twoFactor()];
```

to:

```js
const plugins = [admin(), twoFactor({ issuer: 'JobLinked' })];
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run server/src/ba.test.js`
Expected: PASS (all tests in the file, including the new one).

- [ ] **Step 5: Full check**

Run: `npm test && npm run lint`
Expected: green — no other test or lint rule breaks.

- [ ] **Step 6: Commit**

```bash
git add server/src/ba.js server/src/ba.test.js
git commit -m "Label 2FA issuer as JobLinked"
```

**Done-when:** `npx vitest run server/src/ba.test.js` passes with the new assertion, and `npm test && npm run lint` are green.

**Optional manual proof (needs a running dev environment):** `npm run dev`, enroll 2FA on a dev account, and confirm the authenticator app entry reads "JobLinked (user@email)". Existing enrollments will still show "Better Auth" — accepted.
