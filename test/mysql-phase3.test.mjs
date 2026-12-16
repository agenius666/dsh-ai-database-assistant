/**
 * Phase-3 tests for MySQL native gray rollout: per-dialect authorization,
 * mysql2 capability/error classification, TLS mapping, persistence, and the
 * fail-closed read-only prologue.
 *
 * No real database is required here; the real MySQL matrix lives in
 * `scripts/driver-integration.mjs` and the acceptance notes.
 *
 * @module test/mysql-phase3.test
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, it} from 'node:test';

import {Mysql2Adapter} from '../src/db/adapters/mysql2.js';
import {classifyMysqlError} from '../src/db/adapters/mysql-errors.js';
import {mysqlNativeCapability} from '../src/db/driver-capabilities.js';
import {createDriverRegistry} from '../src/db/driver-registry.js';
import {
  DEFAULT_NATIVE_DRIVERS,
  nativeDriverAllowed,
  normalizeNativeDrivers,
} from '../src/db/driver-policy.js';
import {buildMysqlTls, describeTlsMode, normalizeTlsMode} from '../src/db/mysql-tls.js';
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
 * Create a temporary SERVICE fixture.
 *
 * @returns {Promise<{root: string, store: JsonStore, service: object, cleanup: () => Promise<void>}>} fixture.
 */
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-mysql-p3-'));
  const store = new JsonStore(root, {logger});
  const service = createAssistantService({
    store,
    runner: createDriverRegistry({spawn() {}, resolveExecutable: async () => '', logger, defaults: DEFAULTS, nativeEnabled: {mysql: true}}),
    logger,
    config: {nativeDrivers: {mysql: true, postgres: false, oracle: false}},
  });
  return {root, store, service, cleanup: () => rm(root, {recursive: true, force: true})};
}

describe('native driver policy', () => {
  it('accepts legacy booleans and per-dialect objects', () => {
    assert.deepEqual(normalizeNativeDrivers(true), {mysql: true, postgres: true, oracle: true});
    assert.deepEqual(normalizeNativeDrivers(false), {mysql: false, postgres: false, oracle: false});
    assert.deepEqual(normalizeNativeDrivers(undefined), {mysql: false, postgres: false, oracle: false});
    assert.deepEqual(normalizeNativeDrivers({mysql: true, postgres: false, oracle: true}), {mysql: true, postgres: false, oracle: true});
    // Phase 12: MySQL, PostgreSQL and Oracle native are all open by default.
    assert.deepEqual(DEFAULT_NATIVE_DRIVERS, {mysql: true, postgres: true, oracle: true});
    assert.equal(nativeDriverAllowed({mysql: true}, 'mysql'), true);
    assert.equal(nativeDriverAllowed({mysql: true}, 'postgres'), false);
    assert.equal(nativeDriverAllowed({mysql: true}, 'oracle'), false);
    assert.equal(nativeDriverAllowed(undefined, 'sqlite'), true);
    assert.equal(nativeDriverAllowed(undefined, 'sqlserver'), true);
  });

  it('opens only the authorized dialect in the registry', () => {
    const reg = registry({mysql: true, postgres: false, oracle: false});
    assert.equal(reg.adapterFor({dialect: 'mysql', driverMode: 'native'}).id, 'mysql:mysql2');
    assert.throws(() => reg.adapterFor({dialect: 'postgres', driverMode: 'native'}), /内部测试|nativeDrivers/);
    assert.throws(() => reg.adapterFor({dialect: 'oracle', driverMode: 'native'}), /内部测试|nativeDrivers/);
    // SQLite remains independent of this policy.
    assert.equal(reg.adapterFor({dialect: 'sqlite', driverMode: 'native'}).id, 'sqlite:node');
  });
});

