import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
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
// Keep the real validateFile: the .txt rejection must come from the service.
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
import { uploadResume, listResumes } from '../../../shared/services/documents'

const PDF = new File(['%PDF-1.4'], 'juana-cv.pdf', { type: 'application/pdf' })
const TXT = new File(['cv'], 'notes.txt', { type: 'text/plain' })
const ROW = {
  id: 'r1',
  seeker_id: 'u1',
  file_name: 'juana-cv.pdf',
  file_path: 'resumes/u1/1710000000000-juana-cv.pdf',
  uploaded_at: '2026-12-01T02:00:00.000Z',
}

async function openResumes() {
  render(<MemoryRouter><Profile /></MemoryRouter>)
  await screen.findByRole('button', { name: /save my profile/i })
  fireEvent.click(screen.getByRole('tab', { name: /my resumes/i }))
  return screen.getByLabelText('Choose a resume')
}

describe('Profile resume upload', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAuth.mockReturnValue({
      user: { id: 'u1', email: 'a@b.ph', first_name: 'Juana', last_name: 'Santos' },
      refreshUser: vi.fn(),
    })
    listEducation.mockResolvedValue([])
    listEmployment.mockResolvedValue([])
    getReferenceValues.mockResolvedValue(['Construction'])
    listResumes.mockResolvedValue([])
  })

  it('uploads a picked PDF and renders the resume card', async () => {
    listResumes.mockResolvedValueOnce([]).mockResolvedValueOnce([ROW])
    uploadResume.mockResolvedValue(ROW.file_path)
    const input = await openResumes()
    expect(screen.getByText('No resume added.')).toBeInTheDocument()

    fireEvent.change(input, { target: { files: [PDF] } })

    expect(await screen.findByText('juana-cv.pdf')).toBeInTheDocument()
    expect(uploadResume).toHaveBeenCalledWith(PDF)
    expect(screen.queryByText('No resume added.')).toBeNull()
  })

  it('rejects a .txt file and never uploads it', async () => {
    const input = await openResumes()

    fireEvent.change(input, { target: { files: [TXT] } })

    expect(await screen.findByText('Only PDF, DOC, DOCX, PNG, or JPG files are allowed.')).toBeInTheDocument()
    expect(uploadResume).not.toHaveBeenCalled()
  })
})
