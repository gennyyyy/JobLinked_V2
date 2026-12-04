import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import Login from '../Login'
import { stashApplyIntent } from '../../../shared/lib/applyIntent'

vi.mock('../../../shared/hooks/useAuth', () => ({
  default: vi.fn(),
}))

// The screens run the real service; the one seam below it is the BA client and
// the API layer.
vi.mock('../../../shared/lib/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn(), blob: vi.fn() },
  clearApiCache: vi.fn(),
  setApiIdentity: vi.fn(),
}))
vi.mock('../../../shared/lib/auth-client', async () => {
  const { authClientMock } = await import('../../../test/authClientMock')
  return { authClient: authClientMock }
})
vi.mock('../../../shared/lib/supabase', () => ({
  supabase: { auth: { getUser: vi.fn(), updateUser: vi.fn() } },
}))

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

import useAuth from '../../../shared/hooks/useAuth'
import { api } from '../../../shared/lib/api'
import { authClientMock, resetAuthClient } from '../../../test/authClientMock'

beforeEach(() => {
  captcha.siteKey = ''
  captcha.loadFails = false
  vi.clearAllMocks()
  resetAuthClient()
})

function renderLogin() {
  return render(
    <MemoryRouter>
      <Login />
    </MemoryRouter>
  )
}

const signsIn = (user = { id: '1', email: 'good@test.com' }) => {
  authClientMock.signIn.email.mockResolvedValue({ data: { user }, error: null })
  authClientMock.getSession.mockResolvedValue({ data: { user } })
  api.get.mockResolvedValue({ id: '1', role: 'employer' })
}

