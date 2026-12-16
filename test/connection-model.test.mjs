/**
 * Phase-10 connection model tests.
 *
 * These tests exercise the persisted source model only: new per-connection
 * options, Oracle identifier modes, SQL Server instance/auth rules and the
 * historical-source compatibility path. No database is connected; real
 * acceptance is performed by the phase-10 scripts.
 *
 * @module test/connection-model.test
 */
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, sep, basename} from 'node:path';
import {describe, it} from 'node:test';

import {createAssistantService} from '../src/services/index.js';
import {JsonStore} from '../src/store.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});

/**
 * Remove one of our temp fixture directories.
 *
 * @param {string} target directory.
 * @returns {Promise<void>} resolves after removal.
 */
async function removeFixture(target) {
  const resolved = resolve(target);
  const temporaryRoot = resolve(tmpdir());
  if (!(resolved === temporaryRoot || resolved.startsWith(`${temporaryRoot}${sep}`)) || !basename(resolved).startsWith('ita-cm-')) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

/**
 * Compose a service on a fresh store with native drivers authorized.
 *
 * @returns {Promise<{service: object, storeRoot: string, project: object, cleanup: () => Promise<void>}>} fixture.
 */
async function fixture() {
  const storeRoot = await mkdtemp(join(tmpdir(), 'ita-cm-'));
  await mkdir(storeRoot, {recursive: true});
  const service = createAssistantService({
    store: new JsonStore(storeRoot, {logger}),
    logger,
    config: {nativeDrivers: {mysql: true, postgres: true, oracle: false}},
  });
  const project = await service.projects.createProject({name: 'connection model'});
  return {service, storeRoot, project, cleanup: () => removeFixture(storeRoot)};
}

/**
 * Create a temporary readable file.
 *
 * @param {string} root temp root.
 * @param {string} name file name.
 * @param {string} [content] content.
 * @returns {Promise<string>} absolute path.
 */
async function tempFile(root, name, content = 'x') {
  const path = join(root, name);
  await writeFile(path, content);
  return path;
}

describe('per-connection options', () => {
  it('persists separate connect/query timeouts, TLS identity and custom params', async () => {
    const {service, project, cleanup} = await fixture();
    try {
      const source = await service.projects.createDatabaseSource(project.id, {
        name: 'mysql-options',
        dialect: 'mysql',
        driverMode: 'native',
        host: 'db.example.com',
        port: 3306,
        user: 'reader',
        database: 'app',
        tlsMode: 'verify-identity',
        tlsServerName: 'mysql.internal.example',
        connectTimeoutMs: 5000,
        queryTimeoutMs: 20000,
        customParams: {timezone: '+00:00', appName: 'dsh-test'},
      });
      assert.equal(source.connectTimeoutMs, 5000);
      assert.equal(source.queryTimeoutMs, 20000);
      assert.equal(source.tlsServerName, 'mysql.internal.example');
      assert.deepEqual(source.customParams, {timezone: '+00:00', appName: 'dsh-test'});

      const updated = await service.projects.updateSource(project.id, source.id, {
        connectTimeoutMs: '',
        customParams: {application_name: 'not-allowed'},
      }).catch((error) => error);
      // "" clears the timeout; the unsupported parameter is rejected atomically.
      assert.ok(updated instanceof Error, 'unsupported custom param must be rejected');
      const stored = await service.projects.requireSource(project.id, source.id);
      assert.equal(stored.connectTimeoutMs, 5000, 'a rejected update must not change the source');
    } finally {
      await cleanup();
    }
  });

  it('rejects unknown custom parameters and out-of-range timeouts', async () => {
    const {service, project, cleanup} = await fixture();
    try {
      await assert.rejects(
        service.projects.createDatabaseSource(project.id, {
          name: 'bad-param', dialect: 'postgres', driverMode: 'native',
          host: 'localhost', port: 5432, user: 'reader', database: 'app',
          customParams: {sslmode: 'disable'},
        }),
        /不支持自定义连接参数/,
      );
      await assert.rejects(
        service.projects.createDatabaseSource(project.id, {
          name: 'bad-timeout', dialect: 'mysql', driverMode: 'native',
          host: 'localhost', port: 3306, user: 'reader', database: 'app',
          connectTimeoutMs: 10,
        }),
        /连接超时/,
      );
    } finally {
      await cleanup();
    }
  });

  it('stores a TLS private-key passphrase only as a credential reference', async () => {
    const {service, project, storeRoot, cleanup} = await fixture();
    try {
      const ca = await tempFile(storeRoot, 'ca.pem');
      const cert = await tempFile(storeRoot, 'client.pem');
      const key = await tempFile(storeRoot, 'client.key');
      const source = await service.projects.createDatabaseSource(project.id, {
        name: 'mysql-cert', dialect: 'mysql', driverMode: 'native',
        host: 'localhost', port: 3306, user: 'reader', database: 'app',
        tlsMode: 'verify-identity', tlsCaPath: ca, tlsCertPath: cert, tlsKeyPath: key,
        tlsKeyPassphraseRef: 'ai_key_passphrase',
      });
      assert.equal(source.tlsKeyPassphraseRef, 'ai_key_passphrase');
      assert.equal(source.hasTlsKeyPassphrase, true);
      const stored = await service.projects.requireSource(project.id, source.id);
      assert.equal(stored.tlsKeyPassphrase, undefined, 'literal passphrase must never be stored');
    } finally {
      await cleanup();
    }
  });
});

describe('SQL Server instance and authentication', () => {
  it('accepts a named instance without a fixed port and rejects both together', async () => {
    const {service, project, cleanup} = await fixture();
    try {
      const source = await service.projects.createDatabaseSource(project.id, {
        name: 'mssql-instance', dialect: 'sqlserver', driverMode: 'native',
        host: 'sql.example.com', user: 'reader', database: 'app',
        sqlserverInstance: 'SQLEXPRESS', tlsMode: 'required',
      });
      assert.equal(source.sqlserverInstance, 'SQLEXPRESS');
      assert.equal(source.port, undefined);

      await assert.rejects(
        service.projects.createDatabaseSource(project.id, {
          name: 'mssql-conflict', dialect: 'sqlserver', driverMode: 'native',
          host: 'sql.example.com', port: 1433, user: 'reader', database: 'app',
          sqlserverInstance: 'SQLEXPRESS',
        }),
        /命名实例与固定端口不能同时指定/,
      );
    } finally {
      await cleanup();
    }
  });

  it('only exposes the verified SQL login auth mode', async () => {
    const {service, project, cleanup} = await fixture();
    try {
      const source = await service.projects.createDatabaseSource(project.id, {
        name: 'mssql-sql-auth', dialect: 'sqlserver', driverMode: 'native',
        host: 'sql.example.com', port: 1433, user: 'reader', database: 'app',
        sqlserverAuthMode: 'sql', tlsMode: 'required',
      });
      assert.equal(source.sqlserverAuthMode, 'sql');
      await assert.rejects(
        service.projects.createDatabaseSource(project.id, {
          name: 'mssql-sspi', dialect: 'sqlserver', driverMode: 'native',
          host: 'sql.example.com', port: 1433, user: 'reader', database: 'app',
          sqlserverAuthMode: 'windows',
        }),
        /只支持 SQL Server 身份验证/,
      );
    } finally {
      await cleanup();
    }
  });
});

describe('Oracle identifier modes', () => {
  it('keeps Service Name, SID, TNS Alias and descriptor as separate modes', async () => {
    const {service, project, storeRoot, cleanup} = await fixture();
    try {
      const serviceSource = await service.projects.createDatabaseSource(project.id, {
        name: 'ora-service', dialect: 'oracle', driverMode: 'cli',
        host: 'ora.example.com', port: 1521, user: 'reader', database: 'ORCLPDB1',
        oracleConnectType: 'service', oracleTlsMode: 'disabled',
      });
      assert.equal(serviceSource.oracleConnectType, 'service');

      const sidSource = await service.projects.createDatabaseSource(project.id, {
        name: 'ora-sid', dialect: 'oracle', driverMode: 'cli',
        host: 'ora.example.com', port: 1521, user: 'reader', sid: 'ORCL',
        oracleConnectType: 'sid', oracleTlsMode: 'disabled',
      });
      assert.equal(sidSource.oracleConnectType, 'sid');
      assert.equal(sidSource.sid, 'ORCL');

      const tnsDir = join(storeRoot, 'tns');
      await mkdir(tnsDir);
      const tnsSource = await service.projects.createDatabaseSource(project.id, {
        name: 'ora-tns', dialect: 'oracle', driverMode: 'cli',
        host: 'ora.example.com', port: 1521, user: 'reader',
        oracleConnectType: 'tns', oracleTnsAlias: 'ORCL_ALIAS', oracleConfigDir: tnsDir,
        oracleTlsMode: 'disabled',
      });
      assert.equal(tnsSource.oracleConnectType, 'tns');
      assert.equal(tnsSource.oracleTnsAlias, 'ORCL_ALIAS');

      const descriptorSource = await service.projects.createDatabaseSource(project.id, {
        name: 'ora-descriptor', dialect: 'oracle', driverMode: 'cli',
        host: 'ora.example.com', port: 1521, user: 'reader',
        oracleConnectType: 'descriptor',
        oracleConnectString: '(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=ora.example.com)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=ORCLPDB1)))',
        oracleTlsMode: 'disabled',
      });
      assert.equal(descriptorSource.oracleConnectType, 'descriptor');
      assert.match(descriptorSource.oracleConnectString, /DESCRIPTION/);
    } finally {
      await cleanup();
    }
  });

  it('clears the previous identifier when the mode changes', async () => {
    const {service, project, cleanup} = await fixture();
    try {
      const source = await service.projects.createDatabaseSource(project.id, {
        name: 'ora-switch', dialect: 'oracle', driverMode: 'cli',
        host: 'ora.example.com', port: 1521, user: 'reader', sid: 'ORCL',
        oracleConnectType: 'sid', oracleTlsMode: 'disabled',
      });
      const updated = await service.projects.updateSource(project.id, source.id, {
        oracleConnectType: 'service',
        database: 'ORCLPDB1',
      });
      assert.equal(updated.oracleConnectType, 'service');
      assert.equal(updated.sid, undefined);
    } finally {
      await cleanup();
    }
  });

  it('keeps a legacy descriptor source unchanged on unrelated updates', async () => {
    const {service, project, storeRoot, cleanup} = await fixture();
    try {
      const legacy = {
        id: 'S-legacy', projectId: project.id, kind: 'database', name: 'legacy-ora',
        dialect: 'oracle', host: 'ora.example.com', port: 1521, user: 'reader',
        oracleConnectString: '(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=ora.example.com)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=ORCL)))',
        oracleTlsMode: 'disabled', status: {available: false, reason: 'old'},
        createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      };
      await mkdir(join(storeRoot, 'projects', project.id), {recursive: true});
      await writeFile(join(storeRoot, 'projects', project.id, 'sources.json'), JSON.stringify({sources: [legacy]}));
      const updated = await service.projects.updateSource(project.id, legacy.id, {name: 'legacy-renamed'});
      assert.match(updated.oracleConnectString, /DESCRIPTION/);
    } finally {
      await cleanup();
    }
  });
});
