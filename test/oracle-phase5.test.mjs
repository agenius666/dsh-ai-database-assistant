/**
 * Phase-5 Oracle Thin tests. These are fake-driver tests only; no Oracle server
 * is available in this environment, so they do not claim a real connection.
 *
 * @module test/oracle-phase5.test
 */
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, it} from 'node:test';

import {OracleAdapter} from '../src/db/adapters/oracle.js';
import {classifyOracleError} from '../src/db/adapters/oracle-errors.js';
import {oracleNativeCapability} from '../src/db/driver-capabilities.js';
import {createDriverRegistry} from '../src/db/driver-registry.js';
import {DEFAULT_NATIVE_DRIVERS, nativeDriverAllowed} from '../src/db/driver-policy.js';
import {buildOracleConnect} from '../src/db/oracle-connect.js';
import {loadDataset} from '../src/engine/dataset.js';
import {createAssistantService} from '../src/services/index.js';
import {JsonStore} from '../src/store.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});
const DEFAULTS = {timeoutMs: 30_000, maxRows: 200, maxBytes: 8 * 1024 * 1024, graceMs: 5_000};
// Client executables are Host-native paths; the validation rules reject a
// foreign-platform absolute path (and did so on Windows with a POSIX literal).
const SQLPLUS_LEGACY = process.platform === 'win32'
  ? String.raw`C:\Program Files\Oracle\instantclient_23_26\sqlplus.exe`
  : '/opt/oracle/sqlplus';
const SQLPLUS_THIN = process.platform === 'win32'
  ? String.raw`C:\Oracle\instantclient\sqlplus.exe`
  : '/opt/sqlplus';
const DB_TYPES = {
  NUMBER: {name: 'NUMBER'}, DATE: {name: 'DATE'}, TIMESTAMP: {name: 'TIMESTAMP'},
  TIMESTAMP_TZ: {name: 'TIMESTAMP_TZ'}, TIMESTAMP_LTZ: {name: 'TIMESTAMP_LTZ'},
  CLOB: {name: 'CLOB'}, NCLOB: {name: 'NCLOB'}, BLOB: {name: 'BLOB'}, RAW: {name: 'RAW'},
  BOOLEAN: {name: 'BOOLEAN'}, STRING: {name: 'STRING'},
};

/**
 * Build a fake node-oracledb module and connection.
 *
 * @param {{rows?: unknown[][], fields?: object[], failPrologue?: boolean, lobChunks?: Map<number, string|Buffer>}} [options] options.
 * @returns {object} fake module with last connection.
 */
function fakeOracle(options = {}) {
  const fields = options.fields ?? [{name: 'ID', dbType: DB_TYPES.NUMBER}, {name: 'TXT', dbType: DB_TYPES.STRING}];
  const rows = options.rows ?? [['1', 'a'], ['2', 'b'], ['3', 'c']];
  const state = {connections: [], queries: []};
  class FakeLob {
    constructor(value) { this.value = value; this.length = value.length; this.closed = false; }
    async getData(offset, amount) { return this.value.slice(offset - 1, offset - 1 + amount); }
    async close() { this.closed = true; }
  }
  class FakeResultSet {
    constructor(conn) { this.metaData = fields; this.closed = false; this.index = 0; this.conn = conn; }
    async getRows(count) {
      if (options.blockGetRows === true) return new Promise((_resolve, reject) => { this.conn.pending = reject; });
      const out = rows.slice(this.index, this.index + count); this.index += out.length; return out;
    }
    async close() { this.closed = true; }
  }
  class FakeConnection {
    constructor() { this.thin = true; this.callTimeout = null; this.closed = false; this.broken = false; this.rolledBack = false; this.pending = null; }
    async execute(sql) {
      state.queries.push(sql);
      if (options.failPrologue === true && /NLS_DATE_FORMAT/.test(String(sql))) throw new Error('ORA-01031: insufficient privileges');
      if (/^SET TRANSACTION READ ONLY/i.test(String(sql)) || /^ALTER SESSION/i.test(String(sql))) return {resultSet: null};
      const resultSet = new FakeResultSet(this);
      return {resultSet, metaData: fields};
    }
    async break() { this.broken = true; this.pending?.(new Error('ORA-01013: user requested cancel')); this.pending = null; }
    async rollback() { this.rolledBack = true; }
    async close() { this.closed = true; }
  }
  const module = {
    thin: true,
    OUT_FORMAT_ARRAY: 4001,
    STRING: DB_TYPES.STRING,
    DB_TYPE_NUMBER: DB_TYPES.NUMBER,
    DB_TYPE_DATE: DB_TYPES.DATE,
    DB_TYPE_TIMESTAMP: DB_TYPES.TIMESTAMP,
    DB_TYPE_TIMESTAMP_TZ: DB_TYPES.TIMESTAMP_TZ,
    DB_TYPE_TIMESTAMP_LTZ: DB_TYPES.TIMESTAMP_LTZ,
    DB_TYPE_CLOB: DB_TYPES.CLOB,
    DB_TYPE_NCLOB: DB_TYPES.NCLOB,
    DB_TYPE_BLOB: DB_TYPES.BLOB,
    DB_TYPE_RAW: DB_TYPES.RAW,
    DB_TYPE_BOOLEAN: DB_TYPES.BOOLEAN,
    async getConnection(config) {
      state.connections.push(config);
      return new FakeConnection();
    },
    Lob: FakeLob,
  };
  return {module, state, FakeLob};
}

