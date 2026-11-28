import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import JobsBrowser from '@/shared/components/JobsBrowser'
import { listJobs } from '@/shared/services/jobs'
import { matchJobs } from '@/shared/services/ai'
import { getReferenceValues } from '@/shared/services/reference'
import {
  MATCH_BUTTON_BUSY,
  MATCH_LOGIN_REQUIRED,
  MATCH_RETRY,
  MATCH_RUNNING,
  MATCH_SEEKER_ONLY,
  MATCH_SHOW_ALL,
  MATCH_UNAVAILABLE_BODY,
  MATCH_UNAVAILABLE_TITLE,
  matchDoneLabel,
} from '@/shared/content/matching'

vi.mock('@/shared/services/jobs', () => ({ listJobs: vi.fn(), listJobsByIds: vi.fn() }))
vi.mock('@/shared/services/ai', () => ({ matchJobs: vi.fn() }))
vi.mock('@/shared/services/reference', () => ({ getReferenceValues: vi.fn() }))

vi.mock('@/shared/hooks/useAuth', () => ({
  default: () => ({ user: { id: 'seeker-1', role: 'job-seeker', skills: [] } }),
}))

function job(overrides = {}) {
  return {
    id: 'j1',
    title: 'Administrative Assistant',
    status: 'published',
    location: 'Poblacion',
    employment_type: 'Full-time',
    field: 'Administrative & Office',
    salary_min: 18000,
    salary_max: 22000,
    created_at: '2026-10-18T00:00:00.000Z',
    employers: { company_name: 'Northfield Business Solutions', accreditation_status: 'approved' },
    ...overrides,
  }
}

const JOBS = [
  job(),
  job({ id: 'j2', title: 'Junior Web Developer', created_at: '2026-10-10T00:00:00.000Z', employers: { company_name: 'Hiraya Digital Studio', accreditation_status: 'approved' } }),
  job({ id: 'j3', title: 'Warehouse Helper', created_at: '2026-10-05T00:00:00.000Z', employers: { company_name: 'Santa Maria Logistics', accreditation_status: 'approved' } }),
  // Not part of the matching pool: the employer is not accredited yet.
  job({ id: 'j4', title: 'Pending Employer Role', employers: { company_name: 'Unvetted Corp', accreditation_status: 'pending' } }),
]

const STANDARD = ['Administrative Assistant', 'Junior Web Developer', 'Warehouse Helper']

// The acceptance case: 16 browsable jobs and 16 picks = two pages of 15.
const POOL = Array.from({ length: 16 }, (_, index) => job({
  id: `j${index + 1}`,
  title: `Vacancy ${index + 1}`,
  created_at: `2026-10-${String(20 - index).padStart(2, '0')}T00:00:00.000Z`,
}))
const SIXTEEN_PICKS = POOL.map((item, index) => ({ jobId: item.id, reason: `Pick ${index + 1}` }))

function cardTitles() {
  return [...document.querySelectorAll('.job-card [data-slot="card-title"]')].map((node) => node.textContent)
}

function cardFor(title) {
  return screen.getByText(title, { selector: 'a' }).closest('.job-card')
}

function renderList() {
  return render(<MemoryRouter><JobsBrowser jobHref={(id) => `/job-seeker/jobs/${id}`} /></MemoryRouter>)
}

async function submitPrompt(text) {
  if (!screen.queryByLabelText('Your job preferences')) {
    fireEvent.click(screen.getByRole('button', { name: 'AI' }))
  }
  fireEvent.change(screen.getByLabelText('Your job preferences'), { target: { value: text } })
  // A previous request may still be settling, when the button reads "Matching…".
  fireEvent.click(await screen.findByRole('button', { name: 'Match jobs' }))
}

function deferred() {
  let resolve
  const promise = new Promise((settle) => { resolve = settle })
  return { promise, resolve }
}

