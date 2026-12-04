import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const STATS = { total: 60, seekers: 41, employers: 12, admins: 7, active: 52, suspended: 8 }

vi.mock('../../../shared/services/admin', () => ({
  listUsers: vi.fn(),
  getUserStats: vi.fn(),
  listAllAccreditations: vi.fn(),
  listRoles: vi.fn(),
  inviteUser: vi.fn(),
  updateUser: vi.fn(),
  assignRole: vi.fn(),
  assignCustomRole: vi.fn(),
  listAuditLogs: async () => ({ data: [] }),
}))

vi.mock('../../../shared/hooks/useAuth', () => ({
  default: () => ({ user: { id: 'admin-1', role: 'super-admin' } }),
}))

import { listUsers, getUserStats, listAllAccreditations, listRoles } from '../../../shared/services/admin'
import UserManagement from '../UserManagement'

// The server's C2 envelope: { data, total, page, pageSize }.
const envelope = (page) => ({
  data: Array.from({ length: 25 }, (_, i) => ({
    id: `u-${page}-${i}`,
    full_name: `Page ${page} user ${i}`,
    email: `u${page}${i}@x.test`,
    role: 'job-seeker',
    status: 'active',
    created_at: '2026-02-02T00:00:00.000Z',
  })),
  total: 60,
  page,
  pageSize: 25,
})

describe('UserManagement pagination (C2)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getUserStats.mockResolvedValue(STATS)
    listAllAccreditations.mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 100 })
    listRoles.mockResolvedValue([])
    listUsers.mockImplementation(({ page: p = 1 }) => Promise.resolve(envelope(p)))
  })

  it('fills the stat tiles from one aggregate call, never by walking every user page', async () => {
    render(<UserManagement />)
    expect(await screen.findByRole('table')).toBeInTheDocument()

    await waitFor(() => expect(getUserStats).toHaveBeenCalledTimes(1))
    // One page request for the table; no all-pages stat fan-out.
    expect(listUsers).toHaveBeenCalledTimes(1)
    expect(listUsers.mock.calls.every(([params = {}]) => params.pageSize !== 500)).toBe(true)

    const tile = (label) => screen.getByText(label).closest('div')
    expect(tile('Total system users')).toHaveTextContent('60')
    expect(tile('Job seekers')).toHaveTextContent('41')
    expect(tile('Employers')).toHaveTextContent('12')
    expect(tile('PESO administrators')).toHaveTextContent('7')
    expect(tile('Active accounts')).toHaveTextContent('52')
    expect(tile('Suspended accounts')).toHaveTextContent('8')
  })

  it('renders the envelope data and pages forward through the total', async () => {
    render(<UserManagement />)
    expect(await screen.findByRole('table')).toBeInTheDocument()

    // Page 1 rows only — the envelope's data, never the whole user table.
    expect(screen.getByText('Page 1 User 0')).toBeInTheDocument()
    expect(screen.queryByText('Page 2 User 0')).toBeNull()
    expect(screen.getByText('1–25 of 60 records')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))

    await waitFor(() => expect(listUsers).toHaveBeenCalledWith({ page: 2 }))
    expect(await screen.findByText('Page 2 User 0')).toBeInTheDocument()
    expect(screen.queryByText('Page 1 User 0')).toBeNull()
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeEnabled()
  })

  it('refetches the current page after a role assignment', async () => {
    render(<UserManagement />)
    fireEvent.click((await screen.findAllByRole('button', { name: /^actions for /i }))[0])
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Manage access' }))
    fireEvent.change(screen.getByLabelText(/assigned system role/i), { target: { value: 'sys:employer' } })
    fireEvent.change(screen.getByLabelText(/reason for change/i), { target: { value: 'Role change needed for this account.' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /i confirm this role or permission change/i }))
    fireEvent.click(screen.getByRole('button', { name: /confirm access change/i }))
    await waitFor(() => expect(listUsers).toHaveBeenCalledWith({ page: 1 }))
    // A confirmed access change refreshes the aggregate tiles too.
    await waitFor(() => expect(getUserStats).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('table')).toBeInTheDocument()
  })

  it('finds a page-2 user by name through a server-side search', async () => {
    // 26 accounts; "Zephyrina" is the 26th → only on the second server page,
    // so a client filter over page 1 could never surface her.
    const all = Array.from({ length: 26 }, (_, i) => ({
      id: `u-${i}`,
      full_name: i === 25 ? 'Zephyrina Quimby' : `User ${i}`,
      email: `u${i}@x.test`,
      role: 'job-seeker',
      status: 'active',
      created_at: '2026-02-02T00:00:00.000Z',
    }))
    listUsers.mockImplementation((params = {}) => {
      const term = (params.search || '').toLowerCase()
      const hits = term
        ? all.filter((u) => `${u.full_name} ${u.email}`.toLowerCase().includes(term))
        : all.slice(0, 25)
      return Promise.resolve({ data: hits, total: hits.length, page: params.page || 1, pageSize: 25 })
    })

    render(<UserManagement />)
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(screen.queryByText('Zephyrina Quimby')).toBeNull()

    fireEvent.change(screen.getByLabelText(/search users by name or email/i), { target: { value: 'Zephyrina' } })

    // Filtering is wired into the service call (server-side, debounced)…
    await waitFor(() => expect(listUsers).toHaveBeenCalledWith(expect.objectContaining({ search: 'Zephyrina' })))
    // …and the page-2 account now renders in the table.
    expect(await screen.findByText('Zephyrina Quimby')).toBeInTheDocument()
  })

  it('shows the seeker filters only for the job-seeker role and sends the terms', async () => {
    render(<UserManagement />)
    expect(await screen.findByRole('table')).toBeInTheDocument()
    expect(screen.queryByLabelText('Skills')).toBeNull()

    fireEvent.change(screen.getByLabelText(/assigned role/i), { target: { value: 'job-seeker' } })
    fireEvent.change(await screen.findByLabelText('Skills'), { target: { value: '  weld  ' } })
    fireEvent.change(screen.getByLabelText('Education'), { target: { value: 'BSIT' } })
    // Blank input is not sent at all.
    fireEvent.change(screen.getByLabelText('Experience'), { target: { value: '   ' } })

    await waitFor(() => expect(listUsers).toHaveBeenCalledWith(expect.objectContaining({
      role: 'job-seeker', skills: 'weld', education: 'BSIT',
    })))
    expect(listUsers.mock.calls.at(-1)[0]).not.toHaveProperty('experience')

    // Leaving the seeker role drops the terms from the request too.
    fireEvent.change(screen.getByLabelText(/assigned role/i), { target: { value: 'employer' } })
    await waitFor(() => expect(listUsers.mock.calls.at(-1)[0]).toEqual({ page: 1, role: 'employer' }))
  })
})
