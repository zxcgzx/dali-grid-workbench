import {DatabaseSync} from 'node:sqlite';

/** Execute the production SQL against SQLite, with the D1 prepared-statement API.
 * This adapter deliberately does not special-case SQL or return canned rows.
 */
export class ReviewTestD1 {
  constructor(filename = ':memory:') {
    this.sqlite = new DatabaseSync(filename);
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
    this.calls = [];
  }

  prepare(sql) {
    if (typeof sql !== 'string' || !sql.trim()) throw new TypeError('Expected SQL text');
    return new ReviewStatement(this, sql);
  }

  async batch(statements) {
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map(statement => {
        if (!(statement instanceof ReviewStatement) || statement.database !== this) throw new TypeError('Foreign D1 statement');
        return statement.execute();
      });
      this.sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      this.sqlite.exec('ROLLBACK');
      throw error;
    }
  }

  // Production may request a primary-consistent D1 session. SQLite has one
  // authoritative connection, so the same interface provides that guarantee.
  withSession() { return this; }
  getBookmark() { return null; }

  async exec(sql) {
    const start = performance.now();
    this.sqlite.exec(sql);
    return {count: 1, duration: performance.now() - start};
  }

  close() { this.sqlite.close(); }
}

class ReviewStatement {
  constructor(database, sql, values = []) {
    this.database = database;
    this.sql = sql;
    this.values = values;
  }

  bind(...values) {
    for (const value of values) {
      if (value === undefined || typeof value === 'boolean' || (typeof value === 'object' && value !== null && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer))) {
        throw new TypeError('Unsupported D1 binding');
      }
    }
    return new ReviewStatement(this.database, this.sql, values);
  }

  execute() {
    const start = performance.now();
    this.database.calls.push({sql: this.sql, values: [...this.values]});
    const query = this.database.sqlite.prepare(this.sql);
    const values = this.values.map(value => value instanceof ArrayBuffer ? new Uint8Array(value) : value);
    const columns = query.columns();
    let rows = [], info;
    if (columns.length) {
      rows = query.all(...values).map(row => ({...row}));
      const state = this.database.sqlite.prepare('SELECT changes() AS changes, last_insert_rowid() AS last_row_id').get();
      info = {changes: /^(?:\s|--[^\n]*\n)*(?:SELECT|WITH\b[^]*?SELECT)/i.test(this.sql) ? 0 : Number(state.changes), lastInsertRowid: Number(state.last_row_id)};
    } else {
      info = query.run(...values);
    }
    return {
      success: true,
      results: rows,
      meta: {
        changes: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid),
        duration: performance.now() - start,
        rows_read: rows.length,
        rows_written: Number(info.changes),
        changed_db: Number(info.changes) > 0,
      },
    };
  }

  async all() { return this.execute(); }
  async run() { return this.execute(); }
  async first(column) {
    const row = this.execute().results[0];
    if (!row) return null;
    if (column === undefined) return row;
    if (!Object.hasOwn(row, column)) throw new Error('D1 column not found: ' + column);
    return row[column];
  }
  async raw({columnNames = false} = {}) {
    const query = this.database.sqlite.prepare(this.sql);
    const columns = query.columns().map(column => column.name);
    const rows = this.execute().results.map(row => columns.map(column => row[column]));
    return columnNames ? [columns, ...rows] : rows;
  }
}
