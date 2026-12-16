/**
 * Regression tests for defects found during the Mac-side audit (2026-11-20).
 *
 * These are not part of the Windows delivery: they were reproduced on macOS
 * while verifying the five real databases and the plugin's client integration.
 *
 * @module test/mac-audit-fixes.test
 */
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {basename, join, resolve, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {describe, it} from 'node:test';

import {assertReadOnly} from '../src/core/sql-safety.js';
import {buildStdin, buildTemplate, escapeSqlLiteral, explainClientFailure} from '../src/db/dialects.js';
import {createAssistantService} from '../src/services/index.js';
import {ProjectService} from '../src/services/projects.js';
import {JsonStore} from '../src/store.js';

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
  if (!(resolved === temporaryRoot || resolved.startsWith(`${temporaryRoot}${sep}`)) || !basename(resolved).startsWith('ita-mac-')) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

describe('Mac audit fixes', () => {
  it('quotes the Oracle password in the SQL*Plus connect line (ORA-12537)', () => {
    const connection = {dialect: 'oracle', host: 'db.example', port: 1529, user: 'TESTUSER', serviceName: 'oratest'};
    const template = buildTemplate(connection, {maxRows: 10, structured: true});
    const lineOf = (password) => buildStdin(connection, template, 'SELECT 1 FROM dual', password)
      .split('\n')
      .find((line) => line.startsWith('connect'));
    assert.equal(lineOf('simple'), 'connect TESTUSER/"simple"@db.example:1529/oratest');
    // `@`, `/` and whitespace would otherwise be parsed as connect-string syntax.
    assert.equal(lineOf('p@ss/word x'), 'connect TESTUSER/"p@ss/word x"@db.example:1529/oratest');
    // A quote inside the password is doubled, not able to terminate the literal.
    assert.equal(lineOf('has"quote'), 'connect TESTUSER/"has""quote"@db.example:1529/oratest');
    assert.equal(lineOf(undefined), 'connect TESTUSER/""@db.example:1529/oratest');
  });

  it('turns the MySQL native-password client failure into an actionable message', () => {
    const raw = "ERROR 2059 (HY000): Authentication plugin 'mysql_native_password' cannot be loaded: dlopen(...mysql_native_password.so, 0x0002)";
    const message = explainClientFailure(raw);
    assert.match(message, /mysql-native_password|mysql_native_password/);
    assert.match(message, /MySQL 8\.4/);
    assert.equal(message.includes('/opt/homebrew'), false);
    assert.match(message, /客户端可执行文件/);
    assert.ok(message.includes(raw), '原始错误必须保留，避免掩盖真实原因');
    // Unrelated failures are passed through untouched.
    assert.equal(explainClientFailure('Access denied for user'), 'Access denied for user');
    assert.equal(explainClientFailure(''), '');
  });

  it('keeps literal escaping consistent with the forced MySQL session mode', () => {
    // Quote doubling is required; a backslash must stay single because the
    // MySQL prologue forces NO_BACKSLASH_ESCAPES (doubling would change values).
    assert.equal(escapeSqlLiteral("a'b"), "'a''b'");
    assert.equal(escapeSqlLiteral('a\\b'), "'a\\b'");
    assert.equal(escapeSqlLiteral("x'y", 'postgres'), "'x''y'");
  });

  it('keeps locking reads and writable CTEs rejected after the audit changes', () => {
    const reject = [
      ['postgres', 'SELECT * FROM t FOR UPDATE'],
      ['postgres', 'SELECT * FROM t FOR SHARE'],
      ['postgres', 'WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d'],
      ['mysql', 'SELECT * FROM t FOR UPDATE'],
      ['mysql', 'SELECT * FROM t LOCK IN SHARE MODE'],
      ['oracle', 'SELECT * FROM t FOR UPDATE'],
      ['sqlite', 'SELECT * FROM t FOR UPDATE'],
    ];
    for (const [dialect, sql] of reject) {
      assert.throws(() => assertReadOnly(sql, dialect), `必须拒绝：${dialect} / ${sql}`);
    }
    // A semicolon inside a string literal is data, not a second statement.
    assert.doesNotThrow(() => assertReadOnly("SELECT 'a''; DROP TABLE t; --' AS s", 'postgres'));
    assert.doesNotThrow(() => assertReadOnly("SELECT q'[a; DROP TABLE t]' FROM dual", 'oracle'));
  });

  it('keeps the closing punctuation when masking a MySQL access-denied reason', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ita-mac-'));
    try {
      const store = new JsonStore(root, {logger});
      const runner = {
        async probe() { return {available: true, executable: 'stub', enforcement: 'session', note: 'stub'}; },
        async run() { throw new Error("Access denied for user '11222'@'localhost' (using password: YES)"); },
      };
      const projects = new ProjectService({store, runner, logger});
      const project = await projects.createProject({name: '错误文案'});
      const source = await projects.createDatabaseSource(project.id, {
        name: 'MySQL', dialect: 'mysql', host: 'localhost', port: 3306, user: '11222', database: 'dsh',
        passwordRef: 'ai_database_assistant_test_ref',
      });
      const status = await projects.testSource(project.id, source.id, {credentials: {resolve: async () => ({value: 'irrelevant'})}});
      assert.equal(status.available, false);
      assert.match(status.reason, /using password: \*\*\*\)/, '脱敏不得吞掉右括号');
      assert.equal(status.reason.includes('YES'), false);
    } finally {
      await removeFixture(root);
    }
  });

  it('pages every stored result exactly once', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ita-mac-'));
    try {
      const store = new JsonStore(root, {logger});
      const service = createAssistantService({store, logger, config: {}});
      const project = await service.projects.createProject({name: '分页'});
      const results = Array.from({length: 35}, (_, index) => ({
        resultId: `RES-2026112012${String(index).padStart(4, '0')}-abcdef`,
        projectId: project.id,
        purpose: `p${index}`,
        baseName: `p${index}`,
        columns: ['id'],
        rowCount: 1,
        complete: true,
        truncated: false,
        createdAt: new Date(Date.UTC(2026, 10, 20, 0, index)).toISOString(),
      }));
      await store.writeJson(`projects/${project.id}/results.json`, {results});
      const seen = [];
      for (let page = 1; page <= 4; page += 1) {
        const result = await service.assistant.listResultsPage(project.id, {page, pageSize: 10});
        assert.equal(result.page, page);
        assert.equal(result.pageCount, 4);
        assert.equal(result.total, 35);
        seen.push(...result.items.map((entry) => entry.resultId));
      }
      assert.equal(seen.length, 35);
      assert.equal(new Set(seen).size, 35, '分页不得重复或漏项');
    } finally {
      await removeFixture(root);
    }
  });

  it('lists copy candidates from other projects and keeps the client override', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ita-mac-'));
    try {
      const store = new JsonStore(root, {logger});
      const projects = new ProjectService({store, logger});
      const source = await projects.createProject({name: '来源项目'});
      const target = await projects.createProject({name: '目标项目'});
      const command = process.platform === 'win32' ? 'C:\\MySQL\\mysql.exe' : '/usr/local/bin/mysql';
      const created = await projects.createDatabaseSource(source.id, {name: '库', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd', command});
      const groups = await projects.listCopyCandidates(target.id);
      assert.equal(groups.length, 1);
      assert.equal(groups[0].project.id, source.id);
      assert.equal(groups[0].sources[0].sourceId, created.id);
      const copied = await projects.copySource(target.id, source.id, created.id);
      assert.equal(copied.command, command);
    } finally {
      await removeFixture(root);
    }
  });

  it('lets a source override, change and clear the client executable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ita-mac-'));
    try {
      const store = new JsonStore(root, {logger});
      const projects = new ProjectService({store, logger});
      const project = await projects.createProject({name: '客户端覆盖'});
      const command = process.platform === 'win32'
        ? String.raw`C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe`
        : '/opt/homebrew/opt/mysql-client@8.4/bin/mysql';
      const created = await projects.createDatabaseSource(project.id, {
        name: 'MySQL',
        dialect: 'mysql',
        host: 'db.example',
        port: 3306,
        user: 'reader',
        database: 'ops',
        command,
      });
      assert.equal((await projects.requireSource(project.id, created.id)).command, command);

      const other = process.platform === 'win32' ? 'C:\\MySQL\\mysql.exe' : '/usr/local/mysql/bin/mysql';
      const updated = await projects.updateSource(project.id, created.id, {command: other});
      assert.equal(updated.command, other);

      // An empty value clears the override and falls back to PATH.
      await projects.updateSource(project.id, created.id, {command: ''});
      assert.equal((await projects.requireSource(project.id, created.id)).command, undefined);
    } finally {
      await removeFixture(root);
    }
  });
});
