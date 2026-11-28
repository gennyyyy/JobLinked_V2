import { useEffect } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Profile from '../Profile'

const AREA = { x: 0, y: 0, width: 100, height: 100 }
const CROPPED = new File(['x'], 'crop.jpg', { type: 'image/jpeg' })
const PNG = new File(['img'], 'photo.png', { type: 'image/png' })

vi.mock('react-easy-crop', () => ({
  default: function CropperMock({ onCropComplete }) {
    useEffect(() => { onCropComplete?.({}, { ...AREA }) }, [onCropComplete])
    return <div data-testid="cropper" />
  },
}))

vi.mock('../../../shared/hooks/useAuth', () => ({ default: vi.fn() }))
vi.mock('../../../shared/services/account', () => ({
  getPreferences: vi.fn().mockResolvedValue({ application_updates: true, community_announcements: true }),
  updatePreferences: vi.fn(),
  exportAccount: vi.fn(),
  revokeAllSessions: vi.fn(),
  eraseAccount: vi.fn(),
}))
vi.mock('../../../shared/services/auth', () => ({ updateProfile: vi.fn() }))
vi.mock('../../../shared/services/seekers', () => ({
  listEducation: vi.fn(),
  addEducation: vi.fn(),
  removeEducation: vi.fn(),
  listEmployment: vi.fn(),
}))
vi.mock('../../../shared/services/reference', () => ({ getReferenceValues: vi.fn() }))
vi.mock('../../../shared/services/images', async (importOriginal) => ({
  ...(await importOriginal()),
  uploadAvatar: vi.fn(),
  removeAvatar: vi.fn(),
  fetchAvatarObjectUrl: vi.fn().mockResolvedValue('blob:avatar'),
  cropImage: vi.fn(),
}))

import useAuth from '../../../shared/hooks/useAuth'
import { listEducation, listEmployment } from '../../../shared/services/seekers'
import { getReferenceValues } from '../../../shared/services/reference'
import { uploadAvatar, cropImage } from '../../../shared/services/images'

const STORED = {
  id: 'u1',
  email: 'juana@example.com',
  role: 'job-seeker',
  has_avatar: false,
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

const picker = () => screen.getByLabelText(/profile picture/i, { selector: 'input' })

async function confirmCrop() {
  const confirm = screen.getByRole('button', { name: /crop & save/i })
  await waitFor(() => expect(confirm).toBeEnabled())
  fireEvent.click(confirm)
}

describe('Profile avatar crop', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    listEducation.mockResolvedValue([])
    listEmployment.mockResolvedValue([])
    getReferenceValues.mockResolvedValue(['Data Entry'])
    useAuth.mockReturnValue({ user: STORED, refreshUser: vi.fn() })
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
    uploadAvatar.mockResolvedValue({})
    cropImage.mockResolvedValue(CROPPED)
  })

  it('opens the crop modal after choosing a file, then uploads the cropped image', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)

    fireEvent.change(picker(), { target: { files: [PNG] } })

    expect(await screen.findByText('Crop profile picture')).toBeInTheDocument()
    expect(uploadAvatar).not.toHaveBeenCalled()

    await confirmCrop()

    await waitFor(() => expect(uploadAvatar).toHaveBeenCalledWith(CROPPED))
    expect(cropImage).toHaveBeenCalledWith(PNG, AREA)
    expect(await screen.findByText('Photo saved.')).toBeInTheDocument()
  })

  it('rejects a non-image before opening the modal', async () => {
    render(<MemoryRouter><Profile /></MemoryRouter>)

    fireEvent.change(picker(), { target: { files: [new File(['x'], 'x.gif', { type: 'image/gif' })] } })

    expect(await screen.findByRole('alert')).toHaveTextContent(/Use a PNG, JPG, or WEBP image/)
    expect(screen.queryByText('Crop profile picture')).toBeNull()
    expect(uploadAvatar).not.toHaveBeenCalled()
  })

  it('keeps the modal closed and shows the upload error when the upload fails', async () => {
    uploadAvatar.mockRejectedValue(new Error('Could not save the photo'))
    render(<MemoryRouter><Profile /></MemoryRouter>)

    fireEvent.change(picker(), { target: { files: [PNG] } })
    await screen.findByText('Crop profile picture')

    await confirmCrop()

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save the photo')
    expect(screen.queryByText('Crop profile picture')).toBeNull()
    expect(uploadAvatar).toHaveBeenCalledWith(CROPPED)
  })
})
