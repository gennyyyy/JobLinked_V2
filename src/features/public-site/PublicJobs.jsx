import PublicShell from '@/shared/components/PublicShell'
import PageHero from './PageHero'
import JobsBrowser from '@/shared/components/JobsBrowser'

export default function PublicJobs() {
  return (
    <PublicShell>
      <PageHero
        title="Browse Jobs"
        description="Explore verified job postings from accredited Santa Maria employers. Apply directly through the municipal portal."
      />
      <div className="page-container py-12 md:py-16">
        <JobsBrowser jobHref={(id) => `/jobs/${id}`} />
      </div>
    </PublicShell>
  )
}
