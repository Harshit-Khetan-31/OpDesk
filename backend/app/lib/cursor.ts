// Opaque keyset cursors: base64url JSON of the last row's sort key. The client only echoes them back.
import { AppError } from './errors.js';

export const badCursor = () => new AppError(400, 'invalid', 'Check the highlighted fields.', { cursor: 'Not a valid cursor' });

export const encodeCursor = (v: Record<string, string>) => Buffer.from(JSON.stringify(v)).toString('base64url');

/** Decodes `cursor` into exactly the string `keys`, or throws 400 `invalid` (fields.cursor). `undefined` → null. */
export function decodeCursor<K extends string>(cursor: string | undefined, keys: readonly K[]): Record<K, string> | null {
  if (cursor === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw badCursor();
  }
  if (typeof parsed !== 'object' || parsed === null) throw badCursor();
  const out = {} as Record<K, string>;
  for (const k of keys) {
    const v = (parsed as Record<string, unknown>)[k];
    if (typeof v !== 'string' || v.length === 0 || v.length > 64) throw badCursor();
    out[k] = v;
  }
  return out;
}
