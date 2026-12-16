/**
 * Phase-4 PostgreSQL native tests: policy, pg capability/error classification,
 * TLS mapping, cursor batching, dataset streaming, persistence and UI surface.
 *
 * Real PostgreSQL checks live in `scripts/postgres-native-check.mjs`; these
 * tests never pretend a mock is a real server.
 *
 * @module test/postgres-phase4.test
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, it} from 'node:test';

import {PostgresAdapter} from '../src/db/adapters/postgres.js';
import {classifyPostgresError} from '../src/db/adapters/pg-errors.js';
import {postgresNativeCapability} from '../src/db/driver-capabilities.js';
import {createDriverRegistry} from '../src/db/driver-registry.js';
import {DEFAULT_NATIVE_DRIVERS, nativeDriverAllowed} from '../src/db/driver-policy.js';
import {buildPostgresTls} from '../src/db/postgres-tls.js';
import {loadDataset} from '../src/engine/dataset.js';
import {createAssistantService} from '../src/services/index.js';
import {JsonStore} from '../src/store.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});
const DEFAULTS = {timeoutMs: 30_000, maxRows: 200, maxBytes: 8 * 1024 * 1024, graceMs: 5_000};

/**
 * Build a registry with inert CLI primitives.
 *
 * @param {object} [policy] native policy.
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

/**
 * Create a fake pg Client class.
 *
 * @param {{failPrologue?: boolean, rows?: string[][], fields?: object[]}} [options] options.
 * @returns {object} client class.
 */
function fakePgClient(options = {}) {
  const fields = options.fields ?? [{name: 'id', dataTypeID: 23}, {name: 'value', dataTypeID: 25}];
  const rows = options.rows ?? [['1', 'a'], ['2', 'b'], ['3', 'c']];
  return class FakeClient {
    constructor(config) {
      this.config = config;
      this.queries = [];
      this.ended = false;
      this.listener = null;
    }
    async connect() {}
    on(event, listener) { if (event === 'error') this.listener = listener; }
    removeListener() {}
    get connection() { return {stream: {destroy() {}}}; }
    async end() { this.ended = true; }
    async query(input) {
      const sql = typeof input === 'string' ? input : input.text;
      this.queries.push(sql);
      if (options.failPrologue === true && /SET default_transaction_read_only/.test(sql)) {
        throw Object.assign(new Error('read only setting rejected'), {code: '42501'});
      }
      if (sql === 'BEGIN' || sql.startsWith('SET ') || sql.startsWith('DECLARE') || sql === 'CLOSE dsh_read_cursor' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return {fields: [], rows: []};
      }
      const fetch = /^FETCH FORWARD (\d+) FROM dsh_read_cursor/.exec(sql);
      if (fetch !== null) return {fields, rows: rows.slice(0, Number(fetch[1]))};
      return {fields, rows};
    }
  };
}

describe('PostgreSQL native policy', () => {
  it('authorizes PostgreSQL independently of Oracle', () => {
    // Phase 12 opened Oracle too; each dialect still stays independently gated.
    assert.deepEqual(DEFAULT_NATIVE_DRIVERS, {mysql: true, postgres: true, oracle: true});
    assert.equal(nativeDriverAllowed({postgres: true}, 'postgres'), true);
    assert.equal(nativeDriverAllowed({postgres: true}, 'oracle'), false);
    const reg = registry({mysql: false, postgres: true, oracle: false});
    assert.equal(reg.adapterFor({dialect: 'postgres', driverMode: 'native'}).id, 'postgres:pg');
    assert.throws(() => reg.adapterFor({dialect: 'oracle', driverMode: 'native'}), /内部测试|nativeDrivers/);
  });

  it('keeps the PostgreSQL default CLI until explicitly selected', () => {
    assert.equal(registry({postgres: true}).adapterFor({dialect: 'postgres'}).id, 'postgres:cli');
    assert.equal(registry({postgres: true}).adapterFor({dialect: 'postgres', driverMode: 'native'}).id, 'postgres:pg');
  });
});

