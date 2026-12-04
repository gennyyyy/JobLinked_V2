import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'

vi.mock('../../../shared/services/admin', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, getReportSummary: vi.fn() }
})
vi.mock('../../../shared/services/applications', () => ({ getApplicationHistory: vi.fn() }))

import { getReportSummary } from '../../../shared/services/admin'
import Reports from '../Reports'

const OLD = {
  vacancies: 1,
  openings: 2,
  applications: 2,
  placements: 1,
  months: [],
  barangaySeekers: [{ key: 'poblacion', count: 1 }],
  barangayVacancies: [{ key: 'poblacion', count: 1 }],
  barangayApplications: [{ key: 'poblacion', count: 2 }],
  barangayPlacements: [{ key: 'poblacion', count: 1 }],
  employmentTypes: [{ name: 'Full-time', value: 1 }],
}

const NEW = {
  ...OLD,
  vacancies: 9,
  openings: 7,
  applications: 7,
  placements: 3,
  barangaySeekers: [{ key: 'poblacion', count: 5 }],
}

const statValue = (label) => screen.getAllByText(label)
  .map((el) => el.closest('.surface'))
  .find(Boolean)
  .querySelector('p').textContent

describe('Reports range changes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('clears the previous range aggregates while a new range loads', async () => {
    let resolveNext
    getReportSummary
      .mockResolvedValueOnce(OLD)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveNext = resolve }))

    render(<Reports />)
    expect(await screen.findByText('Across all 24 barangays')).toBeInTheDocument()
    expect(statValue('applications')).toBe('2')

    fireEvent.change(screen.getByLabelText(/report period: from/i), { target: { value: '2026-01-01' } })

    // The new range's request is still pending: nothing from the old range may
    // remain under the new dates, and the page shows it is loading.
    expect(screen.queryByText('Across all 24 barangays')).not.toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: 'Poblacion' })).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Loading report…')

    await act(async () => { resolveNext(NEW) })

    expect(await screen.findByText('Across all 24 barangays')).toBeInTheDocument()
    expect(statValue('applications')).toBe('7')
    expect(getReportSummary).toHaveBeenLastCalledWith('2026-01-01', expect.any(String))
  })
})
