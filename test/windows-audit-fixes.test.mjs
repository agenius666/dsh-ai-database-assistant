/**
 * Targeted regression tests for the Windows full-repository audit.
 *
 * Every test names the defect it locks down; the cases were reproduced on a
 * real Windows Host first (see WINDOWS-FIX-REGISTER.md).
 *
 * @module test/windows-audit-fixes.test
 */
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile} from 'node:fs/promises';
import {basename, join, resolve, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {describe, it} from 'node:test';

import {PG_NULL_TOKEN, buildEnv, buildTemplate, parseMysqlXml, parseStructuredOutput} from '../src/db/dialects.js';
import {assertReadOnly, enforceRowLimit} from '../src/core/sql-safety.js';
import {sanitizeFileBaseName, validateUserPath} from '../src/core/user-path.js';
import {buildCsv, buildSqlFile} from '../src/services/assistant.js';
import {escapeXmlText, writeXlsx} from '../src/formats/xlsx-write.js';
import {createAssistantService} from '../src/services/index.js';
import {JsonStore} from '../src/store.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});
const PLATFORM = process.platform === 'win32' ? 'win32' : 'posix';

async function removeFixture(target) {
  const resolved = resolve(target);
  const temporaryRoot = resolve(tmpdir());
  if (!(resolved === temporaryRoot || resolved.startsWith(`${temporaryRoot}${sep}`)) || !basename(resolved).startsWith('ita-audit-')) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

async function fixture(options = {}) {
  const storeRoot = await mkdtemp(join(tmpdir(), 'ita-audit-'));
  await mkdir(storeRoot, {recursive: true});
  const store = new JsonStore(storeRoot, {logger});
  const service = createAssistantService({store, logger, config: {}, ...options});
  return {service, store, storeRoot, cleanup: () => removeFixture(storeRoot)};
}

/** Write a complete stored result so export/preview can be exercised without a database. */
async function writeStoredResult(store, projectId, resultId, rowCount = 120) {
  const rows = Array.from({length: rowCount}, (_, index) => ({id: String(index + 1), name: `名称-${index + 1}`}));
  const directory = `projects/${projectId}/results/${resultId}`;
  await store.writeJson(`${directory}/meta.json`, {
    resultId,
    projectId,
    sessionId: null,
    sourceId: 'S-test',
    sourceName: '测试源',
    database: 'db',
    schema: null,
    dialect: 'mysql',
    mode: 'final',
    purpose: '测试',
    baseName: '测试',
    sql: 'SELECT id, name FROM t',
    executedSql: 'SELECT id, name FROM t',
    columns: ['id', 'name'],
    rowCount,
    complete: true,
    truncated: false,
    elapsedMs: 1,
    consistency: {level: 'statement-snapshot', note: '快照'},
    nondeterministic: false,
    columnTypes: {},
    valueKinds: {hasNull: false, hasEmptyString: false},
    previewRows: Math.min(rowCount, 50),
    createdAt: '2026-11-20T04:00:00.000Z',
  });
  await store.writeText(`${directory}/rows.jsonl`, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
}

describe('Windows audit fixes', () => {
  it('rejects quoted-identifier and dollar-tag smuggling (P0 regressions)', () => {
    const payloads = [
      ['sqlserver', 'SELECT 1 AS [--]; DELETE FROM t; --]'],
      ['sqlite', "SELECT 1 AS [--]; VACUUM INTO 'D:/tmp/x.db'; --]"],
      ['postgres', 'SELECT 1 AS a$$; SET default_transaction_read_only = off; DELETE FROM t; --'],
      ['postgres', 'SELECT 1 AS a$t$ ; DELETE FROM t; --'],
      ['postgres', 'SELECT "pg_terminate_backend"(123)'],
      ['postgres', 'SELECT pg_terminate_backend(123)'],
      ['postgres', 'SELECT pg_cancel_backend(123)'],
      ['oracle', 'SELECT "UTL_FILE"."FOPEN"(\'D\',\'f\',\'w\') FROM dual'],
      ['oracle', 'EXPLAIN PLAN FOR DELETE FROM t'],
      ['oracle', 'DESCRIBE t'],
      ['sqlserver', 'SELECT NEXT VALUE FOR dbo.seq1'],
      ['sqlserver', 'SELECT * FROM t WITH (TABLOCKX)'],
    ];
    for (const [dialect, sql] of payloads) {
      assert.throws(() => assertReadOnly(sql, dialect), `必须拒绝：${dialect} / ${sql.slice(0, 40)}`);
    }
    // The same shapes must still work as ordinary reads.
    assert.doesNotThrow(() => assertReadOnly('SELECT "名称" FROM t', 'postgres'));
    assert.doesNotThrow(() => assertReadOnly('SELECT [名称] FROM t', 'sqlserver'));
    assert.doesNotThrow(() => assertReadOnly('SELECT $$literal$$', 'postgres'));
    assert.doesNotThrow(() => assertReadOnly('SELECT 1 -- trailing note', 'postgres'));
  });

  it('keeps the row limiter outside a trailing line comment', () => {
    const limited = enforceRowLimit('SELECT * FROM t -- note', 'postgres', 200);
    assert.equal(limited.limited, true);
    assert.match(limited.sql, /\nLIMIT 200$/);
    const sqlServer = enforceRowLimit('SELECT * FROM t ORDER BY id -- note', 'sqlserver', 200);
    assert.equal(sqlServer.limited, true);
    assert.match(sqlServer.sql, /\nOFFSET 0 ROWS FETCH NEXT 200 ROWS ONLY$/);
  });

  it('forces UTF-8 PG output and MySQL streaming mode', () => {
    assert.equal(buildEnv({dialect: 'postgres'}, undefined).PGCLIENTENCODING, 'UTF8');
    const argv = buildTemplate({dialect: 'mysql', host: 'h', user: 'u', database: 'd'}, {maxRows: 10, structured: true}).argv;
    assert.ok(argv.includes('--quick'), 'mysql 缺少 --quick，客户端会缓存整个结果');
  });

  it('preserves CR/CRLF inside a quoted value, folding only the Windows text-mode translation', () => {
    const raw = 'id,note\r\n1,"a\r\nb"\r\n2,"c\rd"\r\n';
    // A POSIX Host receives the stored bytes unchanged.
    const posix = parseStructuredOutput({dialect: 'postgres'}, raw, {maxRows: 10, platform: 'linux'});
    assert.equal(posix.rows[0].note, 'a\r\nb');
    assert.equal(posix.rows[1].note, 'c\rd');
    // A Windows CLI writes text-mode CRLF for an LF stored in the value.
    const windows = parseStructuredOutput({dialect: 'postgres'}, raw, {maxRows: 10, platform: 'win32'});
    assert.equal(windows.rows[0].note, 'a\nb');
    assert.equal(windows.rows[1].note, 'c\rd');
  });

  it('copySource keeps the client executable override', async () => {
    const {service, cleanup} = await fixture();
    try {
      const source = await service.projects.createProject({name: '源项目'});
      const target = await service.projects.createProject({name: '目标项目'});
      const command = PLATFORM === 'win32' ? 'C:\\Program Files\\MySQL\\bin\\mysql.exe' : '/usr/local/bin/mysql';
      const created = await service.projects.createDatabaseSource(source.id, {
        name: 'MySQL',
        dialect: 'mysql',
        host: 'db.example.com',
        port: 3306,
        user: 'reader',
        database: 'ops',
        command,
        passwordRef: 'ai_database_assistant_test_ref',
      });
      const copied = await service.projects.copySource(target.id, source.id, created.id);
      assert.equal(copied.command, command);
      assert.equal(copied.passwordRef, 'ai_database_assistant_test_ref');
    } finally {
      await cleanup();
    }
  });

  it('PostgreSQL NULL token is ASCII and keeps NULL distinct from an empty string', () => {
    const template = buildTemplate({dialect: 'postgres', host: 'h', port: 5432, user: 'u', database: 'd'}, {maxRows: 10, structured: true});
    const tokenArgument = template.argv.find((argument) => argument.startsWith('null='));
    assert.ok(tokenArgument !== undefined, '缺少 -P null= 参数');
    const token = tokenArgument.slice('null='.length);
    assert.equal(token, PG_NULL_TOKEN);
    assert.match(token, /^[\u0000-\u007f]+$/, 'Windows psql 会把非 ASCII 的 null token 变成 ?');
    const parsed = parseStructuredOutput(
      {dialect: 'postgres'},
      `id,n,e,t\r\n1,${PG_NULL_TOKEN},,ordinary\r\n`,
      {maxRows: 10},
    );
    assert.equal(parsed.rows[0].n, null);
    assert.equal(parsed.rows[0].e, '');
    assert.equal(parsed.rows[0].t, 'ordinary');
  });

  it('folds the Windows mysql text-mode CRLF inside a field to LF', () => {
    const xml = '<?xml version="1.0"?><resultset><row><field name="note">第一行\r\n第二行</field></row></resultset>';
    const windows = parseMysqlXml(xml, 10, {platform: 'win32'});
    assert.equal(windows.rows[0].note, '第一行\n第二行');
    const posix = parseMysqlXml(xml, 10, {platform: 'linux'});
    assert.equal(posix.rows[0].note, '第一行\r\n第二行');
    // parseStructuredOutput no longer rewrites quoted values globally: on a
    // POSIX Host the mysql client does not translate newlines, so CRLF is data.
    const buffered = parseStructuredOutput({dialect: 'mysql'}, xml, {maxRows: 10, platform: 'linux'});
    assert.equal(buffered.rows[0].note, '第一行\r\n第二行');
  });

  it('sanitizes reserved device names written with a space before the dot', () => {
    assert.equal(sanitizeFileBaseName('CON.txt'), 'CON_.txt');
    assert.equal(sanitizeFileBaseName('CON .txt'), 'CON_ .txt');
    assert.equal(sanitizeFileBaseName('console'), 'console');
    assert.throws(() => validateUserPath('C:\\CON\\results', {platform: 'win32'}), /保留名称/);
  });

  it('store.path rejects traversal, absolute and drive-qualified parts', () => {
    const store = new JsonStore(join(tmpdir(), 'ita-audit-store-view'), {logger});
    assert.throws(() => store.path('..', 'escape'), /路径越出插件存储根目录/);
    assert.throws(() => store.path('projects', 'P-1', '..', '..', 'other'), /路径越出插件存储根目录/);
    assert.throws(() => store.path('C:\\Windows\\x'), /路径越出插件存储根目录/);
    assert.throws(() => store.path('/etc/passwd'), /路径越出插件存储根目录/);
  });

  it('a failed atomic rename leaves no temporary file behind', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ita-audit-'));
    try {
      const store = new JsonStore(root, {logger});
      await mkdir(join(root, 'blocked.json'));
      await assert.rejects(store.writeJson('blocked.json', {x: 1}));
      const leftovers = (await readdir(root)).filter((name) => name.includes('.tmp-'));
      assert.deepEqual(leftovers, []);
    } finally {
      await removeFixture(root);
    }
  });

  it('bounds a non-numeric previewRows request instead of reading the whole snapshot', async () => {
    const {service, store, cleanup} = await fixture();
    try {
      const project = await service.projects.createProject({name: '预览'});
      const resultId = 'RES-20261120120000-abcdef';
      await writeStoredResult(store, project.id, resultId, 120);
      const wide = await service.assistant.getResult(project.id, resultId, {previewRows: 'abc'});
      assert.ok(wide.preview.length <= 50, `预览不应超过上限：${wide.preview.length}`);
      const tiny = await service.assistant.getResult(project.id, resultId, {previewRows: '7'});
      assert.equal(tiny.preview.length, 7);
    } finally {
      await cleanup();
    }
  });

  it('stale-stage cleanup removes only marked plugin directories and keeps backups', async () => {
    const {service, store, cleanup} = await fixture();
    let outputDir = null;
    try {
      const project = await service.projects.createProject({name: '导出'});
      outputDir = await mkdtemp(join(tmpdir(), 'ita-audit-out-'));
      await service.assistant.setOutputDir(project.id, outputDir);
      const resultId = 'RES-20261120120001-abcdef';
      await writeStoredResult(store, project.id, resultId, 3);

      const userDir = join(outputDir, '.ita-stage-userdata');
      await mkdir(userDir);
      await writeFile(join(userDir, 'keep.txt'), 'user data');
      const ownedDir = join(outputDir, '.ita-stage-owned');
      await mkdir(ownedDir);
      await writeFile(join(ownedDir, '.ita-owner'), 'RES-x\n');
      const backupDir = join(outputDir, '.ita-stage-backup');
      await mkdir(backupDir);
      await writeFile(join(backupDir, '.ita-owner'), 'RES-y\n');
      await writeFile(join(backupDir, 'backup-1234-old.csv'), 'previous delivery');
      const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
      for (const dir of [userDir, ownedDir, backupDir]) await utimes(dir, old, old);

      await service.assistant.exportResult(project.id, resultId, {formats: ['csv']});
      assert.equal(await stat(join(userDir, 'keep.txt')).then(() => true, () => false), true, '用户目录不得被删除');
      assert.equal(await stat(ownedDir).then(() => true, () => false), false, '本插件暂存目录应清理');
      assert.equal(await stat(backupDir).then(() => true, () => false), true, '含备份的暂存目录必须保留');
    } finally {
      await cleanup();
      if (outputDir !== null) await removeFixture(outputDir);
    }
  });

  it('recovery restores an overwritten backup and ignores another project journal', async () => {
    const {service, store, cleanup} = await fixture();
    let outputDir = null;
    try {
      const project = await service.projects.createProject({name: '恢复'});
      outputDir = await mkdtemp(join(tmpdir(), 'ita-audit-out-'));
      await service.assistant.setOutputDir(project.id, outputDir);
      const resultId = 'RES-20261120120002-abcdef';
      await writeStoredResult(store, project.id, resultId, 2);

      const target = join(outputDir, '被覆盖的结果.csv');
      const backupDir = join(outputDir, '.ita-stage-crashed');
      await mkdir(backupDir);
      const backup = join(backupDir, 'backup-abcd-被覆盖的结果.csv');
      await writeFile(backup, '旧交付内容');
      const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
      await utimes(backupDir, old, old);
      await store.writeJson('exports/1-crashed.json', {
        id: '1-crashed',
        projectId: project.id,
        resultId,
        directory: outputDir,
        files: ['被覆盖的结果.csv'],
        backups: [{target, backup}],
        createdAt: old.toISOString(),
      });
      await store.writeJson('exports/2-other.json', {
        id: '2-other',
        projectId: 'P-other',
        resultId: 'RES-other',
        directory: outputDir,
        files: [],
        backups: [],
        createdAt: old.toISOString(),
      });

      const exported = await service.assistant.exportResult(project.id, resultId, {formats: ['csv']});
      assert.equal(await readFile(target, 'utf8'), '旧交付内容', '崩溃窗口中的旧交付必须恢复');
      assert.ok(exported.recovered.some((entry) => entry.restored.includes(target)), '恢复结果应报告恢复的文件');
      assert.equal(await store.readJson('exports/2-other.json', null) !== null, true, '其他项目的日志不得被消费');
    } finally {
      await cleanup();
      if (outputDir !== null) await removeFixture(outputDir);
    }
  });

  it('buildSqlFile neutralizes metadata newlines and terminates on its own line', () => {
    const sql = buildSqlFile({
      resultId: 'RES-1',
      dialect: 'postgres',
      database: 'db\nUSE evil; --',
      schema: 'x"; DROP TABLE t; --',
      createdAt: '2026-11-20T00:00:00.000Z',
      rowCount: 1,
      complete: true,
      consistency: {level: 'single-statement-buffered', note: 'n'},
      nondeterministic: false,
      sql: 'SELECT 1 -- trailing note;',
    });
    assert.equal(sql.includes('\nUSE evil; --'), false, '元数据换行不得变成可执行行');
    assert.ok(sql.includes('SET search_path TO "x""; DROP TABLE t; --";'), 'pg 标识符必须成对双引号转义');
    assert.ok(sql.endsWith('-- trailing note;\n;\n'), '终止符必须独立成行');
    assert.ok(sql.includes('SELECT 1 -- trailing note;'));
  });

  it('XLSX escapes XML-forbidden noncharacters instead of delivering an unreadable file', async () => {
    const escaped = escapeXmlText('坏字符\uFFFF\uFFFE');
    assert.equal(escaped.includes('\uFFFF'), false);
    assert.equal(escaped.includes('\uFFFE'), false);
    assert.ok(escaped.includes('_xFFFF_'));
    assert.ok(escaped.includes('_xFFFE_'));
    const out = await mkdtemp(join(tmpdir(), 'ita-audit-'));
    try {
      const path = join(out, 'nonchar.xlsx');
      await writeXlsx(path, {
        sheets: [{
          name: 'Sheet1',
          columns: [{name: 'text', width: 40}],
          rows: [['正常'], ['坏字符\uFFFF'], ['另一个\uFFFE']],
        }],
      });
      const info = await stat(path);
      assert.ok(info.size > 0, '工作簿必须生成');
      const bytes = await readFile(path);
      assert.equal(bytes.includes(Buffer.from('\uFFFF', 'utf8')), false, 'U+FFFF 不得以原始 UTF-8 写入工作簿');
      assert.equal(bytes.includes(Buffer.from('\uFFFE', 'utf8')), false, 'U+FFFE 不得以原始 UTF-8 写入工作簿');
    } finally {
      await removeFixture(out);
    }
  });

  it('CSV formula neutralization covers whitespace and BOM prefixes', () => {
    const csv = buildCsv(['v'], [{v: ' =1+1'}, {v: '\u00A0=1'}, {v: '\uFEFF@SUM(A1)'}, {v: '-1'}]);
    assert.ok(csv.includes(`"' =1+1"`));
    assert.ok(csv.includes(`"'\u00A0=1"`));
    assert.ok(csv.includes(`"'\uFEFF@SUM(A1)"`));
    assert.ok(csv.includes('"-1"'));
  });

  it('testSource redacts a secret that a driver error quotes', async () => {
    const secret = 'SuperSecret!42';
    const runner = {
      async probe() { return {available: true, executable: 'stub://client', enforcement: 'session', note: 'stub'}; },
      async run() { throw new Error(`Access denied for user (password=${secret}) at db.example`); },
    };
    const {service, cleanup} = await fixture({runner});
    try {
      const project = await service.projects.createProject({name: '凭据'});
      const source = await service.projects.createDatabaseSource(project.id, {
        name: 'db',
        dialect: 'mysql',
        host: 'h',
        port: 3306,
        user: 'u',
        database: 'd',
        passwordRef: 'ai_database_assistant_test_ref',
      });
      const status = await service.projects.testSource(project.id, source.id, {password: secret});
      assert.equal(status.available, false);
      assert.equal(status.reason.includes(secret), false, '错误信息不得包含密码');
      assert.match(status.reason, /password=\*\*\*/);
    } finally {
      await cleanup();
    }
  });

  it('importFileSource requires an absolute path and hides storedPath', async () => {
    const {service, cleanup} = await fixture();
    const directory = await mkdtemp(join(tmpdir(), 'ita-audit-import-'));
    try {
      const csvPath = join(directory, 'data.csv');
      await writeFile(csvPath, '名称,数量\n甲,1\n', 'utf8');
      const project = await service.projects.createProject({name: '导入'});
      await assert.rejects(service.projects.importFileSource(project.id, {path: 'data.csv'}), /绝对路径/);
      const imported = await service.projects.importFileSource(project.id, {path: csvPath});
      assert.equal(imported.storedPath, undefined, '公共数据源形状不得暴露 Host 绝对路径');
      const listed = await service.projects.listSources(project.id);
      assert.equal(listed[0].storedPath, undefined);
    } finally {
      await cleanup();
      await removeFixture(directory);
    }
  });
});
