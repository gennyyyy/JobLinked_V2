import { useEffect, useMemo, useRef, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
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
import Flash from '@/shared/components/Flash'
import { JobListSkeleton } from '@/shared/components/Skeletons'
import { InlineError, Pager } from '@/shared/components/dashboard'
import { EMPLOYMENT_TYPES, SANTA_MARIA_BARANGAYS } from '@/shared/constants'
import { experienceLevel, isJobOpen, jobType } from '@/shared/utils/jobDisplay'
import { DIALOG_AI_NOTICE, MATCH_BUTTON_BUSY, MATCH_LOGIN_REQUIRED, MATCH_RETRY, MATCH_RUNNING, MATCH_SEEKER_ONLY, MATCH_SHOW_ALL, MATCH_UNAVAILABLE_BODY, MATCH_UNAVAILABLE_TITLE, matchDoneLabel } from '@/shared/content/matching'

const PAGE_SIZE = 15
// The list API caps pageSize at 100; AI ranks this bounded newest-100 filtered
// pool. ponytail: upgrade path is filters on POST /ai/job-match ranking up to
// 3,000 server-side if pools ever exceed 100.
const AI_POOL_SIZE = 100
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
  const userId = user?.id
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
  const [matchResult, setMatchResult] = useState(null)
  const [matchError, setMatchError] = useState('')
  const [matchBusy, setMatchBusy] = useState(false)
  // Every explicit submit bumps the nonce: re-sending the same prompt on the
  // same page/filters must still dispatch a request (retry after a failure).
  const [matchNonce, setMatchNonce] = useState(0)
  const matchSeq = useRef(0)
  const [page, setPage] = useState(initial.page)
  // A failed pool fetch is retried by bumping this; page changes never refetch
  // the pool while matching is active.
  const [poolNonce, setPoolNonce] = useState(0)
  const [jobs, setJobs] = useState([])
  const [total, setTotal] = useState(0)
  const [savedIds, setSavedIds] = useState(() => getSavedJobIds(userId))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [fieldOptions, setFieldOptions] = useState([])
  // Last request wins: a slow response for an older query/page cannot replace
  // the rows the user is looking at now.
  const reqSeq = useRef(0)

  // Saved ids belong to the account (BH-27): the first read of a new identity
  // replaces the previous user's list, never merges it. The initial read is
  // deferred one microtask — the hooks lint rule forbids a synchronous setState
  // in an effect body (same pattern as the list effects). The list identity
  // stays stable when nothing changed, so the saved-mode read never re-runs
  // just because the component mounted.
  useEffect(() => {
    let active = true
    const sync = () => setSavedIds((prev) => {
      const next = getSavedJobIds(userId)
      return next.length === prev.length && next.every((id, index) => id === prev[index]) ? prev : next
    })
    Promise.resolve().then(() => { if (active) sync() })
    const unsubscribe = subscribeSavedJobs(sync)
    return () => { active = false; unsubscribe() }
  }, [userId])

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

  // While a matching request is active the list shows only the AI's picks, so
  // the pool is one bounded newest-100 read instead of a paginated browse.
  const aiActive = Boolean(matchingPrompt) && !saved && isJobSeeker
  const poolPage = aiActive ? 1 : page

  // Browse mode: one server-filtered read per view. The server owns filtering
  // and ordering; in AI mode it returns the candidate pool for the model.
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
      page: poolPage,
      pageSize: aiActive ? AI_POOL_SIZE : PAGE_SIZE,
      order: 'created_at.desc',
      // Browse for a signed-in seeker is profile-ranked; the AI pool and every
      // other viewer keep the unranked newest-first list.
      ranked: isJobSeeker && !aiActive ? 1 : null,
    })
      .then((result) => {
        if (cancelled || seq !== reqSeq.current) return
        const rows = Array.isArray(result?.jobs) ? result.jobs : []
        const count = Number(result?.total) || 0
        setJobs(rows)
        setTotal(count)
        // A stale bookmark can point past the last page once filters/count move;
        // land on the last real page instead of an empty list under "N matching".
        // AI mode always reads page 1 of a bounded pool, so it never clamps.
        if (!aiActive && poolPage > 1 && !rows.length && count > 0) setPage(Math.ceil(count / PAGE_SIZE))
      })
      .catch((err) => {
        if (!cancelled && seq === reqSeq.current) setError(err.message || 'Failed to load jobs')
      })
      .finally(() => {
        if (!cancelled && seq === reqSeq.current) setLoading(false)
      })
    return () => { cancelled = true }
  }, [saved, aiActive, isJobSeeker, debouncedQuery, filters, poolPage, poolNonce])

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

  // Local sequence guard: prompt/filter changes and explicit resubmits invalidate
  // an in-flight ranking, so a late response can never replace the picks the user
  // is looking at now. Turning matching off clears them in applyMatching.
  useEffect(() => {
    // Rank only settled rows: the pool the effects just replaced is not the pool
    // the user is looking at, and ranking it would burn a second AI request.
    if (saved || !isJobSeeker || !matchingPrompt || !candidates.length || loading) return
    const seq = (matchSeq.current += 1)
    // Deferred one microtask for the same reason as the list effect: the hooks
    // lint rule forbids a synchronous setState in an effect body. The .finally
    // below clears it, so every re-rank (submit, filter) shows pending.
    Promise.resolve().then(() => {
      if (seq === matchSeq.current) setMatchBusy(true)
    })
    matchJobs(matchingPrompt, candidates.map((job) => job.id))
      .then((result) => {
        if (seq !== matchSeq.current) return
        setMatchResult({
          mode: result?.mode === 'ai' ? 'ai' : 'deterministic',
          picks: (Array.isArray(result?.reasons) ? result.reasons : [])
            .map(({ jobId, reason }) => ({ jobId: String(jobId), reason }))
            .filter((pick) => pick.jobId),
        })
        setMatchError('')
      })
      .catch((err) => {
        if (seq !== matchSeq.current) return
        setMatchResult(null)
        setMatchError(
          err?.status === 401 ? MATCH_LOGIN_REQUIRED
            : err?.status === 403 ? MATCH_SEEKER_ONLY
              : MATCH_UNAVAILABLE_BODY,
        )
      })
      .finally(() => { if (seq === matchSeq.current) setMatchBusy(false) })
  }, [saved, isJobSeeker, matchingPrompt, candidates, matchNonce, loading])

  function updateFilter(name, value) {
    setFilters((previous) => ({ ...previous, [name]: value }))
    setPage(1)
    // Drop the picks now: they belong to the previous pool and must not flash
    // before the refetch and re-rank settle. The sequence bump also invalidates
    // the in-flight request's .finally, so clear its busy flag here.
    matchSeq.current += 1
    setMatchResult(null)
    setMatchError('')
    setMatchBusy(false)
  }

  function resetFilters() {
    setFilters(EMPTY_FILTERS)
    setQuery('')
    setPage(1)
    matchSeq.current += 1
    setMatchResult(null)
    setMatchError('')
    setMatchBusy(false)
  }

  function applyMatching(prompt) {
    // Bump first: a request already in flight for the previous prompt must not
    // land after this one. Clearing happens on this render, not one frame later.
    matchSeq.current += 1
    setMatchingPrompt(prompt)
    setPage(1)
    setMatchResult(null)
    setMatchError('')
    setMatchBusy(false)
    if (prompt) {
      // Activating refetches the pool this render; hold the match until that
      // settled read, or the old page would burn an AI request. A resubmit while
      // active keeps the same pool, so it must not wait on a fetch that never runs.
      if (!matchingPrompt) setLoading(true)
      setMatchNonce((nonce) => nonce + 1)
    }
  }

  function retryMatching() {
    const refetchPool = Boolean(error) || !candidates.length
    setMatchError('')
    setError('')
    if (refetchPool) setPoolNonce((nonce) => nonce + 1)
    else setMatchNonce((nonce) => nonce + 1)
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

  // Search mode renders the server page in the server's order: the ranked feed
  // paginates a profile-ranked pool, so re-sorting one page would break both the
  // ranking and the page boundaries (BH-28). The open + accredited gate stays
  // because it decides what may reach the AI, not what the API returns. AI mode
  // never reads this (it renders ``aiRecords``). Saved mode filters its bounded
  // local collection itself; its order is the newest saved job first.
  const records = useMemo(() => {
    if (!saved) return candidates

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
  }, [candidates, saved, query, filters])

  // The AI view: only the model's picks, joined back to their cards in the
  // model's order. Null until an AI answer lands; a deterministic answer is a
  // failure here, never a list of unranked jobs.
  const aiRecords = useMemo(() => {
    if (!aiActive || matchResult?.mode !== 'ai') return null
    const byId = new Map(candidates.map((job) => [String(job.id), job]))
    return matchResult.picks
      .map(({ jobId, reason }) => {
        const job = byId.get(jobId)
        return job ? { ...job, matchReason: reason } : null
      })
      .filter(Boolean)
  }, [aiActive, candidates, matchResult])

  const aiFailure = aiActive && !loading && Boolean(matchError || error || (matchResult && matchResult.mode !== 'ai'))
  const aiPending = aiActive && !aiFailure && (loading || matchBusy || (!matchResult && candidates.length > 0))
  const aiNoMatches = aiActive && !aiFailure && !aiPending && (aiRecords?.length ?? 0) === 0
  // Picks paginate at the card page size: 15 picks are one page, 16 are two.
  const safePage = aiActive
    ? Math.min(page, Math.max(1, Math.ceil((aiRecords?.length ?? 0) / PAGE_SIZE)))
    : page
  const visibleRecords = aiActive
    ? (aiRecords ?? []).slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
    : records
  const pagerTotal = aiActive ? (aiRecords?.length ?? 0) : total
  const count = saved ? records.length : total

  // One status strip above the results: request in flight or the AI's completed
  // verdict. Failures use the large empty state instead, never a strip.
  const matchFeedback = !aiActive || aiFailure ? null
    : aiPending ? { variant: 'pending', text: MATCH_RUNNING }
      : aiRecords?.length ? { variant: 'success', text: matchDoneLabel(aiRecords.length) }
        : null

  function toggleSave(id) {
    setSavedIds(toggleSavedJob(id, userId))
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

  const savedSearch = saved && (
    <SearchInput
      value={query}
      onChange={(value) => { setQuery(value); setPage(1) }}
      label="Search saved opportunities"
      placeholder="Search saved opportunities…"
      className="w-full flex-none"
    />
  )

  return (
    <>
      <div className="flex flex-col gap-7 lg:flex-row">
        {!saved && (
          <aside className="surface no-scrollbar h-fit w-full shrink-0 lg:sticky lg:top-[90px] lg:z-10 lg:max-h-[calc(100vh-110px)] lg:w-[235px] lg:self-start lg:overflow-y-auto">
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
                      {matchBusy ? MATCH_BUTTON_BUSY : 'Match jobs'}
                    </Button>
                    <p className="text-xs leading-5 text-muted-foreground">{DIALOG_AI_NOTICE}</p>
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
          {saved && (loading || error || visibleRecords.length > 0) && (
            <div className="mb-5 max-w-lg">
              {savedSearch}
            </div>
          )}
          {matchFeedback && (
            <Flash variant={matchFeedback.variant} className="mb-4">{matchFeedback.text}</Flash>
          )}
          {!aiActive && (
            <p className="mb-4 text-xs text-muted-foreground" aria-live="polite">
              {count} {saved ? 'saved opportunities' : 'matching vacancies'}
            </p>
          )}
          {aiPending || (!aiActive && loading) ? (
            <JobListSkeleton count={4} />
          ) : aiFailure ? (
            <EmptyState
              title={MATCH_UNAVAILABLE_TITLE}
              description={matchError || error || MATCH_UNAVAILABLE_BODY}
              action={(
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button variant="outline" onClick={retryMatching}>{MATCH_RETRY}</Button>
                  <Button variant="ghost" onClick={() => applyMatching('')}>{MATCH_SHOW_ALL}</Button>
                </div>
              )}
            />
          ) : !aiActive && error ? (
            <InlineError message={error} />
          ) : aiNoMatches ? (
            <EmptyState
              title="No jobs match that request."
              description="Clear the matching request to return to skills-based browsing."
              action={<Button variant="outline" onClick={() => applyMatching('')}>Clear matching</Button>}
            />
          ) : visibleRecords.length ? (
            <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
              {visibleRecords.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  href={jobHref(job.id)}
                  matchReason={job.matchReason}
                  saved={savedIds.includes(job.id)}
                  canSave={user?.role === 'job-seeker'}
                  onToggleSave={toggleSave}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              title={saved ? 'No saved jobs.' : 'No jobs match this search.'}
              description={saved
                ? 'Save a job with its bookmark to see it here.'
                : 'Clear the search or filters to see all jobs.'}
              href={saved ? undefined : '/jobs'}
              topContent={savedSearch}
              headerClassName={saved ? 'mx-auto' : undefined}
              className={saved ? 'items-stretch justify-start' : undefined}
            />
          )}
        </div>
      </div>
      {!saved && pagerTotal > 0 && (
        <Pager page={safePage} pageSize={PAGE_SIZE} total={pagerTotal} onChange={setPage} align="center" label="jobs" />
      )}
    </>
  )
}
