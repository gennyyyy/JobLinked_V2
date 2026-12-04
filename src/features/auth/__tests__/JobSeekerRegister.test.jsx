import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import JobSeekerRegister from '../JobSeekerRegister'

vi.mock('../../../shared/lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn(), blob: vi.fn() },
  clearApiCache: vi.fn(),
  setApiIdentity: vi.fn(),
}))
// The screen runs the real service against the shared BA client seam; the
// pending-signup POST is the service's only other side effect.
vi.mock('../../../shared/lib/auth-client', async () => {
  const { authClientMock } = await import('../../../test/authClientMock')
  return { authClient: authClientMock }
})
vi.mock('../../../shared/lib/supabase', () => ({
  supabase: { auth: { getUser: vi.fn(), updateUser: vi.fn() } },
}))

vi.mock('../../../shared/services/reference', () => ({
  getReferenceValues: vi.fn(),
}))

vi.mock('../../../shared/lib/resumeText', () => ({ extractResumeText: vi.fn() }))

import { api } from '../../../shared/lib/api'
import { getReferenceValues } from '../../../shared/services/reference'
import { extractResumeText } from '../../../shared/lib/resumeText'
import { authClientMock, resetAuthClient } from '../../../test/authClientMock'

// BA returns the created user; the service then parks the form profile.
const signedUp = (user = { id: 'user-1' }) => {
  authClientMock.signUp.email.mockResolvedValue({ data: { token: null, user }, error: null })
}
const parked = (i = 0) => api.post.mock.calls[i][1]
const sentCaptcha = (i = 0) =>
  authClientMock.signUp.email.mock.calls[i]?.[0]?.fetchOptions?.headers?.['x-captcha-response']

// Mutable site key: '' (the default) keeps every non-captcha test on today's
// behavior; 'site-key' makes useCaptcha().required true. The widget itself is
// replaced by a button that hands the form a token. `loadFails` mounts the real
// widget with a rejecting loader, so the fail-open wiring is exercised end to end.
const captcha = vi.hoisted(() => ({ siteKey: '', loadFails: false }))

vi.mock('../../../shared/lib/turnstile', () => ({
  get TURNSTILE_SITE_KEY() { return captcha.siteKey },
  loadTurnstile: vi.fn(() => (captcha.loadFails
    ? Promise.reject(new Error('Turnstile failed to load.'))
    : Promise.resolve({}))),
  renderTurnstile: vi.fn(),
  resetTurnstile: vi.fn(),
  removeTurnstile: vi.fn(),
}))

vi.mock('../../../shared/components/Turnstile', async (importOriginal) => {
  const actual = await importOriginal()
  const { createElement } = await import('react')
  return {
    default: (props) => (captcha.loadFails
      ? createElement(actual.default, props)
      : createElement(
        'button',
        { type: 'button', onClick: () => props.onToken('captcha-token') },
        'solve captcha',
      )),
  }
})

beforeEach(() => {
  resetAuthClient()
  // TermsModal reads the legal notice through the same API layer.
  api.get.mockResolvedValue(null)
  api.post.mockResolvedValue({ saved: true })
  captcha.siteKey = ''
  captcha.loadFails = false
  getReferenceValues.mockImplementation(async (category) => (
    category === 'job_field' ? ['Construction', 'Information Technology'] : ['Communication', 'Data Entry', 'Welding']
  ))
})

function renderPage() {
  return render(
    <MemoryRouter>
      <JobSeekerRegister />
    </MemoryRouter>
  )
}

function fillPersonalStep() {
  fireEvent.change(screen.getByLabelText(/^first name/i), { target: { value: 'Juan' } })
  fireEvent.change(screen.getByLabelText(/last name/i), { target: { value: 'Cruz' } })
  fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'juan@example.com' } })
  fireEvent.change(screen.getByLabelText(/mobile number/i), { target: { value: '09171234567' } })
  fireEvent.change(screen.getByLabelText(/birthday/i), { target: { value: '1990-05-04' } })
  fireEvent.change(screen.getByLabelText(/^password/i, { selector: 'input' }), { target: { value: 'password123!' } })
  fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: 'password123!' } })
  fireEvent.change(screen.getByLabelText(/employment status/i), { target: { value: 'Unemployed' } })
}

