/**
 * Final closure tests for the v1.0.2 freeze review.
 *
 * Covers the four remaining risk areas:
 *   1. user-configured database client execution (no shell, project scoped);
 *   2. export session/project ownership (ACC-05);
 *   3. SEC-09 label scrubbing while keeping the SQL needed for provenance;
 *   4. filesystem replacement of the authorized export directory (ACC-03);
 *   5. resource limits reaching the execution layer.
 *
 * @module test/final-closure.test
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {lstat, mkdir, mkdtemp, rm, symlink} from 'node:fs/promises';
import {dirname, join, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {describe, it} from 'node:test';

import {createRunner} from '../src/db/read.js';
import {assertReadOnly} from '../src/core/sql-safety.js';
import {createAssistantService} from '../src/services/index.js';
import {ProjectService} from '../src/services/projects.js';
import {JsonStore} from '../src/store.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});

/**
 * Remove one of our own temporary fixtures.
 *
 * @param {string} target directory.
 * @returns {Promise<void>} resolves after removal.
 */
async function removeFixture(target) {
  const resolved = resolve(target);
  const temporaryRoot = resolve(tmpdir());
  if (!resolved.startsWith(`${temporaryRoot}${sep}`) || !resolved.split(sep).pop().startsWith('ita-final-')) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

/**
 * Create a project plus one stored result snapshot.
 *
 * @param {object} service facade.
 * @param {string} storeRoot store root.
 * @param {{name?: string, sessionId?: string|null}} [options] options.
 * @returns {Promise<{project: object, resultId: string}>} seeded data.
 */
async function seedProject(service, storeRoot, options = {}) {
  const project = await service.projects.createProject({name: options.name ?? 'final-closure'});
  const resultId = 'RES-20261121000000-abcdef';
  const directory = join(storeRoot, 'projects', project.id, 'results', resultId);
  await mkdir(directory, {recursive: true});
  const meta = {
    projectId: project.id,
    resultId,
    sessionId: options.sessionId ?? null,
    mode: 'final',
    purpose: '最终收口',
    baseName: '最终收口',
    sql: 'SELECT 1',
    executedSql: 'SELECT 1',
    columns: ['x'],
    rowCount: 1,
    complete: true,
    truncated: false,
    elapsedMs: 1,
    consistency: {level: 'statement-snapshot', note: '快照'},
    createdAt: '2026-11-21T00:00:00.000Z',
    dialect: 'mysql',
    database: 'db',
    nondeterministic: false,
    columnTypes: {},
  };
  // createAssistantService does not expose the store; write through a JsonStore.
  const store = new JsonStore(storeRoot, {logger});
  await store.writeJson(`projects/${project.id}/results/${resultId}/meta.json`, meta);
  await store.writeText(`projects/${project.id}/results/${resultId}/rows.jsonl`, `${JSON.stringify({x: '1'})}\n`);
  return {project, resultId};
}

/**
 * Run one assistant service on a temporary store.
 *
 * @param {{runner?: object, config?: object}} [options] options.
 * @returns {Promise<{service: object, storeRoot: string, cleanup: () => Promise<void>}>} fixture.
 */
async function fixture(options = {}) {
  const storeRoot = await mkdtemp(join(tmpdir(), 'ita-final-'));
  const store = new JsonStore(storeRoot, {logger});
  const service = createAssistantService({store, runner: options.runner, logger, config: options.config ?? {}});
  return {service, storeRoot, store, cleanup: () => removeFixture(storeRoot)};
}

describe('custom database client execution', () => {
  it('never uses a shell and never lets the AI set the executable', () => {
    const readSource = readFileSync(join(HERE, '..', 'src', 'db', 'read.js'), 'utf8');
    const streamSource = readFileSync(join(HERE, '..', 'src', 'db', 'stream.js'), 'utf8');
    const toolsSource = readFileSync(join(HERE, '..', 'tools.js'), 'utf8');
    for (const source of [readSource, streamSource]) {
      assert.equal(/shell\s*:\s*true/.test(source), false, '客户端启动不得使用 shell');
      assert.equal(/child_process/.test(source) && /execSync|exec\(/.test(source), false, '不得通过字符串命令执行客户端');
    }
    // The model-facing tools have no command/executable parameter.
    assert.equal(/command\s*:/.test(toolsSource), false);
    assert.equal(/executable\s*:/.test(toolsSource), false);
  });

  it('keeps the executable per project and treats it as one path, not a command line', async () => {
    const {service, cleanup} = await fixture();
    try {
      const projectA = await service.projects.createProject({name: 'A'});
      const projectB = await service.projects.createProject({name: 'B'});
      const command = process.platform === 'win32'
        ? String.raw`C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe`
        : '/opt/homebrew/opt/mysql-client@8.4/bin/mysql';
      const sourceA = await service.projects.createDatabaseSource(projectA.id, {
        name: 'A', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd', command,
      });
      const sourceB = await service.projects.createDatabaseSource(projectB.id, {
        name: 'B', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd',
      });
      assert.equal((await service.projects.requireSource(projectA.id, sourceA.id)).command, command);
      assert.equal((await service.projects.requireSource(projectB.id, sourceB.id)).command, undefined);
      // A path containing shell metacharacters stays a single string; it is only
      // ever passed as argv[0], never evaluated by a shell.
      const tricky = process.platform === 'win32' ? String.raw`C:\MySQL\mysql.exe` : '/tmp/mysql;touch /tmp/pwned';
      const trickySource = await service.projects.createDatabaseSource(projectA.id, {name: 'T', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd', command: tricky});
      assert.equal((await service.projects.requireSource(projectA.id, trickySource.id)).command, tricky);
      await assert.rejects(
        service.projects.createDatabaseSource(projectA.id, {name: 'R', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd', command: 'mysql'}),
        /绝对路径/,
      );
    } finally {
      await cleanup();
    }
  });

  it('reports an unavailable client without leaking the command into a shell', async () => {
    const runner = {async probe() { return {available: false, reason: '未找到客户端：/opt/homebrew/bin/mysql', enforcement: 'session', note: ''}; }};
    const {service, cleanup} = await fixture({runner});
    try {
      const project = await service.projects.createProject({name: 'probe'});
      const source = await service.projects.createDatabaseSource(project.id, {name: 'm', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd'});
      const status = await service.projects.testSource(project.id, source.id, {});
      assert.equal(status.available, false);
      assert.match(status.reason, /未找到客户端/);
    } finally {
      await cleanup();
    }
  });
});

describe('export ownership (ACC-05)', () => {
  it('rejects a foreign session and a result from another project', async () => {
    const {service, storeRoot, cleanup} = await fixture();
    try {
      const {project: projectA, resultId} = await seedProject(service, storeRoot, {name: 'A', sessionId: 'S-A'});
      const projectB = await service.projects.createProject({name: 'B'});
      const outA = await mkdtemp(join(tmpdir(), 'ita-final-out-'));
      const outB = await mkdtemp(join(tmpdir(), 'ita-final-out-'));
      await service.assistant.setOutputDir(projectA.id, outA);
      await service.assistant.setOutputDir(projectB.id, outB);
      try {
        await assert.rejects(
          service.assistant.exportResult(projectA.id, resultId, {sessionId: 'S-B', formats: ['csv']}),
          (error) => error.code === 'forbidden',
        );
        await assert.rejects(
          service.assistant.exportResult(projectB.id, resultId, {sessionId: 'S-A', formats: ['csv']}),
          (error) => error.code === 'not-found',
        );
        // Omitting sessionId is allowed by design (single-user local Host); the
        // project + directory authorization still applies.
        const exported = await service.assistant.exportResult(projectA.id, resultId, {formats: ['csv']});
        assert.equal(exported.files.length, 1);
      } finally {
        await removeFixture(outA);
        await removeFixture(outB);
      }
    } finally {
      await cleanup();
    }
  });
});

describe('SEC-09 sensitive labels and SQL provenance', () => {
  it('scrubs credential-shaped purpose/baseName but keeps the executed SQL', async () => {
    const runner = {
      async probe() { return {available: true, executable: 'stub', enforcement: 'session', note: 'stub'}; },
      async streamRead(_connection, request) {
        return {
          columns: ['x'], rows: [{x: '1'}], truncated: false, executedSql: request.sql,
          enforcement: 'session', consistency: {level: 'statement-snapshot', note: 'n'}, elapsedMs: 1, warnings: [],
        };
      },
      async run() { return {exitCode: 0, columns: ['x'], rows: [{x: '1'}], stderr: '', warnings: [], truncation: false}; },
    };
    const {service, storeRoot, cleanup} = await fixture({runner});
    try {
      const project = await service.projects.createProject({name: 'sec09'});
      const source = await service.projects.createDatabaseSource(project.id, {name: 'm', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd'});
      await service.projects.testSource(project.id, source.id, {});
      const result = await service.assistant.query(project.id, {
        sql: "SELECT 'password=x' AS note",
        sourceId: source.id,
        mode: 'final',
        purpose: '排查 password=SuperSecret42 的问题',
        baseName: 'pwd=abc123',
      }, {sessionId: 'S-sec09'});
      assert.equal(result.purpose.includes('SuperSecret42'), false);
      assert.match(result.purpose, /\*\*\*/);
      assert.equal((result.baseName ?? '').includes('abc123'), false);
      const meta = await new JsonStore(storeRoot, {logger}).readJson(`projects/${project.id}/results/${result.resultId}/meta.json`, null);
      assert.equal(meta.sql, "SELECT 'password=x' AS note", 'SQL 原文必须保留用于溯源');
      assert.equal(JSON.stringify(meta.purpose).includes('SuperSecret42'), false);
    } finally {
      await cleanup();
    }
  });
});

describe('filesystem replacement of the authorized directory', () => {
  it('refuses to export when the authorized directory is replaced by a symlink/reparse point', async () => {
    const {service, storeRoot, cleanup} = await fixture();
    const outside = await mkdtemp(join(tmpdir(), 'ita-final-outside-'));
    try {
      const {project, resultId} = await seedProject(service, storeRoot, {name: 'FS'});
      const authorized = await mkdtemp(join(tmpdir(), 'ita-final-auth-'));
      await service.assistant.setOutputDir(project.id, authorized);
      await rm(authorized, {recursive: true, force: true});
      // A normal unprivileged Windows process cannot create a symlink unless
      // Developer Mode is on; a junction is the equivalent reparse point and is
      // reported by lstat().isSymbolicLink(), which is what the product checks.
      await symlink(outside, authorized, process.platform === 'win32' ? 'junction' : 'dir');
      assert.equal((await lstat(authorized)).isSymbolicLink(), true);
      await assert.rejects(
        service.assistant.exportResult(project.id, resultId, {formats: ['csv']}),
        (error) => error.code === 'forbidden' && /符号链接/.test(error.message),
      );
    } finally {
      await removeFixture(outside);
      await cleanup();
    }
  });
});

describe('resource limits reach the execution layer', () => {
  it('passes maxResultBytes and row ceilings to the runner', async () => {
    const captured = {};
    const runner = {
      async probe() { return {available: true, executable: 'stub', enforcement: 'session', note: 'stub'}; },
      async streamRead(_connection, request) {
        captured.maxBytes = request.maxBytes;
        captured.maxRows = request.maxRows;
        return {
          columns: ['x'], rows: [{x: '1'}], truncated: false, executedSql: request.sql,
          enforcement: 'session', consistency: {level: 'statement-snapshot', note: 'n'}, elapsedMs: 1, warnings: [],
        };
      },
      async run() { return {exitCode: 0, columns: ['x'], rows: [{x: '1'}], stderr: '', warnings: [], truncation: false}; },
    };
    const {service, cleanup} = await fixture({runner, config: {maxResultBytes: 2 * 1024 * 1024, maxRowsPerSource: 1234}});
    try {
      const project = await service.projects.createProject({name: 'limits'});
      const source = await service.projects.createDatabaseSource(project.id, {name: 'm', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd', maxRowsPerSource: 1234});
      await service.projects.testSource(project.id, source.id, {});
      await service.assistant.query(project.id, {sql: 'SELECT 1 AS x', sourceId: source.id, mode: 'final'}, {sessionId: 'S-limits'});
      assert.equal(captured.maxBytes, 2 * 1024 * 1024);
      assert.ok(captured.maxRows >= 1);
    } finally {
      await cleanup();
    }
  });

  it('clamps an out-of-range maxResultBytes and falls back to the documented default', async () => {
    const cases = [
      [undefined, 8 * 1024 * 1024],
      [512 * 1024, 1024 * 1024],
      [512 * 1024 * 1024, 256 * 1024 * 1024],
      ['not-a-number', 8 * 1024 * 1024],
    ];
    for (const [configured, expected] of cases) {
      const captured = {};
      const runner = {
        async probe() { return {available: true, executable: 'stub', enforcement: 'session', note: 'stub'}; },
        async streamRead(_connection, request) {
          captured.maxBytes = request.maxBytes;
          return {
            columns: ['x'], rows: [{x: '1'}], truncated: false, executedSql: request.sql,
            enforcement: 'session', consistency: {level: 'statement-snapshot', note: 'n'}, elapsedMs: 1, warnings: [],
          };
        },
        async run() { return {exitCode: 0, columns: ['x'], rows: [{x: '1'}], stderr: '', warnings: [], truncation: false}; },
      };
      const config = configured === undefined ? {} : {maxResultBytes: configured};
      const {service, cleanup} = await fixture({runner, config});
      try {
        const project = await service.projects.createProject({name: 'limits-clamp'});
        const source = await service.projects.createDatabaseSource(project.id, {name: 'm', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd'});
        await service.projects.testSource(project.id, source.id, {});
        await service.assistant.query(project.id, {sql: 'SELECT 1 AS x', sourceId: source.id, mode: 'final'}, {sessionId: 'S-clamp'});
        assert.equal(captured.maxBytes, expected, `configured=${String(configured)}`);
      } finally {
        await cleanup();
      }
    }
  });

  it('rejects write SQL before the client is spawned', async () => {
    let spawned = 0;
    const runner = createRunner({
      subprocess: {
        async resolveExecutable() { return '/bin/false'; },
        spawn() { spawned += 1; throw new Error('must not spawn'); },
      },
      logger,
    });
    await assert.rejects(
      runner.run({dialect: 'postgres', host: 'h', port: 5432, user: 'u', database: 'd'}, {sql: 'DELETE FROM t'}),
      /只读|不允许/,
    );
    assert.equal(spawned, 0);
    for (const [dialect, sql] of [
      ['mysql', 'DELETE FROM t'],
      ['sqlserver', 'DROP TABLE t'],
      ['oracle', 'UPDATE t SET x = 1'],
      ['sqlite', "VACUUM INTO 'x.db'"],
    ]) {
      assert.throws(() => assertReadOnly(sql, dialect));
    }
  });
});
