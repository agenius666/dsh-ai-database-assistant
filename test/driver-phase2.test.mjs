/**
 * Phase-2 tests: connection-level driver selection, persistence, capability
 * reporting, and the SQLite child-process lifecycle.
 *
 * The persistence/UI tests are deterministic; the SQLite runtime tests are
 * skipped on a Node.js version that lacks the native security boundary, which
 * is exactly the "keep CLI compatibility mode" path.
 *
 * @module test/driver-phase2.test
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, it} from 'node:test';

import {ReadOnlyRunner} from '../src/db/read.js';
import {DRIVER_IDS} from '../src/db/driver-contract.js';
import {sqliteNativeCapability} from '../src/db/driver-capabilities.js';
import {SqliteAdapter} from '../src/db/adapters/sqlite.js';
import {createAssistantService} from '../src/services/index.js';
import {JsonStore} from '../src/store.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});
const capability = await sqliteNativeCapability();
const nativeAvailable = capability.available === true;
let sqliteModule = null;
if (nativeAvailable) {
  try { sqliteModule = await import('node:sqlite'); } catch { sqliteModule = null; }
}

/**
 * Create a temporary service store and a SQLite fixture.
 *
 * @returns {Promise<{root: string, store: JsonStore, service: object, file: string, cleanup: () => Promise<void>}>} fixture.
 */
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-phase2-'));
  const store = new JsonStore(root, {logger});
  const service = createAssistantService({store, runner: runner(), logger, config: {nativeDrivers: {mysql: true, postgres: false, oracle: false}}});
  const file = join(root, 'fixture.db');
  if (sqliteModule !== null) {
    const database = new sqliteModule.DatabaseSync(file);
    database.exec('CREATE TABLE sample(id INTEGER PRIMARY KEY, name TEXT, amount REAL)');
    database.exec("INSERT INTO sample VALUES(1, '中文😀', 1.5)");
    database.close();
  } else {
    // Capability is unavailable on this Node.js; the persistence tests only
    // need an existing file, while the native query tests are skipped.
    await writeFile(file, '');
  }
  return {root, store, service, file, cleanup: () => rm(root, {recursive: true, force: true})};
}

/**
 * Build a runner with inert CLI primitives.
 *
 * @param {{nativeEnabled?: boolean}} [options] options.
 * @returns {ReadOnlyRunner} runner.
 */
function runner(options = {}) {
  return new ReadOnlyRunner({
    spawn() { throw new Error('CLI must not be used'); },
    resolveExecutable: async () => { throw new Error('CLI must not be resolved'); },
    logger,
    nativeEnabled: options.nativeEnabled,
    defaults: {timeoutMs: 30_000, maxRows: 200, maxBytes: 8 * 1024 * 1024, graceMs: 5_000},
  });
}

describe('SQLite native capability', () => {
  it('reports the runtime and verifies the authorizer boundary', async () => {
    assert.equal(typeof capability.available, 'boolean');
    if (nativeAvailable) {
      assert.equal(capability.authorizer, true);
      assert.equal(typeof capability.node, 'string');
      assert.equal(typeof capability.sqlite, 'string');
    } else {
      assert.match(capability.reason, /setAuthorizer|node:sqlite|内置驱动/);
    }
  });

  it('refuses a runtime without setAuthorizer instead of lowering protection', async () => {
    class FakeDatabase {
      prepare() {
        return {iterate() {}, columns() { return []; }, setReturnArrays() {}, setReadBigInts() {}};
      }
      close() {}
    }
    const result = await sqliteNativeCapability({loadDriver: async () => ({DatabaseSync: FakeDatabase})});
    assert.equal(result.available, false);
    assert.match(result.reason, /setAuthorizer/);
  });

  it('refuses an authorizer that does not actually block a write', async () => {
    class FakeDatabase {
      constructor() { this.setAuthorizer = () => {}; }
      prepare() {
        return {iterate() {}, columns() { return []; }, setReturnArrays() {}, setReadBigInts() {}};
      }
      exec() {}
      close() {}
    }
    const result = await sqliteNativeCapability({
      loadDriver: async () => ({DatabaseSync: FakeDatabase, constants: {SQLITE_DENY: 1, SQLITE_OK: 0, SQLITE_INSERT: 1, SQLITE_UPDATE: 2, SQLITE_DELETE: 3, SQLITE_CREATE_TABLE: 4, SQLITE_DROP_TABLE: 5, SQLITE_ALTER_TABLE: 6, SQLITE_ATTACH: 7, SQLITE_DETACH: 8}}),
    });
    assert.equal(result.available, false);
    assert.match(result.reason, /未能阻止写入/);
  });
});

