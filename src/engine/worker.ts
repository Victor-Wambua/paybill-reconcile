/// <reference lib="webworker" />
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { clearSnapshot, loadSnapshot, saveSnapshot } from '../lib/idb';
import { AppError, mapDbError } from './errors';
import {
  EXPOSED,
  type Exposed,
  type ProgressMessage,
  type ReadyMessage,
  type Request,
  type Response,
} from './protocol';
import { ReconService } from './service';

const scope = self as unknown as DedicatedWorkerGlobalScope;

let service: ReconService | null = null;
let starting: Promise<ReconService> | null = null;

function start(): Promise<ReconService> {
  starting ??= (async () => {
    const SQL = await initSqlJs({ locateFile: () => wasmUrl });
    const svc = await ReconService.open({
      SQL,
      persistence: { load: loadSnapshot, save: saveSnapshot, clear: clearSnapshot },
      clock: () => Date.now(),
    });
    service = svc;
    return svc;
  })();
  return starting;
}

// A change is written to storage a moment later. Make sure the last one is written when the page is leaving.
scope.addEventListener('message', async (event: MessageEvent<Request | { type: 'flush' }>) => {
  const msg = event.data;
  if ('type' in msg) {
    await service?.flush();
    return;
  }
  const { id, method, args } = msg;
  const reply = (r: Response) => scope.postMessage(r);
  try {
    if (!EXPOSED.includes(method)) throw new AppError('invalid', 'Unknown request.');
    const svc = await start();
    const fn = svc[method as Exposed] as (...a: unknown[]) => unknown;
    const callArgs =
      method === 'runMatching'
        ? [
            (stage: string, done: number, total: number) =>
              scope.postMessage({ id, progress: { stage, done, total } } satisfies ProgressMessage),
          ]
        : args;
    const result = await fn.apply(svc, callArgs);
    reply({ id, ok: true, result });
  } catch (e) {
    const err = e instanceof AppError ? e : mapDbError(e);
    reply({ id, ok: false, error: { code: err.code, message: err.message, detail: err.detail } });
  }
});

start().then(
  () => scope.postMessage({ ready: true } satisfies ReadyMessage),
  (e: unknown) => {
    const err = e instanceof AppError ? e : mapDbError(e);
    scope.postMessage({
      ready: false,
      error: { code: err.code, message: err.message },
    } satisfies ReadyMessage);
  },
);
