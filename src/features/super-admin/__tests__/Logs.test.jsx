import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act, within, waitFor } from '@testing-library/react'
import Logs from '../Logs'
import { listAuditLogs, listUsers } from '../../../shared/services/admin'

vi.mock('../../../shared/services/admin', async (importOriginal) => {
  const actual = await importOriginal()
  const listAuditLogs = vi.fn()
  const listUsers = vi.fn()
  return {
    ...actual,
    listAuditLogs,
    listUsers,
    // Page the mocked list through the real export loop.
    exportAuditLogs: vi.fn((filters) => actual.exportAuditLogs(filters, listAuditLogs)),
  }
})

function readBlob(blob) {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.readAsText(blob)
  })
}


const LOGS = [
  { id: 'log-1', action: 'auth.login', actor_name: 'Jane', entity: 'profiles', entity_id: 'p1', created_at: '2026-01-05T10:00:00.000Z' },
  { id: 'log-2', action: 'job.create', actor_name: 'Joe', entity: 'job_vacancies', entity_id: 'j1', created_at: '2026-01-06T12:30:00.000Z' },
]

const manyLogs = () => Array.from({ length: 9 }, (_, index) => ({
  id: `log-${index + 1}`,
  action: 'auth.login',
  actor_name: 'Jane',
  entity: 'profiles',
  entity_id: `p${index + 1}`,
  created_at: `2026-01-0${index + 1}T10:00:00.000Z`,
}))

describe('Audit log viewer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listAuditLogs.mockResolvedValue({ data: LOGS, total: LOGS.length, page: 1, pageSize: 8 })
    listUsers.mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 500 })
  })

  it('shows a layout skeleton while fetching', () => {
    let resolveLogs
    listAuditLogs.mockReturnValue(new Promise((res) => { resolveLogs = res }))
    render(<Logs />)
    expect(screen.getByRole('status')).toHaveTextContent(/loading page/i)
    act(() => resolveLogs({ data: [], total: 0 }))
  })

  it('renders the rows in server order and shows the server total', async () => {
    render(<Logs />)
    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row').slice(1).map((row) => row.textContent)
    // Server sorts newest-first; the page must not re-sort or narrow.
    expect(rows[0]).toContain('auth.login')
    expect(rows[1]).toContain('job.create')
    expect(screen.getByText('1–2 of 2 records')).toBeInTheDocument()
  })

  it('sends the search box to the server after the debounce', async () => {
    render(<Logs />)
    await screen.findByRole('table')

    fireEvent.change(screen.getByPlaceholderText(/search actor, action, or record/i), { target: { value: 'jane' } })

    await waitFor(
      () => expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, search: 'jane' })),
      { timeout: 1500 },
    )
  })

  it('exports the filtered log as CSV', async () => {
    let blob
    URL.createObjectURL = vi.fn((value) => { blob = value; return 'blob:mock' })
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    render(<Logs />)
    await screen.findByRole('table')
    fireEvent.click(screen.getByRole('button', { name: /export log/i }))

    await waitFor(() => expect(blob).toBeTruthy())
    const text = await new Promise((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.readAsText(blob)
    })
    expect(text).toContain('"DEMO timestamp","Actor","Action","Record"')
    expect(text).toContain('"job.create"')
  })

  it('exports every row matching the filters across server pages, not just the visible page', async () => {
    let blob
    URL.createObjectURL = vi.fn((value) => { blob = value; return 'blob:mock' })
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    const pageOne = manyLogs().slice(0, 8)
    const pageTwo = [{
      id: 'log-9',
      action: 'job.publish',
      actor_name: 'Zed',
      entity: 'job_vacancies',
      entity_id: 'j9',
      created_at: '2026-01-09T10:00:00.000Z',
    }]
    listAuditLogs.mockImplementation(({ page, pageSize }) => Promise.resolve({
      data: page === 1 ? pageOne : pageTwo,
      total: 9,
      page,
      pageSize,
    }))

    render(<Logs />)
    await screen.findByRole('table')

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } })
    await waitFor(() => expect(listAuditLogs).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, pageSize: 8, from: '2026-01-01' }),
    ))

    fireEvent.click(screen.getByRole('button', { name: /export log/i }))
    await waitFor(() => expect(blob).toBeTruthy())

    const csv = await readBlob(blob)
    expect(csv).toContain('"auth.login"')
    expect(csv).toContain('"job.publish"')
    expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({
      page: 2,
      pageSize: 500,
      userId: '',
      action: '',
      from: '2026-01-01',
      to: '',
      search: '',
    }))
  })

  it('shows an error message when the logs fail to load', async () => {
    listAuditLogs.mockRejectedValue(new Error('logs down'))
    render(<Logs />)
    expect(await screen.findByText('logs down')).toBeInTheDocument()
  })

  it('loads the actor list and refetches server-side when an actor is chosen', async () => {
    listUsers.mockResolvedValue({ data: [{ id: 'u1', full_name: 'Jane' }], total: 1, page: 1, pageSize: 500 })
    render(<Logs />)
    await screen.findByRole('table')
    await screen.findByRole('option', { name: 'Jane' })

    fireEvent.change(screen.getByLabelText('Actor'), { target: { value: 'u1' } })

    await waitFor(() => expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'u1' })))
  })

  it('keeps the table usable when the actor list fails', async () => {
    listUsers.mockRejectedValue(new Error('users down'))
    render(<Logs />)
    await screen.findByRole('table')
    await act(async () => {})

    const select = screen.getByLabelText('Actor')
    expect(select.options).toHaveLength(1)
    expect(select.options[0].textContent).toBe('All actors')
    expect(screen.getByRole('table')).toBeInTheDocument()
  })

  it('sends the action filter after the debounce', async () => {
    render(<Logs />)
    await screen.findByRole('table')

    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'job.' } })

    await waitFor(
      () => expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'job.' })),
      { timeout: 1500 },
    )
  })

  it('sends the date range and clears it back to empty strings', async () => {
    render(<Logs />)
    await screen.findByRole('table')

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } })
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-01-31' } })

    await waitFor(() => expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-01-01', to: '2026-01-31' })))

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '' } })

    await waitFor(() => expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({ from: '' })))
  })

  it('resets the pager to page 1 when a filter changes', async () => {
    listAuditLogs.mockResolvedValue({ data: manyLogs(), total: 9, page: 1, pageSize: 8 })
    listUsers.mockResolvedValue({ data: [{ id: 'u1', full_name: 'Jane' }], total: 1, page: 1, pageSize: 500 })
    render(<Logs />)
    await screen.findByRole('table')
    expect(screen.getByText('1–8 of 9 records')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() => expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })))

    await screen.findByRole('option', { name: 'Jane' })
    fireEvent.change(screen.getByLabelText('Actor'), { target: { value: 'u1' } })

    await waitFor(() => expect(listAuditLogs).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'u1', page: 1 })))
    expect(screen.getByText('1–8 of 9 records')).toBeInTheDocument()
  })
})