describe('OpportunityList AI matching', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    vi.clearAllMocks()
    listJobs.mockResolvedValue({ jobs: JOBS, total: JOBS.length })
    matchJobs.mockResolvedValue({ mode: 'ai', reasons: [] })
    getReferenceValues.mockResolvedValue(['Administrative & Office'])
  })

  it('requests the newest 100-job pool and sends every browsable id', async () => {
    matchJobs.mockResolvedValue({ mode: 'ai', reasons: [{ jobId: 'j1', reason: 'Same barangay' }] })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    await waitFor(() => expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({
      page: 1,
      pageSize: 100,
      fields: 'card',
    })))
    // Only the open + accredited jobs are sent as candidates.
    await waitFor(() => expect(matchJobs).toHaveBeenCalledWith('night shift', ['j1', 'j2', 'j3']))
    expect(await screen.findByText(matchDoneLabel(1))).toBeInTheDocument()
  })

  it('renders only the AI picks, in the model order, with the per-job reason', async () => {
    matchJobs.mockResolvedValue({
      mode: 'ai',
      reasons: [
        { jobId: 'j3', reason: 'Same barangay and warehouse experience' },
        { jobId: 'j1', reason: 'Office schedule fits' },
      ],
    })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse Helper', 'Administrative Assistant']))
    expect(within(cardFor('Warehouse Helper')).getByText('Same barangay and warehouse experience')).toBeInTheDocument()
    // The unpicked job is not shown, ranked or not.
    expect(screen.queryByText('Junior Web Developer')).toBeNull()
    expect(screen.getAllByText(matchDoneLabel(2))).toHaveLength(1)
  })

  it('paginates picks at 15 per page: 16 picks span two pages', async () => {
    listJobs.mockResolvedValue({ jobs: POOL, total: POOL.length })
    matchJobs.mockResolvedValue({ mode: 'ai', reasons: SIXTEEN_PICKS })

    renderList()
    await screen.findByText('Vacancy 1')

    await submitPrompt('night shift')

    await waitFor(() => expect(cardTitles()).toHaveLength(15))
    expect(cardTitles()[0]).toBe('Vacancy 1')
    expect(screen.getByText('1–15 of 16 jobs')).toBeInTheDocument()
    expect(screen.getByText('1 / 2')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))

    await waitFor(() => expect(cardTitles()).toEqual(['Vacancy 16']))
    expect(screen.getByText('16–16 of 16 jobs')).toBeInTheDocument()
    expect(screen.getByText('2 / 2')).toBeInTheDocument()
    expect(screen.getAllByText(matchDoneLabel(16))).toHaveLength(1)
  })

  it('re-ranks when a new prompt is submitted from picks page 2', async () => {
    listJobs.mockResolvedValue({ jobs: POOL, total: POOL.length })
    matchJobs
      .mockResolvedValueOnce({ mode: 'ai', reasons: SIXTEEN_PICKS })
      .mockResolvedValueOnce({ mode: 'ai', reasons: [{ jobId: 'j1', reason: 'New pick' }] })

    renderList()
    await screen.findByText('Vacancy 1')

    await submitPrompt('night shift')
    await waitFor(() => expect(cardTitles()).toHaveLength(15))

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() => expect(cardTitles()).toEqual(['Vacancy 16']))

    await submitPrompt('weekend shift')

    await waitFor(() => expect(matchJobs).toHaveBeenCalledTimes(2))
    expect(matchJobs).toHaveBeenLastCalledWith('weekend shift', POOL.map((item) => item.id))
    await waitFor(() => expect(cardTitles()).toEqual(['Vacancy 1']))
    expect(screen.getByText('New pick')).toBeInTheDocument()
    expect(screen.queryByText(MATCH_RUNNING)).toBeNull()
  })

  it('shows the large unavailable state with Retry and Show all jobs when AI falls back', async () => {
    listJobs.mockResolvedValue({ jobs: JOBS, total: 3 })
    matchJobs.mockResolvedValue({ mode: 'deterministic', ranking: ['j2', 'j1', 'j3'], reasons: [] })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    expect(await screen.findByText(MATCH_UNAVAILABLE_TITLE)).toBeInTheDocument()
    expect(screen.getByText(MATCH_UNAVAILABLE_BODY)).toBeInTheDocument()
    // No unranked jobs are shown in the AI view.
    expect(cardTitles()).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: MATCH_RETRY }))

    await waitFor(() => expect(matchJobs).toHaveBeenCalledTimes(2))
    expect(screen.getByText(MATCH_UNAVAILABLE_TITLE)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: MATCH_SHOW_ALL }))

    await waitFor(() => expect(cardTitles()).toEqual(STANDARD))
    expect(screen.queryByText(MATCH_UNAVAILABLE_TITLE)).toBeNull()
    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, pageSize: 15 }))
    expect(screen.getByText('1–3 of 3 jobs')).toBeInTheDocument()
  })

  it('retries a failed pool fetch, then ranks the recovered pool', async () => {
    listJobs
      .mockResolvedValueOnce({ jobs: JOBS, total: 3 })
      .mockRejectedValueOnce(new Error('pool unavailable'))
      .mockResolvedValue({ jobs: JOBS, total: 3 })
    matchJobs.mockResolvedValue({ mode: 'ai', reasons: [{ jobId: 'j3', reason: 'Closest match' }] })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    expect(await screen.findByText(MATCH_UNAVAILABLE_TITLE)).toBeInTheDocument()
    expect(screen.getByText('pool unavailable')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: MATCH_RETRY }))

    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse Helper']))
    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, pageSize: 100 }))
  })

  it('says no jobs match when the AI answered with no picks', async () => {
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    expect(await screen.findByText('No jobs match that request.')).toBeInTheDocument()
    expect(screen.getByText('Clear the matching request to return to skills-based browsing.')).toBeInTheDocument()
    expect(cardTitles()).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Clear matching' }))

    await waitFor(() => expect(cardTitles()).toEqual(STANDARD))
  })

  it('shows a pending strip and a busy button, then the done strip', async () => {
    const pending = deferred()
    matchJobs.mockReturnValue(pending.promise)
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    expect(await screen.findByText(MATCH_RUNNING)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: MATCH_BUTTON_BUSY })).toBeDisabled())

    await act(async () => {
      pending.resolve({ mode: 'ai', reasons: [{ jobId: 'j3', reason: 'Late reason' }] })
    })

    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse Helper']))
    expect(screen.getAllByText(matchDoneLabel(1))).toHaveLength(1)
    expect(screen.queryByText(MATCH_RUNNING)).toBeNull()
    expect(screen.getByRole('button', { name: 'Match jobs' })).toBeEnabled()
  })

  it('re-fetches the 100-job pool and re-ranks only the new pool after a filter change', async () => {
    matchJobs
      .mockResolvedValueOnce({ mode: 'ai', reasons: [{ jobId: 'j3', reason: 'Old pick' }] })
      .mockResolvedValueOnce({ mode: 'ai', reasons: [{ jobId: 'j1', reason: 'New pick' }] })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')
    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse Helper']))

    listJobs.mockResolvedValue({ jobs: [job()], total: 1 })
    fireEvent.change(screen.getByLabelText('Job field'), { target: { value: 'Administrative & Office' } })

    await waitFor(() => expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({
      field: 'Administrative & Office',
      page: 1,
      pageSize: 100,
    })))
    await waitFor(() => expect(matchJobs).toHaveBeenLastCalledWith('night shift', ['j1']))
    await waitFor(() => expect(cardTitles()).toEqual(['Administrative Assistant']))
    expect(screen.queryByText('Old pick')).toBeNull()
    expect(screen.getByText('New pick')).toBeInTheDocument()
  })

  it('shows no matches instead of a stuck skeleton when a filter change empties the pool', async () => {
    const pending = deferred()
    matchJobs.mockReturnValueOnce(pending.promise)
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')
    await waitFor(() => expect(matchJobs).toHaveBeenCalledTimes(1))

    listJobs.mockResolvedValue({ jobs: [], total: 0 })
    fireEvent.change(screen.getByLabelText('Job field'), { target: { value: 'Administrative & Office' } })

    expect(await screen.findByText('No jobs match that request.')).toBeInTheDocument()
    expect(screen.queryByText(MATCH_RUNNING)).toBeNull()

    await act(async () => {
      pending.resolve({ mode: 'ai', reasons: [{ jobId: 'j1', reason: 'Late pick' }] })
    })

    expect(screen.getByText('No jobs match that request.')).toBeInTheDocument()
    expect(screen.queryByText('Late pick')).toBeNull()
  })

  it('restores the normal list and pager when matching is turned off', async () => {
    listJobs.mockResolvedValue({ jobs: JOBS, total: 3 })
    matchJobs.mockResolvedValue({ mode: 'ai', reasons: [{ jobId: 'j3', reason: 'Closest match' }] })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')
    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse Helper']))
    expect(screen.getByText('1–1 of 1 jobs')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))

    await waitFor(() => expect(cardTitles()).toEqual(STANDARD))
    expect(screen.getByText('1–3 of 3 jobs')).toBeInTheDocument()
    expect(screen.queryByText('Closest match')).toBeNull()
    expect(matchJobs).toHaveBeenCalledTimes(1)
  })

  it('ignores a late ranking after turning matching off', async () => {
    const pending = deferred()
    matchJobs.mockReturnValue(pending.promise)
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(cardTitles()).toEqual(STANDARD))

    await act(async () => {
      pending.resolve({ mode: 'ai', reasons: [{ jobId: 'j3', reason: 'Late reason' }] })
    })

    expect(cardTitles()).toEqual(STANDARD)
    expect(screen.queryByText('Late reason')).toBeNull()
  })

  it('asks the visitor to log in when the request is refused with 401', async () => {
    matchJobs.mockRejectedValue(Object.assign(new Error('Unauthorized'), { status: 401 }))
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    expect(await screen.findByText(MATCH_LOGIN_REQUIRED)).toBeInTheDocument()
    expect(screen.getByText(MATCH_UNAVAILABLE_TITLE)).toBeInTheDocument()
    expect(screen.queryByText(MATCH_UNAVAILABLE_BODY)).toBeNull()
  })

  it('names the job-seeker requirement when the request is refused with 403', async () => {
    matchJobs.mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }))
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    expect(await screen.findByText(MATCH_SEEKER_ONLY)).toBeInTheDocument()
    expect(screen.getByText(MATCH_UNAVAILABLE_TITLE)).toBeInTheDocument()
  })

  it('dispatches a new request when the same prompt is submitted again', async () => {
    matchJobs.mockResolvedValue({ mode: 'ai', reasons: [{ jobId: 'j3', reason: 'Closest match' }] })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')
    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse Helper']))

    await submitPrompt('night shift')

    await waitFor(() => expect(matchJobs).toHaveBeenCalledTimes(2))
    // The second request settles, so Match jobs is usable again (no stuck busy state).
    await waitFor(() => expect(screen.getByRole('button', { name: 'Match jobs' })).toBeEnabled())
  })

  it('replaces the large state with picks when a retry succeeds', async () => {
    matchJobs
      .mockRejectedValueOnce(new Error('provider unavailable'))
      .mockResolvedValueOnce({ mode: 'ai', reasons: [{ jobId: 'j2', reason: 'Back up' }] })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')
    expect(await screen.findByText(MATCH_UNAVAILABLE_TITLE)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: MATCH_RETRY }))

    await waitFor(() => expect(cardTitles()).toEqual(['Junior Web Developer']))
    expect(screen.queryByText(MATCH_UNAVAILABLE_TITLE)).toBeNull()
  })

  it('clears the AI ranking and returns to the standard order on the Search tab', async () => {
    matchJobs.mockResolvedValue({ mode: 'ai', reasons: [{ jobId: 'j3', reason: 'Closest match' }] })
    renderList()
    await screen.findByText('Administrative Assistant')

    expect(screen.getByRole('button', { name: 'Search' })).toHaveAttribute('aria-pressed', 'true')
    await submitPrompt('night shift')
    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse Helper']))
    expect(screen.getAllByText(matchDoneLabel(1))).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() => expect(cardTitles()).toEqual(STANDARD))
    expect(screen.queryByText(matchDoneLabel(1))).toBeNull()
    expect(screen.queryByLabelText('Your job preferences')).toBeNull()
    expect(screen.getByRole('button', { name: 'Search' })).toHaveAttribute('aria-pressed', 'true')
    expect(matchJobs).toHaveBeenCalledTimes(1)
  })

  it('restores the AI tab and the active request from sessionStorage and re-sends it', async () => {
    matchJobs.mockResolvedValue({ mode: 'ai', reasons: [{ jobId: 'j3', reason: 'Closest match' }] })
    window.sessionStorage.setItem('joblinked.jobsAi', JSON.stringify({ open: true, prompt: 'night shift' }))
    renderList()

    expect(await screen.findByText('Warehouse Helper')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'AI' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Your job preferences')).toHaveValue('night shift')
    // Coming back from a job detail re-ranks once, by design.
    expect(matchJobs).toHaveBeenCalledWith('night shift', ['j1', 'j2', 'j3'])
    // The picks-only view never flashes the full unfiltered pool.
    expect(screen.queryByText('Administrative Assistant')).toBeNull()
  })

  it('stores the active request and clears it when matching is turned off', async () => {
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    await waitFor(() => expect(JSON.parse(window.sessionStorage.getItem('joblinked.jobsAi'))).toEqual({ open: true, prompt: 'night shift' }))

    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))

    await waitFor(() => expect(window.sessionStorage.getItem('joblinked.jobsAi')).toBeNull())
  })

  it('clears the stored request on the Search tab', async () => {
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')
    await waitFor(() => expect(window.sessionStorage.getItem('joblinked.jobsAi')).not.toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Search' }))

    await waitFor(() => expect(window.sessionStorage.getItem('joblinked.jobsAi')).toBeNull())
  })
})
