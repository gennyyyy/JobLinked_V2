import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

let mockUser = { id: 'a1', role: 'super-admin', full_name: 'peso admin', email: 'admin@example.com', permissions: null }

vi.mock('../../../shared/hooks/useAuth', () => ({
  default: () => ({ user: mockUser }),
}))
vi.mock('../../../shared/services/legal', () => ({
  getLegal: vi.fn(),
  updateLegal: vi.fn(),
}))

import { getLegal } from '../../../shared/services/legal'
import Settings from '../Settings'

const renderPage = () => render(<MemoryRouter><Settings /></MemoryRouter>)

beforeEach(() => {
  vi.clearAllMocks()
  mockUser = { id: 'a1', role: 'super-admin', full_name: 'peso admin', email: 'admin@example.com', permissions: null }
  getLegal.mockImplementation((key) => Promise.resolve(key === 'privacy' ? 'Privacy body' : 'Terms body'))
})

describe('super-admin Settings', () => {
  // BH-26/D3: the employment-type and education-level editors wrote reference
  // rows nothing read, so the page only owns the legal documents now.
  it('renders the legal documents and no dead reference-data editors', async () => {
    renderPage()

    expect(await screen.findByDisplayValue('Privacy body')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Terms body')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Legal documents' })).toBeInTheDocument()
    expect(screen.getByText('Privacy notice')).toBeInTheDocument()
    expect(screen.getByText('Terms of use')).toBeInTheDocument()

    expect(screen.queryByRole('heading', { name: 'Reference data' })).toBeNull()
    expect(screen.queryByText('Employment types')).toBeNull()
    expect(screen.queryByText('Education levels')).toBeNull()
    expect(screen.queryByRole('button', { name: /^add /i })).toBeNull()
    expect(screen.queryByRole('button', { name: /remove /i })).toBeNull()
    expect(screen.queryByText('Account overview')).toBeNull()
  })

  it('renders a single page heading', async () => {
    renderPage()
    await screen.findByDisplayValue('Privacy body')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.queryByRole('heading', { name: 'Account & preferences' })).toBeNull()
  })

  it('no longer shows a Security section', async () => {
    renderPage()
    await screen.findByDisplayValue('Privacy body')
    expect(screen.queryByRole('heading', { name: 'Security' })).toBeNull()
    expect(screen.queryByRole('button', { name: /sign out all devices/i })).toBeNull()
  })

  it('shows a permission notice and disables legal editing for tagged admins', async () => {
    mockUser = { id: 'a2', role: 'super-admin', full_name: 'tagged', email: 'tagged@example.com', permissions: [] }
    renderPage()
    expect(await screen.findByText(/You don't have permission to manage system settings\./)).toBeInTheDocument()
    expect(await screen.findByDisplayValue('Privacy body')).toBeDisabled()
    expect(screen.getByDisplayValue('Terms body')).toBeDisabled()
  })
})
