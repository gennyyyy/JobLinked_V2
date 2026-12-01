import { describe, it, expect } from 'vitest'
import { validate } from '../employerRegistration'

const MESSAGE = 'Use letters only — numbers and symbols are not allowed.'

function validForm(overrides = {}) {
  return {
    companyName: 'Acme Trading',
    industry: 'Retail',
    streetAddress: '12 Market Street',
    barangayDistrict: 'Poblacion',
    cityMunicipality: 'Santa Maria',
    provinceState: 'Bulacan',
    contactNumber: '9171234567',
    companyEmail: 'hr@acme.example',
    repFirstName: 'Ana',
    repMiddleName: '',
    repLastName: 'Reyes',
    repSuffix: '',
    repPosition: 'HR Manager',
    repEmail: 'ana@acme.example',
    repMobile: '9171234567',
    password: 'password123!',
    confirmPassword: 'password123!',
    agree: true,
    confirmAccurate: true,
    ...overrides,
  }
}

describe('employer registration validate()', () => {
  it('accepts the minimal valid form', () => {
    expect(validate(validForm())).toEqual({})
  })

  it('rejects digits in the representative first name', () => {
    expect(validate(validForm({ repFirstName: 'Ana123' })).repFirstName).toBe(MESSAGE)
  })

  it('rejects symbols in the representative last name', () => {
    expect(validate(validForm({ repLastName: 'Reyes#' })).repLastName).toBe(MESSAGE)
  })

  it('rejects digits in the representative middle name', () => {
    expect(validate(validForm({ repMiddleName: 'Santos2' })).repMiddleName).toBe(MESSAGE)
  })

  it('rejects symbols in the representative middle name', () => {
    expect(validate(validForm({ repMiddleName: 'Sant@' })).repMiddleName).toBe(MESSAGE)
  })

  it('rejects digits in the representative suffix', () => {
    expect(validate(validForm({ repSuffix: 'Jr2' })).repSuffix).toBe(MESSAGE)
  })

  it('rejects a period in the representative first name', () => {
    expect(validate(validForm({ repFirstName: 'J.R.' })).repFirstName).toBe(MESSAGE)
  })

  it('rejects a period in the representative last name', () => {
    expect(validate(validForm({ repLastName: 'Reyes.' })).repLastName).toBe(MESSAGE)
  })

  it('rejects whitespace-padded invalid input', () => {
    expect(validate(validForm({ repFirstName: ' Ana123 ' })).repFirstName).toBe(MESSAGE)
  })

  it('rejects a symbol in the representative suffix', () => {
    expect(validate(validForm({ repSuffix: 'Jr#' })).repSuffix).toBe(MESSAGE)
  })

  it('allows a period in the representative suffix', () => {
    expect(validate(validForm({ repSuffix: 'Jr.' })).repSuffix).toBeUndefined()
  })

  it('allows a period in the representative middle name', () => {
    expect(validate(validForm({ repMiddleName: 'M.' })).repMiddleName).toBeUndefined()
  })

  it('accepts blank optional names', () => {
    const errors = validate(validForm({ repMiddleName: '', repSuffix: '' }))
    expect(errors.repMiddleName).toBeUndefined()
    expect(errors.repSuffix).toBeUndefined()
  })

  it('keeps the required message for a blank representative first name', () => {
    expect(validate(validForm({ repFirstName: '  ' })).repFirstName).toBe('First name is required')
  })

  it('accepts hyphens, apostrophes, and accented letters', () => {
    expect(validate(validForm({ repFirstName: 'Maria-Clara', repLastName: "O'Brien" }))).toEqual({})
    expect(validate(validForm({ repFirstName: 'Jose', repLastName: 'Ñúñez' }))).toEqual({})
  })
})
