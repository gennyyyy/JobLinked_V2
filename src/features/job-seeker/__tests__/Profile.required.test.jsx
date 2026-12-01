import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Profile from '../Profile'

vi.mock('../../../shared/hooks/useAuth', () => ({ default: vi.fn() }))
vi.mock('../../../shared/services/account', () => ({ getPreferences: vi.fn(), updatePreferences: vi.fn() }))
vi.mock('../../../shared/services/auth', () => ({ updateProfile: vi.fn() }))
vi.mock('../../../shared/services/seekers', () => ({
  listEducation: vi.fn(),
  addEducation: vi.fn(),
  removeEducation: vi.fn(),
  listEmployment: vi.fn(),
}))
vi.mock('../../../shared/services/reference', () => ({ getReferenceValues: vi.fn() }))

import useAuth from '../../../shared/hooks/useAuth'
import { updateProfile } from '../../../shared/services/auth'
import { listEducation, listEmployment } from '../../../shared/services/seekers'
import { getReferenceValues } from '../../../shared/services/reference'

// A profile that satisfies everything signup requires, so each test can remove
// exactly the field it exercises.
const STORED = {
  id: 'u1',
  email: 'juana@example.com',
  full_name: 'Juana Santos',
  phone: '09171234567',
  birthdate: '1998-05-04',
  employment_status: 'Employed',
  barangay_district: 'Poblacion',
  street_address: '12 Mabini Street',
  city_municipality: 'Santa Maria',
  province_state: 'Bulacan',
  postal_code: '3022',
  skills: ['Data Entry'],
}

async function openProfile() {
  render(<MemoryRouter><Profile /></MemoryRouter>)
  await screen.findByRole('tab', { name: /personal/i })
}

const save = () => fireEvent.click(screen.getByRole('button', { name: /save my profile/i }))
// Any edit counts as dirty; the optional headline keeps each test's own assertion intact.
const touch = () => fireEvent.change(screen.getByLabelText(/professional headline/i), { target: { value: 'Cashier' } })

const hasMarker = (name) => screen.getByLabelText(name).labels[0]?.querySelector('span.text-destructive')?.textContent === '*'

