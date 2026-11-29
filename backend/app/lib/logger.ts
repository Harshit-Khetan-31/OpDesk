// Shared pino logger. Personal data is redacted (CLAUDE.md rule 11): never log phones, emails,
// passwords, cookies or auth headers.
import { pino } from 'pino';
import { env } from '../config/env.js';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.NODE_ENV === 'production' ? 'info' : 'debug',
  redact: {
    paths: [
      'req.headers.cookie',
      'req.headers.authorization',
      'res.headers["set-cookie"]',
      '*.password',
      '*.phone',
      '*.email',
    ],
    censor: '[redacted]',
  },
});
