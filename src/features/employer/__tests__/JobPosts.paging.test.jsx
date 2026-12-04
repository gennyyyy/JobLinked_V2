// BH-40/BH-41: the employer job ledger pages and searches on the server. The
// page must request the clicked page, send the debounced search, and render the
// returned rows as-is (no client-side filter or sort).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import JobPosts from '../JobPosts'
import { getEmployer } from '../../../shared/services/auth'
import { listEmployerJobs } from '../../../shared/services/jobs'

vi.mock('../../../shared/hooks/useAuth', () => ({
  default: () => ({ user: { id: 'employer-user-1' } }),
}))

vi.mock('../../../shared/services/auth', () => ({
  getEmployer: vi.fn(),
}))

vi.mock('../../../shared/services/jobs', () => ({
  listEmployerJobs: vi.fn(),
  getJob: vi.fn(),
  createJob: vi.fn(),
  updateJob: vi.fn(),
  changeJobStatus: vi.fn(),
  duplicateJob: vi.fn(),
  deleteJob: vi.fn(),
}))

const ROWS = [
  { id: 'j1', title: 'Welder', status: 'published', created_at: '2026-01-02', applicant_count: 0 },
  { id: 'j2', title: 'Cashier', status: 'draft', created_at: '2026-01-01', applicant_count: 0 },
]

function renderPage() {
  return render(
    <MemoryRouter>
      <JobPosts />
    </MemoryRouter>,
  )
}

describe('JobPosts server paging', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getEmployer.mockResolvedValue({ id: 'emp-1', accreditation_status: 'approved' })
    listEmployerJobs.mockResolvedValue({ data: ROWS, total: 120, page: 1, pageSize: 50 })
  })

  it('renders the returned rows in server order', async () => {
    renderPage()
    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row').slice(1).map((row) => row.textContent)
    expect(rows[0]).toContain('Welder')
    expect(rows[1]).toContain('Cashier')
    expect(screen.getByText('1–50 of 120 records')).toBeInTheDocument()
  })

  it('requests the clicked server page', async () => {
    renderPage()
    await screen.findByRole('button', { name: 'Welder' })
    expect(listEmployerJobs).toHaveBeenLastCalledWith('emp-1', {
      page: 1, pageSize: 50, status: null, search: '', fields: 'card',
    })

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))

    await waitFor(() =>
      expect(listEmployerJobs).toHaveBeenLastCalledWith('emp-1', expect.objectContaining({ page: 2 })),
    )
  })

  it('sends the debounced search to the server and resets to page 1', async () => {
    renderPage()
    await screen.findByRole('button', { name: 'Welder' })

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() =>
      expect(listEmployerJobs).toHaveBeenLastCalledWith('emp-1', expect.objectContaining({ page: 2 })),
    )

    fireEvent.change(screen.getByPlaceholderText(/search your job postings/i), { target: { value: 'forklift' } })

    await waitFor(
      () => expect(listEmployerJobs).toHaveBeenLastCalledWith('emp-1', expect.objectContaining({ page: 1, search: 'forklift' })),
      { timeout: 1500 },
    )
  })
})
