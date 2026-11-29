// Checks that every relative link in the Markdown files resolves to a file, and (with --live) that the public links answer 200.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const live = process.argv.includes('--live');
const md = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    if (
      ['node_modules', 'dist', '.git', 'coverage', 'playwright-report', 'test-results'].includes(n)
    )
      continue;
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (n.endsWith('.md')) md.push(p);
  }
};
walk('.');

const problems = [];
const external = new Set();
for (const file of md) {
  const text = readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '');
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = m[1];
    if (/^https?:\/\//.test(target)) {
      external.add(target);
      continue;
    }
    if (target.startsWith('#') || target.startsWith('mailto:')) continue;
    const path = target.split('#')[0];
    if (path && !existsSync(resolve(dirname(file), path)))
      problems.push(`${file}: ${target} does not exist`);
  }
}
if (live) {
  const targets = [...external].filter((u) => !u.includes('localhost'));
  for (const url of targets) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      if (res.status !== 200) problems.push(`${url} answered ${res.status}`);
      else console.log(`200 ${url}`);
    } catch (e) {
      problems.push(`${url} could not be reached: ${e.message}`);
    }
  }
}
if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(
  `Links: ${md.length} Markdown files, ${external.size} external links${live ? ' checked live' : ' (not fetched; use --live)'}, all relative links resolve.`,
);