function fillRequired() {
  fillPersonalStep()
  fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
  fireEvent.change(screen.getByLabelText(/street address/i), { target: { value: 'Norzagaray-Santa Maria Road' } })
  fireEvent.change(screen.getByLabelText(/barangay/i), { target: { value: 'Pulong Buhangin' } })
  fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
  fireEvent.click(screen.getByRole('button', { name: /view terms/i }))
  fireEvent.click(screen.getByRole('checkbox', { name: /agree to the municipal/i }))
  fireEvent.click(screen.getByRole('checkbox', { name: /true and correct/i }))
}

// Only the confirmation dialog's confirm action creates the account.
async function confirmCreateAccount() {
  fireEvent.click(screen.getByRole('button', { name: 'Create Account' }))
  expect(await screen.findByRole('dialog', { name: /confirm account creation/i })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /confirm & create account/i }))
}

describe('JobSeekerRegister form', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows a single full form with no mode toggle', () => {
    renderPage()
    expect(screen.queryByRole('button', { name: /create a resume/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: /registration method/i })).not.toBeInTheDocument()
    expect(screen.getByLabelText(/^first name/i)).toBeInTheDocument()
    expect(screen.getByText('Step 1 — Personal Details')).toBeInTheDocument()
    expect(screen.queryByText('Step 2 — Address Information')).not.toBeInTheDocument()
    expect(screen.queryByText('Step 3 — Background & Consent')).not.toBeInTheDocument()
  })

  it('renders the password requirements checklist under the password field', () => {
    renderPage()
    const list = screen.getByRole('list', { name: /password requirements/i })
    expect(list).toHaveTextContent('At least 8 characters')
    expect(list).toHaveTextContent('One symbol (e.g. ! @ # $)')
  })

  it('locks province and city to Bulacan / Santa Maria', () => {
    renderPage()
    fillRequired()
    fireEvent.click(screen.getByRole('button', { name: /^back$/i }))

    const province = screen.getByLabelText(/province/i)
    const city = screen.getByLabelText(/city \/ municipality/i)
    expect(province).toBeDisabled()
    expect(city).toBeDisabled()
    expect(province).toHaveValue('Bulacan')
    expect(city).toHaveValue('Santa Maria')
  })

  it('sends the picked skills and field via signUp extra', async () => {
    signedUp({ id: 'seeker-1' })
    renderPage()
    fillRequired()
    const skillsInput = screen.getByLabelText('Skills')
    fireEvent.change(skillsInput, { target: { value: 'Welding' } })
    fireEvent.keyDown(skillsInput, { key: 'Enter' })
    await waitFor(() => expect(screen.getByRole('option', { name: 'Information Technology' })).toBeInTheDocument())
    fireEvent.change(screen.getByLabelText('Field'), { target: { value: 'Information Technology' } })
    await confirmCreateAccount()

    await waitFor(() => expect(api.post).toHaveBeenCalled())
    expect(parked()).toMatchObject({
      field: 'Information Technology',
      skills: ['Welding'],
    })
  })

  it('strips digits from a middle name as it is typed, so Next advances', () => {
    renderPage()
    fillPersonalStep()
    const middle = screen.getByLabelText(/middle name/i)
    fireEvent.change(middle, { target: { value: 'Santos2' } })

    expect(middle).toHaveValue('Santos')
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()
  })

  it('strips symbols from a suffix as it is typed, so Next advances', () => {
    renderPage()
    fillPersonalStep()
    const suffix = screen.getByLabelText(/suffix/i)
    fireEvent.change(suffix, { target: { value: 'Jr#' } })

    expect(suffix).toHaveValue('Jr')
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()
  })

  it('keeps a period typed into the suffix', () => {
    renderPage()
    fillPersonalStep()
    const suffix = screen.getByLabelText(/suffix/i)
    fireEvent.change(suffix, { target: { value: 'Jr.' } })

    expect(suffix).toHaveValue('Jr.')
  })

  it('labels every education field visibly', () => {
    renderPage()
    fillRequired()
    for (const label of ['Education Level', 'School Name', 'Course / Field', 'Graduation Year']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  it('renders inert education history placeholders matching Profile', () => {
    renderPage()
    fillRequired()
    expect(screen.getByText('Education History')).toBeInTheDocument()
    const level = screen.getByLabelText(/education level/i)
    expect(level).toBeInTheDocument()
    expect(level.tagName).toBe('SELECT')
    expect(level).not.toHaveAttribute('name')
    for (const opt of ['Elementary', 'High School', 'Senior High School', 'Vocational', 'College', 'Post-Graduate']) {
      expect(screen.getByRole('option', { name: opt })).toBeInTheDocument()
    }
    expect(screen.getByPlaceholderText('School name')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Course / field')).toBeInTheDocument()
    expect(screen.getByLabelText(/graduation year/i)).toBeInTheDocument()
    for (const el of [screen.getByPlaceholderText('School name'), screen.getByPlaceholderText('Course / field'), screen.getByLabelText(/graduation year/i)]) {
      expect(el).not.toHaveAttribute('name')
    }
  })

  it('shows an empty education-level placeholder until a level is chosen', () => {
    renderPage()
    fillRequired()
    const level = screen.getByLabelText(/education level/i)

    expect(level).toHaveValue('')
    expect(screen.getByRole('option', { name: 'Select education level' })).toHaveAttribute('value', '')
    expect(screen.getByRole('option', { name: 'Elementary' })).toBeInTheDocument()

    fireEvent.change(level, { target: { value: 'College' } })
    expect(level).toHaveValue('College')
  })

  it('submits the education row via signUp extra', async () => {
    signedUp({ id: 'seeker-1' })
    renderPage()
    fillRequired()

    fireEvent.change(screen.getByLabelText(/education level/i), { target: { value: 'College' } })
    fireEvent.change(screen.getByPlaceholderText('School name'), { target: { value: 'PUP Santa Maria' } })
    fireEvent.change(screen.getByPlaceholderText('Course / field'), { target: { value: 'BSIT' } })
    fireEvent.change(screen.getByLabelText(/graduation year/i), { target: { value: '2023' } })

    await confirmCreateAccount()

    await waitFor(() => expect(api.post).toHaveBeenCalled())
    expect(parked()).toMatchObject({
      education: expect.objectContaining({ level: 'college', school: 'pup santa maria', field: 'bsit', end_year: 2023 }),
    })
    await waitFor(() => expect(screen.getByText(/check your email/i)).toBeInTheDocument())
  })

  it('persists Student employment status via signUp extra', async () => {
    signedUp({ id: 'seeker-1' })
    renderPage()
    fillRequired()
    fireEvent.click(screen.getByRole('button', { name: /^back$/i }))
    fireEvent.click(screen.getByRole('button', { name: /^back$/i }))
    fireEvent.change(screen.getByLabelText(/employment status/i), { target: { value: 'Student' } })
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    await confirmCreateAccount()

    await waitFor(() => expect(api.post).toHaveBeenCalled())
    expect(parked()).toMatchObject({ employment_status: 'Student' })
  })

  it('sends nationality, defaulting to Filipino and accepting an edit', async () => {
    signedUp({ id: 'seeker-1' })
    renderPage()
    // Step 1 is the only step that owns the field, so pin the default before
    // fillRequired() advances to the consent step.
    const nationality = screen.getByLabelText(/^nationality/i)
    expect(nationality.tagName).toBe('SELECT')
    expect(nationality).toHaveValue('Filipino')
    fireEvent.change(nationality, { target: { value: 'Japanese' } })
    expect(nationality).toHaveValue('Japanese')
    fillRequired()
    await confirmCreateAccount()
    await waitFor(() => expect(api.post).toHaveBeenCalled())
    expect(parked()).toMatchObject({ nationality: 'Japanese' })
  })

  it('skips year validation when currently studying and posts end_year null', async () => {
    signedUp({ id: 'seeker-1' })
    renderPage()
    fillRequired()
    fireEvent.change(screen.getByLabelText(/education level/i), { target: { value: 'College' } })
    fireEvent.change(screen.getByPlaceholderText('School name'), { target: { value: 'PUP Santa Maria' } })
    fireEvent.change(screen.getByLabelText(/graduation year/i), { target: { value: '2023' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /currently studying/i }))
    expect(screen.getByLabelText(/graduation year/i)).toHaveValue('')
    expect(screen.getByLabelText(/graduation year/i)).toBeDisabled()
    await confirmCreateAccount()

    await waitFor(() => expect(api.post).toHaveBeenCalled())
    expect(parked()).toMatchObject({
      education: expect.objectContaining({ level: 'college', school: 'pup santa maria', end_year: null }),
    })
  })

  it('requires a 4-digit year when not currently studying', async () => {
    signedUp({ id: 'seeker-1' })
    renderPage()
    fillRequired()
    fireEvent.change(screen.getByLabelText(/education level/i), { target: { value: 'College' } })
    fireEvent.change(screen.getByPlaceholderText('School name'), { target: { value: 'PUP Santa Maria' } })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))

    await waitFor(() => expect(screen.getByText(/graduation year must be a 4-digit year/i)).toBeInTheDocument())
    expect(authClientMock.signUp.email).not.toHaveBeenCalled()
  })

  it('blocks submit when accuracy confirmation is unchecked', async () => {
    renderPage()
    fillRequired()
    fireEvent.click(screen.getByRole('checkbox', { name: /true and correct/i }))
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))

    await waitFor(() => expect(screen.getByText(/please confirm your information is true and correct/i)).toBeInTheDocument())
    expect(authClientMock.signUp.email).not.toHaveBeenCalled()
  })

  it('submits when both agree and accuracy confirmation are checked', async () => {
    signedUp({ id: 'seeker-1' })
    renderPage()
    fillRequired()
    await confirmCreateAccount()

    await waitFor(() => expect(api.post).toHaveBeenCalled())
  })

  it('groups the mobile number on screen and parks it without spaces', async () => {
    signedUp({ id: 'seeker-1' })
    renderPage()
    const mobile = screen.getByLabelText(/mobile number/i)
    fireEvent.change(mobile, { target: { value: '9171234567' } })
    expect(mobile).toHaveValue('917 123 4567')
    fireEvent.change(mobile, { target: { value: '0917 123 4567' } })
    expect(mobile).toHaveValue('917 123 4567')

    fillRequired()
    await confirmCreateAccount()

    await waitFor(() => expect(api.post).toHaveBeenCalled())
    expect(parked().phone).toBe('+639171234567')
    expect(parked().phone).not.toMatch(/\s/)
  })

  it('submits a full Santa Maria address via signUp extra', async () => {
    signedUp({ id: 'seeker-1' })
    renderPage()
    fillRequired()
    fireEvent.click(screen.getByRole('button', { name: /^back$/i }))
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    await confirmCreateAccount()

    await waitFor(() => expect(api.post).toHaveBeenCalled())
    expect(parked()).toMatchObject({
      street_address: 'norzagaray-santa maria road',
      barangay_district: 'pulong buhangin',
      city_municipality: 'santa maria',
      province_state: 'bulacan',
      postal_code: '3022',
      country: 'philippines',
    })
  })

  it('keeps only digits in Lot and Block and parks them', async () => {
    signedUp({ id: 'seeker-1' })
    renderPage()
    fillRequired()
    fireEvent.click(screen.getByRole('button', { name: /^back$/i }))

    const lot = screen.getByLabelText(/^Lot/)
    const block = screen.getByLabelText(/^Block/)
    fireEvent.change(lot, { target: { value: '12A-3' } })
    fireEvent.change(block, { target: { value: '4b' } })
    expect(lot).toHaveValue('123')
    expect(block).toHaveValue('4')

    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    await confirmCreateAccount()

    await waitFor(() => expect(api.post).toHaveBeenCalled())
    expect(parked().lot).toBe('123')
    expect(parked().block).toBe('4')
  })

  it('parks terms_accepted once the terms gate is passed', async () => {
    signedUp({ id: 'seeker-1' })
    renderPage()
    fillRequired()
    await confirmCreateAccount()

    await waitFor(() => expect(api.post).toHaveBeenCalled())
    expect(parked()).toMatchObject({ role: 'job-seeker', terms_accepted: true })
  })

  it('locks the postal code to Santa Maria, Bulacan', () => {
    renderPage()
    fillRequired()
    fireEvent.click(screen.getByRole('button', { name: /^back$/i }))

    const postal = screen.getByLabelText(/postal/i)
    expect(postal).toBeDisabled()
    expect(postal).toHaveValue('3022')
  })
})

