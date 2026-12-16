/**
 * Phase-8 Windows acceptance regressions.
 *
 * These tests cover the defects found while running the phase-7 acceptance
 * harness on Windows:
 *
 *   * the credentials file written by DSH Desktop 0.2.2-rc.5 (four-space
 *     indentation plus a braced flow map with trailing commas) was not parsed,
 *     so every saved test target resolved to "credential ref missing";
 *   * a bare command such as `sqlplus` was not resolved with PATHEXT, so the CLI
 *     transports reported "未找到命令" although the client was on PATH;
 *   * the Oracle Instant Client default was a macOS absolute path;
 *   * per-run test overrides (RDS self-signed SQL Server certificate, Neon TLS,
 *     Oracle service variable) were not applied to saved sources;
 *   * a cancelled/timed-out SQLite child could still hold the database file for
 *     a few milliseconds; close() did not wait for the pending teardown, so the
 *     next unlink failed with EBUSY on Windows.
 *
 * Fake/isolated fixtures only; no production database is touched.
 *
 * @module test/phase8-windows.test
 */
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, it} from 'node:test';

import {SqliteAdapter} from '../src/db/adapters/sqlite.js';
import {sqliteNativeCapability} from '../src/db/driver-capabilities.js';
import {listSchemasSql} from '../src/db/dialects.js';
import {mysqlClientCommand, oracleLibDirDefault, resolveExecutable} from './helpers/cli.mjs';
import {parseCredentialRefs, resolveTargets} from './helpers/credentials.mjs';

/**
 * Run one async body with temporary environment variables.
 *
 * @param {Record<string, string|undefined>} values name → value (undefined deletes).
 * @param {() => Promise<void>} body body.
 * @returns {Promise<void>} resolves after the body.
 */
