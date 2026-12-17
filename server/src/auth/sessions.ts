// Login sessions: a random token in an httpOnly cookie; the database keeps only its SHA-256 hash,
// so a leaked database can't be used to sign in.
import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Db } from '../db/index';

export const COOKIE = 'rl_session';
const DAYS = 30;
const hash = (token: string) => createHash('sha256').update(token).digest('base64url');

export interface User { id: string; email: string }

export async function createSession(db: Db, userId: string, req: Request, res: Response) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + DAYS * 86_400_000);
  await db.query('DELETE FROM sessions WHERE user_id = $1 AND expires_at < now()', [userId]);
  await db.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [hash(token), userId, expires.toISOString()]);
  res.cookie(COOKIE, token, cookieOptions(req, expires));
}

export async function sessionUser(db: Db, req: Request): Promise<User | null> {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  const rows = await db.query<User>(
    'SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()',
    [hash(token)],
  );
  return rows[0] ?? null;
}

export async function endSession(db: Db, req: Request, res: Response) {
  const token = readCookie(req, COOKIE);
  if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hash(token)]);
  res.clearCookie(COOKIE, cookieOptions(req));
}

/** httpOnly: scripts can't read it. SameSite=Lax: other sites can't make the browser send it with a POST. */
const cookieOptions = (req: Request, expires?: Date) => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: req.secure || process.env.NODE_ENV === 'production',
  path: '/api',
  ...(expires ? { expires } : {}),
});

export function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return undefined; }
    }
  }
  return undefined;
}