describe('JobSeekerRegister captcha', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    captcha.siteKey = 'site-key'
  })

  it('blocks registration until the challenge is solved', async () => {
    renderPage()
    fillRequired()
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))

    expect(await screen.findByText('Please complete the verification challenge.')).toBeInTheDocument()
    expect(authClientMock.signUp.email).not.toHaveBeenCalled()
  })

  it('sends the solved token and keeps the email-confirmation screen', async () => {
    signedUp({ id: 'seeker-1', email: 'juan@example.com' })
    renderPage()
    fillRequired()
    fireEvent.click(screen.getByRole('button', { name: /solve captcha/i }))
    await confirmCreateAccount()

    await waitFor(() => expect(api.post).toHaveBeenCalled())
    expect(sentCaptcha()).toBe('captcha-token')
    expect(await screen.findByText(/check your email/i)).toBeInTheDocument()
    expect(screen.getByText(/verification link to juan@example.com/i)).toBeInTheDocument()

    // The confirmation screen can resend, and it resends to the address that
    // just registered.
    fireEvent.click(screen.getByRole('button', { name: /resend verification email/i }))
    await waitFor(() => expect(authClientMock.sendVerificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'juan@example.com' }),
    ))
  })

  it('requires a fresh challenge after a failed registration', async () => {
    authClientMock.signUp.email.mockResolvedValueOnce({
      data: null,
      error: { message: 'Registration failed \u2014 please try again', status: 500 },
    })
    renderPage()
    fillRequired()
    fireEvent.click(screen.getByRole('button', { name: /solve captcha/i }))
    await confirmCreateAccount()

    const dialog = await screen.findByRole('dialog', { name: /confirm account creation/i })
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/registration failed/i)
    expect(authClientMock.signUp.email).toHaveBeenCalledTimes(1)
    expect(sentCaptcha()).toBe('captcha-token')

    // The token is single-use: a retry without a fresh challenge is blocked.
    fireEvent.click(within(dialog).getByRole('button', { name: /keep editing/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }))
    expect(await screen.findByText('Please complete the verification challenge.')).toBeInTheDocument()
    expect(authClientMock.signUp.email).toHaveBeenCalledTimes(1)
  })

  it('creates the account without a token when the script cannot load', async () => {
    captcha.loadFails = true
    signedUp({ id: 'seeker-1', email: 'juan@example.com' })
    renderPage()
    fillRequired()

    expect(await screen.findByText(/verification could not load/i)).toBeInTheDocument()

    await confirmCreateAccount()

    await waitFor(() => expect(authClientMock.signUp.email).toHaveBeenCalled())
    expect(sentCaptcha()).toBeUndefined()
    expect(screen.queryByText('Please complete the verification challenge.')).not.toBeInTheDocument()
    expect(await screen.findByText(/check your email/i)).toBeInTheDocument()
  })
})

