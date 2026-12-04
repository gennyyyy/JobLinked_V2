import { useEffect, useRef, useState } from 'react'
import { Clock3, Download, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { exportApplications, listAllApplications } from '@/shared/services/admin'
import { PageSkeleton } from '@/shared/components/Skeletons'
import { InlineError, Pager } from '@/shared/components/dashboard'
import ApplicationTimeline from '@/shared/components/ApplicationTimeline'
import { EmptyState, PageHeading, Panel, SearchInput, SelectField, StatCards, StatusBadge } from '@/shared/components/design'
import { SANTA_MARIA_BARANGAYS } from '@/shared/constants'
import { titleCase } from '@/shared/utils/titleCase'
import { toCSV } from '@/shared/utils/csv'

const PAGE_SIZE = 8
const STATUS_OPTIONS = ['Applied', 'Under Review', 'Interview', 'Accepted', 'Rejected', 'Placed', 'Terminated']

const formatDate = (value) => (value
  ? new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })
  : '—')

export default function Applications() {
  const [applications, setApplications] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [barangay, setBarangay] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState(null)
  const [exporting, setExporting] = useState(false)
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

  // Search, status, barangay, and paging are server-side; the stat cards below
  // stay page-scoped by design (they describe the visible rows).
  useEffect(() => {
    const req = ++loadReqRef.current
    listAllApplications({ page, pageSize: PAGE_SIZE, status: status || null, barangay, search })
      .then((result) => {
        if (req !== loadReqRef.current) return
        setApplications(result?.data || [])
        setTotal(result?.total || 0)
        setError('')
      })
      .catch((err) => {
        if (req !== loadReqRef.current) return
        setError(err.message || 'Failed to load applications')
      })
      .finally(() => { if (req === loadReqRef.current) setLoading(false) })
  }, [page, status, barangay, search])

  async function exportCsv() {
    setExporting(true)
    try {
      // BH-18: export the whole filtered result set, not just this page.
      const exported = await exportApplications({ status: status || null, barangay, search })
      const rows = [
        ['Application ID', 'Job title', 'Employer', 'Barangay', 'Submitted', 'Current status', 'Placement'],
        ...exported.map((application) => [
          application.id,
          application.job?.title || '',
          application.job?.employers?.company_name || '',
          application.seeker?.barangay_district || '',
          String(application.applied_at || '').slice(0, 10),
          application.status || '',
          application.status === 'Placed' ? 'Yes' : 'No',
        ]),
      ]
      const csv = toCSV(rows)
      // BOM keeps Excel from mangling accented text in the downloaded file.
      const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'joblinked-DEMO-applications.csv'
      link.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(err.message || 'Failed to export applications')
    } finally {
      setExporting(false)
    }
  }

  if (loading) return <PageSkeleton stats={3} table label="Loading page." />
  if (error) return <InlineError message={error} />

  return (
    <>
      <PageHeading
        title="From opportunity to a new beginning."
        description="Monitor recruitment outcomes across every posted vacancy."
        action={(
          <Button variant="outline" disabled={!applications.length || exporting} onClick={exportCsv}>
            <Download data-icon="inline-start" />
            {exporting ? 'Exporting…' : 'Export CSV'}
          </Button>
        )}
      />
      <StatCards
        countUp
        stats={[
          { label: 'Applications in view', value: applications.length, icon: Clock3 },
          { label: 'placements', value: applications.filter((application) => application.status === 'Placed').length, icon: Users, tone: 'teal' },
          { label: 'Interview stage', value: applications.filter((application) => application.status === 'Interview').length, icon: Users, tone: 'teal' },
        ]}
      />
      <Panel title="Applications & placements" description="Placement means an application currently marked Placed. These are provided outcomes.">
        <div className="mb-5 flex flex-col gap-3">
          <SearchInput value={query} onChange={setQuery} placeholder="Search candidate, vacancy, or employer…" />
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectField
              id="applications-status"
              label="Recruitment status"
              placeholder="All statuses"
              options={STATUS_OPTIONS}
              value={status}
              onChange={(event) => { setStatus(event.target.value); setPage(1) }}
            />
            <SelectField
              id="applications-barangay"
              label="Candidate barangay"
              placeholder="All 24 barangays"
              options={SANTA_MARIA_BARANGAYS}
              value={barangay}
              onChange={(event) => { setBarangay(event.target.value); setPage(1) }}
            />
          </div>
        </div>
        {applications.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Candidate & vacancy</TableHead>
                <TableHead>Barangay</TableHead>
                <TableHead>Outcome</TableHead>
                <TableHead>History</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {applications.map((application) => (
                <TableRow key={application.id}>
                  <TableCell>
                    <p className="font-medium text-navy">{titleCase(application.seeker?.full_name)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{titleCase(application.job?.title)}</p>
                    <p className="mt-1 text-micro text-muted-foreground">{titleCase(application.job?.employers?.company_name)}</p>
                  </TableCell>
                  <TableCell>{titleCase(application.seeker?.barangay_district) || '—'}</TableCell>
                  <TableCell>
                    <StatusBadge status={application.status} />
                    {application.status === 'Placed' && <p className="mt-2 text-micro text-teal">placement recorded</p>}
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      onClick={() => setSelected(application)}
                      aria-label={`View application history for ${titleCase(application.seeker?.full_name)}`}
                    >
                      View
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <EmptyState title="No applications match these filters." description="Clear the filters to see all applications." />
        )}
        <Pager page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} />
      </Panel>

      <Dialog open={!!selected} onOpenChange={(open) => { if (!open) setSelected(null) }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>Recruitment history</DialogTitle>
                <DialogDescription>
                  {titleCase(selected.seeker?.full_name)} · {titleCase(selected.job?.title)} · Submitted {formatDate(selected.applied_at)}
                </DialogDescription>
              </DialogHeader>
              <ApplicationTimeline application={selected} />
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
