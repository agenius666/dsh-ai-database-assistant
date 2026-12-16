/**
 * Draft connection-test service contract.
 *
 * The draft test must use the same normalisation as a save but persist nothing:
 * no source, no status, no credential, no catalog. It may reuse an existing
 * saved credential when the form did not type a new secret.
 *
 * @module test/connection-draft.test
 */
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {createServer as createNetServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve, sep, basename} from 'node:path';
import {describe, it} from 'node:test';

import {createAssistantService} from '../src/services/index.js';
import {ACTIVE_ACTIONS} from '../routes.js';
import {JsonStore} from '../src/store.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});

async function removeFixture(target) {
  const resolved = resolve(target);
  const temporaryRoot = resolve(tmpdir());
  if (!(resolved === temporaryRoot || resolved.startsWith(`${temporaryRoot}${sep}`)) || !basename(resolved).startsWith('ita-dr-')) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

/**
 * Fake runner that records requests and never opens a socket.
 *
 * @returns {object} runner with calls.
 */
function fakeRunner() {
  const calls = [];
  return {
    calls,
    registry: {
      adapterFor() {
        return {id: 'mysql:mysql2', mode: 'native'};
      },
    },
    async probe() {
      return {available: true, executable: 'fake-driver 1.0', enforcement: 'session'};
    },
    async run(connection, request) {
      calls.push({connection, request});
      const sql = String(request.sql ?? '');
      if (/version/iu.test(sql)) {
        return {columns: ['ai_database_assistant_version'], rows: [{ai_database_assistant_version: '8.0.99'}], exitCode: 0};
      }
      return {columns: ['ai_database_assistant_probe'], rows: [{ai_database_assistant_probe: '1'}], exitCode: 0};
    },
  };
}

async function fixture() {
  const storeRoot = await mkdtemp(join(tmpdir(), 'ita-dr-'));
  await mkdir(storeRoot, {recursive: true});
  const runner = fakeRunner();
  const secrets = new Map();
  const credentials = {
    async resolve(ref) {
      return secrets.has(ref) ? {value: secrets.get(ref)} : undefined;
    },
    async set(ref, value) {
      secrets.set(ref, value);
      return {ok: true};
    },
    async unset(ref) {
      secrets.delete(ref);
      return {ok: true};
    },
  };
  // The draft diagnostic always performs a real, unfaked TCP probe before it
  // reaches the runner, so the fixture must own a loopback listener. Using an
  // ephemeral port keeps the test independent of whether the build machine
  // happens to run a local MySQL on 3306 (true on the macOS dev box, false on
  // Windows and on clean CI runners).
  const tcpServer = createNetServer((socket) => socket.destroy());
  tcpServer.listen(0, '127.0.0.1');
  await once(tcpServer, 'listening');
  const port = tcpServer.address().port;
  const service = createAssistantService({
    store: new JsonStore(storeRoot, {logger}),
    runner,
    logger,
    config: {nativeDrivers: {mysql: true, postgres: true, oracle: true}},
  });
  const project = await service.projects.createProject({name: 'draft'});
  const source = {...MYSQL_SOURCE, port};
  return {
    service,
    runner,
    secrets,
    credentials,
    project,
    source,
    cleanup: async () => {
      tcpServer.close();
      await once(tcpServer, 'close').catch(() => {});
      await removeFixture(storeRoot);
    },
  };
}

const MYSQL_SOURCE = Object.freeze({
  name: 'draft-mysql',
  dialect: 'mysql',
  driverMode: 'native',
  host: '127.0.0.1',
  port: 3306,
  user: 'reader',
  database: 'app',
  tlsMode: 'disabled',
});

describe('draft connection test', () => {
  it('persists nothing and never stores the transient password', async () => {
    const {service, runner, secrets, credentials, project, source, cleanup} = await fixture();
    try {
      const result = await service.projects.testDraftSource(project.id, {source}, {
        credentials,
        password: 'transient-password',
      });
      assert.equal(result.ok, true);
      assert.equal(result.checks.find((check) => check.id === 'auth').status, 'pass');
      assert.equal(result.details.serverVersion, '8.0.99');
      assert.equal((await service.projects.listSources(project.id)).length, 0, 'draft must not create a source');
      assert.equal(secrets.size, 0, 'draft must not write a credential');
      assert.equal(runner.calls.length, 2);
      assert.equal(runner.calls.every(({request}) => request.password === 'transient-password'), true);
      assert.equal(runner.calls[0].request.label, 'connection-diagnostic');
      assert.equal(runner.calls[1].request.label, 'connection-diagnostic-version');
    } finally {
      await cleanup();
    }
  });

  it('reuses the saved password reference for an edit without overwriting it', async () => {
    const {service, runner, secrets, credentials, project, source, cleanup} = await fixture();
    try {
      const saved = await service.projects.createDatabaseSource(project.id, {...source, name: 'saved', passwordRef: 'ref_existing'});
      secrets.set('ref_existing', 'saved-password');
      const before = await service.projects.requireSource(project.id, saved.id);
      const result = await service.projects.testDraftSource(project.id, {
        sourceId: saved.id,
        source: {...source, name: 'saved', passwordRef: 'ref_existing'},
      }, {credentials});
      assert.equal(result.ok, true);
      assert.equal(runner.calls.every(({request}) => request.password === 'saved-password'), true);
      const after = await service.projects.requireSource(project.id, saved.id);
      assert.deepEqual(after.status, before.status, 'draft test must not change the stored status');
      assert.equal(after.passwordRef, 'ref_existing');
      assert.equal(secrets.get('ref_existing'), 'saved-password');
    } finally {
      await cleanup();
    }
  });

  it('passes a transient TLS key passphrase to the runner and never persists it', async () => {
    const {service, runner, project, source, cleanup} = await fixture();
    try {
      const result = await service.projects.testDraftSource(project.id, {
        source: {...source, tlsMode: 'disabled'},
      }, {password: 'pw', tlsKeyPassphrase: 'unlock-me'});
      assert.equal(result.ok, true);
      assert.equal(runner.calls.every(({request}) => request.tlsKeyPassphrase === 'unlock-me'), true);
      const stored = await service.projects.listSources(project.id);
      assert.equal(stored.length, 0);
    } finally {
      await cleanup();
    }
  });

  it('reports a failure as a diagnostic instead of throwing', async () => {
    const {service, project, source, cleanup} = await fixture();
    try {
      const badRunner = {
        registry: {adapterFor: () => ({id: 'mysql:mysql2', mode: 'native'})},
        async probe() { return {available: true, executable: 'fake', enforcement: 'session'}; },
        async run() {
          const error = Object.assign(new Error("Access denied for user 'reader' (using password: YES)"), {code: 'ER_ACCESS_DENIED_ERROR'});
          throw error;
        },
      };
      const service2 = createAssistantService({
        store: new JsonStore(await mkdtemp(join(tmpdir(), 'ita-dr2-'))),
        runner: badRunner,
        logger,
        config: {nativeDrivers: {mysql: true}},
      });
      const project2 = await service2.projects.createProject({name: 'bad'});
      const result = await service2.projects.testDraftSource(project2.id, {source}, {password: 'wrong'});
      assert.equal(result.ok, false);
      assert.equal(result.error.category, 'auth');
      assert.equal(result.error.message.includes('wrong'), false);
      assert.equal(result.checks.find((check) => check.id === 'auth').status, 'fail');
      void service;
    } finally {
      await cleanup();
    }
  });
});

describe('route surface', () => {
  it('mounts the draft test, draft fingerprint and TLS/SSH secret routes', () => {
    for (const action of ['source.test-draft', 'source.ssh-host-key-draft', 'source.tls-secret', 'source.ssh-secret']) {
      assert.equal(ACTIVE_ACTIONS.has(action), true, action);
    }
  });
});
