import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act, fireEvent, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../../hooks/useAuth', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, default: vi.fn() }
})
vi.mock('../NotificationBell', () => ({ default: () => null }))
vi.mock('../../services/notifications', () => ({ listNotifications: vi.fn().mockResolvedValue({ data: [] }) }))
vi.mock('../../services/admin', () => ({ getStats: vi.fn().mockResolvedValue({ pendingAccreditations: 0 }) }))

import useAuth from '../../hooks/useAuth'
import TopNavLayout from '../TopNavLayout'

function renderLayout(path, props = {}) {
  const logout = vi.fn().mockResolvedValue()
  useAuth.mockReturnValue({ user: { id: 'u1', full_name: 'Gabriel Mendoza', permissions: null }, logout })
  return { ...render(
    <MemoryRouter initialEntries={[path]}>
      <TopNavLayout role="super-admin" roleLabel="PESO Admin" homeTo="/super-admin" {...props} />
    </MemoryRouter>,
  ), logout }
}

describe('Portal shell logo target', () => {
  it('links the logo to the portal home, not the session-destroying public home', () => {
    renderLayout('/super-admin')
    expect(screen.getByRole('link', { name: /joblinked home/i })).toHaveAttribute('href', '/super-admin')
  })

  it('uses the role home for an employer portal', () => {
    useAuth.mockReturnValue({ user: { id: 'e1', role: 'employer', full_name: 'Acme HR' }, logout: vi.fn() })
    render(
      <MemoryRouter initialEntries={['/employer']}>
        <TopNavLayout role="employer" />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: /joblinked home/i })).toHaveAttribute('href', '/employer')
  })
})

describe('Portal shell AFK modal button order', () => {
  it('keeps the primary "Stay Signed In" action on the right', () => {
    vi.useFakeTimers()
    try {
      renderLayout('/super-admin')
      act(() => { vi.advanceTimersByTime(4 * 60 * 1000) })
      const dialog = within(screen.getByRole('dialog'))
      const stay = dialog.getByRole('button', { name: /stay signed in/i })
      const out = dialog.getByRole('button', { name: /sign out/i })
      expect(stay.compareDocumentPosition(out) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Portal shell sign out', () => {
  it('renders one Sign out button in the header that ends the session', async () => {
    const { logout } = renderLayout('/super-admin')
    const buttons = screen.getAllByRole('button', { name: /sign out/i })
    expect(buttons).toHaveLength(1)
    await act(async () => { fireEvent.click(buttons[0]) })
    expect(logout).toHaveBeenCalledTimes(1)
  })
})

describe('Portal shell dashboard footer', () => {
  it('renders the minimal footer on every portal page through the shared layout', () => {
    renderLayout('/super-admin')
    expect(screen.getByText('JobLinked · Santa Maria, Bulacan')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Privacy Notice' })).toHaveAttribute('href', '/privacy')
    expect(screen.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms')
  })
})

describe('Portal shell navigation', () => {
  beforeEach(() => vi.clearAllMocks())
  it('renders the reference admin navigation landmark and items', () => {
    renderLayout('/super-admin')
    const nav = screen.getByRole('navigation', { name: 'PESO Admin navigation' })
    expect(nav).toHaveTextContent('Overview')
    expect(nav).toHaveTextContent('User management')
    expect(nav).toHaveTextContent('System settings')
  })

  it('exposes the hamburger with an accessible name', () => {
    renderLayout('/super-admin')
    expect(screen.getByRole('button', { name: /open workspace navigation/i })).toBeInTheDocument()
  })

  it('centers the compact logo when collapsed', () => {
    renderLayout('/super-admin')
    const collapseBtn = screen.getByRole('button', { name: /collapse sidebar/i })
    fireEvent.click(collapseBtn)
    const logoRow = screen.getByRole('navigation', { name: /PESO Admin navigation/i }).previousElementSibling
    expect(logoRow).toHaveClass('justify-center')
  })

  it('keeps nav labels mounted but visually hidden when collapsed', () => {
    renderLayout('/super-admin')
    const collapseBtn = screen.getByRole('button', { name: /collapse sidebar/i })

    // Expanded: label group is the NavLink's first span child, visible, no clip classes.
    const overview = screen.getByRole('link', { name: 'Overview' })
    const group = overview.querySelector('span')
    expect(group).not.toHaveClass('max-w-0')
    expect(group).not.toHaveClass('opacity-0')

    fireEvent.click(collapseBtn)

    // Collapsed: label group still mounted (nav textContent keeps 'Overview'),
    // but clipped and faded instead of unmounted.
    const collapsedLink = screen.getByRole('link', { name: 'Overview' })
    expect(screen.getByRole('navigation', { name: 'PESO Admin navigation' })).toHaveTextContent('Overview')
    const collapsedGroup = collapsedLink.querySelector('span')
    expect(collapsedGroup).toHaveClass('max-w-0')
    expect(collapsedGroup).toHaveClass('opacity-0')
    expect(collapsedLink).toHaveClass('gap-0')
  })

  it('fetches notifications and admin stats once, even after navigating', async () => {
    const { listNotifications } = await import('../../services/notifications')
    const { getStats } = await import('../../services/admin')
    renderLayout('/super-admin')
    await act(async () => {})
    expect(listNotifications).toHaveBeenCalledTimes(1)
    expect(getStats).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('link', { name: /user management/i }))
    await act(async () => {})
    expect(listNotifications).toHaveBeenCalledTimes(1)
    expect(getStats).toHaveBeenCalledTimes(1)
  })
})

describe('Portal shell help widget', () => {
  it('renders the help chat once for a signed-in user', () => {
    renderLayout('/super-admin')
    expect(screen.getAllByRole('button', { name: 'Open help chat' })).toHaveLength(1)
  })

  it('hides the help chat when no user is signed in', () => {
    useAuth.mockReturnValue({ user: null, logout: vi.fn() })
    render(
      <MemoryRouter initialEntries={['/super-admin']}>
        <TopNavLayout role="super-admin" />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('button', { name: 'Open help chat' })).toBeNull()
  })

  it('hides the help chat for a signed-in but unprovisioned user', () => {
    useAuth.mockReturnValue({ user: { id: 'u1', full_name: 'Someone' }, needsProvisioning: true, logout: vi.fn() })
    render(
      <MemoryRouter initialEntries={['/super-admin']}>
        <TopNavLayout role="super-admin" />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('button', { name: 'Open help chat' })).toBeNull()
  })
})