describe('Profile required fields', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listEducation.mockResolvedValue([{
      id: 'edu1', level: 'College', school: 'Central College', field: 'Business', end_year: 2022,
    }])
    listEmployment.mockResolvedValue([])
    updateProfile.mockResolvedValue({})
    getReferenceValues.mockResolvedValue(['Data Entry'])
    useAuth.mockReturnValue({ user: STORED, refreshUser: vi.fn() })
  })

  it('blocks the save and names the missing birthday and employment status', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, birthdate: null, employment_status: null },
      refreshUser: vi.fn(),
    })
    await openProfile()
    touch()
    fireEvent.click(screen.getByRole('tab', { name: /address/i }))
    await screen.findByLabelText(/^Barangay/)
    save()

    expect(await screen.findByText('Enter your birthday.')).toBeInTheDocument()
    expect(screen.getByText('Choose your employment status.')).toBeInTheDocument()
    expect(updateProfile).not.toHaveBeenCalled()
    expect(screen.getByRole('tab', { name: /personal/i })).toHaveAttribute('aria-selected', 'true')
  })

  it('blocks the save on a missing street address and keeps the fixed city and province', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, city_municipality: null, province_state: null, street_address: '' },
      refreshUser: vi.fn(),
    })
    await openProfile()
    touch()
    fireEvent.click(screen.getByRole('tab', { name: /address/i }))
    await screen.findByLabelText(/^Barangay/)
    save()

    expect(await screen.findByText('Enter your address.')).toBeInTheDocument()
    expect(screen.getByLabelText(/^City \/ Municipality/)).toHaveValue('Santa Maria')
    expect(screen.getByLabelText(/^Province/)).toHaveValue('Bulacan')
    expect(screen.getByLabelText(/^Postal Code/)).toBeDisabled()
    expect(screen.getByLabelText(/^Postal Code/)).toHaveValue('3022')
    expect(updateProfile).not.toHaveBeenCalled()
    expect(screen.getByRole('tab', { name: /address/i })).toHaveAttribute('aria-selected', 'true')
  })

  it('requires the last name when the split name fields are used', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, first_name: 'juana', last_name: 'santos' },
      refreshUser: vi.fn(),
    })
    await openProfile()

    fireEvent.change(screen.getByLabelText(/last name/i), { target: { value: '' } })
    save()

    expect(await screen.findByText('Enter your last name.')).toBeInTheDocument()
    expect(screen.queryByText('Enter your full name.')).not.toBeInTheDocument()
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('still saves a legacy profile that only has a full name', async () => {
    await openProfile()
    touch()
    save()

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('u1', expect.objectContaining({ full_name: 'Juana Santos' }))
  })

  it('strips a name typed with digits or symbols and saves the cleaned value', async () => {
    await openProfile()

    fireEvent.change(screen.getByLabelText(/^First Name/), { target: { value: 'Ju@n' } })
    fireEvent.change(screen.getByLabelText(/^Last Name/), { target: { value: 'Santos2' } })
    fireEvent.change(screen.getByLabelText(/^Middle Name/), { target: { value: 'Santos2' } })
    fireEvent.change(screen.getByLabelText(/^Suffix/), { target: { value: 'Jr2' } })

    expect(screen.getByLabelText(/^First Name/)).toHaveValue('Jun')
    expect(screen.getByLabelText(/^Last Name/)).toHaveValue('Santos')
    expect(screen.getByLabelText(/^Middle Name/)).toHaveValue('Santos')
    expect(screen.getByLabelText(/^Suffix/)).toHaveValue('Jr')
    save()

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('u1', expect.objectContaining({
      first_name: 'jun',
      last_name: 'santos',
      middle_name: 'santos',
      suffix: 'jr',
    }))
    expect(screen.queryByText('Use letters only — numbers and symbols are not allowed.')).not.toBeInTheDocument()
  })

  it('strips a digit typed into the legacy full name', async () => {
    await openProfile()

    const fullName = screen.getByLabelText(/^Full Name/)
    fireEvent.change(fullName, { target: { value: 'Juan123' } })

    expect(fullName).toHaveValue('Juan')
  })

  it('blocks a first name that contains numbers and says letters only', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, first_name: 'Juan123', last_name: 'Santos' },
      refreshUser: vi.fn(),
    })
    await openProfile()
    touch()
    save()

    expect(await screen.findByText('Use letters only — numbers and symbols are not allowed.')).toBeInTheDocument()
    expect(screen.getByLabelText(/^First Name/)).toHaveAttribute('aria-invalid', 'true')
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('blocks a middle name that contains numbers and shows the message on that field', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, first_name: 'Juana', middle_name: 'Santos2', last_name: 'Santos' },
      refreshUser: vi.fn(),
    })
    await openProfile()
    touch()
    save()

    expect(await screen.findByText('Use letters only — numbers and symbols are not allowed.')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Middle Name/)).toHaveAttribute('aria-invalid', 'true')
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('still saves a middle name and suffix that contain periods', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, first_name: 'Juana', middle_name: 'M.', last_name: 'Santos', suffix: 'Jr.' },
      refreshUser: vi.fn(),
    })
    await openProfile()
    touch()
    save()

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(screen.queryByText('Use letters only — numbers and symbols are not allowed.')).not.toBeInTheDocument()
  })

  it('blocks a legacy full name that contains numbers and says letters only', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, full_name: 'Juan123' },
      refreshUser: vi.fn(),
    })
    await openProfile()
    touch()
    save()

    expect(await screen.findByText('Use letters only — numbers and symbols are not allowed.')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Full Name/)).toHaveAttribute('aria-invalid', 'true')
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('still saves a legacy full name that contains a suffix period', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, full_name: 'Juan Dela Cruz Jr.' },
      refreshUser: vi.fn(),
    })
    await openProfile()
    touch()
    save()

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(screen.queryByText('Use letters only — numbers and symbols are not allowed.')).not.toBeInTheDocument()
  })

  it('blocks a suffix that contains numbers and shows the message on that field', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, first_name: 'Juana', middle_name: 'Santos', last_name: 'Santos', suffix: 'Jr2' },
      refreshUser: vi.fn(),
    })
    await openProfile()
    touch()
    save()

    expect(await screen.findByText('Use letters only — numbers and symbols are not allowed.')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Suffix/)).toHaveAttribute('aria-invalid', 'true')
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('blocks a last name that contains numbers', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, first_name: 'Juana', last_name: 'Santos2' },
      refreshUser: vi.fn(),
    })
    await openProfile()
    touch()
    save()

    expect(await screen.findByText('Use letters only — numbers and symbols are not allowed.')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Last Name/)).toHaveAttribute('aria-invalid', 'true')
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('rejects a period in the first name', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, first_name: 'Juan.', last_name: 'Santos' },
      refreshUser: vi.fn(),
    })
    await openProfile()
    touch()
    save()

    expect(await screen.findByText('Use letters only — numbers and symbols are not allowed.')).toBeInTheDocument()
    expect(screen.getByLabelText(/^First Name/)).toHaveAttribute('aria-invalid', 'true')
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('switches to the personal tab when only the middle name is invalid', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, first_name: 'Juana', middle_name: 'Santos2', last_name: 'Santos' },
      refreshUser: vi.fn(),
    })
    await openProfile()
    touch()
    fireEvent.click(screen.getByRole('tab', { name: /address/i }))
    await screen.findByLabelText(/^Barangay/)
    save()

    expect(await screen.findByText('Use letters only — numbers and symbols are not allowed.')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /personal/i })).toHaveAttribute('aria-selected', 'true')
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('does not re-validate an uneditable name while the 30-day lock is active', async () => {
    useAuth.mockReturnValue({
      user: {
        ...STORED,
        first_name: 'Juana',
        middle_name: 'Santos2',
        last_name: 'Santos',
        name_changed_at: new Date().toISOString(),
      },
      refreshUser: vi.fn(),
    })
    await openProfile()
    expect(screen.getByLabelText(/^Middle Name/)).toBeDisabled()
    touch()
    save()

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    const payload = updateProfile.mock.calls[0][1]
    for (const key of ['first_name', 'middle_name', 'last_name', 'suffix', 'full_name']) {
      expect(payload).not.toHaveProperty(key)
    }
    expect(screen.queryByText('Use letters only — numbers and symbols are not allowed.')).not.toBeInTheDocument()
  })

  it('prefills nationality and blocks a blank one', async () => {
    useAuth.mockReturnValue({ user: STORED, refreshUser: vi.fn() })
    await openProfile()
    const nationality = screen.getByLabelText(/^Nationality/)
    expect(nationality.tagName).toBe('SELECT')
    expect(nationality).toHaveValue('Filipino')
    fireEvent.change(nationality, { target: { value: '' } })
    save()
    expect(await screen.findByText('Enter your nationality.')).toBeInTheDocument()
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('marks required controls with a red asterisk and leaves optional ones unmarked', async () => {
    await openProfile()

    for (const name of [/^Full Name/, /^Contact Number/, /^First Name/, /^Last Name/, /^Birthday/, /^Nationality/, /^Employment Status/]) {
      expect(hasMarker(name), `required marker missing on ${name}`).toBe(true)
    }
    for (const name of [/^Middle Name/, /^Suffix/]) {
      expect(hasMarker(name), `unexpected marker on ${name}`).toBe(false)
    }

    fireEvent.click(screen.getByRole('tab', { name: /address/i }))
    await screen.findByLabelText(/^Barangay/)
    for (const name of [/^Barangay/, /^Street or Local Address/]) {
      expect(hasMarker(name), `required marker missing on ${name}`).toBe(true)
    }
    for (const name of [/^City \/ Municipality/, /^Province/]) {
      expect(hasMarker(name), `unexpected marker on ${name}`).toBe(false)
    }
    expect(hasMarker(/^Postal Code/), 'unexpected marker on Postal Code').toBe(false)

    fireEvent.click(screen.getByRole('tab', { name: /skills/i }))
    expect((await screen.findByText('Your Skills')).querySelector('span.text-destructive')).toHaveTextContent('*')
    expect(screen.getByText('Work Experience').querySelector('span.text-destructive')).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: /education/i }))
    await screen.findByRole('combobox', { name: /^Level/ })
    for (const name of [/^Level/, /^School/, /^Graduation Year/]) {
      expect(hasMarker(name), `required marker missing on ${name}`).toBe(true)
    }
    expect(hasMarker(/^Field \/ Course/), 'unexpected marker on Field / Course').toBe(false)

    fireEvent.click(screen.getByRole('checkbox', { name: /currently studying here/i }))
    expect(hasMarker(/^Graduation Year/), 'Graduation Year still marked while studying').toBe(false)
  })
})
