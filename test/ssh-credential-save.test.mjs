/**
 * SSH credential save: route surface, transaction, rollback and secret hygiene.
 *
 * The saved source and the DSH credential live in two stores. These tests drive
 * the real HTTP routes against a real JSON store and a fake credential provider
 * so every failure point between the two writes is exercised: the contract is
 * that a failed SSH save never leaves a plain source that looks saved, never
 * leaves an orphan credential, and never overwrites the password of a working
 * connection without restoring it.
 *
 * @module test/ssh-credential-save.test
 */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {basename, join, resolve, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {describe, it} from 'node:test';

import {ACTIVE_ACTIONS, ROUTE_PREFIX, apply as applyRoutes} from '../routes.js';
import {AssistantError, ERROR_CODES} from '../src/core/errors.js';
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
  if (!(resolved === temporaryRoot || resolved.startsWith(`${temporaryRoot}${sep}`)) || !basename(resolved).startsWith('ita-ssh-')) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

/** A password-authenticated SSH connection; no secret is ever part of it. */
const SSH_SOURCE = Object.freeze({
  name: 'ssh-mysql',
  dialect: 'mysql',
  driverMode: 'native',
  host: '10.0.0.5',
  port: 3306,
  user: 'reader',
  database: 'app',
  tlsMode: 'disabled',
  sshTunnel: true,
  sshHost: 'jump.example.com',
  sshPort: 22,
  sshUser: 'ops',
  sshAuthMode: 'password',
  sshRemoteHost: '10.0.0.5',
  sshRemotePort: 3306,
});

/**
 * Mount the routes on a real HTTP server with a fake Cordis context and a
 * credential provider backed by a Map.
 *
 * @param {{withCredentials?: boolean}} [options] harness options.
 * @returns {Promise<object>} harness.
 */
async function fixture(options = {}) {
  const storeRoot = await mkdtemp(join(tmpdir(), 'ita-ssh-'));
  await mkdir(storeRoot, {recursive: true});
  const secrets = new Map();
  const writes = [];
  const credentials = {
    async resolve(ref) {
      return secrets.has(ref) ? {value: secrets.get(ref)} : undefined;
    },
    async set(ref, value) {
      writes.push(['set', ref, value]);
      secrets.set(ref, value);
    },
    async unset(ref) {
      writes.push(['unset', ref]);
      secrets.delete(ref);
    },
  };
  const reachableCredentials = options.withCredentials === false ? undefined : credentials;
  const service = createAssistantService({
    store: new JsonStore(storeRoot, {logger}),
    logger,
    config: {nativeDrivers: {mysql: true, postgres: true, oracle: true}},
  });
  const handlers = new Map();
  const ctx = {
    logger,
    get(name) {
      if (name === 'aiDatabaseAssistant') return service;
      if (name === 'connection') return {requestRejection: () => undefined};
      if (name === 'credentials') return reachableCredentials;
      return undefined;
    },
    effect(factory) {
      return factory();
    },
    webServer: {
      register({path, handler}) {
        handlers.set(path, handler);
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
    handler(req, res).catch((error) => {
      res.statusCode = 500;
      res.end(String(error));
    });
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const {port} = server.address();
  const baseUrl = `http://127.0.0.1:${port}${ROUTE_PREFIX}`;
  /**
   * POST one action and return the decoded envelope.
   *
   * @param {string} action route action.
   * @param {object} body JSON body.
   * @returns {Promise<{ok: boolean, result?: object, code?: string, message?: string}>} envelope.
   */
  const post = async (action, body) => {
    const response = await fetch(`${baseUrl}/${action}`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(body),
    });
    const text = await response.text();
    return JSON.parse(text);
  };
  const project = await service.projects.createProject({name: 'ssh'});
  const readSources = async (projectId) => JSON.parse(await readFile(
    join(storeRoot, 'projects', projectId ?? project.id, 'sources.json'),
    'utf8',
  )).sources ?? [];
  return {
    service,
    secrets,
    writes,
    credentials,
    project,
    post,
    baseUrl,
    storeRoot,
    readSources,
    cleanup: async () => {
      await new Promise((closed) => server.close(closed));
      await removeFixture(storeRoot);
    },
  };
}

describe('SSH credential route surface', () => {
  it('mounts source.save-ssh and source.ssh-secret', () => {
    for (const action of ['source.save-ssh', 'source.ssh-secret', 'source.test-draft']) {
      assert.equal(ACTIVE_ACTIONS.has(action), true, action);
    }
  });
});

describe('source.save-ssh transaction', () => {
  it('creates an SSH connection and stores the password as a credential', async () => {
    const f = await fixture();
    try {
      const response = await f.post('source.save-ssh', {projectId: f.project.id, patch: SSH_SOURCE, sshPassword: 'pw-create-1'});
      assert.equal(response.ok, true, JSON.stringify(response));
      assert.equal(response.result.created, true);
      assert.equal(response.result.source.sshTunnel, true);
      assert.equal(typeof response.result.source.sshPasswordRef, 'string');
      assert.equal(f.secrets.get(response.result.source.sshPasswordRef), 'pw-create-1');
      assert.equal(JSON.stringify(response).includes('pw-create-1'), false, '响应不得回显明文密码');
      const [stored] = await f.readSources();
      assert.equal(stored.sshTunnel, true);
      assert.equal(stored.sshHost, 'jump.example.com');
      assert.equal(JSON.stringify(stored).includes('pw-create-1'), false, 'sources.json 不得出现明文密码');
      assert.equal(JSON.stringify(stored).includes('sshPassword"'), false, 'sources.json 不得出现明文 SSH 密码字段');
    } finally {
      await f.cleanup();
    }
  });

  it('rolls the new connection and its credential back when the final update fails', async () => {
    const f = await fixture();
    const original = f.service.projects.updateSource;
    f.service.projects.updateSource = async () => {
      throw new AssistantError(ERROR_CODES.internal, 'injected update failure');
    };
    try {
      const response = await f.post('source.save-ssh', {projectId: f.project.id, patch: SSH_SOURCE, sshPassword: 'pw-rollback'});
      assert.equal(response.ok, false);
      assert.equal(response.message.includes('injected update failure'), true, response.message);
      assert.deepEqual(await f.service.projects.listSources(f.project.id), [], '失败的保存不得留下临时连接');
      assert.equal(f.secrets.size, 0, '失败的保存不得留下孤立凭据');
      assert.equal(f.writes.some(([kind]) => kind === 'unset'), true, '回滚必须删除本次写入的凭据');
    } finally {
      f.service.projects.updateSource = original;
      await f.cleanup();
    }
  });

  it('creates nothing when the credential write itself fails', async () => {
    const f = await fixture();
    const original = f.credentials.set;
    f.credentials.set = async () => {
      throw new Error('credential store offline: pw-should-not-leak');
    };
    try {
      const response = await f.post('source.save-ssh', {projectId: f.project.id, patch: SSH_SOURCE, sshPassword: 'pw-should-not-leak'});
      assert.equal(response.ok, false);
      assert.equal(response.message.includes('pw-should-not-leak'), false, '凭据写入失败不得回显密码');
      assert.deepEqual(await f.service.projects.listSources(f.project.id), []);
      assert.equal(f.secrets.size, 0);
    } finally {
      f.credentials.set = original;
      await f.cleanup();
    }
  });

  it('edits an SSH connection and replaces only its password', async () => {
    const f = await fixture();
    try {
      const created = await f.post('source.save-ssh', {projectId: f.project.id, patch: SSH_SOURCE, sshPassword: 'pw-old'});
      assert.equal(created.ok, true, JSON.stringify(created));
      const sourceId = created.result.id;
      const saved = await f.post('source.save-ssh', {
        projectId: f.project.id,
        sourceId,
        patch: {...SSH_SOURCE, sshUser: 'ops2'},
        sshPassword: 'pw-new',
      });
      assert.equal(saved.ok, true, JSON.stringify(saved));
      assert.equal(saved.result.created, false);
      const stored = (await f.readSources()).find((entry) => entry.id === sourceId);
      assert.equal(stored.sshUser, 'ops2');
      assert.equal(f.secrets.get(stored.sshPasswordRef), 'pw-new');
      assert.equal(f.secrets.size, 1, '编辑只保留当前凭据，不得累积');
    } finally {
      await f.cleanup();
    }
  });

  it('restores the previous password when an edit fails after the credential write', async () => {
    const f = await fixture();
    try {
      const created = await f.post('source.save-ssh', {projectId: f.project.id, patch: SSH_SOURCE, sshPassword: 'pw-stable'});
      const sourceId = created.result.id;
      const original = f.service.projects.updateSource;
      f.service.projects.updateSource = async () => {
        throw new AssistantError(ERROR_CODES.invalidInput, 'injected edit failure');
      };
      const failed = await f.post('source.save-ssh', {
        projectId: f.project.id,
        sourceId,
        patch: {...SSH_SOURCE, sshUser: 'broken'},
        sshPassword: 'pw-typo',
      }).finally(() => {
        f.service.projects.updateSource = original;
      });
      assert.equal(failed.ok, false);
      const stored = (await f.readSources()).find((entry) => entry.id === sourceId);
      assert.equal(stored.sshUser, 'ops', '失败的编辑必须保留原配置');
      assert.equal(f.secrets.get(stored.sshPasswordRef), 'pw-stable', '失败的编辑必须恢复原密码');
      assert.equal([...f.secrets.values()].includes('pw-typo'), false, '失败的编辑不得留下新密码');
    } finally {
      await f.cleanup();
    }
  });

  it('stores and rolls back an encrypted private-key passphrase', async () => {
    const f = await fixture();
    try {
      const keyPath = join(f.storeRoot, 'id_ed25519');
      await writeFile(keyPath, '-----BEGIN OPENSSH PRIVATE KEY-----\nnot-a-real-key\n-----END OPENSSH PRIVATE KEY-----\n');
      const patch = {...SSH_SOURCE, name: 'key', sshAuthMode: 'privateKey', sshPrivateKeyPath: keyPath};
      const created = await f.post('source.save-ssh', {projectId: f.project.id, patch, sshPrivateKeyPassphrase: 'pass-original'});
      assert.equal(created.ok, true, JSON.stringify(created));
      const sourceId = created.result.id;
      const stored = (await f.readSources()).find((entry) => entry.id === sourceId);
      assert.equal(typeof stored.sshPrivateKeyPassphraseRef, 'string');
      assert.equal(f.secrets.get(stored.sshPrivateKeyPassphraseRef), 'pass-original');
      assert.equal(JSON.stringify(stored).includes('pass-original'), false);

      const original = f.service.projects.updateSource;
      f.service.projects.updateSource = async () => {
        throw new AssistantError(ERROR_CODES.internal, 'injected update failure');
      };
      const failed = await f.post('source.save-ssh', {
        projectId: f.project.id,
        sourceId,
        patch: {...patch, sshUser: 'broken'},
        sshPrivateKeyPassphrase: 'pass-typo',
      }).finally(() => {
        f.service.projects.updateSource = original;
      });
      assert.equal(failed.ok, false);
      assert.equal(f.secrets.get(stored.sshPrivateKeyPassphraseRef), 'pass-original', '失败的口令更新必须恢复原口令');
      assert.equal([...f.secrets.values()].includes('pass-typo'), false);
    } finally {
      await f.cleanup();
    }
  });

  it('rejects a source id from another project without writing', async () => {
    const f = await fixture();
    try {
      const created = await f.post('source.save-ssh', {projectId: f.project.id, patch: SSH_SOURCE, sshPassword: 'pw-owned'});
      const sourceId = created.result.id;
      const other = await f.service.projects.createProject({name: 'other'});
      const before = [...f.secrets.entries()];
      const response = await f.post('source.save-ssh', {
        projectId: other.id,
        sourceId,
        patch: {...SSH_SOURCE, name: 'stolen', sshUser: 'attacker'},
        sshPassword: 'pw-cross',
      });
      assert.equal(response.ok, false);
      assert.equal(response.code, 'not-found');
      assert.deepEqual([...f.secrets.entries()], before, '跨项目写入不得触碰凭据');
      const stored = (await f.readSources()).find((entry) => entry.id === sourceId);
      assert.equal(stored.sshUser, 'ops');
    } finally {
      await f.cleanup();
    }
  });

  it('rejects SQLite, plaintext secrets and a disabled tunnel', async () => {
    const f = await fixture();
    try {
      const sqlite = await f.post('source.save-ssh', {
        projectId: f.project.id,
        patch: {name: 'file', dialect: 'sqlite', file: join(f.storeRoot, 'x.db'), driverMode: 'native'},
        sshPassword: 'pw',
      });
      assert.equal(sqlite.ok, false);
      assert.equal(sqlite.code, 'invalid-input');

      const plaintext = await f.post('source.save-ssh', {
        projectId: f.project.id,
        patch: {...SSH_SOURCE, sshPassword: 'literal'},
        sshPassword: 'pw',
      });
      assert.equal(plaintext.ok, false);
      assert.equal(plaintext.code, 'invalid-input');

      const disabled = await f.post('source.save-ssh', {
        projectId: f.project.id,
        patch: {...SSH_SOURCE, sshTunnel: false},
        sshPassword: 'pw',
      });
      assert.equal(disabled.ok, false);
      assert.equal(disabled.code, 'invalid-input');
      assert.deepEqual(await f.service.projects.listSources(f.project.id), []);
      assert.equal(f.secrets.size, 0);
    } finally {
      await f.cleanup();
    }
  });

  it('falls back to a normal save when no new secret is typed', async () => {
    const f = await fixture();
    try {
      const response = await f.post('source.save-ssh', {projectId: f.project.id, patch: SSH_SOURCE});
      assert.equal(response.ok, false, '没有密码引用的密码认证必须在保存时被拒绝');
      const plain = await f.post('source.save-ssh', {
        projectId: f.project.id,
        patch: {...SSH_SOURCE, name: 'plain', sshTunnel: false},
      });
      assert.equal(plain.ok, true, JSON.stringify(plain));
      assert.equal(plain.result.created, true);
      assert.equal(f.secrets.size, 0);
    } finally {
      await f.cleanup();
    }
  });

  it('fails closed when the credential service is unavailable', async () => {
    const f = await fixture({withCredentials: false});
    try {
      const response = await f.post('source.save-ssh', {projectId: f.project.id, patch: SSH_SOURCE, sshPassword: 'pw'});
      assert.equal(response.ok, false);
      assert.equal(response.code, 'internal');
      assert.deepEqual(await f.service.projects.listSources(f.project.id), []);
    } finally {
      await f.cleanup();
    }
  });
});

describe('source.ssh-secret', () => {
  it('stores the secret, sets the reference and never returns the value', async () => {
    const f = await fixture();
    try {
      const created = await f.post('source.create', {
        projectId: f.project.id,
        source: {...SSH_SOURCE, name: 'secret-only', sshTunnel: false},
      });
      assert.equal(created.ok, true, JSON.stringify(created));
      const sourceId = created.result.id;
      const response = await f.post('source.ssh-secret', {projectId: f.project.id, sourceId, kind: 'password', value: 'pw-secret'});
      assert.equal(response.ok, true, JSON.stringify(response));
      assert.equal(typeof response.result.ref, 'string');
      assert.equal(f.secrets.get(response.result.ref), 'pw-secret');
      assert.equal(JSON.stringify(response).includes('pw-secret'), false);
      const stored = (await f.readSources()).find((entry) => entry.id === sourceId);
      assert.equal(stored.sshPasswordRef, response.result.ref);
    } finally {
      await f.cleanup();
    }
  });

  it('restores the previous secret when its own field update fails', async () => {
    const f = await fixture();
    try {
      const created = await f.post('source.ssh-secret', {
        projectId: f.project.id,
        sourceId: (await f.post('source.create', {
          projectId: f.project.id,
          source: {...SSH_SOURCE, name: 'restore', sshTunnel: false},
        })).result.id,
        kind: 'password',
        value: 'pw-original',
      });
      assert.equal(created.ok, true, JSON.stringify(created));
      f.secrets.set(created.result.ref, 'pw-original');
      const original = f.service.projects.updateSource;
      f.service.projects.updateSource = async () => {
        throw new AssistantError(ERROR_CODES.internal, 'injected field failure');
      };
      const failed = await f.post('source.ssh-secret', {
        projectId: f.project.id,
        sourceId: (await f.readSources())[0].id,
        kind: 'password',
        value: 'pw-replacement',
      }).finally(() => {
        f.service.projects.updateSource = original;
      });
      assert.equal(failed.ok, false);
      assert.equal(f.secrets.get(created.result.ref), 'pw-original', '字段更新失败必须恢复原密码');
    } finally {
      await f.cleanup();
    }
  });

  it('rejects an unsupported kind, SQLite and a cross-project source', async () => {
    const f = await fixture();
    try {
      const sqliteFile = join(f.storeRoot, 'data.db');
      await writeFile(sqliteFile, 'x');
      // The SSH guard is dialect-based, so the SQLite fixture deliberately uses
      // the CLI transport: the built-in driver requires a Node runtime that
      // provides node:sqlite's setAuthorizer (Node 24+), which would turn this
      // test into a runtime-version check instead of an SSH check.
      const sqliteSource = await f.service.projects.createDatabaseSource(f.project.id, {
        name: 'sqlite', dialect: 'sqlite', driverMode: 'cli', file: sqliteFile,
      });
      const kind = await f.post('source.ssh-secret', {projectId: f.project.id, sourceId: sqliteSource.id, kind: 'token', value: 'x'});
      assert.equal(kind.ok, false);
      const sqlite = await f.post('source.ssh-secret', {projectId: f.project.id, sourceId: sqliteSource.id, kind: 'password', value: 'x'});
      assert.equal(sqlite.ok, false);
      assert.equal(f.secrets.size, 0);

      const mysql = await f.service.projects.createDatabaseSource(f.project.id, {...SSH_SOURCE, name: 'mysql', sshTunnel: false});
      const other = await f.service.projects.createProject({name: 'other'});
      const cross = await f.post('source.ssh-secret', {projectId: other.id, sourceId: mysql.id, kind: 'password', value: 'x'});
      assert.equal(cross.ok, false);
      assert.equal(cross.code, 'not-found');
      assert.equal(f.secrets.size, 0);
    } finally {
      await f.cleanup();
    }
  });
});

describe('source.password and source.tls-secret rollback', () => {
  const PLAIN_SOURCE = Object.freeze({...SSH_SOURCE, name: 'plain-mysql', sshTunnel: false});

  it('restores the previous database password when the reference update fails', async () => {
    const f = await fixture();
    try {
      const created = await f.post('source.create', {projectId: f.project.id, source: PLAIN_SOURCE});
      assert.equal(created.ok, true, JSON.stringify(created));
      const sourceId = created.result.id;
      const saved = await f.post('source.password', {projectId: f.project.id, sourceId, password: 'pw-original'});
      assert.equal(saved.ok, true, JSON.stringify(saved));
      const ref = saved.result.passwordRef;
      assert.equal(f.secrets.get(ref), 'pw-original');

      const original = f.service.projects.updateSource;
      f.service.projects.updateSource = async () => {
        throw new AssistantError(ERROR_CODES.internal, 'injected password reference failure');
      };
      const failed = await f.post('source.password', {projectId: f.project.id, sourceId, password: 'pw-replacement'}).finally(() => {
        f.service.projects.updateSource = original;
      });
      assert.equal(failed.ok, false);
      assert.equal(failed.message.includes('injected password reference failure'), true, failed.message);
      assert.equal(f.secrets.get(ref), 'pw-original', '字段更新失败必须恢复原密码');
      assert.equal([...f.secrets.values()].includes('pw-replacement'), false, '失败的更新不得留下新密码');
      const stored = (await f.readSources()).find((entry) => entry.id === sourceId);
      assert.equal(stored.passwordRef, ref, '失败的更新不得改动已保存的引用');
    } finally {
      await f.cleanup();
    }
  });

  it('removes a first-time database password when no reference was saved', async () => {
    const f = await fixture();
    try {
      const created = await f.post('source.create', {projectId: f.project.id, source: PLAIN_SOURCE});
      const sourceId = created.result.id;
      const original = f.service.projects.updateSource;
      f.service.projects.updateSource = async () => {
        throw new AssistantError(ERROR_CODES.internal, 'injected password reference failure');
      };
      const failed = await f.post('source.password', {projectId: f.project.id, sourceId, password: 'pw-orphan'}).finally(() => {
        f.service.projects.updateSource = original;
      });
      assert.equal(failed.ok, false);
      assert.equal(f.secrets.size, 0, '失败的首存不得留下孤立密码凭据');
      const stored = (await f.readSources()).find((entry) => entry.id === sourceId);
      assert.equal(stored.passwordRef, undefined);
    } finally {
      await f.cleanup();
    }
  });

  it('restores the previous TLS key passphrase when the reference update fails', async () => {
    const f = await fixture();
    try {
      const created = await f.post('source.create', {projectId: f.project.id, source: PLAIN_SOURCE});
      const sourceId = created.result.id;
      const saved = await f.post('source.tls-secret', {projectId: f.project.id, sourceId, value: 'tls-original'});
      assert.equal(saved.ok, true, JSON.stringify(saved));
      const ref = saved.result.tlsKeyPassphraseRef;
      assert.equal(f.secrets.get(ref), 'tls-original');

      const original = f.service.projects.updateSource;
      f.service.projects.updateSource = async () => {
        throw new AssistantError(ERROR_CODES.internal, 'injected tls reference failure');
      };
      const failed = await f.post('source.tls-secret', {projectId: f.project.id, sourceId, value: 'tls-replacement'}).finally(() => {
        f.service.projects.updateSource = original;
      });
      assert.equal(failed.ok, false);
      assert.equal(f.secrets.get(ref), 'tls-original', '字段更新失败必须恢复原口令');
      assert.equal([...f.secrets.values()].includes('tls-replacement'), false, '失败的更新不得留下新口令');
    } finally {
      await f.cleanup();
    }
  });
});
