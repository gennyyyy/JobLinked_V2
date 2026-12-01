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

  it('blocks the save and shows the rule when the last name has a number', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/last name/i), { target: { value: 'Reyes2' } })
    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    expect(await screen.findByText(INVALID_NAME)).toBeInTheDocument()
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('blocks the save and shows the rule when the first name has a symbol', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: 'An@a' } })
    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    expect(await screen.findByText(INVALID_NAME)).toBeInTheDocument()
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('shows the rule on both fields when first and last names are invalid together', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: 'An@a' } })
    fireEvent.change(screen.getByLabelText(/last name/i), { target: { value: 'Reyes2' } })
    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    expect(await screen.findAllByText(INVALID_NAME)).toHaveLength(2)
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('blocks the save and shows the rule when the middle name has a number', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/middle name/i), { target: { value: 'Santos2' } })
    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    expect(await screen.findByText(INVALID_NAME)).toBeInTheDocument()
    expect(screen.getByLabelText(/middle name/i)).toHaveAttribute('aria-invalid', 'true')
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('blocks the save and shows the rule when the suffix has a number', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/suffix/i), { target: { value: 'Jr2' } })
    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    expect(await screen.findByText(INVALID_NAME)).toBeInTheDocument()
    expect(screen.getByLabelText(/suffix/i)).toHaveAttribute('aria-invalid', 'true')
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('saves a period-bearing suffix', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText(/suffix/i), { target: { value: 'Jr.' } })
    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(screen.queryByText(INVALID_NAME)).not.toBeInTheDocument()
    expect(updateProfile).toHaveBeenCalledWith('a1', expect.objectContaining({ suffix: 'jr.' }))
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
