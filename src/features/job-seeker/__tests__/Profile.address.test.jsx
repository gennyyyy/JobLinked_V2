import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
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
import { getPreferences, updatePreferences } from '../../../shared/services/account'
import { updateProfile } from '../../../shared/services/auth'
import { listEducation, addEducation, removeEducation, listEmployment } from '../../../shared/services/seekers'
import { getReferenceValues } from '../../../shared/services/reference'

const STORED = {
  id: 'u1',
  email: 'juana@example.com',
  full_name: 'Juana Santos',
  first_name: 'juana',
  last_name: 'santos',
  phone: '09171234567',
  headline: 'Cashier',
  birthdate: '1998-05-04',
  employment_status: 'Employed',
  barangay_district: 'Poblacion',
  street_address: '12 Mabini Street',
  city_municipality: 'Santa Maria',
  province_state: 'Bulacan',
  postal_code: '3022',
  education_summary: 'College',
  experience_summary: 'Cashier, 2 years',
  skills: ['Data Entry'],
}

async function openProfile(entry = '/job-seeker/profile') {
  render(<MemoryRouter initialEntries={[entry]}><Profile /></MemoryRouter>)
  await screen.findByRole('tab', { name: /personal/i })
}

describe('Profile fields and save', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getPreferences.mockResolvedValue({ application_updates: true, community_announcements: true })
    updatePreferences.mockResolvedValue({ application_updates: true, community_announcements: true })
    listEducation.mockResolvedValue([{
      id: 'edu1',
      level: 'College',
      school: 'Central College',
      field: 'Business',
      end_year: 2022,
    }])
    addEducation.mockResolvedValue({})
    removeEducation.mockResolvedValue({})
    listEmployment.mockResolvedValue([])
    updateProfile.mockResolvedValue({})
    getReferenceValues.mockImplementation(async (category) => (
      category === 'job_field' ? ['Construction', 'Information Technology'] : ['Data Entry', 'Customer Service']
    ))
    useAuth.mockReturnValue({ user: STORED, refreshUser: vi.fn() })
  })

  it('loads the stored profile into the form', async () => {
    await openProfile()

    expect(screen.getByLabelText(/first name/i)).toHaveValue('Juana')
    expect(screen.getByLabelText(/last name/i)).toHaveValue('Santos')
    expect(screen.getByLabelText(/contact number/i)).toHaveValue('917 123 4567')
    expect(screen.getByLabelText(/professional headline/i)).toHaveValue('Cashier')

    fireEvent.click(screen.getByRole('tab', { name: /address/i }))
    await screen.findByLabelText(/^Barangay/)
    expect(screen.getByLabelText(/^Barangay/)).toHaveValue('Poblacion')
    expect(screen.getByLabelText(/street or local address/i)).toHaveValue('12 Mabini Street')
    expect(screen.getByLabelText(/^Postal Code/)).toBeDisabled()
    expect(screen.getByLabelText(/^Postal Code/)).toHaveValue('3022')

    fireEvent.click(screen.getByRole('tab', { name: /education/i }))
    expect(await screen.findByText('Completed — College')).toBeInTheDocument()
    expect(screen.getByText('Business · Graduated 2022')).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: /^education$/i })).not.toBeInTheDocument()
    expect(screen.getAllByText('College').length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('tab', { name: /skills/i }))
    await screen.findByLabelText('Work Experience')
    expect(screen.getAllByText('Cashier').length).toBeGreaterThan(0)
    expect(screen.getByText('2 years')).toBeInTheDocument()
    expect(screen.getAllByText('Data Entry').length).toBeGreaterThan(0)
  })

  it('saves the edited details', async () => {
    await openProfile()

    fireEvent.change(screen.getByLabelText(/first name/i), { target: { value: 'Juanita' } })
    fireEvent.change(screen.getByLabelText(/last name/i), { target: { value: 'Santos' } })
    fireEvent.change(screen.getByLabelText(/professional headline/i), { target: { value: 'Head cashier' } })

    fireEvent.click(screen.getByRole('tab', { name: /address/i }))
    await screen.findByLabelText(/^Barangay/)
    fireEvent.change(screen.getByLabelText(/^Barangay/), { target: { value: 'Bagbaguin' } })
    fireEvent.change(screen.getByLabelText(/street or local address/i), { target: { value: '48 Rizal Street' } })

    fireEvent.click(screen.getByRole('tab', { name: /skills/i }))
    const skillsInput = await screen.findByRole('combobox', { name: /your skills/i })
    // The autocomplete list appears once the skill vocabulary has loaded.
    await waitFor(() => expect(skillsInput).toHaveAttribute('list'))
    fireEvent.change(skillsInput, { target: { value: 'Customer Service' } })
    fireEvent.keyDown(skillsInput, { key: 'Enter' })
    expect(await screen.findByRole('button', { name: 'Remove Customer Service' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /save my profile/i }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('u1', expect.objectContaining({
      first_name: 'juanita',
      last_name: 'santos',
      phone: '+639171234567',
      headline: 'Head cashier',
      barangay_district: 'Bagbaguin',
      street_address: '48 Rizal Street',
      experience_summary: 'Cashier, 2 years',
      skills: ['Data Entry', 'Customer Service'],
    }))
    expect(updateProfile.mock.calls[0][1]).not.toHaveProperty('full_name')
    expect(updateProfile.mock.calls[0][1]).not.toHaveProperty('education_summary')
    expect(await screen.findByText('Changes saved')).toBeInTheDocument()
  })

  it('shows the success toast only after the save request resolves', async () => {
    let resolveSave
    updateProfile.mockImplementation(() => new Promise((resolve) => { resolveSave = resolve }))
    await openProfile()

    fireEvent.change(screen.getByLabelText(/professional headline/i), { target: { value: 'Head cashier' } })
    fireEvent.click(screen.getByRole('button', { name: /save my profile/i }))

    // Pending: no success claim yet; the submit button reports the in-flight save.
    expect(screen.queryByText('Changes saved')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /saving/i })).toBeDisabled()

    resolveSave({})
    expect(await screen.findByText('Changes saved')).toBeInTheDocument()
    // The save succeeded, so the edits are no longer pending and the button hides.
    await waitFor(() => expect(screen.queryByRole('button', { name: /save my profile/i })).not.toBeInTheDocument())
  })

  it('shows an error toast and the inline error when the save fails', async () => {
    updateProfile.mockRejectedValue(new Error('Profile could not be saved'))
    await openProfile()

    fireEvent.change(screen.getByLabelText(/professional headline/i), { target: { value: 'Head cashier' } })
    fireEvent.click(screen.getByRole('button', { name: /save my profile/i }))

    expect(await screen.findByText('Changes not saved')).toBeInTheDocument()
    // The inline error and the error toast are both alert regions now.
    expect(screen.getAllByRole('alert').some((node) => node.textContent.includes('Profile could not be saved'))).toBe(true)
  })

  it('saves a cleared professional headline as empty', async () => {
    await openProfile()

    fireEvent.change(screen.getByLabelText(/professional headline/i), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /save my profile/i }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('u1', expect.objectContaining({ headline: '' }))
  })

  it('blocks the save and explains an invalid contact number', async () => {
    await openProfile()

    fireEvent.change(screen.getByLabelText(/contact number/i), { target: { value: '12345' } })
    fireEvent.click(screen.getByRole('button', { name: /save my profile/i }))

    expect(await screen.findByText('Enter a valid Philippine contact number.')).toBeInTheDocument()
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('saves a spaced contact number in +63 form', async () => {
    await openProfile()

    fireEvent.change(screen.getByLabelText(/contact number/i), { target: { value: '0917 123 4567' } })
    fireEvent.click(screen.getByRole('button', { name: /save my profile/i }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('u1', expect.objectContaining({ phone: '+639171234567' }))
    expect(screen.getByLabelText(/contact number/i)).toHaveValue('917 123 4567')
  })

  it('validates the contact number on blur before saving', async () => {
    await openProfile()
    const phone = screen.getByLabelText(/contact number/i)
    // The fixed prefix is outside the editable input.
    expect(within(phone.closest('[data-slot="input-group"]')).getByText('+63')).toBeVisible()
    expect(phone).toHaveValue('917 123 4567')

    fireEvent.change(phone, { target: { value: '12345' } })
    fireEvent.blur(phone)

    expect(await screen.findByText('Enter a valid Philippine contact number.')).toBeInTheDocument()
    expect(updateProfile).not.toHaveBeenCalled()

    fireEvent.change(phone, { target: { value: '0917 123 4567' } })
    expect(screen.queryByText('Enter a valid Philippine contact number.')).not.toBeInTheDocument()
    expect(phone).toHaveValue('917 123 4567')
  })

  it('updates education status when education history is added and removed', async () => {
    listEducation.mockResolvedValue([])
    addEducation.mockResolvedValue({
      id: 'edu2',
      level: 'College',
      school: 'Metro College',
      field: null,
      end_year: 2025,
    })
    await openProfile()

    fireEvent.click(screen.getByRole('tab', { name: /education/i }))
    expect(await screen.findByText('No education history added')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/^Level/), { target: { value: 'College' } })
    fireEvent.change(screen.getByLabelText(/^School/), { target: { value: 'Metro College' } })
    fireEvent.change(screen.getByLabelText(/^Graduation Year/), { target: { value: '2025' } })
    fireEvent.click(screen.getByRole('button', { name: /add education/i }))
    expect(await screen.findByText('Completed — College')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Remove education' }))
    expect(await screen.findByText('No education history added')).toBeInTheDocument()
  })

  it('clears the graduation year when currently studying and adds with end_year null', async () => {
    listEducation.mockResolvedValue([])
    addEducation.mockResolvedValue({
      id: 'edu4',
      level: 'College',
      school: 'Metro College',
      field: null,
      end_year: null,
    })
    await openProfile()

    fireEvent.click(screen.getByRole('tab', { name: /education/i }))
    await screen.findByText('No education history added')

    fireEvent.change(screen.getByLabelText(/^Level/), { target: { value: 'College' } })
    fireEvent.change(screen.getByLabelText(/^School/), { target: { value: 'Metro College' } })
    fireEvent.change(screen.getByLabelText(/^Graduation Year/), { target: { value: '2025' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /currently studying here/i }))

    const year = screen.getByLabelText(/^Graduation Year/)
    expect(year).toHaveValue('')
    expect(year).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /add education/i }))
    await waitFor(() => expect(addEducation).toHaveBeenCalledWith(expect.objectContaining({ end_year: null })))
  })

  it('shows current study status from an ongoing education record', async () => {
    listEducation.mockResolvedValue([{
      id: 'edu3',
      level: 'Senior High School',
      school: 'Santa Maria High School',
      field: null,
      end_year: null,
    }])
    await openProfile()

    fireEvent.click(screen.getByRole('tab', { name: /education/i }))
    expect(await screen.findByText('Currently studying — Senior High School')).toBeInTheDocument()
  })

  it('shows an error instead of treating failed education history as empty', async () => {
    listEducation.mockRejectedValue(new Error('Education records could not be loaded'))
    await openProfile()

    fireEvent.click(screen.getByRole('tab', { name: /education/i }))
    expect(await screen.findByText('Education history unavailable')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Education records could not be loaded')
  })

  it('shows account settings in the profile tab without a separate profile save form', async () => {
    await openProfile()
    fireEvent.click(screen.getByRole('tab', { name: /account settings/i }))

    expect(await screen.findByText('Account overview')).toBeInTheDocument()
    expect(screen.getByText('Privacy comes first').closest('aside')).toBeInTheDocument()
    expect(screen.getByText('juana@example.com')).toBeInTheDocument()
    expect(screen.getAllByLabelText(/current password/i)[0]).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /save my profile/i })).not.toBeInTheDocument()
    expect(document.querySelectorAll('form')).toHaveLength(2)

    fireEvent.click(screen.getByRole('switch', { name: /community announcements/i }))
    fireEvent.click(screen.getByRole('button', { name: /save preferences/i }))
    expect(await screen.findByText('Your notification preferences were saved.')).toBeInTheDocument()
    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('opens the account tab for account settings section links', async () => {
    await openProfile('/job-seeker/profile#account-overview')

    expect(await screen.findByText('Account overview')).toBeInTheDocument()
    expect(screen.getAllByLabelText(/current password/i)[0]).toBeInTheDocument()
  })

  it('blocks the save and explains what is missing', async () => {
    useAuth.mockReturnValue({ user: { id: 'u1', email: 'a@b.ph' }, refreshUser: vi.fn() })
    listEducation.mockResolvedValue([])
    await openProfile()
    fireEvent.click(screen.getByRole('tab', { name: /education/i }))
    await screen.findByText('No education history added')
    fireEvent.click(screen.getByRole('tab', { name: /personal/i }))

    fireEvent.change(screen.getByLabelText(/professional headline/i), { target: { value: 'Head cashier' } })
    fireEvent.click(screen.getByRole('button', { name: /save my profile/i }))

    // A failed save jumps to the tab that owns the first error.
    expect(await screen.findByText('Enter your first name.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /address/i }))
    await screen.findByText('Choose your barangay.')

    fireEvent.click(screen.getByRole('tab', { name: /skills/i }))
    await screen.findByText('Add at least one skill.')

    // Education is optional, so an empty list is not an error.
    fireEvent.click(screen.getByRole('tab', { name: /education/i }))
    await screen.findByText('No education history added')
    expect(screen.queryByText('Add your education history.')).not.toBeInTheDocument()

    expect(updateProfile).not.toHaveBeenCalled()
  })

  it('title-cases stored lowercase values in the edit inputs', async () => {
    useAuth.mockReturnValue({
      user: {
        ...STORED,
        first_name: 'juana',
        last_name: 'santos',
        barangay_district: 'poblacion',
        street_address: '12 mabini street',
      },
      refreshUser: vi.fn(),
    })
    await openProfile()

    expect(screen.getByLabelText(/first name/i)).toHaveValue('Juana')

    fireEvent.click(screen.getByRole('tab', { name: /address/i }))
    await screen.findByLabelText(/^Barangay/)
    expect(screen.getByLabelText(/^Barangay/)).toHaveValue('Poblacion')
    expect(screen.getByLabelText(/street or local address/i)).toHaveValue('12 Mabini Street')
  })

  it('renders city and province as disabled fixed selects', async () => {
    await openProfile()
    fireEvent.click(screen.getByRole('tab', { name: /address/i }))

    const city = screen.getByLabelText(/^City \/ Municipality/)
    const province = screen.getByLabelText(/^Province/)
    expect(city.tagName).toBe('SELECT')
    expect(province.tagName).toBe('SELECT')
    expect(city).toBeDisabled()
    expect(province).toBeDisabled()
    expect(city).toHaveValue('Santa Maria')
    expect(province).toHaveValue('Bulacan')
    expect(within(city).getAllByRole('option')).toHaveLength(1)
    expect(within(province).getAllByRole('option')).toHaveLength(1)
    expect(within(city).getByRole('option', { name: 'Santa Maria' })).toBeInTheDocument()
    expect(within(province).getByRole('option', { name: 'Bulacan' })).toBeInTheDocument()
  })

  it('loads listed stored city and province into the dropdowns', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, city_municipality: 'santa maria', province_state: 'bulacan' },
      refreshUser: vi.fn(),
    })
    await openProfile()
    fireEvent.click(screen.getByRole('tab', { name: /address/i }))

    expect(screen.getByLabelText(/^City \/ Municipality/)).toHaveValue('Santa Maria')
    expect(screen.getByLabelText(/^Province/)).toHaveValue('Bulacan')
  })

  it('normalizes an out-of-list stored city and province to the fixed values on save', async () => {
    useAuth.mockReturnValue({
      user: { ...STORED, city_municipality: 'Quezon City', province_state: 'Metro Manila' },
      refreshUser: vi.fn(),
    })
    await openProfile()
    fireEvent.click(screen.getByRole('tab', { name: /address/i }))

    expect(screen.getByLabelText(/^City \/ Municipality/)).toHaveValue('Santa Maria')
    expect(screen.getByLabelText(/^Province/)).toHaveValue('Bulacan')
    expect(screen.queryByRole('option', { name: 'Select city / municipality' })).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/street or local address/i), { target: { value: '48 Rizal Street' } })
    fireEvent.click(screen.getByRole('button', { name: /save my profile/i }))
    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('u1', expect.objectContaining({
      city_municipality: 'Santa Maria',
      province_state: 'Bulacan',
    }))
  })

  it('keeps only digits in Lot and Block on save', async () => {
    await openProfile()
    fireEvent.click(screen.getByRole('tab', { name: /address/i }))

    const lot = screen.getByLabelText(/^Lot/)
    const block = screen.getByLabelText(/^Block/)
    fireEvent.change(lot, { target: { value: '12A-3' } })
    fireEvent.change(block, { target: { value: '4b' } })
    expect(lot).toHaveValue('123')
    expect(block).toHaveValue('4')

    fireEvent.click(screen.getByRole('button', { name: /save my profile/i }))
    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('u1', expect.objectContaining({ lot: '123', block: '4' }))
  })

  it('saves the fixed city and province', async () => {
    await openProfile()
    fireEvent.click(screen.getByRole('tab', { name: /address/i }))

    fireEvent.change(screen.getByLabelText(/street or local address/i), { target: { value: '48 Rizal Street' } })
    fireEvent.click(screen.getByRole('button', { name: /save my profile/i }))

    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    expect(updateProfile).toHaveBeenCalledWith('u1', expect.objectContaining({
      city_municipality: 'Santa Maria',
      province_state: 'Bulacan',
      postal_code: '3022',
    }))
  })

  it('hides the save button again when an edit is reverted', async () => {
    await openProfile()
    const headline = screen.getByLabelText(/professional headline/i)

    fireEvent.change(headline, { target: { value: 'Head cashier' } })
    expect(screen.getByRole('button', { name: /save my profile/i })).toBeEnabled()

    fireEvent.change(headline, { target: { value: 'Cashier' } })
    expect(screen.queryByRole('button', { name: /save my profile/i })).not.toBeInTheDocument()
  })

  it('shows the save button only while the form has unsaved edits', async () => {
    await openProfile()
    expect(screen.queryByRole('button', { name: /save my profile/i })).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/professional headline/i), { target: { value: 'Head cashier' } })
    expect(screen.getByRole('button', { name: /save my profile/i })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: /save my profile/i }))
    await waitFor(() => expect(updateProfile).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('button', { name: /save my profile/i })).not.toBeInTheDocument())
  })
})
