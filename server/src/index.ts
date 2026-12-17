import './env';
import { createApp } from './app';

const port = Number(process.env.PORT) || 8787;
const provider = process.env.LLM_PROVIDER ?? 'gemini';
const key = provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY : process.env.GEMINI_API_KEY;
if (!key) console.warn(`No API key for provider "${provider}": model routes will fail until server/.env has one.`);

const rateLimitPerMin = process.env.RATE_LIMIT_PER_MIN === undefined ? 20 : Number(process.env.RATE_LIMIT_PER_MIN);
const trustProxy = process.env.TRUST_PROXY ? (/^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY === 'true') : false;
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '').split(',').filter(Boolean);
createApp({ rateLimitPerMin, trustProxy, allowedOrigins, accessCode: process.env.ACCESS_CODE || undefined }).listen(port, () => console.log(`ResumeLens server on http://localhost:${port} (provider: ${provider})`));
