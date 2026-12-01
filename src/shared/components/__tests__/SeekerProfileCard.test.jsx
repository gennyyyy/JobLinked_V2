import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../../services/seekers', () => ({
  listSeekerEducation: vi.fn(),
  listSeekerExperience: vi.fn(),
}))

vi.mock('../../services/documents', () => ({
  signedUrl: vi.fn(),
}))

import { listSeekerEducation, listSeekerExperience } from '../../services/seekers'
import { signedUrl } from '../../services/documents'
import SeekerProfileCard from '../SeekerProfileCard'

const applicant = {
  seeker: {
    id: 's1',
    full_name: 'juan dela cruz',
    email: 'juan@example.com',
    phone: '0917',
    barangay_district: 'santa maria',
    skills: ['welding'],
    employment_status: 'Unemployed',
    preferred_position: 'welder, driver',
    preferred_location: 'santa maria',
  },
}

describe('SeekerProfileCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders contact details and the fetched education/experience', async () => {
    listSeekerEducation.mockResolvedValue([
      { id: 'e1', level: 'college', school: 'sta maria', field: null, end_year: 2020 },
    ])
    listSeekerExperience.mockResolvedValue([
      { id: 'x1', position: 'Welder', company: 'Acme', start_date: '2019', end_date: null },
    ])
    render(<SeekerProfileCard applicant={applicant} />)

    expect(screen.getByText('juan@example.com')).toBeInTheDocument()
    expect(screen.getByText('welder, driver')).toBeInTheDocument()
    expect(await screen.findByText(/Sta Maria/)).toBeInTheDocument()
    expect(screen.getByText(/Welder . Acme/)).toBeInTheDocument()
  })

  it('opens the applicant resume from the profile card', async () => {
    listSeekerEducation.mockResolvedValue([])
    listSeekerExperience.mockResolvedValue([])
    signedUrl.mockResolvedValue('blob:cv')
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    render(
      <SeekerProfileCard
        applicant={{
          ...applicant,
          resume: { file_path: 'resumes/s1/cv.pdf', file_name: 'cv.pdf' },
        }}
      />,
    )

    const button = screen.getByRole('button', { name: /view resume/i })
    expect(button).toHaveTextContent('cv.pdf')
    fireEvent.click(button)

    await waitFor(() =>
      expect(signedUrl).toHaveBeenCalledWith('resumes', 'resumes/s1/cv.pdf'),
    )
    expect(open).toHaveBeenCalledWith('blob:cv', '_blank', 'noopener')
  })

  it('renders no resume button when the applicant has no resume', () => {
    listSeekerEducation.mockResolvedValue([])
    listSeekerExperience.mockResolvedValue([])
    render(<SeekerProfileCard applicant={applicant} />)

    expect(screen.queryByRole('button', { name: /view resume/i })).not.toBeInTheDocument()
  })

  it('wraps a long phone number inside its own contact card', () => {
    listSeekerEducation.mockResolvedValue([])
    listSeekerExperience.mockResolvedValue([])
    render(
      <SeekerProfileCard
        applicant={{ ...applicant, seeker: { ...applicant.seeker, phone: '+639084651249' } }}
      />,
    )

    const phone = screen.getByText('+639084651249')
    expect(phone).toHaveClass('break-all')
    expect(phone.closest('div')).toHaveClass('min-w-0')
  })

  it('falls back to empty credentials when the reads fail', async () => {
    listSeekerEducation.mockRejectedValue(new Error('nope'))
    listSeekerExperience.mockRejectedValue(new Error('nope'))
    render(<SeekerProfileCard applicant={applicant} />)

    expect(await screen.findByText('No education recorded.')).toBeInTheDocument()
    expect(screen.getByText('No work experience recorded.')).toBeInTheDocument()
    expect(screen.queryByText('Loading credentials…')).toBeNull()
  })
})