describe('pg capability and error classification', () => {
  it('distinguishes missing and load-failed pg', async () => {
    const missing = await postgresNativeCapability({loadDriver: async () => { throw Object.assign(new Error('Cannot find package pg'), {code: 'ERR_MODULE_NOT_FOUND'}); }});
    assert.equal(missing.available, false);
    assert.equal(missing.category, 'driver-missing');
    const loadFailed = await postgresNativeCapability({loadDriver: async () => { throw new Error('pg init exploded'); }});
    assert.equal(loadFailed.available, false);
    assert.equal(loadFailed.category, 'driver-load');
    const available = await postgresNativeCapability();
    assert.equal(available.available, true);
    assert.equal(available.version, '8.23.1');
  });

  it('classifies auth, database, permission, TLS, timeout, network, cancel and query errors', () => {
    const cases = [
      [{code: '28P01', message: 'password authentication failed'}, 'auth'],
      [{code: '28000', message: 'no pg_hba.conf entry'}, 'auth'],
      [{code: '28000', message: 'pg_hba.conf rejects connection ... SSL encryption'}, 'auth'],
      [{code: '3D000', message: 'database "x" does not exist'}, 'database-not-found'],
      [{code: '42501', message: 'permission denied for table t'}, 'permission'],
      [{code: '57014', message: 'canceling statement due to statement timeout'}, 'cancelled'],
      [{code: 'ERR_TLS_CERT_ALTNAME_INVALID', message: 'Hostname mismatch'}, 'tls'],
      [{code: 'ETIMEDOUT', message: 'timeout expired'}, 'timeout'],
      [{code: 'ECONNREFUSED', message: 'connect ECONNREFUSED'}, 'network'],
      [{code: '42P01', message: 'relation "x" does not exist'}, 'query'],
    ];
    for (const [error, expected] of cases) {
      assert.equal(classifyPostgresError(error, {stage: expected === 'query' ? 'query' : 'connect'}).category, expected, error.code);
    }
    const redacted = classifyPostgresError({code: '28P01', message: 'password=super-secret'}, {stage: 'connect', secrets: ['super-secret']});
    assert.equal(redacted.message.includes('super-secret'), false);
  });
});

describe('PostgreSQL TLS mapping', () => {
  it('maps modes to explicit verification behavior', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-pg-tls-'));
    try {
      const ca = join(directory, 'ca.pem');
      const cert = join(directory, 'client.pem');
      const key = join(directory, 'client.key');
      await writeFile(ca, 'CA');
      await writeFile(cert, 'CERT');
      await writeFile(key, 'KEY');
      assert.deepEqual(buildPostgresTls({}).mode, 'required');
      assert.equal(buildPostgresTls({tlsMode: 'disabled'}).ssl, false);
      const required = buildPostgresTls({tlsMode: 'required'});
      assert.equal(required.ssl.rejectUnauthorized, false);
      const caOnly = buildPostgresTls({tlsMode: 'verify-ca', tlsCaPath: ca});
      assert.equal(caOnly.ssl.rejectUnauthorized, true);
      assert.equal(typeof caOnly.ssl.checkServerIdentity, 'function');
      const identity = buildPostgresTls({tlsMode: 'verify-identity', tlsCaPath: ca});
      assert.equal(identity.ssl.rejectUnauthorized, true);
      assert.equal(identity.ssl.checkServerIdentity, undefined);
      const mutual = buildPostgresTls({tlsMode: 'verify-identity', tlsCaPath: ca, tlsCertPath: cert, tlsKeyPath: key});
      assert.equal(Buffer.isBuffer(mutual.ssl.cert), true);
      assert.equal(Buffer.isBuffer(mutual.ssl.key), true);
      assert.throws(() => buildPostgresTls({tlsMode: 'verify-identity', tlsCertPath: cert}), /私钥/);
      assert.throws(() => buildPostgresTls({tlsMode: 'disabled', tlsCaPath: ca}), /禁用|清空/);
      await writeFile(key, '-----BEGIN ENCRYPTED PRIVATE KEY-----\nx\n-----END ENCRYPTED PRIVATE KEY-----');
      assert.throws(() => buildPostgresTls({tlsMode: 'required', tlsCertPath: cert, tlsKeyPath: key}), /加密/);
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });
});