describe('JobSeekerRegister final step actions', () => {
  it('offers Next until the final step, which shows only Create Account', async () => {
    renderPage()
    fillRequired()

    expect(await screen.findByText('Step 3 — Background & Consent')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^next$/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /create account/i })).toBeInTheDocument()

    // Step 2 of 3 is not final, so it still offers Next.
    fireEvent.click(screen.getByRole('button', { name: /^back$/i }))
    expect(screen.getByRole('button', { name: /^next$/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /create account/i })).not.toBeInTheDocument()
  })
})

describe('JobSeekerRegister post-create-account explainer', () => {
  it('lives in the confirmation dialog, not on the final step', async () => {
    renderPage()
    const heading = () => screen.queryByRole('heading', { name: /what happens after you create your account/i })
    expect(heading()).not.toBeInTheDocument()

    fillRequired()

    expect(await screen.findByText('Step 3 — Background & Consent')).toBeInTheDocument()
    expect(heading()).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }))
    const dialog = await screen.findByRole('dialog', { name: /confirm account creation/i })
    expect(within(dialog).getByRole('heading', { name: /what happens after you create your account/i })).toBeInTheDocument()
    expect(within(dialog).getByText(/we email a verification link to the address you entered/i)).toBeInTheDocument()
    expect(within(dialog).getByText('“Verified”')).toBeInTheDocument()
    expect(within(dialog).getByText(/job seekers do not need peso accreditation/i)).toBeInTheDocument()
    expect(authClientMock.signUp.email).not.toHaveBeenCalled()
  })
})

