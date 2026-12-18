import { createContext, useContext, useReducer, type Dispatch, type ReactNode } from 'react';
import type { Application, Decision, EvidenceState, Fact, FactCategory, ResumeDoc, Session, Suggestion, Version } from '../types';
import type { User } from '../lib/api';

/** 'facts' = the Edit facts screen, shown under the Profile tab. */
export type View = 'profile' | 'tailor' | 'facts';
export type OnboardingStep = 'intro' | 'welcome' | 'parsing' | 'review';

export interface State {
  stage: 'onboarding' | 'app';
  step: OnboardingStep;
  view: View;
  facts: Fact[];
  versions: Version[];
  /** Kept as saved so older accounts don't lose them; no longer shown. */
  applications: Application[];
  session: Session | null;
  toast: { id: number; text: string } | null;
  /** One-time hints. true = still showing. Add ?hints=off to the URL to hide them (for A/B usability tests). */
  hints: { howTo: boolean; flag: boolean };
  /** What the user gave us to parse; only set between Upload and Parsing. */
  parseInput: { file: File } | { text: string } | null;
  /** Signed-in account, or null. Saved data syncs only when signed in. */
  user: User | null;
  /** The version saved a moment ago: marked New in Profile, with a status message. */
  justSaved: string | null;
  /** Setup just finished and the first tailoring hasn't started: the job posting step shows the setup stepper. */
  firstRun: boolean;
  /** Check facts: groups marked "Looks right", kept when the user goes back and forth during setup. */
  confirmedGroups: FactCategory[];
  /** Job posting text typed but not sent yet, kept when the user goes back during setup. */
  postingDraft: string;
}

const hintsOn = typeof window === 'undefined' || new URLSearchParams(window.location.search).get('hints') !== 'off';

export const initialState: State = {
  stage: 'onboarding',
  step: 'intro',
  view: 'profile',
  facts: [],
  versions: [],
  applications: [],
  session: null,
  toast: null,
  hints: { howTo: hintsOn, flag: hintsOn },
  parseInput: null,
  user: null,
  justSaved: null,
  firstRun: false,
  confirmedGroups: [],
  postingDraft: '',
};

export type Action =
  | { type: 'reset' }
  | { type: 'goStep'; step: OnboardingStep }
  | { type: 'parse'; input: NonNullable<State['parseInput']> }
  | { type: 'parsed'; facts: Fact[]; doc: ResumeDoc }
  | { type: 'updateFact'; fact: Fact }
  | { type: 'addFacts'; facts: Fact[] }
  | { type: 'setFacts'; facts: Fact[] }
  | { type: 'finishOnboarding' }
  /** First run: from the Job posting step back to Check facts. */
  | { type: 'backToFacts' }
  | { type: 'backToUpload' }
  | { type: 'confirmGroup'; cat: FactCategory }
  | { type: 'setPostingDraft'; text: string }
  | { type: 'go'; view: View }
  | { type: 'startSession'; session: Omit<Session, 'decisions' | 'extraSuggestions' | 'hidden' | 'phase'> }
  | { type: 'decide'; id: string; decision: Decision }
  | { type: 'decideMany'; ids: string[]; decision: Decision }
  | { type: 'addSuggestion'; suggestion: Suggestion }
  | { type: 'setPhase'; phase: Session['phase'] }
  | { type: 'endSession' }
  | { type: 'toggleTrim'; bulletId: string }
  | { type: 'saveVersion'; version: Version }
  | { type: 'toast'; text: string }
  | { type: 'clearToast' }
  | { type: 'setHint'; key: keyof State['hints']; show: boolean }
  | { type: 'updateRequirement'; reqId: string; base: EvidenceState; evidence: string[] }
  /** Explore gaps: save the answer's fact and bullet points. A new answer replaces the old fact and its bullet points. */
  | { type: 'gapAnswered'; reqId: string; answer: string; fact: Fact; suggestions: Suggestion[]; base: EvidenceState; evidence: string[] }
  | { type: 'setUser'; user: User | null }
  | { type: 'loadSaved'; data: Pick<State, 'facts' | 'versions' | 'applications' | 'session'> };

