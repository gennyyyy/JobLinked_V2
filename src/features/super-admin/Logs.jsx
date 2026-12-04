import { useEffect, useRef, useState } from 'react'
import { Download, ScrollText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { exportAuditLogs, listAuditLogs, listUsers } from '@/shared/services/admin'
import { PageSkeleton } from '@/shared/components/Skeletons'
import { InlineError, Pager } from '@/shared/components/dashboard'
import { EmptyState, PageHeading, Panel, SearchInput, SelectField, TextField } from '@/shared/components/design'
import { toCSV } from '@/shared/utils/csv'

const PAGE_SIZE = 8

const formatStamp = (value) => (value
  ? new Date(value).toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Manila',
  })
  : '—')

export default function Logs() {
  const [logs, setLogs] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [exporting, setExporting] = useState(false)
  const [actors, setActors] = useState([])
  const [userId, setUserId] = useState('')
  const [action, setAction] = useState('')
  const [debouncedAction, setDebouncedAction] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const loadReqRef = useRef(0)
  const committedSearchRef = useRef('')

  // Actor options are only a convenience: if this read fails the table still
  // works and the dropdown keeps just "All actors".
  useEffect(() => {
    listUsers({ pageSize: 500 })
      .then((res) => setActors(res.data || []))
      .catch(() => {})
  }, [])

  // One request per typing pause instead of one per keystroke.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedAction(action.trim()), 350)
    return () => clearTimeout(t)
  }, [action])

  // BH-18: the free-text search is server-side too; a new search starts at
  // page 1. The committed ref keeps the mount timer a no-op.
  useEffect(() => {
    const t = setTimeout(() => {
      const next = query.trim()
      if (next === committedSearchRef.current) return
      committedSearchRef.current = next
      setSearch(next)
      setPage(1)
    }, 300)
    return () => clearTimeout(t)
  }, [query])

  // Filters and paging are server-side; the pager shows the server total. A ref
  // guards sequencing so an older fetch cannot overwrite newer rows.
  useEffect(() => {
    const req = ++loadReqRef.current
    listAuditLogs({ page, pageSize: PAGE_SIZE, userId, action: debouncedAction, from, to, search })
      .then((result) => {
        if (req !== loadReqRef.current) return
        setLogs(result?.data || [])
        setTotal(result?.total || 0)
        setError('')
      })
      .catch((err) => {
        if (req !== loadReqRef.current) return
        setError(err.message || 'Failed to load activity logs')
      })
      .finally(() => {
        if (req === loadReqRef.current) setLoading(false)
      })
  }, [page, userId, debouncedAction, from, to, search])

  const actorOptions = actors.map((actor) => ({
    value: actor.id,
    label: actor.full_name || actor.email || 'Unnamed account',
  }))

  async function exportLog() {
    setExporting(true)
    try {
      // BH-18: export the whole filtered result set, not just this page.
      const exported = await exportAuditLogs({ userId, action: debouncedAction, from, to, search })
      const rows = [
        ['DEMO timestamp', 'Actor', 'Action', 'Record'],
        ...exported.map((log) => [log.created_at, log.actor_name || log.actor_email || '', log.action || '', [log.entity, log.entity_id].filter(Boolean).join(' / ')]),
      ]
      const csv = toCSV(rows)
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'joblinked-DEMO-audit-log.csv'
      link.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(err.message || 'Failed to export the audit log')
    } finally {
      setExporting(false)
    }
  }

  if (loading) return <PageSkeleton table label="Loading page." />
  if (error) return <InlineError message={error} />

  return (
    <>
      <PageHeading
        title="Transparency is part of the work."
        description="Review approvals, posting changes, application updates, and system configuration activity."
        action={(
          <Button variant="outline" disabled={!logs.length || exporting} onClick={exportLog}>
            <Download data-icon="inline-start" />
            {exporting ? 'Exporting…' : 'Export log'}
          </Button>
        )}
      />
      <Panel
        title="Workspace activity log"
        description="Read-only in the interface. This log is not a tamper-proof production audit system."
      >
        <div className="mb-5 max-w-xl">
          <SearchInput value={query} onChange={setQuery} placeholder="Search actor, action, or record…" />
        </div>
        <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <SelectField
            id="logs-actor"
            label="Actor"
            placeholder="All actors"
            options={actorOptions}
            value={userId}
            onChange={(event) => { setUserId(event.target.value); setPage(1) }}
          />
          <TextField
            id="logs-action"
            label="Action"
            placeholder="Any action (e.g. job.update)"
            value={action}
            onChange={(event) => { setAction(event.target.value); setPage(1) }}
          />
          <TextField
            type="date"
            id="logs-from"
            label="From"
            value={from}
            onChange={(event) => { setFrom(event.target.value); setPage(1) }}
          />
          <TextField
            type="date"
            id="logs-to"
            label="To"
            value={to}
            onChange={(event) => { setTo(event.target.value); setPage(1) }}
          />
        </div>
        {logs.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Record</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {logs.map((log) => (
                <TableRow key={log.id}>
                  <TableCell className="whitespace-nowrap">
                    <time dateTime={log.created_at}>{formatStamp(log.created_at)}</time>
                    <p className="mt-1 text-micro text-muted-foreground">Philippine time</p>
                  </TableCell>
                  <TableCell>{log.actor_name || log.actor_email || '—'}</TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2 text-xs">
                      <ScrollText className="size-3.5 shrink-0 text-primary" />
                      {log.action}
                    </span>
                  </TableCell>
                  <TableCell>
                    <p className="max-w-xs truncate text-xs text-muted-foreground" title={[log.entity, log.entity_id].filter(Boolean).join(' / ')}>
                      {[log.entity, log.entity_id].filter(Boolean).join(' / ') || '—'}
                    </p>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <EmptyState title="No activity matches these filters." description="Clear the search and filters to see all activity." />
        )}
        <Pager page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} />
      </Panel>
    </>
  )
}
