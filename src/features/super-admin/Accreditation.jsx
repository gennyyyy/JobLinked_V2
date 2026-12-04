import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, RotateCcw, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { listAllAccreditations, listAllJobs } from '@/shared/services/admin'
import { listCompanyDocuments, signedUrl, updateAccreditation, updateDocumentStatus, listCompanyPetitions, updatePetition } from '@/shared/services/documents'
import { PageSkeleton } from '@/shared/components/Skeletons'
import { InlineError, Pager } from '@/shared/components/dashboard'
import { CompanyMark, EmptyState, H3, PageHeading, Panel, SelectField, StatusBadge } from '@/shared/components/design'
import { formatFullAddress } from '@/shared/utils/address'
import { titleCase } from '@/shared/utils/titleCase'

const PAGE_SIZE = 10
const STATUS_OPTIONS = [
  { value: 'all', label: 'All review states' },
  { value: 'pending', label: 'Pending Review' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'resubmission', label: 'Resubmission Requested' },
]
const STATUS_LABELS = {
  pending: 'Pending Review',
  approved: 'Approved',
  rejected: 'Rejected',
  resubmission: 'Resubmission Requested',
  revoked: 'Revoked',
}
// Same labels as the Job Posts review table (job_vacancies.status enum).
const JOB_STATUS_LABELS = {
  draft: 'Draft',
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  published: 'Published',
  closed: 'Closed',
  archived: 'Archived',
}

function InfoRow({ label, value }) {
  return (
    <div>
      <dt className="text-micro uppercase tracking-[.14em] text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-xs font-medium text-navy">{value || '—'}</dd>
    </div>
  )
}

