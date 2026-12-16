/**
 * Native adapter tests.
 *
 * SQLite runs against a real temporary database through node:sqlite. The
 * MySQL, PostgreSQL, and Oracle adapters are driven through injected fake
 * drivers so the tests exercise batching, caps, value conversion, read-only
 * prologues, and rollback without requiring a server.
 *
 * @module test/driver-native-adapters.test
 */
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {describe, it} from 'node:test';

import {Mysql2Adapter, verifyMysqlPeerIdentity} from '../src/db/adapters/mysql2.js';
import {OracleAdapter} from '../src/db/adapters/oracle.js';
import {PostgresAdapter} from '../src/db/adapters/postgres.js';
import {SqliteAdapter} from '../src/db/adapters/sqlite.js';
import {sqliteNativeCapability} from '../src/db/driver-capabilities.js';

/** Detect the native SQLite security boundary once. */
const sqliteCapability = await sqliteNativeCapability();
let sqlite = null;
if (sqliteCapability.available) {
  try {
    sqlite = await import('node:sqlite');
  } catch {
    sqlite = null;
  }
}

/**
 * Create a temporary SQLite database.
 *
 * @returns {Promise<{directory: string, file: string, cleanup: () => Promise<void>}>} fixture.
 */
async function sqliteFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'ita-driver-sqlite-'));
  const file = join(directory, 'fixture.db');
  const database = new sqlite.DatabaseSync(file);
  try {
    database.exec('CREATE TABLE t(id INTEGER PRIMARY KEY, dec TEXT, u TEXT, b BLOB, nul TEXT)');
    database.exec("INSERT INTO t VALUES(9223372036854775807, '12345678901234567890.123456789', '中文😀', X'00FF', NULL)");
    database.exec("INSERT INTO t VALUES(2, '-0.0000000001', 'line1' || char(10) || 'line2', X'', '')");
  } finally {
    database.close();
  }
  return {directory, file, cleanup: () => rm(directory, {recursive: true, force: true})};
}

describe('MySQL peer identity for IP endpoints', () => {
  /**
   * The shape `getPeerCertificate(true)` returns (mysql2 skips checking it for
   * IP hosts, so the adapter verifies it itself).
   */
  const peerCertificate = (subjectaltname, commonName) => ({
    subjectaltname,
    subject: {CN: commonName},
    raw: Buffer.from('test-certificate'),
  });
  const streamWith = (certificate) => ({getPeerCertificate: () => certificate});

  it('accepts a certificate that covers a DNS identity', () => {
    const stream = streamWith(peerCertificate('DNS:mysql.p11.test, DNS:localhost', 'mysql.p11.test'));
    assert.equal(verifyMysqlPeerIdentity('mysql.p11.test', stream), null);
    assert.equal(verifyMysqlPeerIdentity('localhost', stream), null);
  });

  it('rejects an IP identity that the certificate does not cover', () => {
    const stream = streamWith(peerCertificate('DNS:mysql.p11.test, DNS:localhost', 'mysql.p11.test'));
    const error = verifyMysqlPeerIdentity('127.0.0.1', stream);
    assert.equal(error?.code, 'ERR_TLS_CERT_ALTNAME_INVALID');
    assert.match(error.message, /127\.0\.0\.1/u);
  });

  it('accepts an IP identity that the certificate does cover', () => {
    const stream = streamWith(peerCertificate('IP Address:127.0.0.1', 'mysql.p11.test'));
    assert.equal(verifyMysqlPeerIdentity('127.0.0.1', stream), null);
  });

  it('rejects a name that the certificate does not cover', () => {
    const stream = streamWith(peerCertificate('DNS:mysql.p11.test', 'mysql.p11.test'));
    assert.equal(verifyMysqlPeerIdentity('wrong.p11.test', stream)?.code, 'ERR_TLS_CERT_ALTNAME_INVALID');
  });

  it('fails closed when the peer certificate cannot be read', () => {
    for (const stream of [undefined, {}, {getPeerCertificate: () => ({})}, {getPeerCertificate: () => null}]) {
      assert.equal(verifyMysqlPeerIdentity('127.0.0.1', stream)?.code, 'ERR_TLS_CERT_ALTNAME_INVALID');
    }
  });
});

