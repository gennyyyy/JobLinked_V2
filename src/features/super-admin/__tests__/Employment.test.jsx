import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../../../shared/services/admin', () => ({ listEmployees: vi.fn(), getEmployeeStats: vi.fn() }))
vi.mock('../../../shared/services/applications', () => ({ getApplicationHistory: vi.fn() }))

import { getEmployeeStats, listEmployees } from '../../../shared/services/admin'
import { getApplicationHistory } from '../../../shared/services/applications'
import Employment from '../Employment'

const record = (id, overrides = {}) => ({
  id,
  status: 'Accepted',
  applied_at: '2026-01-05T00:00:00.000Z',
  updated_at: '2026-01-20T00:00:00.000Z',
  seeker: { full_name: 'ada lovelace', email: 'ada@x.test', barangay_district: 'Poblacion' },
  job: { title: 'Cook', employment_type: 'Full-time', employers: { company_name: 'acme corp' } },
  employment: { start_date: '2026-02-01', end_date: null, is_current: true, created_at: '2026-01-20T00:00:00.000Z' },
  ...overrides,
})

// The aggregate endpoint answers over ALL Accepted/Terminated applications;
// these numbers deliberately cannot be derived from the one row on the page.
const STATS = { total: 137, active: 92, terminated: 45, employers: 12, barangays: 19, types: ['Contractual', 'Full-time'] }
const page = (data, total = STATS.total, pageNumber = 1) => ({ data, total, page: pageNumber, pageSize: 8 })

describe('Employment oversight', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getEmployeeStats.mockResolvedValue(STATS)
    listEmployees.mockResolvedValue(page([record('a1')]))
    getApplicationHistory.mockResolvedValue([{ status: 'Accepted', changed_at: '2026-01-20T00:00:00.000Z', remarks: null }])
  })

  it('renders the page rows and the global stats from getEmployeeStats', async () => {
    render(<Employment />)
    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument()
    expect(screen.getByText('Full-time', { selector: 'td' })).toBeInTheDocument()

    // Stats are the endpoint's global aggregates, not counts over this page.
    expect(await screen.findByText('137')).toBeInTheDocument()
    expect(screen.getByText('92')).toBeInTheDocument()
    expect(screen.getByText('45')).toBeInTheDocument()
    expect(screen.getByText('12')).toBeInTheDocument()
    expect(screen.getByText('19')).toBeInTheDocument()
    expect(getEmployeeStats).toHaveBeenCalledTimes(1)
    // The Pager reports the server total, not the loaded rows.
    expect(screen.getByText('1–8 of 137 records')).toBeInTheDocument()
  })

  it('next page fetches page 2 from the server with the active filters', async () => {
    render(<Employment />)
    await screen.findByText('Ada Lovelace')
    expect(listEmployees).toHaveBeenLastCalledWith({ page: 1, pageSize: 8, status: null, employmentType: null, search: '' })

    listEmployees.mockResolvedValueOnce(page([record('a9', { seeker: { full_name: 'zoe adams', barangay_district: 'Bagbaguin' } })], STATS.total, 2))
    fireEvent.click(screen.getByRole('button', { name: /next page/i }))

    await waitFor(() => expect(listEmployees).toHaveBeenLastCalledWith({ page: 2, pageSize: 8, status: null, employmentType: null, search: '' }))
    expect(await screen.findByText('Zoe Adams')).toBeInTheDocument()
    expect(screen.getByText('9–16 of 137 records')).toBeInTheDocument()
  })

  it('changing status or type resets to page 1 and sends the filter', async () => {
    render(<Employment />)
    await screen.findByText('Ada Lovelace')

    fireEvent.click(screen.getByRole('button', { name: /next page/i }))
    await waitFor(() => expect(listEmployees).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })))

    listEmployees.mockResolvedValueOnce(page([record('a2', { status: 'Terminated', job: { title: 'Baker', employment_type: 'Part-time', employers: { company_name: 'beta co' } }, seeker: { full_name: 'ben hale', barangay_district: 'Bagbaguin' } })], 1))
    fireEvent.change(screen.getByLabelText(/employment status/i), { target: { value: 'Terminated' } })
    await waitFor(() => expect(listEmployees).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, status: 'Terminated' })))
    expect(await screen.findByText('Ben Hale')).toBeInTheDocument()
    expect(screen.queryByText('Ada Lovelace')).toBeNull()

    // Type options are the server's distinct employment types, not the page's.
    expect(screen.getByRole('option', { name: 'Contractual' })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/employment type/i), { target: { value: 'Contractual' } })
    await waitFor(() => expect(listEmployees).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, employmentType: 'Contractual' })))
  })

  it('debounces the search box into the server query and resets to page 1', async () => {
    render(<Employment />)
    await screen.findByText('Ada Lovelace')

    fireEvent.change(screen.getByLabelText('Search records'), { target: { value: 'cook' } })
    await waitFor(
      () => expect(listEmployees).toHaveBeenLastCalledWith({ page: 1, pageSize: 8, status: null, employmentType: null, search: 'cook' }),
      { timeout: 1500 },
    )
  })

  it('distinguishes an empty table from an empty filter result', async () => {
    getEmployeeStats.mockResolvedValue({ total: 0, active: 0, terminated: 0, employers: 0, barangays: 0, types: [] })
    listEmployees.mockResolvedValue(page([], 0))
    render(<Employment />)
    expect(await screen.findByText('No employment records yet.')).toBeInTheDocument()

    listEmployees.mockResolvedValue(page([], 0))
    fireEvent.change(screen.getByLabelText(/employment status/i), { target: { value: 'Terminated' } })
    expect(await screen.findByText('No employment records match these filters.')).toBeInTheDocument()
  })

  it('opens the employee profile with recorded history', async () => {
    render(<Employment />)
    fireEvent.click(await screen.findByRole('button', { name: /view record for ada lovelace/i }))
    expect(await screen.findByText('Employee profile')).toBeInTheDocument()
    expect(await screen.findByLabelText('Application status history')).toBeInTheDocument()
    expect(getApplicationHistory).toHaveBeenCalledWith('a1')
  })
})
