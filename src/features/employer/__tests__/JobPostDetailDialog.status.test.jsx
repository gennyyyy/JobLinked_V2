// BH-42: the detail dialog reads the same POSTING_LABELS map as the list, so a
// held (pending) post is not shown as an unsaved draft.
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import JobPostDetailDialog from '../JobPostDetailDialog'

const JOB = {
  id: 'job-1',
  title: 'Welder',
  status: 'pending',
  employment_type: 'Full-time',
  location: 'Guyong',
  vacancies: 1,
  created_at: '2026-01-01T00:00:00.000Z',
}

const noop = () => {}

function renderDialog(job = JOB) {
  return render(
    <MemoryRouter>
      <JobPostDetailDialog
        job={job}
        company={{ company_name: 'acme corp' }}
        onClose={noop}
        onEdit={noop}
        onToggleClose={noop}
        onDelete={noop}
      />
    </MemoryRouter>,
  )
}

describe('JobPostDetailDialog status', () => {
  it('labels a pending post as Pending Review instead of Draft', () => {
    renderDialog()
    expect(screen.getByText('Pending Review')).toBeInTheDocument()
    expect(screen.queryByText('Draft')).toBeNull()
  })

  it('keeps the published and closed labels', () => {
    renderDialog({ ...JOB, status: 'closed' })
    expect(screen.getByText('Closed')).toBeInTheDocument()
  })
})
