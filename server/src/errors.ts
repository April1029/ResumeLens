import type { ErrorRequestHandler, Request, Response } from 'express';
import { InputError, ModelError } from '../../ai/src/index';

export type ErrorCode = 'invalid_input' | 'model_error' | 'model_output_invalid' | 'rate_limited' | 'timeout' | 'not_found' | 'internal_error'
  | 'posting_blocked' | 'posting_unreadable' | 'unsupported_file' | 'file_unreadable'
  | 'access_denied' | 'not_signed_in' | 'invalid_credentials' | 'email_taken' | 'storage_unavailable';

export class HttpError extends Error {
  constructor(public status: number, public code: ErrorCode, message: string, public retryable = false) {
    super(message);
  }
}

const MODEL_STATUS: Record<ModelError['code'], number> = { model_error: 502, model_output_invalid: 502, rate_limited: 429, timeout: 504 };

export const body = (code: ErrorCode, message: string, retryable: boolean) => ({ error: { code, message, retryable } });

/** Maps errors to the contract's error shape. Logs codes and provider status only, never request text (rule 6). */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const { status, body: out } = toErrorBody(err, req, res);
  res.status(status).json(out);
};

export function toErrorBody(err: unknown, req: Request, res: Response): { status: number; body: ReturnType<typeof body> } {
  let status: number, code: ErrorCode, message: string, retryable: boolean;
  if (err instanceof HttpError) ({ status, code, message, retryable } = err);
  else if (err instanceof InputError) [status, code, message, retryable] = [400, 'invalid_input', err.message, false];
  else if (err instanceof ModelError) [status, code, message, retryable] = [MODEL_STATUS[err.code], err.code, err.message, err.retryable];
  else if ((err as { type?: string })?.type === 'entity.parse.failed') [status, code, message, retryable] = [400, 'invalid_input', 'Request body is not valid JSON.', false];
  else if ((err as { code?: string })?.code === 'LIMIT_FILE_SIZE') [status, code, message, retryable] = [413, 'invalid_input', 'The file is over 5 MB.', false];
  else if ((err as { name?: string })?.name === 'MulterError') [status, code, message, retryable] = [400, 'invalid_input', 'Invalid upload: send one file in the "file" field.', false];
  else if ((err as { type?: string })?.type === 'entity.too.large') [status, code, message, retryable] = [413, 'invalid_input', 'Request body is too large.', false];
  else [status, code, message, retryable] = [500, 'internal_error', 'Something went wrong on our side.', true];

  const cause = (err as { cause?: { status?: number; name?: string } })?.cause;
  const detail = status >= 500 ? ` cause=${cause?.name ?? (err as Error)?.name ?? '?'}${cause?.status ? `/${cause.status}` : ''}` : '';
  console.error(`[${res.locals.requestId ?? '-'}] ${req.method} ${req.path} -> ${status} ${code}${detail}`);
  if (status === 500 && process.env.NODE_ENV !== 'production') console.error(err);
  return { status, body: body(code, message, retryable) };
}
