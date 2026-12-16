/**
 * Regression tests for the audit fixes (Windows acceptance follow-up).
 *
 * Covers the read-only guard hardening (SQL Server stacked statements, Oracle
 * SQL*Plus commands, Oracle blank-line normalization), exact MONEY decoding and
 * the LEFT JOIN review heuristic.
 */
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {assertReadOnly, assertSingleStatement, assertNoClientDirectives} from '../src/core/sql-safety.js';
import {buildStdin, buildTemplate} from '../src/db/dialects.js';
import {readExactMoney} from '../src/db/sqlserver-native.js';
import {analyzeSql} from '../src/core/sql-review.js';

test('SQL Server: a second statement without a semicolon is rejected', () => {
  assert.throws(() => assertReadOnly('SELECT 1 AS ok\nDELETE FROM dbo.orders', 'sqlserver', 'db-query'), /额外语句/);
  assert.throws(() => assertReadOnly('SELECT 1; DELETE FROM dbo.orders', 'sqlserver'), /只允许一条语句/);
  assert.throws(() => assertReadOnly('SELECT 1\nDROP TABLE dbo.orders', 'sqlserver'), /额外语句/);
  assert.throws(() => assertReadOnly('WITH c AS (SELECT 1 AS x) SELECT * FROM c\nUPDATE dbo.t SET x = 1', 'sqlserver'), /额外语句/);
});

test('SQL Server: reserved words inside strings, brackets and expressions stay allowed', () => {
  assert.doesNotThrow(() => assertReadOnly("SELECT 'DELETE FROM t' AS note", 'sqlserver'));
  assert.doesNotThrow(() => assertReadOnly('SELECT [delete] FROM dbo.t', 'sqlserver'));
  assert.doesNotThrow(() => assertReadOnly('SELECT comment, create_date, update_time FROM dbo.t', 'sqlserver'));
  assert.doesNotThrow(() => assertReadOnly('SELECT TOP 10 * FROM dbo.t ORDER BY id', 'sqlserver'));
  assert.doesNotThrow(() => assertReadOnly('SELECT COUNT(*) FROM dbo.t WHERE name = \'SET\'', 'sqlserver'));
});

test('Oracle: line-leading SQL*Plus commands are rejected', () => {
  assert.throws(() => assertNoClientDirectives('SELECT 1 FROM dual\nHOST echo hi', 'oracle'), /客户端命令/);
  assert.throws(() => assertNoClientDirectives('SELECT 1 FROM dual\nSPOOL C:\\x.txt', 'oracle'), /客户端命令/);
  assert.throws(() => assertNoClientDirectives('SELECT 1 FROM dual\nSET MARKUP CSV ON', 'oracle'), /客户端命令/);
  assert.doesNotThrow(() => assertNoClientDirectives('SELECT 1 FROM dual\nWHERE 1 = 1', 'oracle'));
});

test('Oracle: blank lines are collapsed so SQL*Plus cannot execute a buffered statement', () => {
  const connection = {dialect: 'oracle', host: '127.0.0.1', port: 1529, user: 'TESTUSER', database: 'oratest'};
  const template = buildTemplate(connection, {maxRows: 200, structured: true});
  const stdin = buildStdin(connection, template, 'SELECT 1 AS ok FROM dual\n\nDELETE FROM dsh_accept_win', 'secret');
  assert.equal(stdin.includes('\n\n'), false, 'no blank line may survive in the Oracle stdin payload');
  assert.equal(/\n[ \t]*\n/.test(stdin), false);
  // The hidden statement is now on the statement's own line, so SQL*Plus buffers
  // it into one statement; the plugin terminator still closes exactly one.
  assert.equal((stdin.match(/;/g) ?? []).length >= 1, true);
  assert.equal(/;\nEXIT\n$/.test(stdin), true);
});

test('Exact MONEY decoding matches the TDS wire format', () => {
  const money = Buffer.alloc(8);
  money.writeInt32LE(0, 0);
  money.writeUInt32LE(1000000400, 4);
  assert.deepEqual(readExactMoney(money, 0, 'Money'), {value: '100000.0400', offset: 8});

  const negative = Buffer.alloc(8);
  negative.writeInt32LE(-1, 0);
  negative.writeUInt32LE(4294957196, 4);
  assert.deepEqual(readExactMoney(negative, 0, 'Money'), {value: '-1.0100', offset: 8});

  const smallMoney = Buffer.alloc(4);
  smallMoney.writeInt32LE(-10100, 0);
  assert.deepEqual(readExactMoney(smallMoney, 0, 'SmallMoney'), {value: '-1.0100', offset: 4});

  assert.deepEqual(readExactMoney(Buffer.from([0]), 0, 'MoneyN'), {value: null, offset: 1});
  const nullable = Buffer.concat([Buffer.from([8]), money]);
  assert.deepEqual(readExactMoney(nullable, 0, 'MoneyN'), {value: '100000.0400', offset: 9});
});

test('LEFT JOIN collapsed by WHERE is reported for unaliased joins too', () => {
  const unaliased = analyzeSql("SELECT a.id FROM orders a LEFT JOIN customers ON a.customer_id = customers.id WHERE customers.name = 'x'");
  assert.equal(unaliased.findings.some((finding) => finding.code === 'left-join-where'), true);
  const aliased = analyzeSql("SELECT a.id FROM orders a LEFT JOIN customers b ON a.customer_id = b.id WHERE b.name = 'x'");
  assert.equal(aliased.findings.some((finding) => finding.code === 'left-join-where'), true);
  const antiJoin = analyzeSql('SELECT a.id FROM orders a LEFT JOIN customers ON a.customer_id = customers.id WHERE customers.id IS NULL');
  assert.equal(antiJoin.findings.some((finding) => finding.code === 'left-join-antijoin'), true);
});
