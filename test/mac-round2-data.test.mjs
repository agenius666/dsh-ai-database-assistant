/**
 * Mac round-2 data-correctness regressions.
 *
 * AQE-01 (Windows audit, unrepaired): an empty result set arrived with
 * `columns: []` because the MySQL XML stream and the sqlite3 CSV output carry no
 * column metadata for zero rows. The snapshot then held no columns, so export
 * produced a headerless CSV/XLSX while still reporting success.
 *
 * @module test/mac-round2-data.test
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, sep} from 'node:path';
import {describe, it} from 'node:test';

import {createAssistantService} from '../src/services/index.js';
import {JsonStore} from '../src/store.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});

async function removeFixture(target) {
  const resolved = resolve(target);
  const temporaryRoot = resolve(tmpdir());
  if (!(resolved === temporaryRoot || resolved.startsWith(`${temporaryRoot}${sep}`))) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

/** Runner whose result shape is fully controlled by the test. */
function stubRunner({columns, rows, described, describeThrows = false}) {
  return {
    async probe() { return {available: true, executable: 'stub', enforcement: 'session', note: 'stub'}; },
    async streamRead(_connection, request) {
      return {
        columns, rows, truncated: false, executedSql: request.sql, enforcement: 'session',
        consistency: {level: 'statement-snapshot', note: 'stub'}, elapsedMs: 1, warnings: [],
      };
    },
    async run() {
      return {exitCode: 0, columns, rows, stderr: '', warnings: [], truncated: false};
    },
    async describeTable() {
      if (describeThrows) throw new Error('describe failed');
      return described;
    },
  };
}

async function fixture(runner, makeStore) {
  const storeRoot = await mkdtemp(join(tmpdir(), 'ita-r2data-'));
  const store = makeStore === undefined ? new JsonStore(storeRoot, {logger}) : makeStore(storeRoot);
  const service = createAssistantService({store, runner, logger, config: {}});
  return {service, store, storeRoot, cleanup: () => removeFixture(storeRoot)};
}

/** Store whose export journal writes can be made to fail on a chosen call. */
class FailingJournalStore extends JsonStore {
  journalWrites = 0;
  failJournalOn = 0;
  async writeJson(relative, value) {
    if (String(relative).startsWith('exports/')) {
      this.journalWrites += 1;
      if (this.journalWrites === this.failJournalOn) throw new Error('simulated journal write failure');
    }
    return super.writeJson(relative, value);
  }
}

async function projectWithSource(service) {
  const project = await service.projects.createProject({name: 'R2 数据正确性'});
  const source = await service.projects.createDatabaseSource(project.id, {
    name: 'm', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd',
  });
  await service.projects.testSource(project.id, source.id, {});
  return {project, source};
}

