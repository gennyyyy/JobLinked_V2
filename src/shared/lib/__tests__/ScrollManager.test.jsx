import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Route, Routes, useNavigate } from 'react-router-dom'
import StaticUrlRouter from '../StaticUrlRouter'
import ScrollManager from '../ScrollManager'

// jsdom has no layout, so scroll is simulated: scrollTo is spied on (it is not
// implemented in jsdom) and scrollY is defined per scenario. A mocked scrollTo
// does not move scrollY, so a restore that cannot "stick" leaves its retry
// timer running — unmount (RTL cleanup) clears it between tests.
function setScrollY(value) {
  Object.defineProperty(window, 'scrollY', { configurable: true, value })
}

function Go({ to, children }) {
  const navigate = useNavigate()
  return <button onClick={() => navigate(to)}>{children}</button>
}

function List() {
  return (
    <div>
      <h1>List</h1>
      <Go to="/job-seeker/jobs/42">Open job 42</Go>
      <Go to="/job-seeker/jobs#results">Jump to results</Go>
    </div>
  )
}

function Detail() {
  return (
    <div>
      <h1>Detail</h1>
      <Go to="/job-seeker/jobs">Back to list</Go>
    </div>
  )
}

function renderApp(entry) {
  return render(
    <StaticUrlRouter entry={entry}>
      <ScrollManager />
      <Routes>
        <Route path="/job-seeker/jobs" element={<List />} />
        <Route path="/job-seeker/jobs/:jobId" element={<Detail />} />
      </Routes>
    </StaticUrlRouter>,
  )
}

describe('ScrollManager', () => {
  let scrollTo

  beforeEach(() => {
    window.history.replaceState(null, '', '/')
    scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('restores the saved position when a list route is re-entered', () => {
    setScrollY(800)
    renderApp('/job-seeker/jobs')
    // The reader's offset is observed while they browse, before they click.
    fireEvent.scroll(window)

    // The route swap can shrink the page and clamp scrollY to 0 before the
    // location effect runs; the restore must use the observed offset.
    setScrollY(0)
    fireEvent.click(screen.getByRole('button', { name: 'Open job 42' }))
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0)

    fireEvent.click(screen.getByRole('button', { name: 'Back to list' }))
    expect(scrollTo).toHaveBeenLastCalledWith(0, 800)
  })

  it('opens a job detail at the top even when that job was viewed before', () => {
    setScrollY(800)
    renderApp('/job-seeker/jobs')

    fireEvent.click(screen.getByRole('button', { name: 'Open job 42' }))
    setScrollY(500)
    fireEvent.click(screen.getByRole('button', { name: 'Back to list' }))
    expect(scrollTo).toHaveBeenLastCalledWith(0, 800)

    const mark = scrollTo.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Open job 42' }))

    const thisNavigation = scrollTo.mock.calls.slice(mark)
    expect(thisNavigation.at(-1)).toEqual([0, 0])
    expect(thisNavigation).not.toContainEqual([0, 500])
  })

  it('does not restore when the target location has a hash', () => {
    setScrollY(350)
    renderApp('/job-seeker/jobs')

    fireEvent.click(screen.getByRole('button', { name: 'Open job 42' }))
    fireEvent.click(screen.getByRole('button', { name: 'Back to list' }))
    expect(scrollTo).toHaveBeenLastCalledWith(0, 350)

    const mark = scrollTo.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Jump to results' }))

    expect(scrollTo.mock.calls.slice(mark)).toEqual([[0, 0]])
  })
})
