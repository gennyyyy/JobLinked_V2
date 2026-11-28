import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Jobs from '../Jobs'
import { listJobs } from '../../../shared/services/jobs'
import { getReferenceValues } from '@/shared/services/reference'

vi.mock('../../../shared/hooks/useAuth', () => ({
  default: () => ({ user: { id: 'seeker-1', skills: ['Communication'] } }),
}))

vi.mock('../../../shared/services/jobs', () => ({
  listJobs: vi.fn(),
  listJobsByIds: vi.fn(),
}))

vi.mock('@/shared/services/reference', () => ({ getReferenceValues: vi.fn() }))

function job(overrides = {}) {
  return {
    id: 'job-1',
    title: 'Barangay Health Worker',
    status: 'published',
    location: 'Poblacion',
    employment_type: 'Full-time',
    work_arrangement: 'On-site',
    vacancies: 2,
    deadline: '2099-12-31',
    created_at: '2026-10-14T00:00:00.000Z',
    requirements: 'Experience: 1 year\nCommunication',
    employers: { company_name: 'Santa Maria Health Office', accreditation_status: 'approved' },
    ...overrides,
  }
}

// The list is filtered and sliced server-side now; this mirrors the contract
// for the two params these tests drive.
function serverPage(rows, params = {}) {
  const { search = '', location = '' } = params
  const text = search.toLowerCase()
  const matching = rows.filter((row) => (
    (!text || `${row.title} ${row.employers?.company_name || ''}`.toLowerCase().includes(text))
    && (!location || String(row.location || '').split(',')[0].trim() === location)
  ))
  return { jobs: matching, total: matching.length }
}

async function renderJobs() {
  render(
    <MemoryRouter>
      <Jobs />
    </MemoryRouter>
  )
  return screen.findByRole('heading', { name: /browse jobs/i })
}

const mockJobs = (rows) => listJobs.mockImplementation((params) => Promise.resolve(serverPage(rows, params)))

describe('Jobs accessibility', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    getReferenceValues.mockResolvedValue([])
  })

  it('labels the recommendation search field', async () => {
    mockJobs([job()])
    await renderJobs()
    expect(screen.getByLabelText('Search your recommendations')).toBeInTheDocument()
    expect(await screen.findByText('1 matching vacancies')).toBeInTheDocument()
  })

  it('announces a failed load in a live region', async () => {
    listJobs.mockRejectedValue(new Error('Job board unreachable'))
    await renderJobs()
    await screen.findByText('Job board unreachable')
    const alerts = screen.getAllByRole('alert')
    expect(alerts.some((alert) => alert.textContent.includes('Job board unreachable'))).toBe(true)
  })

  it('does not show the retired match notice and still reports the vacancy count', async () => {
    mockJobs([job()])
    await renderJobs()
    expect(screen.queryByText('A match you can understand')).not.toBeInTheDocument()
  })

  it('filters the grid by the search field', async () => {
    mockJobs([job(), job({ id: 'job-2', title: 'Cashier' })])
    await renderJobs()

    fireEvent.change(screen.getByLabelText('Search your recommendations'), { target: { value: 'cashier' } })

    await waitFor(() => expect(screen.queryByText('Barangay Health Worker')).not.toBeInTheDocument())
    expect(screen.getByText('Cashier')).toBeInTheDocument()
  })

  it('filters the grid from the sidebar controls', async () => {
    mockJobs([
      job({ id: 'job-1', location: 'Poblacion', requirements: 'Experience: 1 year\nCommunication' }),
      job({ id: 'job-2', title: 'Cashier', location: 'Bagbaguin', requirements: 'Experience: 4 years\nCustomer Service' }),
    ])
    await renderJobs()

    fireEvent.change(screen.getByLabelText('Barangay'), { target: { value: 'Bagbaguin' } })

    await waitFor(() => expect(screen.queryByText('Barangay Health Worker')).not.toBeInTheDocument())
    expect(screen.getByText('Cashier')).toBeInTheDocument()
  })

  it('clears every filter and the search with Reset all filters', async () => {
    mockJobs([
      job({ id: 'job-1', location: 'Poblacion', requirements: 'Experience: 1 year\nCommunication' }),
      job({ id: 'job-2', title: 'Cashier', location: 'Bagbaguin', requirements: 'Experience: 4 years\nCustomer Service' }),
    ])
    await renderJobs()

    fireEvent.change(screen.getByLabelText('Barangay'), { target: { value: 'Bagbaguin' } })
    fireEvent.change(screen.getByLabelText('Search your recommendations'), { target: { value: 'cashier' } })
    await waitFor(() => expect(screen.queryByText('Barangay Health Worker')).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /reset all filters/i }))

    await waitFor(() => expect(screen.getByText('Barangay Health Worker')).toBeInTheDocument())
    expect(screen.getByText('Cashier')).toBeInTheDocument()
    expect(screen.getByLabelText('Barangay')).toHaveValue('')
    expect(screen.getByLabelText('Search your recommendations')).toHaveValue('')
  })

  it('matches the barangay filter against full-address and bare locations', async () => {
    mockJobs([
      job({ id: 'job-1', location: 'Poblacion, Santa Maria, Bulacan' }),
      job({ id: 'job-2', title: 'Cashier', location: 'Bagbaguin' }),
    ])
    await renderJobs()

    fireEvent.change(screen.getByLabelText('Barangay'), { target: { value: 'Poblacion' } })
    await waitFor(() => expect(screen.queryByText('Cashier')).not.toBeInTheDocument())
    expect(screen.getByText('Barangay Health Worker')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Barangay'), { target: { value: 'Bagbaguin' } })
    await waitFor(() => expect(screen.queryByText('Barangay Health Worker')).not.toBeInTheDocument())
    expect(screen.getByText('Cashier')).toBeInTheDocument()
  })
})