describe('Login', () => {
  it('renders login form', () => {
    useAuth.mockReturnValue({ user: null })
    renderLogin()
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument()
  })

  it('shows error on failed login', async () => {
    useAuth.mockReturnValue({ user: null })
    authClientMock.signIn.email.mockResolvedValue({
      data: null,
      error: { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password', status: 401 },
    })
    renderLogin()

    await userEvent.type(screen.getByLabelText(/email/i), 'bad@test.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'wrong')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))

    expect(await screen.findByText(/invalid email or password/i)).toBeInTheDocument()
  })

  it('asks an unverified account to verify its email', async () => {
    useAuth.mockReturnValue({ user: null })
    authClientMock.signIn.email.mockResolvedValue({
      data: null,
      error: { code: 'EMAIL_NOT_VERIFIED', message: 'Email not verified', status: 403 },
    })
    renderLogin()

    await userEvent.type(screen.getByLabelText(/email/i), 'new@test.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'secret123')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))

    expect(await screen.findByText(/verify your email address/i)).toBeInTheDocument()

    await userEvent.click(await screen.findByRole('button', { name: /resend verification email/i }))
    await waitFor(() => expect(authClientMock.sendVerificationEmail).toHaveBeenCalledWith({
      email: 'new@test.com',
      callbackURL: `${window.location.origin}/auth/callback`,
    }))
  })

  it('seeds the auth provider before routing after a successful login', async () => {
    const authenticate = vi.fn()
    useAuth.mockReturnValue({ user: null, authenticate })
    signsIn()
    renderLogin()

    await userEvent.type(screen.getByLabelText(/email/i), 'good@test.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'secret123')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))

    await waitFor(() => expect(authenticate).toHaveBeenCalledWith(
      expect.objectContaining({ id: '1', role: 'employer' }),
    ))
  })

  it('does not redirect when user is already logged in', () => {
    useAuth.mockReturnValue({ user: { id: '1', role: 'employer' } })
    renderLogin()
    expect(screen.queryByLabelText(/email/i)).not.toBeInTheDocument()
  })
})

describe('Login apply intent (ADR-063)', () => {
  beforeEach(() => localStorage.clear())

  function renderWithRoutes() {
    return render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/job-seeker/jobs/42" element={<div>seeker job page</div>} />
          <Route path="/job-seeker" element={<div>seeker home</div>} />
          <Route path="/employer" element={<div>employer home</div>} />
        </Routes>
      </MemoryRouter>
    )
  }

  const signsInAs = (role) => {
    authClientMock.signIn.email.mockResolvedValue({ data: { user: { id: '1' } }, error: null })
    authClientMock.getSession.mockResolvedValue({ data: { user: { id: '1', email: 'good@test.com' } } })
    api.get.mockResolvedValue({ id: '1', role })
  }

  it('lands a job-seeker on the job page after sign-in', async () => {
    useAuth.mockReturnValue({ user: null, authenticate: vi.fn() })
    signsInAs('job-seeker')
    stashApplyIntent('42')
    renderWithRoutes()
    await userEvent.type(screen.getByLabelText(/email/i), 'good@test.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'secret123')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText('seeker job page')).toBeInTheDocument()
  })

  it('does not consume the intent on a failed attempt', async () => {
    useAuth.mockReturnValue({ user: null, authenticate: vi.fn() })
    authClientMock.signIn.email.mockResolvedValueOnce({
      data: null,
      error: { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password', status: 401 },
    })
    signsInAs('job-seeker')
    stashApplyIntent('42')
    renderWithRoutes()
    await userEvent.type(screen.getByLabelText(/email/i), 'good@test.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'wrong')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText(/invalid email or password/i)).toBeInTheDocument()
    await userEvent.clear(screen.getByLabelText(/password/i))
    await userEvent.type(screen.getByLabelText(/password/i), 'secret123')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText('seeker job page')).toBeInTheDocument()
  })

  it('sends an employer to the portal home', async () => {
    useAuth.mockReturnValue({ user: null, authenticate: vi.fn() })
    signsInAs('employer')
    stashApplyIntent('42')
    renderWithRoutes()
    await userEvent.type(screen.getByLabelText(/email/i), 'good@test.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'secret123')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText('employer home')).toBeInTheDocument()
  })

  it('lands a seeker on portal home when no intent is stored', async () => {
    useAuth.mockReturnValue({ user: null, authenticate: vi.fn() })
    signsInAs('job-seeker')
    renderWithRoutes()
    await userEvent.type(screen.getByLabelText(/email/i), 'good@test.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'secret123')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText('seeker home')).toBeInTheDocument()
  })

  it('sends an already-signed-in seeker to the portal home without consuming the intent', () => {
    useAuth.mockReturnValue({ user: { id: '1', role: 'job-seeker' } })
    stashApplyIntent('42')
    renderWithRoutes()
    expect(screen.getByText('seeker home')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('joblinked:applyIntent'))).toEqual({ id: '42', at: expect.any(Number) })
  })
})

describe('Login captcha', () => {
  it('blocks submit until the verification challenge is solved', async () => {
    captcha.siteKey = 'site-key'
    useAuth.mockReturnValue({ user: null })
    renderLogin()

    await userEvent.type(screen.getByLabelText(/email/i), 'good@test.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'secret123')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))

    expect(await screen.findByText('Please complete the verification challenge.')).toBeInTheDocument()
    expect(authClientMock.signIn.email).not.toHaveBeenCalled()
  })

  it('forwards the solved token and demands a fresh one after a rejection', async () => {
    captcha.siteKey = 'site-key'
    useAuth.mockReturnValue({ user: null })
    authClientMock.signIn.email.mockResolvedValueOnce({
      data: null,
      error: { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password', status: 401 },
    })
    renderLogin()

    await userEvent.type(screen.getByLabelText(/email/i), 'good@test.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'secret123')
    await userEvent.click(screen.getByRole('button', { name: /solve captcha/i }))
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))

    await waitFor(() => expect(authClientMock.signIn.email).toHaveBeenCalledWith({
      email: 'good@test.com',
      password: 'secret123',
      fetchOptions: { headers: { 'x-captcha-response': 'captcha-token' } },
    }))
    expect(await screen.findByText(/invalid email or password/i)).toBeInTheDocument()

    // The token is single-use: a retry without a fresh challenge is blocked.
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))
    expect(await screen.findByText('Please complete the verification challenge.')).toBeInTheDocument()
    expect(authClientMock.signIn.email).toHaveBeenCalledTimes(1)
  })

  it('submits without a captcha token when the script cannot load', async () => {
    captcha.siteKey = 'site-key'
    captcha.loadFails = true
    useAuth.mockReturnValue({ user: null, authenticate: vi.fn() })
    signsIn()
    renderLogin()

    expect(await screen.findByText(/verification could not load/i)).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText(/email/i), 'good@test.com')
    await userEvent.type(screen.getByLabelText(/password/i), 'secret123')
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }))

    await waitFor(() => expect(authClientMock.signIn.email).toHaveBeenCalledWith({
      email: 'good@test.com',
      password: 'secret123',
    }))
    expect(screen.queryByText('Please complete the verification challenge.')).not.toBeInTheDocument()
  })
})
