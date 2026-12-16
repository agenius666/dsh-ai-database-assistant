/**
 * Phase-7 regression tests for the defects found by real-database testing.
 *
 * Fake/isolated tests only; no production database is touched.
 *
 *   * a SQL-level row cap must surface as `rowLimitExceeded` (it used to be
 *     invisible because the adapter only ever saw exactly `maxRows` rows);
 *   * a transient connection reset on the CLI transport is retried, a real SQL
 *     error is not;
 *   * MySQL sets a server-side `max_execution_time` and cancels with `KILL
 *     QUERY` (destroying the socket did not stop the server);
 *   * PostgreSQL grows the FETCH batch with the observed row size (400 round
 *     trips for 200,000 rows exceeded the budget on a 65 ms link);
 *   * SQL*Plus gets `ARRAYSIZE 5000`.
 *
 * @module test/phase7.test
 */
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {describe, it} from 'node:test';

import {ReadOnlyRunner} from '../src/db/read.js';
import {DRIVER_IDS} from '../src/db/driver-contract.js';
import {Mysql2Adapter} from '../src/db/adapters/mysql2.js';
import {PostgresAdapter} from '../src/db/adapters/postgres.js';
import {buildStdin, buildTemplate} from '../src/db/dialects.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});

/**
 * Build a runner whose native adapter is a stub.
 *
 * @param {object} adapter adapter stub.
 * @param {string} id adapter id.
 * @returns {ReadOnlyRunner} runner.
 */
function runnerWith(adapter, id) {
  return new ReadOnlyRunner({
    spawn() { throw new Error('CLI must not be used'); },
    resolveExecutable: async () => { throw new Error('CLI must not be resolved'); },
    logger,
    nativeEnabled: {mysql: true, postgres: true, oracle: true},
    adapters: {[id]: adapter},
  });
}

/**
 * A native adapter stub returning exactly `maxRows` rows.
 *
 * @param {string} id adapter id.
 * @param {string} dialect dialect.
 * @returns {object} adapter.
 */
function stubAdapter(id, dialect) {
  return {
    id,
    dialect,
    mode: 'native',
    capabilities: {stream: true},
    async probe() { return {available: true}; },
    async connect() { return {id}; },
    async streamRead() { throw new Error('not used'); },
    async cancel() {},
    async query(_session, request) {
      return {
        columns: ['x'],
        rows: Array.from({length: request.maxRows}, (_unused, index) => ({x: String(index)})),
        rowLimitExceeded: false,
        truncated: false,
        warnings: [],
        exitCode: 0,
      };
    },
    async close() {},
  };
}

describe('phase 7 — row limit visibility', () => {
  it('marks a SQL-capped result as rowLimitExceeded', async () => {
    const runner = runnerWith(stubAdapter(DRIVER_IDS.mysqlNative, 'mysql'), DRIVER_IDS.mysqlNative);
    const result = await runner.run({dialect: 'mysql', driverMode: 'native'}, {sql: 'SELECT x FROM t', maxRows: 5});
    assert.equal(result.rows.length, 5);
    assert.equal(result.rowLimitExceeded, true);
    assert.match(String(result.warnings.join('\n')), /行数上限/u);
    assert.match(String(result.executedSql), /LIMIT 5/u);
  });

  it('does not mark an unlimited statement whose own LIMIT is smaller', async () => {
    const adapter = stubAdapter(DRIVER_IDS.mysqlNative, 'mysql');
    adapter.query = async () => ({columns: ['x'], rows: [{x: '1'}, {x: '2'}], rowLimitExceeded: false, truncated: false, warnings: [], exitCode: 0});
    const runner = runnerWith(adapter, DRIVER_IDS.mysqlNative);
    const result = await runner.run({dialect: 'mysql', driverMode: 'native'}, {sql: 'SELECT x FROM t LIMIT 2', maxRows: 5});
    assert.equal(result.rows.length, 2);
    assert.equal(result.rowLimitExceeded, false);
  });
});

describe('phase 7 — CLI transient retry', () => {
  /**
   * Build a spawn that fails the first `failures` invocations with `stderr`.
   *
   * @param {number} failures number of failing attempts.
   * @param {string} stderrText failure text.
   * @returns {{spawn: (spec: object) => object, calls: () => number}} fake spawn.
   */
  function fakeSpawn(failures, stderrText) {
    let calls = 0;
    return {
      calls: () => calls,
      spawn() {
        const index = calls;
        calls += 1;
        const failing = index < failures;
        return {
          done: Promise.resolve({exitCode: failing ? 1 : 0}),
          collected: {
            stdout: {readFrom: () => ({text: failing ? '' : 'a\n1\n', lossy: false})},
            stderr: {readFrom: () => ({text: failing ? stderrText : '', lossy: false})},
          },
        };
      },
    };
  }

  it('retries once after ORA-12537 and returns the row', async () => {
    const fake = fakeSpawn(1, 'ERROR:\nORA-12537: TNS:connection closed');
    const runner = new ReadOnlyRunner({
      spawn: (spec) => fake.spawn(spec),
      resolveExecutable: async (command) => `/usr/bin/${command}`,
      logger,
    });
    const result = await runner.run({dialect: 'oracle', host: 'h', port: 1529, user: 'u', database: 'svc'}, {sql: 'SELECT 1 AS a FROM dual', maxRows: 10, timeoutMs: 5000});
    assert.equal(result.exitCode, 0);
    assert.equal(result.rows.length, 1);
    assert.equal(fake.calls(), 2);
  });

  it('does not retry a SQL error', async () => {
    const fake = fakeSpawn(1, 'ERROR:\nORA-00942: table or view does not exist');
    const runner = new ReadOnlyRunner({
      spawn: (spec) => fake.spawn(spec),
      resolveExecutable: async (command) => `/usr/bin/${command}`,
      logger,
    });
    const result = await runner.run({dialect: 'oracle', host: 'h', port: 1529, user: 'u', database: 'svc'}, {sql: 'SELECT 1 AS a FROM dual', maxRows: 10, timeoutMs: 5000});
    assert.equal(result.exitCode, 1);
    assert.equal(fake.calls(), 1);
  });
});

