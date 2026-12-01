import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Profile from '../Profile'

vi.mock('../../../shared/hooks/useAuth', () => ({ default: vi.fn() }))
vi.mock('../../../shared/services/auth', () => ({ updateProfile: vi.fn() }))
vi.mock('../../../shared/services/seekers', () => ({
  listEducation: vi.fn(),
  addEducation: vi.fn(),
  removeEducation: vi.fn(),
  listEmployment: vi.fn(),
}))
vi.mock('../../../shared/services/reference', () => ({ getReferenceValues: vi.fn() }))
vi.mock('../../../shared/services/documents', async (importOriginal) => ({
  ...(await importOriginal()),
  uploadResume: vi.fn(),
  listResumes: vi.fn(),
  deleteResume: vi.fn(),
  signedUrl: vi.fn(),
}))

import useAuth from '../../../shared/hooks/useAuth'
import { listEducation, listEmployment } from '../../../shared/services/seekers'
import { getReferenceValues } from '../../../shared/services/reference'
import { deleteResume, listResumes } from '../../../shared/services/documents'

const ROW = {
  id: 'r1',
  seeker_id: 'u1',
  file_name: 'juana-cv.pdf',
  file_path: 'resumes/u1/1710000000000-juana-cv.pdf',
  uploaded_at: '2026-12-01T02:00:00.000Z',
}

describe('Profile resume delete', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuth.mockReturnValue({
      user: { id: 'u1', email: 'a@b.ph', first_name: 'Juana', last_name: 'Santos' },
      refreshUser: vi.fn(),
    })
    listEducation.mockResolvedValue([])
    listEmployment.mockResolvedValue([])
    getReferenceValues.mockResolvedValue(['Construction'])
    deleteResume.mockResolvedValue({ deleted: true })
  })

  it('deletes the resume after the confirmation dialog and shows the empty state', async () => {
    listResumes.mockResolvedValueOnce([ROW]).mockResolvedValueOnce([])
    render(<MemoryRouter><Profile /></MemoryRouter>)
    await screen.findByRole('button', { name: /save my profile/i })
    fireEvent.click(screen.getByRole('tab', { name: /my resumes/i }))

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for juana-cv.pdf' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Are you sure you want to delete this resume? Employers you applied to will no longer see it.')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(deleteResume).toHaveBeenCalledWith('r1'))
    expect(await screen.findByText('No resume added.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
