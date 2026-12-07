// CSV output for the analytics export (contracts/API.md "Analytics": CSV rules).
//   - separator `,`, line end CRLF (RFC 4180)
//   - a cell that contains `,` `"` or a line break is wrapped in double quotes and inner quotes are doubled
//   - a TEXT cell that starts with = + - @ (or a tab / carriage return) gets a single quote in front, so that
//     Excel / Sheets show it as text instead of running it as a formula ("CSV injection")
// Rows are written one at a time to the response and the writer waits for `drain` when the socket buffer is
// full, so the whole file is never built as one string.
import type { Writable } from 'node:stream';

export type CsvValue = string | number | null;

const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;

export function csvCell(value: CsvValue): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const text = FORMULA_START.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export const csvLine = (cells: readonly CsvValue[]): string => `${cells.map(csvCell).join(',')}\r\n`;

/** Resolves when `res` can take more data, or when the client went away (so we never wait forever). */
function drained(res: Writable): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      resolve();
    };
    res.once('drain', done);
    res.once('close', done);
  });
}

/** Header row, then each row as it is produced; ends the response. */
export async function writeCsv(res: Writable, header: readonly string[], rows: Iterable<readonly CsvValue[]>): Promise<void> {
  const lines = (function* () {
    yield csvLine(header);
    for (const row of rows) yield csvLine(row);
  })();
  for (const line of lines) {
    if (res.destroyed) return;
    if (!res.write(line)) await drained(res);
  }
  res.end();
}