describe('JobSeekerRegister create account confirmation', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows the visible title and both footer actions', async () => {
    renderPage()
    fillRequired()

    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }))
    const dialog = await screen.findByRole('dialog', { name: /confirm account creation/i })
    expect(within(dialog).getByRole('heading', { name: 'Confirm account creation' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Keep editing' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Confirm & Create Account' })).toBeInTheDocument()
  })

  it('does not create the account when the user keeps editing', async () => {
    signedUp({ id: 'seeker-1' })
    renderPage()
    fillRequired()

    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }))
    const dialog = await screen.findByRole('dialog', { name: /confirm account creation/i })
    expect(within(dialog).getByText(/your account isn't active/i)).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: /keep editing/i }))

    await waitFor(() => expect(screen.queryByRole('dialog', { name: /confirm account creation/i })).not.toBeInTheDocument())
    expect(authClientMock.signUp.email).not.toHaveBeenCalled()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('keeps the dialog open with the alert inside when sign-up is rejected', async () => {
    authClientMock.signUp.email.mockResolvedValueOnce({
      data: null,
      error: { message: 'Email already registered', status: 400 },
    })
    renderPage()
    fillRequired()
    await confirmCreateAccount()

    const dialog = await screen.findByRole('dialog', { name: /confirm account creation/i })
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/email already registered/i)
    expect(screen.queryByText(/check your email/i)).not.toBeInTheDocument()
  })
})

