import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { maskPhone } from '../domain/normalize';
import type { AppState } from '../engine/api';
import { engine, EngineError } from '../engine/client';
import { hasSnapshot } from '../lib/idb';
import { s } from './strings';

export interface Ctx {
  app: AppState | null;
  /** The engine is loaded and the state has been read. */
  ready: boolean;
  /** Bumps after every change so pages re-read what they show. */
  revision: number;
  fullPhone: boolean;
  setFullPhone: (v: boolean) => void;
  phone: (raw: string) => string;
  ensure: () => Promise<AppState>;
  refresh: () => Promise<void>;
  announce: (msg: string) => void;
  busy: string | null;
  run: <T>(label: string, fn: () => Promise<T>) => Promise<T>;
  fatal: string | null;
  message: string;
  /** Another tab of this app is open in the same browser. */
  otherTab: boolean;
  engine: typeof engine;
}

const C = createContext<Ctx | null>(null);

export function useApp(): Ctx {
  const v = useContext(C);
  if (!v) throw new Error('useApp outside provider');
  return v;
}

/** A message a person can read, from any thrown value. */
export function messageOf(e: unknown): string {
  if (e instanceof EngineError) return e.message;
  if (e instanceof Error && e.message && !/^[A-Z][a-zA-Z]*Error/.test(e.message)) return e.message;
  return s.errors.generic;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [app, setApp] = useState<AppState | null>(null);
  const [revision, setRevision] = useState(0);
  const [fullPhone, setFullPhone] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [otherTab, setOtherTab] = useState(false);
  const starting = useRef<Promise<AppState> | null>(null);

  const load = useCallback(async () => {
    const state = await engine.call('getState');
    setApp(state);
    setRevision((r) => r + 1);
    return state;
  }, []);

  const ensure = useCallback(() => {
    starting.current ??= engine
      .start()
      .then(load)
      .catch((e: unknown) => {
        starting.current = null;
        setFatal(e instanceof EngineError ? e.message : s.errors.engine);
        throw e;
      });
    return starting.current;
  }, [load]);

  const refresh = useCallback(async () => {
    if (engine.started) await load();
  }, [load]);

  // A returning visitor with saved data gets the engine at once; a first visit loads nothing until asked.
  useEffect(() => {
    let alive = true;
    void hasSnapshot().then((has) => {
      if (alive && has) void ensure().catch(() => undefined);
    });
    return () => {
      alive = false;
    };
  }, [ensure]);

  // Write any unsaved change when the tab is hidden or closed.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') engine.flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', () => engine.flush());
    return () => document.removeEventListener('visibilitychange', onHide);
  }, []);

  // Two tabs each hold their own copy of the database and the last one to save wins. Say so, rather than lose work quietly.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('paybill-reconcile-tabs');
    channel.onmessage = (e: MessageEvent<string>) => {
      if (e.data === 'hello') channel.postMessage('present');
      setOtherTab(true);
    };
    channel.postMessage('hello');
    return () => channel.close();
  }, []);

  const announce = useCallback((msg: string) => {
    setMessage('');
    setTimeout(() => setMessage(msg), 50);
  }, []);

  const run = useCallback(async <T,>(label: string, fn: () => Promise<T>) => {
    setBusy(label);
    try {
      return await fn();
    } finally {
      setBusy(null);
    }
  }, []);

  const value = useMemo<Ctx>(
    () => ({
      app,
      ready: app !== null,
      revision,
      fullPhone,
      setFullPhone,
      phone: (raw: string) => (fullPhone ? raw : maskPhone(raw)),
      ensure,
      refresh,
      announce,
      busy,
      run,
      fatal,
      message,
      otherTab,
      engine,
    }),
    [app, revision, fullPhone, ensure, refresh, announce, busy, run, fatal, message, otherTab],
  );

  return <C.Provider value={value}>{children}</C.Provider>;
}

/** Reads something from the engine and reads it again after every change. */
export function useEngineQuery<T>(
  fn: () => Promise<T>,
  deps: unknown[],
  enabled = true,
): { data: T | null; error: string | null; loading: boolean } {
  const { revision, ready } = useApp();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });
  useEffect(() => {
    if (!ready || !enabled) return;
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- shows the loading state while the read starts
    setLoading(true);
    fnRef
      .current()
      .then((v) => {
        if (alive) {
          setData(v);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (alive) setError(messageOf(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, enabled, revision, ...deps]);
  return { data, error, loading };
}
