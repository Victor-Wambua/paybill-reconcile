import { useState } from 'react';
import { Dialog } from './components';
import { AppProvider, useApp } from './context';
import { DataPage } from './pages/Data';
import { HelpPage, ResetDialog } from './pages/Help';
import { HomePage } from './pages/Home';
import { ReconcilePage } from './pages/Reconcile';
import { ReviewPage } from './pages/Review';
import { href, useRoute } from './router';
import { count } from './format';
import { REPO_URL, s } from './strings';

const NAV: { page: string; label: string }[] = [
  { page: 'home', label: s.nav.home },
  { page: 'data', label: s.nav.data },
  { page: 'review', label: s.nav.review },
  { page: 'reconcile', label: s.nav.reconcile },
  { page: 'help', label: s.nav.help },
];

function Logo() {
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true" focusable="false">
      <rect width="512" height="512" rx="96" fill="currentColor" />
      <path
        d="M128 392V120h60M128 392h256"
        stroke="var(--paper)"
        strokeWidth="26"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M176 330l64-64 48 48 80-96"
        stroke="var(--paper)"
        strokeWidth="34"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

function Shell() {
  const route = useRoute();
  const app = useApp();
  const [details, setDetails] = useState(false);
  const [reset, setReset] = useState(false);
  const awaiting = app.app?.counts.awaiting ?? 0;

  return (
    <>
      <a
        className="skip"
        href="#main"
        onClick={(e) => {
          // The address uses the hash for pages, so the link must not change it.
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        {s.skip}
      </a>
      <header>
        <div className="topbar">
          <div className="frame">
            <a className="brand" href={href('home')}>
              <Logo />
              {s.appName}
            </a>
            <span className="spacer" />
            {app.app && (
              <span className="who muted">
                Working as <strong>{app.app.operator}</strong>
              </span>
            )}
          </div>
        </div>
        <div className="demo-banner">
          <div className="frame">
            <p>
              {s.banner.line}
              <span className="hide-xs"> {s.banner.lineMore}</span>
            </p>
            <button type="button" className="btn small" onClick={() => setDetails(true)}>
              {s.banner.details}
            </button>
          </div>
        </div>
      </header>
      <nav className="nav" aria-label="Main">
        <ul>
          {NAV.map((n) => (
            <li key={n.page}>
              <a href={href(n.page)} aria-current={route.page === n.page ? 'page' : undefined}>
                {n.label}
                {n.page === 'review' && awaiting > 0 && app.app?.matched && (
                  <span className="count"> {count(awaiting)}</span>
                )}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <main id="main" tabIndex={-1} className={app.busy ? 'busy' : undefined}>
        <div className="frame">
          <div role="status" aria-live="polite" className="sr-only">
            {app.message}
          </div>
          {app.otherTab && (
            <div className="callout warn" role="status">
              <strong>This app is open in another tab</strong>
              <p>
                Each tab keeps its own copy and the last one to save wins, so decisions made in two
                tabs can overwrite each other. Work in one tab and close the other.
              </p>
            </div>
          )}
          {app.app && !app.app.storage.persisted && (
            <div className="callout warn" role="status">
              <strong>Not saved on this device</strong>
              <p>{app.app.storage.message}</p>
            </div>
          )}
          {route.page === 'home' && <HomePage />}
          {route.page === 'data' && <DataPage />}
          {route.page === 'review' && <ReviewPage />}
          {route.page === 'reconcile' && <ReconcilePage />}
          {route.page === 'help' && <HelpPage />}
        </div>
      </main>
      <Dialog open={details} onClose={() => setDetails(false)} title={s.banner.title}>
        {s.banner.body.map((p) => (
          <p key={p}>{p}</p>
        ))}
        <h3>{s.banner.tryTitle}</h3>
        <ol className="steps">
          {s.tryThis.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ol>
        <div className="btn-row">
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              setDetails(false);
              setReset(true);
            }}
          >
            {s.banner.reset}
          </button>
          <a className="btn" href={REPO_URL}>
            {s.banner.source}
          </a>
        </div>
        <p className="muted small">{s.banner.resetNote}</p>
      </Dialog>
      <ResetDialog open={reset} onClose={() => setReset(false)} />
    </>
  );
}

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
