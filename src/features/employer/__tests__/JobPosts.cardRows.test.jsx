// ADR-065 R1: the employer list requests card rows, and that employee-facing
// branch still carries the PESO moderation feedback rendered under the title.
// A failed full-row refresh on Edit falls back to the card row (already on
// screen) without blocking the form, surfacing the existing action error.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import JobPosts from '../JobPosts'
import { getEmployer } from '../../../shared/services/auth'
import { listEmployerJobs, getJob } from '../../../shared/services/jobs'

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

vi.mock('../../../shared/services/reference', () => ({
  getReferenceValues: vi.fn(() => Promise.resolve([])),
}))

const APPROVED_EMPLOYER = { id: 'emp-1', name: 'Santa Maria Trading', accreditation_status: 'approved' }

// Card shape from GET /employers/:id/jobs?fields=card — no full text, but the
// employer branch adds remarks (the public card rows have none).
const CARD_ROW = {
  id: 'job-1',
  title: 'Welder',
  location: 'Guyong',
  employment_type: 'Full-time',
  vacancies: 1,
  status: 'rejected',
  created_at: '2026-01-01T00:00:00.000Z',
  applicant_count: 0,
  remarks: 'Add the salary range and your company address.',
}

function renderJobPosts(rows = [CARD_ROW]) {
  getEmployer.mockResolvedValue(APPROVED_EMPLOYER)
  listEmployerJobs.mockResolvedValue({ data: rows, total: rows.length, page: 1, pageSize: 25 })
  return render(
    <MemoryRouter>
      <JobPosts />
    </MemoryRouter>,
  )
}

describe('JobPosts card rows (ADR-065)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('renders the PESO feedback carried by a rejected card-shaped row', async () => {
    renderJobPosts()

    expect(await screen.findByText(`PESO feedback: ${CARD_ROW.remarks}`)).toBeInTheDocument()
  })

  it('opens Edit from the row when the full-row refresh fails, and surfaces the error', async () => {
    getJob.mockRejectedValue(new Error('network down'))
    renderJobPosts()

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Welder' }))
    await screen.findByRole('menu')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit posting' }))

    expect(await screen.findByRole('heading', { name: /edit job vacancy/i })).toBeInTheDocument()
    // The form came from the list row (a card row has no description).
    expect(screen.getByLabelText(/job description/i)).toHaveValue('')
    expect(await screen.findByText('network down')).toBeInTheDocument()
  })
})
