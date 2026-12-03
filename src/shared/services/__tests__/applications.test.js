
import { vi } from 'vitest'
import { mockApi } from '../../../test/api-helper'

vi.mock('../../../shared/lib/api', () => ({ api: mockApi(), clearApiCache: vi.fn() }))

import { api } from '../../../shared/lib/api'
import { applyToJob, updateApplicationStatus, listBySeeker } from '../applications'

describe('applyToJob', () => {
  it('applies with the job id only — no resume field', async () => {
    api.post.mockResolvedValue({ id: 'a1', job_id: 'j1', status: 'Pending' })
    const result = await applyToJob('j1', 's1')
    expect(result.id).toBe('a1')
    expect(result.status).toBe('Pending')
    expect(api.post).toHaveBeenCalledWith('applications', { job_id: 'j1' })
  })
})

describe('updateApplicationStatus', () => {
  it('updates status via api.post', async () => {
    api.post.mockResolvedValue({ id: 'a1', status: 'Accepted' })
    const result = await updateApplicationStatus('a1', 'Accepted')
    expect(result.status).toBe('Accepted')
    expect(api.post).toHaveBeenCalledWith('applications/a1/status', expect.objectContaining({ status: 'Accepted' }))
  })

  it('passes optional fields', async () => {
    api.post.mockResolvedValue({ id: 'a1', status: 'Interview' })
    await updateApplicationStatus('a1', 'Interview', { remarks: 'Good', interviewAt: '2025-01-01' })
    expect(api.post).toHaveBeenCalledWith('applications/a1/status', expect.objectContaining({ status: 'Interview', remarks: 'Good' }))
  })

  // BH-20 regression: the server treats an absent key as "leave untouched"
  // and a present null as "clear". A bare status call must not carry the
  // optional keys at all, or it wipes the employer's notes and interview.
  it('sends only the status when no patch is given', async () => {
    api.post.mockResolvedValue({ id: 'a1', status: 'Terminated' })
    await updateApplicationStatus('a1', 'Terminated')
    expect(api.post).toHaveBeenCalledWith('applications/a1/status', { status: 'Terminated' })
    const payload = api.post.mock.calls[0][1]
    for (const key of ['remarks', 'employerNotes', 'interviewAt', 'interviewInstructions']) {
      expect(payload).not.toHaveProperty(key)
    }
  })

  it('forwards exactly the keys the caller provides, nulls included', async () => {
    api.post.mockResolvedValue({ id: 'a1', status: 'Interview' })
    const patch = {
      interviewAt: '2026-12-05T14:00:00+08:00',
      interviewInstructions: 'Room 2',
      employerNotes: null,
    }
    await updateApplicationStatus('a1', 'Interview', patch)
    expect(api.post).toHaveBeenCalledWith('applications/a1/status', { status: 'Interview', ...patch })
  })
})

describe('listBySeeker', () => {
  it('fetches my applications', async () => {
    api.get.mockResolvedValue([{ id: 'a1', job: { title: 'Dev' } }])
    const result = await listBySeeker('s1')
    expect(result).toHaveLength(1)
    expect(api.get).toHaveBeenCalledWith('applications/mine')
  })
})
