/**
 * Real SQLite parity: the existing sqlite3 CLI path vs the node:sqlite adapter.
 *
 * A temporary database is created with the CLI and read by both paths. The test
 * records representation differences explicitly instead of hiding them:
 *   * BLOB: CLI emits raw bytes; native emits lower-case hex.
 *   * zero-row result: sqlite3 prints no header; native reports the projection
 *     columns from the prepared statement.
 *
 * Skipped when either sqlite3 or the native security boundary is unavailable.
 *
 * @module test/sqlite-native-parity.test
 */
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {chmod, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, it} from 'node:test';

import {ReadOnlyRunner} from '../src/db/read.js';
import {sqliteNativeCapability} from '../src/db/driver-capabilities.js';

const hasCli = spawnSync('sqlite3', ['-version'], {encoding: 'utf8'}).status === 0;
const capability = await sqliteNativeCapability();
const nativeAvailable = capability.available === true;
const defaults = {timeoutMs: 30_000, maxRows: 200, maxBytes: 8 * 1024 * 1024, graceMs: 5_000};

/**
 * Spawn a real sqlite3 client and adapt it to the Host subprocess contract.
 *
 * @param {object} spec subprocess spec.
 * @returns {object} handle.
 */
function spawnCli(spec) {
  const child = spawn(spec.argv[0], spec.argv.slice(1), {
    cwd: spec.cwd,
    env: {...process.env, ...spec.env},
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdin.end(Object.values(spec.stdio.stdin)[0] ?? '');
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  return {
    done: new Promise((resolve) => child.on('close', (code) => resolve({exitCode: code ?? 1}))),
    collected: {
      stdout: {readFrom: () => ({text: stdout, lossy: false})},
      stderr: {readFrom: () => ({text: stderr, lossy: false})},
    },
  };
}

/**
 * Build the CLI and native runners.
 *
 * @returns {{cli: ReadOnlyRunner, native: ReadOnlyRunner}} runners.
 */
function runners() {
  return {
    cli: new ReadOnlyRunner({spawn: spawnCli, resolveExecutable: async (command) => command, defaults}),
    native: new ReadOnlyRunner({spawn() {}, resolveExecutable: async () => '', defaults}),
  };
}

/**
 * Create the temporary fixture database.
 *
 * @param {string} directory temp directory.
 * @returns {Promise<string>} database path.
 */
async function seed(directory) {
  const file = join(directory, 'parity.db');
  const sql = `
    CREATE TABLE t(id INTEGER PRIMARY KEY, txt TEXT, num REAL, blob BLOB, nul TEXT);
    INSERT INTO t VALUES(9223372036854775807, '中文😀', 1.5, X'00FF', NULL);
    INSERT INTO t VALUES(2, '', -0.25, X'', '');
    CREATE TABLE wal(x TEXT);
    INSERT INTO wal VALUES('wal-中文');
  `;
  const seeded = spawnSync('sqlite3', [file], {input: sql, encoding: 'utf8'});
  assert.equal(seeded.status, 0, seeded.stderr);
  return file;
}

describe('SQLite CLI vs native parity', {skip: !hasCli || !nativeAvailable}, () => {
  it('matches columns, values, NULL/empty, INTEGER 64-bit and REAL', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-sqlite-parity-'));
    try {
      const file = await seed(directory);
      const {cli, native} = runners();
      const sql = 'SELECT id, txt, num, nul FROM t ORDER BY id DESC';
      const cliResult = await cli.run({dialect: 'sqlite', file}, {sql, maxRows: 10, limitInSql: false});
      const nativeResult = await native.run({dialect: 'sqlite', file, driverMode: 'native'}, {sql, maxRows: 10, limitInSql: false});
      assert.equal(cliResult.exitCode, 0, cliResult.stderr);
      assert.deepEqual(nativeResult.columns, cliResult.columns);
      assert.deepEqual(nativeResult.rows, cliResult.rows);
      assert.equal(nativeResult.rows[0].id, '9223372036854775807');
      assert.equal(nativeResult.rows[0].nul, null);
      assert.equal(nativeResult.rows[1].nul, '');
      assert.equal(nativeResult.rows[1].txt, '');
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });

  it('deduplicates duplicate column names the same way', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-sqlite-parity-'));
    try {
      const file = await seed(directory);
      const {cli, native} = runners();
      const sql = 'SELECT id AS x, txt AS x FROM t ORDER BY id DESC';
      const cliResult = await cli.run({dialect: 'sqlite', file}, {sql, maxRows: 10, limitInSql: false});
      const nativeResult = await native.run({dialect: 'sqlite', file, driverMode: 'native'}, {sql, maxRows: 10, limitInSql: false});
      assert.deepEqual(nativeResult.columns, ['x', 'x_2']);
      assert.deepEqual(nativeResult.columns, cliResult.columns);
      assert.deepEqual(nativeResult.rows, cliResult.rows);
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });

  it('documents the known BLOB and zero-row column differences', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-sqlite-parity-'));
    try {
      const file = await seed(directory);
      const {cli, native} = runners();
      const blobCli = await cli.run({dialect: 'sqlite', file}, {sql: 'SELECT blob FROM t ORDER BY id DESC', maxRows: 10, limitInSql: false});
      const blobNative = await native.run({dialect: 'sqlite', file, driverMode: 'native'}, {sql: 'SELECT blob FROM t ORDER BY id DESC', maxRows: 10, limitInSql: false});
      assert.equal(blobNative.rows[0].blob, '00ff');
      assert.equal(blobNative.rows[1].blob, '');
      // CLI emits the raw bytes; the native hex representation is the
      // documented, lossless export improvement.
      assert.notEqual(blobCli.rows[0].blob, blobNative.rows[0].blob);

      const emptySql = 'SELECT id, txt FROM t WHERE 1 = 0';
      const emptyCli = await cli.run({dialect: 'sqlite', file}, {sql: emptySql, maxRows: 10, limitInSql: false});
      const emptyNative = await native.run({dialect: 'sqlite', file, driverMode: 'native'}, {sql: emptySql, maxRows: 10, limitInSql: false});
      assert.deepEqual(emptyNative.columns, ['id', 'txt']);
      assert.deepEqual(emptyNative.rows, []);
      // The sqlite3 shell only started printing a header for a zero-row result
      // in SQLite 3.46; older clients (still shipped by some platforms) emit
      // nothing at all. Probe the installed client instead of hard-coding a
      // version so the documented CLI/native column difference stays accurate
      // on every build machine.
      const rawEmpty = spawnSync('sqlite3', ['-csv', '-header', file, emptySql], {encoding: 'utf8'});
      const cliPrintsHeader = (rawEmpty.stdout ?? '').replace(/^\uFEFF/u, '').trim() !== '';
      assert.deepEqual(emptyCli.columns, cliPrintsHeader ? ['id', 'txt'] : []);
      assert.deepEqual(emptyCli.rows, []);
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });

  it('matches row-limit receipts', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-sqlite-parity-'));
    try {
      const file = await seed(directory);
      const {cli, native} = runners();
      const sql = 'SELECT id FROM t ORDER BY id DESC';
      const cliResult = await cli.run({dialect: 'sqlite', file}, {sql, maxRows: 1});
      const nativeResult = await native.run({dialect: 'sqlite', file, driverMode: 'native'}, {sql, maxRows: 1});
      assert.equal(cliResult.rows.length, 1);
      assert.equal(nativeResult.rows.length, 1);
      assert.equal(cliResult.rowLimitExceeded, true);
      assert.equal(nativeResult.rowLimitExceeded, true);
      const streamed = await native.streamRead({dialect: 'sqlite', file, driverMode: 'native'}, {sql, maxRows: 1});
      assert.equal(streamed.rows.length, 1);
      assert.equal(streamed.truncated, true);
      assert.equal(streamed.capReached, true);
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });

  it('reports query errors on both paths', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-sqlite-parity-'));
    try {
      const file = await seed(directory);
      const {cli, native} = runners();
      const sql = 'SELECT missing_column FROM t';
      const cliResult = await cli.run({dialect: 'sqlite', file}, {sql, maxRows: 10});
      assert.notEqual(cliResult.exitCode, 0);
      await assert.rejects(
        native.run({dialect: 'sqlite', file, driverMode: 'native'}, {sql, maxRows: 10}),
        (error) => error?.code === 'DRIVER_QUERY',
      );
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });

  it('preserves special characters, datetime text and 64-bit minimum', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-sqlite-parity-'));
    try {
      const file = join(directory, 'special.db');
      const {DatabaseSync} = await import('node:sqlite');
      const database = new DatabaseSync(file);
      database.exec('CREATE TABLE t(id INTEGER, txt TEXT, dt TEXT)');
      database.prepare('INSERT INTO t VALUES(?,?,?)').run(-9223372036854775808n, 'O\'Reilly "quoted"\nline2\ttab\\slash 中文😀', '2026-11-23 18:39:01.123456');
      database.close();
      const {cli, native} = runners();
      const sql = 'SELECT id, txt, dt FROM t';
      const cliResult = await cli.run({dialect: 'sqlite', file}, {sql, maxRows: 10, limitInSql: false});
      const nativeResult = await native.run({dialect: 'sqlite', file, driverMode: 'native'}, {sql, maxRows: 10, limitInSql: false});
      assert.equal(cliResult.exitCode, 0, cliResult.stderr);
      assert.deepEqual(nativeResult.rows, cliResult.rows);
      assert.equal(nativeResult.rows[0].id, '-9223372036854775808');
      assert.equal(nativeResult.rows[0].dt, '2026-11-23 18:39:01.123456');
      assert.match(nativeResult.rows[0].txt, /O'Reilly "quoted"/);
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });

  it('streams a 5000-row result in bounded batches', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-sqlite-parity-'));
    try {
      const file = join(directory, 'large.db');
      const {DatabaseSync} = await import('node:sqlite');
      const database = new DatabaseSync(file);
      database.exec('CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)');
      const insert = database.prepare('INSERT INTO t(id, v) VALUES(?, ?)');
      database.exec('BEGIN');
      for (let index = 0; index < 5000; index += 1) insert.run(index, `值 ${index}`);
      database.exec('COMMIT');
      database.close();
      const native = runners().native;
      const result = await native.streamRead({dialect: 'sqlite', file, driverMode: 'native'}, {
        sql: 'SELECT id, v FROM t ORDER BY id', maxRows: 6000, maxBytes: 8 * 1024 * 1024,
      });
      assert.equal(result.rows.length, 5000);
      assert.equal(result.rows[4999].id, '4999');
      assert.equal(result.rows[4999].v, '值 4999');
      assert.equal(result.truncated, false);
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });

  it('reads a consistent snapshot while a WAL writer holds a transaction', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-sqlite-parity-'));
    try {
      const file = join(directory, 'concurrent.db');
      const {DatabaseSync} = await import('node:sqlite');
      let database = new DatabaseSync(file);
      database.exec('PRAGMA journal_mode=WAL');
      database.exec('CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)');
      const insert = database.prepare('INSERT INTO t(id, v) VALUES(?, ?)');
      database.exec('BEGIN');
      for (let index = 0; index < 100; index += 1) insert.run(index, `v${index}`);
      database.exec('COMMIT');
      database.close();

      const writer = new DatabaseSync(file);
      writer.exec('PRAGMA journal_mode=WAL');
      writer.exec('BEGIN IMMEDIATE');
      writer.prepare('INSERT INTO t(id, v) VALUES(?, ?)').run(1000, 'pending');
      const native = runners().native;
      try {
        const result = await native.run({dialect: 'sqlite', file, driverMode: 'native'}, {
          sql: 'SELECT COUNT(*) AS n, MAX(id) AS max_id FROM t', maxRows: 10, limitInSql: false,
        });
        assert.deepEqual(result.rows, [{n: '100', max_id: '99'}]);
      } finally {
        writer.exec('COMMIT');
        writer.close();
      }
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });

  it('reads a WAL database and a read-only file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-sqlite-parity-'));
    try {
      const file = join(directory, 'wal.db');
      const seeded = spawnSync('sqlite3', [file], {
        input: "PRAGMA journal_mode=WAL; CREATE TABLE t(x TEXT); INSERT INTO t VALUES('wal-中文');",
        encoding: 'utf8',
      });
      assert.equal(seeded.status, 0, seeded.stderr);
      const {cli, native} = runners();
      const sql = 'SELECT x FROM t';
      const cliResult = await cli.run({dialect: 'sqlite', file}, {sql, maxRows: 10, limitInSql: false});
      const nativeResult = await native.run({dialect: 'sqlite', file, driverMode: 'native'}, {sql, maxRows: 10, limitInSql: false});
      assert.equal(cliResult.exitCode, 0, cliResult.stderr);
      assert.deepEqual(nativeResult.rows, cliResult.rows);

      await chmod(file, 0o444);
      try {
        const readOnlyResult = await native.run({dialect: 'sqlite', file, driverMode: 'native'}, {sql, maxRows: 10, limitInSql: false});
        assert.deepEqual(readOnlyResult.rows, [{x: 'wal-中文'}]);
      } finally {
        await chmod(file, 0o644);
      }
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });
});
