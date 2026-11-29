// The API version reported by GET /health, read from backend/package.json.
// app/lib/version.ts and dist/lib/version.js are both two levels below backend/.
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export const API_VERSION: string = pkg.version;
