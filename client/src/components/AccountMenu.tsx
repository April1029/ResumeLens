import { useCallback, useState } from 'react';
import { ApiError, deleteAccount, exportUrl, loadData, replaceData, signIn, signOut, signUp, userMessage } from '../lib/api';
import { useStore } from '../state/store';
import type { SaveStatus } from '../state/sync';
import { Button, Modal } from './ui';

const STATUS_TEXT: Record<SaveStatus, string> = { idle: '', saving: 'Saving…', saved: 'Saved', error: 'Not saved' };

/** Header control: "Sign in to save" when signed out; email, save status and account options when signed in. */
export function AccountMenu({ status, error }: { status: SaveStatus; error: string }) {
  const { state } = useStore();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      {state.user && status !== 'idle' && (
        <span className={`text-xs ${status === 'error' ? 'font-bold text-ink' : 'text-slate-500'}`} title={status === 'error' ? error : undefined} aria-live="polite">
          {STATUS_TEXT[status]}
        </span>
      )}
      <button className="text-xs font-bold underline decoration-2 underline-offset-2 hover:text-accent-strong" onClick={() => setOpen(true)}>
        {state.user ? 'Account' : 'Sign in to save'}
      </button>
      {open && <Modal title={state.user ? 'Your account' : 'Sign in to save your work'} onClose={close}>{state.user ? <AccountPanel onDone={close} /> : <SignInForm onDone={close} />}</Modal>}
    </>
  );
}

function SignInForm({ onDone }: { onDone: () => void }) {
  const { state, dispatch } = useStore();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const { user } = await (mode === 'in' ? signIn : signUp)({ email, password });
      dispatch({ type: 'setUser', user });
      const saved = await loadData();
      if (saved.facts.length && saved.versions.length) {
        dispatch({ type: 'loadSaved', data: saved });
        dispatch({ type: 'toast', text: 'Signed in. Your saved work is back.' });
      } else {
        // New or empty account: keep what's on screen, and save it now if it's the user's own work.
        if (state.mode === 'live' && state.facts.length) await replaceData({ facts: state.facts, versions: state.versions, applications: state.applications, learning: state.learning, session: state.session });
        dispatch({ type: 'toast', text: state.mode === 'live' ? 'Signed in. Your work will be saved.' : 'Signed in. Upload your own resume to start saving.' });
      }
      onDone();
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'invalid_credentials' ? 'That email and password don’t match.' : userMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="text-sm text-slate-600">Save your fact bank, versions and applications so they’re here next time. The sample (Jordan Lee) demo is never saved.</p>
      <label className="block text-sm font-medium">
        Email
        <input type="email" autoComplete="email" required className="mt-1 w-full rounded-lg border border-ink px-3 py-2 text-sm font-normal" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="block text-sm font-medium">
        Password
        <input
          type="password"
          autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
          required
          minLength={mode === 'up' ? 8 : undefined}
          className="mt-1 w-full rounded-lg border border-ink px-3 py-2 text-sm font-normal"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {mode === 'up' && <span className="mt-1 block text-xs font-normal text-slate-500">At least 8 characters.</span>}
      </label>
      {error && (
        <p role="alert" className="text-sm font-bold">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="text-xs font-bold underline decoration-2 underline-offset-2" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>
          {mode === 'in' ? 'New here? Create an account' : 'Have an account? Sign in'}
        </button>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Create account'}
        </Button>
      </div>
    </form>
  );
}

function AccountPanel({ onDone }: { onDone: () => void }) {
  const { state, dispatch } = useStore();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const out = async () => {
    setBusy(true);
    try {
      await signOut();
    } catch {
      // Signing out locally still makes sense if the server is unreachable.
    }
    dispatch({ type: 'setUser', user: null });
    dispatch({ type: 'reset' });
    onDone();
  };
  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await deleteAccount({ password });
      dispatch({ type: 'setUser', user: null });
      dispatch({ type: 'reset' });
      dispatch({ type: 'toast', text: 'Your account and everything saved in it were deleted.' });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'invalid_credentials' ? 'That password isn’t right.' : userMessage(e));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 text-sm">
      <p>
        Signed in as <strong>{state.user?.email}</strong>
      </p>
      <div className="flex flex-wrap gap-2">
        <a className="inline-flex items-center border-2 border-ink bg-paper px-3 py-1.5 text-sm font-bold hover:bg-accent-soft" href={exportUrl} download>
          Download my data
        </a>
        <Button onClick={out} disabled={busy}>Sign out</Button>
      </div>
      <div className="border-t border-ink pt-4">
        {confirmDelete ? (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void remove();
            }}
          >
            <p className="font-bold">Delete your account and everything saved in it? This can’t be undone.</p>
            <label className="block font-medium">
              Type your password to confirm
              <input type="password" autoComplete="current-password" required className="mt-1 w-full rounded-lg border border-ink px-3 py-2 font-normal" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            {error && (
              <p role="alert" className="font-bold">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="submit" variant="primary" disabled={busy || !password}>Delete everything</Button>
              <Button type="button" variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            </div>
          </form>
        ) : (
          <button className="text-xs font-bold underline decoration-2 underline-offset-2" onClick={() => setConfirmDelete(true)}>
            Delete my account…
          </button>
        )}
      </div>
    </div>
  );
}
