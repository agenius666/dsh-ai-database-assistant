/**
 * Phase-1 driver architecture tests.
 *
 * These tests pin the contract, the default selection (CLI for the four
 * client-backed dialects, tedious for SQL Server), the shared read-only
 * boundary, and the value model. They never require a database server.
 *
 * @module test/driver-architecture.test
 */
import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {ReadOnlyRunner} from '../src/db/read.js';
import {createDriverRegistry} from '../src/db/driver-registry.js';
import {
  ADAPTER_METHODS,
  DRIVER_IDS,
  DRIVER_MODE,
  DriverCancelledError,
  driverIdOf,
  normalizeDriverMode,
} from '../src/db/driver-contract.js';
import {
  BoundedRows,
  bitBufferText,
  mysqlCell,
  oracleCell,
  pgArrayText,
  pgCell,
  sqliteCell,
  toCellText,
  uniqueColumns,
} from '../src/db/driver-values.js';
import {CliAdapter} from '../src/db/adapters/cli.js';
import {Mysql2Adapter} from '../src/db/adapters/mysql2.js';
import {PostgresAdapter} from '../src/db/adapters/postgres.js';
import {OracleAdapter} from '../src/db/adapters/oracle.js';
import {SqliteAdapter} from '../src/db/adapters/sqlite.js';
import {TediousAdapter} from '../src/db/adapters/tedious.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});
const DEFAULTS = Object.freeze({timeoutMs: 30_000, maxRows: 200, maxBytes: 8 * 1024 * 1024, graceMs: 5_000});

/**
 * Build a registry with inert CLI primitives.
 *
 * @param {{nativeEnabled?: boolean, adapters?: object}} [options] options.
 * @returns {object} registry.
 */
function registry(options = {}) {
  return createDriverRegistry({
    spawn() { throw new Error('spawn must not be called'); },
    resolveExecutable: async (command) => command,
    logger,
    defaults: DEFAULTS,
    nativeEnabled: options.nativeEnabled,
    adapters: options.adapters,
  });
}

/**
 * Build a fake native adapter that satisfies the contract.
 *
 * @param {object} [overrides] overrides.
 * @returns {object} fake adapter.
 */
function fakeNativeAdapter(overrides = {}) {
  const calls = [];
  return {
    id: DRIVER_IDS.mysqlNative,
    dialect: 'mysql',
    mode: DRIVER_MODE.NATIVE,
    capabilities: {stream: true},
    calls,
    async probe() {
      calls.push('probe');
      return {available: true, executable: 'fake', enforcement: 'session', note: 'fake', driver: DRIVER_IDS.mysqlNative, mode: DRIVER_MODE.NATIVE};
    },
    async connect(connection, context) {
      calls.push('connect');
      return {adapterId: DRIVER_IDS.mysqlNative, dialect: 'mysql', mode: DRIVER_MODE.NATIVE, connection, state: {context}};
    },
    async query(_session, request) {
      calls.push('query');
      return {columns: ['x'], rows: [{x: '1'}], rowLimitExceeded: false, truncated: false, exitCode: 0, elapsedMs: 1, enforcement: 'session', warnings: [], executedSql: request.sql};
    },
    async streamRead(_session, request) {
      calls.push('streamRead');
      return {columns: ['x'], rows: [{x: '1'}], truncated: false, capReached: false, bytesReached: false, elapsedMs: 1, executedSql: request.sql, enforcement: 'session', consistency: {level: 'statement-snapshot', note: ''}, warnings: []};
    },
    async cancel() { calls.push('cancel'); },
    async close() { calls.push('close'); },
    ...overrides,
  };
}