describe('PostgreSQL cursor adapter', () => {
  it('uses one cursor declaration and bounded FETCH batches', async () => {
    const FakeClient = fakePgClient({rows: Array.from({length: 7}, (_, index) => [String(index + 1), `v${index + 1}`])});
    const adapter = new PostgresAdapter({loadDriver: async () => ({default: {Client: FakeClient, types: {getTypeParser() { return (value) => value; }}}})});
    const session = await adapter.connect({dialect: 'postgres', host: 'h'}, {password: 'secret', timeoutMs: 30_000});
    try {
      const result = await adapter.streamRead(session, {sql: 'SELECT id, value FROM t', maxRows: 3, maxBytes: 1024 * 1024});
      const queries = session.state.client.queries;
      assert.equal(queries.filter((sql) => sql.startsWith('DECLARE')).length, 1);
      assert.ok(queries.filter((sql) => sql.startsWith('FETCH')).length >= 1);
      assert.deepEqual(result.rows, [{id: '1', value: 'v1'}, {id: '2', value: 'v2'}, {id: '3', value: 'v3'}]);
      assert.equal(result.rowLimitExceeded, true);
      assert.equal(result.truncated, true);
      assert.ok(queries.includes('CLOSE dsh_read_cursor'));
      assert.ok(queries.includes('ROLLBACK'));
    } finally {
      await adapter.close(session);
    }
  });

  it('fails closed when the read-only session prologue is rejected', async () => {
    const FakeClient = fakePgClient({failPrologue: true});
    const adapter = new PostgresAdapter({loadDriver: async () => ({default: {Client: FakeClient, types: {getTypeParser() { return (value) => value; }}}})});
    await assert.rejects(
      adapter.connect({dialect: 'postgres'}, {password: 'secret'}),
      (error) => error?.code === 'DRIVER_UNAVAILABLE' && /权限|只读|认证/.test(error.message),
    );
  });
});

describe('PostgreSQL dataset loading', () => {
  it('uses streamRead for a native connection instead of LIMIT/OFFSET paging', async () => {
    const calls = [];
    const runner = {
      streamable: () => true,
      streamRead: async () => {
        calls.push('streamRead');
        return {
          columns: ['id'], rows: [{id: '1'}], truncated: false, capReached: false, bytesReached: false,
          elapsedMs: 1, executedSql: 'SELECT * FROM "t"', enforcement: 'session',
          consistency: {level: 'statement-snapshot', note: 'cursor'}, warnings: [],
        };
      },
      run: async () => { throw new Error('paged run must not be used'); },
      describeTable: async () => [],
    };
    const dataset = await loadDataset({
      side: 'left',
      source: {id: 's', name: 'pg', kind: 'database', dialect: 'postgres', driverMode: 'native'},
      dataset: {kind: 'table', table: 't'},
      runner,
      maxRows: 200,
    });
    assert.deepEqual(calls, ['streamRead']);
    assert.equal(dataset.readEngine, 'postgres-stream');
    assert.equal(dataset.consistency.level, 'statement-snapshot');
  });

  it('keeps the paged path when the adapter cannot stream (PostgreSQL CLI)', async () => {
    let paged = 0;
    const runner = {
      streamable: () => false,
      streamRead: async () => { throw new Error('must not stream'); },
      run: async () => {
        paged += 1;
        return {columns: ['id'], rows: [{id: '1'}], truncated: false, rowLimitExceeded: false, exitCode: 0, elapsedMs: 1, executedSql: 'SELECT', enforcement: 'session', warnings: []};
      },
      describeTable: async () => [],
    };
    const dataset = await loadDataset({
      side: 'left',
      source: {id: 's', name: 'pg-cli', kind: 'database', dialect: 'postgres'},
      dataset: {kind: 'table', table: 't'},
      runner,
      maxRows: 200,
    });
    assert.ok(paged >= 1);
    assert.equal(dataset.readEngine, 'postgres-paged');
  });
});

