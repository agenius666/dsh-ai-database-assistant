/**
 * Phase-6 policy and XLSX boundary tests.
 *
 * Fake/isolated tests only; no production database is touched.
 *
 * @module test/phase6.test
 */
import assert from 'node:assert/strict';
import {access, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, it} from 'node:test';

import {createAssistantService} from '../src/services/index.js';
import {JsonStore} from '../src/store.js';
import {oracleNativeCapability, sqliteNativeCapability} from '../src/db/driver-capabilities.js';
import {
  XLSX_MAX_DATA_ROWS,
  XLSX_MAX_SHEET_ROWS,
  XlsxRowLimitError,
  assertXlsxRowCapacity,
  writeXlsx,
} from '../src/formats/xlsx-write.js';
import {effectiveDriverMode} from '../src/services/projects.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});

function registry() {
  return {
    streamable: () => false,
    async probe() { return {available: true, enforcement: 'session'}; },
    async run() { throw new Error('not used'); },
    async listSchemas() { return []; },
    async listTables() { return []; },
    async describeTable() { return []; },
  };
}

/**
 * Create an isolated service.
 *
 * @param {object} [config] config.
 * @returns {{service: object, root: string, cleanup: Function}} fixture.
 */
async function fixture(config = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-p6-'));
  const store = new JsonStore(root, {logger});
  const service = createAssistantService({store, runner: registry(), logger, config});
  return {service, store, root, cleanup: () => rm(root, {recursive: true, force: true})};
}

