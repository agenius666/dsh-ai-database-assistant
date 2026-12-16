/**
 * Phase-9 connection tests: SSH tunnel lifecycle, host-key trust, credential
 * resolution, TLS/SSH identity rules, persistence and SQL Server TLS mapping.
 *
 * The SSH server here is a real `ssh2` protocol server with a real forwarded
 * TCP channel; no production database or external host is touched. Real
 * database runs are performed separately by the phase-7 acceptance scripts.
 *
 * @module test/phase9-connections.test
 */
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {once} from 'node:events';
import {createServer as createNetServer, connect as netConnect} from 'node:net';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, it} from 'node:test';

import ssh2 from 'ssh2';

const {Server, utils} = ssh2;

import {
  SshTunnelError,
  assertSshTlsCombination,
  normalizeSshConfig,
  openSshTunnel,
  probeSshHostKey,
  sshHostFingerprint,
} from '../src/db/ssh-tunnel.js';
import {ReadOnlyRunner, connectionTlsMode} from '../src/db/read.js';
import {buildSqlServerTls, sqlserverTlsMode} from '../src/db/sqlserver-tls.js';
import {buildTemplate} from '../src/db/dialects.js';
import {createAssistantService} from '../src/services/index.js';
import {JsonStore} from '../src/store.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});
const DEFAULTS = Object.freeze({timeoutMs: 30_000, maxRows: 200, maxBytes: 8 * 1024 * 1024, graceMs: 5_000});

/**
 * Start a real SSH server plus a TCP echo target, both on localhost.
 *
 * @param {{password?: string, acceptKeyAuth?: boolean}} [options] options.
 * @returns {Promise<{port: number, fingerprint: string, echoPort: number, connections: () => number, close: () => Promise<void>}>} fixture.
 */
