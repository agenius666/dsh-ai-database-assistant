/**
 * Mac round-2 security regressions found by the independent full-repository
 * audit and verified against real clients.
 *
 * - SQL*Plus treats form feed / vertical tab as blanks, so `\fHOST id` executed a
 *   local command and a `\f`-only line executed a buffered DROP (both reproduced
 *   against a real 19c server).
 * - sqlite3's readfile/writefile/fsdir/zipfile/load_extension reach the host even
 *   with `-readonly` (writefile actually wrote a file).
 * - Oracle sequences advance through `seq.NEXTVAL` without parentheses.
 * - The trust fence failed open without the Host `connection` service.
 * - A session created under another preset never got the assistant tools/guard.
 *
 * @module test/mac-round2-security.test
 */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';

import {apply as applyRoutes, ROUTE_PREFIX} from '../routes.js';
import {apply as applyTools} from '../tools.js';
import {assertNoClientDirectives, assertReadOnly, enforceRowLimit} from '../src/core/sql-safety.js';
import {buildStdin, buildTemplate} from '../src/db/dialects.js';

const HERE = dirname(fileURLToPath(import.meta.url));

test('Oracle: form feed / vertical tab cannot hide a client command', () => {
  for (const sql of [
    'SELECT 1 FROM dual\n\f\n\fHOST id',
    'SELECT 1 FROM dual\n\vHOST id',
    'SELECT 1 FROM dual\n\f!/bin/echo x',
    'SELECT 1 FROM dual\n\f@/tmp/x.sql',
    'SELECT 1 FROM dual\n\fSET MARKUP CSV ON',
    'SELECT 1 FROM dual\n\fSPOOL /tmp/x',
  ]) {
    assert.throws(() => assertNoClientDirectives(sql, 'oracle'), /客户端命令|外壳命令|@/, sql);
  }
  assert.doesNotThrow(() => assertNoClientDirectives('SELECT host FROM dual', 'oracle'));
  assert.doesNotThrow(() => assertNoClientDirectives('SELECT\n host\nFROM dual', 'oracle'));
});

test('Oracle: a form-feed-only line is collapsed like a blank line', () => {
  const connection = {dialect: 'oracle', host: '127.0.0.1', port: 1529, user: 'u', database: 'd'};
  const template = buildTemplate(connection, {maxRows: 10, structured: true});
  const stdin = buildStdin(connection, template, 'SELECT 1 FROM dual\n\f\nDROP TABLE dsh_guard', 'pw');
  assert.equal(/\n[^\S\n]*\n/.test(stdin), false, 'form-feed blank line must be collapsed');
  assert.equal(stdin.includes('DROP TABLE dsh_guard;'), true, 'hidden statement stays on one line (fail closed)');
});

test('SQLite: host-file and extension functions are rejected', () => {
  for (const sql of [
    "SELECT writefile('/tmp/x','pwned')",
    "SELECT readfile('/etc/hosts')",
    "SELECT fsdir('/tmp')",
    "SELECT zipfile('/tmp/x.zip','w')",
    "SELECT load_extension('/tmp/x.dylib')",
  ]) {
    assert.throws(() => assertReadOnly(sql, 'sqlite'), /不允许的子句/, sql);
  }
  assert.doesNotThrow(() => assertReadOnly('SELECT a FROM t', 'sqlite'));
});

test('Oracle: NEXTVAL without parentheses is still a write', () => {
  assert.throws(() => assertReadOnly('SELECT seq1.NEXTVAL FROM dual', 'oracle'), /不允许的子句/);
  assert.throws(() => assertReadOnly('SELECT NEXTVAL FROM dual', 'oracle'), /不允许的子句/);
  assert.doesNotThrow(() => assertReadOnly('SELECT sequence_name FROM user_sequences', 'oracle'));
});

test('CTE column lists and MATERIALIZED bodies are classified correctly', () => {
  assert.doesNotThrow(() => assertReadOnly('WITH c(comment, "set") AS (SELECT 1 AS comment, 2 AS "set") SELECT * FROM c', 'postgres'));
  assert.doesNotThrow(() => assertReadOnly('WITH c AS (SELECT comment FROM t) SELECT comment FROM c', 'postgres'));
  assert.throws(() => assertReadOnly('WITH c AS MATERIALIZED (DELETE FROM t RETURNING *) SELECT * FROM c', 'postgres'), /只允许只读查询/);
  assert.throws(() => assertReadOnly('WITH c AS (DELETE FROM t RETURNING *) SELECT * FROM c', 'postgres'), /只允许只读查询/);
});

test('Row limit never produces invalid SQL', () => {
  assert.equal(enforceRowLimit('SELECT 1;;', 'postgres', 200).sql, 'SELECT 1\nLIMIT 200');
  assert.equal(enforceRowLimit('SELECT * FROM t -- trailing', 'oracle', 200).sql.includes('-- trailing\n)'), true);
  for (const sql of ['SELECT ALL x FROM t', 'SELECT x FROM t ORDER BY x OPTION (RECOMPILE)', 'SELECT x FROM t FOR XML PATH']) {
    assert.equal(enforceRowLimit(sql, 'sqlserver', 200).limited, false, sql);
  }
});

