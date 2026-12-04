import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

// Scroll memory for list pages: returning from a job detail lands where the
// reader left off. Every other page opens at the top — a detail must never
// inherit the list's offset. Keyed by full location so filtered lists keep
// their own position.
const RESTORE_ROUTES = ['/jobs', '/job-seeker/jobs', '/job-seeker/saved']
const cache = new Map()

const RETRY_MS = 50
const MAX_ATTEMPTS = 20

// The list chunk is lazy: on first paint the document is too short and the
// browser clamps scrollTo. Retry briefly until it sticks (≈1s deadline).
function restore(savedY) {
  let attempts = 0
  let timer
  const attempt = () => {
    window.scrollTo(0, savedY)
    if (window.scrollY >= savedY || attempts >= MAX_ATTEMPTS) return
    attempts += 1
    timer = setTimeout(attempt, RETRY_MS)
  }
  attempt()
  return () => clearTimeout(timer)
}

export default function ScrollManager() {
  const location = useLocation()
  const previousKey = useRef(null)
  const lastY = useRef(0)

  // A route swap replaces the page with the Suspense fallback, which can be
  // shorter than the reader's offset; the browser then clamps window.scrollY to
  // 0 before any location effect runs. Track the offset as it happens instead.
  useEffect(() => {
    lastY.current = window.scrollY
    const track = () => { lastY.current = window.scrollY }
    window.addEventListener('scroll', track, { passive: true })
    return () => window.removeEventListener('scroll', track)
  }, [])

  useLayoutEffect(() => {
    const key = `${location.pathname}${location.search}`

    if (previousKey.current !== null) cache.set(previousKey.current, lastY.current)
    previousKey.current = key

    if (location.hash) {
      window.scrollTo(0, 0)
      return undefined
    }

    const saved = RESTORE_ROUTES.includes(location.pathname) ? cache.get(key) : undefined
    if (saved === undefined) {
      window.scrollTo(0, 0)
      return undefined
    }
    return restore(saved)
  }, [location])

  return null
}
