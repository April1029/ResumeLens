import './env';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app';
import { openDb } from './db/index';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const production = env.NODE_ENV === 'production';

const port = Number(env.PORT) || 8787;
const provider = env.LLM_PROVIDER ?? 'gemini';
const key = provider === 'anthropic' ? env.ANTHROPIC_API_KEY : env.GEMINI_API_KEY;
if (!key) console.warn(`No API key for provider "${provider}": model routes will fail until server/.env has one.`);

// Storage: DATABASE_URL (PostgreSQL) in production; otherwise an embedded Postgres in DATA_DIR.
const dataDir = env.DATA_DIR ?? path.join(here, '..', '.data');
if (production && !env.DATABASE_URL) console.warn(`No DATABASE_URL: saving to ${dataDir}. On most hosts this folder is wiped on every deploy.`);
const db = await openDb(env.DATABASE_URL ? { url: env.DATABASE_URL } : { dir: dataDir });

const rateLimitPerMin = env.RATE_LIMIT_PER_MIN === undefined ? 20 : Number(env.RATE_LIMIT_PER_MIN);
const trustProxy = env.TRUST_PROXY ? (/^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY === 'true') : false;
const allowedOrigins = (env.ALLOWED_ORIGINS ?? '').split(',').filter(Boolean);
// In production the server also serves the built client, so one URL runs everything.
const staticDir = env.STATIC_DIR ?? (production ? path.join(here, '..', '..', 'client', 'dist') : undefined);

const server = createApp({ rateLimitPerMin, trustProxy, allowedOrigins, accessCode: env.ACCESS_CODE || undefined, db, staticDir })
  .listen(port, () => console.log(`ResumeLens server on http://localhost:${port} (provider: ${provider}, storage: ${db.kind}${staticDir ? ', serving client' : ''})`));

// Hosts stop the process with SIGTERM on deploy: finish open requests, then close the database.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close(() => void db.close().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
