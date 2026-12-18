import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import express, { type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import * as ai from '../../ai/src/index';
import { Requests as R } from '../../ai/src/index';
import type { Db } from './db/index';
import { HttpError, body, errorHandler } from './errors';
import { accessCode, cors } from './guards';
import { parse } from './http';
import { fetchPosting, type Posting } from './posting/fetchPosting';
import { accountRoutes } from './routes/account';
import { stream, wantsStream } from './sse';
import { MAX_FILE_BYTES, extractText } from './upload/extractText';
import type { R as Z } from './zod';

/** The ai/ functions the routes call. Tests pass fakes so no model is called. */
export type Ai = Pick<typeof ai, 'parseResume' | 'extractRequirements' | 'analyzePosting' | 'chat' | 'gapBullets' | 'checkClaimsAI' | 'detailQuestions' | 'extractFact'>;

export interface AppOptions {
  ai?: Ai;
  /** Requests per minute per IP to routes that call the model or read other sites. 0 turns the limit off (also for auth and saves). */
  rateLimitPerMin?: number;
  /** Reads a job link. Tests pass a fake so nothing touches the network. */
  fetchPosting?: (url: string) => Promise<Posting>;
  /** Express "trust proxy": set to the number of proxies in front (1 on Render/Fly/Railway) so rate limits see real client IPs. */
  trustProxy?: number | boolean;
  /** Origins allowed to call the API cross-site, e.g. the browser extension. */
  allowedOrigins?: string[];
  /** When set, /api requests must send this in x-access-code. */
  accessCode?: string;
  /** Accounts and saved data. Without it, /api/auth and /api/me answer 503 storage_unavailable. */
  db?: Db;
  /** Serve the built client (client/dist) from here, with index.html for every non-API path. */
  staticDir?: string;
}

/** Express 5 forwards rejected promises to the error handler. */
const route = <T extends Z.ZodType>(schema: T, run: (input: Z.infer<T>) => Promise<unknown>): RequestHandler =>
  async (req, res) => {
    res.json(await run(parse(schema, req.body)));
  };

export function createApp({
  ai: fns = ai, rateLimitPerMin = 20, fetchPosting: readPosting = (u) => fetchPosting(u),
  trustProxy = false, allowedOrigins = [], accessCode: code, db, staticDir,
}: AppOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);
  app.use((req, res, next) => {
    const id = randomUUID().slice(0, 8);
    const start = Date.now();
    res.locals.requestId = id;
    res.on('finish', () => console.log(`[${id}] ${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`));
    next();
  });
  app.use('/api', cors(allowedOrigins));
  app.use('/api', express.json({ limit: '200kb' }));
  app.use('/api', accessCode(code));

  app.get('/api/health', (_req, res) => {
    const provider = process.env.LLM_PROVIDER ?? 'gemini';
    const key = provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY : process.env.GEMINI_API_KEY;
    res.json({ ok: true, provider, keyConfigured: !!key, storage: db?.kind ?? 'none' });
  });

  // Each request to these costs model credit or reaches another site, so they share a per-IP limit.
  // Rules-only claim checks never reach the model and are not counted.
  const costly: RequestHandler = rateLimitPerMin > 0
    ? rateLimit({
      windowMs: 60_000,
      limit: rateLimitPerMin,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: (req) => req.path === '/api/check-claims' && req.body?.mode === 'fast',
      handler: (_req, res) => res.status(429).json(body('rate_limited', 'Too many requests. Try again in a minute.', true)),
    })
    : (_req, _res, next) => next();

  // `notes` (what the validators dropped or fixed) are for logs and the golden test, not for the browser.
  app.post('/api/parse-resume', costly, route(R.ParseResumeRequest, (i) => fns.parseResume(i)));
  app.post('/api/extract-requirements', costly, route(R.ExtractRequirementsRequest, (i) => fns.extractRequirements(i)));
  // JSON by default; with `Accept: text/event-stream`, progress events then the result (see sse.ts).
  app.post('/api/analyze-posting', costly, async (req, res) => {
    const input = parse(R.AnalyzePostingRequest, req.body);
    const run = async (onProgress?: (stage: string) => void) => {
      const { notes: _notes, ...out } = await fns.analyzePosting(input, { onProgress });
      return out;
    };
    if (wantsStream(req)) await stream(req, res, run);
    else res.json(await run());
  });
  app.post('/api/chat', costly, route(R.ChatRequest, async (i) => {
    const { notes: _notes, ...out } = await fns.chat(i);
    return out;
  }));
  app.post('/api/gap-bullets', costly, route(R.GapBulletsRequest, async (i) => {
    const { notes, ...out } = await fns.gapBullets(i);
    if (notes.length) console.log(`gap-bullets ${i.requirement.id}: ${notes.join('; ')}`);
    return out;
  }));
  app.post('/api/check-claims', costly, route(R.CheckClaimsRequest, async ({ mode, ...i }) => {
    const { warnings, addsNewDetail } = await fns.checkClaimsAI(i, { useModel: mode === 'full' });
    return { warnings, addsNewDetail };
  }));
  app.post('/api/detail-questions', costly, route(R.DetailQuestionsRequest, (i) => fns.detailQuestions(i)));
  app.post('/api/extract-fact', costly, route(R.ExtractFactRequest, (i) => fns.extractFact(i)));

  app.post('/api/fetch-posting', costly, async (req, res) => {
    const url = req.body?.url;
    if (typeof url !== 'string' || !url.trim() || url.length > 2000) throw new HttpError(400, 'invalid_input', 'Invalid request: url must be a link.');
    res.json(await readPosting(url));
  });

  // Multipart, field name "file". Kept in memory only; never written to disk.
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 5 } });
  app.post('/api/extract-text', costly, upload.single('file'), async (req, res) => {
    if (!req.file) throw new HttpError(400, 'invalid_input', 'Invalid request: attach the resume as the "file" field.');
    res.json(await extractText(req.file.buffer, req.file.originalname));
  });

  const off = rateLimitPerMin === 0;
  app.use('/api', accountRoutes(db, off ? { authPer15Min: 0, savesPerMin: 0 } : {}));

  app.use('/api', () => {
    throw new HttpError(404, 'not_found', 'No such endpoint.');
  });

  if (staticDir && existsSync(path.join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir, { index: false, maxAge: '1h' }));
    // The client is a single page: every other GET gets index.html, never cached so deploys show at once.
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.setHeader('cache-control', 'no-cache');
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }
  app.use(errorHandler);
  return app;
}