describe('connection driverMode persistence', () => {
  it('persists an explicit SQLite native choice and exposes it publicly', async () => {
    if (!nativeAvailable) return;
    const f = await fixture();
    try {
      const project = await f.service.projects.createProject({name: 'p'});
      const source = await f.service.projects.createDatabaseSource(project.id, {
        name: 'sqlite-native', dialect: 'sqlite', file: f.file, driverMode: 'native',
      });
      assert.equal(source.driverMode, 'native');
      assert.equal((await f.service.projects.requireSource(project.id, source.id)).driverMode, 'native');
      const listed = await f.service.projects.listSources(project.id);
      assert.equal(listed[0].driverMode, 'native');
      const raw = await f.store.readJson(`projects/${project.id}/sources.json`, {sources: []});
      assert.equal(raw.sources[0].driverMode, 'native');
      const status = await f.service.projects.testSource(project.id, source.id, {});
      assert.equal(status.available, true, status.reason);

      const updated = await f.service.projects.updateSource(project.id, source.id, {driverMode: 'cli'});
      assert.equal(updated.driverMode, 'cli');
      assert.equal(updated.file, f.file);
      const rawAfter = await f.store.readJson(`projects/${project.id}/sources.json`, {sources: []});
      assert.equal(rawAfter.sources[0].driverMode, 'cli');
      assert.equal(rawAfter.sources[0].status.available, null);
    } finally {
      await f.cleanup();
    }
  });

  it('keeps old sources without driverMode on their existing transport', async () => {
    const f = await fixture();
    try {
      const project = await f.service.projects.createProject({name: 'p'});
      const mysql = await f.service.projects.createDatabaseSource(project.id, {
        name: 'mysql', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd', passwordRef: 'app_db', driverMode: 'cli',
      });
      const sqlite = await f.service.projects.createDatabaseSource(project.id, {
        name: 'sqlite', dialect: 'sqlite', file: f.file, driverMode: 'cli',
      });
      assert.equal(mysql.driverMode, 'cli');
      const mysqlUpdated = await f.service.projects.updateSource(project.id, mysql.id, {driverMode: 'native'});
      assert.equal(mysqlUpdated.passwordRef, 'app_db');
      assert.equal(mysqlUpdated.host, 'h');
      // Internal-test native storage is allowed; the runner gate reports it at
      // probe/run time rather than silently rewriting the stored choice.
      assert.equal(mysqlUpdated.driverMode, 'native');
      assert.equal(sqlite.driverMode, 'cli');
      // Simulate a pre-phase-2 file: remove the field entirely.
      const state = await f.store.readJson(`projects/${project.id}/sources.json`, {sources: []});
      for (const source of state.sources) delete source.driverMode;
      await f.store.writeJson(`projects/${project.id}/sources.json`, state);
      const listed = await f.service.projects.listSources(project.id);
      assert.equal(listed.find((source) => source.id === mysql.id).driverMode, 'cli');
      assert.equal(listed.find((source) => source.id === sqlite.id).driverMode, 'cli');
      // SQL Server's historical default is native tedious.
      const sqlserver = await f.service.projects.createDatabaseSource(project.id, {
        name: 'mssql', dialect: 'sqlserver', host: 'h', port: 1433, user: 'sa', database: 'd',
      });
      assert.equal(sqlserver.driverMode, 'native');
    } finally {
      await f.cleanup();
    }
  });

  it('rejects an unknown driverMode and preserves it across copySource', async () => {
    if (!nativeAvailable) return;
    const f = await fixture();
    try {
      const project = await f.service.projects.createProject({name: 'p'});
      await assert.rejects(
        f.service.projects.createDatabaseSource(project.id, {name: 'bad', dialect: 'sqlite', file: f.file, driverMode: 'auto'}),
        /驱动方式只能是/,
      );
      const source = await f.service.projects.createDatabaseSource(project.id, {
        name: 'native', dialect: 'sqlite', file: f.file, driverMode: 'native',
      });
      const other = await f.service.projects.createProject({name: 'q'});
      const copied = await f.service.projects.copySource(other.id, project.id, source.id);
      assert.equal(copied.driverMode, 'native');
    } finally {
      await f.cleanup();
    }
  });

  it('runs the service query/export chain on native SQLite', async () => {
    if (!nativeAvailable) return;
    const f = await fixture();
    try {
      const project = await f.service.projects.createProject({name: 'chain'});
      const source = await f.service.projects.createDatabaseSource(project.id, {
        name: 'sqlite-native', dialect: 'sqlite', file: f.file, driverMode: 'native',
      });
      const status = await f.service.projects.testSource(project.id, source.id, {});
      assert.equal(status.available, true, status.reason);
      const catalog = await f.service.projects.inspectCatalog(project.id, source.id, {});
      assert.ok(catalog.tables.some((table) => table.table === 'sample'));
      const result = await f.service.assistant.query(project.id, {
        sql: 'SELECT id, name, amount FROM sample ORDER BY id',
        sourceId: source.id,
        mode: 'final',
      }, {sessionId: 'S-phase2'});
      assert.equal(result.complete, true);
      assert.equal(result.rowCount, 1);
      assert.equal(result.previewRows, 1);
      const detail = await f.service.assistant.getResult(project.id, result.resultId);
      assert.deepEqual(detail.preview, [{id: '1', name: '中文😀', amount: '1.5'}]);
      const directory = join(f.root, 'exports');
      await mkdir(directory, {recursive: true});
      await f.service.assistant.setOutputDir(project.id, directory);
      const exported = await f.service.assistant.exportResult(project.id, result.resultId, {sessionId: 'S-phase2'});
      assert.deepEqual(exported.files.map((file) => file.format).sort(), ['csv', 'sql', 'xlsx']);
    } finally {
      await f.cleanup();
    }
  });

  it('loads a persisted native choice in a fresh service instance', async () => {
    if (!nativeAvailable) return;
    const f = await fixture();
    try {
      const project = await f.service.projects.createProject({name: 'restart'});
      const source = await f.service.projects.createDatabaseSource(project.id, {
        name: 'sqlite-native', dialect: 'sqlite', file: f.file, driverMode: 'native',
      });
      // A new service instance sees only the JSON store, like a DSH restart.
      const restarted = createAssistantService({store: f.store, runner: runner(), logger, config: {nativeDrivers: {mysql: true, postgres: false, oracle: false}}});
      const listed = await restarted.projects.listSources(project.id);
      assert.equal(listed.find((entry) => entry.id === source.id).driverMode, 'native');
      const status = await restarted.projects.testSource(project.id, source.id, {});
      assert.equal(status.available, true, status.reason);
    } finally {
      await f.cleanup();
    }
  });

  it('reports capability data in the workbench overview', async () => {
    const f = await fixture();
    try {
      const project = await f.service.projects.createProject({name: 'p'});
      const overview = await f.service.overview({projectId: project.id});
      assert.equal(typeof overview.driverCapabilities.sqlite.native.available, 'boolean');
      if (overview.driverCapabilities.sqlite.native.available) {
        assert.equal(overview.driverCapabilities.sqlite.native.authorizer, true);
      } else {
        assert.match(overview.driverCapabilities.sqlite.native.reason, /内置驱动|node:sqlite/);
      }
    } finally {
      await f.cleanup();
    }
  });
});

