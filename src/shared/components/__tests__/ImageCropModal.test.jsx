import { useEffect } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import ImageCropModal from '../ImageCropModal'

const AREA = { x: 0, y: 0, width: 100, height: 100 }
const CROPPED = new File(['x'], 'crop.jpg', { type: 'image/jpeg' })

const cropper = vi.hoisted(() => ({ reportArea: true, calls: 0 }))

vi.mock('react-easy-crop', () => ({
  default: function CropperMock({ onCropComplete, zoom }) {
    useEffect(() => {
      if (!cropper.reportArea) return
      cropper.calls += 1
      onCropComplete?.({}, { ...AREA })
    }, [onCropComplete])
    return <div data-testid="cropper" data-zoom={zoom} />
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
    cropper.reportArea = true
    cropper.calls = 0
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

  it('exposes the dialog title and cancels from the header close button', () => {
    const onCancel = vi.fn()
    render(<ImageCropModal file={FILE} title="Crop profile picture" onCancel={onCancel} onConfirm={vi.fn()} />)
    expect(screen.getByRole('dialog', { name: 'Crop profile picture' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^close$/i }))

    expect(onCancel).toHaveBeenCalled()
  })

  it('does not upload when cancelled', () => {
    const onCancel = vi.fn()
    const onConfirm = vi.fn()
    render(<ImageCropModal file={FILE} onCancel={onCancel} onConfirm={onConfirm} />)
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onCancel).toHaveBeenCalled()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('disables confirm until the cropper reports an area', () => {
    cropper.reportArea = false
    render(<ImageCropModal file={FILE} onCancel={vi.fn()} onConfirm={vi.fn()} />)
    expect(screen.getByRole('button', { name: /crop & save/i })).toBeDisabled()
  })

  it('never confirms when dismissed during an in-flight crop', async () => {
    let resolveCrop
    cropImage.mockImplementation(() => new Promise((resolve) => { resolveCrop = resolve }))
    const onConfirm = vi.fn()
    render(<ImageCropModal file={FILE} onCancel={vi.fn()} onConfirm={onConfirm} />)

    fireEvent.click(screen.getByRole('button', { name: /crop & save/i }))
    expect(screen.getByRole('button', { name: /cropping/i })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))

    await act(async () => { resolveCrop(CROPPED) })

    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('keeps onCropComplete stable so a fresh area object does not loop', async () => {
    render(<ImageCropModal file={FILE} onCancel={vi.fn()} onConfirm={vi.fn()} />)

    await waitFor(() => expect(cropper.calls).toBe(1))

    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '2' } })

    await waitFor(() => expect(screen.getByTestId('cropper')).toHaveAttribute('data-zoom', '2'))
    expect(cropper.calls).toBe(1)
  })

  it('passes the zoom slider value to the cropper', async () => {
    render(<ImageCropModal file={FILE} onCancel={vi.fn()} onConfirm={vi.fn()} />)
    await screen.findByTestId('cropper')

    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '2.5' } })

    expect(screen.getByTestId('cropper')).toHaveAttribute('data-zoom', '2.5')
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
