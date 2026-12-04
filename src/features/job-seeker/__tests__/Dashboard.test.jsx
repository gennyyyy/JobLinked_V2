import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Dashboard from '../Dashboard'

vi.mock('../../../shared/hooks/useAuth', () => ({ default: vi.fn() }))
vi.mock('../../../shared/services/applications', () => ({ listBySeeker: vi.fn() }))
vi.mock('../../../shared/services/jobs', () => ({ listJobs: vi.fn() }))
vi.mock('../../../shared/services/notifications', () => ({ listNotifications: vi.fn() }))

import useAuth from '../../../shared/hooks/useAuth'
import { listBySeeker } from '../../../shared/services/applications'
import { listJobs } from '../../../shared/services/jobs'
import { listNotifications } from '../../../shared/services/notifications'

const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString()

const APPLICATIONS = [
  { id: 'a1', job_id: 'j9', status: 'Accepted', applied_at: daysAgo(1), job: { title: 'Warehouse Associate', employers: { company_name: 'santa maria trading' } } },
  { id: 'a2', job_id: 'j8', status: 'Rejected', applied_at: daysAgo(2), job: { title: 'Cashier', employers: { company_name: 'sm groceries' } } },
  { id: 'a3', job_id: 'j7', status: 'Pending', applied_at: daysAgo(3), job: { title: 'Driver', employers: { company_name: 'sm logistics' } } },
  { id: 'a4', job_id: 'j6', status: 'Accepted', applied_at: daysAgo(30), job: { title: 'Helper', employers: { company_name: 'sm hardware' } } },
]

const JOBS = [{ id: 'j1', title: 'Truck Driver', location: 'Santa Maria', employers: { company_name: 'sm logistics' } }]

const statValue = (label) => screen.getAllByText(label).map((el) => el.closest('.surface')).find(Boolean).querySelector('p').textContent

const recommendationTitles = () => [...document.querySelectorAll('.job-card [data-slot="card-title"]')].map((node) => node.textContent)

async function renderDashboard() {
  render(<MemoryRouter><Dashboard /></MemoryRouter>)
  return screen.findByText('Applications sent')
}

describe('Job-seeker Dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuth.mockReturnValue({ user: { id: 'seeker-1', full_name: 'juan dela cruz' } })
    listBySeeker.mockResolvedValue(APPLICATIONS)
    listJobs.mockResolvedValue({ jobs: JOBS })
    listNotifications.mockResolvedValue({ data: [] })
  })

  it('renders the four tiles with their counts', async () => {
    await renderDashboard()
    expect(statValue('Applications sent')).toBe('4')
    expect(statValue('Saved opportunities')).toBe('0')
    expect(statValue('Upcoming interviews')).toBe('0')
  })

  it('greets the user by first name', async () => {
    await renderDashboard()
    expect(screen.getByText(/good to see you, juan/i)).toBeInTheDocument()
  })

  it('shows the profile completion percentage for a partial profile', async () => {
    useAuth.mockReturnValue({
      user: { id: 'seeker-1', first_name: 'Juan', last_name: 'Dela Cruz', phone: '09171234567', skills: ['Driving'] },
    })
    await renderDashboard()
    expect(screen.getAllByText('40%').length).toBeGreaterThan(0)
  })

  it('shows an alert when applications fail to load', async () => {
    listBySeeker.mockRejectedValue(new Error('Network down'))
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    expect(await screen.findByRole('alert')).toHaveTextContent('Network down')
  })

  // BH-39: one ranker. The picks are the server's ranked order minus applied
  // jobs, never a third client-side heuristic over the newest page.
  it('shows the first two non-applied jobs in the server-ranked order', async () => {
    useAuth.mockReturnValue({ user: { id: 'seeker-1', first_name: 'Juan', skills: ['MS Excel'] } })
    listBySeeker.mockResolvedValue([
      { id: 'a1', job_id: 'j-applied', status: 'Pending', applied_at: daysAgo(1), job: { title: 'Applied Role', employers: { company_name: 'sm groceries' } } },
    ])
    listJobs.mockResolvedValue({
      jobs: [
        { id: 'j-first', title: 'Truck Driver', location: 'Poblacion', employers: { company_name: 'sm logistics' } },
        { id: 'j-applied', title: 'Applied Role', location: 'Poblacion', employers: { company_name: 'sm groceries' } },
        // The old heuristic scored this one on the skill text and led with it.
        { id: 'j-second', title: 'Office Clerk', location: 'Poblacion', description: 'Uses MS Excel daily', employers: { company_name: 'sm hardware' } },
      ],
    })
    await renderDashboard()

    expect(listJobs).toHaveBeenCalledWith({ page: 1, pageSize: 50, ranked: 1 })
    await waitFor(() => expect(recommendationTitles()).toEqual(['Truck Driver', 'Office Clerk']))
  })

  it('renders recommendations without a skills-overlap readout', async () => {
    useAuth.mockReturnValue({ user: { id: 'seeker-1', first_name: 'Juan', skills: ['MS Excel'] } })
    listJobs.mockResolvedValue({
      jobs: [{
        id: 'j1',
        title: 'Office Clerk',
        location: 'Poblacion',
        employment_type: 'Full-time',
        skills: ['MS Excel', 'Cashiering'],
        employers: { company_name: 'sm groceries' },
      }],
    })
    await renderDashboard()

    expect(screen.getByText('Office Clerk')).toBeInTheDocument()
    expect(screen.queryByText(/% skills overlap/)).toBeNull()
    expect(screen.queryByText(/listed skills match/)).toBeNull()
  })

  it('renders a legacy vacancy with no skills list without a match readout', async () => {
    useAuth.mockReturnValue({ user: { id: 'seeker-1', first_name: 'Juan', skills: ['Truck Driver'] } })
    listJobs.mockResolvedValue({
      jobs: [{ id: 'j1', title: 'Truck Driver', location: 'Poblacion', employers: { company_name: 'sm logistics' } }],
    })
    await renderDashboard()

    expect(screen.getByText('Truck Driver')).toBeInTheDocument()
    expect(screen.queryByText(/% skills overlap/)).toBeNull()
    expect(screen.queryByText(/listed skills match/)).toBeNull()
  })

  // BH-27/A6: saved jobs belong to the account, not the device.
  it('counts only the signed-in user\'s saved jobs and follows a user switch', async () => {
    window.localStorage.clear()
    window.localStorage.setItem('joblinked.savedJobs.seeker-1', JSON.stringify(['j1', 'j2']))
    window.localStorage.setItem('joblinked.savedJobs.seeker-2', JSON.stringify(['j3']))

    const view = render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await screen.findByText('Applications sent')
    expect(statValue('Saved opportunities')).toBe('2')

    useAuth.mockReturnValue({ user: { id: 'seeker-2', full_name: 'maria santos' } })
    view.rerender(<MemoryRouter><Dashboard /></MemoryRouter>)

    await waitFor(() => expect(statValue('Saved opportunities')).toBe('1'))
  })
})
