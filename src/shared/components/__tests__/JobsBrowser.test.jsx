import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom'
import JobsBrowser from '../JobsBrowser'
import { listJobs, listJobsByIds } from '@/shared/services/jobs'
import { matchJobs } from '@/shared/services/ai'
import { getReferenceValues } from '@/shared/services/reference'
import { toggleSavedJob } from '@/shared/lib/savedJobs'

vi.mock('@/shared/services/jobs', () => ({ listJobs: vi.fn(), listJobsByIds: vi.fn() }))
vi.mock('@/shared/services/ai', () => ({ matchJobs: vi.fn() }))
vi.mock('@/shared/services/reference', () => ({ getReferenceValues: vi.fn() }))

// Public visitor by default, so cards carry no save control; a test may sign in
// as an employer to cover the seeker-only block.
const auth = vi.hoisted(() => ({ user: null }))
vi.mock('@/shared/hooks/useAuth', () => ({ default: () => auth }))

const JOBS = [
  {
    id: 'job-1',
    title: 'Barangay Health Worker',
    status: 'published',
    field: 'Healthcare',
    location: 'Poblacion',
    employment_type: 'Full-time',
    salary_min: 12000,
    salary_max: 15000,
    created_at: '2026-10-14T00:00:00.000Z',
    employers: { company_name: 'Santa Maria Health Office', accreditation_status: 'approved' },
  },
  {
    id: 'job-2',
    title: 'Junior Web Developer',
    status: 'published',
    field: 'Information Technology',
    location: 'Guyong',
    employment_type: 'Part-time',
    salary_min: 25000,
    salary_max: 35000,
    created_at: '2026-10-10T00:00:00.000Z',
    employers: { company_name: 'Hiraya Digital Studio', accreditation_status: 'approved' },
  },
]

const FIELDS = ['Healthcare', 'Information Technology', 'Sales & Retail']

// The browser now trusts the server for filtering and slicing; this emulator
// applies the same contract so the UI assertions stay about rendering.
function serverPage(rows, params = {}) {
  const { search = '', location = '', field = '', employmentType = '', page = 1, pageSize = 15 } = params
  const text = search.toLowerCase()
  const matching = rows.filter((job) => (
    (!text || `${job.title} ${job.employers?.company_name || ''}`.toLowerCase().includes(text))
    && (!location || String(job.location || '').split(',')[0].trim() === location)
    && (!field || job.field === field)
    && (!employmentType || job.employment_type === employmentType)
  ))
  return { jobs: matching.slice((page - 1) * pageSize, page * pageSize), total: matching.length }
}

// Shows the live URL next to the browser, so a test can prove the browse state
// lives in the address bar (the thing browser back restores).
function UrlProbe() {
  const location = useLocation()
  const navigationType = useNavigationType()
  return (
    <>
      <p data-testid="url">{`${location.pathname}${location.search}`}</p>
      <p data-testid="navigation-type">{navigationType}</p>
    </>
  )
}

function renderBrowser(path = '/jobs') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <JobsBrowser
        jobHref={(id) => `/jobs/${id}`}
      />
      <UrlProbe />
    </MemoryRouter>,
  )
}

const currentUrl = () => screen.getByTestId('url').textContent

const cardTitles = () => [...document.querySelectorAll('.job-card [data-slot="card-title"]')].map((node) => node.textContent)

// Saved ids must be UUID-shaped to reach /jobs/by-ids; the counter keeps them unique.
const savedId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

// Saved jobs are scoped per account (BH-27): saved-mode tests sign in and seed
// the user key, never the legacy device key.
const SEEKER = { id: 'seeker-saved', role: 'job-seeker' }
const savedKey = (userId) => `joblinked.savedJobs.${userId}`

// A promise whose resolution the test controls, for ordering two in-flight reads.
function deferred() {
  let resolve
  const promise = new Promise((res) => { resolve = res })
  return { promise, resolve }
}

