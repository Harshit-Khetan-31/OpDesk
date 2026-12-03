// validate({ params?, query?, body? }) checks the request with zod and stores the parsed, typed values in
// req.valid. Failures become 400 `invalid` with `fields` ({ "phone": "…" }, nested paths joined with ".").
// Express 5 makes req.query a read-only getter, so parsed values go to req.valid instead of replacing it.
//
//   const Body = z.object({ fullName: z.string().min(2) });
//   router.post('/patients', validate({ body: Body }), async (req, res) => {
//     const body = validated<typeof Body>(req, 'body');   // typed as z.infer<typeof Body>
//   });
import type { RequestHandler, Request } from 'express';
import type { z } from 'zod';
import { AppError } from '../lib/errors.js';

type Part = 'params' | 'query' | 'body';
export type Schemas = Partial<Record<Part, z.ZodType>>;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      valid?: Partial<Record<Part, unknown>>;
    }
  }
}

export function validate(schemas: Schemas): RequestHandler {
  return (req, _res, next) => {
    const fields: Record<string, string> = {};
    const valid: Partial<Record<Part, unknown>> = {};
    for (const part of ['params', 'query', 'body'] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      // A missing JSON body is undefined in Express 5; validate it as {} so "required" messages appear per field.
      const input = part === 'body' ? (req.body ?? {}) : req[part];
      const result = schema.safeParse(input);
      if (result.success) {
        valid[part] = result.data;
        continue;
      }
      for (const issue of result.error.issues) {
        const key = issue.path.map(String).join('.') || part;
        fields[key] ??= issue.message; // first problem per field is enough for a form
      }
    }
    if (Object.keys(fields).length > 0) {
      next(new AppError(400, 'invalid', 'Check the highlighted fields.', fields));
      return;
    }
    req.valid = valid;
    next();
  };
}

/** The parsed value of one request part, typed from its schema. Throws if validate() did not run for it. */
export function validated<S extends z.ZodType>(req: Request, part: Part): z.infer<S> {
  if (!req.valid || !(part in req.valid)) throw new Error(`validated(): no ${part} schema on this route`);
  return req.valid[part] as z.infer<S>;
}
