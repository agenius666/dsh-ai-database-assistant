/**
 * Regression tests for behavior that must not change while fixing paths.
 *
 * These cover the non-path contracts the workbench and the agent depend on:
 * project CRUD, session binding, store atomicity, SQL read-only enforcement,
 * export content builders and the service facade shape. No database is needed;
 * nothing here claims to replace the real-database acceptance run.
 *
 * @module test/regression.test
 */
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readdir, readFile, rm} from 'node:fs/promises';
import {basename, join, resolve, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {describe, it} from 'node:test';

import {assertReadOnly} from '../src/core/sql-safety.js';
import {DIALECTS} from '../src/db/dialects.js';
import {createAssistantService} from '../src/services/index.js';
import {
  buildCsv,
  buildSqlFile,
  buildWorkbook,
  sanitizeBaseName,
  scanValueKinds,
} from '../src/services/assistant.js';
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
  if (!(resolved === temporaryRoot || resolved.startsWith(`${temporaryRoot}${sep}`)) || !basename(resolved).startsWith('ita-reg-')) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

/**
 * Compose services on a fresh temp store.
 *
 * @returns {Promise<{service: object, storeRoot: string, cleanup: () => Promise<void>}>} fixture.
 */
async function fixture() {
  const storeRoot = await mkdtemp(join(tmpdir(), 'ita-reg-'));
  await mkdir(storeRoot, {recursive: true});
  const service = createAssistantService({store: new JsonStore(storeRoot, {logger}), logger, config: {}});
  return {service, storeRoot, cleanup: () => removeFixture(storeRoot)};
}

describe('facade and store contracts', () => {
  it('keeps the service facade shape the workbench and tools consume', async () => {
    const {service, cleanup} = await fixture();
    try {
      for (const key of ['overview', 'assistant', 'projects', 'tasks', 'rules', 'drafts', 'plans', 'exportReport', 'dispose']) {
        assert.ok(service[key] !== undefined, `缺少门面成员：${key}`);
      }
      assert.equal(typeof service.assistant.setOutputDir, 'function');
      assert.equal(typeof service.assistant.exportResult, 'function');
    } finally {
      await cleanup();
    }
  });

  it('keeps atomic store writes and the containment guard', async () => {
    const storeRoot = await mkdtemp(join(tmpdir(), 'ita-reg-'));
    try {
      const store = new JsonStore(storeRoot, {logger});
      await store.writeJson('projects.json', {projects: []});
      assert.deepEqual(await store.readJson('projects.json', null), {projects: []});
      assert.deepEqual(await store.readJson('missing.json', {fallback: true}), {fallback: true});
      assert.throws(() => store.path('..', 'escape'), /路径越出插件存储根目录/);
      assert.equal(store.path('projects', 'P-1'), join(storeRoot, 'projects', 'P-1'));
    } finally {
      await removeFixture(storeRoot);
    }
  });

  it('isolates a corrupted JSON file instead of overwriting it', async () => {
    const storeRoot = await mkdtemp(join(tmpdir(), 'ita-reg-'));
    try {
      const store = new JsonStore(storeRoot, {logger});
      await store.writeText('projects.json', '{broken');
      assert.deepEqual(await store.readJson('projects.json', {projects: []}), {projects: []});
      // The damaged file is kept aside for evidence, never silently replaced.
      const files = await readdir(storeRoot);
      assert.equal(files.includes('projects.json'), false, '损坏文件应被移走隔离');
      const quarantined = files.find((name) => name.startsWith('projects.json.corrupt-'));
      assert.ok(quarantined !== undefined, `缺少隔离文件：${files.join(', ')}`);
      assert.equal(await readFile(join(storeRoot, quarantined), 'utf8'), '{broken');
    } finally {
      await removeFixture(storeRoot);
    }
  });
});

describe('project lifecycle', () => {
  it('creates, renames, binds and deletes projects', async () => {
    const {service, cleanup} = await fixture();
    try {
      const project = await service.projects.createProject({name: '审计项目', description: '说明'});
      assert.equal((await service.projects.requireProject(project.id)).name, '审计项目');
      await assert.rejects(service.projects.createProject({name: '审计项目'}), /项目名称已存在/);

      const renamed = await service.projects.updateProject(project.id, {name: '审计项目 2026'});
      assert.equal(renamed.name, '审计项目 2026');
      assert.equal(renamed.outputDir, undefined, '重命名不得引入保存目录');

      const binding = await service.projects.bindSession('S-session-1', project.id);
      assert.equal(binding.projectId, project.id);
      assert.equal((await service.projects.bindingOf('S-session-1')).projectId, project.id);
      await service.projects.unbindSession('S-session-1');
      assert.equal(await service.projects.bindingOf('S-session-1'), null);

      const overview = await service.overview({projectId: project.id});
      assert.equal(overview.project.id, project.id);
      assert.equal(overview.assistant.outputDir, null);
      assert.ok(Array.isArray(overview.assistant.results));
      assert.equal(typeof overview.assistant.suggestedOutputDir, 'string');

      await service.projects.deleteProject(project.id);
      await assert.rejects(service.projects.requireProject(project.id), /分析项目不存在/);
    } finally {
      await cleanup();
    }
  });

  it('never accepts a literal password in a source', async () => {
    const {service, cleanup} = await fixture();
    try {
      const project = await service.projects.createProject({name: '凭据'});
      await assert.rejects(
        service.projects.createDatabaseSource(project.id, {name: 'db', dialect: 'mysql', password: 'secret'}),
        /不接受明文密码/,
      );
    } finally {
      await cleanup();
    }
  });
});

describe('read-only SQL enforcement is unchanged', () => {
  it('rejects the guarded payloads', () => {
    const payloads = [
      ['sqlite', "SELECT 'a\\';\n.shell echo x\n--'"],
      ['sqlite', 'SELECT 1 $$;\n.shell echo x\n$$'],
      ['oracle', 'SELECT 1 /* /* */;\nHOST echo x\n-- */'],
      ['oracle', 'SELECT 1 FROM dual\n/\n!echo x'],
      ['postgres', "SELECT 'a\\'; DELETE FROM t --'"],
      ['postgres', "SELECT E'a\\'; --'; DELETE FROM t"],
      ['postgres', 'SELECT 1 INTO "hidden" FROM t'],
      ['sqlserver', 'SELECT 1 INTO [hidden] FROM t'],
      ['sqlserver', 'SELECT 1\nGO\nDROP TABLE t'],
      ['mysql', "SELECT 'a\\'; DELETE FROM t --'"],
      ['mysql', 'SELECT 1 INTO `hidden` FROM t'],
      ['mysql', 'SELECT 1\n\\! echo x'],
    ];
    for (const [dialect, sql] of payloads) {
      assert.throws(() => assertReadOnly(sql, dialect), `必须拒绝：${dialect} / ${sql.slice(0, 20)}`);
    }
  });

  it('still accepts ordinary read-only statements', () => {
    assert.doesNotThrow(() => assertReadOnly('SELECT 1', 'mysql'));
    assert.doesNotThrow(() => assertReadOnly('WITH x AS (SELECT 1) SELECT * FROM x', 'postgres'));
    assert.throws(() => assertReadOnly('DELETE FROM t', 'mysql'));
  });

  it('keeps every dialect descriptor available', () => {
    for (const dialect of ['mysql', 'postgres', 'sqlserver', 'oracle', 'sqlite']) {
      assert.ok(DIALECTS[dialect] !== undefined, `缺少方言：${dialect}`);
      assert.equal(typeof DIALECTS[dialect].readOnly, 'string');
    }
  });
});

describe('export content builders', () => {
  const meta = {
    projectId: 'P-1',
    resultId: 'RES-20261120120000-abc123',
    mode: 'final',
    purpose: '统计',
    baseName: '统计',
    columns: ['名称', '数量'],
    rowCount: 2,
    complete: true,
    truncated: false,
    elapsedMs: 1,
    consistency: {level: 'single-statement', note: '快照'},
    createdAt: '2026-11-20T04:00:00.000Z',
    dialect: 'mysql',
    database: 'ops',
    nondeterministic: false,
    sql: 'SELECT name, COUNT(*) FROM t GROUP BY name',
  };

  it('builds CSV with BOM, CRLF and formula neutralization', () => {
    const csv = buildCsv(['名称', '数量'], [{'名称': '甲', '数量': 1}, {'名称': '=cmd', '数量': null}]);
    assert.equal(csv.startsWith('\uFEFF'), true);
    assert.match(csv, /\r\n/);
    assert.ok(csv.includes('"甲","1"'));
    assert.ok(csv.includes('"\'=cmd"'));
  });

  it('builds a SQL file with the exact statement', () => {
    const sql = buildSqlFile(meta);
    assert.ok(sql.includes(meta.sql));
    assert.match(sql, /由 DSH AI 数据库助手导出/);
  });

  it('builds a two-sheet workbook', () => {
    const workbook = buildWorkbook(meta, [{'名称': '甲', '数量': 1}]);
    assert.equal(workbook.sheets.length, 2);
    assert.equal(workbook.sheets[0].name, '查询结果');
    // A plain number cell stays numeric in XLSX (existing exporter behavior).
    assert.deepEqual(workbook.sheets[0].rows, [['甲', 1]]);
  });

  it('detects NULL and empty strings', () => {
    assert.deepEqual(scanValueKinds([{a: null, b: 'x'}]), {hasNull: true, hasEmptyString: false});
    assert.deepEqual(scanValueKinds([{a: '', b: 'x'}]), {hasNull: false, hasEmptyString: true});
  });

  it('keeps the base name contract', () => {
    assert.equal(sanitizeBaseName('查询结果'), '查询结果');
    assert.equal(sanitizeBaseName('   '), '查询结果');
    assert.equal(sanitizeBaseName('a/b'), 'a b');
  });
});
