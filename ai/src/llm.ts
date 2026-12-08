// Thin, provider-agnostic structured-output call. Swap provider with LLM_PROVIDER; nothing else changes.
import 'dotenv/config';
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

export type Tier = 'smart' | 'fast';
export interface JsonRequest<T extends z.ZodType> {
  name: string;
  system: string;
  user: string;
  schema: T;
  tier?: Tier;
  maxTokens?: number;
}

export class ModelError extends Error {
  constructor(public code: 'model_error' | 'model_output_invalid' | 'rate_limited' | 'timeout', message: string, public retryable = true, cause?: unknown) {
    super(message, { cause });
  }
}

const provider = () => (process.env.LLM_PROVIDER ?? 'anthropic') as 'anthropic' | 'gemini';
const model = (tier: Tier) =>
  provider() === 'anthropic'
    ? (tier === 'fast' ? process.env.ANTHROPIC_MODEL_FAST : process.env.ANTHROPIC_MODEL) ?? (tier === 'fast' ? 'claude-haiku-5-5' : 'claude-sonnet-5-5')
    : (tier === 'fast' ? process.env.GEMINI_MODEL_FAST : process.env.GEMINI_MODEL) ?? 'gemini-3.5-flash-lite';

let anthropic: Anthropic | undefined;
let gemini: GoogleGenAI | undefined;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isTransient = (e: unknown) => [429, 500, 503].includes((e as { status?: number })?.status ?? 0);

/** Provider overloads (503) and rate limits (429) are usually brief: retry twice with backoff before giving up. */
async function callRaw(req: JsonRequest<z.ZodType>, jsonSchema: Record<string, unknown>, user: string): Promise<unknown> {
  for (let i = 0; ; i++) {
    try {
      return await callOnce(req, jsonSchema, user);
    } catch (e) {
      if (i >= 2 || !isTransient(e)) throw e;
      await sleep(2000 * 2 ** i);
    }
  }
}

async function callOnce(req: JsonRequest<z.ZodType>, jsonSchema: Record<string, unknown>, user: string): Promise<unknown> {
  const tier = req.tier ?? 'smart';
  if (provider() === 'anthropic') {
    anthropic ??= new Anthropic();
    const res = await anthropic.messages.create({
      model: model(tier),
      max_tokens: req.maxTokens ?? 8000,
      system: req.system,
      messages: [{ role: 'user', content: user }],
      tools: [{ name: req.name, description: `Return the ${req.name} result.`, input_schema: jsonSchema as Anthropic.Tool.InputSchema }],
      tool_choice: { type: 'tool', name: req.name },
    });
    const block = res.content.find((b) => b.type === 'tool_use');
    if (!block || block.type !== 'tool_use') throw new ModelError('model_output_invalid', 'model returned no tool call');
    return block.input;
  }
  gemini ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const res = await gemini.models.generateContent({
    model: model(tier),
    contents: user,
    config: { systemInstruction: req.system, responseMimeType: 'application/json', responseJsonSchema: jsonSchema, maxOutputTokens: req.maxTokens ?? 8000 },
  });
  try {
    return JSON.parse(res.text ?? '');
  } catch {
    throw new ModelError('model_output_invalid', 'model returned invalid JSON');
  }
}

function mapError(e: unknown): never {
  if (e instanceof ModelError) throw e;
  const status = (e as { status?: number })?.status;
  const msg = e instanceof Error ? e.message : String(e);
  if (status === 429) throw new ModelError('rate_limited', 'The AI service is busy. Try again in a moment.', true, e);
  if (/timeout|timed out|ETIMEDOUT/i.test(msg)) throw new ModelError('timeout', 'The AI service took too long.', true, e);
  // `cause` keeps the provider's real error for logs; the message stays user-safe (never include resume text).
  throw new ModelError('model_error', 'The AI service could not complete the request.', true, e);
}

/** Call the model, validate against the zod schema, retry ONCE with the validation error (contract: 502 after one retry). */
export async function generateJson<T extends z.ZodType>(req: JsonRequest<T>): Promise<z.infer<T>> {
  const jsonSchema = z.toJSONSchema(req.schema) as Record<string, unknown>;
  delete jsonSchema.$schema;
  let user = req.user;
  for (let attempt = 0; attempt < 2; attempt++) {
    let raw: unknown;
    try {
      raw = await callRaw(req, jsonSchema, user);
    } catch (e) {
      if (attempt === 0 && e instanceof ModelError && e.code === 'model_output_invalid') continue;
      mapError(e);
    }
    const parsed = req.schema.safeParse(raw);
    if (parsed.success) return parsed.data;
    user = `${req.user}\n\nYour previous answer failed validation:\n${z.prettifyError(parsed.error)}\nReturn a corrected answer.`;
  }
  throw new ModelError('model_output_invalid', 'The AI returned an answer we could not use.');
}
