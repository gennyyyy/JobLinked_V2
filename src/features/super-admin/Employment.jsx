import { useEffect, useRef, useState } from 'react'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getEmployeeStats, listEmployees } from '@/shared/services/admin'
import { PageSkeleton } from '@/shared/components/Skeletons'
import { InlineError, Pager } from '@/shared/components/dashboard'
import ApplicationTimeline from '@/shared/components/ApplicationTimeline'
import { CountUp, EmptyState, PageHeading, Panel, SearchInput, SelectField, StatusBadge } from '@/shared/components/design'
import { titleCase } from '@/shared/utils/titleCase'

const PAGE_SIZE = 8
const STATUS_OPTIONS = ['Accepted', 'Terminated']

const formatDate = (value) => (value
  ? new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })
  : '—')

function DetailRow({ label, value }) {
  return (
    <div>
      <dt className="text-micro uppercase tracking-[.14em] text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-xs font-medium text-navy">{value || '—'}</dd>
    </div>
  )
}

export default function Employment() {
  const [records, setRecords] = useState([])
  const [total, setTotal] = useState(0)
  const [overview, setOverview] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [type, setType] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState(null)
  const loadReqRef = useRef(0)
  const committedSearchRef = useRef('')

  // BH-17: the tiles describe every Accepted/Terminated application, never
  // the rows on the current page (the old page counted its newest 25).
  useEffect(() => {
    getEmployeeStats().then(setOverview).catch(() => setOverview(null))
  }, [])

  // One request per typing pause; a new search always starts at page 1. The
  // committed ref keeps the mount timer a no-op — otherwise it would reset a
  // page the user reached within the first 300 ms.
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

  // Filters and paging are server-side. A ref guards sequencing so an older
  // fetch cannot overwrite newer rows.
  useEffect(() => {
    const req = ++loadReqRef.current
    listEmployees({ page, pageSize: PAGE_SIZE, status: status || null, employmentType: type || null, search })
      .then((result) => {
        if (req !== loadReqRef.current) return
        setRecords(result?.data || [])
        setTotal(result?.total || 0)
        setError('')
      })
      .catch((err) => {
        if (req !== loadReqRef.current) return
        setError(err.message || 'Failed to load employment records')
      })
      .finally(() => { if (req === loadReqRef.current) setLoading(false) })
  }, [page, status, type, search])

  if (loading) return <PageSkeleton stats={5} table label="Loading page." />
  if (error) return <InlineError message={error} />

  const types = overview?.types || []
  const hasFilters = Boolean(search || status || type)
  const stats = [
    ['Total hired employees', overview?.total || 0],
    ['Currently active employees', overview?.active || 0],
    ['Resigned or separated', overview?.terminated || 0],
    ['Employers represented', overview?.employers || 0],
    ['Barangays represented', overview?.barangays || 0],
  ]

  return (
    <>
      <PageHeading
        title="Employment oversight"
        description="Current and past employment, added automatically when a hire is confirmed."
      />
      <div className="my-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {stats.map(([label, value]) => (
          <Panel key={label} title={String(label)}>
            <CountUp value={value} className="break-words text-lg font-semibold text-navy" />
          </Panel>
        ))}
      </div>
      <Panel title="Employment records" description="Only records permitted for your current role are displayed.">
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end">
          <SearchInput value={query} onChange={(value) => { setQuery(value); setPage(1) }} placeholder="Search employee, position, or employer…" />
          <div className="sm:w-48">
            <SelectField
              id="employment-status"
              label="Employment status"
              placeholder="All statuses"
              options={STATUS_OPTIONS}
              value={status}
              onChange={(event) => { setStatus(event.target.value); setPage(1) }}
            />
          </div>
          <div className="sm:w-48">
            <SelectField
              id="employment-type"
              label="Employment type"
              placeholder="All types"
              options={types}
              value={type}
              onChange={(event) => { setType(event.target.value); setPage(1) }}
            />
          </div>
        </div>
        {records.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee ID</TableHead>
                <TableHead>Employee</TableHead>
                <TableHead>Position</TableHead>
                <TableHead>Employer</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Date hired</TableHead>
                <TableHead>Start / end</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last updated</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {records.map((record) => (
                <TableRow key={record.id}>
                  <TableCell className="max-w-40 truncate text-micro text-muted-foreground" title={record.id}>{record.id}</TableCell>
                  <TableCell>
                    <p className="font-medium text-navy">{titleCase(record.seeker?.full_name)}</p>
                    <p className="mt-1 text-micro text-muted-foreground">{titleCase(record.seeker?.barangay_district) || '—'}</p>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{titleCase(record.job?.title)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{titleCase(record.job?.employers?.company_name)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{record.job?.office || '—'}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(record.employment?.created_at || record.updated_at)}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {record.employment?.start_date ? formatDate(record.employment.start_date) : 'Not started'} / {record.employment?.end_date ? formatDate(record.employment.end_date) : '—'}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{record.job?.employment_type || '—'}</TableCell>
                  <TableCell><StatusBadge status={record.status} /></TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(record.updated_at)}</TableCell>
                  <TableCell>
                    <Button variant="outline" onClick={() => setSelected(record)} aria-label={`View record for ${titleCase(record.seeker?.full_name)}`}>
                      View record
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <EmptyState
            title={hasFilters ? 'No employment records match these filters.' : 'No employment records yet.'}
            description={hasFilters ? 'Clear the filters to see all employment records.' : 'A hire confirmed by an employer creates a linked employment record here.'}
          />
        )}
        <Pager page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} />
      </Panel>

      <Dialog open={!!selected} onOpenChange={(open) => { if (!open) setSelected(null) }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>Employee profile</DialogTitle>
                <DialogDescription>Employment details and preserved status history.</DialogDescription>
              </DialogHeader>
              <dl className="grid grid-cols-1 gap-4 rounded-xl bg-muted p-4 sm:grid-cols-2">
                <DetailRow label="Employee" value={titleCase(selected.seeker?.full_name)} />
                <DetailRow label="Employer" value={titleCase(selected.job?.employers?.company_name)} />
                <DetailRow label="Position" value={titleCase(selected.job?.title)} />
                <DetailRow label="Employment type" value={selected.job?.employment_type} />
                <DetailRow label="Barangay" value={titleCase(selected.seeker?.barangay_district)} />
                <DetailRow label="Email" value={selected.seeker?.email} />
                <DetailRow label="Start date" value={selected.employment?.start_date ? formatDate(selected.employment.start_date) : 'Not started'} />
                <DetailRow label="End date" value={selected.employment?.end_date ? formatDate(selected.employment.end_date) : '—'} />
              </dl>
              <ApplicationTimeline application={selected} />
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
