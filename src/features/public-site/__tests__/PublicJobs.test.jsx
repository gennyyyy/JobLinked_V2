import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import PublicJobs from '../PublicJobs'

vi.mock('@/shared/hooks/useAuth', () => ({
  default: () => ({ user: null, loading: false }),
}))

// The browser itself is covered by JobsBrowser.test.jsx; here we pin what the
// public page hands it. It owns its URL state, so the mock asserts it receives
// no seed props and can read the keyword/location params itself.
vi.mock('@/shared/components/JobsBrowser', async () => {
  const { useLocation } = await import('react-router-dom')
  function MockJobsBrowser({ jobHref }) {
    const location = useLocation()
    return (
      <div>
        <p data-testid="browse-url">{`${location.pathname}${location.search}`}</p>
        <a href={jobHref('job-9')}>Open job</a>
      </div>
    )
  }
  return { default: MockJobsBrowser }
})

function renderPage(path = '/jobs') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <PublicJobs />
    </MemoryRouter>,
  )
}

describe('PublicJobs', () => {
  it('renders the public browser job href', () => {
    renderPage()

    expect(screen.getByRole('link', { name: 'Open job' })).toHaveAttribute('href', '/jobs/job-9')
  })

  it('leaves the incoming keyword and location params in the URL for the browser to read', () => {
    const { unmount } = renderPage('/jobs?keyword=nurse&location=Guyong')

    expect(screen.getByTestId('browse-url').textContent).toBe('/jobs?keyword=nurse&location=Guyong')

    unmount()
    renderPage()

    expect(screen.getByTestId('browse-url').textContent).toBe('/jobs')
  })
})