/**
 * Build an inert registry.
 *
 * @param {object} policy native policy.
 * @returns {object} registry.
 */
function registry(policy) {
  return createDriverRegistry({
    spawn() { throw new Error('CLI must not be used'); },
    resolveExecutable: async (command) => command,
    logger,
    defaults: DEFAULTS,
    nativeEnabled: policy,
  });
}

describe('Oracle policy and capability', () => {
  it('opens Oracle Thin by default and still honours an explicit disable', () => {
    // Phase 12: Oracle Thin passed release acceptance, so the product gate is
    // open by default like MySQL and PostgreSQL. An explicit disable still works.
    assert.deepEqual(DEFAULT_NATIVE_DRIVERS, {mysql: true, postgres: true, oracle: true});
    assert.equal(nativeDriverAllowed(DEFAULT_NATIVE_DRIVERS, 'oracle'), true);
    assert.throws(() => registry({oracle: false}).adapterFor({dialect: 'oracle', driverMode: 'native'}), /已被宿主配置禁用|nativeDrivers/);
    assert.equal(registry({oracle: true}).adapterFor({dialect: 'oracle', driverMode: 'native'}).id, 'oracle:thin');
    // A source without an explicit driverMode keeps the CLI transport: opening
    // the product gate never changes what an existing connection uses.
    assert.equal(registry({oracle: true}).adapterFor({dialect: 'oracle'}).id, 'oracle:cli');
  });

  it('distinguishes missing, load-failed and non-Thin drivers', async () => {
    const missing = await oracleNativeCapability({loadDriver: async () => { throw Object.assign(new Error('Cannot find package oracledb'), {code: 'ERR_MODULE_NOT_FOUND'}); }});
    assert.equal(missing.available, false);
    assert.equal(missing.category, 'driver-missing');
    const loadFailed = await oracleNativeCapability({loadDriver: async () => { throw new Error('oracledb init exploded'); }});
    assert.equal(loadFailed.available, false);
    assert.equal(loadFailed.category, 'driver-load');
    const thick = await oracleNativeCapability({loadDriver: async () => ({thin: false, getConnection() {}})});
    assert.equal(thick.available, false);
    assert.equal(thick.category, 'driver-mode');
    const real = await oracleNativeCapability();
    assert.equal(real.available, true);
    assert.equal(real.version, '26.0.0');
    assert.equal(real.thin, true);
  });

  it('classifies Oracle errors without collapsing them into driver missing', () => {
    const cases = [
      [{code: 'ORA-01017', message: 'invalid username/password'}, 'auth'],
      [{code: 'ORA-28000', message: 'account is locked'}, 'auth'],
      [{code: 'ORA-01031', message: 'insufficient privileges'}, 'permission'],
      [{code: 'ORA-12514', message: 'listener does not currently know of service'}, 'network'],
      [{code: 'ORA-12154', message: 'TNS:could not resolve'}, 'network'],
      [{code: 'ORA-28759', message: 'wallet open failed'}, 'tls'],
      [{code: 'ORA-01013', message: 'user requested cancel'}, 'cancelled'],
      [{code: 'ORA-00936', message: 'missing expression'}, 'query'],
      [{code: 'NJS-116', message: 'unsupported feature'}, 'unsupported'],
    ];
    for (const [error, expected] of cases) {
      assert.equal(classifyOracleError(error, {stage: 'connect'}).category, expected, error.code);
    }
    const redacted = classifyOracleError({code: 'ORA-01017', message: 'password=secret'}, {stage: 'connect', secrets: ['secret']});
    assert.equal(redacted.message.includes('secret'), false);
  });
});

