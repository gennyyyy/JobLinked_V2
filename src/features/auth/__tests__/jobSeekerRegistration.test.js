import { describe, it, expect } from 'vitest'
import { validate } from '../jobSeekerRegistration'

const MESSAGE = 'Use letters only — numbers and symbols are not allowed.'

function validForm(overrides = {}) {
  return {
    firstName: 'Juan',
    middleName: '',
    lastName: 'Cruz',
    suffix: '',
    birthdate: '1990-05-04',
    nationality: 'Filipino',
    mobileNumber: '9171234567',
    email: 'juan@example.com',
    password: 'password123!',
    confirmPassword: 'password123!',
    lot: '',
    block: '',
    streetAddress: 'Norzagaray-Santa Maria Road',
    subdivisionBuilding: '',
    barangayDistrict: 'Pulong Buhangin',
    cityMunicipality: 'Santa Maria',
    provinceState: 'Bulacan',
    postalCode: '3022',
    employmentStatus: 'Unemployed',
    field: '',
    skills: [],
    agree: true,
    confirmAccurate: true,
    ...overrides,
  }
}

describe('job-seeker registration validate()', () => {
  it('accepts the minimal valid form', () => {
    expect(validate(validForm())).toEqual({})
  })

  it('rejects digits in the first name', () => {
    expect(validate(validForm({ firstName: 'Juan123' })).firstName).toBe(MESSAGE)
  })

  it('rejects symbols in the last name', () => {
    expect(validate(validForm({ lastName: 'Cruz#' })).lastName).toBe(MESSAGE)
  })

  it('rejects digits in the middle name', () => {
    expect(validate(validForm({ middleName: 'Santos2' })).middleName).toBe(MESSAGE)
  })

  it('rejects symbols in the middle name', () => {
    expect(validate(validForm({ middleName: 'Sant@' })).middleName).toBe(MESSAGE)
  })

  it('rejects digits in the suffix', () => {
    expect(validate(validForm({ suffix: 'Jr2' })).suffix).toBe(MESSAGE)
  })

  it('rejects a period in the first name', () => {
    expect(validate(validForm({ firstName: 'J.R.' })).firstName).toBe(MESSAGE)
  })

  it('rejects a period in the last name', () => {
    expect(validate(validForm({ lastName: 'Cruz.' })).lastName).toBe(MESSAGE)
  })

  it('rejects whitespace-padded invalid input', () => {
    expect(validate(validForm({ firstName: ' Juan123 ' })).firstName).toBe(MESSAGE)
  })

  it('rejects a symbol in the suffix', () => {
    expect(validate(validForm({ suffix: 'Jr#' })).suffix).toBe(MESSAGE)
  })

  it('allows a period in the suffix', () => {
    expect(validate(validForm({ suffix: 'Jr.' })).suffix).toBeUndefined()
  })

  it('allows a period in the middle name', () => {
    expect(validate(validForm({ middleName: 'M.' })).middleName).toBeUndefined()
  })

  it('accepts blank optional names', () => {
    const errors = validate(validForm({ middleName: '', suffix: '' }))
    expect(errors.middleName).toBeUndefined()
    expect(errors.suffix).toBeUndefined()
  })

  it('keeps the required message for a blank first name', () => {
    expect(validate(validForm({ firstName: '  ' })).firstName).toBe('First name is required')
  })

  it('accepts hyphens, apostrophes, and accented letters', () => {
    expect(validate(validForm({ firstName: "Maria-Clara", lastName: "O'Brien" }))).toEqual({})
    expect(validate(validForm({ firstName: 'Jose', lastName: 'Ñúñez' }))).toEqual({})
  })
})
