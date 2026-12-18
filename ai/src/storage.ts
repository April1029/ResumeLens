// Schemas for what users save (server/ stores these). `satisfies` makes tsc fail if shared/types.ts drifts.
// Unlike the model-facing schemas, these keep every field the client sets (changedBy, original, …),
// because zod drops unknown keys and a saved tailored version must come back exactly as it was.
import { z } from 'zod';
import type { Application, Decision, LearningItem, Requirement, ResumeDoc, Session, Version } from '../../shared/types';
import { FactSchema, GapSchema, SuggestionSchema, TrimSchema } from './schemas';

const id = z.string().min(1).max(100);
const short = z.string().max(500);
const long = z.string().max(5000);

const BulletSchema = z.object({ id, text: long, factId: z.string().optional(), changedBy: z.string().optional(), original: long.optional() });
const EntrySchema = z.object({ id, factId: z.string().optional(), title: short, meta: short.optional(), bullets: z.array(BulletSchema).max(60), changedBy: z.string().optional() });
export const StoredDocSchema = z.object({
  name: short,
  contact: short,
  sections: z.array(z.object({ id, title: short, entries: z.array(EntrySchema).max(60) })).max(20),
}) satisfies z.ZodType<ResumeDoc>;

export const VersionSchema = z.object({
  id, name: short, kind: z.enum(['master', 'role', 'job']), doc: StoredDocSchema, isDefault: z.boolean().optional(), note: long.optional(),
  savedAt: z.string().datetime().optional(), changes: z.number().int().min(0).max(500).optional(),
}) satisfies z.ZodType<Version>;

export const ApplicationSchema = z.object({
  id, company: short, role: short,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  versionName: short,
  status: z.enum(['draft', 'applied', 'no-reply', 'interview', 'offer', 'rejected']),
  link: z.string().max(2000).optional(),
}) satisfies z.ZodType<Application>;

export const LearningItemSchema = z.object({ id, reqShort: short, plan: long }) satisfies z.ZodType<LearningItem>;

const EvidenceState = z.enum(['on', 'clearer', 'bank', 'none']);
const StoredRequirementSchema = z.object({
  id, text: short, short: z.string().max(100), type: z.enum(['required', 'nice']), base: EvidenceState,
  evidence: z.array(z.string()), resolvedBy: z.array(z.string()),
  needs: z.array(z.string()).optional(), fallback: EvidenceState.optional(), unlockedBy: z.string().optional(),
  note: long,
}) satisfies z.ZodType<Requirement>;

const DecisionSchema = z.object({
  status: z.enum(['pending', 'accepted', 'edited', 'skipped']),
  text: long.optional(), usedSafer: z.boolean().optional(), confirmed: z.boolean().optional(), savedFact: z.string().optional(),
}) satisfies z.ZodType<Decision>;

/** The tailoring session in progress (one per user, id "current"). Fields match shared/types.ts Session exactly. */
export const SessionSchema = z.object({
  company: short, role: short, link: z.string().max(2000), postingText: z.string().max(30_000), baseVersionId: id,
  requirements: z.array(StoredRequirementSchema).max(12).optional(),
  decisions: z.record(z.string(), DecisionSchema),
  extraSuggestions: z.array(SuggestionSchema).max(50),
  hidden: z.array(z.string()).max(200),
  phase: z.enum(['review', 'summary']),
  /** Optional: the analyze-posting result, so a reload doesn't have to analyze again. */
  analysis: z.object({ suggestions: z.array(SuggestionSchema).max(14), gaps: z.array(GapSchema), trims: z.array(TrimSchema) }).optional(),
  gapAnswers: z.record(z.string(), z.object({ answer: z.string().max(4000), factId: id })).optional(),
}) satisfies z.ZodType<Session>;

/** Item kinds a user can save, and the schema each must pass. */
export const KINDS = {
  facts: FactSchema,
  versions: VersionSchema,
  applications: ApplicationSchema,
  learning: LearningItemSchema,
  session: SessionSchema,
} as const;
export type Kind = keyof typeof KINDS;
export const isKind = (k: string): k is Kind => Object.hasOwn(KINDS, k);

/** Everything a user has, as returned by GET /api/me/data and accepted by PUT /api/me/data. */
export const UserDataSchema = z.object({
  facts: z.array(FactSchema).max(500),
  versions: z.array(VersionSchema).max(100),
  applications: z.array(ApplicationSchema).max(1000),
  learning: z.array(LearningItemSchema).max(200),
  session: SessionSchema.nullable(),
});
export type UserData = z.infer<typeof UserDataSchema>;

export const SignupRequest = z.object({
  email: z.string().trim().toLowerCase().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address.'),
  password: z.string().min(8, 'Use at least 8 characters.').max(200),
});
export const LoginRequest = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200) });
export const DeleteAccountRequest = z.object({ password: z.string().max(200) });
