// A spreadsheet runs a cell that starts with one of these as a formula.
const FORMULA_START = /^[=+\-@\t\r]/

export function toCsv(rows: Array<Array<string | number>>): string {
  return rows.map((row) => row.map((value) => {
    const text = typeof value === 'string' && FORMULA_START.test(value) ? `'${value}` : String(value)
    return `"${text.replace(/"/g, '""')}"`
  }).join(',')).join('\r\n')
}

/** Removes the guard added by toCsv, so an exported file imports unchanged. */
export const stripFormulaGuard = (value: string) => value.replace(/^'(?=[=+\-@\t\r])/, '')

/** Splits CSV text into rows of trimmed cells. A quoted cell may span lines. */
export function parseCsv(contents: string): string[][] {
  const text = contents.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  const endCell = () => { row.push(value.trim()); value = '' }
  const endRow = () => {
    endCell()
    if (row.some(Boolean)) rows.push(row)
    row = []
  }
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (quoted) {
      if (character !== '"') value += character
      else if (text[index + 1] === '"') { value += '"'; index += 1 }
      else quoted = false
    } else if (character === '"' && !value.trim()) {
      // Only a quote that opens a cell starts quoting; 5" pipe stays literal.
      value = ''
      quoted = true
    } else if (character === ',') endCell()
    else if (character === '\n') endRow()
    else if (character !== '\r') value += character
  }
  if (quoted) throw new Error('The CSV file has a quote that is never closed. Fix the file and import it again.')
  endRow()
  return rows
}
