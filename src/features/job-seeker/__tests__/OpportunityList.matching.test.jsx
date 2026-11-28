import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import JobsBrowser from '@/shared/components/JobsBrowser'
import { listJobs } from '@/shared/services/jobs'
import { matchJobs } from '@/shared/services/ai'
import { getReferenceValues } from '@/shared/services/reference'

vi.mock('@/shared/services/jobs', () => ({ listJobs: vi.fn(), listJobsByIds: vi.fn() }))
vi.mock('@/shared/services/ai', () => ({ matchJobs: vi.fn() }))
vi.mock('@/shared/services/reference', () => ({ getReferenceValues: vi.fn() }))

vi.mock('@/shared/hooks/useAuth', () => ({
  default: () => ({ user: { id: 'seeker-1', role: 'job-seeker', skills: [] } }),
}))

const NOTICE = 'AI assistance is unavailable — showing skills-based ranking.'
const LOGIN_NOTICE = 'Log in to use AI job matching.'
const SEEKER_NOTICE = 'AI job matching is available to job-seeker accounts.'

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
  fireEvent.click(screen.getByRole('button', { name: 'Match jobs' }))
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
    matchJobs.mockResolvedValue({ mode: 'ai', ranking: [], reasons: [] })
    getReferenceValues.mockResolvedValue(['Administrative & Office'])
  })

  it('ranks the visible jobs by the server order and passes the per-job reason', async () => {
    matchJobs.mockResolvedValue({
      mode: 'ai',
      ranking: ['j3', 'j1', 'j2'],
      reasons: [{ jobId: 'j3', reason: 'Same barangay and warehouse experience' }],
      generatedAt: '2026-11-05T00:00:00.000Z',
    })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse Helper', 'Administrative Assistant', 'Junior Web Developer']))
    // Only the open + accredited jobs are sent as candidates.
    expect(matchJobs).toHaveBeenCalledWith('night shift', ['j1', 'j2', 'j3'])
    expect(within(cardFor('Warehouse Helper')).getByText('Same barangay and warehouse experience')).toBeInTheDocument()
    // The AI tab and the results area both disclose the active mode.
    expect(screen.getAllByText('AI-assisted ranking active')).toHaveLength(2)
  })

  it('falls back to the standard order with one discreet notice when the request fails', async () => {
    matchJobs.mockRejectedValue(new Error('provider unavailable'))
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    await waitFor(() => expect(cardTitles()).toEqual(STANDARD))
    expect(screen.queryByText('AI-assisted ranking active')).toBeNull()
  })

  it('asks the visitor to log in when the request is refused with 401', async () => {
    matchJobs.mockRejectedValue(Object.assign(new Error('Unauthorized'), { status: 401 }))
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    expect(await screen.findByText(LOGIN_NOTICE)).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).toBeNull()
    await waitFor(() => expect(cardTitles()).toEqual(STANDARD))
  })

  it('names the job-seeker requirement when the request is refused with 403', async () => {
    matchJobs.mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }))
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    expect(await screen.findByText(SEEKER_NOTICE)).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it('dispatches a new request when the same prompt is submitted again', async () => {
    matchJobs.mockResolvedValue({ mode: 'ai', ranking: ['j3', 'j1', 'j2'], reasons: [] })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')
    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse Helper', 'Administrative Assistant', 'Junior Web Developer']))

    await submitPrompt('night shift')

    await waitFor(() => expect(matchJobs).toHaveBeenCalledTimes(2))
    // The second request settles, so Match jobs is usable again (no stuck busy state).
    await waitFor(() => expect(screen.getByRole('button', { name: 'Match jobs' })).toBeEnabled())
  })

  it('retries the same prompt after a failure and clears the notice on success', async () => {
    matchJobs
      .mockRejectedValueOnce(new Error('provider unavailable'))
      .mockResolvedValueOnce({ mode: 'ai', ranking: ['j3', 'j2', 'j1'], reasons: [] })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()

    await submitPrompt('night shift')

    await waitFor(() => expect(matchJobs).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse Helper', 'Junior Web Developer', 'Administrative Assistant']))
    expect(screen.queryByText(NOTICE)).toBeNull()
  })

  it('ignores a late ranking after turning matching off', async () => {
    const pending = deferred()
    matchJobs.mockReturnValue(pending.promise)
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }))
    expect(cardTitles()).toEqual(STANDARD)

    await act(async () => {
      pending.resolve({ mode: 'ai', ranking: ['j3', 'j2', 'j1'], reasons: [{ jobId: 'j3', reason: 'Late reason' }] })
    })

    expect(cardTitles()).toEqual(STANDARD)
    expect(screen.queryByText('Late reason')).toBeNull()
  })

  it('re-ranks only the current page after a filter change', async () => {
    matchJobs.mockResolvedValue({ mode: 'ai', ranking: ['j3', 'j1', 'j2'], reasons: [] })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')
    await waitFor(() => expect(matchJobs).toHaveBeenCalledTimes(1))

    // ADR-065: the server refetches the filtered page, and the ranking follows
    // that page's ids — the previous page's ids are never re-sent.
    listJobs.mockResolvedValue({ jobs: [job()], total: 1 })
    fireEvent.change(screen.getByLabelText('Job field'), { target: { value: 'Administrative & Office' } })

    await waitFor(() => expect(matchJobs).toHaveBeenCalledTimes(2))
    expect(matchJobs).toHaveBeenLastCalledWith('night shift', ['j1'])
    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ field: 'Administrative & Office', page: 1 }))
  })

  it('labels a deterministic ranking as skills-based in both the AI tab and the results', async () => {
    matchJobs.mockResolvedValue({ mode: 'deterministic', ranking: ['j2', 'j1', 'j3'], reasons: [] })
    renderList()
    await screen.findByText('Administrative Assistant')

    await submitPrompt('night shift')

    await waitFor(() => expect(cardTitles()).toEqual(['Junior Web Developer', 'Administrative Assistant', 'Warehouse Helper']))
    // The AI tab status line and the results status line both report the mode.
    expect(screen.getAllByText('Skills-based ranking')).toHaveLength(2)
    expect(screen.queryByText('AI-assisted ranking active')).toBeNull()
  })

  it('clears the AI ranking and returns to the standard order on the Search tab', async () => {
    matchJobs.mockResolvedValue({ mode: 'ai', ranking: ['j3', 'j1', 'j2'], reasons: [] })
    renderList()
    await screen.findByText('Administrative Assistant')

    expect(screen.getByRole('button', { name: 'Search' })).toHaveAttribute('aria-pressed', 'true')
    await submitPrompt('night shift')
    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse Helper', 'Administrative Assistant', 'Junior Web Developer']))
    expect(screen.getAllByText('AI-assisted ranking active')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: 'Search' }))

    expect(cardTitles()).toEqual(STANDARD)
    expect(screen.queryByText('AI-assisted ranking active')).toBeNull()
    expect(screen.queryByLabelText('Your job preferences')).toBeNull()
    expect(screen.getByRole('button', { name: 'Search' })).toHaveAttribute('aria-pressed', 'true')
    expect(matchJobs).toHaveBeenCalledTimes(1)
  })

  it('restores the AI tab and the active request from sessionStorage and re-sends it', async () => {
    matchJobs.mockResolvedValue({ mode: 'ai', ranking: ['j3', 'j1', 'j2'], reasons: [] })
    window.sessionStorage.setItem('joblinked.jobsAi', JSON.stringify({ open: true, prompt: 'night shift' }))
    renderList()
    await screen.findByText('Administrative Assistant')

    expect(screen.getByRole('button', { name: 'AI' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('Your job preferences')).toHaveValue('night shift')
    // Coming back from a job detail re-ranks once, by design.
    await waitFor(() => expect(matchJobs).toHaveBeenCalledWith('night shift', ['j1', 'j2', 'j3']))
    await waitFor(() => expect(cardTitles()).toEqual(['Warehouse Helper', 'Administrative Assistant', 'Junior Web Developer']))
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
