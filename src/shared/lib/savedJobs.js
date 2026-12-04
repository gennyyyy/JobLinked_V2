// One saved-jobs list per account (BH-27/A6): a shared device must never show
// the previous user's collection. The pre-2026-12 device key is migrated once
// into the first account that reads it, then removed.
const LEGACY_KEY = 'joblinked.savedJobs'
const KEY_PREFIX = 'joblinked.savedJobs.'
const EVENT = 'joblinked:saved-jobs-changed'

const keyFor = (userId) => `${KEY_PREFIX}${userId}`

function readIds(key) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

// Copy the legacy device list to this user once, then drop it. The legacy key
// is left alone when a user key already exists, so only the first account on
// an old device inherits it.
function migrateLegacy(userId) {
  if (window.localStorage.getItem(keyFor(userId)) !== null) return
  const legacy = window.localStorage.getItem(LEGACY_KEY)
  if (legacy === null) return
  window.localStorage.setItem(keyFor(userId), legacy)
  window.localStorage.removeItem(LEGACY_KEY)
}

export function getSavedJobIds(userId) {
  if (!userId) return []
  migrateLegacy(userId)
  return readIds(keyFor(userId))
}

export function isJobSaved(id, userId) {
  return getSavedJobIds(userId).includes(id)
}

export function toggleSavedJob(id, userId) {
  if (!userId) return []
  const current = getSavedJobIds(userId)
  const next = current.includes(id) ? current.filter((value) => value !== id) : [...current, id]
  window.localStorage.setItem(keyFor(userId), JSON.stringify(next))
  window.dispatchEvent(new Event(EVENT))
  return next
}

export function subscribeSavedJobs(listener) {
  window.addEventListener(EVENT, listener)
  window.addEventListener('storage', listener)
  return () => {
    window.removeEventListener(EVENT, listener)
    window.removeEventListener('storage', listener)
  }
}