describe('explicit native selection', () => {
  it('uses SQLite native without the internal MySQL/PostgreSQL/Oracle switch', async () => {
    if (!nativeAvailable) return;
    const f = await fixture();
    try {
      const r = runner();
      const connection = {dialect: 'sqlite', file: f.file, driverMode: 'native'};
      const probe = await r.probe(connection);
      assert.equal(probe.available, true);
      assert.equal(probe.driver, DRIVER_IDS.sqliteNative);
      const result = await r.run(connection, {sql: 'SELECT id, name FROM sample', maxRows: 10});
      assert.deepEqual(result.rows, [{id: '1', name: '中文😀'}]);
      assert.equal(r.registry.adapterFor(connection).id, DRIVER_IDS.sqliteNative);
    } finally {
      await f.cleanup();
    }
  });

  it('never silently falls back from an explicit non-SQLite native request', async () => {
    const r = runner();
    const connection = {dialect: 'mysql', driverMode: 'native', host: 'h', port: 3306, user: 'u', database: 'd'};
    const probe = await r.probe(connection);
    assert.equal(probe.available, false);
    assert.match(probe.reason, /内部测试|nativeDrivers/);
    await assert.rejects(r.run(connection, {sql: 'SELECT 1', maxRows: 10}), /内部测试|nativeDrivers/);
  });

  it('keeps the defaults for the other four dialects', () => {
    const r = runner();
    assert.equal(r.registry.adapterFor({dialect: 'mysql'}).id, DRIVER_IDS.mysqlCli);
    assert.equal(r.registry.adapterFor({dialect: 'postgres'}).id, DRIVER_IDS.postgresCli);
    assert.equal(r.registry.adapterFor({dialect: 'oracle'}).id, DRIVER_IDS.oracleCli);
    assert.equal(r.registry.adapterFor({dialect: 'sqlserver'}).id, DRIVER_IDS.sqlserverNative);
  });
});