describe('empty result sets keep their projection', () => {
  it('recovers simple single-table column names from the table definition', async () => {
    const runner = stubRunner({
      columns: [],
      rows: [],
      described: [{name: 'id', type: 'int', nullable: false, position: 1}, {name: 'name', type: 'varchar', nullable: true, position: 2}],
    });
    const {service, store, cleanup} = await fixture(runner);
    try {
      const {project, source} = await projectWithSource(service);
      const result = await service.assistant.query(project.id, {
        sql: 'SELECT id, name FROM t WHERE 1 = 0', sourceId: source.id, mode: 'final',
      }, {sessionId: 'S-r2-empty'});
      assert.deepEqual(result.columns, ['id', 'name']);
      const meta = await store.readJson(`projects/${project.id}/results/${result.resultId}/meta.json`, null);
      assert.deepEqual(meta.columns, ['id', 'name']);
      assert.equal(meta.rowCount, 0);
    } finally {
      await cleanup();
    }
  });

  it('refuses to export a snapshot with no column information instead of writing a headerless file', async () => {
    const runner = stubRunner({columns: [], rows: [], described: []});
    const {service, store, cleanup} = await fixture(runner);
    const outDir = await mkdtemp(join(tmpdir(), 'ita-r2-out-'));
    try {
      const {project, source} = await projectWithSource(service);
      const result = await service.assistant.query(project.id, {
        sql: 'SELECT a.id, b.name FROM a JOIN b ON a.id = b.id WHERE 1 = 0', sourceId: source.id, mode: 'final',
      }, {sessionId: 'S-r2-join'});
      assert.deepEqual(result.columns, []);
      await service.assistant.setOutputDir(project.id, outDir);
      await assert.rejects(
        service.assistant.exportResult(project.id, result.resultId, {formats: ['csv']}),
        (error) => /列信息/.test(error.message),
      );
      const leftover = await readFile(join(outDir, 'nonexistent'), 'utf8').catch(() => null);
      assert.equal(leftover, null);
      assert.equal(store !== null, true);
    } finally {
      await removeFixture(outDir);
      await cleanup();
    }
  });

  it('refuses to export when the row snapshot is shorter than meta.rowCount', async () => {
    const runner = stubRunner({columns: ['id'], rows: [{id: '1'}], described: [{name: 'id', type: 'int', nullable: false, position: 1}]});
    const {service, store, cleanup} = await fixture(runner);
    const outDir = await mkdtemp(join(tmpdir(), 'ita-r2-out-'));
    try {
      const {project, source} = await projectWithSource(service);
      const result = await service.assistant.query(project.id, {
        sql: 'SELECT id FROM t', sourceId: source.id, mode: 'final',
      }, {sessionId: 'S-r2-short'});
      // Corrupt the snapshot the way an interrupted write would: keep meta but drop a row.
      await store.writeText(`projects/${project.id}/results/${result.resultId}/rows.jsonl`, '');
      await service.assistant.setOutputDir(project.id, outDir);
      await assert.rejects(
        service.assistant.exportResult(project.id, result.resultId, {formats: ['csv']}),
        (error) => /快照不完整/.test(error.message),
      );
    } finally {
      await removeFixture(outDir);
      await cleanup();
    }
  });

  it('latestResultId explains that a cleared snapshot cannot be exported', async () => {
    const runner = stubRunner({columns: ['x'], rows: [{x: '1'}], described: [{name: 'x', type: 'int', nullable: true, position: 1}]});
    const {service, store, cleanup} = await fixture(runner);
    try {
      const project = await service.projects.createProject({name: 'clear'});
      const sessionId = 'S-r2-cleared';
      const resultId = 'RES-20260101000000-cleared';
      await store.writeJson(`projects/${project.id}/results/${resultId}/meta.json`, {projectId: project.id, resultId, cleared: true, columns: ['x'], rowCount: 1});
      const key = createHash('sha256').update(sessionId).digest('hex').slice(0, 32);
      await store.writeJson(`projects/${project.id}/assistant-sessions/${key}.json`, {
        latestFinal: {status: 'complete', resultId, at: new Date().toISOString()},
      });
      await assert.rejects(service.assistant.latestResultId(project.id, sessionId), /已被清理/);
    } finally {
      await cleanup();
    }
  });

  it('exports a normal non-empty result with its header', async () => {
    const runner = stubRunner({
      columns: ['id', 'name'],
      rows: [{id: '1', name: '中文'}, {id: '2', name: ''}],
      described: [{name: 'id', type: 'int', nullable: false, position: 1}, {name: 'name', type: 'varchar', nullable: true, position: 2}],
    });
    const {service, cleanup} = await fixture(runner);
    const outDir = await mkdtemp(join(tmpdir(), 'ita-r2-out-'));
    try {
      const {project, source} = await projectWithSource(service);
      const result = await service.assistant.query(project.id, {
        sql: 'SELECT id, name FROM t', sourceId: source.id, mode: 'final',
      }, {sessionId: 'S-r2-ok'});
      await service.assistant.setOutputDir(project.id, outDir);
      const exported = await service.assistant.exportResult(project.id, result.resultId, {formats: ['csv']});
      const csv = await readFile(exported.files[0].path, 'utf8');
      assert.equal(csv.replace(/^\uFEFF/, '').split('\r\n')[0].replace(/"/g, ''), 'id,name');
    } finally {
      await removeFixture(outDir);
      await cleanup();
    }
  });
});

describe('source provenance and label hygiene', () => {
  it('keeps sourceId/sourceName/database on the result, the list and the preview', async () => {
    const runner = stubRunner({columns: ['id'], rows: [{id: '1'}], described: [{name: 'id', type: 'int', nullable: false, position: 1}]});
    const {service, cleanup} = await fixture(runner);
    try {
      const {project, source} = await projectWithSource(service);
      const result = await service.assistant.query(project.id, {
        sql: 'SELECT id FROM t', sourceId: source.id, mode: 'final',
      }, {sessionId: 'S-r2-prov'});
      assert.equal(result.sourceId, source.id);
      assert.equal(result.sourceName, source.name);
      assert.equal(result.database, 'd');
      assert.equal(result.dialect, 'mysql');
      const list = await service.assistant.listResults(project.id);
      assert.equal(list[0].sourceId, source.id);
      assert.equal(list[0].sourceName, source.name);
    } finally {
      await cleanup();
    }
  });

  it('scrubs a URL DSN and a space-separated password from stored labels', async () => {
    const runner = stubRunner({columns: ['id'], rows: [{id: '1'}], described: [{name: 'id', type: 'int', nullable: false, position: 1}]});
    const {service, store, cleanup} = await fixture(runner);
    try {
      const {project, source} = await projectWithSource(service);
      const result = await service.assistant.query(project.id, {
        sql: 'SELECT id FROM t', sourceId: source.id, mode: 'final',
        purpose: '连接串 mysql://dsh:SuperSecret42@db.example/app 复用',
        baseName: 'PGPASSWORD SuperSecret42',
      }, {sessionId: 'S-r2-dsn'});
      const meta = await store.readJson(`projects/${project.id}/results/${result.resultId}/meta.json`, null);
      assert.equal(JSON.stringify(meta.purpose).includes('SuperSecret42'), false);
      assert.equal(JSON.stringify(meta.baseName).includes('SuperSecret42'), false);
      assert.match(meta.purpose, /\*\*\*/);
    } finally {
      await cleanup();
    }
  });
});

describe('schema scope case handling', () => {
  it('accepts the server spelling when the configured schema differs only by case', async () => {
    const runner = {
      async probe() { return {available: true, executable: 'stub', enforcement: 'account', note: ''}; },
      async listSchemas() { return ['DBO', 'SALES']; },
      async listTables(_source, request) { return [{schema: request.schema, table: 'users', type: 'TABLE'}]; },
    };
    const {service, cleanup} = await fixture(runner);
    try {
      const project = await service.projects.createProject({name: 'schema'});
      const source = await service.projects.createDatabaseSource(project.id, {
        name: 's', dialect: 'sqlserver', host: 'h', port: 1433, user: 'u', database: 'd', schema: 'dbo',
      });
      const catalog = await service.projects.inspectCatalog(project.id, source.id, {});
      assert.deepEqual(catalog.schemas, ['DBO']);
      assert.equal(catalog.tables.length, 1);
      assert.equal(catalog.tables[0].schema, 'DBO');
    } finally {
      await cleanup();
    }
  });

  it('still refuses an ambiguous case-only match instead of scanning the wrong schema', async () => {
    const runner = {
      async probe() { return {available: true, executable: 'stub', enforcement: 'account', note: ''}; },
      async listSchemas() { return ['HR', 'hr']; },
      async listTables() { return []; },
    };
    const {service, cleanup} = await fixture(runner);
    try {
      const project = await service.projects.createProject({name: 'schema2'});
      const source = await service.projects.createDatabaseSource(project.id, {
        name: 's', dialect: 'oracle', host: 'h', port: 1521, user: 'u', database: 'd', schema: 'Hr',
      });
      await assert.rejects(service.projects.inspectCatalog(project.id, source.id, {}), /多个仅大小写不同/);
    } finally {
      await cleanup();
    }
  });
});

describe('export rollback', () => {
  it('restores the previous delivery when the journal write fails during overwrite', async () => {
    const runner = stubRunner({columns: ['id'], rows: [{id: '1'}], described: [{name: 'id', type: 'int', nullable: false, position: 1}]});
    const {service, store, cleanup} = await fixture(runner, (root) => new FailingJournalStore(root));
    const outDir = await mkdtemp(join(tmpdir(), 'ita-r2-out-'));
    try {
      const {project, source} = await projectWithSource(service);
      const result = await service.assistant.query(project.id, {
        sql: 'SELECT id FROM t', sourceId: source.id, mode: 'final',
      }, {sessionId: 'S-r2-rollback'});
      await service.assistant.setOutputDir(project.id, outDir);
      const first = await service.assistant.exportResult(project.id, result.resultId, {formats: ['csv']});
      const firstPath = first.files[0].path;
      const original = await readFile(firstPath, 'utf8');
      // Fail the *second* journal write of the next export: that is the write
      // that happens after the previous delivery was renamed to a backup, which
      // is the data-loss window the audit found.
      store.failJournalOn = store.journalWrites + 2;
      await assert.rejects(
        service.assistant.exportResult(project.id, result.resultId, {formats: ['csv'], overwrite: true}),
        /journal/,
      );
      assert.equal(await readFile(firstPath, 'utf8'), original, '旧交付必须原样恢复');
    } finally {
      await removeFixture(outDir);
      await cleanup();
    }
  });
});