describe('driver contract and registry', () => {
  it('exposes exactly the six required adapter operations', () => {
    assert.deepEqual([...ADAPTER_METHODS].sort(), ['cancel', 'close', 'connect', 'probe', 'query', 'streamRead']);
  });

  it('ships all five CLI adapters and all five native adapters', () => {
    const catalog = registry().catalog();
    assert.equal(catalog.length, 10);
    for (const id of Object.values(DRIVER_IDS)) assert.ok(catalog.some((entry) => entry.id === id), `missing ${id}`);
    for (const adapter of [new CliAdapter({dialect: 'mysql', spawn() {}, resolveExecutable: async () => 'mysql', defaults: DEFAULTS}), new Mysql2Adapter(), new PostgresAdapter(), new OracleAdapter(), new SqliteAdapter(), new TediousAdapter()]) {
      for (const method of ADAPTER_METHODS) assert.equal(typeof adapter[method], 'function', `${adapter.id}.${method}`);
    }
  });

  it('keeps the existing transport as the phase-1 default', () => {
    const reg = registry();
    assert.equal(reg.adapterFor({dialect: 'mysql'}).id, DRIVER_IDS.mysqlCli);
    assert.equal(reg.adapterFor({dialect: 'postgres'}).id, DRIVER_IDS.postgresCli);
    assert.equal(reg.adapterFor({dialect: 'oracle'}).id, DRIVER_IDS.oracleCli);
    assert.equal(reg.adapterFor({dialect: 'sqlite'}).id, DRIVER_IDS.sqliteCli);
    // SQL Server has been native since 1.0.3 and must not regress.
    assert.equal(reg.adapterFor({dialect: 'sqlserver'}).id, DRIVER_IDS.sqlserverNative);
    assert.equal(reg.adapterFor({dialect: 'sqlserver'}).mode, DRIVER_MODE.NATIVE);
    assert.equal(reg.adapterFor({dialect: 'sqlserver', driverMode: 'cli'}).id, DRIVER_IDS.sqlserverCli);
  });

  it('keeps non-SQLite native behind the internal gate and never falls back', () => {
    assert.throws(
      () => registry().adapterFor({dialect: 'mysql', driverMode: 'native'}),
      /内部测试|未启用|cli/,
    );
    const enabled = registry({nativeEnabled: true});
    assert.equal(enabled.adapterFor({dialect: 'mysql', driverMode: 'native'}).id, DRIVER_IDS.mysqlNative);
    assert.equal(enabled.adapterFor({dialect: 'postgres', driverMode: 'native'}).id, DRIVER_IDS.postgresNative);
    assert.equal(enabled.adapterFor({dialect: 'oracle', driverMode: 'native'}).id, DRIVER_IDS.oracleNative);
    // SQLite is the public phase-2 native path and is not gated by the
    // internal MySQL/PostgreSQL/Oracle switch.
    assert.equal(registry().adapterFor({dialect: 'sqlite', driverMode: 'native'}).id, DRIVER_IDS.sqliteNative);
    // A connection without an explicit request still uses the old transport.
    assert.equal(enabled.adapterFor({dialect: 'mysql'}).id, DRIVER_IDS.mysqlCli);
    assert.equal(registry().adapterFor({dialect: 'sqlite'}).id, DRIVER_IDS.sqliteCli);
  });

  it('normalises unknown modes to the safe default', () => {
    assert.equal(normalizeDriverMode(undefined), 'cli');
    assert.equal(normalizeDriverMode('auto'), 'cli');
    assert.equal(normalizeDriverMode('native'), 'native');
    assert.equal(driverIdOf({dialect: 'mysql', driverMode: 'native'}), DRIVER_IDS.mysqlNative);
    assert.equal(driverIdOf({dialect: 'mysql'}), DRIVER_IDS.mysqlCli);
  });

  it('keeps the SQL Server probe on tedious and reports the pinned version', async () => {
    const probe = await registry().adapterFor({dialect: 'sqlserver'}).probe();
    assert.equal(probe.available, true);
    assert.equal(probe.driver, DRIVER_IDS.sqlserverNative);
    assert.match(probe.executable, /tedious 20\.4\.4/);
  });

  it('keeps the verified tedious reader behind the SQL Server adapter', async () => {
    const captured = [];
    const adapter = new TediousAdapter({
      async runNative(connection, request) {
        captured.push({connection, request});
        return {columns: ['x'], rows: [{x: '1'}], rowLimitExceeded: false, truncated: false, exitCode: 0, elapsedMs: 1, enforcement: 'account', warnings: [], executedSql: request.sql};
      },
    });
    const session = await adapter.connect({dialect: 'sqlserver', host: 'h'});
    try {
      const result = await adapter.query(session, {sql: 'SELECT 1 AS x', password: 'secret', maxRows: 5, maxBytes: 1024, timeoutMs: 1000});
      assert.equal(result.rows[0].x, '1');
      assert.equal(captured.length, 1);
      assert.equal(captured[0].request.sql, 'SELECT 1 AS x');
      assert.equal(captured[0].request.maxRows, 5);
      assert.equal(captured[0].request.password, 'secret');
    } finally {
      await adapter.close(session);
    }
  });
});

