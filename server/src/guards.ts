// Request guards that sit in front of every /api route: CORS for named origins (the browser
// extension), and an optional shared access code for test deployments.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { HttpError } from './errors';

/**
 * CORS only for origins listed in ALLOWED_ORIGINS (e.g. "chrome-extension://abcd…").
 * The client itself is served from the same origin, so it needs no CORS.
 */
export function cors(allowed: string[]): RequestHandler {
  const set = new Set(allowed.map((o) => o.trim().replace(/\/$/, '')).filter(Boolean));
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && set.has(origin)) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('access-control-allow-credentials', 'true');
      res.setHeader('vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.setHeader('access-control-allow-methods', 'GET, POST, PUT, DELETE');
        res.setHeader('access-control-allow-headers', 'content-type, x-access-code');
        res.setHeader('access-control-max-age', '600');
        res.status(204).end();
        return;
      }
    }
    next();
  };
}

const digest = (s: string) => createHash('sha256').update(s).digest();

/**
 * When ACCESS_CODE is set, every /api request except /api/health must send it in the
 * x-access-code header. Keeps a public test deployment from spending the model budget for strangers.
 */
export function accessCode(code: string | undefined): RequestHandler {
  if (!code) return (_req, _res, next) => next();
  const want = digest(code);
  return (req, _res, next) => {
    if (req.path === '/health') return next();
    const got = req.headers['x-access-code'];
    if (typeof got === 'string' && timingSafeEqual(digest(got), want)) return next();
    next(new HttpError(401, 'access_denied', 'Enter the access code to use ResumeLens.'));
  };
}
