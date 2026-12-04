import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import CompanyProfile from '../CompanyProfile'

vi.mock('../../../shared/hooks/useAuth', () => ({ default: vi.fn() }))
vi.mock('../../../shared/services/auth', () => ({
  updateProfile: vi.fn(),
  getEmployer: vi.fn(),
  provision: vi.fn(),
  changePassword: vi.fn(),
}))
vi.mock('../../../shared/services/images', () => ({
  uploadLogo: vi.fn(),
  removeLogo: vi.fn(),
  logoUrl: vi.fn(() => 'https://cdn.example/logo.png'),
}))

import useAuth from '../../../shared/hooks/useAuth'
import { getEmployer, updateProfile } from '../../../shared/services/auth'

const COMPLETE_COMPANY = {
  company_name: 'Santa Maria Trading',
  industry: 'Manufacturing',
  company_email: 'hr@company.ph',
  phone: '+639171234567',
  street_address: '12 Mabini Street',
  barangay_district: 'Poblacion',
  city_municipality: 'Santa Maria',
  province_state: 'Bulacan',
  first_name: 'Maria',
  last_name: 'Reyes',
  representative_position: 'HR Manager',
  representative_phone: '+639181234567',
  representative_email: 'maria@company.ph',
}

describe('CompanyProfile save with a failed post-save refresh', () => {
  let refreshUser
  beforeEach(() => {
    vi.clearAllMocks()
    refreshUser = vi.fn().mockResolvedValue({})
    useAuth.mockReturnValue({ user: { id: 'u1', email: 'hr@company.ph' }, refreshUser })
  })

  it('reports the committed save as successful and keeps the PATCH response', async () => {
    // The mount load succeeds; the post-save refresh fails after the PATCH committed.
    getEmployer
      .mockResolvedValueOnce({
        ...COMPLETE_COMPANY,
        id: 'emp1',
        has_logo: true,
        logo_updated_at: '2026-12-01T00:00:00.000Z',
      })
      .mockRejectedValueOnce(new Error('network down'))
    const updated = { ...COMPLETE_COMPANY, has_logo: false }
    updateProfile.mockResolvedValue(updated)

    render(<MemoryRouter><CompanyProfile /></MemoryRouter>)
    await screen.findByLabelText(/^company name/i)
    expect(screen.getByRole('img', { name: /company logo/i })).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/^Website/), { target: { value: 'https://example.ph' } })
    fireEvent.click(screen.getByRole('button', { name: /save company profile/i }))

    expect(await screen.findByText('Company profile updated successfully.')).toBeInTheDocument()
    expect(screen.queryByText(/failed to save profile/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() => expect(getEmployer).toHaveBeenCalledTimes(2))
    // The refresh threw, so the component keeps the PATCH row: no logo, acronym shown.
    expect(screen.queryByRole('img', { name: /company logo/i })).not.toBeInTheDocument()
    expect(screen.getByText('SMT')).toBeInTheDocument()
    expect(refreshUser).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }))
  })
})
