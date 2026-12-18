import { StoreProvider, useStore, type View } from './state/store';
import { Onboarding } from './screens/Onboarding';
import { Profile } from './screens/Profile';
import { EditFacts } from './screens/EditFacts';
import { Tailor } from './screens/tailor/Tailor';
import { Toast } from './components/Toast';
import { Logo } from './components/ui';
import { AccountMenu } from './components/AccountMenu';
import { useAccountSync } from './state/sync';

const TABS: { id: View; label: string }[] = [
  { id: 'profile', label: 'Profile' },
  { id: 'tailor', label: 'Tailor' },
];

function Shell() {
  const { state, dispatch } = useStore();
  const sync = useAccountSync();
  if (state.stage === 'onboarding')
    return (
      <>
        <Onboarding sync={sync} />
        <Toast />
      </>
    );
  // Edit facts lives under the Profile tab.
  const tab: View = state.view === 'facts' ? 'profile' : state.view;
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-5 border-b-2 border-ink bg-paper px-4 py-2.5">
        <Logo size="sm" />
        <nav aria-label="Main" className="flex gap-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => dispatch({ type: 'go', view: t.id })}
              className={`border-2 px-3 py-1.5 text-sm font-bold ${tab === t.id ? 'border-ink bg-accent-soft' : 'border-transparent hover:border-ink hover:bg-cream'}`}
            >
              {t.label}
              {t.id === 'tailor' && state.session && <span className="ml-1.5 inline-block h-2 w-2 rounded-full bg-accent-strong align-middle" aria-label="(in progress)" />}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <AccountMenu {...sync} />
          {!state.user && (
            <button
              className="text-xs font-bold underline decoration-2 underline-offset-2 hover:text-accent-strong"
              title="Clears this browser’s copy. Sign in first if you want to keep it."
              onClick={() => dispatch({ type: 'reset' })}
            >
              Start over
            </button>
          )}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-auto">
        {state.view === 'profile' && <Profile />}
        {state.view === 'facts' && <EditFacts />}
        {state.view === 'tailor' && <Tailor />}
      </div>
      <Toast />
    </div>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <Shell />
    </StoreProvider>
  );
}
