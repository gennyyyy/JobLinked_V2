import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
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
})
