// Shared browser CSV encoder, mirroring server/src/routes/reports.js toCSV:
// RFC 4180 quote-doubling plus the Excel formula-injection prefix (a cell
// starting with =, +, -, @, tab, or CR is marked as text with an apostrophe).
// Callers that want a BOM keep prepending '\uFEFF' themselves.
export function toCSV(rows) {
  return rows
    .map((row) => row
      .map((cell) => {
        let value = cell == null ? '' : String(cell)
        const leadingSpaces = value.match(/^ */)[0]
        if (/^[=+\-@\t\r]/.test(value.slice(leadingSpaces.length))) value = `'${value}`
        return `"${value.replace(/"/g, '""')}"`
      })
      .join(','))
    .join('\n')
}
