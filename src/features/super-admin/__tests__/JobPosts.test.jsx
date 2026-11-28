// ADR-065: the admin ledger query returns card-slim rows, so the review dialog
// fetches the full text from GET /jobs/:id when it opens and falls back to the
// list row without blocking review.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import JobPosts from '../JobPosts'
import { listAllJobs } from '../../../shared/services/admin'
import { getJob } from '../../../shared/services/jobs'

vi.mock('../../../shared/services/admin', () => ({
  listAllJobs: vi.fn(),
  editJob: vi.fn(),
}))

vi.mock('../../../shared/services/jobs', () => ({ getJob: vi.fn() }))

const JOB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const COMPANY = '11111111-1111-4111-8111-111111111111'

const CARD_ROW = {
  id: JOB,
  title: 'encoder',
  location: 'Guyong',
  employment_type: 'Full-time',
  status: 'pending',
  deadline: null,
  vacancies: 2,
  work_arrangement: 'On-site',
  salary_min: 15000,
  salary_max: 18000,
  employers: { id: COMPANY, company_name: 'Acme', accreditation_status: 'approved' },
}

const FULL_ROW = {
  ...CARD_ROW,
  description: 'Maintain the municipal records system.',
  requirements: 'Experience: 2 years\nCollege graduate',
  benefits: 'HMO on day one',
  instructions: 'Email your resume',
  remarks: 'Please add salary details.',
  employers: { id: COMPANY, company_name: 'Acme', logo_path: null, logo_updated_at: null },
}

beforeEach(() => {
  vi.clearAllMocks()
  listAllJobs.mockResolvedValue({ data: [CARD_ROW], total: 1, page: 1, pageSize: 500 })
  getJob.mockResolvedValue(FULL_ROW)
})

async function openReview() {
  render(<JobPosts />)
  fireEvent.click(await screen.findByRole('button', { name: /review vacancy/i }))
}

describe('JobPosts review dialog', () => {
  it('populates the full text after getJob resolves and keeps the ledger accreditation', async () => {
    await openReview()

    expect(await screen.findByText('Maintain the municipal records system.')).toBeInTheDocument()
    expect(screen.getByText('Experience: 2 years')).toBeInTheDocument()
    expect(screen.getByText('College graduate')).toBeInTheDocument()
    expect(screen.getByText('Please add salary details.')).toBeInTheDocument()
    expect(getJob).toHaveBeenCalledWith(JOB)
    // The detail employer embed has no accreditation_status; the ledger's one
    // still gates the approve button.
    expect(screen.getByRole('button', { name: /approve \/ restore/i })).toBeEnabled()
  })

  it('opens from the list row when the refresh fails — review is never blocked', async () => {
    getJob.mockRejectedValue(new Error('network down'))
    await openReview()

    expect(await screen.findByRole('heading', { name: 'Encoder' })).toBeInTheDocument()
    expect(screen.queryByText('Maintain the municipal records system.')).toBeNull()
    expect(screen.getByText(/couldn't load the full posting/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /flag posting/i })).toBeInTheDocument()
  })
})
