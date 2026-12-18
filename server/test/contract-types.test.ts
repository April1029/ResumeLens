// Compile-time guard: what the server returns must match what client/src/lib/api.ts promises.
// `npm run typecheck` fails if ai/ or the client's response types drift apart.
import { test } from 'node:test';
import type * as Api from '../../client/src/lib/api';
import type { Ai } from '../src/app';
import type { Posting } from '../src/posting/fetchPosting';
import type { ExtractedText } from '../src/upload/extractText';

type Out<K extends keyof Ai> = Awaited<ReturnType<Ai[K]>>;
/** The route removes these before responding. */
type Sent<T> = Omit<T, 'notes' | 'modelChecked'>;
type Assert<T extends true> = T;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

export type Checks = [
  Assert<Same<Out<'parseResume'>, Api.ParseResumeResponse>>,
  Assert<Same<Out<'extractRequirements'>, Api.ExtractRequirementsResponse>>,
  Assert<Same<Sent<Out<'analyzePosting'>>, Api.AnalyzePostingResponse>>,
  Assert<Same<Sent<Out<'chat'>>, Api.ChatResponse>>,
  Assert<Same<Sent<Out<'gapBullets'>>, Api.GapBulletsResponse>>,
  Assert<Same<Sent<Out<'checkClaimsAI'>>, Api.CheckClaimsResponse>>,
  Assert<Same<Out<'detailQuestions'>, Api.DetailQuestionsResponse>>,
  Assert<Same<Out<'extractFact'>, Api.ExtractFactResponse>>,
  Assert<Same<Posting, Api.FetchPostingResponse>>,
  Assert<Same<ExtractedText, Api.ExtractTextResponse>>,
  Assert<Same<import('../../ai/src/index').AnalyzeStage, Api.AnalyzeStage>>,
  Assert<Same<import('../../ai/src/index').Storage.UserData, Api.UserData>>,
  // Every code the server can send is one the client knows.
  Assert<import('../src/errors').ErrorCode extends Api.ApiErrorCode ? true : false>,
];

test('server and client contract types agree (checked by tsc)', () => {});