async function startSshFixture(options = {}) {
  const {privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
  const hostKey = privateKey.export({type: 'pkcs1', format: 'pem'});
  const publicKey = utils.parseKey(hostKey).getPublicSSH();
  const fingerprint = sshHostFingerprint(publicKey);
  const password = options.password ?? 'ssh-secret';
  let connections = 0;
  let authenticationAttempts = 0;
  const echo = createNetServer((socket) => {
    socket.setEncoding('utf8');
    socket.on('data', (data) => socket.write(data === 'PING' ? 'PONG' : `ECHO:${data}`));
  });
  echo.listen(0, '127.0.0.1');
  await once(echo, 'listening');
  const server = new Server({hostKeys: [hostKey]}, (client) => {
    connections += 1;
    // A host-key mismatch makes the client disconnect during key exchange;
    // the fixture must not surface that as an unhandled server error.
    client.on('error', () => {});
    client.on('authentication', (ctx) => {
      authenticationAttempts += 1;
      if (ctx.method === 'password' && ctx.username === 'tester' && ctx.password === password) return ctx.accept();
      if (ctx.method === 'publickey' && options.acceptKeyAuth !== false) return ctx.accept();
      return ctx.reject(['password', 'publickey']);
    });
    client.on('ready', () => {
      client.on('tcpip', (accept, reject, info) => {
        const upstream = netConnect({host: info.destIP, port: info.destPort});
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
    echoPort: echo.address().port,
    connections: () => connections,
    authAttempts: () => authenticationAttempts,
    async close() {
      await new Promise((resolve) => server.close(() => resolve()));
      await new Promise((resolve) => echo.close(() => resolve()));
    },
  };
}

/**
 * Read exactly one response from a socket.
 *
 * @param {import('node:net').Socket} socket socket.
 * @returns {Promise<string>} response text.
 */
async function readOnce(socket) {
  socket.setEncoding('utf8');
  const [chunk] = await once(socket, 'data');
  return String(chunk);
}

/**
 * A stored connection pointing at the local SSH fixture.
 *
 * @param {object} fixture SSH fixture.
 * @param {object} [overrides] overrides.
 * @returns {object} connection.
 */
function sshConnection(fixture, overrides = {}) {
  return {
    dialect: 'mysql',
    driverMode: 'native',
    host: 'db.example.com',
    port: 3306,
    user: 'dbuser',
    database: 'app',
    tlsMode: 'disabled',
    sshTunnel: true,
    sshHost: '127.0.0.1',
    sshPort: fixture.port,
    sshUser: 'tester',
    sshAuthMode: 'password',
    sshPasswordRef: 'ssh_test_password',
    sshHostFingerprint: fixture.fingerprint,
    sshRemoteHost: '127.0.0.1',
    sshRemotePort: fixture.echoPort,
    ...overrides,
  };
}

describe('SSH tunnel configuration', () => {
  it('keeps a disabled tunnel dormant instead of dropping its fields', () => {
    const normalised = normalizeSshConfig({sshTunnel: false, sshHost: 'jump', sshUser: 'u', sshAuthMode: 'password', sshPasswordRef: 'r'}, 'mysql');
    assert.equal(normalised.sshTunnel, false);
    assert.equal(normalised.sshHost, 'jump');
  });

  it('rejects SSH fields on SQLite and literal secrets', () => {
    assert.throws(() => normalizeSshConfig({sshTunnel: true}, 'sqlite'), /SQLite/);
    assert.throws(() => normalizeSshConfig({sshTunnel: true, sshHost: 'h', sshUser: 'u', sshAuthMode: 'password'}, 'mysql'), /密码凭据引用/);
    assert.throws(() => normalizeSshConfig({sshTunnel: true, sshHost: 'h', sshUser: 'u', sshAuthMode: 'privateKey'}, 'mysql'), /私钥文件路径/);
  });

  it('rejects identity-losing TLS combinations instead of downgrading', () => {
    assert.throws(() => assertSshTlsCombination({sshTunnel: true}, {dialect: 'oracle', driver: 'native', mode: 'required'}), /TCPS/);
    assert.throws(() => assertSshTlsCombination({sshTunnel: true}, {dialect: 'mysql', driver: 'cli', mode: 'verify-identity'}), /命令行客户端/);
    assert.throws(() => assertSshTlsCombination({sshTunnel: true}, {dialect: 'sqlserver', driver: 'cli', mode: 'verify-identity', trustServerCertificate: false}), /sqlcmd/);
    assert.doesNotThrow(() => assertSshTlsCombination({sshTunnel: true}, {dialect: 'mysql', driver: 'native', mode: 'verify-identity'}));
    assert.doesNotThrow(() => assertSshTlsCombination({sshTunnel: true}, {dialect: 'sqlserver', driver: 'native', mode: 'verify-identity'}));
  });
});

describe('SSH tunnel lifecycle', () => {
  it('forwards TCP through a real SSH server and closes the local listener', async () => {
    const fixture = await startSshFixture();
    try {
      const tunnel = await openSshTunnel(sshConnection(fixture), {sshPassword: 'ssh-secret'});
      assert.equal(tunnel.localHost, '127.0.0.1');
      assert.ok(tunnel.localPort > 0);
      assert.equal(tunnel.fingerprint, fixture.fingerprint);
      const socket = netConnect({host: tunnel.localHost, port: tunnel.localPort});
      await once(socket, 'connect');
      socket.write('PING');
      assert.equal(await readOnce(socket), 'PONG');
      socket.destroy();
      const localPort = tunnel.localPort;
      await tunnel.close();
      await assert.rejects(async () => {
        const again = netConnect({host: '127.0.0.1', port: localPort});
        again.on('error', () => {});
        await once(again, 'connect');
      });
    } finally {
      await fixture.close();
    }
  });

  it('fails closed on an untrusted host key and returns the observed fingerprint', async () => {
    const fixture = await startSshFixture();
    try {
      const connection = sshConnection(fixture, {sshHostFingerprint: undefined});
      await assert.rejects(
        () => openSshTunnel(connection, {sshPassword: 'ssh-secret'}),
        (error) => error instanceof SshTunnelError
          && error.code === 'SSH_HOST_KEY_REQUIRED'
          && error.details.observed === fixture.fingerprint,
      );
      const observed = await probeSshHostKey(connection, {sshPassword: 'ssh-secret'});
      assert.equal(observed, fixture.fingerprint);
    } finally {
      await fixture.close();
    }
  });

  it('rejects a changed host key with an explicit mismatch', async () => {
    const fixture = await startSshFixture();
    try {
      const wrong = `SHA256:${'A'.repeat(43)}`;
      await assert.rejects(
        () => openSshTunnel(sshConnection(fixture, {sshHostFingerprint: wrong}), {sshPassword: 'ssh-secret'}),
        (error) => error instanceof SshTunnelError && error.code === 'SSH_HOST_KEY_MISMATCH',
      );
    } finally {
      await fixture.close();
    }
  });

  it('verifies a saved fingerprint during a host-key probe and never authenticates to a changed host', async () => {
    const fixture = await startSshFixture();
    try {
      // A saved correct fingerprint: the probe authenticates and returns it.
      const observed = await probeSshHostKey(sshConnection(fixture), {sshPassword: 'ssh-secret'});
      assert.equal(observed, fixture.fingerprint);
      const attemptsAfterVerifiedProbe = fixture.authAttempts();
      assert.ok(attemptsAfterVerifiedProbe >= 1, '正确指纹的探测应正常完成认证');

      // A saved wrong fingerprint: the probe must fail with the mismatch before
      // the SSH credentials are ever offered to the server.
      const wrong = `SHA256:${'A'.repeat(43)}`;
      await assert.rejects(
        () => probeSshHostKey(sshConnection(fixture, {sshHostFingerprint: wrong}), {sshPassword: 'ssh-secret'}),
        (error) => error instanceof SshTunnelError
          && error.code === 'SSH_HOST_KEY_MISMATCH'
          && error.details.expected === wrong
          && error.details.observed === fixture.fingerprint,
      );
      assert.equal(fixture.authAttempts(), attemptsAfterVerifiedProbe, '指纹不匹配时不得进入认证阶段');
    } finally {
      await fixture.close();
    }
  });

  it('reports authentication failure without leaking the password', async () => {
    const fixture = await startSshFixture();
    try {
      await assert.rejects(
        () => openSshTunnel(sshConnection(fixture), {sshPassword: 'wrong-secret'}),
        (error) => error instanceof SshTunnelError
          && error.code === 'SSH_AUTH_FAILED'
          && !error.message.includes('wrong-secret'),
      );
    } finally {
      await fixture.close();
    }
  });

  it('supports private-key authentication', async () => {
    const fixture = await startSshFixture();
    const directory = await mkdtemp(join(tmpdir(), 'dsh-ssh-key-'));
    try {
      const {privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
      const keyPath = join(directory, 'id_rsa');
      await writeFile(keyPath, privateKey.export({type: 'pkcs1', format: 'pem'}), {mode: 0o600});
      const tunnel = await openSshTunnel(
        sshConnection(fixture, {sshAuthMode: 'privateKey', sshPrivateKeyPath: keyPath}),
        {},
      );
      await tunnel.close();
    } finally {
      await rm(directory, {recursive: true, force: true});
      await fixture.close();
    }
  });
});

describe('ReadOnlyRunner SSH integration', () => {
  it('opens the tunnel, passes the real identity to the adapter and closes both', async () => {
    const fixture = await startSshFixture();
    const seen = [];
    const adapter = {
      id: 'mysql:mysql2',
      dialect: 'mysql',
      mode: 'native',
      capabilities: {stream: false},
      async probe() { return {available: true, enforcement: 'session', note: '', driver: this.id, mode: this.mode}; },
      async connect(connection) {
        seen.push(connection);
        const socket = netConnect({host: connection.sshTunnelLocalHost, port: connection.sshTunnelLocalPort});
        await once(socket, 'connect');
        socket.write('PING');
        return {socket, banner: await readOnce(socket)};
      },
      async query(session) {
        return {columns: ['v'], rows: [[session.banner]], rowLimitExceeded: false, warnings: [], exitCode: 0};
      },
      async streamRead() { throw new Error('not used'); },
      async cancel() {},
      async close(session) { session.socket.destroy(); },
    };
    const runner = new ReadOnlyRunner({
      spawn() { throw new Error('CLI must not be used'); },
      resolveExecutable: async (command) => command,
      logger,
      defaults: DEFAULTS,
      nativeEnabled: {mysql: true},
      adapters: {'mysql:mysql2': adapter},
      resolveSecret: async (ref) => (ref === 'ssh_test_password' ? 'ssh-secret' : undefined),
    });
    try {
      const result = await runner.run(sshConnection(fixture), {sql: 'SELECT 1 AS v', password: 'db-secret'});
      assert.deepEqual(result.rows, [['PONG']]);
      assert.equal(seen.length, 1);
      assert.equal(seen[0].host, 'db.example.com');
      assert.ok(seen[0].sshTunnelLocalPort > 0);
      const closedPort = seen[0].sshTunnelLocalPort;
      await assert.rejects(async () => {
        const socket = netConnect({host: '127.0.0.1', port: closedPort});
        socket.on('error', () => {});
        await once(socket, 'connect');
      });
    } finally {
      await fixture.close();
    }
  });

  it('does not open a tunnel for a connection without SSH', async () => {
    const seen = [];
    const adapter = {
      id: 'mysql:mysql2', dialect: 'mysql', mode: 'native', capabilities: {stream: false},
      async probe() { return {available: true, enforcement: 'session', note: '', driver: this.id, mode: this.mode}; },
      async connect(connection) { seen.push(connection); return {}; },
      async query() { return {columns: ['v'], rows: [[1]], rowLimitExceeded: false, warnings: [], exitCode: 0}; },
      async streamRead() { throw new Error('not used'); },
      async cancel() {},
      async close() {},
    };
    const runner = new ReadOnlyRunner({
      spawn() { throw new Error('CLI must not be used'); },
      resolveExecutable: async (command) => command,
      logger,
      defaults: DEFAULTS,
      nativeEnabled: {mysql: true},
      adapters: {'mysql:mysql2': adapter},
    });
    await runner.run({dialect: 'mysql', driverMode: 'native', host: 'h', user: 'u', database: 'd', tlsMode: 'disabled'}, {sql: 'SELECT 1', password: 'p'});
    assert.equal(seen.length, 1);
    assert.equal(seen[0].sshTunnelActive, undefined);
  });
});

describe('Effective TLS mode', () => {
  it('does not let a dormant Oracle TCPS setting block the SQL*Plus tunnel path', () => {
    assert.equal(connectionTlsMode({dialect: 'oracle', oracleTlsMode: 'required'}, 'cli'), 'disabled');
    assert.equal(connectionTlsMode({dialect: 'oracle', oracleTlsMode: 'verify-dn'}, 'native'), 'verify-dn');
    assert.doesNotThrow(() => assertSshTlsCombination({sshTunnel: true}, {dialect: 'oracle', driver: 'cli', mode: 'disabled'}));
  });

  it('keeps legacy native defaults and SQL Server trust semantics stable', () => {
    assert.equal(connectionTlsMode({dialect: 'mysql'}, 'native'), 'disabled');
    assert.equal(connectionTlsMode({dialect: 'postgres'}, 'native'), 'required');
    assert.equal(connectionTlsMode({dialect: 'sqlserver', trustServerCertificate: true}, 'native'), 'required');
    assert.equal(connectionTlsMode({dialect: 'sqlserver'}, 'native'), 'verify-identity');
  });
});

describe('SSH persistence', () => {
  it('stores only credential references, copies the tunnel and keeps fields when disabled', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-ssh-store-'));
    const store = new JsonStore(directory, {logger});
    const service = createAssistantService({
      store,
      runner: {run: async () => ({rows: [], columns: [], exitCode: 0}), probe: async () => ({available: true, enforcement: 'session', note: ''})},
      logger,
      config: {nativeDrivers: {mysql: true, postgres: true, oracle: false}},
    });
    try {
      const project = await service.projects.createProject({name: 'ssh'});
      const source = await service.projects.createDatabaseSource(project.id, {
        name: 'ssh-mysql',
        dialect: 'mysql',
        host: 'db.example.com',
        port: 3306,
        user: 'dbuser',
        database: 'app',
        passwordRef: 'db_password_ref',
        driverMode: 'native',
        tlsMode: 'disabled',
        sshTunnel: true,
        sshHost: 'jump.example.com',
        sshPort: 2222,
        sshUser: 'jumpuser',
        sshAuthMode: 'password',
        sshPasswordRef: 'ssh_password_ref',
        sshHostFingerprint: `SHA256:${'B'.repeat(43)}`,
        sshRemoteHost: 'db.internal',
        sshRemotePort: 3307,
      });
      assert.equal(source.sshTunnel, true);
      assert.equal(source.sshHost, 'jump.example.com');
      assert.equal(source.sshPasswordRef, 'ssh_password_ref');
      const raw = await readFile(join(directory, 'projects', project.id, 'sources.json'), 'utf8');
      assert.equal(raw.includes('ssh-secret-plaintext'), false);
      assert.equal(raw.includes('sshPassword"'), false);

      const copied = await service.projects.copySource(project.id, project.id, source.id);
      assert.equal(copied.sshTunnel, true);
      assert.equal(copied.sshPasswordRef, 'ssh_password_ref');

      const disabled = await service.projects.updateSource(project.id, source.id, {sshTunnel: false});
      assert.equal(disabled.sshTunnel, false);
      assert.equal(disabled.sshHost, 'jump.example.com');
      assert.equal(disabled.sshPasswordRef, 'ssh_password_ref');
      const reenabled = await service.projects.updateSource(project.id, source.id, {sshTunnel: true});
      assert.equal(reenabled.sshTunnel, true);
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });

  it('rejects literal SSH secrets and SSH configuration on SQLite', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-ssh-reject-'));
    const store = new JsonStore(directory, {logger});
    const service = createAssistantService({
      store,
      runner: {run: async () => ({rows: [], columns: [], exitCode: 0}), probe: async () => ({available: true, enforcement: 'session', note: ''})},
      logger,
      config: {nativeDrivers: {mysql: true, postgres: true, oracle: false}},
    });
    try {
      const project = await service.projects.createProject({name: 'ssh'});
      await assert.rejects(() => service.projects.createDatabaseSource(project.id, {
        name: 'x', dialect: 'mysql', host: 'h', user: 'u', database: 'd', passwordRef: 'dbref',
        sshTunnel: true, sshHost: 'jump', sshUser: 'u', sshAuthMode: 'password', sshPasswordRef: 'ref',
        sshPassword: 'plaintext',
      }), /明文/);
      const file = join(directory, 'local.sqlite');
      await writeFile(file, '');
      await assert.rejects(() => service.projects.createDatabaseSource(project.id, {
        name: 's', dialect: 'sqlite', file, sshTunnel: true,
      }), /SQLite.*不支持 SSH/);
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });
});

describe('CLI tunnel endpoint mapping', () => {
  it('keeps the real host for psql certificate/SNI and uses hostaddr for TCP', () => {
    const template = buildTemplate({
      dialect: 'postgres', host: 'db.example.com', port: 5432, user: 'u', database: 'd',
      sshTunnelActive: true, sshTunnelLocalHost: '127.0.0.1', sshTunnelLocalPort: 4567,
    });
    const hostIndex = template.argv.indexOf('-h');
    assert.equal(template.argv[hostIndex + 1], 'db.example.com');
    const portIndex = template.argv.indexOf('-p');
    assert.equal(template.argv[portIndex + 1], '4567');
    assert.equal(template.env.PGHOSTADDR, '127.0.0.1');
  });

  it('sends MySQL, SQL Server and Oracle CLI clients to the local forwarded port', () => {
    const base = {sshTunnelActive: true, sshTunnelLocalHost: '127.0.0.1', sshTunnelLocalPort: 4567};
    const mysql = buildTemplate({dialect: 'mysql', host: 'db.example.com', port: 3306, user: 'u', database: 'd', ...base});
    assert.equal(mysql.argv[mysql.argv.indexOf('--host') + 1], '127.0.0.1');
    assert.equal(mysql.argv[mysql.argv.indexOf('--port') + 1], '4567');
    const ms = buildTemplate({dialect: 'sqlserver', host: 'db.example.com', port: 1433, user: 'u', database: 'd', ...base});
    assert.equal(ms.argv[ms.argv.indexOf('-S') + 1], '127.0.0.1,4567');
    const oracle = buildTemplate({dialect: 'oracle', host: 'db.example.com', port: 1521, user: 'u', serviceName: 'svc', ...base});
    assert.ok(oracle.stdinPrefix.includes('SET MARKUP CSV ON'));
    assert.equal(oracle.argv[oracle.argv.length - 1], '/nolog');
  });
});

describe('SQL Server TLS mapping', () => {
  it('preserves legacy trust behaviour and defaults new connections to identity verification', () => {
    assert.equal(sqlserverTlsMode({}), 'verify-identity');
    assert.equal(sqlserverTlsMode({trustServerCertificate: true}), 'required');
    const legacyTrusted = buildSqlServerTls({trustServerCertificate: true});
    assert.deepEqual(legacyTrusted, {mode: 'required', encrypt: true, trustServerCertificate: true});
    const strict = buildSqlServerTls({});
    assert.equal(strict.encrypt, true);
    assert.equal(strict.trustServerCertificate, false);
    assert.equal(buildSqlServerTls({tlsMode: 'disabled'}).encrypt, false);
    assert.throws(() => buildSqlServerTls({tlsMode: 'verify-ca'}), /主机名/);
  });

  it('loads a custom CA only when identity verification is requested', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-mssql-ca-'));
    const ca = join(directory, 'ca.pem');
    await writeFile(ca, 'CA-PEM');
    try {
      const options = buildSqlServerTls({tlsMode: 'verify-identity', tlsCaPath: ca});
      assert.equal(options.cryptoCredentialsDetails.ca.toString(), 'CA-PEM');
    } finally {
      await rm(directory, {recursive: true, force: true});
    }
  });
});
