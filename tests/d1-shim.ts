import { DatabaseSync } from "node:sqlite";

type SqlValue = string | number | null | Uint8Array;

interface D1MetaLike {
  duration: number;
  size_after: number;
  rows_read: number;
  rows_written: number;
  last_row_id: number;
  changed_db: boolean;
  changes: number;
}

interface D1ResultLike<T = unknown> {
  results: T[];
  success: boolean;
  meta: D1MetaLike;
}

function normalizeParam(v: unknown): SqlValue {
  if (v === undefined || v === null) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number" || typeof v === "string") return v;
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  throw new TypeError(`Unsupported D1 bind parameter type: ${typeof v}`);
}

function plainRow(row: Record<string, unknown>): Record<string, unknown> {
  return { ...row };
}

/** 基于 Node 内置 node:sqlite 的 D1 最小兼容实现，供单元测试使用。 */
export class SqliteD1 {
  private db: DatabaseSync;

  constructor() {
    this.db = new DatabaseSync(":memory:");
    this.db.exec("PRAGMA foreign_keys = ON");
  }

  private meta(changes: number, lastRowId: number): D1MetaLike {
    return {
      duration: 0,
      size_after: 0,
      rows_read: 0,
      rows_written: changes,
      last_row_id: lastRowId,
      changed_db: changes > 0,
      changes,
    };
  }

  prepare(sql: string): ShimStatement {
    return new ShimStatement(this, sql, []);
  }

  async batch(statements: ShimStatement[]): Promise<D1ResultLike[]> {
    if (!Array.isArray(statements) || statements.length === 0) return [];
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map((s) => s.execSync());
      this.db.exec("COMMIT");
      return results;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        /* ignore rollback failure */
      }
      throw err;
    }
  }

  async exec(sql: string): Promise<{ count: number; duration: number; success: boolean }> {
    this.db.exec(sql);
    return { count: 1, duration: 0, success: true };
  }

  async dump(): Promise<ArrayBuffer> {
    return new ArrayBuffer(0);
  }

  /** 仅供 shim 内部控制台/测试读取底层数据库。 */
  get raw(): DatabaseSync {
    return this.db;
  }
}

export class ShimStatement {
  constructor(
    private owner: SqliteD1,
    public readonly sql: string,
    public readonly params: SqlValue[]
  ) {}

  bind(...params: unknown[]): ShimStatement {
    return new ShimStatement(this.owner, this.sql, params.map(normalizeParam));
  }

  private get statement() {
    return this.owner.raw.prepare(this.sql);
  }

  private isRead(): boolean {
    return this.statement.columns().length > 0;
  }

  execSync(): D1ResultLike {
    const stmt = this.statement;
    const args = this.params as never[];
    if (this.isRead()) {
      const rows = stmt.all(...args) as Record<string, unknown>[];
      return {
        results: rows.map(plainRow),
        success: true,
        meta: this.owner["meta"](0, 0),
      };
    }
    const res = stmt.run(...args);
    const changes = Number(res.changes ?? 0);
    const lastRowId = Number(res.lastInsertRowid ?? 0);
    return {
      results: [],
      success: true,
      meta: this.owner["meta"](changes, lastRowId),
    };
  }

  async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
    return this.execSync() as D1ResultLike<T>;
  }

  async first<T = unknown>(col?: string): Promise<T | null> {
    if (!this.isRead()) {
      this.execSync();
      return null;
    }
    const row = this.statement.get(...(this.params as never[])) as Record<string, unknown> | undefined;
    if (!row) return null;
    const plain = plainRow(row);
    if (col !== undefined) return (plain[col] ?? null) as T;
    return plain as T;
  }

  async run(): Promise<D1ResultLike> {
    return this.execSync();
  }

  async raw(): Promise<unknown[][]> {
    const stmt = this.statement;
    return stmt.all(...(this.params as never[])).map((row) => Object.values(row));
  }
}
