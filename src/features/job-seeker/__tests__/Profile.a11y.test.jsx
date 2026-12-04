import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Profile from '../Profile'

vi.mock('../../../shared/hooks/useAuth', () => ({ default: vi.fn() }))
vi.mock('../../../shared/services/auth', () => ({ updateProfile: vi.fn() }))
vi.mock('../../../shared/services/reference', () => ({ getReferenceValues: vi.fn() }))
vi.mock('../../../shared/services/documents', async (importOriginal) => ({
  ...(await importOriginal()),
  uploadResume: vi.fn(),
  listResumes: vi.fn(),
  deleteResume: vi.fn(),
  signedUrl: vi.fn(),
}))

import useAuth from '../../../shared/hooks/useAuth'
import { listResumes } from '../../../shared/services/documents'
import { getReferenceValues } from '../../../shared/services/reference'

async function openProfile() {
  render(<MemoryRouter><Profile /></MemoryRouter>)
  return screen.findByRole('tab', { name: /personal/i })
}

describe('Profile accessibility', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuth.mockReturnValue({
      user: { id: 'u1', email: 'a@b.ph', first_name: 'Juana', last_name: 'Santos' },
      refreshUser: vi.fn(),
    })
    listResumes.mockResolvedValue([])
    getReferenceValues.mockResolvedValue(['Construction'])
  })

  it('pairs every form label with its control', async () => {
    await openProfile()

    const profileCard = screen.getByRole('tab', { name: /personal/i }).closest('[data-slot="card"]')
    expect(profileCard).toContainElement(screen.getByRole('tablist'))
    for (const name of [/personal/i, /address/i, /skills/i, /education/i, /account settings/i]) {
      expect(profileCard).toContainElement(screen.getByRole('tab', { name }))
    }
    expect(screen.getByRole('tab', { name: /my resumes/i })).toBeInTheDocument()

    for (const name of [
      /first name/i, /contact number/i, /professional headline/i, 'Profile Picture',
    ]) {
      expect(screen.getByLabelText(name)).toBeInTheDocument()
    }

    fireEvent.click(screen.getByRole('tab', { name: /address/i }))
    await screen.findByLabelText(/^Barangay/)
    for (const name of [/^Barangay/, /street or local address/i]) {
      expect(screen.getByLabelText(name)).toBeInTheDocument()
    }

    fireEvent.click(screen.getByRole('tab', { name: /skills/i }))
    await screen.findByRole('combobox', { name: /your skills/i })
    expect(screen.getByLabelText('Work Experience')).toBeInTheDocument()
    // The add button is also named "Add Your skills", so target the input by
    // role: input[list] is a combobox once the datalist is attached.
    expect(screen.getByRole('combobox', { name: /your skills/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: /education/i }))
    await screen.findByRole('combobox', { name: /level/i })
    expect(screen.getByRole('combobox', { name: /level/i })).toBeInTheDocument()
  })

  it('shows no validation message until the form is submitted', async () => {
    await openProfile()
    expect(screen.queryByText('Enter your first name.')).toBeNull()
  })

  it('keeps the save hint in a status region', async () => {
    await openProfile()
    fireEvent.change(screen.getByLabelText(/professional headline/i), { target: { value: 'Cashier' } })
    expect(screen.getAllByRole('status').some((node) => node.textContent === 'Changes are saved to your JobLinked account.')).toBe(true)
  })
})
