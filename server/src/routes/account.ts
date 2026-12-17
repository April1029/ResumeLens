// Accounts and saved data: /api/auth/* and /api/me/*.
import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { Storage } from '../../../ai/src/index';
import { DUMMY_HASH, hashPassword, verifyPassword } from '../auth/password';
import { createSession, endSession, sessionUser, type User } from '../auth/sessions';
import type { Db } from '../db/index';
import { HttpError, body } from '../errors';
import { parse, parseForm } from '../http';

const MAX_ITEMS_PER_USER = 2000;
const SESSION_ID = 'current';

export function accountRoutes(db: Db | undefined, { authPer15Min = 20, savesPerMin = 300 } = {}) {
  const r = Router();
  if (!db) {
    r.use(['/auth', '/me'], () => { throw new HttpError(503, 'storage_unavailable', 'Accounts are not available on this server.', false); });
    return r;
  }

  const limit = (n: number, windowMs: number): RequestHandler => n > 0
    ? rateLimit({ windowMs, limit: n, standardHeaders: 'draft-8', legacyHeaders: false, handler: (_q, res) => res.status(429).json(body('rate_limited', 'Too many attempts. Try again in a few minutes.', true)) })
    : (_q, _s, next) => next();
  const authLimit = limit(authPer15Min, 15 * 60_000);
  const saveLimit = limit(savesPerMin, 60_000);

  const requireUser: RequestHandler = async (req, res, next) => {
    const user = await sessionUser(db, req);
    if (!user) throw new HttpError(401, 'not_signed_in', 'Sign in to continue.');
    res.locals.user = user;
    next();
  };
  const userOf = (res: { locals: Record<string, unknown> }) => res.locals.user as User;

  // ---------- auth ----------
  r.post('/auth/signup', authLimit, async (req, res) => {
    const { email, password } = parseForm(Storage.SignupRequest, req.body);
    const id = randomUUID();
    try {
      await db.query('INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3)', [id, email, await hashPassword(password)]);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'email_taken', 'An account with this email already exists. Sign in instead.');
      throw e;
    }
    await createSession(db, id, req, res);
    res.status(201).json({ user: { id, email } });
  });

  r.post('/auth/login', authLimit, async (req, res) => {
    const { email, password } = parse(Storage.LoginRequest, req.body);
    const [row] = await db.query<{ id: string; email: string; password_hash: string }>('SELECT id, email, password_hash FROM users WHERE email = $1', [email]);
    const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !ok) throw new HttpError(401, 'invalid_credentials', 'That email and password don’t match.');
    await createSession(db, row.id, req, res);
    res.json({ user: { id: row.id, email: row.email } });
  });

  r.post('/auth/logout', async (req, res) => {
    await endSession(db, req, res);
    res.status(204).end();
  });

  r.get('/auth/me', requireUser, (_req, res) => {
    res.json({ user: userOf(res) });
  });

  // ---------- saved data ----------
  const loadAll = async (userId: string): Promise<Storage.UserData> => {
    const rows = await db.query<{ kind: string; data: unknown }>('SELECT kind, data FROM items WHERE user_id = $1 ORDER BY seq', [userId]);
    const out: Storage.UserData = { facts: [], versions: [], applications: [], learning: [], session: null };
    for (const { kind, data } of rows) {
      if (kind === 'session') out.session = data as Storage.UserData['session'];
      else if (kind === 'facts' || kind === 'versions' || kind === 'applications' || kind === 'learning') (out[kind] as unknown[]).push(data);
    }
    return out;
  };

  r.get('/me/data', requireUser, async (_req, res) => {
    res.json(await loadAll(userOf(res).id));
  });

  r.get('/me/export', requireUser, async (_req, res) => {
    const date = new Date().toISOString().slice(0, 10);
    res.setHeader('content-disposition', `attachment; filename="resumelens-export-${date}.json"`);
    res.json({ exportedAt: new Date().toISOString(), ...(await loadAll(userOf(res).id)) });
  });

  /** Replace everything (import a backup, or the first save after signing up). All or nothing. */
  r.put('/me/data', saveLimit, requireUser, async (req, res) => {
    const data = parse(Storage.UserDataSchema, req.body);
    for (const kind of ['facts', 'versions', 'applications', 'learning'] as const) {
      const ids = data[kind].map((x) => x.id);
      if (new Set(ids).size !== ids.length) throw new HttpError(400, 'invalid_input', `Invalid request: ${kind} has duplicate ids.`);
    }
    const userId = userOf(res).id;
    await db.transaction(async (q) => {
      await q('DELETE FROM items WHERE user_id = $1', [userId]);
      for (const kind of ['facts', 'versions', 'applications', 'learning'] as const) {
        for (const item of data[kind]) await q('INSERT INTO items (user_id, kind, id, data) VALUES ($1, $2, $3, $4::jsonb)', [userId, kind, item.id, JSON.stringify(item)]);
      }
      if (data.session) await q('INSERT INTO items (user_id, kind, id, data) VALUES ($1, $2, $3, $4::jsonb)', [userId, 'session', SESSION_ID, JSON.stringify(data.session)]);
    });
    res.json(await loadAll(userId));
  });

  /** Save one item. The session is a single item with id "current". */
  r.put('/me/:kind/:id', saveLimit, requireUser, async (req, res) => {
    const { kind, id } = req.params as { kind: string; id: string };
    if (!Storage.isKind(kind)) throw new HttpError(404, 'not_found', 'No such kind of item.');
    const item = parse(Storage.KINDS[kind] as typeof Storage.KINDS[typeof kind], req.body) as { id?: string };
    if (kind === 'session' ? id !== SESSION_ID : item.id !== id) {
      throw new HttpError(400, 'invalid_input', kind === 'session' ? 'Invalid request: the session id is "current".' : 'Invalid request: the id in the URL and the body differ.');
    }
    const userId = userOf(res).id;
    const [{ n }] = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM items WHERE user_id = $1', [userId]);
    if (n >= MAX_ITEMS_PER_USER) {
      const [exists] = await db.query('SELECT 1 FROM items WHERE user_id = $1 AND kind = $2 AND id = $3', [userId, kind, id]);
      if (!exists) throw new HttpError(400, 'invalid_input', 'You have saved the maximum number of items.');
    }
    await db.query(
      `INSERT INTO items (user_id, kind, id, data) VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (user_id, kind, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
      [userId, kind, id, JSON.stringify(item)],
    );
    res.json(item);
  });

  r.delete('/me/:kind/:id', saveLimit, requireUser, async (req, res) => {
    const { kind, id } = req.params as { kind: string; id: string };
    if (!Storage.isKind(kind)) throw new HttpError(404, 'not_found', 'No such kind of item.');
    await db.query('DELETE FROM items WHERE user_id = $1 AND kind = $2 AND id = $3', [userOf(res).id, kind, id]);
    res.status(204).end();
  });

  /** Delete the account and everything in it. Asks for the password again. */
  r.delete('/me', authLimit, requireUser, async (req, res) => {
    const { password } = parse(Storage.DeleteAccountRequest, req.body);
    const user = userOf(res);
    const [row] = await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [user.id]);
    if (!row || !(await verifyPassword(password, row.password_hash))) throw new HttpError(401, 'invalid_credentials', 'That password isn’t right.');
    await db.query('DELETE FROM users WHERE id = $1', [user.id]); // sessions and items go with it (ON DELETE CASCADE)
    await endSession(db, req, res);
    res.status(204).end();
  });

  return r;
}
