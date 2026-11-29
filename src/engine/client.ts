import type { ReconService } from './service';
import type {
  Exposed,
  ProgressMessage,
  ReadyMessage,
  Request,
  Response,
  WireError,
} from './protocol';

export class EngineError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly detail?: unknown,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

type Methods = { [K in Exposed]: ReconService[K] };
type Args<K extends Exposed> = Parameters<Methods[K]>;
type Result<K extends Exposed> = Awaited<ReturnType<Methods[K]>>;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: EngineError) => void;
  progress?: (stage: string, done: number, total: number) => void;
}

/**
 * The page's end of the channel to the worker. The worker, the SQLite engine and its WebAssembly file are not fetched
 * until something calls `start()` or `call()`, so the first screen carries none of them.
 */
export class Engine {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private seq = 0;
  private readonly pending = new Map<number, Pending>();

  get started(): boolean {
    return this.worker !== null;
  }

  start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      worker.onmessage = (event: MessageEvent<Response | ProgressMessage | ReadyMessage>) => {
        const msg = event.data;
        if ('ready' in msg) {
          if (msg.ready) resolve();
          else reject(new EngineError(msg.error.code, msg.error.message));
          return;
        }
        if ('progress' in msg) {
          this.pending
            .get(msg.id)
            ?.progress?.(msg.progress.stage, msg.progress.done, msg.progress.total);
          return;
        }
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.ok) p.resolve(msg.result);
        else p.reject(toError(msg.error));
      };
      worker.onerror = () => {
        const err = new EngineError(
          'internal',
          'The matching engine could not start in this browser.',
        );
        reject(err);
        for (const p of this.pending.values()) p.reject(err);
        this.pending.clear();
      };
    });
    return this.ready;
  }

  async call<K extends Exposed>(method: K, ...args: Args<K>): Promise<Result<K>> {
    return this.send(method, args, undefined);
  }

  async callWithProgress<K extends Exposed>(
    method: K,
    progress: (stage: string, done: number, total: number) => void,
    ...args: Args<K>
  ): Promise<Result<K>> {
    return this.send(method, args, progress);
  }

  private async send<K extends Exposed>(
    method: K,
    args: unknown[],
    progress: Pending['progress'],
  ): Promise<Result<K>> {
    await this.start();
    const worker = this.worker as Worker;
    const id = ++this.seq;
    return new Promise<Result<K>>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, progress });
      worker.postMessage({ id, method, args } satisfies Request);
    });
  }

  /** Asks the worker to write any unsaved change to storage now (used when the page is hidden). */
  flush(): void {
    this.worker?.postMessage({ type: 'flush' });
  }
}

function toError(e: WireError): EngineError {
  return new EngineError(e.code, e.message, e.detail);
}

export const engine = new Engine();
