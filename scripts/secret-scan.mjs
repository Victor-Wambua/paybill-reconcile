// A small secret scan: looks for key-shaped strings in tracked files. The repo is meant to hold no secrets at all.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PATTERNS = [
  ['private key block', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['AWS access key id', /\bAKIA[0-9A-Z]{16}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  [
    'generic secret assignment',
    /\b(?:secret|passkey|api[_-]?key|token|password)\s*[:=]\s*['"][A-Za-z0-9+/_-]{20,}['"]/i,
  ],
  ['bearer token', /\bBearer\s+[A-Za-z0-9._-]{30,}\b/],
];

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);
const hits = [];
for (const f of files) {
  if (
    /\.(png|jpg|jpeg|gif|ico|woff2?|wasm|lock)$/.test(f) ||
    f === 'package-lock.json' ||
    f.startsWith('public/samples/')
  )
    continue;
  let text;
  try {
    text = readFileSync(f, 'utf8');
  } catch {
    continue;
  }
  for (const [name, re] of PATTERNS) if (re.test(text)) hits.push(`${f}: ${name}`);
}
if (hits.length > 0) {
  console.error(`Possible secrets found:\n${hits.join('\n')}`);
  process.exit(1);
}
console.log(`Secret scan: ${files.length} tracked files checked, nothing found.`);
