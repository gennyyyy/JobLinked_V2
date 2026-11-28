# Profile Picture Crop Modal — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Picking a profile picture (job-seeker avatar or employer logo) opens a crop modal; the cropped 1:1 image uploads only after the user confirms.

**Architecture:** One shared `ImageCropModal` built on the existing base-ui `Dialog` (`src/components/ui/dialog.jsx`) and `react-easy-crop`. Both page handlers (`Profile.jsx`, `CompanyProfile.jsx`) validate the selected file, hand it to the modal, and reuse the existing upload services untouched. All processing stays client-side (ADR-040); **no server, API, or schema changes**.

**Tech Stack:** React 19 + JSX (no TypeScript), Vite, Tailwind v4 theme tokens, base-ui Dialog, `react-easy-crop` 6.x (peer `react >=16.4`, compatible), Vitest + Testing Library.

**Design:** bounded change approved in chat 2026-11-28; no separate spec doc. Both avatar and logo render in circular containers (`rounded-full` + `object-cover`), so both use the same 1:1 round crop — what the modal shows is what renders.

## Global Constraints

- JavaScript/JSX only — never TypeScript in this repo.
- Do not modify `db/schema.sql`, `server/`, or the upload endpoint contract in `src/shared/services/images.js` (`uploadAvatar`/`uploadLogo` still receive one `File`).
- Keep the existing ≤512 px JPEG q0.85 output contract and error copy from `resizeImage` / ADR-040.
- Only the browser APIs `resizeImage` already uses (`createImageBitmap`, canvas `toBlob`); the only new runtime dependency is `react-easy-crop`.
- Use existing `src/components/ui/` primitives and theme tokens; no new CSS files.
- Tests run in jsdom: mock `react-easy-crop`, `cropImage`, and `URL.createObjectURL`/`revokeObjectURL` — jsdom has no canvas or object URLs.

## Review Focus

1. Non-image or >10 MB file selected → inline error, modal never opens, no upload request.
2. Cancel / ESC / overlay click → modal closes, current picture untouched, no upload.
3. Upload failure after confirm → inline page error visible, busy cleared, modal closed.
4. Object URL revoked on modal unmount — repeated opens do not leak blobs.
5. Dialog exposes its title and a labeled zoom control to assistive tech.

---

### Task 1: Validation, geometry, and crop helpers

**Files:**
- Modify: `src/shared/services/images.js`
- Create: `src/shared/services/__tests__/images.test.js`

**Interfaces:**
- Produces:
  - `fitWithin(width, height, maxEdge = 512) -> { width, height }` — integers, min 1, never upscales.
  - `validateImageFile(file) -> void` — throws `Error('Choose an image first.')`, `Error('Use a PNG, JPG, or WEBP image.')`, or `Error('That image is too large. Choose one under 10 MB.')`.
  - `cropImage(file, area) -> Promise<File>` — `area` is `{ x, y, width, height }` in natural pixels; output canvas sized by `fitWithin(area.width, area.height, 512)`; fill `#fff` before drawing (JPEG has no alpha, same as `resizeImage`); encode `image/jpeg` at `0.85`; output name = source basename + `.jpg`; call `bitmap.close?.()`; reject with `Error('Could not process that image.')` when `toBlob` yields null.
- `resizeImage` keeps its public behavior but delegates: call `validateImageFile(file)` first; compute dimensions with `fitWithin(bitmap.width, bitmap.height, MAX_EDGE)`.

- [ ] **Step 1: Write the failing test**

