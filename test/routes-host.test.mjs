/**
 * Route-level integration test: real HTTP + real JSON + real filesystem.
 *
 * The DSH Host mounts `routes.js` on its local web server; this test mounts the
 * same routes on a throwaway `node:http` server with a fake Cordis context and
 * talks to them over HTTP. It therefore exercises exactly what the workbench
 * does — `JSON.stringify` body → `JSON.parse` → route bounds checking → service
 * → Host filesystem — including Windows backslash transport, which a pure unit
 * test cannot prove.
 *
 * @module test/routes-host.test
 */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir, mkdtemp, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {basename, join, resolve, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {describe, it} from 'node:test';

import {apply as applyRoutes, ROUTE_PREFIX} from '../routes.js';
import {createAssistantService} from '../src/services/index.js';
import {JsonStore} from '../src/store.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});

/**
 * Remove a fixture directory only when it is one of our own temp roots.
 *
 * @param {string} target directory.
 * @returns {Promise<void>} resolves after removal.
 */
async function removeFixture(target) {
  const resolved = resolve(target);
  const temporaryRoot = resolve(tmpdir());
  if (!(resolved === temporaryRoot || resolved.startsWith(`${temporaryRoot}${sep}`)) || !basename(resolved).startsWith('ita-routes-')) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

/**
 * Build the routes on a real HTTP server with a fake Cordis context.
 *
 * @param {string} storeRoot storage root.
 * @param {object} [options] Host compatibility options.
 * @param {object} [options.connection] connection service exposed by the Host.
 * @param {object} [options.peer] Peer returned by current Host route admission.
 * @returns {Promise<{baseUrl: string, close: () => Promise<void>, registrations: Map<string, object>}>} harness.
 */
async function startHarness(storeRoot, options = {}) {
  const service = createAssistantService({store: new JsonStore(storeRoot, {logger}), logger, config: {}});
  const handlers = new Map();
  const registrations = new Map();
  const connection = options.connection ?? {requestRejection: () => undefined};
  const ctx = {
    logger,
    get(name) {
      if (name === 'aiDatabaseAssistant') return service;
      // The route half now fails closed without the Host trust fence; the test
      // harness stands in for a Host where every local peer is trusted.
      if (name === 'connection') return connection;
      return undefined;
    },
    effect(factory) {
      return factory();
    },
    webServer: {
      register(spec) {
        const {path, handler} = spec;
        handlers.set(path, handler);
        registrations.set(path, spec);
        return () => handlers.delete(path);
      },
    },
  };
  applyRoutes(ctx);
  assert.ok(handlers.size > 0, '路由必须注册到宿主 webServer');
  const server = createServer((req, res) => {
    const handler = handlers.get(req.url);
    if (handler === undefined) {
      res.statusCode = 404;
      res.end();
      return;
    }
    handler(req, res, options.peer).catch((error) => {
      res.statusCode = 500;
      res.end(String(error));
    });
  });
  await new Promise((resolveReady) => server.listen(0, '127.0.0.1', resolveReady));
  const {port} = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}${ROUTE_PREFIX}`,
    registrations,
    storeRoot,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

/**
 * POST one action with a JSON body.
 *
 * @param {string} baseUrl route prefix URL.
 * @param {string} action action name.
 * @param {object|string} body payload object, or a raw JSON string.
 * @returns {Promise<{status: number, payload: object}>} response.
 */
async function post(baseUrl, action, body) {
  const response = await fetch(`${baseUrl}/${action}`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await response.text();
  return {status: response.status, payload: text === '' ? {} : JSON.parse(text)};
}

/**
 * Seed one result snapshot.
 *
 * @param {string} storeRoot storage root.
 * @param {string} projectId project id.
 * @returns {Promise<string>} result id.
 */
async function seedResult(storeRoot, projectId) {
  const resultId = 'RES-20261120120000-route1';
  const resultDir = join(storeRoot, 'projects', projectId, 'results', resultId);
  await mkdir(resultDir, {recursive: true});
  const meta = {
    projectId,
    resultId,
    mode: 'final',
    purpose: '路由导出',
    baseName: '路由导出',
    columns: ['名称', '数量'],
    rowCount: 2,
    complete: true,
    truncated: false,
    elapsedMs: 5,
    consistency: {level: 'single-statement', note: '快照'},
    createdAt: '2026-11-20T04:00:00.000Z',
    dialect: 'mysql',
    database: 'ops',
    nondeterministic: false,
    sql: 'SELECT name AS `名称`, COUNT(*) AS `数量` FROM t GROUP BY name',
  };
  await writeFile(join(resultDir, 'meta.json'), JSON.stringify(meta), 'utf8');
  await writeFile(join(resultDir, 'rows.jsonl'), [
    JSON.stringify({'名称': '甲', '数量': 1}),
    JSON.stringify({'名称': '乙 组', '数量': 2}),
  ].join('\n'), 'utf8');
  return resultId;
}

describe('host routes over real HTTP', () => {
  it('saves the delivery directory, exports three files and survives a service restart', async () => {
    const base = await mkdtemp(join(tmpdir(), 'ita-routes-'));
    try {
      const storeRoot = join(base, 'store');
      const deliveryRoot = join(base, 'delivery');
      await mkdir(storeRoot, {recursive: true});
      await mkdir(deliveryRoot, {recursive: true});
      const harness = await startHarness(storeRoot);
      try {
        const created = await post(harness.baseUrl, 'project.create', {name: '路由项目'});
        assert.equal(created.status, 200);
        assert.equal(created.payload.ok, true);
        const projectId = created.payload.result.id;

        const chosen = join(deliveryRoot, '审计 项目', '结果');
        const saved = await post(harness.baseUrl, 'assistant.set-output', {projectId, directory: chosen});
        assert.equal(saved.payload.ok, true, JSON.stringify(saved.payload));
        assert.equal((await stat(saved.payload.result.outputDir)).isDirectory(), true);

        // Overview is what the UI reads after a page refresh.
        const overview = await post(harness.baseUrl, 'overview', {projectId});
        assert.equal(overview.payload.ok, true);
        assert.equal(overview.payload.result.project.outputDir, saved.payload.result.outputDir);
        assert.equal(overview.payload.result.assistant.outputDir, saved.payload.result.outputDir);
        assert.equal(typeof overview.payload.result.assistant.suggestedOutputDir, 'string');

        const resultId = await seedResult(storeRoot, projectId);
        const exported = await post(harness.baseUrl, 'assistant.export', {projectId, resultId});
        assert.equal(exported.payload.ok, true, JSON.stringify(exported.payload));
        assert.equal(exported.payload.result.files.length, 3);
        const names = await readdir(saved.payload.result.outputDir);
        for (const file of exported.payload.result.files) {
          assert.ok(names.includes(file.name), `目录中必须存在 ${file.name}`);
          assert.ok((await stat(join(saved.payload.result.outputDir, file.name))).size > 0);
        }

        // "Restart": a brand-new service instance on the same store must serve the
        // same value from projects.json, not from memory.
        const restarted = await startHarness(storeRoot);
        try {
          const again = await post(restarted.baseUrl, 'overview', {projectId});
          assert.equal(again.payload.result.project.outputDir, saved.payload.result.outputDir);
        } finally {
          await restarted.close();
        }
      } finally {
        await harness.close();
      }
    } finally {
      await removeFixture(base);
    }
  });

  it('transports Windows backslashes through JSON without mangling them', async () => {
    const base = await mkdtemp(join(tmpdir(), 'ita-routes-'));
    try {
      const storeRoot = join(base, 'store');
      await mkdir(storeRoot, {recursive: true});
      const harness = await startHarness(storeRoot);
      try {
        const projectId = (await post(harness.baseUrl, 'project.create', {name: '反斜杠'})).payload.result.id;
        if (process.platform === 'win32') {
          // `..` between backslashes is rejected by the path rules *after*
          // decoding. If the transport dropped or doubled the backslashes, the
          // server would instead report a drive-relative path. Nothing is
          // created on disk because the traversal check runs before any fs call.
          const raw = `{"projectId":${JSON.stringify(projectId)},"directory":"C:\\\\Users\\\\example\\\\..\\\\Desktop"}`;
          const response = await post(harness.baseUrl, 'assistant.set-output', raw);
          assert.equal(response.status, 200);
          assert.equal(response.payload.ok, false);
          assert.equal(response.payload.code, 'forbidden');
          assert.match(response.payload.message, /不能包含 \.\. 路径片段/);
          assert.doesNotMatch(response.payload.message, /盘符相对路径/);
        } else {
          // A Windows path must reach the validator intact and be recognized as
          // another platform's path (not rejected as "relative" or truncated).
          const raw = `{"projectId":${JSON.stringify(projectId)},"directory":"C:\\\\Users\\\\example\\\\Desktop"}`;
          const response = await post(harness.baseUrl, 'assistant.set-output', raw);
          assert.equal(response.status, 200);
          assert.equal(response.payload.ok, false);
          assert.match(response.payload.message, /无法访问 Windows 路径/);
          assert.doesNotMatch(response.payload.message, /必须是绝对路径/);
        }
      } finally {
        await harness.close();
      }
    } finally {
      await removeFixture(base);
    }
  });

  it('keeps the existing trust fence: JSON only, POST only, bounded body', async () => {
    const base = await mkdtemp(join(tmpdir(), 'ita-routes-'));
    try {
      const storeRoot = join(base, 'store');
      await mkdir(storeRoot, {recursive: true});
      const harness = await startHarness(storeRoot);
      try {
        const getResponse = await fetch(`${harness.baseUrl}/overview`);
        assert.equal(getResponse.status, 405);

        const textResponse = await fetch(`${harness.baseUrl}/overview`, {method: 'POST', body: '{}'});
        assert.equal(textResponse.status, 415);

        const broken = await post(harness.baseUrl, 'overview', '{not json');
        assert.equal(broken.status, 400);
        assert.equal(broken.payload.code, 'invalid-json');

        const missing = await post(harness.baseUrl, 'assistant.set-output', {projectId: 'P-x'});
        assert.equal(missing.payload.ok, false);
        assert.match(missing.payload.message, /directory/);
      } finally {
        await harness.close();
      }
    } finally {
      await removeFixture(base);
    }
  });

  it('keeps project create/rename/delete working through the routes', async () => {
    const base = await mkdtemp(join(tmpdir(), 'ita-routes-'));
    try {
      const storeRoot = join(base, 'store');
      await mkdir(storeRoot, {recursive: true});
      const harness = await startHarness(storeRoot);
      try {
        const created = await post(harness.baseUrl, 'project.create', {name: '旧名称'});
        const projectId = created.payload.result.id;
        const renamed = await post(harness.baseUrl, 'project.update', {projectId, name: '新名称'});
        assert.equal(renamed.payload.ok, true);
        assert.equal(renamed.payload.result.name, '新名称');
        const deleted = await post(harness.baseUrl, 'project.delete', {projectId, confirm: true});
        assert.equal(deleted.payload.ok, true);
        const overview = await post(harness.baseUrl, 'overview', {});
        assert.equal(overview.payload.result.project, null);
      } finally {
        await harness.close();
      }
    } finally {
      await removeFixture(base);
    }
  });

  it('supports current Host Peer admission and requires auth on every route', async () => {
    const base = await mkdtemp(join(tmpdir(), 'ita-routes-'));
    try {
      const storeRoot = join(base, 'store');
      await mkdir(storeRoot, {recursive: true});
      const harness = await startHarness(storeRoot, {
        connection: {admit() { throw new Error('current Host must not use the legacy admission path'); }},
        peer: {id: 'local-test-peer'},
      });
      try {
        assert.ok(harness.registrations.size > 0);
        for (const route of harness.registrations.values()) assert.equal(route.auth, 'required');
        const overview = await post(harness.baseUrl, 'overview', {});
        assert.equal(overview.status, 200);
        assert.equal(overview.payload.ok, true, JSON.stringify(overview.payload));
      } finally {
        await harness.close();
      }
    } finally {
      await removeFixture(base);
    }
  });

  it('preserves legacy requestRejection denial', async () => {
    const base = await mkdtemp(join(tmpdir(), 'ita-routes-'));
    try {
      const storeRoot = join(base, 'store');
      await mkdir(storeRoot, {recursive: true});
      const harness = await startHarness(storeRoot, {connection: {requestRejection: () => 403}});
      try {
        const response = await post(harness.baseUrl, 'overview', {});
        assert.equal(response.status, 403);
      } finally {
        await harness.close();
      }
    } finally {
      await removeFixture(base);
    }
  });

  it('fails closed without a current Peer or legacy requestRejection', async () => {
    const base = await mkdtemp(join(tmpdir(), 'ita-routes-'));
    try {
      const storeRoot = join(base, 'store');
      await mkdir(storeRoot, {recursive: true});
      const harness = await startHarness(storeRoot, {connection: {admit() {}}});
      try {
        const response = await post(harness.baseUrl, 'overview', {});
        assert.equal(response.status, 503);
        assert.equal(response.payload.code, 'host-unavailable');
      } finally {
        await harness.close();
      }
    } finally {
      await removeFixture(base);
    }
  });
});