describe('Oracle Thin connection target', () => {
  it('builds Easy Connect, TCPS, SID and custom TCPS targets', () => {
    assert.equal(buildOracleConnect({host: 'h', port: 1521, serviceName: 'svc', oracleTlsMode: 'disabled'}).connectString, 'h:1521/svc');
    assert.equal(buildOracleConnect({host: 'h', port: 1521, serviceName: 'svc'}).connectString, 'tcps://h:1521/svc');
    assert.equal(buildOracleConnect({host: 'h', port: 1521, sid: 'ORCL', oracleTlsMode: 'disabled'}).connectString, '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcp)(HOST=h)(PORT=1521))(CONNECT_DATA=(SID=ORCL)))');
    assert.equal(buildOracleConnect({host: 'h', serviceName: 'svc', oracleTlsMode: 'verify-dn', oracleWalletPath: '/w', oracleServerDn: 'CN=x'}).tlsMode, 'verify-dn');
    assert.equal(buildOracleConnect({oracleConnectString: 'tcps://h:1521/svc', oracleTlsMode: 'required'}).connectString, 'tcps://h:1521/svc');
    assert.equal(buildOracleConnect({oracleConnectString: '(DESCRIPTION=(ADDRESS=(PROTOCOL=tcps)(HOST=h)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=s)))', oracleTlsMode: 'verify-dn', oracleWalletPath: '/w', oracleServerDn: 'CN=x'}).options.sslServerCertDN, 'CN=x');
  });

  it('rejects plaintext custom targets when TLS is required, and rejects password in target', () => {
    assert.throws(() => buildOracleConnect({oracleConnectString: 'h:1521/svc', oracleTlsMode: 'required'}), /TCPS|明文/);
    assert.throws(() => buildOracleConnect({oracleConnectString: 'user/password@host', oracleTlsMode: 'disabled'}), /密码/);
    assert.throws(() => buildOracleConnect({host: 'h', serviceName: 's', oracleTlsMode: 'verify-dn', oracleServerDn: 'CN=x'}), /Wallet/);
    assert.throws(() => buildOracleConnect({host: 'h', serviceName: 's', oracleTlsMode: 'required', oracleServerDn: 'CN=x'}), /DN/);
  });
});

