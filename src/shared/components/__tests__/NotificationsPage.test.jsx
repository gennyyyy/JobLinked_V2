import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import userEvent from '@testing-library/user-event'

vi.mock('../../hooks/useAuth', () => ({ default: vi.fn() }))
vi.mock('../../services/notifications', () => ({
  listNotifications: vi.fn(),
  markRead: vi.fn(),
  markAllRead: vi.fn(),
  deleteNotification: vi.fn(),
}))

import useAuth from '../../hooks/useAuth'
import { listNotifications, markRead, deleteNotification } from '../../services/notifications'
import NotificationsPage from '../NotificationsPage'
import { resolveNotificationLink } from '../../utils/notificationLinks'

const rows = [
  { id: 'n1', title: 'First', message: 'Hello', type: 'info', is_read: false, created_at: '2026-01-01' },
  { id: 'n2', title: 'Second', message: 'World', type: 'info', is_read: false, created_at: '2026-01-02' },
]

// GET /notifications/mine answers { data, total, unread, all, page, pageSize }.
const envelope = (data, overrides = {}) => ({
  data,
  total: overrides.total ?? data.length,
  unread: overrides.unread ?? data.filter((n) => !n.is_read).length,
  all: overrides.all ?? data.length,
  page: overrides.page ?? 1,
  pageSize: 8,
})

const lastListCall = () => listNotifications.mock.calls.at(-1)