describe('mysql2 capability and error classification', () => {
  it('distinguishes missing, load-failed and available drivers', async () => {
    const missing = await mysqlNativeCapability({loadDriver: async () => { throw Object.assign(new Error('Cannot find package mysql2'), {code: 'ERR_MODULE_NOT_FOUND'}); }});
    assert.equal(missing.available, false);
    assert.equal(missing.category, 'driver-missing');
    const loadFailed = await mysqlNativeCapability({loadDriver: async () => { throw new Error('native binding exploded'); }});
    assert.equal(loadFailed.available, false);
    assert.equal(loadFailed.category, 'driver-load');
    const available = await mysqlNativeCapability();
    assert.equal(available.available, true);
    assert.equal(available.version, '3.24.6');
  });

  it('classifies authentication, permission, TLS, timeout, network and read-only failures', () => {
    const cases = [
      [{code: 'ER_ACCESS_DENIED_ERROR', message: 'Access denied for user'}, 'auth'],
      [{code: 'ER_DBACCESS_DENIED_ERROR', message: 'Access denied for user to database'}, 'permission'],
      [{code: 'ER_TABLEACCESS_DENIED_ERROR', message: 'SELECT command denied'}, 'permission'],
      [{code: 'ER_NOT_SUPPORTED_AUTH_MODE', message: 'unsupported auth plugin'}, 'auth-unsupported'],
      [{code: 'HANDSHAKE_SSL_ERROR', message: 'certificate verify failed'}, 'tls'],
      [{code: 'ETIMEDOUT', message: 'connect ETIMEDOUT'}, 'timeout'],
      [{code: 'ECONNREFUSED', message: 'connect ECONNREFUSED'}, 'network'],
      [{code: 1792, message: 'Cannot execute statement in a READ ONLY transaction'}, 'read-only'],
      [{code: 'ER_BAD_FIELD_ERROR', message: 'Unknown column'}, 'query'],
    ];
    for (const [error, expected] of cases) {
      const classified = classifyMysqlError(error, {stage: expected === 'query' ? 'query' : 'connect'});
      assert.equal(classified.category, expected, error.code);
    }
    const redacted = classifyMysqlError({code: 'ER_ACCESS_DENIED_ERROR', message: 'password=super-secret'}, {stage: 'connect', secrets: ['super-secret']});
    assert.equal(redacted.message.includes('super-secret'), false);
  });
});

describe('MySQL TLS mapping', () => {
  it('maps each mode to explicit verification behavior', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-mysql-tls-'));
    try {
      const ca = join(directory, 'ca.pem');
      const cert = join(directory, 'client.pem');
      const key = join(directory, 'client.key');
      await writeFile(ca, 'CA');
      await writeFile(cert, 'CERT');
      await writeFile(key, 'KEY');
      assert.equal(normalizeTlsMode(undefined), 'disabled');
      assert.match(describeTlsMode('verify-identity'), /主机名/);
      assert.deepEqual(buildMysqlTls({}), {mode: 'disabled', ssl: undefined, verifyIdentity: false});
      const required = buildMysqlTls({tlsMode: 'required'});
      assert.equal(required.ssl.rejectUnauthorized, false);
      assert.equal(required.ssl.verifyIdentity, false);
      const caOnly = buildMysqlTls({tlsMode: 'verify-ca', tlsCaPath: ca});
      assert.equal(caOnly.ssl.rejectUnauthorized, true);
      assert.equal(caOnly.ssl.verifyIdentity, false);
      assert.equal(Buffer.isBuffer(caOnly.ssl.ca), true);
      const identity = buildMysqlTls({tlsMode: 'verify-identity', tlsCaPath: ca, tlsCertPath: cert, tlsKeyPath: key});
      assert.equal(identity.ssl.rejectUnauthorized, true);
      assert.equal(identity.ssl.verifyIdentity, true);
      assert.equal(Buffer.isBuffer(identity.ssl.cert), true);
      assert.equal(Buffer.isBuffer(identity.ssl.key), true);
      assert.throws(() => buildMysqlTls({tlsMode: 'verify-identity', tlsCertPath: cert}), /私钥/);
      assert.throws(() => buildMysqlTls({tlsMode: 'disabled', tlsCaPath: ca}), /禁止|清空|禁用/);
      await writeFile(key, '-----BEGIN ENCRYPTED PRIVATE KEY-----\nx\n-----END ENCRYPTED PRIVATE KEY-----');
      assert.throws(() => buildMysqlTls({tlsMode: 'required', tlsCertPath: cert, tlsKeyPath: key}), /加密/);
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });
});

describe('MySQL native fail-closed behavior', () => {
  /**
   * Build a fake mysql2 module and connection.
   *
   * @param {{connectError?: object, prologueError?: object}} [options] options.
   * @returns {object} module.
   */
  function fakeModule(options = {}) {
    const connection = {
      queries: [],
      on() {},
      async query(sql) {
        this.queries.push(sql);
        if (options.prologueError !== undefined) throw options.prologueError;
        return [{}, []];
      },
      connection: {stream: {destroy() {}}, removeListener() {}},
      destroy() {},
    };
    return {
      default: {
        async createConnection() {
          if (options.connectError !== undefined) throw options.connectError;
          return connection;
        },
      },
    };
  }

  it('aborts when the read-only prologue is rejected', async () => {
    const adapter = new Mysql2Adapter({loadDriver: async () => fakeModule({prologueError: {code: 'ER_UNKNOWN_ERROR', message: 'prologue rejected'}})});
    await assert.rejects(
      adapter.connect({dialect: 'mysql'}, {password: 'secret'}),
      (error) => error?.code === 'DRIVER_QUERY' && /只读会话初始化失败/.test(error.message),
    );
  });

  it('classifies a connect authentication failure instead of saying "not installed"', async () => {
    const adapter = new Mysql2Adapter({loadDriver: async () => fakeModule({connectError: {code: 'ER_ACCESS_DENIED_ERROR', message: 'Access denied'}})});
    await assert.rejects(
      adapter.connect({dialect: 'mysql'}, {password: 'secret'}),
      (error) => error?.code === 'DRIVER_UNAVAILABLE' && /认证失败/.test(error.message) && !/未安装/.test(error.message),
    );
  });
});