describe('ReadOnlyRunner adapter routing', () => {
  it('runs the CLI adapter by default and keeps the old result shape', async () => {
    const spawned = [];
    const runner = new ReadOnlyRunner({
      spawn: (spec) => {
        spawned.push(spec);
        return {
          done: Promise.resolve({exitCode: 0}),
          collected: {
            stdout: {readFrom: () => ({text: 'a,b\n1,x\n', lossy: false})},
            stderr: {readFrom: () => ({text: '', lossy: false})},
          },
        };
      },
      resolveExecutable: async (command) => `/usr/bin/${command}`,
      logger,
    });
    const connection = {dialect: 'postgres', host: 'h', port: 5432, user: 'u', database: 'd'};
    const result = await runner.run(connection, {sql: 'SELECT a, b FROM t', maxRows: 10});
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].argv[0], '/usr/bin/psql');
    assert.match(String(spawned[0].stdio.stdin.data), /SELECT a, b FROM t/);
    assert.deepEqual(result.columns, ['a', 'b']);
    assert.deepEqual(result.rows, [{a: '1', b: 'x'}]);
    assert.equal(result.exitCode, 0);
    assert.equal(runner.registry.adapterFor(connection).id, DRIVER_IDS.postgresCli);
  });

  it('routes to a native adapter only when both switches are on', async () => {
    const fake = fakeNativeAdapter();
    const runner = new ReadOnlyRunner({
      spawn() { throw new Error('CLI must not be used'); },
      resolveExecutable: async () => { throw new Error('CLI must not be resolved'); },
      logger,
      nativeEnabled: true,
      adapters: {[DRIVER_IDS.mysqlNative]: fake},
    });
    const connection = {dialect: 'mysql', driverMode: 'native', host: 'h', port: 3306, user: 'u', database: 'd'};
    const result = await runner.run(connection, {sql: 'SELECT 1 AS x', maxRows: 10});
    assert.deepEqual(fake.calls, ['connect', 'query', 'close']);
    assert.deepEqual(result.rows, [{x: '1'}]);
    assert.match(result.executedSql, /LIMIT 10/);
  });

  it('streams through a native adapter and always closes the session', async () => {
    const fake = fakeNativeAdapter();
    const runner = new ReadOnlyRunner({
      spawn() {},
      resolveExecutable: async () => '',
      logger,
      nativeEnabled: true,
      adapters: {[DRIVER_IDS.mysqlNative]: fake},
    });
    const connection = {dialect: 'mysql', driverMode: 'native'};
    const result = await runner.streamRead(connection, {sql: 'SELECT 1 AS x', maxRows: 10});
    assert.deepEqual(fake.calls, ['connect', 'streamRead', 'close']);
    assert.deepEqual(result.rows, [{x: '1'}]);
  });

  it('rejects write SQL before connecting any adapter', async () => {
    let connected = 0;
    const fake = fakeNativeAdapter({async connect() { connected += 1; return {}; }});
    const runner = new ReadOnlyRunner({
      spawn() {},
      resolveExecutable: async () => '',
      logger,
      nativeEnabled: true,
      adapters: {[DRIVER_IDS.mysqlNative]: fake},
    });
    await assert.rejects(
      runner.run({dialect: 'mysql', driverMode: 'native'}, {sql: 'DELETE FROM t'}),
      /只允许只读查询/,
    );
    assert.equal(connected, 0);
  });

  it('still reports the actionable SQLite file reason through the adapter', async () => {
    const probe = await registry().adapterFor({dialect: 'sqlite'}).probe({dialect: 'sqlite'});
    assert.equal(probe.available, false);
    assert.match(probe.reason, /SQLite 数据源缺少数据库文件路径/);
  });
});