describe('phase 7 — MySQL server-side cancel', () => {
  /**
   * Fake mysql2 module recording every connection and statement.
   *
   * @returns {{module: object, connections: object[]}} fake driver.
   */
  function fakeMysql() {
    const connections = [];
    const module = {
      default: {
        async createConnection() {
          const record = {statements: [], threadId: 100 + connections.length, destroyed: false};
          connections.push(record);
          return {
            threadId: record.threadId,
            connection: {
              query() { return {stream() { return new Readable({objectMode: true, read() {}}); }}; },
              destroy() { record.destroyed = true; },
            },
            on() {},
            async query(sql) { record.statements.push(String(sql)); return [{}, []]; },
            destroy() { record.destroyed = true; },
          };
        },
      },
    };
    return {module, connections};
  }

  it('sets max_execution_time on the session', async () => {
    const {module, connections} = fakeMysql();
    const adapter = new Mysql2Adapter({loadDriver: async () => module});
    const session = await adapter.connect({dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd'}, {password: 'secret', timeoutMs: 45_000});
    try {
      assert.ok(connections[0].statements.some((sql) => /SET SESSION max_execution_time = 45000/u.test(sql)));
    } finally {
      await adapter.close(session);
    }
  });

  it('cancels with KILL QUERY on a second connection', async () => {
    const {module, connections} = fakeMysql();
    const adapter = new Mysql2Adapter({loadDriver: async () => module});
    const session = await adapter.connect({dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd'}, {password: 'secret', timeoutMs: 30_000});
    await adapter.cancel(session);
    assert.equal(connections.length, 2);
    assert.ok(connections[1].statements.some((sql) => /^KILL QUERY 100$/u.test(sql)));
    await adapter.close(session);
  });
});

describe('phase 7 — PostgreSQL adaptive FETCH', () => {
  it('grows the batch after the first 500-row fetch', async () => {
    const fetchRequests = [];
    const total = 20_000;
    let delivered = 0;
    const client = {
      async connect() {},
      on() {},
      async end() {},
      async query(request) {
        const text = typeof request === 'string' ? request : request.text;
        if (typeof text === 'string' && /^FETCH FORWARD (\d+) FROM/u.test(text)) {
          const count = Number(/^FETCH FORWARD (\d+) FROM/u.exec(text)[1]);
          fetchRequests.push(count);
          const remaining = total - delivered;
          const rows = [];
          for (let index = 0; index < Math.min(count, remaining); index += 1) {
            rows.push([String(delivered + index)]);
            delivered += 1;
          }
          return {rows, fields: [{name: 'id', dataTypeID: 23}]};
        }
        return {rows: [], fields: []};
      },
    };
    const adapter = new PostgresAdapter({loadDriver: async () => ({default: {Client: function Client() { return client; }, types: {getTypeParser: () => (value) => value}}}), loadPg: async () => ({default: {Client: function Client() { return client; }, types: {getTypeParser: () => (value) => value}}})});
    const session = await adapter.connect({dialect: 'postgres', host: 'h', port: 5432, user: 'u', database: 'd'}, {password: 'secret', timeoutMs: 60_000});
    try {
      const result = await adapter.query(session, {sql: 'SELECT id FROM t', maxRows: 25_000, maxBytes: 8 * 1024 * 1024, timeoutMs: 60_000, password: 'secret'});
      assert.equal(result.rows.length, total);
      assert.equal(fetchRequests[0], 500);
      assert.ok(fetchRequests.length < 10, `too many fetches: ${fetchRequests.length}`);
      assert.ok(Math.max(...fetchRequests) <= 5000);
    } finally {
      await adapter.close(session);
    }
  });
});

describe('phase 7 — SQL*Plus throughput', () => {
  it('sets ARRAYSIZE before running the statement', () => {
    const template = buildTemplate({dialect: 'oracle', host: 'h', port: 1529, user: 'u', database: 'svc'}, {maxRows: 100, structured: true});
    assert.match(template.stdinPrefix, /SET ARRAYSIZE 5000/u);
    const stdin = buildStdin({dialect: 'oracle', host: 'h', port: 1529, user: 'u', database: 'svc'}, template, 'SELECT 1 FROM dual', 'secret');
    assert.match(stdin, /SET ARRAYSIZE 5000/u);
  });
});
