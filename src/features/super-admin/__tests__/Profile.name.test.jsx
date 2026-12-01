import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Profile from '../Profile'

vi.mock('../../../shared/hooks/useAuth', () => ({ default: vi.fn() }))
vi.mock('../../../shared/services/auth', () => ({
  updateProfile: vi.fn(),
  changeEmail: vi.fn(),
  listMfaFactors: vi.fn(),
  enrollMfa: vi.fn(),
  verifyMfaEnrollment: vi.fn(),
  unenrollMfa: vi.fn(),
}))
vi.mock('../../../shared/services/account', () => ({
  revokeAllSessions: vi.fn(),
  getPreferences: vi.fn().mockResolvedValue({ application_updates: true, community_announcements: true }),
  updatePreferences: vi.fn(),
  exportAccount: vi.fn(),
}))
vi.mock('../../../shared/components/ChangePassword', () => ({ default: () => <div>ChangePassword</div> }))

import useAuth from '../../../shared/hooks/useAuth'
import { updateProfile, listMfaFactors } from '../../../shared/services/auth'

const INVALID_NAME = 'Use letters only — numbers and symbols are not allowed.'

describe('super-admin Profile name rule', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuth.mockReturnValue({
      user: {
        id: 'a1', full_name: 'Adrian Cruz', email: 'admin@example.com', first_name: 'Adrian', last_name: 'Cruz',
      },
      refreshUser: vi.fn(),
    })
    updateProfile.mockResolvedValue({})
    listMfaFactors.mockResolvedValue([])
  })

  it('strips a number typed into the last name and saves', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)
    const last = screen.getByLabelText(/last name/i)
    fireEvent.change(last, { target: { value: 'Reyes2' } })
    expect(last).toHaveValue('Reyes')

    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('a1', expect.objectContaining({ last_name: 'reyes' }))
    expect(screen.queryByText(INVALID_NAME)).not.toBeInTheDocument()
  })

  it('strips a symbol typed into the first name and saves', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)
    const first = screen.getByLabelText(/first name/i)
    fireEvent.change(first, { target: { value: 'An@a' } })
    expect(first).toHaveValue('Ana')

    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('a1', expect.objectContaining({ first_name: 'ana' }))
    expect(screen.queryByText(INVALID_NAME)).not.toBeInTheDocument()
  })

  it('strips a number typed into the middle name and the suffix and saves', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)
    const middle = screen.getByLabelText(/middle name/i)
    const suffix = screen.getByLabelText(/suffix/i)
    fireEvent.change(middle, { target: { value: 'Santos2' } })
    fireEvent.change(suffix, { target: { value: 'Jr2' } })

    expect(middle).toHaveValue('Santos')
    expect(suffix).toHaveValue('Jr')
    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('a1', expect.objectContaining({
      middle_name: 'santos',
      suffix: 'jr',
    }))
    expect(screen.queryByText(INVALID_NAME)).not.toBeInTheDocument()
  })

  it('saves a period-bearing suffix', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/suffix/i), { target: { value: 'Jr.' } })
    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(screen.queryByText(INVALID_NAME)).not.toBeInTheDocument()
    expect(updateProfile).toHaveBeenCalledWith('a1', expect.objectContaining({ suffix: 'jr.' }))
  })

  it('still blocks the save when an unlocked field holds a stored invalid name', async () => {
    useAuth.mockReturnValue({
      user: {
        id: 'a1', full_name: 'Adrian2 Cruz', email: 'admin@example.com',
        first_name: 'Adrian2', last_name: 'Cruz',
      },
      refreshUser: vi.fn(),
    })
    render(<MemoryRouter><Profile /></MemoryRouter>)
    expect(screen.getByLabelText(/first name/i)).toHaveValue('Adrian2')

    // Editing another field must not launder the stored value past the guard.
    fireEvent.change(screen.getByLabelText(/last name/i), { target: { value: 'Reyes' } })
    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    expect(await screen.findByText(INVALID_NAME)).toBeInTheDocument()
    expect(screen.getByLabelText(/first name/i)).toHaveAttribute('aria-invalid', 'true')
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('omits every name key from the payload while the ADR-058 lock is active', async () => {
    useAuth.mockReturnValue({
      user: {
        id: 'a1', full_name: 'Adrian Santos2 Cruz', email: 'admin@example.com',
        first_name: 'Adrian', middle_name: 'Santos2', last_name: 'Cruz',
        name_changed_at: new Date().toISOString(),
      },
      refreshUser: vi.fn(),
    })
    const { container } = render(<MemoryRouter><Profile /></MemoryRouter>)
    expect(screen.getByLabelText(/middle name/i)).toBeDisabled()

    // Locked fields are disabled, so the form itself is the only submit path.
    fireEvent.submit(container.querySelector('form'))

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    const payload = updateProfile.mock.calls[0][1]
    for (const key of ['first_name', 'middle_name', 'last_name', 'suffix']) {
      expect(payload).not.toHaveProperty(key)
    }
    expect(screen.queryByText(INVALID_NAME)).not.toBeInTheDocument()
  })

  it('hides the save button again when an edit is reverted', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)
    const first = screen.getByLabelText(/first name/i)

    fireEvent.change(first, { target: { value: 'Adriana' } })
    expect(screen.getByRole('button', { name: /save profile/i })).toBeEnabled()

    fireEvent.change(first, { target: { value: 'Adrian' } })
    expect(screen.queryByRole('button', { name: /save profile/i })).not.toBeInTheDocument()
  })

  it('shows the save button only while the form has unsaved edits', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)
    expect(screen.queryByRole('button', { name: /save profile/i })).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: 'Adriana' } })
    expect(screen.getByRole('button', { name: /save profile/i })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))
    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('button', { name: /save profile/i })).not.toBeInTheDocument())
  })
})
