import { useEffect, useRef, useState } from 'react';
import { currentUser, loadData, replaceData, userMessage, type UserData } from '../lib/api';
import { useStore, type State } from './store';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

const snapshot = (s: State): UserData => ({ facts: s.facts, versions: s.versions, applications: s.applications, learning: s.learning, session: s.session });

/**
 * Accounts: on load, restore the signed-in user's saved work. While signed in, save the user's own (live) work
 * a second after it changes. The scripted demo is never saved.
 */
export function useAccountSync(): { status: SaveStatus; error: string } {
  const { state, dispatch } = useStore();
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [error, setError] = useState('');
  const lastSaved = useRef<string>('');

  // Restore on first load.
  useEffect(() => {
    const ctl = new AbortController();
    (async () => {
      try {
        const user = await currentUser({ signal: ctl.signal });
        if (!user) return;
        dispatch({ type: 'setUser', user });
        const data = await loadData({ signal: ctl.signal });
        lastSaved.current = JSON.stringify(data);
        dispatch({ type: 'loadSaved', data });
      } catch {
        // Offline or no server: the app still works, it just doesn't save.
      }
    })();
    return () => ctl.abort();
  }, [dispatch]);

  // Save after changes.
  const data = snapshot(state);
  const json = JSON.stringify(data);
  const canSave = !!state.user && state.mode === 'live' && state.facts.length > 0;
  useEffect(() => {
    if (!canSave || json === lastSaved.current) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setStatus('saving');
      try {
        await replaceData(JSON.parse(json) as UserData, { signal: ctl.signal });
        lastSaved.current = json;
        setStatus('saved');
        setError('');
      } catch (e) {
        if (ctl.signal.aborted) return;
        setStatus('error');
        setError(userMessage(e));
      }
    }, 1000);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [canSave, json]);

  // Forget what was saved when the user changes, so the next account gets a full save.
  useEffect(() => {
    if (!state.user) lastSaved.current = '';
  }, [state.user]);

  return { status: canSave ? status : 'idle', error };
}
