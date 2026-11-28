import { useEffect, useMemo, useRef, useState } from 'react'
import { Send, SlidersHorizontal } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import useAuth from '@/shared/hooks/useAuth'
import { listJobs, listJobsByIds } from '@/shared/services/jobs'
import { matchJobs } from '@/shared/services/ai'
import { getReferenceValues } from '@/shared/services/reference'
import { getSavedJobIds, subscribeSavedJobs, toggleSavedJob } from '@/shared/lib/savedJobs'
import { EmptyState, LinkButton, SearchInput, SelectField } from '@/shared/components/design'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import JobCard from '@/shared/components/JobCard'
import { JobListSkeleton } from '@/shared/components/Skeletons'
import { InlineError, Pager } from '@/shared/components/dashboard'
import { EMPLOYMENT_TYPES, SANTA_MARIA_BARANGAYS } from '@/shared/constants'
import { experienceLevel, isJobOpen, jobType, matchJob, preferenceScore } from '@/shared/utils/jobDisplay'
import { DIALOG_AI_NOTICE, MATCH_LOGIN_REQUIRED, MATCH_SEEKER_ONLY, MATCH_UNAVAILABLE, matchModeLabel } from '@/shared/content/matching'

const PAGE_SIZE = 15
const EMPTY_FILTERS = { barangay: '', field: '', type: '', salary: '', experience: '' }
const SALARY_OPTIONS = [
  { label: 'Below ₱15,000', value: '0-15000' },
  { label: '₱15,000 – ₱25,000', value: '15000-25000' },
  { label: '₱25,000 – ₱40,000', value: '25000-40000' },
  { label: '₱40,000 and above', value: '40000-10000000' },
]
const EXPERIENCE_OPTIONS = ['No experience', 'Entry level', '1–3 years', '3+ years']
const SALARY_VALUES = SALARY_OPTIONS.map((option) => option.value)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// The only jobs that may enter the AI candidate pool, same rule as the list.
const isBrowsable = (job) => isJobOpen(job) && (!job.employers?.accreditation_status || job.employers.accreditation_status === 'approved')
// location is canonical bare barangay, but imported rows may carry
// "Barangay, Municipality, Province"; compare the barangay part only.
const jobBarangay = (job) => String(job.location || '').split(',')[0].trim().toLowerCase()
// Two modes, one panel: the same segmented style the notifications filter uses.
const modeTabClass = (active) => `min-h-9 flex-1 rounded-md px-3 text-xs font-medium transition-colors ${
  active ? 'bg-primary text-white' : 'text-muted-foreground hover:text-navy'
}`

// Browse state lives in the URL (HomeHero already writes keyword/location), so
// opening a job and pressing Back restores the same results instead of a reset
// screen. Empty values and page 1 are omitted to keep a clean URL clean.
function stateFromParams(searchParams) {
  const pageNumber = Number.parseInt(searchParams.get('page'), 10)
  // Only a value the facet actually offers may leave the URL: a stale or
  // hand-edited param would otherwise reach the API and 400 the whole list.
  const pick = (name, allowed) => {
    const value = searchParams.get(name) || ''
    return allowed.includes(value) ? value : ''
  }
  return {
    query: searchParams.get('keyword') || '',
    filters: {
      barangay: searchParams.get('location') || '',
      field: searchParams.get('field') || '',
      type: pick('type', EMPLOYMENT_TYPES),
      salary: pick('salary', SALARY_VALUES),
      experience: pick('experience', EXPERIENCE_OPTIONS),
    },
    page: Number.isInteger(pageNumber) && pageNumber > 0 ? pageNumber : 1,
  }
}

function paramsFromState(searchParams, { query, filters, page }) {
  const next = new URLSearchParams(searchParams)
  const values = {
    keyword: query,
    location: filters.barangay,
    field: filters.field,
    type: filters.type,
    salary: filters.salary,
    experience: filters.experience,
    page: page > 1 ? String(page) : '',
  }
  for (const [name, value] of Object.entries(values)) {
    if (value) next.set(name, value)
    else next.delete(name)
  }
  return next
}

// The AI request is session-personal, not link state, so it survives a detour
// to a job detail. A malformed entry is treated as no entry.
const AI_STATE_KEY = 'joblinked.jobsAi'

function readAiState() {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(AI_STATE_KEY))
    return stored && typeof stored === 'object' ? stored : null
  } catch {
    return null
  }
}