describe('NotificationsPage delete', () => {
  const renderPage = (ui = <NotificationsPage />) =>
    render(<MemoryRouter>{ui}</MemoryRouter>)

  beforeEach(() => {
    vi.clearAllMocks()
    useAuth.mockReturnValue({ user: { id: 'u1' } })
    listNotifications.mockResolvedValue(envelope(rows))
    deleteNotification.mockResolvedValue({ deleted: true })
  })

  it('bulk actions are hidden until a row is selected', async () => {
    renderPage()
    await screen.findByText('First')
    expect(screen.queryByRole('button', { name: 'Mark selected as read' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete selected' })).toBeNull()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select notification First' }))
    expect(screen.getByRole('button', { name: 'Mark selected as read' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete selected' })).toBeTruthy()
  })

  it('Mark selected as read calls markRead for each selected id and clears the selection', async () => {
    markRead.mockResolvedValue({ ok: true })
    renderPage()
    await screen.findByText('First')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select notification First' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select notification Second' }))
    await userEvent.click(screen.getByRole('button', { name: 'Mark selected as read' }))
    await waitFor(() => expect(markRead).toHaveBeenCalledTimes(2))
    expect(markRead).toHaveBeenCalledWith('n1')
    expect(markRead).toHaveBeenCalledWith('n2')
    expect(screen.queryByRole('button', { name: 'Mark selected as read' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete selected' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mark read' })).toBeNull()
    expect(await screen.findByText('2 notification(s) marked as read.')).toBeTruthy()
  })

  it('switching tabs clears the selection and hides the bulk actions', async () => {
    renderPage()
    await screen.findByText('First')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select notification First' }))
    expect(screen.getByRole('button', { name: 'Delete selected' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Unread (2)' }))
    await waitFor(() => expect(lastListCall()[1]).toMatchObject({ unreadOnly: true, page: 1 }))
    expect(screen.getByRole('checkbox', { name: 'Select notification First' })).not.toBeChecked()
    expect(screen.queryByRole('button', { name: 'Mark selected as read' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete selected' })).toBeNull()
  })

  it('Select all selects every row and shows Delete selected', async () => {
    renderPage()
    await screen.findByText('First')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all notifications' }))
    expect(screen.getByRole('checkbox', { name: 'Select notification First' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Select notification Second' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Delete selected' })).toBeTruthy()
  })

  it('Select all again clears the selection', async () => {
    renderPage()
    await screen.findByText('First')
    const all = screen.getByRole('checkbox', { name: 'Select all notifications' })
    await userEvent.click(all)
    await userEvent.click(all)
    expect(screen.getByRole('checkbox', { name: 'Select notification First' })).not.toBeChecked()
    expect(screen.queryByRole('button', { name: 'Delete selected' })).toBeNull()
  })

  it('Select all is indeterminate when only some rows are selected', async () => {
    renderPage()
    await screen.findByText('First')
    const all = screen.getByRole('checkbox', { name: 'Select all notifications' })
    expect(all.indeterminate).toBe(false)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select notification First' }))
    expect(all.indeterminate).toBe(true)
  })

  it('row shows the message body and its date', async () => {
    listNotifications.mockResolvedValue(envelope([
      { id: 'n9', title: 'Placed', message: 'Hello', type: 'application', is_read: false, created_at: '2026-01-01' },
    ]))
    renderPage()
    await screen.findByText('Placed')
    expect(screen.getByText('Hello')).toBeTruthy()
    expect(screen.getByText(/Jan 1, 2026/)).toBeTruthy()
  })

  it('bulk delete removes selected', async () => {
    renderPage()
    await screen.findByText('First')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select notification First' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select notification Second' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete selected' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteNotification).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('First')).toBeNull()
    expect(screen.queryByText('Second')).toBeNull()
    expect(await screen.findByText('2 notification(s) deleted.')).toBeTruthy()
  })

  it('partial failure removes only successes and shows error', async () => {
    deleteNotification.mockImplementation((id) =>
      id === 'n1' ? Promise.resolve({ deleted: true }) : Promise.reject(new Error('boom'))
    )
    renderPage()
    await screen.findByText('First')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select notification First' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select notification Second' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete selected' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteNotification).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('First')).toBeNull()
    expect(screen.getByText('Second')).toBeTruthy()
    expect(await screen.findByText('Deleted 1 of 2, 1 failed')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete selected' })).toBeEnabled()
  })

  it('Select all then uncheck one row is indeterminate', async () => {
    renderPage()
    await screen.findByText('First')
    const all = screen.getByRole('checkbox', { name: 'Select all notifications' })
    await userEvent.click(all)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select notification First' }))
    expect(all.indeterminate).toBe(true)
  })

  it('Unread tab asks the server for unread rows and Select all covers only that page', async () => {
    const allRows = [
      { id: 'u1', title: 'Unread A', message: 'm', type: 'info', is_read: false, created_at: '2026-01-01' },
      { id: 'u2', title: 'Unread B', message: 'm', type: 'info', is_read: false, created_at: '2026-01-02' },
      { id: 'r1', title: 'Read A', message: 'm', type: 'info', is_read: true, created_at: '2026-01-03' },
      { id: 'r2', title: 'Read B', message: 'm', type: 'info', is_read: true, created_at: '2026-01-04' },
    ]
    const unreadRows = allRows.filter((n) => !n.is_read)
    listNotifications
      .mockResolvedValueOnce(envelope(allRows))
      .mockResolvedValueOnce(envelope(unreadRows, { all: 4, unread: 2, total: 2 }))
    renderPage()
    await screen.findByText('Unread A')
    expect(screen.getByRole('button', { name: 'All (4)' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Unread (2)' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Unread (2)' }))
    await waitFor(() =>
      expect(lastListCall()[1]).toEqual({ unreadOnly: true, search: '', page: 1, pageSize: 8 }))
    await waitFor(() => expect(screen.queryByText('Read A')).toBeNull())
    expect(await screen.findByText('Unread A')).toBeTruthy()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all notifications' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete selected' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteNotification).toHaveBeenCalledTimes(2))
    expect(deleteNotification).toHaveBeenCalledWith('u1')
    expect(deleteNotification).toHaveBeenCalledWith('u2')
    expect(deleteNotification).not.toHaveBeenCalledWith('r1')
    expect(deleteNotification).not.toHaveBeenCalledWith('r2')
  })

  it('shows the empty state and no selection controls with zero notifications', async () => {
    listNotifications.mockResolvedValue(envelope([]))
    renderPage()
    await screen.findByText('No notifications yet.')
    expect(screen.queryByRole('checkbox', { name: 'Select all notifications' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete selected' })).toBeNull()
  })

  it('distinguishes no unread from no search matches', async () => {
    listNotifications
      .mockResolvedValueOnce(envelope(rows, { all: 4, unread: 2, total: 4 }))
      .mockResolvedValueOnce(envelope([], { all: 4, unread: 0, total: 0 }))
      .mockResolvedValueOnce(envelope([], { all: 12, unread: 2, total: 0 }))
    renderPage()
    await screen.findByText('First')

    await userEvent.click(screen.getByRole('button', { name: 'Unread (2)' }))
    expect(await screen.findByText('No unread notifications.')).toBeTruthy()

    await userEvent.type(screen.getByLabelText('Search notifications'), 'permit')
    expect(await screen.findByText('No notifications match this search.')).toBeTruthy()
  })

  it('View details renders an SPA link to the stored destination', async () => {
    listNotifications.mockResolvedValue(envelope([
      { id: 'n9', title: 'Placed', message: 'ok', type: 'application', is_read: false, created_at: '2026-01-01', link: '/job-seeker/applications' },
    ]))
    renderPage()
    const link = await screen.findByRole('link', { name: /view details/i })
    expect(link).toHaveAttribute('href', '/job-seeker/applications')
  })

  it('View details marks the notification read on click', async () => {
    markRead.mockResolvedValue({ ok: true })
    listNotifications.mockResolvedValue(envelope([
      { id: 'n9', title: 'Placed', message: 'ok', type: 'application', is_read: false, created_at: '2026-01-01', link: '/job-seeker/applications' },
    ]))
    renderPage()
    await userEvent.click(await screen.findByRole('link', { name: /view details/i }))
    await waitFor(() => expect(markRead).toHaveBeenCalledWith('n9'))
  })

  it('hides View details for external or malformed links', async () => {
    listNotifications.mockResolvedValue(envelope([
      { id: 'x1', title: 'Bad', message: 'm', type: 'system', is_read: false, created_at: '2026-01-01', link: 'https://evil.example/x' },
      { id: 'x2', title: 'Worse', message: 'm', type: 'system', is_read: false, created_at: '2026-01-01', link: 'javascript:alert(1)' },
    ]))
    renderPage()
    await screen.findByText('Bad')
    expect(screen.queryByRole('link', { name: /view details/i })).toBeNull()
  })

  it('tabs and the panel header use the server totals, not the page length', async () => {
    listNotifications.mockResolvedValue(envelope(rows, { all: 40, unread: 5, total: 40 }))
    renderPage()
    await screen.findByText('First')
    expect(screen.getByRole('button', { name: 'All (40)' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Unread (5)' })).toBeTruthy()
    expect(screen.getByText('5 unread · 40 total')).toBeTruthy()
  })

  it('pages on the server: Next requests page 2, the Pager shows the true total, and the selection clears', async () => {
    const pageOne = Array.from({ length: 8 }, (_, i) => ({
      id: `p${i + 1}`,
      title: `Notice ${i + 1}`,
      message: 'm',
      type: 'info',
      is_read: true,
      created_at: '2026-01-01',
    }))
    const pageTwo = [
      { ...pageOne[0], id: 'p9', title: 'Notice 9' },
      { ...pageOne[0], id: 'p10', title: 'Notice 10' },
    ]
    listNotifications
      .mockResolvedValueOnce(envelope(pageOne, { total: 10 }))
      .mockResolvedValueOnce(envelope(pageTwo, { total: 10, page: 2 }))
    renderPage()
    await screen.findByText('Notice 1')
    expect(screen.getByText('1–8 of 10 notifications')).toBeTruthy()

    await userEvent.click(screen.getByRole('checkbox', { name: 'Select notification Notice 1' }))
    expect(screen.getByRole('button', { name: 'Delete selected' })).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() =>
      expect(lastListCall()[1]).toEqual({ unreadOnly: false, search: '', page: 2, pageSize: 8 }))
    expect(await screen.findByText('Notice 9')).toBeTruthy()
    expect(screen.queryByText('Notice 1')).toBeNull()
    expect(screen.getByText('9–10 of 10 notifications')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Delete selected' })).toBeNull()
  })

  it('marking the only row on unread page 2 read steps back to page 1', async () => {
    const unreadPageOne = Array.from({ length: 8 }, (_, i) => ({
      id: `u${i + 1}`,
      title: `Unread ${i + 1}`,
      message: 'm',
      type: 'info',
      is_read: false,
      created_at: '2026-01-01',
    }))
    const unreadPageTwo = [{ ...unreadPageOne[0], id: 'u9', title: 'Unread 9' }]
    markRead.mockResolvedValue({ ok: true })
    listNotifications
      .mockResolvedValueOnce(envelope(rows, { all: 9, unread: 9, total: 9 }))
      .mockResolvedValueOnce(envelope(unreadPageOne, { all: 9, unread: 9, total: 9 }))
      .mockResolvedValueOnce(envelope(unreadPageTwo, { all: 9, unread: 9, total: 9, page: 2 }))
      .mockResolvedValueOnce(envelope(unreadPageOne, { all: 9, unread: 8, total: 8 }))
    renderPage()
    await screen.findByText('First')
    await userEvent.click(screen.getByRole('button', { name: 'Unread (9)' }))
    await screen.findByText('Unread 1')
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() =>
      expect(lastListCall()[1]).toEqual({ unreadOnly: true, search: '', page: 2, pageSize: 8 }))
    await screen.findByText('Unread 9')

    await userEvent.click(screen.getByRole('button', { name: 'Mark read' }))

    await waitFor(() => expect(markRead).toHaveBeenCalledWith('u9'))
    await waitFor(() =>
      expect(lastListCall()[1]).toEqual({ unreadOnly: true, search: '', page: 1, pageSize: 8 }))
    expect(await screen.findByText('Unread 1')).toBeTruthy()
  })

  it('bulk mark-read on unread page 2 steps back to page 1 when the page empties', async () => {
    const unreadPageOne = Array.from({ length: 8 }, (_, i) => ({
      id: `b${i + 1}`,
      title: `Bulk ${i + 1}`,
      message: 'm',
      type: 'info',
      is_read: false,
      created_at: '2026-01-01',
    }))
    const unreadPageTwo = [{ ...unreadPageOne[0], id: 'b9', title: 'Bulk 9' }]
    markRead.mockResolvedValue({ ok: true })
    listNotifications
      .mockResolvedValueOnce(envelope(rows, { all: 9, unread: 9, total: 9 }))
      .mockResolvedValueOnce(envelope(unreadPageOne, { all: 9, unread: 9, total: 9 }))
      .mockResolvedValueOnce(envelope(unreadPageTwo, { all: 9, unread: 9, total: 9, page: 2 }))
      .mockResolvedValueOnce(envelope(unreadPageOne, { all: 9, unread: 8, total: 8 }))
    renderPage()
    await screen.findByText('First')
    await userEvent.click(screen.getByRole('button', { name: 'Unread (9)' }))
    await screen.findByText('Bulk 1')
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() =>
      expect(lastListCall()[1]).toEqual({ unreadOnly: true, search: '', page: 2, pageSize: 8 }))
    await screen.findByText('Bulk 9')

    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all notifications' }))
    await userEvent.click(screen.getByRole('button', { name: 'Mark selected as read' }))

    await waitFor(() => expect(markRead).toHaveBeenCalledWith('b9'))
    await waitFor(() =>
      expect(lastListCall()[1]).toEqual({ unreadOnly: true, search: '', page: 1, pageSize: 8 }))
    expect(await screen.findByText('Bulk 1')).toBeTruthy()
  })

  it('debounces search and resets to page 1 when the query lands', async () => {
    const pageTwo = Array.from({ length: 8 }, (_, i) => ({
      id: `q${i + 1}`,
      title: `Item ${i + 1}`,
      message: 'm',
      type: 'info',
      is_read: true,
      created_at: '2026-01-01',
    }))
    listNotifications
      .mockResolvedValueOnce(envelope(pageTwo, { total: 20 }))
      .mockResolvedValueOnce(envelope(pageTwo, { total: 20, page: 2 }))
      .mockResolvedValueOnce(envelope([], { all: 20, unread: 3, total: 0 }))
    renderPage()
    await screen.findByText('Item 1')
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() => expect(lastListCall()[1]).toMatchObject({ page: 2 }))

    await userEvent.type(screen.getByLabelText('Search notifications'), 'permit')
    await waitFor(
      () => expect(lastListCall()[1]).toEqual({ unreadOnly: false, search: 'permit', page: 1, pageSize: 8 }),
      { timeout: 2000 },
    )
    expect(listNotifications).not.toHaveBeenCalledWith('u1', expect.objectContaining({ page: 2, search: 'permit' }))
    expect(await screen.findByText('No notifications match this search.')).toBeTruthy()
  })

  it('Pager next keeps the active search and tab filter', async () => {
    const searchRows = Array.from({ length: 8 }, (_, i) => ({
      id: `s${i + 1}`,
      title: `Match ${i + 1}`,
      message: 'm',
      type: 'info',
      is_read: false,
      created_at: '2026-01-01',
    }))
    listNotifications
      .mockResolvedValueOnce(envelope(rows))
      .mockResolvedValueOnce(envelope(searchRows, { all: 12, unread: 12, total: 12 }))
      .mockResolvedValueOnce(envelope(searchRows.slice(0, 4), { all: 12, unread: 12, total: 12, page: 2 }))
    renderPage()
    await screen.findByText('First')

    await userEvent.type(screen.getByLabelText('Search notifications'), 'permit')
    await waitFor(
      () => expect(lastListCall()[1]).toEqual({ unreadOnly: false, search: 'permit', page: 1, pageSize: 8 }),
      { timeout: 2000 },
    )
    await screen.findByText('Match 1')

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() =>
      expect(lastListCall()[1]).toEqual({ unreadOnly: false, search: 'permit', page: 2, pageSize: 8 }))
  })
})

describe('resolveNotificationLink', () => {
  it('keeps valid in-portal destinations', () => {
    expect(resolveNotificationLink({ link: '/employer/applicants' }, 'employer')).toBe('/employer/applicants')
    expect(resolveNotificationLink({ link: '/super-admin/job-posts' }, 'super-admin')).toBe('/super-admin/job-posts')
  })

  it('remaps the legacy employer jobs path to job-posts', () => {
    expect(resolveNotificationLink({ link: '/employer/jobs' }, 'employer')).toBe('/employer/job-posts')
  })

  it('scopes public job links into the seeker portal', () => {
    expect(resolveNotificationLink({ link: '/jobs/abc' }, 'job-seeker')).toBe('/job-seeker/jobs/abc')
  })

  it('rejects external and malformed links', () => {
    expect(resolveNotificationLink({ link: 'https://evil.example/x' }, 'employer')).toBeNull()
    expect(resolveNotificationLink({ link: 'javascript:alert(1)' }, 'employer')).toBeNull()
    expect(resolveNotificationLink({ link: '' }, 'employer')).toBeNull()
  })
})