describe('Oracle adapter cursor/LOB behavior', () => {
  it('uses a ResultSet, batches rows and reads LOBs with a hard per-field ceiling', async () => {
    const small = 'x'.repeat(8);
    const huge = 'y'.repeat(1000);
    const {module, state} = fakeOracle({
      fields: [{name: 'ID', dbType: DB_TYPES.NUMBER}, {name: 'C', dbType: DB_TYPES.CLOB}, {name: 'B', dbType: DB_TYPES.BLOB}],
      rows: [['1',
        {length: small.length, async getData(offset, amount) { return small.slice(offset - 1, offset - 1 + amount); }, async close() {}},
        {length: 2, async getData(offset, amount) { return Buffer.from('6162', 'hex').subarray(offset - 1, offset - 1 + amount); }, async close() {}},
      ]],
    });
    // Replace row LOBs with the fake module's Lob class so materializeCell detects them.
    const adapter = new OracleAdapter({loadDriver: async () => ({default: module})});
    const session = await adapter.connect({dialect: 'oracle', host: 'h', serviceName: 's', oracleTlsMode: 'required'}, {password: 'secret', timeoutMs: 10_000});
    try {
      const result = await adapter.streamRead(session, {sql: 'SELECT id, c, b FROM t', maxRows: 10, maxBytes: 1024 * 1024, maxFieldBytes: 4});
      assert.equal(result.rows.length, 1);
      assert.equal(result.rows[0].C, 'xxxx');
      assert.equal(result.rows[0].B, '6162');
      assert.equal(result.truncated, true);
      assert.ok(result.warnings.some((warning) => /大字段/.test(warning)));
      assert.equal(state.queries.filter((sql) => /SET TRANSACTION READ ONLY/.test(sql)).length, 1);
      assert.equal(state.queries.filter((sql) => /^SELECT id, c, b/.test(sql)).length, 1);
    } finally {
      await adapter.close(session);
    }
  });

  it('fails closed when the NLS/read-only prologue fails', async () => {
    const {module} = fakeOracle({failPrologue: true});
    const adapter = new OracleAdapter({loadDriver: async () => ({default: module})});
    await assert.rejects(
      adapter.connect({dialect: 'oracle', host: 'h', serviceName: 's', oracleTlsMode: 'required'}, {password: 'secret'}),
      (error) => error?.code === 'DRIVER_UNAVAILABLE' && /权限|只读|认证/.test(error.message),
    );
  });

  it('reports timeout/cancel from a blocked ResultSet getRows', async () => {
    const {module} = fakeOracle({blockGetRows: true, rows: [], fields: [{name: 'N', dbType: DB_TYPES.NUMBER}]});
    const adapter = new OracleAdapter({loadDriver: async () => ({default: module})});
    const timeoutSession = await adapter.connect({dialect: 'oracle', host: 'h', serviceName: 's', oracleTlsMode: 'required'}, {password: 'x', timeoutMs: 50});
    try {
      await assert.rejects(adapter.streamRead(timeoutSession, {sql: 'SELECT n FROM t', maxRows: 10, maxBytes: 1024, timeoutMs: 50}), (error) => error?.code === 'DRIVER_TIMEOUT');
    } finally { await adapter.close(timeoutSession); }
    const controller = new AbortController();
    const cancelSession = await adapter.connect({dialect: 'oracle', host: 'h', serviceName: 's', oracleTlsMode: 'required'}, {password: 'x', timeoutMs: 5_000, signal: controller.signal});
    setTimeout(() => controller.abort(), 30);
    try {
      await assert.rejects(adapter.streamRead(cancelSession, {sql: 'SELECT n FROM t', maxRows: 10, maxBytes: 1024, timeoutMs: 5_000, signal: controller.signal}), (error) => error?.code === 'DRIVER_CANCELLED');
    } finally { await adapter.close(cancelSession); }
  });

  it('uses Oracle native stream for dataset loading', async () => {
    let streamCalls = 0;
    const runner = {
      streamable: () => true,
      streamRead: async () => {
        streamCalls += 1;
        return {columns: ['ID'], rows: [{ID: '1'}], truncated: false, capReached: false, bytesReached: false, elapsedMs: 1, executedSql: 'SELECT * FROM T', enforcement: 'session', consistency: {level: 'statement-snapshot'}, warnings: []};
      },
      run: async () => { throw new Error('paged run must not be used'); },
      describeTable: async () => [],
    };
    const dataset = await loadDataset({side: 'left', source: {id: 'o', name: 'ora', kind: 'database', dialect: 'oracle', driverMode: 'native'}, dataset: {kind: 'table', table: 'T'}, runner, maxRows: 200});
    assert.equal(streamCalls, 1);
    assert.equal(dataset.readEngine, 'oracle-stream');
  });
});

