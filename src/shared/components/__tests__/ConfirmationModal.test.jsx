import { Input } from "../../../components/ui/input";
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import ConfirmationModal from '../ConfirmationModal'

describe('ConfirmationModal', () => {
  it('renders the message in an accessible dialog with default labels', () => {
    render(<ConfirmationModal message="Delete this item?" onConfirm={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByText('Delete this item?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).not.toHaveClass('bg-primary')
  })

  it('calls onConfirm when the confirm button is clicked', () => {
    const onConfirm = vi.fn()
    render(
      <ConfirmationModal
        message="Are you sure?"
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('calls onCancel when the cancel button is clicked', () => {
    const onCancel = vi.fn()
    render(<ConfirmationModal message="Are you sure?" onConfirm={vi.fn()} onCancel={onCancel} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('disables the confirm button when confirmDisabled is true, enabled by default', () => {
    const { rerender } = render(
      <ConfirmationModal message="x" confirmDisabled onConfirm={vi.fn()} onCancel={vi.fn()} />
    )
    // the confirm (non-ghost, last) button is disabled
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled()

    // re-render without the prop → enabled (Review Focus 5 pin)
    rerender(<ConfirmationModal message="x" onConfirm={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled()
  })

  it('renders any children between the message and the actions', () => {
    render(
      <ConfirmationModal message="Confirm" onConfirm={vi.fn()} onCancel={vi.fn()}>
        <Input aria-label="reason" />
      </ConfirmationModal>
    )
    expect(screen.getByLabelText('reason')).toBeInTheDocument()
  })
})
