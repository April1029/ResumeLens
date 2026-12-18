// Request-body schemas for the HTTP routes in server/ (docs/api-contract.md). Kept here so
// the server and these schemas share one zod instance with the response schemas.
import { z } from 'zod';
import { FactSchema, ModelRequirementSchema, ResumeDocSchema } from './schemas';

/** Re-exported so server/ can name zod types without its own (second) copy of zod. */
export type { z };

const MAX_FACTS = 300;
const facts = z.array(FactSchema).max(MAX_FACTS);
// Text length (30,000 chars) and empty-text checks live in tasks.ts so they also apply outside HTTP.
const text = z.string();

export const ParseResumeRequest = z.object({ resumeText: text });

const PostingRequirementInput = z.object({
  id: z.string().min(1).max(20),
  text: z.string().min(1).max(500),
  short: z.string().max(60),
  type: z.enum(['required', 'nice']),
});

export const ExtractRequirementsRequest = z.object({
  postingText: text,
  company: z.string().max(200).optional(),
  role: z.string().max(200).optional(),
});

export const AnalyzePostingRequest = z.object({
  postingText: text,
  company: z.string().max(200).optional(),
  role: z.string().max(200).optional(),
  facts,
  doc: ResumeDocSchema,
  /** The list the user confirmed after extract-requirements. Omit to let the model extract requirements itself. */
  requirements: z.array(PostingRequirementInput).max(12).optional(),
});

const RequirementInput = ModelRequirementSchema.extend({ resolvedBy: z.array(z.string()).default([]) });

export const ChatRequest = z.object({
  requirement: RequirementInput,
  message: text.max(4000),
  history: z.array(z.object({ role: z.enum(['assistant', 'user']), text: z.string().max(4000) })).max(30).default([]),
  facts,
  doc: ResumeDocSchema,
  existingSuggestionIds: z.array(z.string()).max(200).default([]),
});

export const GapBulletsRequest = z.object({
  requirement: RequirementInput,
  answer: text.max(4000),
  facts,
  doc: ResumeDocSchema,
  existingSuggestionIds: z.array(z.string()).max(200).default([]),
});

export const CheckClaimsRequest = z.object({
  text: text.max(2000),
  sources: facts,
  original: z.string().max(2000).optional(),
  mode: z.enum(['fast', 'full']).default('full'),
});

export const DetailQuestionsRequest = z.object({ facts: facts.min(1), max: z.number().int().min(1).max(8).optional() });

export const ExtractFactRequest = z.object({
  question: z.string().min(1).max(1000),
  answer: text.max(4000),
  targetFactId: z.string().optional(),
  facts,
});

/** Field paths and messages only, never the submitted values (rule 6). */
export const describeIssues = (e: z.ZodError) =>
  e.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(body)'}: ${i.message}`).join('; ');
