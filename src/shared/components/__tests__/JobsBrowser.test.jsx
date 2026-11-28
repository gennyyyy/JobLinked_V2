import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom'
import JobsBrowser from '../JobsBrowser'
import { listJobs } from '@/shared/services/jobs'
import { matchJobs } from '@/shared/services/ai'

vi.mock('@/shared/services/jobs', () => ({ listJobs: vi.fn() }))
vi.mock('@/shared/services/ai', () => ({ matchJobs: vi.fn() }))

// Public visitor by default, so cards carry no save control; a test may sign in
// as an employer to cover the seeker-only block.
const auth = vi.hoisted(() => ({ user: null }))
vi.mock('@/shared/hooks/useAuth', () => ({ default: () => auth }))

const JOBS = [
  {
    id: 'job-1',
    title: 'Barangay Health Worker',
    status: 'published',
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
    location: 'Guyong',
    employment_type: 'Part-time',
    salary_min: 25000,
    salary_max: 35000,
    created_at: '2026-10-10T00:00:00.000Z',
    employers: { company_name: 'Hiraya Digital Studio', accreditation_status: 'approved' },
  },
]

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

describe('JobsBrowser (public mode)', () => {
  beforeEach(() => {
    auth.user = null
    window.localStorage.clear()
    window.sessionStorage.clear()
    vi.clearAllMocks()
    listJobs.mockResolvedValue({ jobs: JOBS, total: JOBS.length })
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

  it('filters the cards from the search input', async () => {
    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    fireEvent.change(screen.getByLabelText('Search your recommendations'), { target: { value: 'developer' } })

    await waitFor(() => expect(screen.queryByText('Barangay Health Worker')).toBeNull())
    expect(screen.getByText('Junior Web Developer')).toBeInTheDocument()
  })

  it('filters the cards from the Barangay select', async () => {
    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    fireEvent.change(screen.getByLabelText('Barangay'), { target: { value: 'Guyong' } })

    await waitFor(() => expect(screen.queryByText('Barangay Health Worker')).toBeNull())
    expect(screen.getByText('Junior Web Developer')).toBeInTheDocument()
  })

  it('offers only structured fields and leaves legacy rows under All fields', async () => {
    listJobs.mockResolvedValue({
      jobs: [
        { ...JOBS[0], field: 'Healthcare' },
        { ...JOBS[1], field: 'Information Technology' },
        { ...JOBS[0], id: 'job-3', title: 'Warehouse Helper', field: null, tags: ['Urgent Hiring'] },
      ],
      total: 3,
    })
    renderBrowser()
    await screen.findByText('Barangay Health Worker')

    const fieldSelect = screen.getByLabelText('Job field')
    const options = within(fieldSelect).getAllByRole('option').map((option) => option.textContent)
    expect(options).toEqual(['All fields', 'Healthcare', 'Information Technology'])

    fireEvent.change(fieldSelect, { target: { value: 'Healthcare' } })

    await waitFor(() => expect(screen.queryByText('Junior Web Developer')).toBeNull())
    expect(screen.queryByText('Warehouse Helper')).toBeNull()
    expect(screen.getByText('Barangay Health Worker')).toBeInTheDocument()
    expect(screen.getByText('1 matching vacancies')).toBeInTheDocument()
  })

  it('loads every page when the API reports more jobs than one request returns', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      ...JOBS[0],
      id: `job-page-1-${index}`,
      title: `Paged Vacancy ${index + 1}`,
      created_at: '2026-10-01T00:00:00.000Z',
    }))
    const secondPage = [{ ...JOBS[1], id: 'job-page-2-1', created_at: '2026-09-30T00:00:00.000Z' }]
    listJobs
      .mockResolvedValueOnce({ jobs: firstPage, total: 101 })
      .mockResolvedValueOnce({ jobs: secondPage, total: 101 })

    renderBrowser()

    expect(await screen.findByText('101 matching vacancies')).toBeInTheDocument()
    expect(screen.getByText('1–15 of 101 jobs')).toBeInTheDocument()
    // The pager centers across the whole page, so it sits after the two-column
    // row (sidebar + results), never inside either.
    const results = document.querySelector('.job-card').closest('.min-w-0.flex-1')
    const pager = screen.getByText(/of 101 jobs/).parentElement
    expect(results.contains(pager)).toBe(false)
    expect(pager.closest('aside')).toBeNull()
    expect(listJobs).toHaveBeenCalledTimes(2)
    expect(listJobs).toHaveBeenNthCalledWith(1, { page: 1, pageSize: 100, order: 'created_at.desc' })
    expect(listJobs).toHaveBeenNthCalledWith(2, { page: 2, pageSize: 100, order: 'created_at.desc' })
  })

  it('shows the empty state instead of crashing on a malformed payload', async () => {
    listJobs.mockResolvedValue({})

    renderBrowser()

    expect(await screen.findByText('No jobs match this search.')).toBeInTheDocument()
    expect(screen.getByText('0 matching vacancies')).toBeInTheDocument()
  })

  it('hydrates the search, filters, and page from the URL', async () => {
    listJobs.mockResolvedValue({
      jobs: Array.from({ length: 18 }, (_, index) => ({
        ...JOBS[0],
        id: `job-url-${index + 1}`,
        title: `Vacancy ${index + 1}`,
      })),
      total: 18,
    })
    renderBrowser('/jobs?keyword=vacancy&location=Poblacion&type=Full-time&page=2')

    expect(await screen.findByText('16–18 of 18 jobs')).toBeInTheDocument()
    expect(screen.getByLabelText('Search your recommendations')).toHaveValue('vacancy')
    expect(screen.getByLabelText('Barangay')).toHaveValue('Poblacion')
    expect(screen.getByLabelText('Employment type')).toHaveValue('Full-time')
    expect(screen.getByText('18 matching vacancies')).toBeInTheDocument()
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
    listJobs.mockResolvedValue({
      jobs: Array.from({ length: 16 }, (_, index) => ({
        ...JOBS[0],
        id: `job-page-url-${index + 1}`,
        title: `Vacancy ${index + 1}`,
      })),
      total: 16,
    })
    renderBrowser()
    await screen.findByText('1–15 of 16 jobs')

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))

    await waitFor(() => expect(currentUrl()).toBe('/jobs?page=2'))
    expect(screen.getByText('16–16 of 16 jobs')).toBeInTheDocument()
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
})
