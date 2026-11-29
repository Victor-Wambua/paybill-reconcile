import type { Database, SqlJsStatic, Statement } from 'sql.js';
import { mapDbError } from './errors';

export type Param = string | number | null;

/** A thin wrapper over sql.js: parameters are always bound, never spliced into the SQL text. */
export class Db {
  private readonly cache = new Map<string, Statement>();
  private depth = 0;

  constructor(private readonly db: Database) {}

  static create(SQL: SqlJsStatic, bytes?: Uint8Array): Db {
    const db = new Db(bytes ? new SQL.Database(bytes) : new SQL.Database());
    db.db.exec('PRAGMA foreign_keys = ON');
    return db;
  }

  private prep(sql: string): Statement {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.cache.set(sql, s);
    }
    return s;
  }

  all<T>(sql: string, params: Param[] = []): T[] {
    const s = this.prep(sql);
    s.bind(params);
    const out: T[] = [];
    while (s.step()) out.push(s.getAsObject() as T);
    s.reset();
    return out;
  }

  get<T>(sql: string, params: Param[] = []): T | undefined {
    const s = this.prep(sql);
    s.bind(params);
    const found = s.step() ? (s.getAsObject() as T) : undefined;
    s.reset();
    return found;
  }

  run(sql: string, params: Param[] = []): void {
    const s = this.prep(sql);
    s.bind(params);
    s.step();
    s.reset();
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  lastId(): number {
    return Number((this.db.exec('SELECT last_insert_rowid()')[0]?.values[0] ?? [0])[0]);
  }

  /** One transaction. Nested calls join the outer one. Any failure rolls everything back. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.db.exec('BEGIN');
    this.depth = 1;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        /* nothing open */
      }
      throw mapDbError(e);
    } finally {
      this.depth = 0;
    }
  }

  /** sql.js closes and reopens the database to export it: prepared statements and pragmas must be set up again. */
  export(): Uint8Array {
    const bytes = this.db.export();
    this.cache.clear();
    this.db.exec('PRAGMA foreign_keys = ON');
    return bytes;
  }

  close(): void {
    for (const s of this.cache.values()) s.free();
    this.cache.clear();
    this.db.close();
  }
}