// Copied verbatim from the restored mapper fixture (resumeAutofill.test.js).
const RESUME_TEXT = `Juan Dela Cruz
Email: juan.delacruz@example.com
Mobile: 09171234567
Birthdate: 1990-05-04
Address: Norzagaray-Santa Maria Road
City: Santa Maria
Province: Bulacan
Postal Code: 3022`

async function attachResume() {
  const file = new File(['x'], 'r.pdf', { type: 'application/pdf' })
  extractResumeText.mockResolvedValue(RESUME_TEXT)
  fireEvent.change(screen.getByLabelText(/Autofill from resume/i), { target: { files: [file] } })
  await screen.findByText(/Autofill done/i)
  return file
}

function confirmResumeReview() {
  fireEvent.click(screen.getByRole('checkbox', { name: /I understand resume autofill/i }))
}

describe('JobSeekerRegister resume autofill', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('gates Step 1 on the review acknowledgement', async () => {
    renderPage()
    await attachResume()
    fillPersonalStep()

    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    expect(screen.getByText('Please confirm you will review the resume autofill information')).toBeInTheDocument()
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()

    confirmResumeReview()
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()
  })

  it('clears the review error as soon as the box is checked', async () => {
    renderPage()
    await attachResume()
    fillPersonalStep()
    const error = () => screen.queryByText('Please confirm you will review the resume autofill information')

    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    expect(error()).toBeInTheDocument()

    confirmResumeReview()

    expect(error()).not.toBeInTheDocument()
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
  })

  it('advances without acknowledgement when no resume is attached', () => {
    renderPage()
    fillPersonalStep()

    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))

    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument()
  })

  it('blocks again when the acknowledgement is unchecked', async () => {
    renderPage()
    await attachResume()
    fillPersonalStep()
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    confirmResumeReview()
    fireEvent.click(screen.getByRole('checkbox', { name: /I understand resume autofill/i }))

    fireEvent.click(screen.getByRole('button', { name: /^next$/i }))

    expect(screen.getByText('Please confirm you will review the resume autofill information')).toBeInTheDocument()
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
  })

  it('re-runs autofill when the same file is picked again', async () => {
    renderPage()
    const file = await attachResume()

    fireEvent.change(screen.getByLabelText(/Autofill from resume/i), { target: { files: [file] } })

    await waitFor(() => expect(extractResumeText).toHaveBeenCalledTimes(2))
  })
})
