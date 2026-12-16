/**
 * Mac round-2 review regressions for the Windows audit hardening.
 *
 * The Windows fix for the SQL Server stacked-statement P0 matched bare
 * `ENABLE`/`DISABLE` at any depth-0 position and had no leading word boundary, so
 * it rejected legal reads (`SELECT enable FROM cfg`, `SELECT lastupdate FROM t`)
 * while `USE` slipped through. The Oracle SQL*Plus directive rule required the
 * argument to start with a character outside `.,)`, so `HOST ./x.sh` and `$ ls`
 * still reached the host shell. These tests pin the corrected behaviour.
 *
 * @module test/mac-round2-hardening.test
 */
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {assertNoClientDirectives, assertReadOnly, enforceRowLimit} from '../src/core/sql-safety.js';
import {buildStdin, buildTemplate} from '../src/db/dialects.js';

test('SQL Server: legal identifiers that merely start/end with a keyword stay readable', () => {
  for (const sql of [
    'SELECT id, enable, disable FROM dbo.config',
    'SELECT * FROM dbo.enable',
    'SELECT enable FROM dbo.t WHERE disable = 1',
    'SELECT lastupdate, userdelete, creator FROM dbo.t',
    'SELECT updated_at, deleted_flag, created_by FROM dbo.t',
  ]) {
    assert.doesNotThrow(() => assertReadOnly(sql, 'sqlserver', 'db-query'), sql);
  }
});

test('SQL Server: ENABLE/DISABLE TRIGGER and USE are still extra statements', () => {
  assert.throws(() => assertReadOnly('SELECT 1\nENABLE TRIGGER trg ON dbo.t', 'sqlserver'), /额外语句/);
  assert.throws(() => assertReadOnly('SELECT 1\nDISABLE TRIGGER trg ON dbo.t', 'sqlserver'), /额外语句/);
  assert.throws(() => assertReadOnly('SELECT 1\nUSE master', 'sqlserver'), /额外语句/);
  assert.throws(() => assertReadOnly('SELECT 1\nCREATE TRIGGER trg ON dbo.t FOR INSERT AS SELECT 1', 'sqlserver'), /额外语句/);
});

test('Oracle: a SQL*Plus host command cannot hide behind . or $', () => {
  for (const sql of [
    'SELECT 1 FROM dual\nHOST ./run.sh',
    'SELECT 1 FROM dual\nHOST ../run.sh',
    'SELECT 1 FROM dual\nHOST ..\\run.bat',
    'SELECT 1 FROM dual\n$ ls',
    'SELECT 1 FROM dual\n$ls',
    'SELECT 1 FROM dual\nHOST echo pwned',
  ]) {
    assert.throws(() => assertNoClientDirectives(sql, 'oracle'), /客户端命令/, sql);
  }
});

test('Oracle: a multi-line legal query naming a host column is not a client command', () => {
  for (const sql of [
    'SELECT host FROM dual',
    'SELECT *\nFROM t\nWHERE host = \'x\'',
    'SELECT\n  host\nFROM t',
    'SELECT 1 FROM dual\nWHERE 1 = 1',
  ]) {
    assert.doesNotThrow(() => assertNoClientDirectives(sql, 'oracle'), sql);
  }
});

test('Other dialects keep their legal queries and client-command rules', () => {
  assert.doesNotThrow(() => assertReadOnly("SELECT * FROM t WHERE note = 'UPDATE x SET y=1'", 'postgres'));
  assert.doesNotThrow(() => assertReadOnly("SELECT * FROM t WHERE note = 'DELETE; DROP'", 'mysql'));
  assert.doesNotThrow(() => assertReadOnly('SELECT * FROM t', 'sqlite'));
  assert.doesNotThrow(() => assertReadOnly('SELECT * FROM t', 'oracle'));
  // The SQL Server batch rule must not leak into other dialects.
  assert.doesNotThrow(() => assertReadOnly('SELECT 1\nUSE_SCHEMA', 'mysql'));
});

test('Oracle: blank lines inside a quoted literal are preserved, separators are not', () => {
  const connection = {dialect: 'oracle', host: '127.0.0.1', port: 1529, user: 'TESTUSER', database: 'oratest'};
  const template = buildTemplate(connection, {maxRows: 200, structured: true});
  const literal = "SELECT 'a\n\nb' AS v FROM dual";
  const stdin = buildStdin(connection, template, literal, 'secret');
  assert.equal(stdin.includes("'a\n\nb'"), true, 'a blank line inside a literal is data and must survive');
  const hidden = buildStdin(connection, template, 'SELECT 1 FROM dual\n\nDELETE FROM dsh_guard', 'secret');
  assert.equal(/\n[ \t]*\n/.test(hidden), false, 'a blank line between statements must be collapsed');
});

test('Row limiter: PostgreSQL FETCH FIRST is kept instead of a syntax-breaking LIMIT', () => {
  const fetched = enforceRowLimit('SELECT * FROM t FETCH FIRST 10 ROWS ONLY', 'postgres', 200);
  assert.equal(fetched.limited, false);
  assert.equal(fetched.sql, 'SELECT * FROM t FETCH FIRST 10 ROWS ONLY');
  // An identifier that ends in `limit` must still receive the cap.
  const identifier = enforceRowLimit('SELECT credit_limit FROM t', 'postgres', 200);
  assert.equal(identifier.limited, true);
  assert.match(identifier.sql, /\nLIMIT 200$/);
  // The MySQL comma form and OFFSET form keep their offset and get the cap.
  assert.equal(enforceRowLimit('SELECT * FROM t LIMIT 5, 10', 'mysql', 200).limited, false);
  assert.equal(enforceRowLimit('SELECT * FROM t LIMIT 5, 500', 'mysql', 200).sql, 'SELECT * FROM t LIMIT 5, 200');
  assert.equal(enforceRowLimit('SELECT * FROM t LIMIT 500 OFFSET 10', 'mysql', 200).sql, 'SELECT * FROM t LIMIT 200 OFFSET 10');
  assert.equal(enforceRowLimit('SELECT * FROM t LIMIT ALL', 'postgres', 200).sql, 'SELECT * FROM t LIMIT 200');
  // A bare OFFSET cannot take a LIMIT after it in PostgreSQL: leave it alone.
  assert.equal(enforceRowLimit('SELECT * FROM t OFFSET 100', 'postgres', 200).limited, false);
});
