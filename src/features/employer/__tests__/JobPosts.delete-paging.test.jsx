// NP-02: deleting the only row on a later page must step back a page and
// refetch, instead of leaving the table empty under a live pager.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import JobPosts from '../JobPosts'
import { getEmployer } from '../../../shared/services/auth'
import { listEmployerJobs, getJob, deleteJob } from '../../../shared/services/jobs'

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

const PAGE_SIZE = 50
const PAGE_1 = Array.from({ length: PAGE_SIZE }, (_, i) => ({
  id: `job-${i + 1}`,
  title: `Job ${i + 1}`,
  status: 'published',
  location: 'Bulac',
  applicant_count: 0,
}))
const PAGE_2 = [
  { id: 'job-51', title: 'Job 51', status: 'published', location: 'Bulac', applicant_count: 0 },
]
const ALL_JOBS = [...PAGE_1, ...PAGE_2]

async function openDetailsAndDelete() {
  render(
    <MemoryRouter>
      <JobPosts />
    </MemoryRouter>,
  )
  await screen.findByRole('button', { name: 'Job 1' })

  fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Job 51' }))
  fireEvent.click(await screen.findByRole('button', { name: /delete posting/i }))
  fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
}

describe('JobPosts delete paging (NP-02)', () => {
  let deleted

  beforeEach(() => {
    vi.clearAllMocks()
    deleted = false
    getEmployer.mockResolvedValue({ id: 'emp-1', accreditation_status: 'approved' })
    getJob.mockImplementation((id) => Promise.resolve(ALL_JOBS.find((j) => j.id === id)))
    deleteJob.mockImplementation(() => {
      deleted = true
      return Promise.resolve({ deleted: true, applications: 0 })
    })
    listEmployerJobs.mockImplementation((companyId, params) =>
      Promise.resolve(
        params.page === 2
          ? { data: PAGE_2, total: 51, page: 2, pageSize: PAGE_SIZE }
          : { data: PAGE_1, total: deleted ? 50 : 51, page: 1, pageSize: PAGE_SIZE },
      ),
    )
  })

  it('steps back to page 1 and refetches after deleting the only row on page 2', async () => {
    await openDetailsAndDelete()

    await waitFor(() => expect(deleteJob).toHaveBeenCalledWith('job-51'))
    await waitFor(() =>
      expect(listEmployerJobs).toHaveBeenLastCalledWith(
        'emp-1',
        expect.objectContaining({ page: 1 }),
      ),
    )
    expect(await screen.findByRole('button', { name: 'Job 1' })).toBeInTheDocument()
    expect(screen.queryByText('No job posts match this view.')).not.toBeInTheDocument()
  })
})
