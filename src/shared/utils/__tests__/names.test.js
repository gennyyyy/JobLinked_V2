import { describe, expect, it } from 'vitest';
import { nameChangeAvailableAt, nameChangeLockHelp, nameError, sanitizeName } from '../names';

const NOW = new Date('2026-11-26T00:00:00.000Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString();

describe('name change cooldown', () => {
  it('is free when the name was never changed', () => {
    expect(nameChangeAvailableAt(null, NOW)).toBeNull();
    expect(nameChangeLockHelp(undefined, NOW)).toBeNull();
  });

  it('locks for 30 days after a change', () => {
    expect(nameChangeAvailableAt(daysAgo(10), NOW)).not.toBeNull();
    expect(nameChangeLockHelp(daysAgo(10), NOW)).toMatch(/^You can change your name again on /);
  });

  it('releases at the 30-day boundary', () => {
    expect(nameChangeAvailableAt(daysAgo(30), NOW)).toBeNull();
    expect(nameChangeAvailableAt(daysAgo(31), NOW)).toBeNull();
  });
});

describe('nameError', () => {
  it('rejects digits and symbols', () => {
    expect(nameError('Juan123')).toBe('Use letters only — numbers and symbols are not allowed.');
    expect(nameError('Ju@n')).toBe('Use letters only — numbers and symbols are not allowed.');
    expect(nameError('Juan#')).toBe('Use letters only — numbers and symbols are not allowed.');
  });
  it('accepts letters, spaces, hyphens, apostrophes, accented letters', () => {
    expect(nameError('Dela Cruz')).toBeNull();
    expect(nameError("O'Brien")).toBeNull();
    expect(nameError('Santos-Del Rosario')).toBeNull();
    expect(nameError('Muñoz')).toBeNull();
  });
  it('allows periods only in middle/suffix fields', () => {
    expect(nameError('Jr.', true)).toBeNull();
    expect(nameError('M.', true)).toBeNull();
    expect(nameError('Jr.')).not.toBeNull();
    expect(nameError('Jr2', true)).not.toBeNull();
  });
  it('trims, rejects whitespace tricks, passes blanks through', () => {
    expect(nameError('  Juan  ')).toBeNull();
    expect(nameError('Juan\t123')).not.toBeNull();
    expect(nameError('')).toBeNull();
    expect(nameError('   ')).toBeNull();
    expect(nameError(null)).toBeNull();
  });
});

describe('sanitizeName', () => {
  it('removes digits and symbols as they are typed', () => {
    expect(sanitizeName('Juan123')).toBe('Juan');
    expect(sanitizeName('Ju@n#')).toBe('Jun');
  });
  it('keeps letters, spaces, hyphens, apostrophes, accented letters', () => {
    expect(sanitizeName('Dela Cruz')).toBe('Dela Cruz');
    expect(sanitizeName("O'Brien")).toBe("O'Brien");
    expect(sanitizeName('Santos-Del Rosario')).toBe('Santos-Del Rosario');
    expect(sanitizeName('Muñoz')).toBe('Muñoz');
    expect(sanitizeName('  Juan  ')).toBe('  Juan  ');
  });
  it('strips periods unless the field allows them', () => {
    expect(sanitizeName('Jr.')).toBe('Jr');
    expect(sanitizeName('Jr.', true)).toBe('Jr.');
  });
  it('passes blanks through as empty strings', () => {
    expect(sanitizeName(null)).toBe('');
    expect(sanitizeName(undefined)).toBe('');
    expect(sanitizeName(123)).toBe('');
  });
});
