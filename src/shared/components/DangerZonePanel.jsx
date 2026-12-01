import { useEffect, useId, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Panel } from './design'
import ConfirmationModal from './ConfirmationModal'
import useAuth from '../hooks/useAuth'
import { eraseAccount } from '../services/account'

const COOLDOWN_SECONDS = 30

// ADR-060: the modal names every data class erasure removes, per role.
const SEEKER_DELETED_ITEMS = [
  'Your profile details — name, contact number, address, birthdate',
  'Headline, education and experience summaries, skills',
  'Education and work experience records',
  'Resume files and profile photo',
  'Notifications and preferences',
]
const EMPLOYER_DELETED_ITEMS = [
  'Company and representative names, contact details, address',
  'Company email, website, description, industry, logo',
  'Accreditation documents — files deleted',
  'All job postings — archived, posting text cleared',
]

export function DangerZonePanel({ className, contentClassName, size }) {
  const { user } = useAuth() || {}
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [confirmText, setConfirmText] = useState('')
  const [secondsLeft, setSecondsLeft] = useState(COOLDOWN_SECONDS)
  const [erasing, setErasing] = useState(false)
  const [eraseError, setEraseError] = useState('')
  const confirmId = useId()
  // ADR-060: erasure is a data-subject action, not a staff one (the server 403s).
  const canErase = user?.role !== 'super-admin'
  const keywordReady = confirmText === 'DELETE'

  useEffect(() => {
    if (!keywordReady) return
    const t = setInterval(() => setSecondsLeft((s) => (s > 0 ? s - 1 : 0)), 1000)
    return () => clearInterval(t)
  }, [keywordReady])

  function handleConfirmTextChange(event) {
    const value = event.target.value
    setConfirmText(value)
    // Any keyword that is not the exact match restarts the cooldown.
    if (value !== 'DELETE') setSecondsLeft(COOLDOWN_SECONDS)
  }

  async function handleErase() {
    if (confirmText !== 'DELETE' || secondsLeft > 0 || erasing) return
    setEraseError('')
    setErasing(true)
    try {
      await eraseAccount()
      window.location.assign('/')
    } catch (err) {
      setEraseError(err?.message || 'Failed to delete account.')
    } finally {
      setErasing(false)
    }
  }

  function cancelErase() {
    if (erasing) return
    setDeleteOpen(false)
    setConfirmText('')
    setSecondsLeft(COOLDOWN_SECONDS)
    setEraseError('')
  }

  const deletedItems = user?.role === 'employer' ? EMPLOYER_DELETED_ITEMS : SEEKER_DELETED_ITEMS

  return (
    <Panel id="danger-zone" title="Danger zone" description="Permanently delete your account and personal data." className={className} contentClassName={contentClassName} size={size} action={<ShieldCheck className="size-5 text-teal" />}>
      {canErase && (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-destructive">Delete account permanently</p>
          <p className="text-xs text-muted-foreground">
            This erases your personal details, documents, and login. Records PESO must retain by law stay without
            your identifying details. This cannot be undone.
          </p>
          <Button type="button" variant="destructive" className="mt-2" onClick={() => setDeleteOpen(true)}>
            Delete account permanently
          </Button>
          {deleteOpen && (
            <ConfirmationModal
              title="Delete account permanently"
              message="Upon deleting your account, all of your personal data will be deleted permanently:"
              danger
              confirmDisabled={confirmText !== 'DELETE' || secondsLeft > 0 || erasing}
              confirmLabel={
                erasing ? 'Deleting…'
                : keywordReady && secondsLeft > 0 ? `Delete account permanently (${secondsLeft}s)`
                : 'Delete account permanently'
              }
              onConfirm={handleErase}
              onCancel={cancelErase}
            >
              <ul className="mb-4 list-disc space-y-1 pl-5 text-sm">
                {deletedItems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <p className="mb-4 text-xs text-muted-foreground">
                Placement and application records PESO must keep by law (RA 8759/10691) stay without your
                identifying details; free text on them is removed.
              </p>
              <p className="mb-4 text-xs text-muted-foreground">
                You can download your data first from Account settings. This cannot be undone.
              </p>
              <div>
                <label htmlFor={confirmId} className="block text-xs text-muted-foreground">Type DELETE to confirm</label>
                <Input id={confirmId} value={confirmText} onChange={handleConfirmTextChange}
                  autoComplete="off" autoCapitalize="characters" spellCheck={false} className="mt-1 max-w-56" />
              </div>
              {eraseError && <p role="alert" className="mt-3 text-xs text-destructive">{eraseError}</p>}
            </ConfirmationModal>
          )}
        </div>
      )}
    </Panel>
  )
}

export default DangerZonePanel;
