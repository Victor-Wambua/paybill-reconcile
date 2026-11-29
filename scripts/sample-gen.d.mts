export interface Truth {
  receipt: string;
  scenario: string;
  accountNo: string | null;
  intent: string;
}
export function generate(opts: {
  rows: number;
  accounts: number;
  seed: number;
  monthStart?: string;
  monthDays?: number;
}): {
  statementCsv: string;
  accountsCsv: string;
  truth: Truth[];
  accounts: number;
  rows: number;
};
