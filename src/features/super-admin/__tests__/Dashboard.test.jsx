import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Dashboard from '../Dashboard'
import { getStats, listAllAccreditations, listAllApplications, listAuditLogs } from '../../../shared/services/admin'

vi.mock('../../../shared/services/admin', () => ({
  getStats: vi.fn(),
  listAllAccreditations: vi.fn(),
  listAllApplications: vi.fn(),
  listAuditLogs: vi.fn(),
}))

const STATS = {
  seekers: 10,
  pendingAccreditations: 2,
  employers: 3,
  jobs: 4,
  applications: 5,
  companies: 6,
  accreditedEmployers: 7,
  pendingJobs: 8,
  acceptedApplicants: 9,
  placedApplicants: 11,
  ACTIVE_VACANCIES: 12,
  ACCEPTED_TOTAL: 13,
  PLACED_TOTAL: 14,
}

const ACCS = {
  data: [
    { id: 'a1', status: 'approved', submitted_at: '2026-10-01T00:00:00.000Z', employers: { company_name: 'acme corp', barangay_district: 'zone 1' } },
    { id: 'a2', status: 'rejected', submitted_at: '2026-09-28T00:00:00.000Z', employers: { company_name: 'beta inc', barangay_district: 'zone 2' } },
    { id: 'a3', status: 'pending', submitted_at: '2026-10-16T00:00:00.000Z', employers: { company_name: 'gamma llc', barangay_district: 'zone 3' } },
  ],
  total: 3, page: 1, pageSize: 100,
}

const statValue = (label) => {
  const el = screen.getAllByText(label)[0]
  const card = el.closest('.surface') || el.closest('.rounded-xl')
  return card.querySelector('p').textContent
}

async function renderDashboard(stats = STATS, accs = ACCS, audit = { data: [] }) {
  getStats.mockResolvedValue(stats)
  listAllAccreditations.mockResolvedValue(accs)
  listAllApplications.mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 500 })
  listAuditLogs.mockResolvedValue(audit)
  render(<MemoryRouter><Dashboard /></MemoryRouter>)
  return waitFor(() => expect(screen.getByText('Registered job seekers')).toBeInTheDocument())
}

describe('Super-admin Dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders the stat cards with API values', async () => {
    await renderDashboard()
    expect(statValue('Registered job seekers')).toBe('10')
    expect(statValue('Local employers')).toBe('3')
    expect(statValue('Pending accreditations')).toBe('2')
    expect(statValue('Active vacancies')).toBe('12')
    expect(statValue('applications')).toBe('5')
    expect(statValue('accepted')).toBe('13')
    expect(statValue('placements')).toBe('14')
  })

  it('renders recent applications with company name and status pill', async () => {
    await renderDashboard()
    expect(screen.getByText('Gamma Llc')).toBeInTheDocument()
    expect(screen.getByText('Pending Review')).toBeInTheDocument()
    expect(screen.queryByText('Acme Corp')).not.toBeInTheDocument()
  })

  it('shows an alert when getStats rejects', async () => {
    getStats.mockRejectedValue(new Error('boom'))
    listAllAccreditations.mockResolvedValue(ACCS)
    listAllApplications.mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 500 })
    listAuditLogs.mockResolvedValue({ data: [] })
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('reads recent activity from the audit-log envelope', async () => {
    await renderDashboard(STATS, ACCS, {
      data: [{ id: 'l1', action: 'job.update', created_at: '2026-02-02T00:00:00.000Z' }],
      total: 1,
      page: 1,
      pageSize: 5,
    })

    expect(listAuditLogs).toHaveBeenCalledWith({ pageSize: 5 })
    expect(screen.getByText('job.update')).toBeInTheDocument()
  })

  it('renders activity target and actor from the audit contract', async () => {
    await renderDashboard(STATS, ACCS, {
      data: [
        { id: 'l1', action: 'job.update', target_name: 'Welder posting', actor_name: 'Jane Cruz', created_at: '2026-02-02T00:00:00.000Z' },
        { id: 'l2', action: 'auth.login', entity: 'profiles', actor_email: 'joe@example.com', created_at: '2026-02-03T00:00:00.000Z' },
      ],
    })

    expect(screen.getByText('Welder posting · Jane Cruz')).toBeInTheDocument()
    expect(screen.getByText('profiles · joe@example.com')).toBeInTheDocument()
    expect(screen.queryByText(/undefined/i)).toBeNull()
    expect(screen.queryByText(/invalid date/i)).toBeNull()
  })

  it('omits the date line for an unparseable created_at instead of rendering Invalid Date', async () => {
    await renderDashboard(STATS, ACCS, {
      data: [{ id: 'l1', action: 'job.update', target_name: 'Welder', actor_name: 'Jane', created_at: 'not-a-date' }],
    })

    expect(screen.getByText('job.update')).toBeInTheDocument()
    expect(screen.getByText('Welder · Jane')).toBeInTheDocument()
    expect(screen.queryByText(/invalid date/i)).toBeNull()
    expect(document.querySelector('time')).toBeNull()
  })

  it('omits the Placements card when placedApplicants is missing', async () => {
    const rest = { ...STATS }
    delete rest.placedApplicants
    delete rest.PLACED_TOTAL
    await renderDashboard(rest)
    expect(screen.queryByText('placements')).not.toBeInTheDocument()
  })
})
