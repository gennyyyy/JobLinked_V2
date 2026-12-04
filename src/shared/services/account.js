import { api, clearApiCache } from '../lib/api'
import { authClient } from '../lib/auth-client'

export function getPreferences() {
  return api.get('account/preferences')
}

export function updatePreferences(patch) {
  return api.patch('account/preferences', patch)
}

export async function revokeAllSessions() {
  await api.post('account/sessions/revoke-all')
  try { await authClient.signOut() } catch { /* best-effort */ }
  clearApiCache()
}

// The server sets the attachment type + filename; the browser only needs the blob.
export async function exportAccount() {
  const blob = await api.blob('account/export?format=pdf')
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'joblinked-export.pdf'
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

// ADR-060: the server anonymizes and deletes the auth user; the local session
// is already invalid, so only the client cache and Better Auth state remain.
export async function eraseAccount() {
  await api.del('account', { confirm: 'ERASE' })
  try { await authClient.signOut() } catch { /* best-effort */ }
  clearApiCache()
}
