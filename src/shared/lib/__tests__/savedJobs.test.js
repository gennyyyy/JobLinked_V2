import { describe, it, expect, beforeEach, vi } from 'vitest'
import { getSavedJobIds, isJobSaved, toggleSavedJob, subscribeSavedJobs } from '../savedJobs'

// One key per account (BH-27): the legacy device key is migrated once.
const LEGACY_KEY = 'joblinked.savedJobs'
const keyFor = (userId) => `joblinked.savedJobs.${userId}`

describe('saved jobs store', () => {
  beforeEach(() => window.localStorage.clear())

  it('starts empty for a signed-in user', () => {
    expect(getSavedJobIds('user-1')).toEqual([])
  })

  it('adds and removes an id in the user key', () => {
    expect(toggleSavedJob('job-1', 'user-1')).toEqual(['job-1'])
    expect(isJobSaved('job-1', 'user-1')).toBe(true)
    expect(JSON.parse(window.localStorage.getItem(keyFor('user-1')))).toEqual(['job-1'])
    expect(toggleSavedJob('job-1', 'user-1')).toEqual([])
    expect(isJobSaved('job-1', 'user-1')).toBe(false)
    expect(JSON.parse(window.localStorage.getItem(keyFor('user-1')))).toEqual([])
  })

  it('keeps two accounts on one device separate', () => {
    toggleSavedJob('job-1', 'user-1')
    expect(toggleSavedJob('job-2', 'user-2')).toEqual(['job-2'])

    expect(getSavedJobIds('user-1')).toEqual(['job-1'])
    expect(getSavedJobIds('user-2')).toEqual(['job-2'])
    expect(isJobSaved('job-1', 'user-2')).toBe(false)
    expect(isJobSaved('job-2', 'user-1')).toBe(false)
  })

  it('returns empty and ignores writes without a user', () => {
    expect(getSavedJobIds()).toEqual([])
    expect(getSavedJobIds(null)).toEqual([])
    expect(toggleSavedJob('job-1')).toEqual([])
    expect(toggleSavedJob('job-1', undefined)).toEqual([])
    expect(window.localStorage.length).toBe(0)
  })

  it('migrates the legacy device key to the current user once, then removes it', () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify(['job-1', 'job-2']))

    expect(getSavedJobIds('user-1')).toEqual(['job-1', 'job-2'])
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull()
    expect(JSON.parse(window.localStorage.getItem(keyFor('user-1')))).toEqual(['job-1', 'job-2'])

    // The legacy list now belongs to the first account that read it, never the next.
    expect(getSavedJobIds('user-2')).toEqual([])
  })

  it('migrates the legacy key on toggle too, so a signed-in save keeps the old list', () => {
    window.localStorage.setItem(LEGACY_KEY, JSON.stringify(['job-1']))

    expect(toggleSavedJob('job-2', 'user-1')).toEqual(['job-1', 'job-2'])
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull()
  })

  it('notifies subscribers on change', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeSavedJobs(listener)
    toggleSavedJob('job-2', 'user-1')
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    toggleSavedJob('job-3', 'user-1')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