describe('MySQL connection persistence', () => {
  it('persists driverMode and TLS fields without touching unrelated fields', async () => {
    const f = await fixture();
    try {
      const directory = await mkdtemp(join(tmpdir(), 'dsh-mysql-cert-'));
      const ca = join(directory, 'ca.pem');
      await writeFile(ca, 'CA');
      try {
        const project = await f.service.projects.createProject({name: 'p'});
        const source = await f.service.projects.createDatabaseSource(project.id, {
          name: 'mysql', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd',
          passwordRef: 'app_db', driverMode: 'native', tlsMode: 'verify-identity', tlsCaPath: ca,
        });
        assert.equal(source.driverMode, 'native');
        assert.equal(source.tlsMode, 'verify-identity');
        assert.equal(source.tlsCaPath, ca);
        assert.equal(source.passwordRef, 'app_db');
        const internal = await f.service.projects.requireSource(project.id, source.id);
        assert.equal(internal.driverMode, 'native');
        assert.equal(internal.tlsMode, 'verify-identity');
        const other = await f.service.projects.createProject({name: 'q'});
        const copied = await f.service.projects.copySource(other.id, project.id, source.id);
        assert.equal(copied.driverMode, 'native');
        assert.equal(copied.tlsMode, 'verify-identity');
        assert.equal(copied.tlsCaPath, ca);
        assert.equal(copied.passwordRef, 'app_db');
        const restarted = createAssistantService({store: f.store, runner: createDriverRegistry({spawn() {}, resolveExecutable: async () => '', logger, defaults: DEFAULTS, nativeEnabled: {mysql: true}}), logger, config: {nativeDrivers: {mysql: true, postgres: false, oracle: false}}});
        const persisted = await restarted.projects.listSources(project.id);
        assert.equal(persisted.find((entry) => entry.id === source.id).driverMode, 'native');
        assert.equal(persisted.find((entry) => entry.id === source.id).tlsMode, 'verify-identity');
        const caps = await f.service.projects.driverCapabilities();
        assert.equal(caps.mysql.native.available, true);
        assert.equal(caps.mysql.native.authorized, true);
        const updated = await f.service.projects.updateSource(project.id, source.id, {tlsMode: 'disabled'});
        assert.equal(updated.tlsMode, 'disabled');
        assert.equal(updated.tlsCaPath, undefined);
        assert.equal(updated.passwordRef, 'app_db');
        assert.equal(updated.driverMode, 'native');
        // Re-enable TLS, then CLI mode must not silently retain it.
        await f.service.projects.updateSource(project.id, source.id, {tlsMode: 'required'});
        const cli = await f.service.projects.updateSource(project.id, source.id, {driverMode: 'cli'});
        assert.equal(cli.driverMode, 'cli');
        assert.equal(cli.tlsMode, 'required', 'TLS configuration stays dormant instead of being destroyed');
      } finally {
        await rm(directory, {recursive: true, force: true});
      }
    } finally {
      await f.cleanup();
    }
  });

  it('refuses MySQL native when the dialect is not authorized', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-mysql-p3-'));
    const store = new JsonStore(root, {logger});
    const service = createAssistantService({
      store,
      runner: createDriverRegistry({spawn() {}, resolveExecutable: async () => '', logger, defaults: DEFAULTS, nativeEnabled: {mysql: false}}),
      logger,
      config: {nativeDrivers: {mysql: false, postgres: false, oracle: false}},
    });
    try {
      const project = await service.projects.createProject({name: 'p'});
      await assert.rejects(
        service.projects.createDatabaseSource(project.id, {name: 'm', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd', driverMode: 'native'}),
        /已被宿主配置禁用（nativeDrivers\.mysql=false）/,
      );
      const caps = await service.projects.driverCapabilities();
      assert.equal(caps.mysql.native.authorized, false);
      assert.equal(caps.mysql.native.available, false);
    } finally {
      await rm(root, {recursive: true, force: true});
    }
  });
});

describe('phase-3 MySQL UI', () => {
  it('offers mysql2 and TLS choices with security labels', () => {
    const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
    assert.match(source, /内置驱动 mysql2/);
    assert.match(source, /SSL\/TLS 连接安全/);
    assert.match(source, /verify-identity/);
    assert.match(source, /CA 证书路径/);
    assert.match(source, /客户端私钥路径/);
  });
});

describe('phase-3 plugin defaults', () => {
  it('authorizes MySQL, PostgreSQL and Oracle native as of phase 12', async () => {
    const {DEFAULTS: HOST_DEFAULTS} = await import('../index.js');
    assert.deepEqual(HOST_DEFAULTS.nativeDrivers, {mysql: true, postgres: true, oracle: true});
  });
});