describe('JobsBrowser (public mode)', () => {
  beforeEach(() => {
    auth.user = null
    window.localStorage.clear()
    window.sessionStorage.clear()
    vi.clearAllMocks()
    listJobs.mockImplementation((params) => Promise.resolve(serverPage(JOBS, params)))
    listJobsByIds.mockResolvedValue({ jobs: [] })
    matchJobs.mockResolvedValue({ mode: 'ai', ranking: [], reasons: [] })
    getReferenceValues.mockResolvedValue(FIELDS)
  })

  it('links each job to jobHref(id)', async () => {
    renderBrowser()

    const link = await screen.findByRole('link', { name: 'Barangay Health Worker' })
    expect(link).toHaveAttribute('href', '/jobs/job-1')
    const card = within(link.closest('.job-card'))
    expect(card.getByText(/₱12,000/)).toBeInTheDocument()
    expect(card.getByText('Poblacion')).toBeInTheDocument()
    // The type shows in the metadata line and again as the legacy field badge
    // (these fixtures predate structured fields).
    expect(card.getAllByText('Full-time').length).toBeGreaterThan(0)
  })

  it('makes one card-sized server request per view with every filter mapped', async () => {
    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    expect(listJobs).toHaveBeenCalledTimes(1)
    expect(listJobs).toHaveBeenLastCalledWith({
      search: '',
      location: '',
      field: '',
      employmentType: '',
      experience: '',
      salaryMin: null,
      salaryMax: null,
      fields: 'card',
      page: 1,
      pageSize: 15,
      order: 'created_at.desc',
      ranked: null,
    })
  })

  it('does not ask for profile ranking for a public visitor', async () => {
    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ ranked: null }))
  })

  it('asks for profile-ranked results for a signed-in job-seeker', async () => {
    auth.user = { id: 'seeker-1', role: 'job-seeker' }
    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ ranked: 1 }))
  })

  it('renders the server-ranked page order instead of re-sorting it on the client', async () => {
    auth.user = { id: 'seeker-1', role: 'job-seeker', skills: ['MS Excel'] }
    // The server put sales first for this profile; the old client sort scored
    // dev on the seeker's skill and would have put it first.
    const ranked = [
      { ...JOBS[0], id: 'job-sales', title: 'Sales Associate', skills: ['Customer Service'] },
      { ...JOBS[1], id: 'job-dev', title: 'Junior Web Developer', skills: ['MS Excel'] },
    ]
    listJobs.mockResolvedValue({ jobs: ranked, total: ranked.length })

    renderBrowser()
    await screen.findByText('Sales Associate')

    expect(cardTitles()).toEqual(['Sales Associate', 'Junior Web Developer'])
    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ ranked: 1 }))
  })

  it('debounces a keyword burst into one request and the last value wins', async () => {
    vi.useFakeTimers()
    try {
      renderBrowser()
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(listJobs).toHaveBeenCalledTimes(1)

      const input = screen.getByLabelText('Search your recommendations')
      fireEvent.change(input, { target: { value: 'd' } })
      fireEvent.change(input, { target: { value: 'de' } })
      fireEvent.change(input, { target: { value: 'dev' } })
      // Typing alone never fires a request.
      expect(listJobs).toHaveBeenCalledTimes(1)

      await act(async () => { await vi.advanceTimersByTimeAsync(299) })
      expect(listJobs).toHaveBeenCalledTimes(1)

      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(listJobs).toHaveBeenCalledTimes(2)
      expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'dev', page: 1 }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('filters the cards from the search input', async () => {
    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    fireEvent.change(screen.getByLabelText('Search your recommendations'), { target: { value: 'developer' } })

    await waitFor(() => expect(screen.queryByText('Barangay Health Worker')).toBeNull())
    expect(screen.getByText('Junior Web Developer')).toBeInTheDocument()
    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'developer' }))
  })

  it('filters the cards from the Barangay select', async () => {
    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    fireEvent.change(screen.getByLabelText('Barangay'), { target: { value: 'Guyong' } })

    await waitFor(() => expect(screen.queryByText('Barangay Health Worker')).toBeNull())
    expect(screen.getByText('Junior Web Developer')).toBeInTheDocument()
    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ location: 'Guyong' }))
  })

  it('offers the job_field vocabulary and sends the chosen field', async () => {
    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    const fieldSelect = screen.getByLabelText('Job field')
    await waitFor(() => expect(within(fieldSelect).getAllByRole('option')).toHaveLength(FIELDS.length + 1))
    expect(getReferenceValues).toHaveBeenCalledWith('job_field')
    const options = within(fieldSelect).getAllByRole('option').map((option) => option.textContent)
    expect(options).toEqual(['All fields', ...FIELDS])

    fireEvent.change(fieldSelect, { target: { value: 'Healthcare' } })

    await waitFor(() => expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ field: 'Healthcare' })))
  })

  it('takes the vacancy count and pager from the response total, not the row count', async () => {
    const rows = Array.from({ length: 15 }, (_, index) => ({
      ...JOBS[0],
      id: `job-total-${index + 1}`,
      title: `Vacancy ${index + 1}`,
    }))
    listJobs.mockResolvedValue({ jobs: rows, total: 40 })

    renderBrowser()

    expect(await screen.findByText('40 matching vacancies')).toBeInTheDocument()
    expect(screen.getByText('1–15 of 40 jobs')).toBeInTheDocument()
    expect(screen.getByText('1 / 3')).toBeInTheDocument()
  })

  it('sends the match endpoint only the ids on the current page', async () => {
    auth.user = { id: 'seeker-1', role: 'job-seeker', skills: [] }
    const rows = Array.from({ length: 15 }, (_, index) => ({
      ...JOBS[0],
      id: `job-match-${index + 1}`,
      title: `Vacancy ${index + 1}`,
    }))
    listJobs.mockResolvedValue({ jobs: rows, total: 40 })

    renderBrowser()
    await screen.findByText('Vacancy 1')

    fireEvent.click(screen.getByRole('button', { name: 'AI' }))
    fireEvent.change(screen.getByLabelText('Your job preferences'), { target: { value: 'night shift' } })
    fireEvent.click(screen.getByRole('button', { name: 'Match jobs' }))

    await waitFor(() => expect(matchJobs).toHaveBeenCalledWith('night shift', rows.map((job) => job.id)))
    // The AI pool is a newest-100 read, never profile-ranked.
    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ pageSize: 100, ranked: null }))
  })

  it('fetches saved jobs by id and truncates the list at 500', async () => {
    auth.user = SEEKER
    const ids = Array.from({ length: 501 }, (_, index) => savedId(index + 1))
    window.localStorage.setItem(savedKey(SEEKER.id), JSON.stringify(ids))
    listJobsByIds.mockResolvedValue({ jobs: [{ ...JOBS[0], id: savedId(1) }] })

    render(
      <MemoryRouter>
        <JobsBrowser saved jobHref={(id) => `/jobs/${id}`} />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Barangay Health Worker')).toBeInTheDocument()
    expect(listJobsByIds).toHaveBeenCalledTimes(1)
    expect(listJobsByIds).toHaveBeenCalledWith(ids.slice(0, 500))
    expect(listJobs).not.toHaveBeenCalled()
  })

  it('reads saved state for the signed-in user and follows an account switch', async () => {
    const first = { id: 'seeker-a', role: 'job-seeker' }
    const second = { id: 'seeker-b', role: 'job-seeker' }
    auth.user = first
    window.localStorage.setItem(savedKey(first.id), JSON.stringify(['job-1']))
    window.localStorage.setItem(savedKey(second.id), JSON.stringify(['job-2']))

    const view = renderBrowser()
    expect(await screen.findByRole('button', { name: 'Unsave Barangay Health Worker' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save Junior Web Developer' })).toBeInTheDocument()

    // One device, another account: the saved state follows the new identity.
    auth.user = second
    view.rerender(
      <MemoryRouter>
        <JobsBrowser jobHref={(id) => `/jobs/${id}`} />
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByRole('button', { name: 'Unsave Junior Web Developer' })).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Save Barangay Health Worker' })).toBeInTheDocument()
  })

  it('drops corrupt saved ids before the by-ids request', async () => {
    auth.user = SEEKER
    window.localStorage.setItem(savedKey(SEEKER.id), JSON.stringify(['not-a-uuid', savedId(1), savedId(2)]))
    listJobsByIds.mockResolvedValue({ jobs: [{ ...JOBS[0], id: savedId(1) }] })

    render(
      <MemoryRouter>
        <JobsBrowser saved jobHref={(id) => `/jobs/${id}`} />
      </MemoryRouter>,
    )

    expect(await screen.findByText('Barangay Health Worker')).toBeInTheDocument()
    expect(listJobsByIds).toHaveBeenCalledWith([savedId(1), savedId(2)])
  })

  it('shows the empty state without a request when every saved id is corrupt', async () => {
    auth.user = SEEKER
    window.localStorage.setItem(savedKey(SEEKER.id), JSON.stringify(['bad-id', '{"nope":true}']))

    render(
      <MemoryRouter>
        <JobsBrowser saved jobHref={(id) => `/jobs/${id}`} />
      </MemoryRouter>,
    )

    expect(await screen.findByText('No saved jobs.')).toBeInTheDocument()
    expect(listJobsByIds).not.toHaveBeenCalled()
  })

  it('renders InlineError when the saved-jobs request fails', async () => {
    auth.user = SEEKER
    window.localStorage.setItem(savedKey(SEEKER.id), JSON.stringify([savedId(1)]))
    listJobsByIds.mockRejectedValue(new Error('saved jobs unavailable'))

    render(
      <MemoryRouter>
        <JobsBrowser saved jobHref={(id) => `/jobs/${id}`} />
      </MemoryRouter>,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('saved jobs unavailable')
  })

  it('ignores URL filter values the facets do not offer', async () => {
    renderBrowser('/jobs?type=Bogus&salary=9-1&experience=Nope')

    expect(await screen.findByText('Barangay Health Worker')).toBeInTheDocument()
    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({
      employmentType: '',
      salaryMin: null,
      salaryMax: null,
      experience: '',
    }))
    expect(screen.getByLabelText('Employment type')).toHaveValue('')
    expect(screen.getByLabelText('Monthly salary')).toHaveValue('')
    expect(screen.getByLabelText('Experience level')).toHaveValue('')
  })

  it('clamps a URL page past the last page to the last real page', async () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({
      ...JOBS[0],
      id: `job-clamp-${index + 1}`,
      title: `Vacancy ${index + 1}`,
    }))
    listJobs.mockImplementation((params) => Promise.resolve(serverPage(rows, params)))

    renderBrowser('/jobs?page=99')

    expect(await screen.findByText('16–20 of 20 jobs')).toBeInTheDocument()
    await waitFor(() => expect(listJobs).toHaveBeenCalledTimes(2))
    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
    expect(screen.getByText('20 matching vacancies')).toBeInTheDocument()
  })

  it('keeps the experience facet byte-identical to the server buckets', async () => {
    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    const options = within(screen.getByLabelText('Experience level')).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([
      'Any experience',
      'No experience',
      'Entry level',
      '1–3 years',
      '3+ years',
    ])
    // The en dash, not a hyphen: the server filter accepts exactly this string.
    expect(options[3].textContent.charCodeAt(1)).toBe(0x2013)
  })

  it('shows the empty state instead of crashing on a malformed payload', async () => {
    listJobs.mockResolvedValue({})

    renderBrowser()

    expect(await screen.findByText('No jobs match this search.')).toBeInTheDocument()
    expect(screen.getByText('0 matching vacancies')).toBeInTheDocument()
  })

  it('hydrates the search, filters, and page from the URL', async () => {
    listJobs.mockResolvedValue({
      jobs: Array.from({ length: 3 }, (_, index) => ({
        ...JOBS[0],
        id: `job-url-${index + 16}`,
        title: `Vacancy ${index + 16}`,
      })),
      total: 18,
    })
    renderBrowser('/jobs?keyword=vacancy&location=Poblacion&type=Full-time&page=2')

    expect(await screen.findByText('16–18 of 18 jobs')).toBeInTheDocument()
    expect(screen.getByLabelText('Search your recommendations')).toHaveValue('vacancy')
    expect(screen.getByLabelText('Barangay')).toHaveValue('Poblacion')
    expect(screen.getByLabelText('Employment type')).toHaveValue('Full-time')
    expect(screen.getByText('18 matching vacancies')).toBeInTheDocument()
    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({
      search: 'vacancy',
      location: 'Poblacion',
      employmentType: 'Full-time',
      page: 2,
    }))
  })

  it('ignores an unparseable page param instead of showing an empty page', async () => {
    renderBrowser('/jobs?page=not-a-number')

    expect(await screen.findByText('Barangay Health Worker')).toBeInTheDocument()
    expect(screen.getByText('1–2 of 2 jobs')).toBeInTheDocument()
  })

  it('writes each change to the URL with replace, so back never steps through keystrokes', async () => {
    renderBrowser()
    await screen.findByText('Barangay Health Worker')
    expect(currentUrl()).toBe('/jobs')

    fireEvent.change(screen.getByLabelText('Search your recommendations'), { target: { value: 'developer' } })

    await waitFor(() => expect(currentUrl()).toBe('/jobs?keyword=developer'))
    expect(screen.getByTestId('navigation-type').textContent).toBe('REPLACE')
  })

  it('drops empty values so a clean browse URL stays clean', async () => {
    renderBrowser('/jobs?keyword=developer')
    await screen.findByText('Junior Web Developer')

    fireEvent.change(screen.getByLabelText('Search your recommendations'), { target: { value: '' } })

    await waitFor(() => expect(currentUrl()).toBe('/jobs'))
  })

  it('writes the current page to the URL', async () => {
    const rows = Array.from({ length: 16 }, (_, index) => ({
      ...JOBS[0],
      id: `job-page-url-${index + 1}`,
      title: `Vacancy ${index + 1}`,
    }))
    listJobs.mockImplementation((params) => Promise.resolve(serverPage(rows, params)))

    renderBrowser()
    await screen.findByText('1–15 of 16 jobs')

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))

    await waitFor(() => expect(currentUrl()).toBe('/jobs?page=2'))
    expect(await screen.findByText('16–16 of 16 jobs')).toBeInTheDocument()
    expect(listJobs).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }))
  })

  it('asks a signed-out visitor to log in instead of showing the AI form', async () => {
    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    fireEvent.click(screen.getByRole('button', { name: 'AI' }))

    expect(screen.getByText('Log in to use AI job matching.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login')
    expect(screen.queryByLabelText('Your job preferences')).toBeNull()
    expect(matchJobs).not.toHaveBeenCalled()
  })

  it('never sends a restored AI prompt for a signed-out visitor', async () => {
    window.sessionStorage.setItem('joblinked.jobsAi', JSON.stringify({ open: true, prompt: 'night shift' }))

    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    expect(screen.getByRole('button', { name: 'AI' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Log in to use AI job matching.')).toBeInTheDocument()
    expect(matchJobs).not.toHaveBeenCalled()
  })

  it('tells a signed-in employer that AI matching is for job-seekers', async () => {
    auth.user = { id: 'emp-1', role: 'employer' }
    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    fireEvent.click(screen.getByRole('button', { name: 'AI' }))

    expect(screen.getByText('AI job matching is available to job-seeker accounts.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Log in' })).toBeNull()
    expect(screen.queryByLabelText('Your job preferences')).toBeNull()
    expect(matchJobs).not.toHaveBeenCalled()
  })

  it('restores the same results when remounted on the same URL (browser back)', async () => {
    const { unmount } = renderBrowser()
    await screen.findByText('Barangay Health Worker')

    fireEvent.change(screen.getByLabelText('Search your recommendations'), { target: { value: 'developer' } })
    fireEvent.change(screen.getByLabelText('Barangay'), { target: { value: 'Guyong' } })
    await waitFor(() => expect(screen.queryByText('Barangay Health Worker')).toBeNull())
    await waitFor(() => expect(currentUrl()).toContain('keyword=developer'))
    await waitFor(() => expect(currentUrl()).toContain('location=Guyong'))
    const restoredUrl = currentUrl()
    unmount()

    // Opening a job and going back remounts the browser on exactly this URL.
    renderBrowser(restoredUrl)

    expect(await screen.findByText('Junior Web Developer')).toBeInTheDocument()
    expect(screen.getByLabelText('Search your recommendations')).toHaveValue('developer')
    expect(screen.getByLabelText('Barangay')).toHaveValue('Guyong')
    expect(screen.queryByText('Barangay Health Worker')).toBeNull()
  })

  it('keeps the newest saved-jobs response when the older one resolves last', async () => {
    auth.user = SEEKER
    const older = deferred()
    const newer = deferred()
    window.localStorage.setItem(savedKey(SEEKER.id), JSON.stringify([savedId(1)]))
    listJobsByIds.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)

    render(
      <MemoryRouter>
        <JobsBrowser saved jobHref={(id) => `/jobs/${id}`} />
      </MemoryRouter>,
    )

    await waitFor(() => expect(listJobsByIds).toHaveBeenCalledTimes(1))
    expect(listJobsByIds).toHaveBeenNthCalledWith(1, [savedId(1)])

    // A save lands while the first read is still in flight, so the effect re-runs.
    act(() => { toggleSavedJob(savedId(2), SEEKER.id) })
    await waitFor(() => expect(listJobsByIds).toHaveBeenCalledTimes(2))
    expect(listJobsByIds).toHaveBeenNthCalledWith(2, [savedId(1), savedId(2)])

    // The newest request lands first...
    await act(async () => {
      newer.resolve({ jobs: [{ ...JOBS[1], id: savedId(2) }] })
      await newer.promise
    })
    expect(await screen.findByText('Junior Web Developer')).toBeInTheDocument()

    // ...and the stale one must not overwrite it.
    await act(async () => {
      older.resolve({ jobs: [{ ...JOBS[0], id: savedId(1) }] })
      await older.promise
    })
    expect(screen.queryByText('Barangay Health Worker')).toBeNull()
    expect(screen.getByText('Junior Web Developer')).toBeInTheDocument()
  })

  it('hydrates a valid salary range and experience from the URL', async () => {
    renderBrowser('/jobs?salary=15000-25000&experience=Entry level')

    expect(await screen.findByText('Barangay Health Worker')).toBeInTheDocument()
    expect(listJobs).toHaveBeenCalledTimes(1)
    expect(listJobs).toHaveBeenLastCalledWith({
      search: '',
      location: '',
      field: '',
      employmentType: '',
      experience: 'Entry level',
      salaryMin: 15000,
      salaryMax: 25000,
      fields: 'card',
      page: 1,
      pageSize: 15,
      order: 'created_at.desc',
      ranked: null,
    })
    expect(screen.getByLabelText('Monthly salary')).toHaveValue('15000-25000')
    expect(screen.getByLabelText('Experience level')).toHaveValue('Entry level')
  })
})
