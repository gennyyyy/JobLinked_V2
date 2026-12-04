import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../../../shared/services/admin', () => ({ listAllApplications: vi.fn() }))
vi.mock('../../../shared/services/applications', () => ({ getApplicationHistory: vi.fn() }))

import { listAllApplications } from '../../../shared/services/admin'
import { getApplicationHistory } from '../../../shared/services/applications'
import Applications from '../Applications'

const row = (id, overrides = {}) => ({
  id,
  status: 'Applied',
  applied_at: '2026-01-05T00:00:00.000Z',
  seeker: { full_name: 'ada lovelace', barangay_district: 'Poblacion' },
  job: { title: 'Cook', employers: { company_name: 'acme corp' } },
  ...overrides,
})

describe('Application monitoring', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listAllApplications.mockResolvedValue({ data: [row('a1')], total: 1, page: 1, pageSize: 8 })
    getApplicationHistory.mockResolvedValue([
      { status: 'Applied', changed_at: '2026-01-05T00:00:00.000Z', remarks: null },
      { status: 'Placed', changed_at: '2026-02-01T00:00:00.000Z', remarks: 'Started on the 1st.' },
    ])
  })

  it('renders candidates, barangay, and vacancy', async () => {
    render(<Applications />)
    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'Poblacion' })).toBeInTheDocument()
    expect(screen.getByText('Cook')).toBeInTheDocument()
  })

  it('narrows on the server when status or barangay changes', async () => {
    render(<Applications />)
    await screen.findByText('Ada Lovelace')

    listAllApplications.mockResolvedValue({
      data: [row('a2', { status: 'Placed', seeker: { full_name: 'ben hale', barangay_district: 'Bagbaguin' } })],
      total: 1,
      page: 1,
      pageSize: 8,
    })
    fireEvent.change(screen.getByLabelText(/recruitment status/i), { target: { value: 'Placed' } })

    expect(await screen.findByText('Ben Hale')).toBeInTheDocument()
    expect(screen.queryByText('Ada Lovelace')).toBeNull()
    expect(listAllApplications).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, status: 'Placed' }))

    listAllApplications.mockResolvedValue({ data: [row('a1')], total: 1, page: 1, pageSize: 8 })
    fireEvent.change(screen.getByLabelText(/candidate barangay/i), { target: { value: 'Poblacion' } })

    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument()
    expect(listAllApplications).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, barangay: 'Poblacion' }))
  })

  it('requests the clicked server page and shows the server total', async () => {
    listAllApplications.mockResolvedValue({ data: [row('a1')], total: 17, page: 1, pageSize: 8 })
    render(<Applications />)

    expect(await screen.findByText('1–8 of 17 records')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))

    await waitFor(() => expect(listAllApplications).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })))
  })

  it('debounces the search into the server query', async () => {
    render(<Applications />)
    await screen.findByText('Ada Lovelace')

    fireEvent.change(screen.getByPlaceholderText(/search candidate, vacancy, or employer/i), { target: { value: 'cook' } })

    await waitFor(
      () => expect(listAllApplications).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, search: 'cook' })),
      { timeout: 1500 }
    )
  })

  it('opens the recorded status history for an application', async () => {
    render(<Applications />)
    fireEvent.click(await screen.findByRole('button', { name: /view application history for ada lovelace/i }))

    expect(await screen.findByText('Started on the 1st.')).toBeInTheDocument()
    expect(getApplicationHistory).toHaveBeenCalledWith('a1')
    expect(screen.getByLabelText('Application status history')).toBeInTheDocument()
  })
})
