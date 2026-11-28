import { useCallback, useEffect, useRef, useState } from 'react'
import Cropper from 'react-easy-crop'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { cropImage } from '../services/images'

export default function ImageCropModal({ file, title = 'Crop image', onCancel, onConfirm }) {
  const [crop, setCrop] = useState({ x: 0, y: 0 })
  const [zoom, setZoom] = useState(1)
  const [areaPixels, setAreaPixels] = useState(null)
  const [imageUrl, setImageUrl] = useState('')
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const dismissed = useRef(false)

  useEffect(() => {
    const url = URL.createObjectURL(file)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- object URLs can only be acquired after mount and must be revoked in cleanup
    setImageUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const handleCropComplete = useCallback((_, pixels) => setAreaPixels(pixels), [])

  const handleDismiss = () => {
    dismissed.current = true
    onCancel()
  }

  const handleConfirm = async () => {
    if (!areaPixels || working) return
    setWorking(true)
    setError('')
    try {
      let cropped
      try {
        cropped = await cropImage(file, areaPixels)
      } catch (err) {
        setError(err?.message || 'Could not process that image.')
        return
      }
      if (dismissed.current) return
      try {
        await onConfirm(cropped)
      } catch (err) {
        setError(err?.message || 'Could not save the cropped image.')
      }
    } finally {
      setWorking(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) handleDismiss()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Drag to frame the image, then use the slider to zoom.</DialogDescription>
        </DialogHeader>

        <div className="relative h-72 w-full overflow-hidden rounded-lg bg-muted">
          {imageUrl && (
            <Cropper
              image={imageUrl}
              crop={crop}
              zoom={zoom}
              aspect={1}
              cropShape="round"
              showGrid={false}
              onCropChange={setCrop}
              onZoomChange={setZoom}
              onCropComplete={handleCropComplete}
            />
          )}
        </div>

        <label className="flex items-center gap-3 text-sm font-medium text-foreground">
          <span>Zoom</span>
          <input
            type="range"
            min={1}
            max={3}
            step={0.01}
            value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))}
            className="w-full accent-primary"
          />
        </label>

        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={handleDismiss}>Cancel</Button>
          <Button onClick={handleConfirm} disabled={!areaPixels || working}>
            {working ? 'Cropping…' : 'Crop & save'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
