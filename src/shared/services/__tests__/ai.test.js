import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../lib/api', () => ({ api: { get: vi.fn(), post: vi.fn(), del: vi.fn() } }))

import { api } from '../../lib/api'
import { askHelp } from '../ai'

describe('askHelp', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.post.mockResolvedValue({ reply: 'ok' })
  })

  it('clamps message content to the 1000-char server contract before POSTing', async () => {
    const long = 'x'.repeat(1200)
    const history = [
      { role: 'user', content: 'How do I track an application?' },
      { role: 'assistant', content: long },
    ]

    await askHelp(history)

    expect(api.post).toHaveBeenCalledTimes(1)
    const [path, body] = api.post.mock.calls[0]
    expect(path).toBe('ai/help')
    expect(body.messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    for (const m of body.messages) {
      expect(m.content.length).toBeLessThanOrEqual(1000)
      expect(m.content.trim().length).toBeGreaterThan(0)
    }
    expect(body.messages[0].content).toBe('How do I track an application?')
    expect(body.messages[1].content).toBe(long.slice(0, 1000))
    // Original transcript must not be mutated.
    expect(history[1].content).toBe(long)
  })
})
