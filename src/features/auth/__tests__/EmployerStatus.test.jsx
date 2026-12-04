// BH-44: the employer status page uses the shared accreditation labels; raw
// lowercase enum values must not leak into the badge.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import EmployerStatus from '../EmployerStatus'
import { getEmployer } from '../../../shared/services/auth'

vi.mock('../../../shared/services/auth', () => ({ getEmployer: vi.fn() }))
vi.mock('../../../shared/hooks/useAuth', () => ({
  default: () => ({ user: { id: 'u1' } }),
}))

function renderStatus(employer) {
  getEmployer.mockResolvedValue(employer)
  return render(
    <MemoryRouter>
      <EmployerStatus />
    </MemoryRouter>,
  )
}

describe('EmployerStatus labels', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows the shared Pending Review label for a pending application', async () => {
    renderStatus({ company_name: 'acme corp', accreditation_status: 'pending' })

    expect(await screen.findByText('Pending Review')).toBeInTheDocument()
    expect(screen.queryByText('pending')).toBeNull()
  })

  it('shows the shared Rejected label for a rejected application', async () => {
    renderStatus({ company_name: 'acme corp', accreditation_status: 'rejected', accreditation_remarks: 'Incomplete documents' })

    expect(await screen.findByText('Rejected')).toBeInTheDocument()
    expect(screen.queryByText('rejected')).toBeNull()
  })
})
