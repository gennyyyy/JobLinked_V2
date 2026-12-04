import { useEffect, useState } from 'react'
import { BriefcaseBusiness, ClipboardCheck, Download, Printer, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { getReportSummary } from '@/shared/services/admin'
import LoadingScreen from '@/shared/components/LoadingScreen'
import { Notice, PageHeading, Panel, StatCards, TextField } from '@/shared/components/design'
import { BarangayVacancyChart, EmploymentActivityChart, EmploymentTypeChart } from '@/shared/components/EmploymentCharts'
import { SANTA_MARIA_BARANGAYS } from '@/shared/constants'
import { toCSV } from '@/shared/utils/csv'

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
const quarterStart = () => {
  const date = new Date()
  date.setMonth(date.getMonth() - 3)
  return date.toISOString().slice(0, 10)
}

const monthNames = new Intl.DateTimeFormat('en-PH', { month: 'short' })
const monthLabel = (key) => {
  const [year, month] = String(key).split('-').map(Number)
  return monthNames.format(new Date(year, month - 1, 1))
}

// Zip the server's [{ key, count }] rows onto the fixed 24-barangay list.
const byKey = (rows) => new Map((rows || []).map((row) => [row.key, Number(row.count) || 0]))

export default function Reports() {
  const [from, setFrom] = useState(quarterStart)
  const [to, setTo] = useState(today)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const valid = !!from && !!to && from <= to && (new Date(to).getTime() - new Date(from).getTime()) / 86400000 <= 3660

  // BH-19: the numbers are SQL aggregates over the selected range; refetch when
  // the period changes. `cancelled` drops a slower earlier answer.
  useEffect(() => {
    if (!valid) return
    let cancelled = false
    getReportSummary(from, to)
      .then((data) => { if (!cancelled) { setResult({ from, to, data }); setError('') } })
      .catch((err) => { if (!cancelled) setError(err.message || 'Could not load report data.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [from, to, valid])

  if (loading) return <LoadingScreen />

  // NP-04: only render aggregates fetched for the range currently selected, so
  // a pending range change never shows the previous range's numbers.
  const summary = result && result.from === from && result.to === to ? result.data : null

  const seekers = byKey(summary?.barangaySeekers)
  const vacancyCounts = byKey(summary?.barangayVacancies)
  const applicationCounts = byKey(summary?.barangayApplications)
  const placementCounts = byKey(summary?.barangayPlacements)
  const barangays = SANTA_MARIA_BARANGAYS.map((name) => {
    const key = name.toLowerCase()
    return {
      name,
      seekers: seekers.get(key) || 0,
      vacancies: vacancyCounts.get(key) || 0,
      applications: applicationCounts.get(key) || 0,
      placements: placementCounts.get(key) || 0,
    }
  })
  const months = (summary?.months || []).map((row) => ({
    month: monthLabel(row.month),
    applications: row.applications,
    placements: row.placements,
  }))

  function exportReport() {
    const rows = [
      ['DEMO DATA — Barangay', 'Registered residents (all time)', 'Currently published vacancies posted in period', 'Applications submitted in period', 'Current hired outcomes from those applications', 'Period start', 'Period end'],
      ...barangays.map((row) => [row.name, row.seekers, row.vacancies, row.applications, row.placements, from, to]),
    ]
    const csv = toCSV(rows)
    // BOM keeps Excel from mangling accented text in the downloaded file.
    const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `joblinked-DEMO-barangay-report-${from}-to-${to}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      <div className="print-title mb-5 hidden">
        <p className="text-xl font-semibold">JobLinked · Labor Market Report</p>
        <p className="text-xs">Provided data only.</p>
      </div>
      <PageHeading
        title="Insights that keep people at the center."
        description="Explore provided vacancies and placement outcomes across Santa Maria’s 24 barangays."
        action={(
          <>
            <Button variant="outline" onClick={exportReport} disabled={!valid}>
              <Download data-icon="inline-start" />
              Download CSV
            </Button>
            <Button variant="outline" onClick={() => window.print()} disabled={!valid}>
              <Printer data-icon="inline-start" />
              Print report
            </Button>
          </>
        )}
      />
      <div className="surface no-print mb-6">
        <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
          <TextField label="Report period: from" type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
          <TextField label="Report period: to" type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
        </div>
        {!valid && <p role="alert" className="mt-3 text-xs text-destructive">Select an ordered date range of no more than ten years.</p>}
      </div>

      {error && (
        <div className="mb-6">
          <Notice title="Report could not be generated" warning>{error}</Notice>
        </div>
      )}

      {valid && !error && !summary && (
        <p role="status" className="mb-6 text-xs text-muted-foreground">Loading report…</p>
      )}

      {valid && !error && summary && (
        <>
      <p className="mb-5 text-xs text-muted-foreground">
        {new Date(from).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })} – {new Date(to).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })} · Current records only
      </p>
      <StatCards
        countUp
        stats={[
          { label: 'Published vacancy records', value: summary.vacancies, icon: BriefcaseBusiness, note: `${summary.openings} openings in these postings` },
          { label: 'applications', value: summary.applications, icon: ClipboardCheck },
          { label: 'placements', value: summary.placements, icon: Users, tone: 'teal' },
        ]}
      />
      <div className="mb-6">
        <Notice title="How to read this report">
          All data is provided. Applications are grouped by submission date; placements reflect their current outcome. Vacancy counts include currently published postings from approved employers posted in the selected period. Resident counts are all-time registrations, not municipal population data.
        </Notice>
      </div>
      <div className="mb-6 grid items-start gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Panel title="Applications & placement outcomes" description="Monthly submissions and their current hired outcomes.">
          <EmploymentActivityChart data={months} />
        </Panel>
        <Panel title="Opportunity by employment type" description="Currently published vacancy records.">
          <EmploymentTypeChart data={summary.employmentTypes} />
        </Panel>
      </div>
      <div className="mb-6 grid items-start gap-6 xl:grid-cols-[1fr_1.4fr]">
        <Panel title="Where opportunities are growing" description="Top six barangays by vacancy records.">
          <BarangayVacancyChart data={barangays} />
        </Panel>
        <Panel title="A clear view of the numbers" description="Definitions matter more than a headline number.">
          <dl className="flex flex-col gap-5 text-xs">
            <div>
              <dt className="font-semibold text-navy">Vacancy record ≠ opening</dt>
              <dd className="mt-2 leading-6 text-muted-foreground">One posting can include multiple openings. This period has {summary.vacancies} postings with {summary.openings} openings.</dd>
            </div>
            <div>
              <dt className="font-semibold text-navy">Placement outcome</dt>
              <dd className="mt-2 leading-6 text-muted-foreground">An employer marked an application Hired. This is not independently verified employment.</dd>
            </div>
          </dl>
        </Panel>
      </div>
      <Panel title="Across all 24 barangays" description="Zero values are retained so every barangay remains represented.">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Barangay</TableHead>
              <TableHead>Residents*</TableHead>
              <TableHead>Vacancies</TableHead>
              <TableHead>Applications</TableHead>
              <TableHead>Placements</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {barangays.map((row) => (
              <TableRow key={row.name}>
                <TableCell className="font-medium text-navy">{row.name}</TableCell>
                <TableCell>{row.seekers}</TableCell>
                <TableCell>{row.vacancies}</TableCell>
                <TableCell>{row.applications}</TableCell>
                <TableCell>{row.placements}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="mt-4 text-micro leading-6 text-muted-foreground">
          *All-time provided registered residents. Other columns follow the selected period and definitions above. For platform review only.
        </p>
      </Panel>
        </>
      )}
    </>
  )
}
