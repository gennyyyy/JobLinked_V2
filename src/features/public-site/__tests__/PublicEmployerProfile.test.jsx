import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import PublicEmployerProfile from '../PublicEmployerProfile'
import { getEmployer, listEmployerJobs } from '@/shared/services/jobs'

vi.mock('@/shared/hooks/useAuth', () => ({
  default: () => ({ user: null, loading: false }),
}))

vi.mock('@/shared/services/jobs', () => ({
  getEmployer: vi.fn(),
  listEmployerJobs: vi.fn(),
}))

const EMPLOYER = { id: 'emp-1', company_name: 'Santa Maria Trading', status: 'active' }
const JOB = {
  id: 'job-1',
  title: 'Warehouse Associate',
  employment_type: 'Full-time',
  work_arrangement: 'On-site',
  location: 'Bulac',
  vacancies: 2,
  status: 'published',
  created_at: '2026-01-01T00:00:00.000Z',
  deadline: null,
  tags: [],
  skills: [],
  employers: { id: 'emp-1', company_name: 'Santa Maria Trading' },
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/employers/emp-1']}>
      <Routes>
        <Route path="/employers/:employerId" element={<PublicEmployerProfile />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('PublicEmployerProfile', () => {
  beforeEach(() => vi.clearAllMocks())

  it('requests card-sized rows and renders them as job cards', async () => {
    getEmployer.mockResolvedValue(EMPLOYER)
    listEmployerJobs.mockResolvedValue({ data: [JOB], total: 1, page: 1, pageSize: 25 })

    renderPage()

    expect(await screen.findByRole('link', { name: 'Warehouse Associate' })).toHaveAttribute('href', '/jobs/job-1')
    expect(listEmployerJobs).toHaveBeenCalledWith('emp-1', { fields: 'card' })
  })

  it('shows the verified badge only for an approved employer (BH-29)', async () => {
    getEmployer.mockResolvedValue({ ...EMPLOYER, accreditation_status: 'approved' })
    listEmployerJobs.mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 25 })

    renderPage()

    expect(await screen.findByText('Verified employer')).toBeInTheDocument()
  })

  it.each(['pending', 'rejected', 'revoked', 'resubmission', null, undefined])(
    'hides the badge when accreditation is %s',
    async (accreditation_status) => {
      getEmployer.mockResolvedValue({ ...EMPLOYER, accreditation_status })
      listEmployerJobs.mockResolvedValue({ data: [], total: 0, page: 1, pageSize: 25 })

      renderPage()

      expect(await screen.findByText('Santa Maria Trading')).toBeInTheDocument()
      expect(screen.queryByText('Verified employer')).toBeNull()
    },
  )
})
