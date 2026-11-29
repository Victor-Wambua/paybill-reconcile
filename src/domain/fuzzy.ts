/** Edit distance of one (substitution, insertion, deletion or adjacent swap), found through a deletion index. */

export type EditKind = 'substitution' | 'insertion' | 'deletion' | 'swap';

/** The edit that turns `a` into `b` (an 'insertion' adds a character to `a`), or null when they differ by more than one edit or are equal. */
export function singleEdit(a: string, b: string): EditKind | null {
  if (a === b) return null;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return null;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return 'substitution';
    if (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)) return 'swap';
    return null;
  }
  if (la > lb) return a.slice(i + 1) === b.slice(i) ? 'deletion' : null;
  return a.slice(i) === b.slice(i + 1) ? 'insertion' : null;
}

/** The string itself and every string made by deleting one character. */
function variants(s: string): string[] {
  const out = new Set<string>([s]);
  for (let i = 0; i < s.length; i++) out.add(s.slice(0, i) + s.slice(i + 1));
  return [...out];
}

export const MIN_FUZZY_LENGTH = 4;

export interface FuzzyHit {
  id: number;
  key: string;
  edit: EditKind;
}

export class FuzzyIndex {
  private readonly buckets = new Map<string, number[]>();
  private readonly keys = new Map<number, string>();

  add(id: number, key: string): void {
    if (key.length < MIN_FUZZY_LENGTH) return;
    this.keys.set(id, key);
    for (const v of variants(key)) {
      const list = this.buckets.get(v);
      if (list) list.push(id);
      else this.buckets.set(v, [id]);
    }
  }

  /** Every indexed key exactly one edit away from `query`. Deterministic order (by id). */
  find(query: string): FuzzyHit[] {
    if (query.length < MIN_FUZZY_LENGTH) return [];
    const seen = new Set<number>();
    const hits: FuzzyHit[] = [];
    for (const v of variants(query)) {
      for (const id of this.buckets.get(v) ?? []) {
        if (seen.has(id)) continue;
        seen.add(id);
        const key = this.keys.get(id) ?? '';
        const edit = singleEdit(query, key);
        if (edit) hits.push({ id, key, edit });
      }
    }
    return hits.sort((x, y) => x.id - y.id);
  }
}
