import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import SavedJobs from '../SavedJobs'
import { listJobsByIds } from '@/shared/services/jobs'

vi.mock('@/shared/services/jobs', () => ({ listJobs: vi.fn(), listJobsByIds: vi.fn() }))

vi.mock('@/shared/hooks/useAuth', () => ({
  default: () => ({ user: { id: 'seeker-1', role: 'job-seeker', skills: [] } }),
}))

// Saved ids are sanitized to UUID shape before the by-ids request, so fixtures
// must use real UUIDs or the list renders empty.
const JOB_A = '11111111-1111-4111-8111-111111111111'
const JOB_B = '22222222-2222-4222-8222-222222222222'

const JOBS = [
  {
    id: JOB_A,
    title: 'Administrative Assistant',
    status: 'published',
    created_at: '2026-10-18T00:00:00.000Z',
    location: 'Poblacion',
    employment_type: 'Full-time',
    salary_min: 18000,
    salary_max: 22000,
    employers: { company_name: 'Northfield Business Solutions', accreditation_status: 'approved' },
  },
  {
    id: JOB_B,
    title: 'Junior Web Developer',
    status: 'published',
    created_at: '2026-10-10T00:00:00.000Z',
    location: 'Guyong',
    employment_type: 'Full-time',
    salary_min: 25000,
    salary_max: 35000,
    employers: { company_name: 'Hiraya Digital Studio', accreditation_status: 'approved' },
  },
]

function renderSaved() {
  return render(<MemoryRouter><SavedJobs /></MemoryRouter>)
}

describe('SavedJobs', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.clearAllMocks()
    listJobsByIds.mockResolvedValue({ jobs: JOBS })
  })

  it('lists only saved jobs and removes one in place', async () => {
    window.localStorage.setItem('joblinked.savedJobs', JSON.stringify([JOB_A]))
    renderSaved()

    expect(await screen.findByText('Administrative Assistant')).toBeInTheDocument()
    expect(screen.queryByText('Junior Web Developer')).not.toBeInTheDocument()
    expect(screen.getByText('1 saved opportunities')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /unsave administrative assistant/i }))
    await waitFor(() => expect(screen.getByText('No saved jobs.')).toBeInTheDocument())
  })

  it('shows the reference empty state when nothing is saved', async () => {
    renderSaved()
    expect(await screen.findByText('No saved jobs.')).toBeInTheDocument()
    expect(screen.getByText('0 saved opportunities')).toBeInTheDocument()
    const emptyState = screen.getByText('No saved jobs.').closest('[data-slot="empty"]')
    const search = screen.getByPlaceholderText('Search saved opportunities…')
    expect(search.closest('[data-slot="empty"]')).toBe(emptyState)
    expect(emptyState.firstElementChild).toContainElement(search)
    expect(emptyState.querySelector('[data-slot="empty-header"]')).toHaveClass('mx-auto')
    expect(screen.queryByRole('link', { name: /browse jobs/i })).not.toBeInTheDocument()
  })
})