describe('phase-6 new-connection driver defaults', () => {
  it('defaults new supported connections to native and keeps explicit CLI', async () => {
    const f = await fixture({nativeDrivers: {mysql: true, postgres: true, oracle: true}});
    try {
      const project = await f.service.projects.createProject({name: 'p'});
      const mysql = await f.service.projects.createDatabaseSource(project.id, {name: 'm', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd'});
      assert.equal(mysql.driverMode, 'native');
      const pg = await f.service.projects.createDatabaseSource(project.id, {name: 'pg', dialect: 'postgres', host: 'h', port: 5432, user: 'u', database: 'd'});
      assert.equal(pg.driverMode, 'native');
      assert.equal(pg.tlsMode, 'verify-identity');
      const explicitCli = await f.service.projects.createDatabaseSource(project.id, {name: 'pg-cli', dialect: 'postgres', host: 'h', port: 5432, user: 'u', database: 'd', driverMode: 'cli'});
      assert.equal(explicitCli.driverMode, 'cli');
      const sqliteCap = await sqliteNativeCapability();
      const sqlitePath = join(f.root, 'db.sqlite');
      await writeFile(sqlitePath, '');
      const sqlite = await f.service.projects.createDatabaseSource(project.id, {name: 'sqlite', dialect: 'sqlite', file: sqlitePath}).catch((error) => error);
      assert.equal(sqlite.driverMode, sqliteCap.available === true ? 'native' : 'cli');
      const sqlserver = await f.service.projects.createDatabaseSource(project.id, {name: 'mssql', dialect: 'sqlserver', host: 'h', port: 1433, user: 'sa', database: 'd'});
      assert.equal(sqlserver.driverMode, 'native');
      // Phase 12: a new Oracle connection defaults to the built-in Thin driver
      // when the runtime really provides it; otherwise it stays on SQL*Plus.
      const oracleCap = await oracleNativeCapability();
      const oracle = await f.service.projects.createDatabaseSource(project.id, {name: 'ora', dialect: 'oracle', host: 'h', port: 1521, user: 'u', database: 'svc'});
      assert.equal(oracle.driverMode, oracleCap.available === true ? 'native' : 'cli');
      if (oracleCap.available !== true) assert.equal(oracle.oracleTlsMode, undefined);
      else assert.equal(oracle.oracleTlsMode, 'required');
    } finally {
      await f.cleanup();
    }
  });

  it('falls back to CLI when native authorization/capability is unavailable', async () => {
    const f = await fixture({nativeDrivers: {mysql: false, postgres: false, oracle: false}});
    try {
      const project = await f.service.projects.createProject({name: 'p'});
      const mysql = await f.service.projects.createDatabaseSource(project.id, {name: 'm', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd'});
      const pg = await f.service.projects.createDatabaseSource(project.id, {name: 'pg', dialect: 'postgres', host: 'h', port: 5432, user: 'u', database: 'd'});
      assert.equal(mysql.driverMode, 'cli');
      assert.equal(pg.driverMode, 'cli');
    } finally {
      await f.cleanup();
    }
  });

  it('does not reinterpret stored sources without driverMode; copy preserves effective mode', async () => {
    const f = await fixture({nativeDrivers: {mysql: true, postgres: true, oracle: false}});
    try {
      const project = await f.service.projects.createProject({name: 'p'});
      const original = await f.service.projects.createDatabaseSource(project.id, {name: 'old', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd', driverMode: 'cli'});
      const state = await f.store.readJson(`projects/${project.id}/sources.json`, {sources: []});
      delete state.sources[0].driverMode;
      await f.store.writeJson(`projects/${project.id}/sources.json`, state);
      const loaded = await f.service.projects.requireSource(project.id, original.id);
      assert.equal(effectiveDriverMode(loaded), 'cli');
      const other = await f.service.projects.createProject({name: 'q'});
      const copied = await f.service.projects.copySource(other.id, project.id, original.id);
      assert.equal(copied.driverMode, 'cli');
    } finally {
      await f.cleanup();
    }
  });
});

describe('phase-6 independent export formats', () => {
  it('keeps CSV/SQL when XLSX row-limit fails, and allows a later smaller export', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-p6-export-'));
    const output = await mkdtemp(join(tmpdir(), 'dsh-p6-out-'));
    const sqliteFile = join(root, 'test.sqlite');
    await writeFile(sqliteFile, '');
    let throwXlsx = true;
    const runner = {
      async probe() { return {available: true, enforcement: 'session', executable: 'fake'}; },
      async run(_source, request) {
        return {columns: ['id'], rows: [{id: '1'}], exitCode: 0, elapsedMs: 1, executedSql: request.sql, enforcement: 'session', warnings: []};
      },
      async streamRead() { throw new Error('not used'); },
      async listSchemas() { return []; }, async listTables() { return []; }, async describeTable() { return []; },
    };
    const store = new JsonStore(root, {logger});
    const service = createAssistantService({
      store, runner, logger, config: {nativeDrivers: {sqlite: true}},
      xlsxWriter: async (path, workbook) => {
        if (throwXlsx) throw new XlsxRowLimitError(1_048_576, 'Sheet1');
        return writeXlsx(path, workbook);
      },
    });
    try {
      const project = await service.projects.createProject({name: 'p'});
      const source = await service.projects.createDatabaseSource(project.id, {name: 's', dialect: 'sqlite', file: sqliteFile, driverMode: 'cli'});
      await service.assistant.setOutputDir(project.id, output);
      const status = await service.projects.testSource(project.id, source.id, {});
      assert.equal(status.available, true, status.reason);
      const result = await service.assistant.query(project.id, {sql: 'SELECT 1 AS id', sourceId: source.id, mode: 'final'}, {sessionId: 'S'});
      const first = await service.assistant.exportResult(project.id, result.resultId, {sessionId: 'S'});
      assert.deepEqual(first.files.map((entry) => entry.format).sort(), ['csv', 'sql']);
      assert.equal(first.errors.length, 1);
      assert.equal(first.errors[0].code, 'XLSX_ROW_LIMIT');
      assert.equal(first.files.some((entry) => entry.format === 'xlsx'), false);
      await access(first.files.find((entry) => entry.format === 'csv').path);
      await access(first.files.find((entry) => entry.format === 'sql').path);
      await assert.rejects(service.assistant.exportResult(project.id, result.resultId, {sessionId: 'S', formats: ['xlsx'], overwrite: true}), /XLSX|1,048,576/);
      throwXlsx = false;
      const later = await service.assistant.exportResult(project.id, result.resultId, {sessionId: 'S', formats: ['xlsx'], overwrite: true});
      assert.deepEqual(later.files.map((entry) => entry.format), ['xlsx']);
      await access(later.files[0].path);
    } finally {
      await rm(root, {recursive: true, force: true});
      await rm(output, {recursive: true, force: true});
    }
  });
});

describe('phase-6 XLSX row boundaries', () => {
  it('accepts the documented data-row boundaries and rejects one more row', () => {
    assert.doesNotThrow(() => assertXlsxRowCapacity(0));
    assert.doesNotThrow(() => assertXlsxRowCapacity(1));
    assert.doesNotThrow(() => assertXlsxRowCapacity(1_048_574));
    assert.doesNotThrow(() => assertXlsxRowCapacity(XLSX_MAX_DATA_ROWS));
    assert.throws(() => assertXlsxRowCapacity(XLSX_MAX_DATA_ROWS + 1), (error) => error instanceof XlsxRowLimitError && error.code === 'XLSX_ROW_LIMIT');
    assert.equal(XLSX_MAX_SHEET_ROWS, 1_048_576);
    assert.equal(XLSX_MAX_DATA_ROWS, 1_048_575);
  });

  it('writeXlsx rejects over-limit sparse data before writing any file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-p6-xlsx-'));
    try {
      const path = join(root, 'too-big.xlsx');
      const workbook = {sheets: [{name: 'S', columns: [{name: 'v'}], rows: new Array(XLSX_MAX_DATA_ROWS + 1).fill(null)}]};
      await assert.rejects(writeXlsx(path, workbook), (error) => error instanceof XlsxRowLimitError && /1,048,576/.test(error.message));
      await assert.rejects(access(path), (error) => error.code === 'ENOENT');
    } finally {
      await rm(root, {recursive: true, force: true});
    }
  });

  it('writes zero- and one-row workbooks, and a small XLSX error message includes actual rows', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-p6-xlsx-'));
    try {
      for (const rows of [[], [['1']]]) {
        const path = join(root, `rows-${rows.length}.xlsx`);
        await writeXlsx(path, {sheets: [{name: 'S', columns: [{name: 'v'}], rows}]});
        const bytes = await readFile(path);
        assert.ok(bytes.length > 0);
      }
      const error = new XlsxRowLimitError(1_048_576, 'S');
      assert.equal(error.code, 'XLSX_ROW_LIMIT');
      assert.match(error.message, /1,048,576/);
      assert.match(error.message, /CSV 或 SQL/);
    } finally {
      await rm(root, {recursive: true, force: true});
    }
  });
});
