/**
 * SSH private-key authentication: unencrypted, passphrase-protected, wrong
 * passphrase, unreadable key and host-key mismatch.
 *
 * The phase-9/phase-10 acceptance fixtures only exercise password auth, so the
 * private-key half of the tunnel contract is covered here against a real ssh2
 * server: the tunnel must authenticate with the user's key, must accept an
 * encrypted key only with the right passphrase, and must fail closed on a
 * missing/unreadable key or an unexpected host key.
 *
 * @module test/ssh-private-key-auth.test
 */
import assert from 'node:assert/strict';
import {createCipheriv, createHash, generateKeyPairSync, randomBytes} from 'node:crypto';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer as createNetServer, connect as netConnect} from 'node:net';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, it} from 'node:test';

import ssh2 from 'ssh2';

import {openSshTunnel, sshHostFingerprint} from '../src/db/ssh-tunnel.js';
import {AssistantError} from '../src/core/errors.js';
import {createAssistantService} from '../src/services/index.js';
import {JsonStore} from '../src/store.js';

const {Server, utils} = ssh2;
const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});

/**
 * Remove a fixture directory only when it is one of our own temp roots.
 *
 * @param {string} target directory.
 * @returns {Promise<void>} resolves after removal.
 */
async function removeFixture(target) {
  const resolved = join(target);
  const temporaryRoot = join(tmpdir());
  if (!resolved.startsWith(temporaryRoot) || !resolved.includes('ita-sshkey-')) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

/**
 * Encrypt one PKCS#1 RSA private key as a traditional (`RSA PRIVATE KEY`) PEM.
 *
 * This is the envelope the `openssl rsa -aes256 -traditional` CLI would write
 * (`Proc-Type: 4,ENCRYPTED` plus `DEK-Info: AES-256-CBC,<hex IV>`), produced
 * with node:crypto so the suite does not depend on an installed OpenSSL. The
 * key derivation follows PEM/RFC 1423: EVP_BytesToKey with MD5, using the first
 * 8 IV bytes as salt, chained until the 32-byte AES-256 key is filled.
 *
 * @param {Buffer} der PKCS#1 DER bytes.
 * @param {string} passphrase passphrase.
 * @returns {string} encrypted traditional PEM.
 */
function encryptPkcs1Pem(der, passphrase) {
  const iv = randomBytes(16);
  const salt = iv.subarray(0, 8);
  const password = Buffer.from(passphrase, 'utf8');
  const chunks = [];
  let digest = Buffer.alloc(0);
  for (let total = 0; total < 32; total += digest.length) {
    digest = createHash('md5').update(digest).update(password).update(salt).digest();
    chunks.push(digest);
  }
  const cipher = createCipheriv('aes-256-cbc', Buffer.concat(chunks).subarray(0, 32), iv);
  const encrypted = Buffer.concat([cipher.update(der), cipher.final()]);
  const body = encrypted.toString('base64').match(/.{1,64}/gu).join('\n');
  return [
    '-----BEGIN RSA PRIVATE KEY-----',
    'Proc-Type: 4,ENCRYPTED',
    `DEK-Info: AES-256-CBC,${iv.toString('hex').toUpperCase()}`,
    '',
    body,
    '-----END RSA PRIVATE KEY-----',
    '',
  ].join('\n');
}

/**
 * Build the client key pair used by the tests.
 *
 * @param {string} dir fixture directory.
 * @returns {Promise<{plainPath: string, encryptedPath: string, authorizedBlob: Buffer, passphrase: string, otherPath: string}>} keys.
 */
async function makeKeys(dir) {
  const {privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
  const plainPem = privateKey.export({type: 'pkcs1', format: 'pem'});
  const plainPath = join(dir, 'id_test');
  await writeFile(plainPath, plainPem, {mode: 0o600});
  // A second key that the server does not authorise.
  const {privateKey: other} = generateKeyPairSync('rsa', {modulusLength: 2048});
  const otherPath = join(dir, 'id_other');
  await writeFile(otherPath, other.export({type: 'pkcs1', format: 'pem'}), {mode: 0o600});
  const parsed = utils.parseKey(plainPem);
  assert.ok(!(parsed instanceof Error), '测试私钥必须可被 ssh2 解析');
  const passphrase = 'p13-passphrase';
  const encryptedPath = join(dir, 'id_test_encrypted');
  const encryptedPem = encryptPkcs1Pem(privateKey.export({type: 'pkcs1', format: 'der'}), passphrase);
  await writeFile(encryptedPath, encryptedPem, {mode: 0o600});
  // Keep the fixture honest: ssh2 must decrypt the traditional PEM with the
  // right passphrase and reject the wrong one (the tunnel test below relies on
  // exactly this "bad passphrase" behavior).
  assert.ok(!(utils.parseKey(encryptedPem, passphrase) instanceof Error), '加密私钥必须能用正确口令被 ssh2 解析');
  assert.ok(utils.parseKey(encryptedPem, 'wrong-passphrase') instanceof Error, '错误口令必须被 ssh2 拒绝');
  return {plainPath, encryptedPath, authorizedBlob: parsed.getPublicSSH(), passphrase, otherPath};
}

/**
 * Start a real ssh2 server that accepts one public key and forwards to loopback.
 *
 * @param {Buffer} authorizedBlob SSH wire-format public key blob.
 * @returns {Promise<object>} server fixture.
 */
async function startAuthServer(authorizedBlob) {
  const {privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
  const hostKey = privateKey.export({type: 'pkcs1', format: 'pem'});
  const fingerprint = sshHostFingerprint(utils.parseKey(hostKey).getPublicSSH());
  const outcomes = [];
  const server = new Server({hostKeys: [hostKey]}, (client) => {
    client.on('error', () => {});
    client.on('authentication', (ctx) => {
      if (ctx.method !== 'publickey') return ctx.reject(['publickey']);
      const matches = ctx.key.algo === 'ssh-rsa' && Buffer.from(ctx.key.data).equals(authorizedBlob);
      if (!matches) {
        outcomes.push('rejected-key');
        return ctx.reject(['publickey']);
      }
      // A public-key request without a signature only asks whether the key is
      // acceptable (the client then re-sends it signed), so count the real
      // authentication once, on the signed request.
      if (ctx.signature !== undefined) outcomes.push('accepted-key');
      return ctx.accept();
    });
    client.on('ready', () => {
      client.on('tcpip', (accept, reject, info) => {
        if (info.destIP !== '127.0.0.1' && info.destIP !== 'localhost') {
          reject();
          return;
        }
        const upstream = netConnect({host: '127.0.0.1', port: info.destPort});
        const downstream = accept();
        upstream.on('error', () => { downstream.destroy(); reject(); });
        downstream.on('error', () => upstream.destroy());
        upstream.pipe(downstream).pipe(upstream);
      });
    });
  });
  server.on('error', () => {});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: server.address().port,
    fingerprint,
    outcomes,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/**
 * Start a loopback echo server used as the tunnel's remote database target.
 *
 * @returns {Promise<object>} echo fixture.
 */
async function startEcho() {
  const sockets = new Set();
  const server = createNetServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    socket.on('data', (chunk) => socket.write(chunk));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: server.address().port,
    close: () => new Promise((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    }),
  };
}

/**
 * Build a connection object that tunnels to the echo server.
 *
 * @param {object} server SSH server fixture.
 * @param {object} echo echo fixture.
 * @param {object} overrides connection overrides.
 * @returns {object} connection.
 */
function connection(server, echo, overrides = {}) {
  return {
    dialect: 'mysql',
    host: '127.0.0.1',
    port: echo.port,
    sshTunnel: true,
    sshHost: '127.0.0.1',
    sshPort: server.port,
    sshUser: 'tester',
    sshAuthMode: 'privateKey',
    sshPrivateKeyPath: overrides.sshPrivateKeyPath,
    sshHostFingerprint: server.fingerprint,
    sshRemoteHost: '127.0.0.1',
    sshRemotePort: echo.port,
    ...overrides,
  };
}

describe('SSH private-key authentication', () => {
  it('opens a tunnel with an unencrypted key and forwards data', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ita-sshkey-'));
    const echo = await startEcho();
    let server = null;
    try {
      const keys = await makeKeys(dir);
      server = await startAuthServer(keys.authorizedBlob);
      const tunnel = await openSshTunnel(connection(server, echo, {sshPrivateKeyPath: keys.plainPath}), {});
      try {
        const socket = netConnect({host: tunnel.localHost, port: tunnel.localPort});
        await once(socket, 'connect');
        socket.write('ping');
        const [data] = await once(socket, 'data');
        assert.equal(String(data), 'ping');
        socket.destroy();
      } finally {
        await tunnel.close();
      }
      assert.deepEqual(server.outcomes, ['accepted-key']);
    } finally {
      // Setup can fail before `server` exists (for example key generation); the
      // echo listener must still be closed or the test process never exits.
      await server?.close();
      await echo.close();
      await removeFixture(dir);
    }
  });

  it('accepts an encrypted key only with the correct passphrase', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ita-sshkey-'));
    const echo = await startEcho();
    let server = null;
    try {
      const keys = await makeKeys(dir);
      server = await startAuthServer(keys.authorizedBlob);
      const tunnel = await openSshTunnel(connection(server, echo, {sshPrivateKeyPath: keys.encryptedPath}), {
        sshPrivateKeyPassphrase: keys.passphrase,
      });
      await tunnel.close();
      assert.deepEqual(server.outcomes, ['accepted-key']);

      const before = server.outcomes.length;
      await assert.rejects(
        openSshTunnel(connection(server, echo, {sshPrivateKeyPath: keys.encryptedPath}), {sshPrivateKeyPassphrase: 'wrong-passphrase'}),
        (error) => {
          assert.equal(error.name, 'SshTunnelError');
          assert.match(String(error.message), /口令|passphrase|解密|decrypt/iu);
          return true;
        },
      );
      assert.equal(server.outcomes.length, before, '错误口令不得进入认证阶段');
    } finally {
      // Setup can fail before `server` exists (for example key generation); the
      // echo listener must still be closed or the test process never exits.
      await server?.close();
      await echo.close();
      await removeFixture(dir);
    }
  });

  it('fails closed on a missing or unreadable key file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ita-sshkey-'));
    const echo = await startEcho();
    let server = null;
    try {
      const keys = await makeKeys(dir);
      server = await startAuthServer(keys.authorizedBlob);
      await assert.rejects(
        openSshTunnel(connection(server, echo, {sshPrivateKeyPath: join(dir, 'does-not-exist')}), {}),
        (error) => {
          assert.equal(error.code, 'SSH_KEY_UNREADABLE');
          assert.match(String(error.message), /无法读取 SSH 私钥/iu);
          return true;
        },
      );
      await assert.rejects(
        openSshTunnel(connection(server, echo, {sshPrivateKeyPath: dir}), {}),
        (error) => error.code === 'SSH_KEY_UNREADABLE',
      );
      await assert.rejects(
        openSshTunnel(connection(server, echo, {sshPrivateKeyPath: keys.otherPath}), {}),
        (error) => {
          assert.match(String(error.code), /SSH_AUTH_FAILED|SSH_KEY_UNREADABLE/u);
          return true;
        },
      );
      assert.equal(server.outcomes.includes('accepted-key'), false, '未授权密钥不得通过认证');
    } finally {
      // Setup can fail before `server` exists (for example key generation); the
      // echo listener must still be closed or the test process never exits.
      await server?.close();
      await echo.close();
      await removeFixture(dir);
    }
  });

  it('refuses a changed host key even with a valid private key', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ita-sshkey-'));
    const echo = await startEcho();
    let server = null;
    try {
      const keys = await makeKeys(dir);
      server = await startAuthServer(keys.authorizedBlob);
      await assert.rejects(
        openSshTunnel(connection(server, echo, {
          sshPrivateKeyPath: keys.plainPath,
          sshHostFingerprint: `SHA256:${Buffer.alloc(32, 7).toString('base64')}`,
        }), {}),
        (error) => {
          assert.equal(error.code, 'SSH_HOST_KEY_MISMATCH');
          return true;
        },
      );
    } finally {
      // Setup can fail before `server` exists (for example key generation); the
      // echo listener must still be closed or the test process never exits.
      await server?.close();
      await echo.close();
      await removeFixture(dir);
    }
  });
});

