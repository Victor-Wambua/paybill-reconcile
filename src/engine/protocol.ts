import type { ReconService } from './service';

/** The only service methods the page may call. The worker refuses any other name. */
export const EXPOSED = [
  'getState',
  'setOperator',
  'saveSettings',
  'selectPeriod',
  'createPeriod',
  'inspectStatement',
  'inspectOwed',
  'previewStatement',
  'previewOwed',
  'importStatement',
  'importOwed',
  'runMatching',
  'matchSummary',
  'listRows',
  'viewCounts',
  'getRow',
  'searchAccounts',
  'decide',
  'bulkAccept',
  'reconciliation',
  'customerLines',
  'customerStatement',
  'exportCsv',
  'closePeriod',
  'reopenPeriod',
  'auditLog',
  'resetAll',
  'flush',
] as const satisfies readonly (keyof ReconService)[];

export type Exposed = (typeof EXPOSED)[number];

export interface WireError {
  code: string;
  message: string;
  detail?: unknown;
}

export type Request = { id: number; method: Exposed; args: unknown[] };
export type Response =
  { id: number; ok: true; result: unknown } | { id: number; ok: false; error: WireError };
export type ProgressMessage = {
  id: number;
  progress: { stage: string; done: number; total: number };
};
export type ReadyMessage = { ready: true } | { ready: false; error: WireError };