test('routes fail closed without the Host trust fence', async () => {
  const handlers = new Map();
  const ctx = {
    logger: {info() {}, warn() {}, error() {}, debug() {}},
    // Routes mount (the analysis service exists) but the Host trust fence does not:
    // every action must then be refused instead of trusted.
    get(name) { return name === 'aiDatabaseAssistant' ? {} : undefined; },
    effect(factory) { return factory(); },
    webServer: {register({path, handler}) { handlers.set(path, handler); return () => handlers.delete(path); }},
  };
  applyRoutes(ctx);
  const server = createServer((req, res) => {
    const handler = handlers.get(req.url);
    if (handler === undefined) { res.statusCode = 404; res.end(); return; }
    handler(req, res).catch(() => { res.statusCode = 500; res.end(); });
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  try {
    const {port} = server.address();
    const response = await fetch(`http://127.0.0.1:${port}${ROUTE_PREFIX}/overview`, {
      method: 'POST', headers: {'content-type': 'application/json'}, body: '{}',
    });
    assert.equal(response.status, 503);
    const payload = await response.json();
    assert.equal(payload.code, 'host-unavailable');
  } finally {
    await new Promise((close) => server.close(close));
  }
});

test('a session created under another preset is wired when it switches to the assistant', () => {
  const handlers = new Map();
  const presetBySession = new Map([['S-other', 'default']]);
  const agents = new Map();
  const ctx = {
    logger: {info() {}, warn() {}, error() {}, debug() {}},
    get(name) {
      if (name === 'aiDatabaseAssistant') return {};
      if (name === 'agentPresets') return {presetForSession: (session) => presetBySession.get(session.id) ?? null};
      if (name === 'agents') return {get: (id) => agents.get(id)};
      return undefined;
    },
    on(event, handler) { handlers.set(event, handler); return () => {}; },
    effect(factory) { return factory(); },
  };
  applyTools(ctx);
  const state = {registered: new Set(), guarded: 0, restricted: 0, disposals: 0};
  const agent = {
    session: {id: 'S-other'},
    ctx: {
      tools: {
        register(definition) { state.registered.add(definition.name); return () => { state.registered.delete(definition.name); state.disposals += 1; }; },
        guard() { state.guarded += 1; return () => { state.guarded -= 1; state.disposals += 1; }; },
        restrict() { state.restricted += 1; return () => { state.restricted -= 1; state.disposals += 1; }; },
      },
    },
  };
  agents.set('S-other', agent);
  // Never seen by agent/created in this row's scope: only the preset event.
  presetBySession.set('S-other', 'ai-database-assistant');
  handlers.get('agent-preset/selected')('S-other', 'ai-database-assistant');
  assert.equal(state.registered.size, 5, '五个 db-* 工具必须注册到该 agent');
  assert.equal(state.guarded, 1);
  assert.equal(state.restricted, 1);
  // Switching away disposes them again (no stale tools, no stale allow-list).
  presetBySession.set('S-other', 'default');
  handlers.get('agent-preset/selected')('S-other', 'default');
  assert.equal(state.registered.size, 0);
  assert.equal(state.guarded, 0);
  assert.equal(state.restricted, 0);
  handlers.get('agent/disposed')({agent});
});

test('client renders database cells as data, not translation input', async () => {
  const source = await readFile(join(HERE, '..', 'client.js'), 'utf8');
  assert.match(source, /DATA_TAGS = new Set\(\['pre', 'code', 'td', 'th'\]\)/);
  assert.match(source, /raw: true\}, name\)/, 'column-name chip must opt out of translation');
});

test('SQL Server directive checks do not reject data that merely contains them', () => {
  assert.doesNotThrow(() => assertReadOnly("SELECT '$(x)' AS v", 'sqlserver'));
  assert.doesNotThrow(() => assertReadOnly("SELECT 'a\nGO\nb' AS v", 'sqlserver'));
  assert.throws(() => assertReadOnly('SELECT 1\nGO\nDROP TABLE t', 'sqlserver'));
});

test('limit rewrites stay valid with trailing comments and existing FETCH', () => {
  assert.equal(enforceRowLimit('SELECT 1; -- note', 'postgres', 200).sql, 'SELECT 1\nLIMIT 200');
  assert.equal(
    enforceRowLimit('WITH c AS (SELECT 1 x) SELECT * FROM c -- note', 'oracle', 200).sql,
    'WITH c AS (SELECT 1 x) SELECT * FROM c -- note\nFETCH FIRST 200 ROWS ONLY',
  );
  assert.equal(
    enforceRowLimit('WITH c AS (SELECT 1 x) SELECT * FROM c FETCH FIRST 1000000 ROWS ONLY', 'oracle', 200).sql,
    'WITH c AS (SELECT 1 x) SELECT * FROM c FETCH FIRST 200 ROWS ONLY',
  );
  assert.equal(
    enforceRowLimit('WITH c AS (SELECT 1 x) SELECT * FROM c FETCH FIRST 5 ROWS WITH TIES', 'oracle', 200).limited,
    false,
  );
  // A leading block comment must not suppress the SQL Server TOP rewrite.
  assert.equal(enforceRowLimit('/* c */ SELECT x FROM t', 'sqlserver', 200).sql, '/* c */ SELECT TOP (200) x FROM t');
});