```js
// src/shared/services/__tests__/images.test.js
import { describe, expect, it } from 'vitest'
import { fitWithin, validateImageFile } from '../images'

const img = (type, size) => ({ type, size })

describe('fitWithin', () => {
  it('downscales the long edge to the max and keeps the ratio', () => {
    expect(fitWithin(2048, 1024)).toEqual({ width: 512, height: 256 })
    expect(fitWithin(1024, 1024)).toEqual({ width: 512, height: 512 })
  })
  it('never upscales and never returns zero', () => {
    expect(fitWithin(200, 100)).toEqual({ width: 200, height: 100 })
    expect(fitWithin(1, 1000)).toEqual({ width: 1, height: 512 })
  })
})

describe('validateImageFile', () => {
  it('rejects missing, wrong-type, and oversized files with the existing copy', () => {
    expect(() => validateImageFile(null)).toThrow('Choose an image first.')
    expect(() => validateImageFile(img('image/gif', 10))).toThrow('Use a PNG, JPG, or WEBP image.')
    expect(() => validateImageFile(img('image/png', 10 * 1024 * 1024 + 1))).toThrow('That image is too large. Choose one under 10 MB.')
  })
  it('accepts a supported image under the limit', () => {
    expect(() => validateImageFile(img('image/png', 1024))).not.toThrow()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/shared/services/__tests__/images.test.js`
Expected: FAIL at import time — the module does not provide an export named `fitWithin` (ESM syntax error).

- [ ] **Step 3: Implement `fitWithin`, `validateImageFile`, `cropImage` in `src/shared/services/images.js`**

Keep the module's existing private `ALLOWED` / `MAX_INPUT` constants. `cropImage` mirrors `resizeImage`'s canvas pattern; the only differences are the source rectangle (`drawImage(bitmap, area.x, area.y, area.width, area.height, 0, 0, out.width, out.height)`) and the output dimensions from `fitWithin`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/shared/services/__tests__/images.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/shared/services/images.js src/shared/services/__tests__/images.test.js
git commit -m "feat: add crop and validation helpers for profile images"
```

---

### Task 2: Shared `ImageCropModal` component

**Files:**
- Modify: `package.json`, `package-lock.json` (`npm install react-easy-crop`)
- Create: `src/shared/components/ImageCropModal.jsx`
- Create: `src/shared/components/__tests__/ImageCropModal.test.jsx`

**Interfaces:**
- Consumes: `cropImage` from `../services/images`; `Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription` from `../../components/ui/dialog`; `Button` from `../../components/ui/button`; `Cropper` (default) from `react-easy-crop`.
- Produces: default export `ImageCropModal({ file, title = 'Crop image', onCancel, onConfirm })`.
  - Mounted by the parent only while a file is pending; renders an always-open Dialog (`open` + `onOpenChange={(next) => { if (!next) onCancel() }}`).
  - 1:1 round cropper (`aspect={1}`, `cropShape="round"`, `showGrid={false}`) inside a `relative h-72 w-full overflow-hidden rounded-lg bg-muted` container; native range input labeled "Zoom" (min 1, max 3, step 0.01) bound to the `zoom` state.
  - `onCropComplete` must be stable (`useCallback((_, px) => setAreaPixels(px), [])`) so the test mock's effect runs once.
  - Footer: ghost "Cancel" (calls `onCancel`) and primary "Crop & save" (disabled until `areaPixels` exists or while working). Confirm calls `cropImage(file, areaPixels)` then `onConfirm(croppedFile)`; a rejection shows an inline `role="alert"` and does **not** call `onConfirm`.
  - Creates the object URL from `file` in an effect and revokes it in cleanup.
  - Render `<Cropper>` only once the URL exists — `{imageUrl && <Cropper image={imageUrl} …>}` inside the container — so the Dialog stays mounted across that first render.

- [ ] **Step 1: Install the dependency**

Run: `npm install react-easy-crop`
Expected: `package.json` gains `"react-easy-crop": "^6.2.5"`, lockfile updated. A `@types/react` peer notice may appear — harmless; the repo has no TypeScript.

- [ ] **Step 2: Write the failing test**

```jsx
// src/shared/components/__tests__/ImageCropModal.test.jsx
import { useEffect } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import ImageCropModal from '../ImageCropModal'

