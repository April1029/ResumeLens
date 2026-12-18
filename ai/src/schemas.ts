// Zod schemas mirroring shared/types.ts (the contract in docs/api-contract.md).
// `satisfies z.ZodType<T>` makes tsc fail if the client types drift from these.
import { z } from 'zod';
import type { Fact, Gap, PostingRequirement, Requirement, ResumeDoc, Suggestion, Trim } from '../../shared/types';

export const FactSchema = z.object({
  id: z.string(),
  category: z.enum(['education', 'experience', 'project', 'activity', 'skill']),
  title: z.string(),
  meta: z.string().optional(),
  details: z.array(z.string()),
  parentId: z.string().optional(),
  origin: z.enum(['resume', 'user']),
}) satisfies z.ZodType<Fact>;

const BulletSchema = z.object({
  id: z.string(),
  text: z.string(),
  factId: z.string().optional(),
});
const EntrySchema = z.object({
  id: z.string(),
  factId: z.string().optional(),
  title: z.string(),
  meta: z.string().optional(),
  bullets: z.array(BulletSchema),
});
export const ResumeDocSchema = z.object({
  name: z.string(),
  contact: z.string(),
  sections: z.array(z.object({ id: z.string(), title: z.string(), entries: z.array(EntrySchema) })),
}) satisfies z.ZodType<ResumeDoc>;

const EvidenceState = z.enum(['on', 'clearer', 'bank', 'none']);

/** What the MODEL returns for a requirement. `resolvedBy` is computed by the server, so it is not here. */
export const ModelRequirementSchema = z.object({
  id: z.string(),
  text: z.string(),
  short: z.string(),
  type: z.enum(['required', 'nice']),
  base: EvidenceState,
  evidence: z.array(z.string()),
  note: z.string(),
});

/** A requirement as read from the posting (no comparison yet). */
export const PostingRequirementSchema = z.object({
  id: z.string(),
  text: z.string(),
  short: z.string(),
  type: z.enum(['required', 'nice']),
}) satisfies z.ZodType<PostingRequirement>;

export const FlagSchema = z.object({
  kind: z.enum(['stronger', 'unsupported']),
  message: z.string(),
  saferText: z.string(),
});

const OpSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('replace'), bulletId: z.string() }),
  z.object({ kind: z.literal('add'), entryId: z.string() }),
  z.object({ kind: z.literal('swap'), removeEntryId: z.string(), entryTitle: z.string(), entryMeta: z.string(), factId: z.string() }),
  z.object({ kind: z.literal('entry'), sectionId: z.string(), entryTitle: z.string(), entryMeta: z.string() }),
]);

export const SuggestionSchema = z.object({
  id: z.string(),
  reqIds: z.array(z.string()),
  sources: z.array(z.string()),
  current: z.string(),
  suggested: z.string(),
  why: z.string(),
  flag: FlagSchema.optional(),
  fromBank: z.boolean().optional(),
  kind: z.enum(['wording', 'detail']),
  claimCheck: z.string().optional(),
  op: OpSchema,
}) satisfies z.ZodType<Suggestion>;

export const GapSchema = z.object({
  reqId: z.string(),
  reframe: z.object({ possible: z.boolean(), text: z.string() }),
  learn: z.string(),
}) satisfies z.ZodType<Gap>;

export const TrimSchema = z.object({ bulletId: z.string(), reason: z.string() }) satisfies z.ZodType<Trim>;

// ---- Per-endpoint model outputs ----
export const ParseResumeOutput = z.object({ facts: z.array(FactSchema), doc: ResumeDocSchema, warnings: z.array(z.string()) });

export const AnalyzeOutput = z.object({
  company: z.string(),
  role: z.string(),
  requirements: z.array(ModelRequirementSchema),
  suggestions: z.array(SuggestionSchema),
  gaps: z.array(GapSchema),
  trims: z.array(TrimSchema),
});

export const ExtractRequirementsOutput = z.object({
  company: z.string(),
  role: z.string(),
  requirements: z.array(PostingRequirementSchema),
});

export const ChatOutput = z.object({
  reply: z.string(),
  newFact: FactSchema.nullable(),
  suggestion: SuggestionSchema.nullable(),
  requirementUpdate: z.object({ reqId: z.string(), base: EvidenceState, evidence: z.array(z.string()) }).nullable(),
});

export const GapBulletsOutput = z.object({
  /** One short question when the answer has no concrete detail yet; empty otherwise. */
  needMore: z.string(),
  fact: FactSchema.nullable(),
  placement: OpSchema.nullable(),
  /** Languages, frameworks and tools the student named, exactly as written. */
  tools: z.array(z.string()),
  bullets: z.array(z.object({ suggested: z.string(), why: z.string() })),
});

export const DetailQuestionsOutput = z.object({
  questions: z.array(z.object({ id: z.string(), about: z.string(), targetFactId: z.string(), question: z.string() })),
});

export const ExtractFactOutput = z.object({ facts: z.array(FactSchema) });

export const ClaimJudgeOutput = z.object({
  warnings: z.array(z.object({ kind: z.enum(['stronger', 'unsupported', 'new-detail']), span: z.string(), message: z.string() })),
  addsNewDetail: z.boolean(),
});

// ---- Public result types ----
export type ClaimWarning = { kind: 'stronger' | 'unsupported' | 'new-detail'; span: string; message: string };
export type AnalyzeResult = {
  company: string;
  role: string;
  requirements: Requirement[];
  suggestions: Suggestion[];
  gaps: Gap[];
  trims: Trim[];
  /** Things the server dropped or fixed. For logs and the golden test; not shown to users. */
  notes: string[];
};