describe('native SQLite adapter (node:sqlite)', {skip: sqlite === null}, () => {
  it('reads real values through the child process with read-only enforcement', async () => {
    const fixture = await sqliteFixture();
    const adapter = new SqliteAdapter();
    try {
      const connection = {dialect: 'sqlite', file: fixture.file};
      const probe = await adapter.probe(connection);
      assert.equal(probe.available, true);
      assert.match(probe.executable, /node:sqlite/);
      const session = await adapter.connect(connection, {timeoutMs: 30_000});
      try {
        const result = await adapter.query(session, {sql: 'SELECT * FROM t ORDER BY id DESC', maxRows: 10, maxBytes: 1024 * 1024});
        assert.deepEqual(result.columns, ['id', 'dec', 'u', 'b', 'nul']);
        assert.equal(result.rows[0].id, '9223372036854775807');
        assert.equal(result.rows[0].dec, '12345678901234567890.123456789');
        assert.equal(result.rows[0].u, '中文😀');
        assert.equal(result.rows[0].b, '00ff');
        assert.equal(result.rows[0].nul, null);
        assert.equal(result.rows[1].nul, '');
        assert.equal(result.truncated, false);
      } finally {
        await adapter.close(session);
      }
    } finally {
      await fixture.cleanup();
    }
  });

  it('caps rows and reports truncation', async () => {
    const fixture = await sqliteFixture();
    const adapter = new SqliteAdapter();
    try {
      const session = await adapter.connect({dialect: 'sqlite', file: fixture.file}, {timeoutMs: 30_000});
      try {
        const result = await adapter.streamRead(session, {sql: 'SELECT id FROM t ORDER BY id DESC', maxRows: 1, maxBytes: 1024 * 1024});
        assert.deepEqual(result.rows, [{id: '9223372036854775807'}]);
        assert.equal(result.truncated, true);
        assert.equal(result.rowLimitExceeded, true);
        assert.equal(result.capReached, true);
      } finally {
        await adapter.close(session);
      }
    } finally {
      await fixture.cleanup();
    }
  });

  it('caps bytes in the child before transferring an oversized batch', async () => {
    const fixture = await sqliteFixture();
    const adapter = new SqliteAdapter();
    try {
      const session = await adapter.connect({dialect: 'sqlite', file: fixture.file}, {timeoutMs: 30_000});
      try {
        const result = await adapter.streamRead(session, {sql: 'SELECT dec FROM t ORDER BY id', maxRows: 10, maxBytes: 10});
        assert.equal(result.bytesReached, true);
        assert.equal(result.truncated, true);
        assert.equal(result.rows.length, 0);
      } finally {
        await adapter.close(session);
      }
    } finally {
      await fixture.cleanup();
    }
  });

  it('rejects a write before starting the child', async () => {
    const fixture = await sqliteFixture();
    const adapter = new SqliteAdapter();
    try {
      const session = await adapter.connect({dialect: 'sqlite', file: fixture.file}, {timeoutMs: 30_000});
      try {
        await assert.rejects(
          adapter.query(session, {sql: 'DELETE FROM t', maxRows: 10}),
          /只允许只读查询/,
        );
      } finally {
        await adapter.close(session);
      }
    } finally {
      await fixture.cleanup();
    }
  });

  it('reports a missing database file instead of pretending it is connected', async () => {
    const adapter = new SqliteAdapter();
    const probe = await adapter.probe({dialect: 'sqlite', file: '/nonexistent/dsh-phase1.db'});
    assert.equal(probe.available, false);
    assert.match(probe.reason, /不存在或不可读/);
  });
});