describe('PostgreSQL connection persistence', () => {
  it('persists native/TLS fields and preserves other connection fields', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-pg-p4-'));
    const store = new JsonStore(root, {logger});
    const service = createAssistantService({
      store,
      runner: registry({postgres: true}),
      logger,
      config: {nativeDrivers: {mysql: true, postgres: true, oracle: false}},
    });
    const directory = await mkdtemp(join(tmpdir(), 'dsh-pg-cert-'));
    const ca = join(directory, 'ca.pem');
    await writeFile(ca, 'CA');
    try {
      const project = await service.projects.createProject({name: 'p'});
      const source = await service.projects.createDatabaseSource(project.id, {
        name: 'pg', dialect: 'postgres', host: 'h', port: 5432, user: 'u', database: 'd',
        passwordRef: 'pg_ref', driverMode: 'native', tlsMode: 'verify-identity', tlsCaPath: ca,
      });
      assert.equal(source.driverMode, 'native');
      assert.equal(source.tlsMode, 'verify-identity');
      assert.equal(source.tlsCaPath, ca);
      assert.equal(source.passwordRef, 'pg_ref');
      const internal = await service.projects.requireSource(project.id, source.id);
      assert.equal(internal.driverMode, 'native');
      assert.equal(internal.tlsMode, 'verify-identity');
      const caps = await service.projects.driverCapabilities();
      assert.equal(caps.postgres.native.authorized, true);
      assert.equal(caps.postgres.native.available, true);
      const other = await service.projects.createProject({name: 'q'});
      const copied = await service.projects.copySource(other.id, project.id, source.id);
      assert.equal(copied.driverMode, 'native');
      assert.equal(copied.tlsMode, 'verify-identity');
      const updated = await service.projects.updateSource(project.id, source.id, {tlsMode: 'disabled'});
      assert.equal(updated.tlsMode, 'disabled');
      assert.equal(updated.tlsCaPath, undefined);
      assert.equal(updated.passwordRef, 'pg_ref');
      await service.projects.updateSource(project.id, source.id, {tlsMode: 'required'});
      const cli = await service.projects.updateSource(project.id, source.id, {driverMode: 'cli'});
      assert.equal(cli.driverMode, 'cli');
      assert.equal(cli.tlsMode, 'required', 'TLS configuration stays dormant instead of being destroyed');
    } finally {
      await rm(directory, {recursive: true, force: true});
      await rm(root, {recursive: true, force: true});
    }
  });

  it('defaults a new native source without TLS fields to identity verification, not plaintext', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-pg-p4-'));
    const store = new JsonStore(root, {logger});
    const service = createAssistantService({store, runner: registry({postgres: true}), logger, config: {nativeDrivers: {postgres: true}}});
    try {
      const project = await service.projects.createProject({name: 'p'});
      const source = await service.projects.createDatabaseSource(project.id, {name: 'native-default', dialect: 'postgres', host: 'h', port: 5432, user: 'u', database: 'd', driverMode: 'native'});
      assert.equal(source.tlsMode, 'verify-identity');
    } finally {
      await rm(root, {recursive: true, force: true});
    }
  });

  it('keeps old PostgreSQL sources on CLI and exposes no native claim', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-pg-p4-'));
    const store = new JsonStore(root, {logger});
    const service = createAssistantService({store, runner: registry({postgres: true}), logger, config: {nativeDrivers: {postgres: true}}});
    try {
      const project = await service.projects.createProject({name: 'p'});
      const source = await service.projects.createDatabaseSource(project.id, {name: 'old', dialect: 'postgres', host: 'h', port: 5432, user: 'u', database: 'd', driverMode: 'cli'});
      assert.equal(source.driverMode, 'cli');
      assert.equal(source.tlsMode, 'disabled');
    } finally {
      await rm(root, {recursive: true, force: true});
    }
  });
});

describe('phase-4 PostgreSQL UI', () => {
  it('offers pg native and TLS security choices', () => {
    const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
    assert.match(source, /内置驱动 pg/);
    assert.match(source, /SSL\/TLS 连接安全/);
    assert.match(source, /verify-identity/);
    assert.match(source, /PostgreSQL/);
  });
});
