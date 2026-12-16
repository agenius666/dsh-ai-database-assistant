/**
 * Real filesystem integration tests for the delivery directory and exports.
 *
 * These tests run against the **real** filesystem of whatever host executes
 * them: macOS locally and `windows-latest` in CI. Nothing here is mocked, and
 * nothing outside a freshly created `os.tmpdir()` fixture directory is touched.
 * The same suite therefore proves the macOS behavior and the Windows behavior.
 *
 * @module test/host-filesystem.test
 */
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile} from 'node:fs/promises';
import {basename, dirname, join, resolve, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {describe, it} from 'node:test';

import {readTableFile} from '../src/formats/index.js';
import {AssistantService} from '../src/services/assistant.js';
import {ProjectService} from '../src/services/projects.js';
import {JsonStore} from '../src/store.js';
import {hostPlatform, isUserAbsolutePath} from '../src/core/user-path.js';

/** Silent logger: tests must not depend on or spam Host logging. */
const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});

/**
 * Compose the services the Host composes for one storage root.
 *
 * Calling this twice with the same root simulates a plugin restart: the second
 * instance has no memory of the first and must recover everything from disk.
 *
 * @param {string} storeRoot storage root.
 * @returns {{store: JsonStore, projects: ProjectService, assistant: AssistantService}} services.
 */
function compose(storeRoot) {
  const store = new JsonStore(storeRoot, {logger});
  const projects = new ProjectService({store, logger});
  const assistant = new AssistantService({store, projects, logger, config: {}});
  return {store, projects, assistant};
}

/**
 * Remove a directory only when it is one of our own `ita-test-*` temp fixtures.
 *
 * @param {string} target directory to remove.
 * @returns {Promise<void>} resolves after removal.
 */