describe('native MySQL adapter (mysql2)', () => {
  it('streams rows and preserves DECIMAL, NULL, BIT and binary values', async () => {
    const fields = [
      {name: 'id', columnType: 3, flags: 0},
      {name: 'dec', columnType: 246, flags: 0},
      {name: 'nul', columnType: 253, flags: 0},
      {name: 'flag', columnType: 16, flags: 32},
      {name: 'bin', columnType: 253, flags: 128},
    ];
    const rows = [[1, '12345678901234567890.123456789', null, Buffer.from([1]), Buffer.from([0, 255])]];
    const state = {destroyed: false, ended: false, setSql: []};
    const stream = new Readable({objectMode: true, read() {}});
    setImmediate(() => {
      stream.emit('fields', fields);
      for (const row of rows) stream.push(row);
      stream.push(null);
    });
    const core = {
      query() {
        return {
          stream() {
            return stream;
          },
        };
      },
      destroy() { state.destroyed = true; },
    };
    const connection = {
      connection: core,
      on() {},
      async query(sql) { state.setSql.push(sql); return [{}, []]; },
      async end() { state.ended = true; },
      destroy() { state.destroyed = true; },
    };
    const adapter = new Mysql2Adapter({loadDriver: async () => ({default: {createConnection: async () => connection}})});
    const session = await adapter.connect({dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd'}, {password: 'secret', timeoutMs: 30_000});
    try {
      const result = await adapter.query(session, {sql: 'SELECT * FROM t', maxRows: 10, maxBytes: 1024 * 1024, password: 'secret'});
      assert.deepEqual(result.columns, ['id', 'dec', 'nul', 'flag', 'bin']);
      assert.deepEqual(result.rows[0], {id: '1', dec: '12345678901234567890.123456789', nul: null, flag: '1', bin: '00ff'});
      assert.equal(result.truncated, false);
      assert.ok(state.setSql.some((sql) => /SET SESSION TRANSACTION READ ONLY/.test(sql)));
      assert.ok(state.setSql.some((sql) => /NO_BACKSLASH_ESCAPES/.test(sql)));
    } finally {
      await adapter.close(session);
    }
  });

  it('destroys the connection when cancelled', async () => {
    const state = {destroyed: false};
    const connection = {
      connection: {query() { return {stream() { return new Readable({objectMode: true, read() {}}); }}; }, destroy() { state.destroyed = true; }},
      on() {},
      async query() { return [{}, []]; },
      async end() {},
      destroy() { state.destroyed = true; },
    };
    const adapter = new Mysql2Adapter({loadDriver: async () => ({default: {createConnection: async () => connection}})});
    const session = await adapter.connect({dialect: 'mysql'}, {password: 'x', timeoutMs: 30_000});
    await adapter.cancel(session);
    assert.equal(state.destroyed, true);
  });
});

describe('native PostgreSQL adapter (pg)', () => {
  it('uses a read-only cursor, preserves raw types and commits', async () => {
    const fields = [
      {name: 'id', dataTypeID: 20},
      {name: 'dec', dataTypeID: 1700},
      {name: 'ts', dataTypeID: 1114},
      {name: 'flag', dataTypeID: 16},
      {name: 'bin', dataTypeID: 17},
      {name: 'arr', dataTypeID: 1007},
    ];
    const rows = [['9223372036854775807', '12345678901234567890.123456789', '2026-11-23 18:00:00.123456', true, Buffer.from([0, 255]), [1, 2]]];
    const queries = [];
    class FakeClient {
      constructor(config) { this.config = config; this.ended = false; }
      async connect() {}
      on() {}
      async end() { this.ended = true; }
      get connection() { return {stream: {destroy() {}}}; }
      async query(text) {
        const sql = typeof text === 'string' ? text : text.text;
        queries.push(sql);
        if (sql === 'BEGIN' || sql.startsWith('SET') || sql.startsWith('DECLARE') || sql === 'CLOSE dsh_read_cursor' || sql === 'COMMIT' || sql === 'ROLLBACK') return {fields: [], rows: []};
        const fetch = /^FETCH FORWARD (\d+) FROM/.exec(sql);
        if (fetch !== null) return {fields, rows: rows.slice(0, Number(fetch[1]))};
        return {fields: [], rows: []};
      }
    }
    const adapter = new PostgresAdapter({loadDriver: async () => ({default: {Client: FakeClient, types: {getTypeParser() { return (value) => value; }}}})});
    const session = await adapter.connect({dialect: 'postgres', host: 'h', port: 5432, user: 'u', database: 'd'}, {password: 'secret', timeoutMs: 30_000});
    try {
      const result = await adapter.query(session, {sql: 'SELECT * FROM t', maxRows: 10, maxBytes: 1024 * 1024});
      assert.deepEqual(result.rows[0], {
        id: '9223372036854775807',
        dec: '12345678901234567890.123456789',
        ts: '2026-11-23 18:00:00.123456',
        flag: 't',
        bin: '\\x00ff',
        arr: '{1,2}',
      });
      assert.equal(result.truncated, false);
      assert.ok(queries.includes('SET default_transaction_read_only = on'));
      assert.ok(queries.includes('SET TRANSACTION READ ONLY'));
      assert.ok(queries.some((sql) => sql.startsWith('DECLARE dsh_read_cursor')));
      assert.ok(queries.includes('COMMIT'));
    } finally {
      await adapter.close(session);
    }
  });

  it('uses a bounded direct path for SHOW/EXPLAIN instead of an invalid cursor', async () => {
    const queries = [];
    class FakeClient {
      constructor(config) { this.config = config; this.ended = false; }
      async connect() {}
      on() {}
      async end() { this.ended = true; }
      get connection() { return {stream: {destroy() {}}}; }
      async query(text) {
        const sql = typeof text === 'string' ? text : text.text;
        queries.push(sql);
        if (sql === 'BEGIN' || sql.startsWith('SET') || sql === 'COMMIT' || sql === 'ROLLBACK') return {fields: [], rows: []};
        return {fields: [{name: 'QUERY PLAN', dataTypeID: 25}], rows: [['Seq Scan']]};
      }
    }
    const adapter = new PostgresAdapter({loadDriver: async () => ({default: {Client: FakeClient, types: {getTypeParser() { return (value) => value; }}}})});
    const session = await adapter.connect({dialect: 'postgres'}, {password: 'x', timeoutMs: 30_000});
    try {
      const result = await adapter.streamRead(session, {sql: 'EXPLAIN SELECT 1', maxRows: 10, maxBytes: 1024 * 1024});
      assert.deepEqual(result.rows, [{'QUERY PLAN': 'Seq Scan'}]);
      assert.equal(result.consistency.level, 'single-statement-buffered');
      assert.ok(!queries.some((sql) => sql.startsWith('DECLARE dsh_read_cursor')));
      assert.ok(queries.includes('COMMIT'));
    } finally {
      await adapter.close(session);
    }
  });

  it('caps rows, rolls back, and reports truncation', async () => {
    const fields = [{name: 'id', dataTypeID: 20}];
    const queries = [];
    class FakeClient {
      constructor(config) { this.config = config; this.ended = false; }
      async connect() {}
      on() {}
      async end() { this.ended = true; }
      get connection() { return {stream: {destroy() {}}}; }
      async query(text) {
        const sql = typeof text === 'string' ? text : text.text;
        queries.push(sql);
        if (sql === 'BEGIN' || sql.startsWith('SET') || sql.startsWith('DECLARE') || sql === 'CLOSE dsh_read_cursor' || sql === 'COMMIT' || sql === 'ROLLBACK') return {fields: [], rows: []};
        const fetch = /^FETCH FORWARD (\d+) FROM/.exec(sql);
        if (fetch !== null) return {fields, rows: [['1'], ['2'], ['3']].slice(0, Number(fetch[1]))};
        return {fields: [], rows: []};
      }
    }
    const adapter = new PostgresAdapter({loadDriver: async () => ({default: {Client: FakeClient, types: {getTypeParser() { return (value) => value; }}}})});
    const session = await adapter.connect({dialect: 'postgres'}, {password: 'x', timeoutMs: 30_000});
    try {
      const result = await adapter.query(session, {sql: 'SELECT id FROM t', maxRows: 2, maxBytes: 1024 * 1024});
      assert.deepEqual(result.rows, [{id: '1'}, {id: '2'}]);
      assert.equal(result.rowLimitExceeded, true);
      assert.equal(result.truncated, true);
      assert.ok(queries.includes('ROLLBACK'));
    } finally {
      await adapter.close(session);
    }
  });
});

describe('native Oracle adapter (oracledb Thin)', () => {
  it('sets NLS, reads a result set in batches and keeps NUMBER/DATE as text', async () => {
    const calls = [];
    let options = null;
    const oracledb = {
      thin: true,
      DB_TYPE_NUMBER: 'NUMBER',
      DB_TYPE_DATE: 'DATE',
      DB_TYPE_TIMESTAMP: 'TIMESTAMP',
      DB_TYPE_TIMESTAMP_TZ: 'TIMESTAMP_TZ',
      DB_TYPE_TIMESTAMP_LTZ: 'TIMESTAMP_LTZ',
      DB_TYPE_CLOB: 'CLOB',
      DB_TYPE_NCLOB: 'NCLOB',
      DB_TYPE_BOOLEAN: 'BOOLEAN',
      STRING: 'VARCHAR',
      OUT_FORMAT_ARRAY: 4001,
      async getConnection() { return new FakeConnection(); },
    };
    const rows = [
      ['1234567890123456789012345678.123456789', '2026-11-23 18:00:00.123456', Buffer.from([0, 255])],
      ['2', '2026-01-02 00:00:00.000001', null],
    ];
    class FakeResultSet {
      constructor() { this.rows = [...rows]; this.closed = false; }
      async getRows(count) { return this.rows.splice(0, count); }
      async close() { this.closed = true; }
    }
    class FakeConnection {
      constructor() { this.thin = true; this.callTimeout = 0; this.closed = false; this.rolled = 0; }
      async execute(sql, _binds, executeOptions) {
        calls.push(sql);
        if (sql.startsWith('ALTER SESSION') || sql === 'SET TRANSACTION READ ONLY' || sql === 'ROLLBACK') return {};
        options = executeOptions;
        return {
          metaData: [{name: 'N', dbType: 'NUMBER'}, {name: 'TS', dbType: 'TIMESTAMP'}, {name: 'B', dbType: 'BLOB'}],
          resultSet: new FakeResultSet(),
        };
      }
      async rollback() { this.rolled += 1; }
      async break() {}
      async close() { this.closed = true; }
    }
    const adapter = new OracleAdapter({loadDriver: async () => ({default: oracledb})});
    const session = await adapter.connect({dialect: 'oracle', host: 'h', port: 1521, user: 'u', serviceName: 'svc'}, {password: 'secret', timeoutMs: 30_000});
    try {
      const result = await adapter.query(session, {sql: 'SELECT * FROM t', maxRows: 10, maxBytes: 1024 * 1024});
      assert.deepEqual(result.columns, ['N', 'TS', 'B']);
      assert.equal(result.rows[0].N, '1234567890123456789012345678.123456789');
      assert.equal(result.rows[0].TS, '2026-11-23 18:00:00.123456');
      assert.equal(result.rows[0].B, '00ff');
      assert.equal(result.rows[1].B, null);
      assert.ok(calls.some((sql) => sql.startsWith('ALTER SESSION SET NLS_DATE_FORMAT')));
      assert.ok(calls.includes('SET TRANSACTION READ ONLY'));
      assert.equal(typeof options.fetchTypeHandler, 'function');
      assert.deepEqual(options.fetchTypeHandler({dbType: 'NUMBER', name: 'N'}), {type: 'VARCHAR'});
      assert.equal(options.fetchTypeHandler({dbType: 'BLOB', name: 'B'}), undefined);
    } finally {
      await adapter.close(session);
    }
  });

  it('caps rows and reports truncation', async () => {
    const oracledb = {
      thin: true,
      DB_TYPE_NUMBER: 'NUMBER',
      DB_TYPE_DATE: 'DATE',
      DB_TYPE_TIMESTAMP: 'TIMESTAMP',
      DB_TYPE_TIMESTAMP_TZ: 'TIMESTAMP_TZ',
      DB_TYPE_TIMESTAMP_LTZ: 'TIMESTAMP_LTZ',
      DB_TYPE_CLOB: 'CLOB',
      DB_TYPE_NCLOB: 'NCLOB',
      DB_TYPE_BOOLEAN: 'BOOLEAN',
      STRING: 'VARCHAR',
      OUT_FORMAT_ARRAY: 4001,
      async getConnection() { return new FakeConnection(); },
    };
    const rows = [['1'], ['2'], ['3']];
    class FakeResultSet {
      constructor() { this.thin = true; this.rows = [...rows]; }
      async getRows(count) { return this.rows.splice(0, count); }
      async close() {}
    }
    class FakeConnection {
      constructor() { this.thin = true; }
      async execute(sql, _binds, options) {
        if (sql.startsWith('ALTER SESSION') || sql === 'SET TRANSACTION READ ONLY' || sql === 'ROLLBACK') return {};
        return {metaData: [{name: 'N', dbType: 'NUMBER'}], resultSet: new FakeResultSet()};
      }
      async rollback() {}
      async break() {}
      async close() {}
    }
    const adapter = new OracleAdapter({loadDriver: async () => ({default: oracledb})});
    const session = await adapter.connect({dialect: 'oracle', host: 'h', serviceName: 'svc'}, {password: 'x', timeoutMs: 30_000});
    try {
      const result = await adapter.query(session, {sql: 'SELECT n FROM t', maxRows: 2, maxBytes: 1024 * 1024});
      assert.deepEqual(result.rows, [{N: '1'}, {N: '2'}]);
      assert.equal(result.rowLimitExceeded, true);
      assert.equal(result.truncated, true);
    } finally {
      await adapter.close(session);
    }
  });
});
