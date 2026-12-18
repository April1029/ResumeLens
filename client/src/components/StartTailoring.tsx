import { useState } from 'react';
import { useStore } from '../state/store';
import { Button } from './ui';
import { ReviewDialog } from './ReviewDialog';

export function StartTailoring({ profile = false }: { profile?: boolean }) {
  const { state, dispatch } = useStore();
  const [ask, setAsk] = useState(false);
  const resume = () => dispatch({ type: 'go', view: 'tailor' });
  return (
    <>
      <Button variant="primary" className={profile ? 'w-full' : ''}
        onClick={() => state.session ? setAsk(true) : resume()}>
        {profile ? 'Start a new tailoring' : 'New tailoring'}
      </Button>
      {ask && state.session && (
        <ReviewDialog title="Keep your current draft?" close={() => setAsk(false)}>
          <p>Your <strong>{state.session.company}</strong> draft is still open. Starting over will erase its unsaved edits and review decisions. Saved copies will stay in this session.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={resume}>Resume draft</Button>
            <Button onClick={() => { dispatch({ type: 'endSession' }); resume(); }}>Discard and start over</Button>
            <Button variant="ghost" onClick={() => setAsk(false)}>Cancel</Button>
          </div>
        </ReviewDialog>
      )}
    </>
  );
}
