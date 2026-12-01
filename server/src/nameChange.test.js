import { describe, expect, it } from 'vitest';
import { nameFieldError } from './nameChange.js';

// String-only person names: mirrors the client's nameError (src/shared/utils/names.js)
// with a server message that names the field. Only characters are policed here —
// required/optional emptiness is the caller's business.
describe('nameFieldError', () => {
  it('accepts letters (Unicode), spaces, hyphens, and apostrophes', () => {
    for (const v of ['Ana', 'Ana Maria', "O'Brien", 'Dela-Cruz', 'Ñoño', '  Ana  ']) {
      expect(nameFieldError('first_name', v)).toBeNull();
    }
  });

  it('absent and blank values are not errors', () => {
    expect(nameFieldError('first_name', undefined)).toBeNull();
    expect(nameFieldError('first_name', null)).toBeNull();
    expect(nameFieldError('first_name', '')).toBeNull();
    expect(nameFieldError('first_name', '   ')).toBeNull();
  });

  it('rejects non-string values with the field message', () => {
    expect(nameFieldError('first_name', 123)).toBe(
      'first_name may contain only letters, spaces, hyphens, and apostrophes.',
    );
    expect(nameFieldError('middle_name', 123)).toBe(
      'middle_name may contain only letters, spaces, hyphens, and apostrophes. Periods are allowed in this field.',
    );
    for (const v of [true, {}, []]) {
      expect(nameFieldError('last_name', v)).toBe(
        'last_name may contain only letters, spaces, hyphens, and apostrophes.',
      );
    }
  });

  it('rejects digits and symbols with the field-prefixed message', () => {
    expect(nameFieldError('first_name', 'ana1')).toBe(
      'first_name may contain only letters, spaces, hyphens, and apostrophes.',
    );
    expect(nameFieldError('last_name', 'cruz@')).toBe(
      'last_name may contain only letters, spaces, hyphens, and apostrophes.',
    );
  });

  it('allows periods in middle_name, suffix, and full_name', () => {
    expect(nameFieldError('middle_name', 'M.')).toBeNull();
    expect(nameFieldError('suffix', 'Jr.')).toBeNull();
    expect(nameFieldError('full_name', 'Juan Dela Cruz Jr.')).toBeNull();
  });

  it('still rejects other symbols in period fields', () => {
    expect(nameFieldError('suffix', 'Jr.1')).toBe(
      'suffix may contain only letters, spaces, hyphens, and apostrophes. Periods are allowed in this field.',
    );
    expect(nameFieldError('full_name', 'juan123')).toBe(
      'full_name may contain only letters, spaces, hyphens, and apostrophes. Periods are allowed in this field.',
    );
  });

  it('rejects a period in fields that do not allow one', () => {
    expect(nameFieldError('first_name', 'J.')).toBe(
      'first_name may contain only letters, spaces, hyphens, and apostrophes.',
    );
    expect(nameFieldError('last_name', 'Cruz Jr.')).toBe(
      'last_name may contain only letters, spaces, hyphens, and apostrophes.',
    );
  });
});
