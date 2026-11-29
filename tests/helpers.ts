import { buildIndex } from '../src/domain/rules';
import {
  DEFAULT_SETTINGS,
  type AccountRec,
  type InvoiceRec,
  type KnownPhone,
  type MatchSettings,
  type PaymentInput,
} from '../src/domain/types';

export const day = (iso: string): number => Date.parse(`${iso}T09:00:00Z`);

export const accounts: AccountRec[] = [
  { id: 1, accountNo: 'ZF1042', customerName: 'Grace Wanjiru' },
  { id: 2, accountNo: 'ZF1043', customerName: 'Peter Otieno' },
  { id: 3, accountNo: 'ZF2001', customerName: 'Amina Hassan' },
  { id: 4, accountNo: 'ZF-3001', customerName: 'Joseph Kamau' },
  { id: 5, accountNo: 'ZF3001', customerName: 'Joyce Kamau' },
  { id: 6, accountNo: 'ZF5555', customerName: 'Mary Achieng' },
];

export const invoices: InvoiceRec[] = [
  { id: 10, accountId: 1, number: 'INV-1', outstandingCents: 250000, dueDate: '2026-11-05' },
  { id: 11, accountId: 2, number: 'INV-2', outstandingCents: 180000, dueDate: '2026-11-05' },
  { id: 12, accountId: 3, number: 'INV-3', outstandingCents: 99900, dueDate: '2026-11-05' },
  { id: 13, accountId: 6, number: 'INV-4', outstandingCents: 99900, dueDate: '2026-11-07' },
  { id: 14, accountId: 4, number: 'INV-5', outstandingCents: 320000, dueDate: '2026-11-05' },
];

export const payment = (over: Partial<PaymentInput>): PaymentInput => ({
  id: 1,
  amountCents: 250000,
  completedAt: day('2026-11-06'),
  account: '',
  name: '',
  phone: '',
  ...over,
});

export function index(opts: { settings?: Partial<MatchSettings>; phones?: KnownPhone[] } = {}) {
  const settings: MatchSettings = {
    ...DEFAULT_SETTINGS,
    ...opts.settings,
    autoAccept: { ...DEFAULT_SETTINGS.autoAccept, ...opts.settings?.autoAccept },
  };
  return buildIndex(accounts, invoices, opts.phones ?? [], settings);
}