function reducer(state: State, a: Action): State {
  switch (a.type) {
    case 'reset':
      return { ...initialState, user: state.user };
    case 'goStep':
      return { ...state, step: a.step };
    case 'parse':
      return { ...state, parseInput: a.input, step: 'parsing' };
    case 'parsed':
      return {
        ...state,
        parseInput: null,
        facts: a.facts,
        confirmedGroups: [],
        versions: [{ id: 'v-master', name: 'Master', kind: 'master', isDefault: true, doc: a.doc, note: 'Your uploaded resume' }],
        step: 'review',
      };
    case 'updateFact':
      return { ...state, facts: state.facts.map((f) => (f.id === a.fact.id ? a.fact : f)) };
    case 'addFacts': {
      const ids = new Set(a.facts.map((f) => f.id));
      return { ...state, facts: [...state.facts.filter((f) => !ids.has(f.id)), ...a.facts] };
    }
    case 'setFacts':
      return { ...state, facts: a.facts };
    case 'finishOnboarding':
      return { ...state, stage: 'app', view: 'tailor', firstRun: true };
    case 'backToFacts':
      return { ...state, stage: 'onboarding', step: 'review' };
    case 'backToUpload':
      return { ...state, stage: 'onboarding', step: 'welcome' };
    case 'confirmGroup':
      return state.confirmedGroups.includes(a.cat) ? state : { ...state, confirmedGroups: [...state.confirmedGroups, a.cat] };
    case 'setPostingDraft':
      return { ...state, postingDraft: a.text };
    case 'go':
      return { ...state, view: a.view, justSaved: null };
    case 'startSession':
      return { ...state, view: 'tailor', firstRun: false, postingDraft: '', session: { ...a.session, decisions: {}, extraSuggestions: [], hidden: [], phase: 'review' } };
    case 'decide':
      if (!state.session) return state;
      return { ...state, session: { ...state.session, decisions: { ...state.session.decisions, [a.id]: a.decision } } };
    case 'decideMany': {
      if (!state.session) return state;
      const decisions = { ...state.session.decisions };
      for (const id of a.ids) decisions[id] = a.decision;
      return { ...state, session: { ...state.session, decisions } };
    }
    case 'addSuggestion':
      if (!state.session || state.session.extraSuggestions.some((s) => s.id === a.suggestion.id)) return state;
      return { ...state, session: { ...state.session, extraSuggestions: [...state.session.extraSuggestions, a.suggestion] } };
    case 'setPhase':
      if (!state.session) return state;
      return { ...state, session: { ...state.session, phase: a.phase } };
    case 'endSession':
      return { ...state, session: null };
    case 'toggleTrim': {
      if (!state.session) return state;
      const h = state.session.hidden;
      return { ...state, session: { ...state.session, hidden: h.includes(a.bulletId) ? h.filter((x) => x !== a.bulletId) : [...h, a.bulletId] } };
    }
    case 'saveVersion':
      return { ...state, versions: [...state.versions, a.version], session: null, view: 'profile', justSaved: a.version.id, firstRun: false };
    case 'toast':
      return { ...state, toast: { id: Date.now(), text: a.text } };
    case 'clearToast':
      return { ...state, toast: null };
    case 'setHint':
      return { ...state, hints: { ...state.hints, [a.key]: a.show } };
    case 'gapAnswered': {
      if (!state.session) return state;
      const s = state.session;
      const oldFact = s.gapAnswers?.[a.reqId]?.factId;
      const dropped = new Set(oldFact ? s.extraSuggestions.filter((x) => x.sources.includes(oldFact)).map((x) => x.id) : []);
      const decisions = Object.fromEntries(Object.entries(s.decisions).filter(([id]) => !dropped.has(id)));
      // Accepting one of the new bullet points puts the requirement on the resume.
      const resolved = a.suggestions.map((x) => x.id);
      const requirements = s.requirements?.map((r) =>
        r.id === a.reqId ? { ...r, base: a.base, evidence: a.evidence, resolvedBy: [...r.resolvedBy.filter((id) => !dropped.has(id)), ...resolved] } : r,
      );
      return {
        ...state,
        facts: [...state.facts.filter((f) => f.id !== oldFact && f.id !== a.fact.id), a.fact],
        session: {
          ...s,
          requirements,
          decisions,
          extraSuggestions: [...s.extraSuggestions.filter((x) => !dropped.has(x.id)), ...a.suggestions],
          gapAnswers: { ...s.gapAnswers, [a.reqId]: { answer: a.answer, factId: a.fact.id } },
        },
      };
    }
    case 'updateRequirement': {
      if (!state.session?.requirements) return state;
      const requirements = state.session.requirements.map((r) => (r.id === a.reqId ? { ...r, base: a.base, evidence: a.evidence } : r));
      return { ...state, session: { ...state.session, requirements } };
    }
    case 'setUser':
      return { ...state, user: a.user };
    case 'loadSaved': {
      const hasData = a.data.facts.length > 0 && a.data.versions.length > 0;
      if (!hasData) return state;
      return { ...state, ...a.data, stage: 'app', view: a.data.session ? 'tailor' : 'profile', hints: { ...state.hints, howTo: false } };
    }
  }
}

const Ctx = createContext<{ state: State; dispatch: Dispatch<Action> } | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  return <Ctx.Provider value={{ state, dispatch }}>{children}</Ctx.Provider>;
}

export function useStore() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useStore outside provider');
  return v;
}
