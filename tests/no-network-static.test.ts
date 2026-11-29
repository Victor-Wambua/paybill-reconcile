import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

const files = walk('src');
const source = (p: string) => readFileSync(p, 'utf8');
/** Comments may mention these words; code may not use them. */
const code = (p: string) =>
  source(p)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    // The one outbound address is the link to the source code, which the visitor may click. It is never fetched.
    .replace(
      /^export const REPO_URL = 'https:\/\/github\.com\/Victor-Wambua\/paybill-reconcile';$/m,
      '',
    );

describe('the app never talks to another host (static proof; the browser proof is e2e/no-network.spec.ts)', () => {
  it('has source files to check', () => expect(files.length).toBeGreaterThan(10));

  it.each([
    ['XMLHttpRequest', /\bXMLHttpRequest\b/],
    ['sendBeacon', /\bsendBeacon\b/],
    ['WebSocket', /\bWebSocket\b/],
    ['EventSource', /\bEventSource\b/],
    ['importScripts', /\bimportScripts\b/],
    ['an absolute URL', /https?:\/\//],
    ['a protocol-relative URL', /['"`]\/\/[a-z]/i],
    ['an iframe', /<iframe|createElement\(['"]iframe/],
  ])('uses no %s', (_name, pattern) => {
    const hits = files.filter((f) => pattern.test(code(f)));
    expect(hits).toEqual([]);
  });

  it('uses fetch only to read its own sample files and the service worker, with relative addresses', () => {
    const users = files.filter((f) => /\bfetch\s*\(/.test(code(f)));
    expect(users.map((f) => f.replaceAll('\\', '/'))).toEqual(['src/ui/samples.ts']);
    for (const f of users) expect(code(f)).not.toMatch(/fetch\s*\(\s*['"`](?:https?:)?\/\//);
  });
});

describe('the app has no way to run text as code or markup', () => {
  it.each([
    ['dangerouslySetInnerHTML', /dangerouslySetInnerHTML/],
    ['innerHTML or outerHTML', /\.(?:inner|outer)HTML\b/],
    ['insertAdjacentHTML', /insertAdjacentHTML/],
    ['eval', /\beval\s*\(/],
    ['new Function', /new\s+Function\b/],
    ['document.write', /document\.write/],
    ['setTimeout with a string', /setTimeout\s*\(\s*['"`]/],
  ])('uses no %s', (_name, pattern) => {
    expect(files.filter((f) => pattern.test(code(f)))).toEqual([]);
  });

  it('keeps nothing in localStorage or sessionStorage: the only store is IndexedDB, in the worker', () => {
    expect(files.filter((f) => /\b(?:localStorage|sessionStorage)\b/.test(code(f)))).toEqual([]);
  });
});

describe('every SQL string binds its values', () => {
  const ALLOWED = new Set([
    'ROW_COLUMNS',
    'where',
    'order',
    'scope',
    'ReconService.ITEM_SQL',
    'this.viewWhere(view)',
    'this.viewWhere(v)',
    'this.viewWhere(q.view)',
    "chunk.map((n) => Number(n)).join(',')",
    'params.length',
  ]);
  it('only interpolates fixed fragments into SQL text', () => {
    const text = source('src/engine/service.ts');
    const templates = text.match(/`[^`]*`/g) ?? [];
    const sql = templates.filter((t) => /\b(?:SELECT|INSERT|UPDATE|DELETE)\b/.test(t));
    expect(sql.length).toBeGreaterThan(10);
    const interpolated = sql.flatMap((t) =>
      [...t.matchAll(/\$\{([^}]*)\}/g)].map((m) => (m[1] ?? '').trim()),
    );
    expect(interpolated.filter((e) => !ALLOWED.has(e))).toEqual([]);
  });
  it('has no string concatenation into run, all or get calls', () => {
    const text = code('src/engine/service.ts');
    expect(text).not.toMatch(/\.(?:run|all|get)\s*\(\s*['"][^'"]*['"]\s*\+/);
    expect(text).not.toMatch(
      /\.(?:run|all|get)\s*\(\s*`[^`]*\$\{[^}]*(?:search|name|text|account|receipt|why|label)[^}]*\}/i,
    );
  });
});
