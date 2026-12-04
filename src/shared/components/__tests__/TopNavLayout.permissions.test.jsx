import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../../hooks/useAuth', () => ({ default: vi.fn() }))
vi.mock('../../services/notifications', () => ({ listNotifications: vi.fn() }))
vi.mock('../../services/admin', () => ({ getStats: vi.fn() }))

import useAuth from '../../hooks/useAuth'
import { listNotifications } from '../../services/notifications'
import { getStats } from '../../services/admin'
import TopNavLayout from '../TopNavLayout'

const renderNav = () => render(
  <MemoryRouter initialEntries={['/super-admin']}>
    <TopNavLayout role="super-admin" />
  </MemoryRouter>,
)

describe('TopNavLayout super-admin permission display', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listNotifications.mockResolvedValue({ data: [], unread: 0 })
    getStats.mockResolvedValue({ pendingAccreditations: 0 })
  })

  // Version skew: an API older than ADR-042 omits `permissions`. The account
  // is still the break-glass full admin, so the menu must not hide pages.
  it('treats a missing permissions field as a full administrator', () => {
    useAuth.mockReturnValue({
      user: { id: 'a1', role: 'super-admin', full_name: 'PESO Admin', email: 'admin@x.com' },
      logout: vi.fn(),
    })
    renderNav()

    expect(screen.getByText('Full administrator')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'System settings' })).toBeInTheDocument()
  })

  it('labels a tagged admin as a custom role and hides unheld pages', () => {
    useAuth.mockReturnValue({
      user: { id: 'a1', role: 'super-admin', full_name: 'PESO Admin', email: 'admin@x.com', permissions: [] },
      logout: vi.fn(),
    })
    renderNav()

    expect(screen.getByText('Custom role')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'System settings' })).toBeNull()
  })

  // User Management now hosts both the Users and Roles tabs, so either key
  // opens it. Role Management no longer has a page of its own.
  it('shows User management to a users.manage bundle and drops Role Management', () => {
    useAuth.mockReturnValue({
      user: { id: 'a1', role: 'super-admin', full_name: 'PESO Admin', email: 'admin@x.com', permissions: ['users.manage'] },
      logout: vi.fn(),
    })
    renderNav()

    expect(screen.getByRole('link', { name: 'User management' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Role Management' })).toBeNull()
  })

  it('shows User management to a roles.manage bundle', () => {
    useAuth.mockReturnValue({
      user: { id: 'a1', role: 'super-admin', full_name: 'PESO Admin', email: 'admin@x.com', permissions: ['roles.manage'] },
      logout: vi.fn(),
    })
    renderNav()

    expect(screen.getByRole('link', { name: 'User management' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Role Management' })).toBeNull()
  })

  it('shows User management to the break-glass administrator', () => {
    useAuth.mockReturnValue({
      user: { id: 'a1', role: 'super-admin', full_name: 'PESO Admin', email: 'admin@x.com' },
      logout: vi.fn(),
    })
    renderNav()

    expect(screen.getByRole('link', { name: 'User management' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Role Management' })).toBeNull()
  })

  // BH-18: the badge is the envelope's true unread total, never a count of the
  // newest 50 fetched rows.
  it('feeds the bell and the sidebar badge the envelope unread total', async () => {
    useAuth.mockReturnValue({
      user: { id: 'a1', role: 'super-admin', full_name: 'PESO Admin', email: 'admin@x.com' },
      logout: vi.fn(),
    })
    listNotifications.mockResolvedValue({
      data: [{ id: 'n1', title: 'One row', is_read: false, created_at: '2026-01-01' }],
      unread: 120,
      all: 300,
      total: 300,
      page: 1,
      pageSize: 50,
    })
    renderNav()

    const bell = await screen.findByRole('button', { name: 'Notifications (120 unread)' })
    expect(bell).toHaveTextContent('9+')
    expect(screen.getByRole('link', { name: 'Notifications' })).toHaveTextContent('120')
  })
})
