/**
 * Regression test: table description must survive drivers that upper-case the
 * projected aliases.
 *
 * Reproduced on Windows against Oracle 19c through SQL*Plus: `source.describe`
 * returned `column_1..N` with `type: null` and `nullable: null`, because the CSV
 * header arrives as NAME/TYPE/NULLABLE/POSITION while `describeTable` read
 * `row.name`/`row.type`/`row.nullable`/`row.position`.
 */
import assert from 'node:assert/strict';
import {test} from 'node:test';

import {ReadOnlyRunner} from '../src/db/read.js';

/**
 * Build a runner whose subprocess layer replays one fixed stdout payload.
 *
 * @param {string} payload stdout the fake driver returns.
 * @param {string} dialect dialect under test.
 * @returns {ReadOnlyRunner} runner.
 */
function replayRunner(payload, dialect) {
  const spawn = () => ({
    done: Promise.resolve({exitCode: 0}),
    collected: {
      stdout: {readFrom: () => ({text: payload, lossy: false})},
      stderr: {readFrom: () => ({text: '', lossy: false})},
    },
  });
  const runner = new ReadOnlyRunner({spawn, resolveExecutable: async (command) => command, logger: {warn() {}}});
  void dialect;
  return runner;
}

const oracleSource = {dialect: 'oracle', host: '127.0.0.1', port: 1529, user: 'TESTUSER', database: 'oratest'};
const postgresSource = {dialect: 'postgres', host: '127.0.0.1', port: 5432, user: 'dsh', database: 'dsh'};

test('describeTable maps upper-case Oracle aliases (NAME/TYPE/NULLABLE/POSITION)', async () => {
  const payload = [
    '"NAME"|"TYPE"|"NULLABLE"|"POSITION"',
    '"ID"|"NUMBER"|"NO"|"1"',
    '"NAME"|"NVARCHAR2"|"NO"|"2"',
    '"NOTE"|"NVARCHAR2"|"YES"|"3"',
  ].join('\n') + '\n';
  const runner = replayRunner(payload, 'oracle');
  const described = await runner.describeTable(oracleSource, {table: 'DSH_ACCEPT_WIN', password: 'not-a-secret'});
  assert.deepEqual(described, [
    {name: 'ID', type: 'NUMBER', nullable: false, position: 1},
    {name: 'NAME', type: 'NVARCHAR2', nullable: false, position: 2},
    {name: 'NOTE', type: 'NVARCHAR2', nullable: true, position: 3},
  ]);
});

test('describeTable keeps lower-case aliases working for PostgreSQL', async () => {
  const payload = [
    '"name","type","nullable","position"',
    '"id","integer","NO","1"',
    '"note","text","YES","2"',
  ].join('\n') + '\n';
  const runner = replayRunner(payload, 'postgres');
  const described = await runner.describeTable(postgresSource, {table: 'dsh_accept_win', password: 'not-a-secret'});
  assert.deepEqual(described, [
    {name: 'id', type: 'integer', nullable: false, position: 1},
    {name: 'note', type: 'text', nullable: true, position: 2},
  ]);
});
