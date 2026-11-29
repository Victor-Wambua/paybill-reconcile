import { mkdirSync, writeFileSync } from 'node:fs';
import { generate } from './sample-gen.mjs';

const out = new URL('../public/samples/', import.meta.url);
mkdirSync(out, { recursive: true });
const s = generate({ rows: 2000, accounts: 1500, seed: 20261101 });
writeFileSync(new URL('statement.csv', out), s.statementCsv);
writeFileSync(new URL('accounts.csv', out), s.accountsCsv);
console.log(`statement.csv: ${s.rows} rows, accounts.csv: ${s.accounts} accounts`);
