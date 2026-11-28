import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  MATCHING_NAME,
  MATCH_RUNNING,
  MATCH_BUTTON_BUSY,
  MATCH_UNAVAILABLE_TITLE,
  MATCH_UNAVAILABLE_BODY,
  MATCH_RETRY,
  MATCH_SHOW_ALL,
  MATCH_LOGIN_REQUIRED,
  MATCH_SEEKER_ONLY,
  MATCHING_NOTICE,
  DIALOG_AI_NOTICE,
  matchDoneLabel,
} from '../matching'

const SRC = join(globalThis.process.cwd(), 'src')

// Retired wording (2026-11-20 terminology decision): the product is
// "skills-based matching" and AI is only the optional re-ranker.
// 'AI matching is unavailable' left this list on 2026-11-29: the approved
// AI-down empty state uses it as the title.
const RETIRED = [
  'Standard matching · no AI',
  'AI ranking active',
  'It is not AI',
  'AI-assisted ranking active',
  'AI assistance is unavailable — showing skills-based ranking.',
]
// 'AI job matching' is no longer retired: the approved login and seeker-only
// copy (2026-11-29) uses that exact phrase.

function sourceFiles(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__') continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) sourceFiles(path, files)
    else if (/\.jsx?$/.test(entry.name)) files.push(path)
  }
  return files
}

describe('skills-based matching copy', () => {
  it('exports the canonical strings verbatim', () => {
    expect(MATCHING_NAME).toBe('Skills-based matching')
    expect(MATCH_RUNNING).toBe('Matching your preferences…')
    expect(MATCH_BUTTON_BUSY).toBe('Matching…')
    expect(MATCH_UNAVAILABLE_TITLE).toBe('AI matching is unavailable')
    expect(MATCH_UNAVAILABLE_BODY).toBe(
      'AI assistance is unavailable right now. Retry, or show all jobs without AI matching.',
    )
    expect(MATCH_RETRY).toBe('Retry')
    expect(MATCH_SHOW_ALL).toBe('Show all jobs')
    expect(MATCH_LOGIN_REQUIRED).toBe('Log in to use AI job matching.')
    expect(MATCH_SEEKER_ONLY).toBe('AI job matching is available to job-seeker accounts.')
    expect(MATCHING_NOTICE).toBe(
      'Ranked by exact skill matches, barangay, preferred position, and recency. When available, AI re-ranks the top results and writes the reasons. It is not a hiring score or a guarantee.',
    )
    expect(DIALOG_AI_NOTICE).toBe(
      'Your request may be processed by an AI provider to re-rank vacancies. Never include personal details; nothing about your profile is sent.',
    )
  })

  it('names the completed ranking with its job count', () => {
    expect(matchDoneLabel(1)).toBe('AI matching complete — ranked 1 job.')
    expect(matchDoneLabel(15)).toBe('AI matching complete — ranked 15 jobs.')
  })

  it('leaves no retired wording anywhere in src', () => {
    const files = sourceFiles(SRC)
    expect(files.length).toBeGreaterThan(20)

    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      for (const retired of RETIRED) {
        expect(source.includes(retired), `${file} still contains "${retired}"`).toBe(false)
      }
    }
  })
})
