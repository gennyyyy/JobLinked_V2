import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import DangerZonePanel from '../DangerZonePanel'
import AccountSettings from '../AccountSettings'

vi.mock('../../../shared/hooks/useAuth', () => ({ default: vi.fn() }))
vi.mock('../../../shared/services/account', () => ({
  getPreferences: vi.fn(),
  updatePreferences: vi.fn(),
  exportAccount: vi.fn(),
  eraseAccount: vi.fn(),
}))

import useAuth from '../../../shared/hooks/useAuth'
import { getPreferences, eraseAccount } from '../../../shared/services/account'

describe('AccountSettings danger zone', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuth.mockReturnValue({ user: { id: 'u1', role: 'job-seeker', email: 'seeker@example.com' } })
    getPreferences.mockResolvedValue({ application_updates: true, community_announcements: true })
    eraseAccount.mockResolvedValue(undefined)
    Object.defineProperty(window, 'location', {
      value: { href: 'http://localhost/', assign: vi.fn() },
      writable: true,
      configurable: true,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // The opener button stays mounted behind the overlay, so every modal query
  // goes through the returned dialog; unscoped "delete account permanently"
  // queries would match both the opener and the confirm button.
  function openDialog() {
    fireEvent.click(screen.getByRole('button', { name: /delete account permanently/i }))
    return screen.getByRole('dialog')
  }

  it('requires DELETE plus a 30s cooldown before erasing, then redirects home', async () => {
    vi.useFakeTimers()
    render(<MemoryRouter><DangerZonePanel /></MemoryRouter>)

    const dialog = openDialog()
    expect(within(dialog).getByText(/resume files and profile photo/i)).toBeInTheDocument()
    const input = within(dialog).getByLabelText(/type delete to confirm/i)
    const confirm = within(dialog).getByRole('button', { name: /delete account permanently/i })
    expect(confirm).toBeDisabled()

    fireEvent.change(input, { target: { value: 'delete' } })
    expect(confirm).toBeDisabled()

    fireEvent.change(input, { target: { value: 'DELETE' } })
    expect(confirm).toHaveAccessibleName(/delete account permanently \(30s\)/i)
    expect(confirm).toBeDisabled()

    act(() => { vi.advanceTimersByTime(29_000) })
    expect(confirm).toHaveAccessibleName(/delete account permanently \(1s\)/i)
    expect(confirm).toBeDisabled()

    act(() => { vi.advanceTimersByTime(1_000) })
    expect(confirm).toBeEnabled()
    expect(confirm).not.toHaveTextContent(/\(\d+s\)/)

    vi.useRealTimers()
    fireEvent.click(confirm)

    await waitFor(() => expect(eraseAccount).toHaveBeenCalledTimes(1))
    expect(window.location.assign).toHaveBeenCalledWith('/')
  })

  it('shows the server message when erasure fails', async () => {
    eraseAccount.mockRejectedValueOnce(new Error('Cannot erase this account'))
    vi.useFakeTimers()
    render(<MemoryRouter><DangerZonePanel /></MemoryRouter>)

    const dialog = openDialog()
    fireEvent.change(within(dialog).getByLabelText(/type delete to confirm/i), { target: { value: 'DELETE' } })
    act(() => { vi.advanceTimersByTime(30_000) })
    const confirm = within(dialog).getByRole('button', { name: /delete account permanently/i })
    expect(confirm).toBeEnabled()

    vi.useRealTimers()
    fireEvent.click(confirm)

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Cannot erase this account')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(window.location.assign).not.toHaveBeenCalled()
  })

  it('restarts the cooldown when the keyword is edited', () => {
    vi.useFakeTimers()
    render(<MemoryRouter><DangerZonePanel /></MemoryRouter>)

    const dialog = openDialog()
    const input = within(dialog).getByLabelText(/type delete to confirm/i)
    const confirm = within(dialog).getByRole('button', { name: /delete account permanently/i })

    fireEvent.change(input, { target: { value: 'DELETE' } })
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(confirm).toHaveAccessibleName(/delete account permanently \(20s\)/i)
    expect(confirm).toBeDisabled()

    fireEvent.change(input, { target: { value: 'DEL' } })
    expect(confirm).toBeDisabled()
    expect(confirm).not.toHaveTextContent(/\(\d+s\)/)

    fireEvent.change(input, { target: { value: 'DELETE' } })
    expect(confirm).toHaveAccessibleName(/delete account permanently \(30s\)/i)
    expect(confirm).toBeDisabled()
  })

  it('cancel resets keyword and cooldown; reopening starts fresh', () => {
    vi.useFakeTimers()
    render(<MemoryRouter><DangerZonePanel /></MemoryRouter>)

    let dialog = openDialog()
    fireEvent.change(within(dialog).getByLabelText(/type delete to confirm/i), { target: { value: 'DELETE' } })
    act(() => { vi.advanceTimersByTime(5_000) })
    expect(within(dialog).getByRole('button', { name: /delete account permanently/i }))
      .toHaveAccessibleName(/delete account permanently \(25s\)/i)

    fireEvent.click(within(dialog).getByRole('button', { name: /cancel/i }))
    expect(screen.queryByRole('dialog')).toBeNull()

    dialog = openDialog()
    expect(within(dialog).getByLabelText(/type delete to confirm/i)).toHaveValue('')
    const confirm = within(dialog).getByRole('button', { name: /delete account permanently/i })
    expect(confirm).toBeDisabled()
    expect(confirm).not.toHaveTextContent(/\(\d+s\)/)
  })

  it('employer sees the employer disclosure list', () => {
    useAuth.mockReturnValue({ user: { id: 'u2', role: 'employer', email: 'employer@example.com' } })
    render(<MemoryRouter><DangerZonePanel /></MemoryRouter>)

    const dialog = openDialog()
    expect(within(dialog).getByText(/all job postings/i)).toBeInTheDocument()
    expect(within(dialog).queryByText(/resume files and profile photo/i)).toBeNull()
  })

  it('does not offer erasure to staff accounts', () => {
    useAuth.mockReturnValue({ user: { id: 'u1', role: 'super-admin' } })
    render(<MemoryRouter><DangerZonePanel /></MemoryRouter>)

    expect(screen.getByText('Danger zone')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /delete account permanently/i })).toBeNull()
  })

  it('renders the danger zone for a job-seeker account', async () => {
    render(<MemoryRouter><AccountSettings /></MemoryRouter>)

    expect(await screen.findByText('Account overview')).toBeInTheDocument()
    expect(await screen.findByText('Danger zone')).toBeInTheDocument()
  })

  it('does not render the danger zone for a super-admin account', async () => {
    useAuth.mockReturnValue({ user: { id: 'u1', role: 'super-admin', email: 'admin@example.com' } })
    render(<MemoryRouter><AccountSettings /></MemoryRouter>)

    expect(await screen.findByText('Account overview')).toBeInTheDocument()
    expect(screen.queryByText('Danger zone')).toBeNull()
  })
})