describe('value model', () => {
  it('keeps precision for native driver values', () => {
    assert.equal(toCellText('12345678901234567890.123456789'), '12345678901234567890.123456789');
    assert.equal(toCellText(9223372036854775807n), '9223372036854775807');
    assert.equal(toCellText(-0), '0');
    assert.equal(toCellText(null), null);
    assert.equal(toCellText(''), '');
    assert.equal(toCellText(true), '1');
    assert.equal(toCellText(Buffer.from([0, 255])), '00ff');
  });

  it('renders MySQL BIT and binary columns without control characters', () => {
    assert.equal(mysqlCell(Buffer.from([1]), {columnType: 16}), '1');
    assert.equal(mysqlCell(Buffer.from([0]), {columnType: 16}), '0');
    assert.equal(mysqlCell(Buffer.from([0, 255, 16]), {columnType: 253, flags: 128}), '00ff10');
    assert.equal(bitBufferText(Buffer.from([1, 2])), '258');
  });

  it('renders PostgreSQL booleans, bytea and arrays like psql', () => {
    assert.equal(pgCell(true, {dataTypeID: 16}), 't');
    assert.equal(pgCell(false, {dataTypeID: 16}), 'f');
    assert.equal(pgCell(Buffer.from([0, 255]), {dataTypeID: 17}), '\\x00ff');
    assert.equal(pgCell([1, 2], {dataTypeID: 1007}), '{1,2}');
    assert.equal(pgArrayText(['a b', 'c,d', null, '', 'NULL']), '{"a b","c,d",NULL,"","NULL"}');
  });

  it('renders Oracle and SQLite binary values as hex', () => {
    assert.equal(oracleCell(Buffer.from([0, 255])), '00ff');
    assert.equal(oracleCell(123n), '123');
    assert.equal(sqliteCell(123n), '123');
    assert.equal(sqliteCell(new Uint8Array([1, 2])), '0102');
    assert.equal(sqliteCell(null), null);
  });

  it('deduplicates column names without dropping values', () => {
    assert.deepEqual(uniqueColumns(['id', 'id', 'id', '', 'name']), ['id', 'id_2', 'id_3', 'column_4', 'name']);
  });

  it('bounds rows and bytes and reports which ceiling was hit', () => {
    const bounded = new BoundedRows({maxRows: 2, maxBytes: 1024});
    bounded.setColumns(['a']);
    assert.equal(bounded.push(['1']), 'added');
    assert.equal(bounded.push(['2']), 'added');
    assert.equal(bounded.push(['3']), 'row-limit');
    assert.equal(bounded.rowLimitExceeded, true);
    assert.equal(bounded.truncated, true);

    const bytes = new BoundedRows({maxRows: 10, maxBytes: 2});
    bytes.setColumns(['a']);
    assert.equal(bytes.push(['12']), 'byte-limit');
    assert.equal(bytes.byteLimitExceeded, true);
    assert.equal(bytes.rows.length, 0);
  });
});

describe('driver lifecycle errors', () => {
  it('keeps cancellation distinguishable from a database error', () => {
    const error = new DriverCancelledError('cancelled', {driver: DRIVER_IDS.mysqlNative});
    assert.equal(error.code, 'DRIVER_CANCELLED');
    assert.equal(error.driver, DRIVER_IDS.mysqlNative);
  });
});