async function withEnv(values, body) {
  const saved = {};
  for (const [name, value] of Object.entries(values)) {
    saved[name] = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  try {
    await body();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

describe('phase 8 - DSH Desktop credentials format', () => {
  it('parses the 0.2.2-rc.5 flowing refs block without reading records secrets', () => {
    const text = [
      'version: 1',
      'records:',
      '  client-connection/abc:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      secret: record-secret-must-not-leak',
      'refs:',
      '  {',
      '    OPENCODE_GO_API_KEY: oc_sk_plain,',
      '    ai_database_assistant_S_1: unit-test-secret-value,',
      '    "quoted:key": "va\\"lue,with,comma",',
      "    'single-key': 'it''s,quoted',",
      '  }',
      '',
    ].join('\n');
    const refs = parseCredentialRefs(text);
    assert.equal(refs.get('OPENCODE_GO_API_KEY'), 'oc_sk_plain');
    assert.equal(refs.get('ai_database_assistant_S_1'), 'unit-test-secret-value');
    assert.equal(refs.get('quoted:key'), 'va"lue,with,comma');
    assert.equal(refs.get('single-key'), "it's,quoted");
    assert.equal(refs.has('secret'), false);
    assert.equal([...refs.values()].some((value) => value.includes('record-secret')), false);
  });

  it('still parses the classic two-space block form and stops after refs', () => {
    const text = [
      'version: 1',
      'refs:',
      '  SIMPLE: value',
      '  WITH_COLON: a:b:c',
      'other:',
      '  NOT_A_REF: nope',
    ].join('\n');
    const refs = parseCredentialRefs(text);
    assert.equal(refs.get('SIMPLE'), 'value');
    assert.equal(refs.get('WITH_COLON'), 'a:b:c');
    assert.equal(refs.has('NOT_A_REF'), false);
  });
});

describe('phase 8 - per-run saved-source overrides', () => {
  it('applies SQL Server trust, PostgreSQL TLS and Oracle service overrides to saved sources', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-phase8-refs-'));
    try {
      await mkdir(join(home, 'ai-database-assistant', 'projects', 'P-1'), {recursive: true});
      await writeFile(join(home, '.credentials.yaml'), [
        'version: 1',
        'refs:',
        '  ref_mssql: pw1',
        '  ref_pg: pw2',
        '  ref_oracle: pw3',
        '',
      ].join('\n'), 'utf8');
      const base = {projectId: 'P-1', kind: 'database', port: 1, user: 'u', database: 'd', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'};
      const sources = [
        {...base, id: 'S-1', name: 'mssql', dialect: 'sqlserver', host: 'h', trustServerCertificate: false, driverMode: 'native', passwordRef: 'ref_mssql'},
        {...base, id: 'S-2', name: 'pg', dialect: 'postgres', host: 'h', tlsMode: 'disabled', driverMode: 'native', passwordRef: 'ref_pg'},
        {...base, id: 'S-3', name: 'ora', dialect: 'oracle', host: 'h', port: 1529, database: 'oratest', driverMode: 'cli', passwordRef: 'ref_oracle'},
      ];
      await writeFile(join(home, 'ai-database-assistant', 'projects', 'P-1', 'sources.json'), `${JSON.stringify({sources}, null, 2)}\n`, 'utf8');

      await withEnv({
        DSH_HOME: home,
        DSH_TEST_MSSQL_TRUST_SERVER_CERTIFICATE: 'true',
        DSH_TEST_PG_TLS_MODE: 'required',
        DSH_TEST_ORACLE_SERVICE: 'oratest',
      }, async () => {
        const targets = await resolveTargets();
        assert.equal(targets.warnings.length, 1, targets.warnings.join(';'));
        assert.match(targets.warnings[0], /mysql/u);
        assert.equal(targets.sqlserver.connection.trustServerCertificate, true);
        assert.equal(targets.postgres.connection.tlsMode, 'required');
        assert.equal(targets.oracle.connection.database, 'oratest');
        assert.equal(targets.oracle.connection.serviceName, 'oratest');
        assert.equal(targets.mysql, null);
      });
    } finally {
      await rm(home, {recursive: true, force: true});
    }
  });

  it('maps DSH_TEST_ORACLE_SERVICE for environment-only targets', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-phase8-refs-empty-'));
    try {
      await withEnv({
        DSH_HOME: home,
        DSH_TEST_ORACLE_HOST: '127.0.0.1',
        DSH_TEST_ORACLE_PORT: '1529',
        DSH_TEST_ORACLE_USER: 'TESTUSER',
        DSH_TEST_ORACLE_SERVICE: 'oratest',
        DSH_TEST_ORACLE_PASSWORD: 'fake-password',
        DSH_TEST_ORACLE_DRIVER_MODE: 'cli',
      }, async () => {
        const targets = await resolveTargets();
        assert.equal(targets.oracle.connection.database, 'oratest');
        assert.equal(targets.oracle.connection.serviceName, 'oratest');
        assert.equal(targets.oracle.connection.driverMode, 'cli');
        assert.equal(targets.oracle.password, 'fake-password');
      });
    } finally {
      await rm(home, {recursive: true, force: true});
    }
  });
});

describe('phase 8 - cross-platform CLI resolution', () => {
  it('resolves a bare command that only exists with a PATHEXT suffix on Windows', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-phase8-path-'));
    try {
      const fileName = process.platform === 'win32' ? 'phase8-tool.exe' : 'phase8-tool';
      await writeFile(join(dir, fileName), '', {mode: 0o755});
      const env = {PATH: dir, PATHEXT: '.COM;.EXE;.BAT;.CMD'};
      const resolved = resolveExecutable('phase8-tool', env);
      if (process.platform === 'win32') assert.equal(resolved.toLowerCase(), join(dir, fileName).toLowerCase());
      else assert.equal(resolved, join(dir, fileName));
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });

  it('resolves an absolute executable path that contains spaces', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-phase8 path '));
    try {
      const fileName = process.platform === 'win32' ? 'my tool.exe' : 'my tool';
      await writeFile(join(dir, fileName), '', {mode: 0o755});
      assert.equal(resolveExecutable(join(dir, fileName), {}), join(dir, fileName));
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });

  it('honours the MySQL client override and platform default', () => {
    assert.equal(mysqlClientCommand({DSH_TEST_MYSQL_CLIENT: 'C:\\MySQL\\bin\\mysql.exe'}), 'C:\\MySQL\\bin\\mysql.exe');
    assert.equal(mysqlClientCommand({DSH_PHASE7_MYSQL_CLIENT: '/opt/custom/mysql'}), '/opt/custom/mysql');
    const fallback = mysqlClientCommand({});
    if (process.platform === 'darwin') assert.equal(fallback, '/opt/homebrew/opt/mysql-client@8.4/bin/mysql');
    else assert.equal(fallback, 'mysql');
  });
});

describe('phase 8 - Oracle Instant Client directory', () => {
  it('prefers DSH_PHASE7_ORACLE_LIB_DIR and does not hard-code a Mac path elsewhere', async () => {
    await withEnv({DSH_PHASE7_ORACLE_LIB_DIR: 'C:\\oracle\\instantclient_23_26'}, async () => {
      assert.equal(oracleLibDirDefault(), 'C:\\oracle\\instantclient_23_26');
    });
    await withEnv({DSH_PHASE7_ORACLE_LIB_DIR: undefined}, async () => {
      if (process.platform === 'darwin') assert.equal(oracleLibDirDefault(), '/opt/oracle/instantclient_23_26');
      else assert.equal(oracleLibDirDefault(), undefined);
    });
  });
});

describe('phase 8 - Oracle schema discovery', () => {
  it('puts the current schema first so the runner row cap cannot hide it on shared CDBs', () => {
    const sql = listSchemasSql('oracle');
    assert.match(sql, /ORDER BY CASE WHEN username = SYS_CONTEXT\('USERENV','CURRENT_SCHEMA'\) THEN 0 ELSE 1 END, username/u);
  });
});

describe('phase 8 - SQLite child teardown releases the file on Windows', () => {
  it('close() after cancellation waits for the killed child so the database file can be removed', async (t) => {
    const capability = await sqliteNativeCapability();
    if (capability.available !== true) {
      // Node 22 lacks the write-denying authorizer, so native SQLite is
      // correctly unavailable there; the teardown path cannot be exercised.
      t.skip(`SQLite native unavailable on this runtime: ${capability.reason}`);
      return;
    }
    const dir = await mkdtemp(join(tmpdir(), 'dsh-phase8-sqlite-'));
    const file = join(dir, 'fixture.sqlite');
    try {
      const {DatabaseSync} = await import('node:sqlite');
      const setup = new DatabaseSync(file);
      setup.exec('CREATE TABLE sample (id INTEGER PRIMARY KEY, payload TEXT)');
      setup.close();

      const adapter = new SqliteAdapter();
      const controller = new AbortController();
      const session = await adapter.connect({dialect: 'sqlite', file}, {timeoutMs: 30_000, signal: controller.signal});
      const query = 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 50000000) SELECT count(*) AS n FROM c';
      setTimeout(() => controller.abort(), 120);
      await assert.rejects(
        adapter.streamRead(session, {sql: query, maxRows: 10, maxBytes: 1024, timeoutMs: 10_000, signal: controller.signal}),
        (error) => error?.code === 'DRIVER_CANCELLED',
      );
      assert.equal(session.state.activeChild, null);
      await adapter.close(session);
      // Windows reports EBUSY here when the child handle is still open.
      await rm(dir, {recursive: true, force: true});
    } finally {
      await rm(dir, {recursive: true, force: true}).catch(() => {});
    }
  });
});
