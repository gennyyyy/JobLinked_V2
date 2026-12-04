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
  logoUrl: vi.fn(() => null),
}))

import useAuth from '../../../shared/hooks/useAuth'
import { getEmployer, updateProfile, provision } from '../../../shared/services/auth'
import { logoUrl } from '../../../shared/services/images'

// A profile that satisfies everything employer registration requires.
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

async function openProfile() {
  render(<MemoryRouter><CompanyProfile /></MemoryRouter>)
  await screen.findByLabelText(/^company name/i)
}

const hasMarker = (name) => screen.getByLabelText(name).labels[0]
  ?.querySelector('span.text-destructive')?.textContent === '*'
const save = () => fireEvent.click(screen.getByRole('button', { name: /save company profile/i }))
// Any edit counts as dirty; the optional website keeps each test's own assertion intact.
const touch = () => fireEvent.change(screen.getByLabelText(/^Website/), { target: { value: 'https://example.ph' } })
const LETTERS_ONLY = 'Use letters only — numbers and symbols are not allowed.'

describe('CompanyProfile required fields', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuth.mockReturnValue({ user: { id: 'u1', email: 'hr@company.ph' }, refreshUser: vi.fn().mockResolvedValue({}) })
    updateProfile.mockResolvedValue({})
  })

  it('routes an account with no employer row to complete registration', async () => {
    getEmployer.mockResolvedValue(null)
    // BH-12: provisioning from this page dropped fields and could fail consent.
    provision.mockImplementation(() => {
      throw new Error('provision must not run from the company profile page')
    })
    render(<MemoryRouter><CompanyProfile /></MemoryRouter>)

    expect(await screen.findByText(/has no company profile yet/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /complete registration/i }))
      .toHaveAttribute('href', '/complete-registration?role=employer')
    expect(screen.queryByLabelText(/^Company Name/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /save company profile/i })).not.toBeInTheDocument()
    expect(provision).not.toHaveBeenCalled()
  })

  it('marks every registration-required control and leaves the optional ones unmarked', async () => {
    getEmployer.mockResolvedValue(COMPLETE_COMPANY)
    await openProfile()

    for (const name of [/^Company Name/, /^Industry/]) {
      expect(hasMarker(name), `required marker missing on ${name}`).toBe(true)
    }
    for (const name of [/^About the Company/, /^Website/]) {
      expect(hasMarker(name), `unexpected marker on ${name}`).toBe(false)
    }

    fireEvent.click(screen.getByRole('tab', { name: /contact & location/i }))
    for (const name of [
      /^Recruitment Contact Email/, /^Business Phone/, /^Street Address/,
      /^Barangay \/ District/,
    ]) {
      expect(hasMarker(name), `required marker missing on ${name}`).toBe(true)
    }
    for (const name of [
      /^House \/ Building \/ Unit No\./, /^Subdivision \/ Village \/ Building/, /^Postal Code/,
      /^City \/ Municipality/, /^Province/,
    ]) {
      expect(hasMarker(name), `unexpected marker on ${name}`).toBe(false)
    }

    fireEvent.click(screen.getByRole('tab', { name: /^representative$/i }))
    for (const name of [
      /^First Name/, /^Last Name/, /^Designation \/ Position/,
      /^Representative Mobile/, /^Representative Email/,
    ]) {
      expect(hasMarker(name), `required marker missing on ${name}`).toBe(true)
    }
    for (const name of [/^Middle Name/, /^Suffix/]) {
      expect(hasMarker(name), `unexpected marker on ${name}`).toBe(false)
    }
  })

  it('blocks a minimal profile, shows the errors, and opens the owning tab', async () => {
    getEmployer.mockResolvedValue({ company_name: 'Santa Maria Trading' })
    await openProfile()
    touch()
    fireEvent.click(screen.getByRole('tab', { name: /contact & location/i }))

    save()

    expect(await screen.findByText('Industry is required')).toBeInTheDocument()
    expect(updateProfile).not.toHaveBeenCalled()
    expect(screen.getByRole('tab', { name: /^company$/i })).toHaveAttribute('aria-selected', 'true')

    fireEvent.click(screen.getByRole('tab', { name: /contact & location/i }))
    expect(screen.getByText('Company email is required')).toBeInTheDocument()
    expect(screen.getByText('Contact number is required')).toBeInTheDocument()
    expect(screen.getByText('Street address is required')).toBeInTheDocument()
    expect(screen.getByText('Barangay / District is required')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /^representative$/i }))
    expect(screen.getByText('First name is required')).toBeInTheDocument()
    expect(screen.getByText('Last name is required')).toBeInTheDocument()
    expect(screen.getByText('Position is required')).toBeInTheDocument()
    expect(screen.getByText('Representative email is required')).toBeInTheDocument()
    expect(screen.getByText('Representative mobile is required')).toBeInTheDocument()
  })

  it('saves a profile that meets the registration requirements', async () => {
    getEmployer.mockResolvedValue(COMPLETE_COMPANY)
    await openProfile()

    touch()
    save()

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('u1', expect.objectContaining({
      company_name: 'Santa Maria Trading',
      industry: 'Manufacturing',
      company_email: 'hr@company.ph',
      phone: '+639171234567',
      representative_email: 'maria@company.ph',
      representative_phone: '+639181234567',
    }))
  })

  it('keeps the saved logo after the profile save re-fetches the company', async () => {
    const withLogo = {
      ...COMPLETE_COMPANY,
      id: 'emp1',
      has_logo: true,
      logo_updated_at: '2026-12-01T00:00:00.000Z',
    }
    getEmployer.mockResolvedValue(withLogo)
    logoUrl.mockReturnValue('https://cdn.example/logo.png')
    // The PATCH response is a bare `returning *` row without the logo fields.
    updateProfile.mockResolvedValue({ company_name: 'Santa Maria Trading' })
    await openProfile()
    expect(screen.getByRole('img', { name: /company logo/i })).toBeInTheDocument()

    touch()
    save()

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('img', { name: /company logo/i })).toBeInTheDocument())
    expect(getEmployer).toHaveBeenCalledTimes(2)
  })

  it('strips a representative name typed with symbols and saves', async () => {
    getEmployer.mockResolvedValue(COMPLETE_COMPANY)
    await openProfile()
    touch()
    fireEvent.click(screen.getByRole('tab', { name: /^representative$/i }))

    const first = screen.getByLabelText(/^First Name/)
    fireEvent.change(first, { target: { value: 'Ju@n' } })
    expect(first).toHaveValue('Jun')

    save()

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('u1', expect.objectContaining({ first_name: 'Jun' }))
    expect(screen.queryByText(LETTERS_ONLY)).not.toBeInTheDocument()
  })

  it('never masks the company name', async () => {
    getEmployer.mockResolvedValue(COMPLETE_COMPANY)
    await openProfile()

    const company = screen.getByLabelText(/^company name/i)
    fireEvent.change(company, { target: { value: 'Acme 2.0' } })
    expect(company).toHaveValue('Acme 2.0')
  })

  it('keeps a period typed into the representative suffix', async () => {
    getEmployer.mockResolvedValue(COMPLETE_COMPANY)
    await openProfile()
    fireEvent.click(screen.getByRole('tab', { name: /^representative$/i }))

    const suffix = screen.getByLabelText(/^Suffix/)
    fireEvent.change(suffix, { target: { value: 'Jr.' } })
    expect(suffix).toHaveValue('Jr.')
  })

  it('rejects a representative first name with symbols and does not save', async () => {
    getEmployer.mockResolvedValue({ ...COMPLETE_COMPANY, first_name: 'Ju@n' })
    await openProfile()

    touch()
    save()

    expect(await screen.findByText(LETTERS_ONLY)).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /^representative$/i })).toHaveAttribute('aria-selected', 'true')
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('allows a period in the optional suffix', async () => {
    getEmployer.mockResolvedValue({ ...COMPLETE_COMPANY, suffix: 'Jr.' })
    await openProfile()

    touch()
    save()

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(screen.queryByText(LETTERS_ONLY)).not.toBeInTheDocument()
  })

  it('does not re-check a locked (uneditable) representative name', async () => {
    getEmployer.mockResolvedValue({
      ...COMPLETE_COMPANY,
      middle_name: 'Santos2',
      name_changed_at: new Date().toISOString(),
    })
    await openProfile()

    touch()
    save()

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    const payload = updateProfile.mock.calls[0][1]
    for (const key of ['first_name', 'middle_name', 'last_name', 'suffix', 'full_name']) {
      expect(payload).not.toHaveProperty(key)
    }
    expect(screen.queryByText(LETTERS_ONLY)).not.toBeInTheDocument()
  })
})