describe('SQLite child-process lifecycle', () => {
  it('returns a timeout promptly and releases the child', async () => {
    if (!nativeAvailable) return;
    const f = await fixture();
    const adapter = new SqliteAdapter();
    let session = null;
    try {
      session = await adapter.connect({dialect: 'sqlite', file: f.file}, {timeoutMs: 30_000});
      const started = Date.now();
      await assert.rejects(
        adapter.streamRead(session, {
          sql: 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x<50000000) SELECT count(*) AS n FROM c',
          maxRows: 10,
          maxBytes: 1024,
          timeoutMs: 150,
        }),
        (error) => error?.code === 'DRIVER_TIMEOUT',
      );
      assert.ok(Date.now() - started < 2_000, `timeout took ${Date.now() - started}ms`);
      assert.equal(session.state.activeChild, null);
    } finally {
      // close() waits for the killed child's pending teardown, which Windows
      // needs before the fixture database file can be unlinked.
      if (session !== null) await adapter.close(session).catch(() => {});
      await f.cleanup();
    }
  });

  it('rejects write, ATTACH and host-file SQL before starting the child', async () => {
    if (!nativeAvailable) return;
    const f = await fixture();
    const adapter = new SqliteAdapter();
    try {
      const session = await adapter.connect({dialect: 'sqlite', file: f.file}, {timeoutMs: 30_000});
      try {
        for (const sql of [
          'INSERT INTO sample VALUES(2, \'x\', 1.0)',
          'UPDATE sample SET name = \'x\'',
          'DELETE FROM sample',
          'CREATE TABLE injected(x INTEGER)',
          'DROP TABLE sample',
          'ALTER TABLE sample ADD COLUMN extra TEXT',
          'ATTACH DATABASE \'/tmp/other.db\' AS other',
          'SELECT load_extension(\'/tmp/evil.dylib\')',
          'SELECT writefile(\'/tmp/evil\', \'x\')',
          'PRAGMA writable_schema = ON',
        ]) {
          await assert.rejects(adapter.query(session, {sql, maxRows: 10}), /只读|不允许/, sql);
          assert.equal(session.state.activeChild, null, sql);
        }
      } finally {
        await adapter.close(session);
      }
    } finally {
      await f.cleanup();
    }
  });

  it('opens the database file read-only at the SQLite level', async () => {
    if (!nativeAvailable) return;
    const f = await fixture();
    try {
      const {DatabaseSync} = await import('node:sqlite');
      const database = new DatabaseSync(f.file, {readOnly: true});
      try {
        assert.throws(() => database.exec('INSERT INTO sample VALUES(2, \'x\', 1.0)'), /readonly|read-only/i);
      } finally {
        database.close();
      }
    } finally {
      await f.cleanup();
    }
  });

  it('keeps the Host event loop responsive while the child runs', async () => {
    if (!nativeAvailable) return;
    const f = await fixture();
    const adapter = new SqliteAdapter();
    try {
      const session = await adapter.connect({dialect: 'sqlite', file: f.file}, {timeoutMs: 30_000});
      const query = adapter.streamRead(session, {
        sql: 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x<50000000) SELECT count(*) AS n FROM c',
        maxRows: 10,
        maxBytes: 1024,
        timeoutMs: 250,
      });
      let ticked = false;
      await new Promise((resolve) => setTimeout(() => { ticked = true; resolve(); }, 50));
      assert.equal(ticked, true);
      await assert.rejects(query, (error) => error?.code === 'DRIVER_TIMEOUT');
      assert.equal(session.state.activeChild, null);
      await adapter.close(session);
    } finally {
      await f.cleanup();
    }
  });

  it('reports cancellation and releases the child', async () => {
    if (!nativeAvailable) return;
    const f = await fixture();
    const adapter = new SqliteAdapter();
    try {
      const controller = new AbortController();
      const session = await adapter.connect({dialect: 'sqlite', file: f.file}, {timeoutMs: 30_000, signal: controller.signal});
      setTimeout(() => controller.abort(), 150);
      await assert.rejects(
        adapter.streamRead(session, {
          sql: 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x<50000000) SELECT count(*) AS n FROM c',
          maxRows: 10,
          maxBytes: 1024,
          timeoutMs: 10_000,
          signal: controller.signal,
        }),
        (error) => error?.code === 'DRIVER_CANCELLED',
      );
      assert.equal(session.state.activeChild, null);
      // A cancelled session must also release the child's SQLite file handle
      // before close() resolves; Windows reports EBUSY on unlink otherwise.
      await adapter.close(session);
    } finally {
      await f.cleanup();
    }
  });
});

describe('phase-2 connection UI', () => {
  it('offers SQLite CLI and native modes with a capability reason', () => {
    const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
    assert.match(source, /驱动方式/);
    assert.match(source, /命令行兼容模式/);
    assert.match(source, /内置驱动 node:sqlite/);
    assert.match(source, /driverMode/);
  });
});