async function removeFixture(target) {
  const resolved = resolve(target);
  const temporaryRoot = resolve(tmpdir());
  const insideTemp = resolved === temporaryRoot || resolved.startsWith(`${temporaryRoot}${sep}`);
  if (!insideTemp || !basename(resolved).startsWith('ita-test-')) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

/**
 * Run one test against an isolated store + delivery root.
 *
 * @param {(fixture: object) => Promise<void>} run test body.
 * @returns {Promise<void>} resolves after cleanup.
 */
async function withFixture(run) {
  const base = await mkdtemp(join(tmpdir(), 'ita-test-'));
  try {
    const storeRoot = join(base, 'store');
    const deliveryRoot = join(base, 'delivery');
    await mkdir(storeRoot, {recursive: true});
    await mkdir(deliveryRoot, {recursive: true});
    await run({base, storeRoot, deliveryRoot, ...compose(storeRoot)});
  } finally {
    await removeFixture(base);
  }
}

/**
 * Write one result snapshot into the store, exactly as a query would.
 *
 * @param {string} storeRoot storage root.
 * @param {string} projectId project id.
 * @param {object} [overrides] metadata overrides.
 * @returns {Promise<{resultId: string, meta: object}>} seeded result.
 */
async function seedResult(storeRoot, projectId, overrides = {}) {
  const resultId = overrides.resultId ?? 'RES-20261120120000-abc123';
  const resultDir = join(storeRoot, 'projects', projectId, 'results', resultId);
  await mkdir(resultDir, {recursive: true});
  const meta = {
    projectId,
    resultId,
    mode: 'final',
    purpose: '备份失败统计',
    baseName: '备份失败统计',
    columns: ['数据库', '失败次数', '备注'],
    rowCount: 3,
    complete: true,
    truncated: false,
    elapsedMs: 12,
    consistency: {level: 'single-statement', note: '单条只读语句快照'},
    createdAt: '2026-11-20T04:00:00.000Z',
    dialect: 'mysql',
    database: 'ops',
    nondeterministic: false,
    sql: 'SELECT db AS `数据库`, COUNT(*) AS `失败次数`, NULL AS `备注` FROM backup GROUP BY db',
    ...overrides,
  };
  await writeFile(join(resultDir, 'meta.json'), `${JSON.stringify(meta)}\n`, 'utf8');
  const rows = overrides.rows ?? [
    {'数据库': 'mysql-1', '失败次数': 3, '备注': null},
    {'数据库': '中文 库', '失败次数': '2', '备注': '含,逗号与"引号"'},
    {'数据库': '=cmd', '失败次数': -1, '备注': '多行\n文本'},
  ];
  await writeFile(join(resultDir, 'rows.jsonl'), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`, 'utf8');
  return {resultId, meta};
}

/**
 * Read the three delivered files by format.
 *
 * @param {string} directory delivery directory.
 * @param {object} outcome export result.
 * @returns {Promise<Record<string, {name: string, path: string, bytes: number}>>} files by format.
 */
async function deliveredFiles(directory, outcome) {
  const byFormat = {};
  for (const file of outcome.files) {
    const absolute = join(directory, file.name);
    const info = await stat(absolute);
    assert.equal(info.isFile(), true, `${file.name} 必须是真实文件`);
    assert.ok(info.size > 0, `${file.name} 不能为空`);
    byFormat[file.format] = {name: file.name, path: absolute, bytes: info.size};
  }
  return byFormat;
}

describe(`real filesystem (@ ${process.platform})`, () => {
  it('accepts and persists the Host-native delivery directory', async () => {
    await withFixture(async ({projects, assistant, storeRoot, deliveryRoot}) => {
      const project = await projects.createProject({name: '本机目录'});
      // Spaces and Chinese characters are part of the requirement, not an edge case.
      const chosen = join(deliveryRoot, '审计 项目', '核对结果');
      const saved = await assistant.setOutputDir(project.id, chosen);
      const expected = await realpath(join(deliveryRoot, '审计 项目', '核对结果'));
      assert.equal(saved.outputDir, expected);
      const info = await stat(saved.outputDir);
      assert.equal(info.isDirectory(), true);
      assert.equal(isUserAbsolutePath(saved.outputDir, {platform: hostPlatform()}), true);

      // A fresh service instance must recover the same value from disk.
      const restarted = compose(storeRoot);
      assert.equal(await restarted.assistant.outputDirOf(project.id), expected);
      assert.equal((await restarted.projects.requireProject(project.id)).outputDir, expected);
    });
  });

  it('creates a missing sub-directory the user named', async () => {
    await withFixture(async ({projects, assistant, deliveryRoot}) => {
      const project = await projects.createProject({name: '新建子目录'});
      const nested = join(deliveryRoot, 'new', 'nested', '结果 目录');
      const saved = await assistant.setOutputDir(project.id, nested);
      assert.equal((await stat(saved.outputDir)).isDirectory(), true);
    });
  });

  it('keeps two projects isolated on disk', async () => {
    await withFixture(async ({projects, assistant, storeRoot, deliveryRoot}) => {
      const first = await projects.createProject({name: '项目 A'});
      const second = await projects.createProject({name: '项目 B'});
      const dirA = join(deliveryRoot, 'A');
      const dirB = join(deliveryRoot, 'B');
      await assistant.setOutputDir(first.id, dirA);
      await assistant.setOutputDir(second.id, dirB);

      const restarted = compose(storeRoot);
      const outputA = await restarted.assistant.outputDirOf(first.id);
      const outputB = await restarted.assistant.outputDirOf(second.id);
      assert.equal(outputA, await realpath(dirA));
      assert.equal(outputB, await realpath(dirB));
      assert.notEqual(outputA, outputB);
      // Re-saving A must not touch B.
      await restarted.assistant.setOutputDir(first.id, join(deliveryRoot, 'A2'));
      assert.equal(await restarted.assistant.outputDirOf(second.id), outputB);
    });
  });

  it('reports distinct reasons for distinct invalid directories', async () => {
    await withFixture(async ({projects, assistant, base, deliveryRoot}) => {
      const project = await projects.createProject({name: '错误分类'});
      const notDirectory = join(base, 'plain-file.txt');
      await writeFile(notDirectory, 'x', 'utf8');

      await assert.rejects(assistant.setOutputDir(project.id, ''), (error) => {
        assert.equal(error.code, 'invalid-input');
        assert.match(error.message, /不能为空/);
        return true;
      });
      await assert.rejects(assistant.setOutputDir(project.id, 'relative/results'), (error) => {
        assert.match(error.message, /必须是绝对路径/);
        return true;
      });
      await assert.rejects(assistant.setOutputDir(project.id, `${deliveryRoot}${sep}..${sep}escape`), (error) => {
        // `..` is refused as traversal, not accepted as a shortcut.
        assert.equal(error.code, 'forbidden');
        assert.match(error.message, /\.\./);
        return true;
      });
      await assert.rejects(assistant.setOutputDir(project.id, notDirectory), (error) => {
        assert.match(error.message, /不是文件夹/);
        return true;
      });
      // Nothing invalid may have been persisted.
      assert.equal(await assistant.outputDirOf(project.id), null);
    });
  });

  it('rejects a path that belongs to the other platform', async () => {
    await withFixture(async ({projects, assistant}) => {
      const project = await projects.createProject({name: '跨平台路径'});
      // Use the *other* platform's syntax so nothing is ever created outside the
      // fixture: a POSIX path on Windows and a Windows path on POSIX.
      if (process.platform === 'win32') {
        await assert.rejects(assistant.setOutputDir(project.id, '/Users/example/Desktop'), (error) => {
          assert.equal(error.code, 'invalid-input');
          assert.match(error.message, /当前运行环境是 Windows/);
          assert.doesNotMatch(error.message, /必须是绝对路径/);
          return true;
        });
      } else {
        await assert.rejects(assistant.setOutputDir(project.id, String.raw`C:\Users\example\Desktop`), (error) => {
          assert.equal(error.code, 'invalid-input');
          assert.match(error.message, /无法访问 Windows 路径/);
          assert.doesNotMatch(error.message, /必须是绝对路径/);
          return true;
        });
      }
    });
  });

  it('keeps exporting to a legacy stored directory that current input rules would reject', async (t) => {
    if (process.platform === 'win32') {
      t.skip('Windows 文件名不允许控制字符，不存在这类历史配置');
      return;
    }
    await withFixture(async ({projects, assistant, store, storeRoot, base}) => {
      const project = await projects.createProject({name: '历史配置'});
      // A directory name containing a newline is legal on APFS and was saved by
      // the old validator; the user changed nothing, so export must keep working.
      const legacyDir = join(base, 'legacy\nresults');
      await mkdir(legacyDir, {recursive: true});
      const registry = await store.readJson('projects.json', {projects: []});
      registry.projects = registry.projects.map((entry) => (entry.id === project.id ? {...entry, outputDir: legacyDir} : entry));
      await store.writeJson('projects.json', registry);

      const {resultId} = await seedResult(storeRoot, project.id);
      const outcome = await assistant.exportResult(project.id, resultId, {});
      assert.equal(outcome.files.length, 3);

      // A *newly supplied* path with a control character is still rejected; the
      // stored string itself is trusted because it was authorized when saved.
      const otherLegacy = join(base, 'other\nresults');
      await assert.rejects(assistant.exportResult(project.id, resultId, {directory: otherLegacy}), (error) => {
        assert.match(error.message, /控制字符/);
        return true;
      });
    });
  });

  it('refuses to export outside the authorized directory', async () => {
    await withFixture(async ({projects, assistant, storeRoot, deliveryRoot, base}) => {
      const project = await projects.createProject({name: '越权导出'});
      await assistant.setOutputDir(project.id, join(deliveryRoot, 'allowed'));
      const {resultId} = await seedResult(storeRoot, project.id);
      const outside = join(base, 'outside');
      await mkdir(outside, {recursive: true});
      await assert.rejects(assistant.exportResult(project.id, resultId, {directory: outside}), (error) => {
        assert.equal(error.code, 'forbidden');
        assert.match(error.message, /授权的保存目录/);
        return true;
      });
      assert.deepEqual(await readdir(outside), [], '越权导出不得写入任何文件');
    });
  });

  it('reports an accurate error when the saved directory disappears', async () => {
    await withFixture(async ({projects, assistant, storeRoot, deliveryRoot}) => {
      const project = await projects.createProject({name: '目录失效'});
      const chosen = join(deliveryRoot, 'will-delete');
      const saved = await assistant.setOutputDir(project.id, chosen);
      const {resultId} = await seedResult(storeRoot, project.id);
      await rm(saved.outputDir, {recursive: true, force: true});
      await assert.rejects(assistant.exportResult(project.id, resultId, {}), (error) => {
        assert.match(error.message, /不存在/);
        assert.doesNotMatch(error.message, /必须是绝对路径/);
        return true;
      });
    });
  });
});

describe(`exports (@ ${process.platform})`, () => {
  it('writes readable xlsx, csv and sql into the configured directory', async () => {
    await withFixture(async ({projects, assistant, storeRoot, deliveryRoot}) => {
      const project = await projects.createProject({name: '导出内容'});
      const saved = await assistant.setOutputDir(project.id, join(deliveryRoot, '导出 结果'));
      const {resultId} = await seedResult(storeRoot, project.id);
      const outcome = await assistant.exportResult(project.id, resultId, {});
      assert.equal(outcome.directory, saved.outputDir);
      assert.equal(outcome.files.length, 3);
      const files = await deliveredFiles(saved.outputDir, outcome);
      assert.deepEqual(Object.keys(files).sort(), ['csv', 'sql', 'xlsx']);
      const stems = new Set(outcome.files.map((file) => file.name.replace(/\.(xlsx|csv|sql)$/, '')));
      assert.equal(stems.size, 1, '三种格式必须共用同一个基名');

      // XLSX: real ZIP signature and readable back through the plugin's parser.
      const xlsxBytes = await readFile(files.xlsx.path);
      assert.equal(xlsxBytes.subarray(0, 4).toString('hex'), '504b0304', 'xlsx 必须是 ZIP 容器');
      const parsed = await readTableFile(files.xlsx.path);
      const fieldNames = parsed.fields.map((field) => (typeof field === 'string' ? field : field.name));
      assert.deepEqual(fieldNames, ['数据库', '失败次数', '备注']);
      assert.equal(parsed.rows.length, 3);
      const firstRow = parsed.rows.map((row) => row['数据库']);
      assert.deepEqual(firstRow, ['mysql-1', '中文 库', '=cmd']);
      assert.equal(String(parsed.rows[1]['失败次数']), '2');
      assert.equal(String(parsed.rows[2]['失败次数']), '-1');
      assert.ok([null, ''].includes(parsed.rows[0]['备注']), 'NULL 在 xlsx 中保持为空');

      // CSV: BOM, CRLF, quoting and formula-injection neutralization.
      const csv = await readFile(files.csv.path, 'utf8');
      assert.equal(csv.startsWith('\uFEFF'), true, 'CSV 必须带 UTF-8 BOM');
      assert.match(csv, /\r\n/);
      const lines = csv.replace(/^\uFEFF/, '').split('\r\n').filter((line) => line !== '');
      assert.equal(lines[0], '"数据库","失败次数","备注"');
      assert.equal(lines[1], '"mysql-1","3",');
      assert.equal(lines[2], '"中文 库","2","含,逗号与""引号"""');
      assert.ok(csv.includes('"\'=cmd"'), '以 = 开头的文本必须前缀单引号防止公式注入');
      assert.equal(csv.includes('"\'-1"'), false, '合法负数不得被加前缀');
      assert.ok(csv.includes('"-1"'), '负数照常输出');
      assert.match(csv, /"多行\n文本"/, '换行必须保留在引号内');

      // SQL: exact statement plus provenance header.
      const sql = await readFile(files.sql.path, 'utf8');
      assert.match(sql, /-- 由 DSH AI 数据库助手导出/);
      assert.ok(sql.includes('SELECT db AS `数据库`, COUNT(*) AS `失败次数`, NULL AS `备注` FROM backup GROUP BY db'));
      assert.equal(sql.startsWith('\uFEFF'), false, 'SQL 文件不加 BOM');
    });
  });

  it('does not overwrite an existing delivery and reports both names', async () => {
    await withFixture(async ({projects, assistant, storeRoot, deliveryRoot}) => {
      const project = await projects.createProject({name: '重名'});
      const saved = await assistant.setOutputDir(project.id, join(deliveryRoot, 'dup'));
      const {resultId} = await seedResult(storeRoot, project.id);
      const first = await assistant.exportResult(project.id, resultId, {});
      const firstBytes = await readFile(join(saved.outputDir, first.files.find((f) => f.format === 'xlsx').name));
      const second = await assistant.exportResult(project.id, resultId, {});
      const names = new Set([...first.files, ...second.files].map((file) => file.name));
      assert.equal(names.size, 6, '第二次导出必须使用不同的文件名');
      const firstAgain = await readFile(join(saved.outputDir, first.files.find((f) => f.format === 'xlsx').name));
      assert.equal(Buffer.compare(firstBytes, firstAgain), 0, '已有交付文件不得被改写');
      assert.equal((await readdir(saved.outputDir)).filter((name) => !name.startsWith('.')).length, 6);
    });
  });

  it('sanitizes Windows-reserved and illegal base names on the real filesystem', async () => {
    await withFixture(async ({projects, assistant, storeRoot, deliveryRoot}) => {
      const project = await projects.createProject({name: '文件名'});
      const saved = await assistant.setOutputDir(project.id, join(deliveryRoot, 'names'));
      const {resultId} = await seedResult(storeRoot, project.id);
      const outcome = await assistant.exportResult(project.id, resultId, {baseName: 'CON'});
      for (const file of outcome.files) {
        assert.equal(file.name.startsWith('CON_.'), true, `保留名称被改写：${file.name}`);
        assert.equal((await stat(join(saved.outputDir, file.name))).isFile(), true);
      }
      const illegal = await assistant.exportResult(project.id, resultId, {baseName: 'a/b:c*d?'});
      for (const file of illegal.files) {
        assert.doesNotMatch(file.name, /[\\/:*?"<>|]/, `非法字符被清理：${file.name}`);
        assert.equal((await stat(join(saved.outputDir, file.name))).isFile(), true);
      }
    });
  });

  it('suggests only an existing ancestor, and never saves it', async () => {
    await withFixture(async ({assistant, projects}) => {
      const project = await projects.createProject({name: '默认目录'});
      const suggested = await assistant.suggestOutputDir();
      if (suggested !== null) {
        assert.equal(isUserAbsolutePath(suggested, {platform: hostPlatform()}), true);
        assert.equal((await stat(dirname(suggested))).isDirectory(), true, '建议目录的父目录必须真实存在');
      }
      assert.equal(await assistant.outputDirOf(project.id), null, '建议目录不得被自动保存');
    });
  });
});

describe(`database source paths (@ ${process.platform})`, () => {
  it('accepts and updates a real SQLite file path on this Host', async () => {
    await withFixture(async ({projects, base}) => {
      const project = await projects.createProject({name: 'SQLite 路径'});
      const first = join(base, '数据 目录', 'app.sqlite');
      const second = join(base, '数据 目录', 'app2.sqlite');
      await mkdir(dirname(first), {recursive: true});
      await writeFile(first, Buffer.from('SQLite format 3\u0000', 'utf8'));
      await writeFile(second, Buffer.from('SQLite format 3\u0000', 'utf8'));

      const source = await projects.createDatabaseSource(project.id, {name: '本地库', dialect: 'sqlite', file: first});
      assert.equal((await projects.requireSource(project.id, source.id)).file, first);
      const updated = await projects.updateSource(project.id, source.id, {file: second});
      assert.equal((await projects.requireSource(project.id, updated.id)).file, second);

      // Relative and non-existent files stay rejected with the accurate reason.
      await assert.rejects(
        projects.createDatabaseSource(project.id, {name: '相对', dialect: 'sqlite', file: 'app.sqlite'}),
        /必须是绝对路径/,
      );
      await assert.rejects(
        projects.createDatabaseSource(project.id, {name: '缺失', dialect: 'sqlite', file: join(base, 'missing.sqlite')}),
        /不存在或不可读/,
      );
    });
  });

  it('accepts the Host-native client executable and rejects the other platform', async () => {
    await withFixture(async ({projects}) => {
      const project = await projects.createProject({name: '客户端路径'});
      const hostCommand = process.platform === 'win32'
        ? String.raw`C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe`
        : '/opt/homebrew/bin/mysql';
      const source = await projects.createDatabaseSource(project.id, {name: '客户端', dialect: 'mysql', command: hostCommand});
      assert.equal((await projects.requireSource(project.id, source.id)).command, hostCommand);

      if (process.platform === 'win32') {
        await assert.rejects(
          projects.createDatabaseSource(project.id, {name: '盘符相对', dialect: 'mysql', command: 'C:mysql.exe'}),
          /盘符相对路径/,
        );
      } else {
        await assert.rejects(
          projects.createDatabaseSource(project.id, {name: '他平台', dialect: 'mysql', command: String.raw`C:\mysql.exe`}),
          /无法访问 Windows 路径/,
        );
      }
    });
  });
});

describe('Windows-only real filesystem checks', () => {
  it('accepts a real Windows drive path through setOutputDir', async (t) => {
    if (process.platform !== 'win32') {
      t.skip('仅在 Windows 真实文件系统上运行；macOS 的 path.win32 只能模拟解析规则');
      return;
    }
    await withFixture(async ({projects, assistant, storeRoot}) => {
      const project = await projects.createProject({name: 'Windows 原生路径'});
      const chosen = join(storeRoot, '..', 'delivery', 'Windows 目录');
      assert.match(chosen, /^[A-Za-z]:\\/, 'fixture 必须位于真实盘符路径');
      const saved = await assistant.setOutputDir(project.id, chosen);
      assert.match(saved.outputDir, /^[A-Za-z]:\\/);
      const restarted = compose(storeRoot);
      assert.equal(await restarted.assistant.outputDirOf(project.id), saved.outputDir);
    });
  });

  it('writes and re-reads the three exports on Windows', async (t) => {
    if (process.platform !== 'win32') {
      t.skip('仅在 Windows 真实文件系统上运行');
      return;
    }
    await withFixture(async ({projects, assistant, storeRoot, deliveryRoot}) => {
      const project = await projects.createProject({name: 'Windows 导出'});
      const saved = await assistant.setOutputDir(project.id, join(deliveryRoot, '导出 结果'));
      const {resultId} = await seedResult(storeRoot, project.id);
      const outcome = await assistant.exportResult(project.id, resultId, {});
      const files = await deliveredFiles(saved.outputDir, outcome);
      assert.equal(Object.keys(files).length, 3);
      const parsed = await readTableFile(files.xlsx.path);
      assert.equal(parsed.rows.length, 3);
    });
  });

  it('persists the exact reported Windows path and a UNC path (no fs side effect)', async (t) => {
    if (process.platform !== 'win32') {
      t.skip('仅在 Windows 上验证盘符/UNC 路径持久化');
      return;
    }
    await withFixture(async ({projects, storeRoot}) => {
      const project = await projects.createProject({name: '报告路径'});
      // The literal path from the bug report: the old `startsWith('/')` rule
      // rejected it here with 「保存目录必须是绝对路径」. updateProject only
      // validates syntax and writes the plugin store, so no directory outside
      // the temp fixture is created.
      await projects.updateProject(project.id, {outputDir: String.raw`C:\Users\example\Desktop`});
      assert.equal((await projects.requireProject(project.id)).outputDir, String.raw`C:\Users\example\Desktop`);

      // UNC syntax is accepted for persistence; writing to a real share needs a
      // reachable share and stays unverified without one.
      await projects.updateProject(project.id, {outputDir: String.raw`\\server\share\Results`});
      assert.equal((await projects.requireProject(project.id)).outputDir, String.raw`\\server\share\Results`);

      // After a restart the values come from projects.json, not memory.
      const restarted = compose(storeRoot);
      assert.equal((await restarted.projects.requireProject(project.id)).outputDir, String.raw`\\server\share\Results`);
    });
  });

  it('UNC network share', async (t) => {
    t.skip('需要可访问的 UNC 共享；CI 未提供网络共享，标为未验证而不是伪造通过');
  });
});
