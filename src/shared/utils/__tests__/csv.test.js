import { describe, it, expect } from 'vitest'
import { toCSV } from '../csv'

describe('toCSV', () => {
  it('quotes plain cells and joins rows with newlines', () => {
    expect(toCSV([['a', 'b'], ['c', 'd']])).toBe('"a","b"\n"c","d"')
  })

  it('prefixes formula-leading characters with an apostrophe', () => {
    expect(toCSV([['=cmd']])).toBe(`"'=cmd"`)
    expect(toCSV([['+1']])).toBe(`"'+1"`)
    expect(toCSV([['-x']])).toBe(`"'-x"`)
    expect(toCSV([['@x']])).toBe(`"'@x"`)
    expect(toCSV([['\tcmd']])).toBe(`"'\tcmd"`)
    expect(toCSV([['\rcmd']])).toBe(`"'\rcmd"`)
  })

  it('skips leading spaces before the formula check', () => {
    expect(toCSV([[' +1']])).toBe(`"' +1"`)
    expect(toCSV([['  =cmd']])).toBe(`"'  =cmd"`)
  })

  it('doubles embedded double quotes', () => {
    expect(toCSV([['a"b']])).toBe('"a""b"')
    expect(toCSV([['=HYPERLINK("x")']])).toBe(`"'=HYPERLINK(""x"")"`)
  })

  it('renders empty and undefined cells as empty quoted strings', () => {
    expect(toCSV([['']])).toBe('""')
    expect(toCSV([[undefined]])).toBe('""')
  })

  it('stringifies numbers and booleans', () => {
    expect(toCSV([[1, true, false]])).toBe('"1","true","false"')
  })

  it('does not add a BOM', () => {
    expect(toCSV([['a']])[0]).toBe('"')
  })
})
