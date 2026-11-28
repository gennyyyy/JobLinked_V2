import { useEffect } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import ImageCropModal from '../ImageCropModal'

const AREA = { x: 0, y: 0, width: 100, height: 100 }
const CROPPED = new File(['x'], 'crop.jpg', { type: 'image/jpeg' })

vi.mock('react-easy-crop', () => ({
  default: function CropperMock({ onCropComplete }) {
    useEffect(() => { onCropComplete?.({}, AREA) }, [onCropComplete])
    return <div data-testid="cropper" />
  },
}))
vi.mock('../../services/images', async (importOriginal) => ({
  ...(await importOriginal()),
  cropImage: vi.fn(),
}))

import { cropImage } from '../../services/images'

const FILE = new File(['img'], 'photo.png', { type: 'image/png' })

describe('ImageCropModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    URL.createObjectURL = vi.fn(() => 'blob:preview')
    URL.revokeObjectURL = vi.fn()
    cropImage.mockResolvedValue(CROPPED)
  })

  it('crops the chosen file and hands it to onConfirm', async () => {
    const onConfirm = vi.fn()
    const { unmount } = render(
      <ImageCropModal file={FILE} title="Crop profile picture" onCancel={vi.fn()} onConfirm={onConfirm} />,
    )
    expect(screen.getByText('Crop profile picture')).toBeInTheDocument()
    expect(screen.getByLabelText('Zoom')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /crop & save/i }))

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(CROPPED))
    expect(cropImage).toHaveBeenCalledWith(FILE, AREA)
    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview')
  })

  it('does not upload when cancelled', () => {
    const onCancel = vi.fn()
    const onConfirm = vi.fn()
    render(<ImageCropModal file={FILE} onCancel={onCancel} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onCancel).toHaveBeenCalled()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('shows a crop failure inline and does not confirm', async () => {
    cropImage.mockRejectedValue(new Error('Could not process that image.'))
    const onConfirm = vi.fn()
    render(<ImageCropModal file={FILE} onCancel={vi.fn()} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: /crop & save/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not process that image.')
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