describe('SSH private-key passphrase persistence', () => {
  it('keeps the passphrase reference across a service restart and never stores the secret', async () => {
    const storeRoot = await mkdtemp(join(tmpdir(), 'ita-sshkey-'));
    const dir = join(storeRoot, 'keys');
    await mkdir(dir, {recursive: true});
    const keyPath = join(dir, 'id_rsa');
    await writeFile(keyPath, '-----BEGIN RSA PRIVATE KEY-----\nfixture\n-----END RSA PRIVATE KEY-----\n', {mode: 0o600});
    const secrets = new Map();
    const credentials = {
      async resolve(ref) { return secrets.has(ref) ? {value: secrets.get(ref)} : undefined; },
      async set(ref, value) { secrets.set(ref, value); },
      async unset(ref) { secrets.delete(ref); },
    };
    const service = createAssistantService({
      store: new JsonStore(storeRoot, {logger}),
      logger,
      config: {nativeDrivers: {mysql: true}},
    });
    try {
      const project = await service.projects.createProject({name: 'key'});
      const saved = await service.projects.saveSshSource(project.id, {
        patch: {
          name: 'key-ssh', dialect: 'mysql', driverMode: 'native', host: '10.0.0.9', port: 3306,
          user: 'reader', database: 'app', tlsMode: 'disabled',
          sshTunnel: true, sshHost: 'jump.example.com', sshPort: 22, sshUser: 'ops',
          sshAuthMode: 'privateKey', sshPrivateKeyPath: keyPath,
        },
        sshPrivateKeyPassphrase: 'key-passphrase',
      }, {credentials});
      const stored = await service.projects.requireSource(project.id, saved.id);
      assert.equal(typeof stored.sshPrivateKeyPassphraseRef, 'string');
      assert.equal(secrets.get(stored.sshPrivateKeyPassphraseRef), 'key-passphrase');
      assert.equal(JSON.stringify(stored).includes('key-passphrase'), false, 'sources.json 不得出现口令');

      // A fresh service instance represents a full DSH restart.
      const restarted = createAssistantService({
        store: new JsonStore(storeRoot, {logger}),
        logger,
        config: {nativeDrivers: {mysql: true}},
      });
      const after = await restarted.projects.requireSource(project.id, saved.id);
      assert.equal(after.sshPrivateKeyPath, keyPath);
      assert.equal(after.sshPrivateKeyPassphraseRef, stored.sshPrivateKeyPassphraseRef);
      const resolved = await credentials.resolve(after.sshPrivateKeyPassphraseRef);
      assert.equal(resolved.value, 'key-passphrase');
    } finally {
      await removeFixture(storeRoot);
    }
  });
});
