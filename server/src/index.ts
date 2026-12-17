import './env';
import { createApp } from './app';

const port = Number(process.env.PORT) || 8787;
const provider = process.env.LLM_PROVIDER ?? 'gemini';
const key = provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY : process.env.GEMINI_API_KEY;
if (!key) console.warn(`No API key for provider "${provider}": model routes will fail until server/.env has one.`);

const rateLimitPerMin = process.env.RATE_LIMIT_PER_MIN === undefined ? 20 : Number(process.env.RATE_LIMIT_PER_MIN);
createApp({ rateLimitPerMin }).listen(port, () => console.log(`ResumeLens server on http://localhost:${port} (provider: ${provider})`));