const AREA = { x: 0, y: 0, width: 100, height: 100 }
const CROPPED = new File(['x'], 'crop.jpg', { type: 'image/jpeg' })

vi.mock('react-easy-crop', () => ({
  default: ({ onCropComplete }) => {
    useEffect(() => { onCropComplete?.({}, AREA) }, [onCropComplete])
    return <div data-testid="cropper" />
  },
}))
vi.mock('../../services/images', async (importOriginal) => ({
  ...(await importOriginal()),
  cropImage: vi.fn(),
}))

import { cropImage } from '../../services/images'

const FILE = new File(['img'], 'photo.png', { type: 'image/png' })

describe('ImageCropModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
    cropImage.mockResolvedValue(CROPPED)
  })

  it('crops the chosen file and hands it to onConfirm', async () => {
    const onConfirm = vi.fn()
    const { unmount } = render(
      <ImageCropModal file={FILE} title="Crop profile picture" onCancel={vi.fn()} onConfirm={onConfirm} />,
    )
    expect(screen.getByText('Crop profile picture')).toBeInTheDocument()
    expect(screen.getByLabelText('Zoom')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /crop & save/i }))

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(CROPPED))
    expect(cropImage).toHaveBeenCalledWith(FILE, AREA)
    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview')
  })

  it('does not upload when cancelled', () => {
    const onCancel = vi.fn()
    const onConfirm = vi.fn()
    render(<ImageCropModal file={FILE} onCancel={onCancel} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onCancel).toHaveBeenCalled()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('shows a crop failure inline and does not confirm', async () => {
    cropImage.mockRejectedValue(new Error('Could not process that image.'))
    const onConfirm = vi.fn()
    render(<ImageCropModal file={FILE} onCancel={vi.fn()} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: /crop & save/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not process that image.')
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run src/shared/components/__tests__/ImageCropModal.test.jsx`
Expected: FAIL — cannot resolve `../ImageCropModal`.

- [ ] **Step 4: Implement `src/shared/components/ImageCropModal.jsx`**

State: `crop` (`{x:0,y:0}`), `zoom` (1), `areaPixels` (null), `imageUrl` (''), `error` (''), `working` (false). Use `DialogTitle` for `title`, `DialogDescription` for the fixed hint "Drag to frame the image, then use the slider to zoom." Confirm label switches to "Cropping…" while `working`.

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run src/shared/components/__tests__/ImageCropModal.test.jsx`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json src/shared/components/ImageCropModal.jsx src/shared/components/__tests__/ImageCropModal.test.jsx
git commit -m "feat: add shared image crop modal"
```

---

### Task 3: Job-seeker avatar flow

**Files:**
- Modify: `src/features/job-seeker/Profile.jsx` (imports; photo state near line 104; `handlePicture` ~346-363; render inside the existing `<>` fragment after `</TabbedProfileLayout>`)
- Create: `src/features/job-seeker/__tests__/Profile.avatar.test.jsx`

**Interfaces:**
- Consumes: `ImageCropModal` (Task 2), `validateImageFile` (Task 1), existing `uploadAvatar` / `fetchAvatarObjectUrl`.
- Produces: `handlePicture(event)` validates and opens the modal (no upload); `handleCropConfirm(croppedFile)` closes the modal (`setCropFile(null)`), then runs the previous upload body against `croppedFile`; `cropFile` state drives `{cropFile && <ImageCropModal file={cropFile} title="Crop profile picture" onCancel={() => setCropFile(null)} onConfirm={handleCropConfirm} />}`.

Handler contract:

```jsx
function handlePicture(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  setPhotoError('')
  setPhotoStatus('')
  try {
    validateImageFile(file)
    setCropFile(file)
  } catch (err) {
    setPhotoError(err.message || 'Could not use that image')
  }
}

async function handleCropConfirm(croppedFile) {
  setCropFile(null)
  setPhotoBusy(true)
  try {
    await uploadAvatar(croppedFile) // resized client-side, bytes persisted in Postgres
    if (refreshUser) await refreshUser(user)
    showAvatar(await fetchAvatarObjectUrl(userId))
    setPhotoStatus('Photo saved.')
  } catch (err) {
    setPhotoError(err.message || 'Could not save the photo')
  } finally {
    setPhotoBusy(false)
  }
}
```

- [ ] **Step 1: Write the failing tests**

Base the mock block on `Profile.accountSettings.test.jsx` (useAuth, account, auth, seekers, reference). Use `has_avatar: false` in the mocked user so the avatar-fetch effect is skipped. Mock images with `importOriginal` spread so the real `validateImageFile` runs, plus the `react-easy-crop` fake from Task 2's test:

```jsx
// src/features/job-seeker/__tests__/Profile.avatar.test.jsx
vi.mock('react-easy-crop', () => ({
  default: ({ onCropComplete }) => {
    useEffect(() => { onCropComplete?.({}, { x: 0, y: 0, width: 100, height: 100 }) }, [onCropComplete])
    return <div data-testid="cropper" />
  },
}))
vi.mock('../../../shared/services/images', async (importOriginal) => ({
  ...(await importOriginal()),
  uploadAvatar: vi.fn(),
  removeAvatar: vi.fn(),
  fetchAvatarObjectUrl: vi.fn().mockResolvedValue('blob:avatar'),
  cropImage: vi.fn().mockResolvedValue(CROPPED),
}))
```

Tests (define at the top of the file: `const AREA = { x: 0, y: 0, width: 100, height: 100 }`, `const CROPPED = new File(['x'], 'crop.jpg', { type: 'image/jpeg' })`, and build the picked file the same way, e.g. `const png = new File(['img'], 'photo.png', { type: 'image/png' })`):
1. "opens the crop modal after choosing a file, then uploads the cropped image" — `fireEvent.change(screen.getByLabelText(/profile picture/i), { target: { files: [png] } })`; `await screen.findByText('Crop profile picture')`; click `/crop & save/i`; `await waitFor(() => expect(uploadAvatar).toHaveBeenCalledWith(CROPPED))`; `expect(await screen.findByText('Photo saved.')).toBeInTheDocument()`.
2. "rejects a non-image before opening the modal" — change with `new File(['x'], 'x.gif', { type: 'image/gif' })`; `expect(await screen.findByRole('alert')).toHaveTextContent(/Use a PNG, JPG, or WEBP image/)`; `expect(screen.queryByText('Crop profile picture')).toBeNull()`; `expect(uploadAvatar).not.toHaveBeenCalled()`.
3. "keeps the modal closed and shows the upload error when the upload fails" — `uploadAvatar.mockRejectedValue(new Error('Could not save the photo'))`; confirm; `expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the photo')`; `expect(screen.queryByText('Crop profile picture')).toBeNull()`.

In `beforeEach`, re-apply `uploadAvatar.mockResolvedValue({})` and `cropImage.mockResolvedValue(CROPPED)` (a rejection test must not leak into the next), and stub `URL.createObjectURL = vi.fn(() => 'blob:preview')` and `URL.revokeObjectURL = vi.fn()`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/features/job-seeker/__tests__/Profile.avatar.test.jsx`
Expected: FAIL — no "Crop profile picture" text; `uploadAvatar` called immediately on file change.

- [ ] **Step 3: Wire `ImageCropModal` into `Profile.jsx`**

Add `const [cropFile, setCropFile] = useState(null)` beside the photo state; replace `handlePicture` with the contract above; add `handleCropConfirm`; render the modal conditionally inside the existing fragment. Leave the picker input, remove button, and busy/status/error markup untouched.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/features/job-seeker/__tests__/Profile.avatar.test.jsx`
Expected: PASS (3 tests).

- [ ] **Step 5: Run the rest of the job-seeker suite for regressions**

Run: `npx vitest run src/features/job-seeker`
Expected: PASS — no existing Profile test breaks.

- [ ] **Step 6: Commit**

```bash
git add src/features/job-seeker/Profile.jsx src/features/job-seeker/__tests__/Profile.avatar.test.jsx
git commit -m "feat: crop seeker avatar before upload"
```

---

### Task 4: Employer logo flow

**Files:**
- Modify: `src/features/employer/CompanyProfile.jsx` (`handleLogo` ~265-284; render modal with title "Crop company logo")
- Modify: `src/features/employer/__tests__/CompanyProfile.address.test.jsx`

**Interfaces:**
- Produces: same pattern as Task 3 — `cropFile` state, `handleLogo` validates + opens, `handleCropConfirm` closes then reuses the existing body (`uploadLogo(croppedFile)` → `refreshCompany()` → `refreshUser(user)` → "Logo saved.").
- Test file changes: define `const CROPPED = new File(['x'], 'crop.jpg', { type: 'image/jpeg' })`; replace the images-module factory with the `importOriginal` spread and overrides `{ uploadLogo, removeLogo, logoUrl, cropImage }` (keep the existing `logoUrl` fake); add the `react-easy-crop` mock and URL stubs; in `beforeEach` set `cropImage.mockResolvedValue(CROPPED)` and `uploadLogo.mockResolvedValue({})`.

- [ ] **Step 1: Write the failing test update**

Change the logo-upload test (~line 225-241) to confirm through the modal:

```jsx
fireEvent.change(screen.getByLabelText(/upload company logo/i), { target: { files: [file] } })
await screen.findByText('Crop company logo')
fireEvent.click(screen.getByRole('button', { name: /crop & save/i }))
await waitFor(() => expect(uploadLogo).toHaveBeenCalledWith(CROPPED))
expect(await screen.findByText('Logo saved.')).toBeInTheDocument()
expect(refreshUser).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }))
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/features/employer/__tests__/CompanyProfile.address.test.jsx`
Expected: FAIL — modal title never appears.

- [ ] **Step 3: Wire the modal into `CompanyProfile.jsx`**

Mirror Task 3's handler shapes with `logoBusy`/`logoError`/`logoStatus` and `uploadLogo`.

- [ ] **Step 4: Run the employer suite**

Run: `npx vitest run src/features/employer`
Expected: PASS — all CompanyProfile tests green.

- [ ] **Step 5: Commit**

```bash
git add src/features/employer/CompanyProfile.jsx src/features/employer/__tests__/CompanyProfile.address.test.jsx
git commit -m "feat: crop employer logo before upload"
```

---

### Task 5: Full verification

- [ ] **Step 1: Run the whole test suite**

Run: `npm test`
Expected: PASS, zero failures.

- [ ] **Step 2: Run lint**

Run: `npm run lint`
Expected: no errors.

- [ ] **Step 3: Manual smoke (reuse a running dev server — never start a second one)**

Probe first: `curl.exe -s -o NUL -w "%{http_code}" http://localhost:5173/`. A status (200/404/500) → reuse it; `000` → start `npm run dev:web` once and note the port.

- Job-seeker → Profile → Personal → picture settings → add photo: modal opens, drag/zoom work, "Crop & save" updates the avatar and "Photo saved." shows; refresh persists. Cancel leaves the old photo. A `.gif` or >10 MB file shows the inline error and opens no modal.
- Employer → Company profile → logo → same, and the header logo updates.
- Keyboard: ESC closes the dialog; Tab reaches the zoom slider, Cancel, and Crop & save.

- [ ] **Step 4: Confirm the diff is client-side only**

Run: `git diff --stat` (against the pre-task baseline)
Expected: only `package.json`, `package-lock.json`, `src/shared/services/images.js`, `src/shared/components/ImageCropModal.jsx`, `src/features/job-seeker/Profile.jsx`, `src/features/employer/CompanyProfile.jsx`, and the four test files. No `server/` or `db/` changes.
