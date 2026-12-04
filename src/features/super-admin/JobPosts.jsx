import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Flag, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { editJob, listAllJobs } from '@/shared/services/admin'
import { getJob } from '@/shared/services/jobs'
import { PageSkeleton } from '@/shared/components/Skeletons'
import { InlineError, Pager } from '@/shared/components/dashboard'
import { EmptyState, H3, Notice, PageHeading, Panel, SearchInput, SelectField, StatusBadge } from '@/shared/components/design'
import { titleCase } from '@/shared/utils/titleCase'

const PAGE_SIZE = 8
const STATUS_OPTIONS = ['Draft', 'Pending', 'Approved', 'Rejected', 'Published', 'Closed', 'Archived']
const STATUS_LABELS = {
  draft: 'Draft',
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  published: 'Published',
  closed: 'Closed',
  archived: 'Archived',
}

const salaryLabel = (job) => (job.salary_min
  ? `₱${job.salary_min}${job.salary_max ? ` – ₱${job.salary_max}` : ''}`
  : 'Negotiable')

const formatDate = (value) => (value
  ? new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })
  : '—')

function VacancyReview({ job, onClose, onDecided, detailFailed }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const company = job.employers
  const approved = company?.accreditation_status === 'approved'

  async function decide(status) {
    const note = reason.trim()
    if ((status === 'rejected' || status === 'archived') && note.length < 10) {
      setError('Provide a moderation reason of at least 10 characters.')
      return
    }
    setError('')
    setBusy(true)
    try {
      await editJob(job.id, { status, remarks: note || null })
      onDecided(job.id, status, note)
      onClose()
    } catch (err) {
      setError(err.message || 'Failed to update the posting.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{titleCase(job.title)}</DialogTitle>
        <DialogDescription>
          {titleCase(company?.company_name)} · {titleCase(job.location) || 'Santa Maria'} · {job.employment_type || 'Employment type not set'}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap gap-2">
        <StatusBadge status={STATUS_LABELS[job.status] || job.status} />
        <StatusBadge status={company?.accreditation_status || 'Pending Review'} />
      </div>
      <dl className="grid grid-cols-2 gap-4 rounded-xl border bg-muted p-4 text-xs">
        <div>
          <dt className="text-muted-foreground">Monthly salary</dt>
          <dd className="mt-2 font-medium">{salaryLabel(job)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Deadline</dt>
          <dd className="mt-2 font-medium">{formatDate(job.deadline)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Openings</dt>
          <dd className="mt-2">{job.vacancies || 1}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Work arrangement</dt>
          <dd className="mt-2">{job.work_arrangement || '—'}</dd>
        </div>
      </dl>
      {detailFailed && (
        <Notice title="Full posting unavailable" warning>
          Couldn't load the full posting — showing ledger data.
        </Notice>
      )}
      {job.description && <p className="whitespace-pre-wrap text-xs leading-7 text-muted-foreground">{job.description}</p>}
      {job.requirements && (
        <>
          <H3 className="text-xs font-semibold" animated={false}>Qualifications</H3>
          <ul className="flex list-disc flex-col gap-2 pl-5 text-xs text-muted-foreground">
            {String(job.requirements).split('\n').filter(Boolean).map((line) => <li key={line}>{line}</li>)}
          </ul>
        </>
      )}
      {job.remarks && (
        <Notice title="Previous moderation feedback" warning>{job.remarks}</Notice>
      )}
      <div>
        <Label htmlFor="moderation-reason" className="mb-2 block text-xs text-muted-foreground">Moderation note / reason</Label>
        <Textarea
          id="moderation-reason"
          rows={3}
          maxLength={2000}
          value={reason}
          onChange={(event) => { setReason(event.target.value); setError('') }}
          placeholder="Required when flagging or removing a posting. Shared with the employer."
        />
        <p className="mt-1 text-micro text-muted-foreground">Required when flagging or removing a posting. Shared with the employer.</p>
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2 border-t pt-4">
        <Button disabled={busy || !approved} onClick={() => decide('published')}>
          <CheckCircle2 data-icon="inline-start" />
          Approve / restore
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => decide('rejected')}>
          <Flag data-icon="inline-start" />
          Flag posting
        </Button>
        <Button variant="destructive" disabled={busy || job.status === 'archived'} onClick={() => decide('archived')}>
          <Trash2 data-icon="inline-start" />
          Remove posting
        </Button>
      </div>
      <p className="text-micro leading-5 text-muted-foreground">
        Approval requires an approved employer and an unexpired deadline. Removed records remain in the audit and recruitment history.
      </p>
    </>
  )
}

export default function JobPosts() {
  const [jobs, setJobs] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(1)
  const [reviewing, setReviewing] = useState(null)
  // Keyed by job id so a late failure for a job the admin already closed (or
  // replaced) can never post its notice into a different dialog.
  const [detailFailure, setDetailFailure] = useState(null)
  const loadReqRef = useRef(0)
  const committedSearchRef = useRef('')

  // BH-18: one request per typing pause; a new search always starts at page 1.
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = query.trim()
      if (next === committedSearchRef.current) return
      committedSearchRef.current = next
      setSearch(next)
      setPage(1)
    }, 300)
    return () => clearTimeout(timer)
  }, [query])

  // Search, status, and paging are server-side; the status enum is lowercase
  // on the wire, the select shows title-cased labels.
  useEffect(() => {
    const req = ++loadReqRef.current
    listAllJobs({ page, pageSize: PAGE_SIZE, status: statusFilter ? statusFilter.toLowerCase() : null, search })
      .then((result) => {
        if (req !== loadReqRef.current) return
        setJobs(result?.data || [])
        setTotal(result?.total || 0)
        setError('')
      })
      .catch((err) => {
        if (req !== loadReqRef.current) return
        setError(err.message || 'Failed to load job postings')
      })
      .finally(() => { if (req === loadReqRef.current) setLoading(false) })
  }, [page, statusFilter, search])

  function handleDecided(id, status, remarks) {
    setJobs((prev) => prev.map((job) => (job.id === id ? { ...job, status, remarks } : job)))
  }

  // ADR-065: ledger rows are card-slim, so the review dialog fetches the full
  // text on open. The list row opens instantly (review never waits on the
  // refresh) and the fresh row fills in; the ledger keeps its accreditation
  // badge, which the GET /jobs/:id employer embed does not carry. A failed
  // fetch keeps the dialog usable on the ledger row and says so in place.
  function openReview(job) {
    setReviewing(job)
    setDetailFailure(null)
    getJob(job.id)
      .then((full) => setReviewing((current) => (current?.id === job.id
        ? { ...full, employers: { ...full.employers, accreditation_status: job.employers?.accreditation_status } }
        : current)))
      .catch(() => setDetailFailure({ id: job.id }))
  }

  if (loading) return <PageSkeleton table label="Loading page." />
  if (error) return <InlineError message={error} />

  return (
    <>
      <PageHeading
        title="Clear standards. Better opportunities."
        description="Inspect job postings, confirm employer approval, and record moderation decisions."
      />
      <Panel
        title="Vacancy oversight"
        description="Moderation changes are recorded in the audit log."
      >
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end">
          <SearchInput value={query} onChange={setQuery} placeholder="Search vacancy or employer…" />
          <div className="sm:w-48">
            <SelectField
              id="vacancy-status"
              label="Vacancy status"
              placeholder="All posting states"
              options={STATUS_OPTIONS}
              value={statusFilter}
              onChange={(event) => { setStatusFilter(event.target.value); setPage(1) }}
            />
          </div>
        </div>

        {jobs.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vacancy</TableHead>
                <TableHead>Employer approval</TableHead>
                <TableHead>Deadline</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobs.map((job) => (
                <TableRow key={job.id}>
                  <TableCell>
                    <p className="font-medium text-navy">{titleCase(job.title)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {titleCase(job.employers?.company_name)} · {titleCase(job.location) || 'Santa Maria'}
                    </p>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={job.employers?.accreditation_status || 'Pending Review'} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(job.deadline)}</TableCell>
                  <TableCell>
                    <StatusBadge status={STATUS_LABELS[job.status] || job.status} />
                  </TableCell>
                  <TableCell>
                    <Button variant="outline" onClick={() => openReview(job)} aria-label={`Review vacancy ${titleCase(job.title)}`}>
                      Review
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <EmptyState title="No vacancies match these filters." description="Clear the filters to see all vacancies." />
        )}
        <Pager page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} />
      </Panel>

      <Dialog open={!!reviewing} onOpenChange={(open) => { if (!open) setReviewing(null) }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          {reviewing && (
            <VacancyReview
              key={reviewing.id}
              job={reviewing}
              detailFailed={detailFailure?.id === reviewing.id}
              onClose={() => setReviewing(null)}
              onDecided={handleDecided}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