// 1:1 port of the reference opportunities page, shared by the public bulletin,
// Browse Jobs and Saved jobs (saved=true renders the collection variant).
export default function JobsBrowser({ saved = false, jobHref }) {
  const { user } = useAuth()
  // Only a job-seeker may call the match endpoint; everyone else gets the
  // login or account-type block instead of a request they cannot make.
  const isJobSeeker = user?.role === 'job-seeker'
  const [searchParams, setSearchParams] = useSearchParams()
  const [initial] = useState(() => stateFromParams(searchParams))
  const [query, setQuery] = useState(initial.query)
  const [filters, setFilters] = useState(initial.filters)
  const [storedAi] = useState(() => (saved ? null : readAiState()))
  const [matchingPrompt, setMatchingPrompt] = useState(() => String(storedAi?.prompt || ''))
  const [aiMode, setAiMode] = useState(() => Boolean(storedAi?.open) || Boolean(storedAi?.prompt))
  const [aiDraft, setAiDraft] = useState(() => String(storedAi?.prompt || ''))
  const [ranking, setRanking] = useState(null)
  const [matchNotice, setMatchNotice] = useState('')
  const [matchBusy, setMatchBusy] = useState(false)
  // Every explicit submit bumps the nonce: re-sending the same prompt on the
  // same page/filters must still dispatch a request (retry after a failure).
  const [matchNonce, setMatchNonce] = useState(0)
  const matchSeq = useRef(0)
  const [page, setPage] = useState(initial.page)
  const [jobs, setJobs] = useState([])
  const [total, setTotal] = useState(0)
  const [savedIds, setSavedIds] = useState(() => getSavedJobIds())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [fieldOptions, setFieldOptions] = useState([])
  // Last request wins: a slow response for an older query/page cannot replace
  // the rows the user is looking at now.
  const reqSeq = useRef(0)

  useEffect(() => subscribeSavedJobs(() => setSavedIds(getSavedJobIds())), [])

  // 300 ms of quiet is the keyword's signal to fetch; select filters stay
  // instant (they already reset the page).
  const [debouncedQuery, setDebouncedQuery] = useState(initial.query)
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 300)
    return () => clearTimeout(timer)
  }, [query])

  // Every change writes the URL back with replace, so history keeps a single
  // browse entry: Back from a job detail lands on the last search, not on a
  // trail of keystrokes.
  useEffect(() => {
    const next = paramsFromState(searchParams, { query, filters, page })
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true })
  }, [filters, page, query, searchParams, setSearchParams])

  // Restore the AI request on return; an inactive request is not worth keeping.
  useEffect(() => {
    if (saved) return
    if (!matchingPrompt) {
      window.sessionStorage.removeItem(AI_STATE_KEY)
      return
    }
    window.sessionStorage.setItem(AI_STATE_KEY, JSON.stringify({ open: aiMode, prompt: matchingPrompt }))
  }, [saved, aiMode, matchingPrompt])

  // Browse mode: one card-sized, server-filtered request per view. The server
  // owns filtering, ordering, and the page slice, so `total` is the real match
  // count, not the length of this page.
  useEffect(() => {
    if (saved) return undefined
    let cancelled = false
    const seq = (reqSeq.current += 1)
    // Deferred one microtask: the hooks lint rule forbids synchronous setState
    // in an effect body (same pattern as PublicEmployerProfile).
    Promise.resolve().then(() => {
      if (cancelled) return
      setLoading(true)
      setError('')
    })
    listJobs({
      search: debouncedQuery,
      location: filters.barangay,
      field: filters.field,
      employmentType: filters.type,
      experience: filters.experience,
      salaryMin: filters.salary ? Number(filters.salary.split('-')[0]) : null,
      salaryMax: filters.salary ? Number(filters.salary.split('-')[1]) : null,
      fields: 'card',
      page,
      pageSize: PAGE_SIZE,
      order: 'created_at.desc',
    })
      .then((result) => {
        if (cancelled || seq !== reqSeq.current) return
        const rows = Array.isArray(result?.jobs) ? result.jobs : []
        const count = Number(result?.total) || 0
        setJobs(rows)
        setTotal(count)
        // A stale bookmark can point past the last page once filters/count move;
        // land on the last real page instead of an empty list under "N matching".
        if (page > 1 && !rows.length && count > 0) setPage(Math.ceil(count / PAGE_SIZE))
      })
      .catch((err) => {
        if (!cancelled && seq === reqSeq.current) setError(err.message || 'Failed to load jobs')
      })
      .finally(() => {
        if (!cancelled && seq === reqSeq.current) setLoading(false)
      })
    return () => { cancelled = true }
  }, [saved, debouncedQuery, filters, page])

  // Saved mode: one bounded read for the saved ids (server caps at 500, so the
  // tail of a very long collection is left out rather than rejected). An empty
  // collection resolves to an empty list without a request. Corrupt ids are
  // dropped first: one bad localStorage entry must not 400 the whole screen.
  useEffect(() => {
    if (!saved) return undefined
    let cancelled = false
    const seq = (reqSeq.current += 1)
    const ids = savedIds.filter((id) => UUID_RE.test(String(id))).slice(0, 500)
    Promise.resolve().then(() => {
      if (cancelled || seq !== reqSeq.current) return
      setLoading(true)
      setError('')
    })
    const request = ids.length ? listJobsByIds(ids) : Promise.resolve({ jobs: [] })
    request
      .then((result) => {
        if (cancelled || seq !== reqSeq.current) return
        setJobs(Array.isArray(result?.jobs) ? result.jobs : [])
      })
      .catch((err) => {
        if (!cancelled && seq === reqSeq.current) setError(err.message || 'Failed to load jobs')
      })
      .finally(() => {
        if (!cancelled && seq === reqSeq.current) setLoading(false)
      })
    return () => { cancelled = true }
  }, [saved, savedIds])

  // Field options come from the shared vocabulary (page-cached); a failed read
  // leaves the select empty rather than inventing categories.
  useEffect(() => {
    if (saved) return undefined
    let active = true
    getReferenceValues('job_field')
      .then((values) => { if (active) setFieldOptions(Array.isArray(values) ? values : []) })
      .catch(() => {})
    return () => { active = false }
  }, [saved])

  // The AI may only rank the jobs that already pass the open + accredited gate.
  const candidates = useMemo(
    () => jobs.filter((job) => (saved ? savedIds.includes(job.id) : isBrowsable(job))),
    [jobs, saved, savedIds],
  )

  // Local sequence guard: prompt/page/filter changes and explicit resubmits
  // invalidate an in-flight ranking, so a late response can never reorder a
  // list the user has moved on from. Turning matching off clears the ranking
  // instantly in applyMatching.
  useEffect(() => {
    // Rank only settled rows: the page the effects just replaced is not the page
    // the user is looking at, and ranking it would burn a second AI request.
    if (saved || !isJobSeeker || !matchingPrompt || !candidates.length || loading) return
    const seq = (matchSeq.current += 1)
    matchJobs(matchingPrompt, candidates.map((job) => job.id))
      .then((result) => {
        if (seq !== matchSeq.current) return
        setRanking({
          mode: result?.mode ?? null,
          order: new Map((result?.ranking ?? []).map((id, index) => [String(id), index])),
          reasons: new Map((result?.reasons ?? []).map(({ jobId, reason }) => [String(jobId), reason])),
        })
        setMatchNotice('')
      })
      .catch((err) => {
        if (seq !== matchSeq.current) return
        setRanking(null)
        setMatchNotice(
          err?.status === 401 ? MATCH_LOGIN_REQUIRED
            : err?.status === 403 ? MATCH_SEEKER_ONLY
              : MATCH_UNAVAILABLE,
        )
      })
      .finally(() => { if (seq === matchSeq.current) setMatchBusy(false) })
  }, [saved, isJobSeeker, matchingPrompt, candidates, matchNonce, loading])

  function updateFilter(name, value) {
    setFilters((previous) => ({ ...previous, [name]: value }))
    setPage(1)
  }

  function resetFilters() {
    setFilters(EMPTY_FILTERS)
    setQuery('')
    setPage(1)
  }

  function applyMatching(prompt) {
    // Bump first: a request already in flight for the previous prompt must not
    // land after this one. Clearing happens on this render, not one frame later.
    matchSeq.current += 1
    setMatchingPrompt(prompt)
    setPage(1)
    setMatchNotice('')
    if (prompt) {
      setMatchBusy(candidates.length > 0)
      setMatchNonce((nonce) => nonce + 1)
    } else {
      setRanking(null)
      setMatchBusy(false)
    }
  }

  function chooseMode(showAi) {
    // Search mode cannot keep an AI ranking it no longer shows: clear now so the
    // list order matches the mode the user is looking at.
    if (!showAi && matchingPrompt) applyMatching('')
    setAiMode(showAi)
  }

  function submitMatching() {
    const prompt = aiDraft.trim()
    if (!prompt || matchBusy) return
    applyMatching(prompt)
  }

  const records = useMemo(() => {
    // Unknown ids (NaN when both are absent from ranking) sort last and fall
    // through to the standard order, so the fallback is never a reshuffle.
    const rank = ranking?.order
    const compare = (a, b) => {
      const byRank = rank
        ? (rank.get(String(a.id)) ?? Infinity) - (rank.get(String(b.id)) ?? Infinity) || 0
        : 0
      if (byRank) return byRank
      return (matchingPrompt ? preferenceScore(b, matchingPrompt) - preferenceScore(a, matchingPrompt) : 0)
        || matchJob(b, user).score - matchJob(a, user).score
    }
    // Browse rows are already filtered and sliced by the server; the open +
    // accredited gate stays because it decides what may reach the AI, not what
    // the API returns.
    if (!saved) return [...candidates].sort(compare)

    const text = query.toLowerCase()
    const [salaryLow, salaryHigh] = filters.salary ? filters.salary.split('-').map(Number) : [null, null]
    return candidates
      .filter((job) => `${job.title} ${job.employers?.company_name || ''}`.toLowerCase().includes(text))
      .filter((job) => (!filters.barangay || jobBarangay(job) === filters.barangay.toLowerCase()))
      .filter((job) => (!filters.field || job.field === filters.field))
      .filter((job) => (!filters.type || jobType(job) === filters.type))
      .filter((job) => (!filters.experience || experienceLevel(job) === filters.experience))
      .filter((job) => {
        if (salaryLow === null) return true
        const min = Number(job.salary_min)
        if (!Number.isFinite(min)) return false
        const max = Number.isFinite(Number(job.salary_max)) ? Number(job.salary_max) : min
        return max >= salaryLow && min <= salaryHigh
      })
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  }, [candidates, saved, query, filters, matchingPrompt, user, ranking])

  const count = saved ? records.length : total

  function toggleSave(id) {
    setSavedIds(toggleSavedJob(id))
  }

  const filterFields = (prefix) => (
    <div className="flex flex-col gap-4">
      <SelectField
        id={`${prefix}-barangay`}
        label="Barangay"
        placeholder="All barangays"
        options={SANTA_MARIA_BARANGAYS}
        value={filters.barangay}
        onChange={(event) => updateFilter('barangay', event.target.value)}
      />
      <SelectField
        id={`${prefix}-field`}
        label="Job field"
        placeholder="All fields"
        options={fieldOptions}
        value={filters.field}
        onChange={(event) => updateFilter('field', event.target.value)}
      />
      <SelectField
        id={`${prefix}-type`}
        label="Employment type"
        placeholder="All types"
        options={EMPLOYMENT_TYPES}
        value={filters.type}
        onChange={(event) => updateFilter('type', event.target.value)}
      />
      <SelectField
        id={`${prefix}-salary`}
        label="Monthly salary"
        placeholder="Any salary"
        options={SALARY_OPTIONS}
        value={filters.salary}
        onChange={(event) => updateFilter('salary', event.target.value)}
      />
      <SelectField
        id={`${prefix}-experience`}
        label="Experience level"
        placeholder="Any experience"
        options={EXPERIENCE_OPTIONS}
        value={filters.experience}
        onChange={(event) => updateFilter('experience', event.target.value)}
      />
      <button type="button" onClick={resetFilters} className="self-start text-xs font-medium text-muted-foreground transition-colors hover:text-primary">
        Reset all filters
      </button>
    </div>
  )

  return (
    <>
      <div className="flex flex-col gap-7 lg:flex-row">
        {!saved && (
          <aside className="surface h-fit w-full shrink-0 lg:sticky lg:top-[90px] lg:z-10 lg:max-h-[calc(100vh-110px)] lg:w-[235px] lg:self-start lg:overflow-y-auto">
            {/* Search and AI are two modes of one panel, so it is always clear
                whether results are AI-ranked. Filters stay below both. */}
            <div className="mb-4 inline-flex w-full rounded-lg border border-border bg-card p-1" role="group" aria-label="Choose search mode">
              <button type="button" aria-pressed={!aiMode} onClick={() => chooseMode(false)} className={modeTabClass(!aiMode)}>
                Search
              </button>
              <button type="button" aria-pressed={aiMode} onClick={() => chooseMode(true)} className={modeTabClass(aiMode)}>
                AI
              </button>
            </div>
            <div className="mb-4">
              {aiMode ? (
                isJobSeeker ? (
                  <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); submitMatching() }}>
                    <label htmlFor="sidebar-matching-prompt" className="sr-only">Your job preferences</label>
                    <Textarea
                      id="sidebar-matching-prompt"
                      value={aiDraft}
                      onChange={(event) => setAiDraft(event.target.value)}
                      placeholder="What kind of job are you looking for?"
                      maxLength={500}
                      rows={3}
                    />
                    <Button type="submit" size="sm" disabled={!aiDraft.trim() || matchBusy}>
                      <Send data-icon="inline-start" />
                      Match jobs
                    </Button>
                    <p className="text-xs leading-5 text-muted-foreground">{DIALOG_AI_NOTICE}</p>
                    {matchingPrompt && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                        <p role="status" className="text-xs font-medium text-muted-foreground">{matchModeLabel(ranking?.mode)}</p>
                        <Button type="button" variant="ghost" size="xs" onClick={() => applyMatching('')}>
                          Turn off
                        </Button>
                      </div>
                    )}
                  </form>
                ) : (
                  <div className="flex flex-col gap-3">
                    <p className="text-sm leading-6 text-muted-foreground">
                      {user ? MATCH_SEEKER_ONLY : MATCH_LOGIN_REQUIRED}
                    </p>
                    {!user && <LinkButton href="/login">Log in</LinkButton>}
                  </div>
                )
              ) : (
                <SearchInput
                  value={query}
                  onChange={(value) => { setQuery(value); setPage(1) }}
                  label="Search your recommendations"
                  placeholder="Search jobs…"
                  className="[&_[data-slot=input-group]]:h-9"
                />
              )}
            </div>
            <div className="mb-4 flex items-center gap-2 border-t pt-4">
              <SlidersHorizontal className="size-4 text-primary" aria-hidden="true" />
              <h2 className="text-sm font-semibold">Narrow your search</h2>
            </div>
            {filterFields('sidebar')}
          </aside>
        )}
        <div className="min-w-0 flex-1">
          {saved && (
            <div className="mb-5 max-w-lg">
              <SearchInput
                value={query}
                onChange={(value) => { setQuery(value); setPage(1) }}
                label="Search saved opportunities"
                placeholder="Search saved opportunities…"
              />
            </div>
          )}
          <p className="mb-4 text-xs text-muted-foreground" aria-live="polite">
            {count} {saved ? 'saved opportunities' : 'matching vacancies'}
          </p>
          {isJobSeeker && matchingPrompt && (
            <p role="status" className="mb-4 text-xs text-muted-foreground">{matchModeLabel(ranking?.mode)}</p>
          )}
          {matchNotice && (
            <p role="status" className="mb-4 text-xs text-muted-foreground">{matchNotice}</p>
          )}
          {loading ? (
            <JobListSkeleton count={4} />
          ) : error ? (
            <InlineError message={error} />
          ) : records.length ? (
            <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
              {records.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  href={jobHref(job.id)}
                  matchReason={ranking?.reasons.get(String(job.id))}
                  saved={savedIds.includes(job.id)}
                  canSave={user?.role === 'job-seeker'}
                  onToggleSave={toggleSave}
                />
              ))}
            </div>
          ) : matchingPrompt ? (
            <EmptyState
              title="No jobs match that request."
              description="Clear the matching request to return to skills-based ranking."
              action={<Button variant="outline" onClick={() => applyMatching('')}>Clear matching</Button>}
            />
          ) : (
            <EmptyState
              title={saved ? 'No saved jobs.' : 'No jobs match this search.'}
              description={saved
                ? 'Save a job with its bookmark to see it here.'
                : 'Clear the search or filters to see all jobs.'}
              href="/jobs"
            />
          )}
        </div>
      </div>
      {!saved && total > 0 && (
        <Pager page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} align="center" label="jobs" />
      )}
    </>
  )
}