describe('Oracle legacy compatibility', () => {
  it('keeps old CLI sources, custom sqlplus path and credentials untouched', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ora-p5-'));
    const service = createAssistantService({store: new JsonStore(root, {logger}), runner: registry({oracle: true}), logger, config: {nativeDrivers: {mysql: true, postgres: true, oracle: true}}});
    try {
      const project = await service.projects.createProject({name: 'p'});
      // An explicitly chosen CLI connection: phase 12 still defaults a *new*
      // Oracle connection to Thin, so this test states the user's choice.
      const source = await service.projects.createDatabaseSource(project.id, {name: 'legacy', dialect: 'oracle', host: 'db', port: 1521, user: 'RO', database: 'ORCL', command: SQLPLUS_LEGACY, passwordRef: 'legacy_ref', driverMode: 'cli'});
      assert.equal(source.driverMode, 'cli');
      assert.equal(source.command, SQLPLUS_LEGACY);
      assert.equal(source.passwordRef, 'legacy_ref');
      assert.equal(source.database, 'ORCL');
      assert.equal(source.tlsMode, undefined);
      assert.equal(source.oracleTlsMode, undefined);
      const updated = await service.projects.updateSource(project.id, source.id, {name: 'legacy2'});
      assert.equal(updated.driverMode, 'cli');
      assert.equal(updated.command, SQLPLUS_LEGACY);
      assert.equal(updated.passwordRef, 'legacy_ref');
    } finally {
      await rm(root, {recursive: true, force: true});
    }
  });

  it('persists native Oracle fields, preserves them when switching back to CLI, and copies them', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ora-p5-'));
    const wallet = await mkdtemp(join(tmpdir(), 'dsh-ora-wallet-'));
    await writeFile(join(wallet, 'ewallet.pem'), 'wallet');
    const service = createAssistantService({store: new JsonStore(root, {logger}), runner: registry({oracle: true}), logger, config: {nativeDrivers: {oracle: true}}});
    try {
      const project = await service.projects.createProject({name: 'p'});
      const source = await service.projects.createDatabaseSource(project.id, {
        name: 'thin', dialect: 'oracle', host: 'h', port: 1521, user: 'u', database: 'svc', sid: 'ORCL', command: SQLPLUS_THIN, passwordRef: 'ref',
        driverMode: 'native', oracleTlsMode: 'verify-dn', oracleWalletPath: wallet, oracleServerDn: 'CN=db',
      });
      assert.equal(source.driverMode, 'native');
      assert.equal(source.oracleTlsMode, 'verify-dn');
      assert.equal(source.oracleWalletPath, wallet);
      assert.equal(source.sid, 'ORCL');
      assert.equal(source.command, SQLPLUS_THIN);
      const other = await service.projects.createProject({name: 'q'});
      const copied = await service.projects.copySource(other.id, project.id, source.id);
      assert.equal(copied.driverMode, 'native');
      assert.equal(copied.oracleTlsMode, 'verify-dn');
      assert.equal(copied.sid, 'ORCL');
      const cli = await service.projects.updateSource(project.id, source.id, {driverMode: 'cli'});
      assert.equal(cli.driverMode, 'cli');
      assert.equal(cli.command, SQLPLUS_THIN);
      assert.equal(cli.oracleTlsMode, 'verify-dn');
      assert.equal(cli.oracleWalletPath, wallet);
      assert.equal(cli.sid, 'ORCL');
      const caps = await service.projects.driverCapabilities();
      assert.equal(caps.oracle.native.authorized, true);
      assert.equal(caps.oracle.native.available, true);
    } finally {
      await rm(wallet, {recursive: true, force: true});
      await rm(root, {recursive: true, force: true});
    }
  });

  it('rejects enabling native Oracle without authorization or Thin capability', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-ora-p5-'));
    const service = createAssistantService({store: new JsonStore(root, {logger}), runner: registry({oracle: false}), logger, config: {nativeDrivers: {oracle: false}}});
    try {
      const project = await service.projects.createProject({name: 'p'});
      await assert.rejects(service.projects.createDatabaseSource(project.id, {name: 'thin', dialect: 'oracle', host: 'h', database: 's', driverMode: 'native'}), /已被宿主配置禁用（nativeDrivers\.oracle=false）/);
    } finally {
      await rm(root, {recursive: true, force: true});
    }
  });
});

describe('Oracle UI surface', () => {
  it('offers Thin, TCPS and Wallet fields without claiming real validation', async () => {
    const {readFile} = await import('node:fs/promises');
    const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
    assert.match(source, /内置驱动 Oracle Thin/);
    assert.match(source, /TCPS/);
    assert.match(source, /Oracle Wallet/);
    assert.match(source, /命令行兼容模式/);
  });
});