function ReviewModal({ accreditation, onClose, onDecided }) {
  const [docs, setDocs] = useState([])
  const [loading, setLoading] = useState(true)
  const [jobs, setJobs] = useState([])
  const [jobsLoading, setJobsLoading] = useState(true)
  const [jobsError, setJobsError] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [petitions, setPetitions] = useState([])
  const [petitionsLoading, setPetitionsLoading] = useState(true)
  const [petitionBusy, setPetitionBusy] = useState(false)
  const company = accreditation.employers

  useEffect(() => {
    if (!accreditation) return
    listCompanyDocuments(accreditation.company_id)
      .then(setDocs)
      .catch(() => setDocs([]))
      .finally(() => setLoading(false))
  }, [accreditation])

  useEffect(() => {
    if (!accreditation) return
    listCompanyPetitions(accreditation.company_id)
      .then(setPetitions)
      .catch(() => setPetitions([]))
      .finally(() => setPetitionsLoading(false))
  }, [accreditation])

  // Aggregate vacancy counts only — no applicant rows or seeker names here.
  useEffect(() => {
    if (!accreditation) return
    listAllJobs({ companyId: accreditation.company_id, pageSize: 500 })
      .then((result) => setJobs(result.data || []))
      .catch(() => setJobsError('Could not load this employer\u2019s vacancies.'))
      .finally(() => setJobsLoading(false))
  }, [accreditation])

  const jobCounts = useMemo(() => jobs.reduce((counts, job) => {
    counts[job.status] = (counts[job.status] || 0) + 1
    return counts
  }, {}), [jobs])

  async function viewDoc(doc) {
    setError('')
    try {
      const url = await signedUrl('documents', doc.file_path)
      window.open(url, '_blank')
    } catch (err) {
      setError(err.message || 'Could not open the document.')
    }
  }

  async function setDocStatus(docId, status) {
    setError('')
    try {
      await updateDocumentStatus(docId, status)
      setDocs(await listCompanyDocuments(accreditation.company_id))
    } catch (err) {
      setError(err.message || 'Failed to update the document status.')
    }
  }

  async function decidePetition(petitionId, status) {
    setError('')
    setPetitionBusy(true)
    try {
      await updatePetition(petitionId, status)
      setPetitions(await listCompanyPetitions(accreditation.company_id))
    } catch (err) {
      setError(err.message || 'Failed to update the petition.')
    } finally {
      setPetitionBusy(false)
    }
  }

  async function decide(status) {
    const note = reason.trim()
    if (status !== 'approved' && note.length < 10) {
      setError('Give a clear reason of at least 10 characters so the employer knows what to do next.')
      return
    }
    setError('')
    setBusy(true)
    try {
      await updateAccreditation(accreditation.id, {
        status,
        remarks: status === 'approved' ? (note || 'Account verified and accredited.') : note,
      })
      onDecided(accreditation.id, status, note)
      onClose()
    } catch (err) {
      setError(err.message || 'Failed to update the accreditation.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={!!accreditation} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{titleCase(company?.company_name)}</DialogTitle>
          <DialogDescription>
            {company?.industry || 'Employer'} · {titleCase(company?.barangay_district) || 'Santa Maria'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-5">
          <StatusBadge status={STATUS_LABELS[accreditation.status] || accreditation.status} />
          <dl className="grid grid-cols-1 gap-4 rounded-xl bg-muted p-4 sm:grid-cols-2">
            <InfoRow label="Business address" value={formatFullAddress(company)} />
            <InfoRow label="Contact number" value={company?.phone} />
            <InfoRow label="Company email" value={company?.company_email} />
            <InfoRow label="Submitted" value={new Date(accreditation.submitted_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })} />
          </dl>

          <section>
            <H3 className="text-sm font-semibold text-navy" animated={false}>Accreditation documents</H3>
            <div className="mt-3 rounded-xl border bg-muted/50 p-4">
              {loading ? (
                <p className="text-xs text-muted-foreground">Loading documents…</p>
              ) : docs.length === 0 ? (
                <p className="text-xs text-muted-foreground">No documents uploaded.</p>
              ) : (
                <ul className="flex flex-col divide-y">
                  {docs.map((doc) => (
                    <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-navy">{doc.doc_type}</p>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">{doc.file_name}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={doc.status === 'verified' ? 'Approved' : doc.status === 'rejected' ? 'Rejected' : 'Pending Review'} />
                        <Button type="button" variant="link" size="sm" onClick={() => viewDoc(doc)} className="h-auto p-0 text-xs">View</Button>
                        <Button type="button" variant="link" size="sm" onClick={() => setDocStatus(doc.id, 'verified')} className="h-auto p-0 text-xs">Verify</Button>
                        <Button type="button" variant="link" size="sm" onClick={() => setDocStatus(doc.id, 'rejected')} className="h-auto p-0 text-xs text-destructive">Reject</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section>
            <H3 className="text-sm font-semibold text-navy" animated={false}>Document petitions</H3>
            <div className="mt-3 rounded-xl border bg-muted/50 p-4">
              {petitionsLoading ? (
                <p className="text-xs text-muted-foreground">Loading petitions…</p>
              ) : petitions.length === 0 ? (
                <p className="text-xs text-muted-foreground">No document petitions.</p>
              ) : (
                <ul className="flex flex-col divide-y">
                  {petitions.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-navy">{p.doc_type}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{p.reason}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={p.status === 'approved' ? 'Approved' : p.status === 'rejected' ? 'Rejected' : 'Pending Review'} />
                        {p.status === 'pending' && (
                          <>
                            <Button type="button" variant="link" size="sm" disabled={petitionBusy} onClick={() => decidePetition(p.id, 'approved')} className="h-auto p-0 text-xs">Approve</Button>
                            <Button type="button" variant="link" size="sm" disabled={petitionBusy} onClick={() => decidePetition(p.id, 'rejected')} className="h-auto p-0 text-xs text-destructive">Reject</Button>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section>
            <H3 className="text-sm font-semibold text-navy" animated={false}>Vacancies</H3>
            <div className="mt-3 rounded-xl border bg-muted/50 p-4">
              {jobsLoading ? (
                <p className="text-xs text-muted-foreground">Loading vacancies…</p>
              ) : jobsError ? (
                <p className="text-xs text-destructive">{jobsError}</p>
              ) : jobs.length === 0 ? (
                <p className="text-xs text-muted-foreground">No vacancies posted yet.</p>
              ) : (
                <>
                  <p className="text-xs font-medium text-navy">
                    {`${jobs.length} ${jobs.length === 1 ? 'vacancy' : 'vacancies'} posted`}
                  </p>
                  <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                    {Object.entries(JOB_STATUS_LABELS)
                      .filter(([status]) => jobCounts[status])
                      .map(([status, label]) => (
                        <li key={status} className="text-xs text-muted-foreground">
                          {`${jobCounts[status]} ${label}`}
                        </li>
                      ))}
                  </ul>
                </>
              )}
            </div>
          </section>

          <div>
            <Label htmlFor="accreditation-reason" className="mb-2 block text-xs font-medium text-navy">Review feedback / reason</Label>
            <Textarea
              id="accreditation-reason"
              rows={3}
              maxLength={2000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Explain what the employer needs to do next. Required for rejection or resubmission."
            />
            <p className="mt-1 text-micro text-muted-foreground">A reason is required for rejection or resubmission. Approval feedback is optional.</p>
          </div>

          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

          <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
            <Button type="button" variant="outline" disabled={busy || accreditation.status === 'approved'} onClick={() => decide('approved')}>
              <CheckCircle2 data-icon="inline-start" />
              Approve
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => decide('resubmission')}>
              <RotateCcw data-icon="inline-start" />
              Request documents
            </Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => decide('rejected')}>
              <XCircle data-icon="inline-start" />
              Reject
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default function Accreditation() {
  const [accs, setAccs] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [page, setPage] = useState(1)
  const [viewing, setViewing] = useState(null)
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

  // Filters, paging, and the pending-first order are server-side (BH-18); the
  // pager renders the server total. A ref guards fetch sequencing.
  useEffect(() => {
    const req = ++loadReqRef.current
    listAllAccreditations({ page, pageSize: PAGE_SIZE, status: statusFilter === 'all' ? null : statusFilter, search })
      .then((result) => {
        if (req !== loadReqRef.current) return
        setAccs(result?.data || [])
        setTotal(result?.total || 0)
        setError('')
      })
      .catch((err) => {
        if (req !== loadReqRef.current) return
        setError(err.message || 'Failed to load accreditations')
      })
      .finally(() => { if (req === loadReqRef.current) setLoading(false) })
  }, [page, statusFilter, search])

  function handleDecided(id, status, remarks) {
    setAccs((prev) => prev.map((item) => (item.id === id ? { ...item, status, remarks } : item)))
  }

  if (loading) return <PageSkeleton table label="Loading page." />
  if (error) return <InlineError message={error} />

  return (
    <>
      <PageHeading
        title="A thoughtful review, a stronger community."
        description="Review employer accreditation, provide actionable feedback, and maintain a clear decision history."
      />
      <Panel
        title="Employer accreditation"
        description="Pending submissions are shown first. All documents are provided metadata records."
      >
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Label htmlFor="accreditation-search" className="mb-2 block text-xs text-muted-foreground">Search records</Label>
            <Input
              id="accreditation-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search local employers…"
            />
          </div>
          <div className="sm:w-56">
            <SelectField
              id="accreditation-status"
              label="Accreditation status"
              options={STATUS_OPTIONS}
              value={statusFilter}
              onChange={(event) => { setStatusFilter(event.target.value); setPage(1) }}
            />
          </div>
        </div>

        {accs.length === 0 ? (
          <EmptyState title="No employers match these filters." description="Clear the filters to see all employers." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employer</TableHead>
                <TableHead>Submitted</TableHead>
                <TableHead>Documents</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Review</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accs.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <CompanyMark initials={String(item.employers?.company_name || 'E').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()} />
                      <div>
                        <p className="font-medium text-navy">{titleCase(item.employers?.company_name)}</p>
                        <p className="mt-1 text-micro text-muted-foreground">
                          {titleCase(item.employers?.barangay_district) || 'Santa Maria'} · {item.employers?.industry || 'Employer'}
                        </p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {new Date(item.submitted_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })}
                  </TableCell>
                  <TableCell>{item.documents?.length ? `${item.documents.length} documents` : 'View documents'}</TableCell>
                  <TableCell><StatusBadge status={STATUS_LABELS[item.status] || item.status} /></TableCell>
                  <TableCell>
                    <Button variant="outline" onClick={() => setViewing(item)} aria-label={`Review ${titleCase(item.employers?.company_name)}`}>
                      Review
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <Pager page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} />
      </Panel>

      {viewing && <ReviewModal accreditation={viewing} onClose={() => setViewing(null)} onDecided={handleDecided} />}
    </>
  )
}
