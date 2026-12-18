import type { R } from './zod';
import { Requests } from '../../ai/src/index';
import { HttpError } from './errors';

/** Validates a request body. Field-level messages are for developers: a malformed body is a client bug. */
export function parse<T extends R.ZodType>(schema: T, data: unknown): R.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, 'invalid_input', `Invalid request: ${Requests.describeIssues(r.error)}`);
  return r.data;
}

/** For forms the user fills in (sign-up): the first message is shown to them as is, so write it for people. */
export function parseForm<T extends R.ZodType>(schema: T, data: unknown): R.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, 'invalid_input', r.error.issues[0]?.message ?? 'Check the form and try again.');
  return r.data;
}
