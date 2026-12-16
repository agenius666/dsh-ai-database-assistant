/**
 * Connection diagnostics tests.
 *
 * Every test is offline: DNS/TCP probes are injected or point at a loopback
 * listener, the SSH server is a real `ssh2` protocol server bound to
 * 127.0.0.1 (the same fixture pattern as test/phase9-connections.test.mjs), and
 * the database runner is always a fake. No production database and no external
 * host is contacted.
 *
 * @module test/connection-diagnostic.test
 */
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {once} from 'node:events';
import {createServer as createNetServer, connect as netConnect} from 'node:net';
import {after, before, describe, it} from 'node:test';

import ssh2 from 'ssh2';

import {
  CONNECTION_FAILURE_CATEGORIES,
  classifyConnectionFailure,
} from '../src/db/connection-errors.js';
import {diagnoseConnection} from '../src/db/connection-diagnostic.js';
import {openSshTunnel, sshHostFingerprint} from '../src/db/ssh-tunnel.js';

const {Server, utils} = ssh2;

const CHECK_IDS = ['config', 'dns', 'tcp', 'ssh', 'tls', 'auth', 'version'];

/**
 * A stored/draft MySQL connection with native TLS verification by default.
 *
 * @param {object} [overrides] overrides.
 * @returns {object} connection.
 */
function mysqlNative(overrides = {}) {
  return {
    dialect: 'mysql',
    driverMode: 'native',
    host: '127.0.0.1',
    port: 3306,
    user: 'dbuser',
    database: 'app',
    tlsMode: 'verify-identity',
    sshTunnel: false,
    ...overrides,
  };
}

/**
 * A fake runner that records every request and answers with the given handler.
 *
 * @param {(context: {connection: object, request: object, calls: object[]}) => object} handler answer function.
 * @returns {{calls: object[], run: (connection: object, request: object) => Promise<object>}} runner.
 */
function recordingRunner(handler) {
  const calls = [];
  return {
    calls,
    async run(connection, request) {
      calls.push({connection, request});
      return handler({connection, request, calls});
    },
  };
}

/**
 * A fake runner that behaves like a healthy database.
 *
 * @param {{version?: string}} [options] options.
 * @returns {object} runner.
 */
function healthyRunner(options = {}) {
  const version = options.version ?? '8.0.36';
  return recordingRunner(({request}) => {
    const sql = String(request.sql ?? '');
    if (/ai_database_assistant_version|server_version|sqlite_version|custom_version|version\(\)|@@VERSION|v\$version/iu.test(sql)) {
      return {
        columns: ['ai_database_assistant_version'],
        rows: [{ai_database_assistant_version: version}],
        exitCode: 0,
      };
    }
    return {
      columns: ['ai_database_assistant_probe'],
      rows: [{ai_database_assistant_probe: '1'}],
      exitCode: 0,
    };
  });
}

/**
 * Start a loopback TCP listener used as a successful connect target.
 *
 * @returns {Promise<{port: number, close: () => Promise<void>}>} listener.
 */
async function startTcpListener() {
  const server = createNetServer((socket) => socket.destroy());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/**
 * Reserve then release a loopback port so a later connect is refused.
 *
 * @returns {Promise<number>} closed port.
 */
async function closedPort() {
  const server = createNetServer((socket) => socket.destroy());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve) => server.close(() => resolve()));
  return port;
}

/**
 * Check whether a loopback port now refuses connections.
 *
 * @param {number} port port.
 * @returns {Promise<boolean>} true when the connect failed.
 */
function portRefuses(port) {
  return new Promise((resolve) => {
    const socket = netConnect({host: '127.0.0.1', port});
    let timer = setTimeout(() => {
      socket.destroy();
      resolve(true);
    }, 2_000);
    const done = (refused) => {
      clearTimeout(timer);
      timer = null;
      socket.destroy();
      resolve(refused);
    };
    socket.once('connect', () => done(false));
    socket.once('error', () => done(true));
  });
}

/**
 * Start a real SSH protocol server on 127.0.0.1.
 *
 * @param {{password?: string}} [options] options.
 * @returns {Promise<{port: number, fingerprint: string, connections: () => number, close: () => Promise<void>}>} fixture.
 */
async function startSshFixture(options = {}) {
  const {privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
  const hostKey = privateKey.export({type: 'pkcs1', format: 'pem'});
  const fingerprint = sshHostFingerprint(utils.parseKey(hostKey).getPublicSSH());
  const password = options.password ?? 'ssh-secret';
  let connections = 0;
  let authenticationAttempts = 0;
  const server = new Server({hostKeys: [hostKey]}, (client) => {
    connections += 1;
    // Host-key mismatches disconnect during key exchange; do not surface that
    // as an unhandled server error.
    client.on('error', () => {});
    client.on('authentication', (ctx) => {
      authenticationAttempts += 1;
      if (ctx.method === 'password' && ctx.username === 'tester' && ctx.password === password) {
        return ctx.accept();
      }
      return ctx.reject(['password']);
    });
  });
  server.on('error', () => {});
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: server.address().port,
    fingerprint,
    connections: () => connections,
    authAttempts: () => authenticationAttempts,
    async close() {
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * Build a stored connection that uses the SSH fixture as jump host.
 *
 * @param {{port: number, fingerprint: string}} fixture SSH fixture.
 * @param {object} [overrides] overrides.
 * @returns {object} connection.
 */
function sshConnection(fixture, overrides = {}) {
  return {
    dialect: 'mysql',
    driverMode: 'native',
    host: 'db.internal.example',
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
    sshRemoteHost: 'db.internal.example',
    sshRemotePort: 3306,
    ...overrides,
  };
}

/**
 * Assert the diagnostic result matches the published contract shape.
 *
 * @param {object} result diagnostic result.
 * @returns {void}
 */
function assertDiagnosticShape(result) {
  assert.deepEqual(Object.keys(result).sort(), ['checks', 'details', 'error', 'ok', 'status']);
  assert.equal(typeof result.ok, 'boolean');
  assert.ok(Array.isArray(result.checks));
  assert.deepEqual(result.checks.map((check) => check.id), CHECK_IDS);
  for (const check of result.checks) {
    assert.deepEqual(Object.keys(check).sort(), ['detail', 'elapsedMs', 'id', 'label', 'status']);
    assert.ok(['pass', 'fail', 'skip', 'unknown'].includes(check.status));
    assert.equal(typeof check.label, 'string');
    assert.equal(typeof check.detail, 'string');
    assert.ok(Number.isInteger(check.elapsedMs) && check.elapsedMs >= 0);
  }
  assert.equal(result.status.available, result.ok);
  assert.equal(typeof result.status.reason, 'string');
  assert.equal(typeof result.status.enforcement, 'string');
  assert.equal(typeof result.status.checkedAt, 'string');
  assert.equal(result.status.details, result.details);
  assert.equal(typeof result.details.dialect === 'string' || result.details.dialect === null, true);
  assert.equal(typeof result.details.ssh, 'object');
  assert.ok(Number.isInteger(result.details.elapsedMs) && result.details.elapsedMs >= 0);
  if (result.error !== null) {
    assert.deepEqual(Object.keys(result.error).sort(), ['category', 'code', 'hint', 'message']);
    assert.ok(CONNECTION_FAILURE_CATEGORIES.includes(result.error.category));
    assert.equal(typeof result.error.message, 'string');
    assert.equal(typeof result.error.hint, 'string');
  } else {
    assert.equal(result.ok, true);
  }
}

/**
 * Look up one check by id.
 *
 * @param {object} result diagnostic result.
 * @param {string} id check id.
 * @returns {object} check.
 */
function checkOf(result, id) {
  const check = result.checks.find((entry) => entry.id === id);
  assert.notEqual(check, undefined, `missing check ${id}`);
  return check;
}

/**
 * Run a diagnosis with deterministic, loopback-only DNS/TCP seams.
 *
 * @param {object} connection connection.
 * @param {{runner?: object, input?: object}} [options] options.
 * @returns {Promise<{result: object, runner: object}>} diagnosis and runner.
 */
async function diagnoseOffline(connection, options = {}) {
  const runner = options.runner ?? healthyRunner();
  const result = await diagnoseConnection({
    runner,
    connection,
    lookupHost: async () => ({address: '127.0.0.1', family: 4}),
    tcpProbe: async () => {},
    ...(options.input ?? {}),
  });
  return {result, runner};
}

describe('failure classification', () => {
  it('keeps the documented category set stable', () => {
    assert.deepEqual(CONNECTION_FAILURE_CATEGORIES, [
      'dns', 'tcp', 'ssh-auth', 'ssh-host-key', 'tls-cert', 'tls-hostname', 'tls-timeout',
      'auth', 'database', 'permission', 'client', 'driver', 'version', 'timeout',
      'query-timeout', 'other',
    ]);
  });

  it('classifies DNS, TCP, SSH and TLS failures', () => {
    const dns = classifyConnectionFailure(
      Object.assign(new Error('getaddrinfo ENOTFOUND db.invalid'), {code: 'ENOTFOUND', syscall: 'getaddrinfo'}),
      {stage: 'dns'},
    );
    assert.equal(dns.category, 'dns');
    assert.equal(dns.code, 'ENOTFOUND');
    assert.match(dns.hint, /DNS/);

    const tcp = classifyConnectionFailure(
      Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:3306'), {code: 'ECONNREFUSED', errno: -61}),
      {stage: 'tcp'},
    );
    assert.equal(tcp.category, 'tcp');
    assert.equal(tcp.code, 'ECONNREFUSED');
    assert.match(tcp.hint, /端口/);

    const sshAuth = classifyConnectionFailure(
      Object.assign(new Error('SSH 认证失败：All configured authentication methods failed'), {code: 'SSH_AUTH_FAILED'}),
      {stage: 'ssh'},
    );
    assert.equal(sshAuth.category, 'ssh-auth');
    assert.equal(sshAuth.code, 'SSH_AUTH_FAILED');

    const sshKey = classifyConnectionFailure(
      Object.assign(new Error('SSH 服务器主机密钥与已保存指纹不一致，已拒绝连接。'), {
        code: 'SSH_HOST_KEY_MISMATCH',
        details: {expected: 'SHA256:A', observed: 'SHA256:B'},
      }),
      {stage: 'ssh'},
    );
    assert.equal(sshKey.category, 'ssh-host-key');
    assert.equal(sshKey.code, 'SSH_HOST_KEY_MISMATCH');

    const tlsHostname = classifyConnectionFailure(
      Object.assign(new Error("Hostname/IP does not match certificate's altnames: Host: db.example.com"), {
        code: 'ERR_TLS_CERT_ALTNAME_INVALID',
      }),
      {stage: 'auth'},
    );
    assert.equal(tlsHostname.category, 'tls-hostname');
    assert.equal(tlsHostname.code, 'ERR_TLS_CERT_ALTNAME_INVALID');

    const tlsCert = classifyConnectionFailure(
      Object.assign(new Error('unable to verify the first certificate'), {code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'}),
      {stage: 'auth'},
    );
    assert.equal(tlsCert.category, 'tls-cert');

    const tlsTimeout = classifyConnectionFailure(
      new Error('TLS handshake timeout'),
      {stage: 'auth'},
    );
    assert.equal(tlsTimeout.category, 'tls-timeout');
  });

  it('preserves driver codes for auth, database and permission failures', () => {
    const mysqlAuth = classifyConnectionFailure(
      Object.assign(new Error("Access denied for user 'app'@'db' (using password: YES)"), {
        code: 'ER_ACCESS_DENIED_ERROR',
        errno: 1045,
      }),
      {stage: 'auth', dialect: 'mysql'},
    );
    assert.equal(mysqlAuth.category, 'auth');
    assert.ok(mysqlAuth.code.includes('ER_ACCESS_DENIED_ERROR'));
    assert.ok(mysqlAuth.code.includes('1045'));

    const pgAuth = classifyConnectionFailure(
      Object.assign(new Error('password authentication failed for user "app"'), {code: '28P01'}),
      {stage: 'auth', dialect: 'postgres'},
    );
    assert.equal(pgAuth.category, 'auth');
    assert.equal(pgAuth.code, '28P01');

    const oracleAuth = classifyConnectionFailure(
      Object.assign(new Error('ORA-01017: invalid username/password; logon denied'), {errorNum: 1017}),
      {stage: 'auth', dialect: 'oracle'},
    );
    assert.equal(oracleAuth.category, 'auth');
    assert.equal(oracleAuth.code, 'ORA-01017');

    const sqlserverAuth = classifyConnectionFailure(
      Object.assign(new Error("Login failed for user 'sa'."), {number: 18456, code: 'ELOGIN'}),
      {stage: 'auth', dialect: 'sqlserver'},
    );
    assert.equal(sqlserverAuth.category, 'auth');
    assert.equal(sqlserverAuth.code, '18456');

    const database = classifyConnectionFailure(
      Object.assign(new Error('database "missing" does not exist'), {code: '3D000'}),
      {stage: 'database', dialect: 'postgres'},
    );
    assert.equal(database.category, 'database');
    assert.equal(database.code, '3D000');

    const permission = classifyConnectionFailure(
      Object.assign(new Error('permission denied for table customers'), {code: '42501'}),
      {stage: 'query', dialect: 'postgres'},
    );
    assert.equal(permission.category, 'permission');
    assert.equal(permission.code, '42501');
  });

  it('separates client, driver, version, timeout and query-timeout failures', () => {
    const client = classifyConnectionFailure(
      Object.assign(new Error('spawn psql ENOENT'), {code: 'ENOENT', syscall: 'spawn'}),
      {stage: 'auth', dialect: 'postgres', driverMode: 'cli'},
    );
    assert.equal(client.category, 'client');

    const driver = classifyConnectionFailure(
      Object.assign(new Error('pg 原生驱动不可用，请改用命令行兼容模式。'), {code: 'DRIVER_UNAVAILABLE'}),
      {stage: 'config', dialect: 'postgres', driverMode: 'native'},
    );
    assert.equal(driver.category, 'driver');

    const version = classifyConnectionFailure(new Error('unsupported server version: 9.0'), {stage: 'auth'});
    assert.equal(version.category, 'version');

    const timeout = classifyConnectionFailure(
      Object.assign(new Error('connect ETIMEDOUT 10.0.0.1:3306'), {code: 'ETIMEDOUT'}),
      {stage: 'tcp'},
    );
    assert.equal(timeout.category, 'timeout');
    assert.equal(timeout.code, 'ETIMEDOUT');

    const queryTimeout = classifyConnectionFailure(
      Object.assign(new Error('canceling statement due to statement timeout'), {code: '57014'}),
      {stage: 'query'},
    );
    assert.equal(queryTimeout.category, 'query-timeout');
    assert.equal(queryTimeout.code, '57014');

    const other = classifyConnectionFailure(new Error('something unexpected happened'), {stage: 'auth'});
    assert.equal(other.category, 'other');
  });

  it('classifies a broken client certificate key as a TLS failure, not a driver failure', () => {
    // OpenSSL 3 reports a wrong private-key passphrase as "bad decrypt" and
    // MySQL's adapter reports its own encrypted-key guidance. Both arrive
    // wrapped in DriverUnavailableError by the native adapters; without the
    // TLS text rule the UI used to claim the driver itself was unavailable.
    const wrongPassphrase = classifyConnectionFailure(
      Object.assign(new Error('PostgreSQL TLS/SSL 配置错误：error:1C800064:Provider routines::bad decrypt'), {
        code: 'DRIVER_UNAVAILABLE',
      }),
      {stage: 'auth', dialect: 'postgres', driverMode: 'native'},
    );
    assert.equal(wrongPassphrase.category, 'tls-cert');

    const encryptedKeyWithoutPassphrase = classifyConnectionFailure(
      Object.assign(new Error('MySQL 客户端私钥已加密；请用凭据引用（tlsKeyPassphraseRef）配置私钥口令，或改用未加密私钥。'), {
        code: 'DRIVER_UNAVAILABLE',
      }),
      {stage: 'auth', dialect: 'mysql', driverMode: 'native'},
    );
    assert.equal(encryptedKeyWithoutPassphrase.category, 'tls-cert');
  });

  it('classifies database-level privilege denials as permission, not authentication', () => {
    // MySQL 1044 (ER_DBACCESS_DENIED_ERROR) says "Access denied for user ...
    // to database ..." but the login already succeeded; reporting it as an
    // authentication failure sent users to check the password.
    const mysqlDbAccess = classifyConnectionFailure(
      Object.assign(new Error("Access denied for user 'dsh'@'10.0.0.1' to database 'other_db'"), {
        code: 'ER_DBACCESS_DENIED_ERROR',
        errno: 1044,
      }),
      {stage: 'auth', dialect: 'mysql'},
    );
    assert.equal(mysqlDbAccess.category, 'permission');

    const postgresPrivilege = classifyConnectionFailure(
      Object.assign(new Error('permission denied for table customers'), {code: '42501'}),
      {stage: 'query', dialect: 'postgres'},
    );
    assert.equal(postgresPrivilege.category, 'permission');
  });

  it('reads driver codes from a wrapped cause chain', () => {
    const driverError = Object.assign(new Error("Access denied for user 'dsh'@'10.0.0.1' to database 'other_db'"), {
      code: 'ER_DBACCESS_DENIED_ERROR',
      errno: 1044,
    });
    const wrapped = Object.assign(new Error('MySQL 原生连接失败（ER_DBACCESS_DENIED_ERROR）：登录成功但该账号没有所需权限。'), {
      code: 'DIAG_DRIVER_UNAVAILABLE',
      cause: driverError,
    });
    assert.equal(classifyConnectionFailure(wrapped, {stage: 'auth', dialect: 'mysql'}).category, 'permission');

    const authCause = Object.assign(new Error("Access denied for user 'app' (using password: YES)"), {
      code: 'ER_ACCESS_DENIED_ERROR',
      errno: 1045,
    });
    const wrappedAuth = Object.assign(new Error('MySQL 原生连接失败（ER_ACCESS_DENIED_ERROR）'), {
      code: 'DIAG_DRIVER_UNAVAILABLE',
      cause: authCause,
    });
    assert.equal(classifyConnectionFailure(wrappedAuth, {stage: 'auth', dialect: 'mysql'}).category, 'auth');
  });

  it('never echoes a credential and never throws on unusual input', () => {
    const password = 'sup3r-secret-value';
    const classified = classifyConnectionFailure(
      new Error(`Access denied for user 'app' (using password: YES) password=${password} secret token=abc`),
      {stage: 'auth', secrets: [password]},
    );
    assert.equal(classified.category, 'auth');
    assert.equal(classified.message.includes(password), false);
    assert.equal(classified.message.includes('token=abc'), false);
    assert.match(classified.message, /\*\*\*/);

    for (const value of [null, undefined, {}, 'plain text error', 42, new Error('')]) {
      const result = classifyConnectionFailure(value, {});
      assert.ok(CONNECTION_FAILURE_CATEGORIES.includes(result.category));
      assert.equal(typeof result.message, 'string');
      assert.equal(typeof result.hint, 'string');
      assert.equal(typeof result.code === 'string' || result.code === null, true);
    }
  });

  it('classifies an aborted diagnosis as a cancellation instead of a failure category', () => {
    const controller = new AbortController();
    controller.abort();
    const error = Object.assign(new Error('连接检测已取消。'), {name: 'AbortError', code: 'ABORT_ERR'});
    const classified = classifyConnectionFailure(error, {stage: 'dns'});
    assert.equal(classified.category, 'other');
    assert.match(classified.message, /取消/);
  });
});

describe('diagnoseConnection success paths', () => {
  it('reports a complete native result and records SELECT 1 plus the version query', async () => {
    const listener = await startTcpListener();
    try {
      const runner = healthyRunner({version: '8.4.2'});
      const result = await diagnoseConnection({
        runner,
        connection: mysqlNative({host: '127.0.0.1', port: listener.port}),
        password: 'db-password-123',
      });
      assertDiagnosticShape(result);
      assert.equal(result.ok, true);
      assert.equal(result.error, null);
      assert.equal(checkOf(result, 'config').status, 'pass');
      assert.equal(checkOf(result, 'dns').status, 'pass');
      assert.match(checkOf(result, 'dns').detail, /IP 地址/);
      assert.equal(checkOf(result, 'tcp').status, 'pass');
      assert.equal(checkOf(result, 'ssh').status, 'skip');
      assert.equal(checkOf(result, 'tls').status, 'pass');
      assert.match(checkOf(result, 'tls').detail, /验证/);
      assert.equal(checkOf(result, 'auth').status, 'pass');
      assert.equal(checkOf(result, 'version').status, 'pass');
      assert.equal(result.details.dialect, 'mysql');
      assert.equal(result.details.driverMode, 'native');
      assert.equal(result.details.serverVersion, '8.4.2');
      assert.equal(result.details.tlsMode, 'verify-identity');
      assert.equal(result.details.tlsVerified, true);
      assert.equal(result.details.transport, 'tls');
      assert.equal(result.details.ssh.enabled, false);
      assert.equal(result.status.enforcement, 'session');
      assert.match(result.status.reason, /MySQL 8\.4\.2/);
      assert.match(result.status.reason, /TLS 验证通过/);
      assert.equal(runner.calls.length, 2);
      assert.equal(runner.calls[0].request.label, 'connection-diagnostic');
      assert.equal(runner.calls[1].request.label, 'connection-diagnostic-version');
      assert.equal(runner.calls.every(({request}) => request.password === 'db-password-123'), true);
    } finally {
      await listener.close();
    }
  });

  it('uses the injected DNS/TCP seams and reports client-managed transport for CLI', async () => {
    const seen = [];
    const runner = healthyRunner({version: '16.2'});
    const result = await diagnoseConnection({
      runner,
      connection: {
        dialect: 'postgres',
        driverMode: 'cli',
        host: 'db.example.test',
        port: 5432,
        user: 'analyst',
        database: 'analytics',
        tlsMode: 'disabled',
      },
      credentials: {resolve: async () => ({value: 'must-not-be-used'})},
      lookupHost: async (host) => {
        seen.push(['dns', host]);
        return {address: '10.0.0.5', family: 4};
      },
      tcpProbe: async (host, port) => {
        seen.push(['tcp', host, port]);
      },
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, true);
    assert.deepEqual(seen, [['dns', 'db.example.test'], ['tcp', 'db.example.test', 5432]]);
    assert.match(checkOf(result, 'dns').detail, /10\.0\.0\.5/);
    assert.equal(checkOf(result, 'tcp').status, 'pass');
    assert.equal(checkOf(result, 'tls').status, 'unknown');
    assert.match(checkOf(result, 'tls').detail, /无法确认/);
    assert.equal(result.details.transport, 'client-managed');
    assert.equal(result.details.tlsVerified, null);
    assert.equal(result.details.serverVersion, '16.2');
  });

  it('treats SQLite as a local file (no DNS/TCP/SSH/TLS stages)', async () => {
    const result = await diagnoseConnection({
      runner: healthyRunner({version: '3.45.1'}),
      connection: {dialect: 'sqlite', driverMode: 'cli', file: '/tmp/example.sqlite'},
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, true);
    assert.equal(checkOf(result, 'dns').status, 'skip');
    assert.equal(checkOf(result, 'tcp').status, 'skip');
    assert.equal(checkOf(result, 'ssh').status, 'skip');
    assert.equal(checkOf(result, 'tls').status, 'skip');
    assert.match(checkOf(result, 'tls').detail, /本地文件/);
    assert.equal(result.details.transport, 'file');
    assert.equal(result.details.serverVersion, '3.45.1');
  });

  it('reports the real probe label and enforcement when the runner exposes a probe', async () => {
    const runner = {
      ...healthyRunner(),
      async probe() {
        return {
          available: true,
          executable: 'mysql2 3.24.6 (native)',
          enforcement: 'session',
          note: '',
          driver: 'mysql:mysql2',
          mode: 'native',
        };
      },
    };
    const {result} = await diagnoseOffline(mysqlNative(), {runner});
    assert.equal(result.ok, true);
    assert.equal(result.details.driver, 'mysql2 3.24.6 (native)');
    assert.equal(result.status.enforcement, 'session');
    assert.match(checkOf(result, 'config').detail, /mysql2 3\.24\.6/);
  });
});

describe('diagnoseConnection failure paths', () => {
  it('stops at DNS and skips everything after it', async () => {
    const runner = healthyRunner();
    const result = await diagnoseConnection({
      runner,
      connection: mysqlNative({host: 'missing.invalid', port: 3306}),
      lookupHost: async () => {
        const error = new Error('getaddrinfo ENOTFOUND missing.invalid');
        error.code = 'ENOTFOUND';
        error.syscall = 'getaddrinfo';
        throw error;
      },
      tcpProbe: async () => {
        throw new Error('TCP probe must not run after a DNS failure');
      },
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, false);
    assert.equal(checkOf(result, 'config').status, 'pass');
    assert.equal(checkOf(result, 'dns').status, 'fail');
    assert.equal(result.error.category, 'dns');
    assert.equal(result.error.code, 'ENOTFOUND');
    assert.equal(result.status.reason, result.error.message);
    for (const id of ['tcp', 'ssh', 'tls', 'auth', 'version']) {
      assert.equal(checkOf(result, id).status, 'skip');
    }
    assert.equal(runner.calls.length, 0);
  });

  it('reports a loopback TCP refusal and preserves ECONNREFUSED', async () => {
    const port = await closedPort();
    const runner = healthyRunner();
    const result = await diagnoseConnection({
      runner,
      connection: mysqlNative({host: '127.0.0.1', port}),
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, false);
    assert.equal(checkOf(result, 'dns').status, 'pass');
    assert.equal(checkOf(result, 'tcp').status, 'fail');
    assert.equal(result.error.category, 'tcp');
    assert.equal(result.error.code, 'ECONNREFUSED');
    assert.equal(checkOf(result, 'auth').status, 'skip');
    assert.equal(runner.calls.length, 0);
  });

  it('reports a database authentication failure with redaction', async () => {
    const password = 'db-password-987';
    const runner = recordingRunner(() => {
      const error = new Error(`Access denied for user 'dbuser'@'localhost' password=${password}`);
      error.code = 'ER_ACCESS_DENIED_ERROR';
      error.errno = 1045;
      throw error;
    });
    const result = await diagnoseConnection({
      runner,
      connection: mysqlNative({host: 'db.example.test'}),
      password,
      lookupHost: async () => ({address: '10.0.0.7', family: 4}),
      tcpProbe: async () => {},
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, false);
    assert.equal(checkOf(result, 'auth').status, 'fail');
    assert.equal(result.error.category, 'auth');
    assert.ok(result.error.code.includes('ER_ACCESS_DENIED_ERROR'));
    assert.ok(result.error.code.includes('1045'));
    assert.equal(JSON.stringify(result).includes(password), false);
    assert.equal(checkOf(result, 'version').status, 'skip');
  });

  it('surfaces a TLS identity failure through both the auth and TLS stages', async () => {
    const runner = recordingRunner(() => {
      const error = new Error("Hostname/IP does not match certificate's altnames: Host: db.example.com");
      error.code = 'ERR_TLS_CERT_ALTNAME_INVALID';
      throw error;
    });
    const {result} = await diagnoseOffline(mysqlNative({host: 'db.example.test'}), {runner});
    assert.equal(result.ok, false);
    assert.equal(result.error.category, 'tls-hostname');
    assert.equal(checkOf(result, 'auth').status, 'fail');
    assert.equal(checkOf(result, 'tls').status, 'fail');
    assert.equal(result.details.tlsVerified, false);
    assert.equal(result.details.transport, 'tls');
    assert.match(checkOf(result, 'tls').detail, /certificate|证书|altnames/iu);
  });

  it('fails closed on a wrong SQL Server named-instance/port combination', async () => {
    const result = await diagnoseConnection({
      runner: healthyRunner(),
      connection: {
        dialect: 'sqlserver',
        driverMode: 'native',
        host: 'db.example.test',
        port: 1433,
        sqlserverInstance: 'SQLEXPRESS',
        user: 'sa',
        database: 'app',
      },
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, false);
    assert.equal(checkOf(result, 'config').status, 'fail');
    assert.match(result.error.message, /命名实例与固定端口/);
    assert.equal(checkOf(result, 'dns').status, 'skip');
  });

  it('reports missing configuration fields at the config stage', async () => {
    const result = await diagnoseConnection({
      runner: healthyRunner(),
      connection: {dialect: 'mysql', driverMode: 'native', host: '', port: 3306, user: 'u'},
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, false);
    assert.equal(checkOf(result, 'config').status, 'fail');
    assert.match(result.error.message, /主机名/);
    for (const id of ['dns', 'tcp', 'ssh', 'tls', 'auth', 'version']) {
      assert.equal(checkOf(result, id).status, 'skip');
    }
  });

  it('rejects an unknown or unsupported dialect without touching the network', async () => {
    for (const dialect of ['dax', 'doris']) {
      const result = await diagnoseConnection({
        runner: healthyRunner(),
        connection: {dialect, host: 'db.example.test'},
      });
      assertDiagnosticShape(result);
      assert.equal(result.ok, false);
      assert.equal(checkOf(result, 'config').status, 'fail');
      assert.equal(result.error.category, 'other');
      assert.equal(checkOf(result, 'dns').status, 'skip');
    }
  });

  it('reports a missing runner and a missing CLI client as configuration failures', async () => {
    const missingRunner = await diagnoseConnection({runner: null, connection: mysqlNative()});
    assert.equal(missingRunner.ok, false);
    assert.equal(checkOf(missingRunner, 'config').status, 'fail');
    assert.match(missingRunner.error.message, /执行器/);

    const runner = {
      async run() {
        throw new Error('must not run');
      },
      async probe() {
        return {
          available: false,
          reason: '未找到数据库客户端「psql」：请安装该客户端，或在数据源配置中指定可执行文件绝对路径。',
          enforcement: 'none',
          driver: 'postgres:cli',
          mode: 'cli',
        };
      },
    };
    const result = await diagnoseConnection({
      runner,
      connection: {
        dialect: 'postgres',
        driverMode: 'cli',
        host: 'db.example.test',
        port: 5432,
        user: 'analyst',
        database: 'analytics',
      },
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, false);
    assert.equal(checkOf(result, 'config').status, 'fail');
    assert.equal(result.error.category, 'client');
    assert.match(result.error.hint, /客户端/);
  });

  it('reports an unavailable native driver from the registry probe', async () => {
    const error = new Error('原生驱动尚未开放；请把 driverMode 改为 cli。');
    error.name = 'DriverUnavailableError';
    error.code = 'DRIVER_UNAVAILABLE';
    const runner = {
      registry: {
        adapterFor() {
          throw error;
        },
      },
      async run() {
        throw new Error('must not run');
      },
    };
    const result = await diagnoseConnection({
      runner,
      connection: {dialect: 'postgres', driverMode: 'native', host: 'db.example.test', port: 5432, user: 'u', database: 'd'},
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, false);
    assert.equal(checkOf(result, 'config').status, 'fail');
    assert.equal(result.error.category, 'driver');
  });
});

describe('TLS reporting matrix', () => {
  it('reports required as encrypted with identity unverified', async () => {
    const {result} = await diagnoseOffline(mysqlNative({tlsMode: 'required'}));
    assert.equal(result.ok, true);
    assert.equal(checkOf(result, 'tls').status, 'pass');
    assert.match(checkOf(result, 'tls').detail, /未验证/);
    assert.equal(result.details.tlsVerified, false);
    assert.equal(result.details.transport, 'tls');
  });

  it('reports verify-ca as chain-verified but hostname unverified', async () => {
    const {result} = await diagnoseOffline(mysqlNative({tlsMode: 'verify-ca'}));
    assert.equal(result.ok, true);
    assert.equal(checkOf(result, 'tls').status, 'pass');
    assert.match(checkOf(result, 'tls').detail, /主机名/);
    assert.equal(result.details.tlsVerified, false);
    assert.equal(result.details.transport, 'tls');
  });

  it('reports verify-identity as verified only after a successful query', async () => {
    const {result} = await diagnoseOffline(mysqlNative({tlsMode: 'verify-identity'}));
    assert.equal(result.ok, true);
    assert.equal(result.details.tlsVerified, true);
    assert.match(checkOf(result, 'tls').detail, /验证证书链与主机名/);
  });

  it('reports disabled as plaintext and never as verified', async () => {
    const {result} = await diagnoseOffline(mysqlNative({tlsMode: 'disabled'}));
    assert.equal(result.ok, true);
    assert.equal(checkOf(result, 'tls').status, 'skip');
    assert.match(checkOf(result, 'tls').detail, /明文/);
    assert.equal(result.details.tlsVerified, false);
    assert.equal(result.details.transport, 'tcp');
  });

  it('never claims certificate verification for a CLI transport', async () => {
    const {result} = await diagnoseOffline(
      mysqlNative({dialect: 'mysql', driverMode: 'cli', tlsMode: 'verify-identity'}),
    );
    assert.equal(result.ok, true);
    assert.equal(checkOf(result, 'tls').status, 'unknown');
    assert.match(checkOf(result, 'tls').detail, /无法确认/);
    assert.equal(result.details.tlsVerified, null);
    assert.equal(result.details.transport, 'client-managed');
  });
});

describe('version stage fallbacks', () => {
  it('uses the exact per-dialect version queries', async () => {
    const cases = [
      ['mysql', 'SELECT VERSION() AS ai_database_assistant_version'],
      ['postgres', 'SHOW server_version'],
      ['sqlserver', 'SELECT @@VERSION AS ai_database_assistant_version'],
      ['oracle', 'SELECT banner AS ai_database_assistant_version FROM v$version WHERE ROWNUM = 1'],
      ['sqlite', 'SELECT sqlite_version() AS ai_database_assistant_version'],
    ];
    for (const [dialect, expected] of cases) {
      const connection = dialect === 'sqlite'
        ? {dialect, driverMode: 'native', file: '/tmp/example.sqlite'}
        : {dialect, driverMode: 'native', host: 'db.example.test', port: 3306, user: 'u', database: 'd', tlsMode: 'disabled'};
      const runner = healthyRunner({version: '1.0'});
      const {result} = await diagnoseOffline(connection, {runner});
      assert.equal(result.ok, true, `${dialect} should pass`);
      assert.equal(runner.calls.length, 2, `${dialect} should run SELECT 1 and the version query`);
      assert.equal(runner.calls[1].request.sql, expected, `${dialect} version SQL`);
    }
  });

  it('treats a permission error on the Oracle version query as null without failing', async () => {
    const runner = recordingRunner(({request}) => {
      if (request.label === 'connection-diagnostic-version') {
        const error = new Error('ORA-01031: insufficient privileges');
        error.errorNum = 1031;
        throw error;
      }
      return {columns: ['probe'], rows: [{probe: '1'}], exitCode: 0};
    });
    const connection = {
      dialect: 'oracle',
      driverMode: 'native',
      host: 'db.example.test',
      port: 1521,
      user: 'scott',
      serviceName: 'ORCLPDB1',
      oracleTlsMode: 'disabled',
    };
    const {result} = await diagnoseOffline(connection, {runner});
    assertDiagnosticShape(result);
    assert.equal(result.ok, true);
    assert.equal(result.error, null);
    assert.equal(checkOf(result, 'version').status, 'unknown');
    assert.match(checkOf(result, 'version').detail, /无权读取服务器版本/);
    assert.equal(result.details.serverVersion, null);
  });

  it('converts a CLI non-zero version exit into an unknown version, not a failed test', async () => {
    const runner = recordingRunner(({request}) => {
      if (request.label === 'connection-diagnostic-version') {
        return {
          columns: [],
          rows: [],
          exitCode: 1,
          stderr: 'ORA-00942: table or view does not exist',
        };
      }
      return {columns: ['probe'], rows: [{probe: '1'}], exitCode: 0};
    });
    const {result} = await diagnoseOffline(
      mysqlNative({host: 'db.example.test'}),
      {runner},
    );
    assert.equal(result.ok, true);
    assert.equal(result.error, null);
    assert.equal(checkOf(result, 'version').status, 'unknown');
    assert.equal(result.details.serverVersion, null);
  });

  it('honours versionQuery=false and a caller-provided version query', async () => {
    const skipped = healthyRunner();
    const first = await diagnoseOffline(mysqlNative(), {runner: skipped, input: {versionQuery: false}});
    assert.equal(first.result.ok, true);
    assert.equal(checkOf(first.result, 'version').status, 'skip');
    assert.equal(skipped.calls.length, 1);

    const custom = healthyRunner({version: '8.0.99'});
    const second = await diagnoseOffline(mysqlNative(), {
      runner: custom,
      input: {versionQuery: 'SELECT VERSION() AS custom_version'},
    });
    assert.equal(second.result.ok, true);
    assert.equal(custom.calls.length, 2);
    assert.equal(custom.calls[1].request.sql, 'SELECT VERSION() AS custom_version');
    assert.equal(second.result.details.serverVersion, '8.0.99');
  });
});

describe('SSH diagnostics (real ssh2 fixture on loopback)', () => {
  /** @type {Awaited<ReturnType<typeof startSshFixture>>} */
  let fixture;

  before(async () => {
    fixture = await startSshFixture({password: 'correct-horse'});
  });

  after(async () => {
    await fixture.close();
  });

  it('skips local DNS/TCP, opens a real tunnel, records the fingerprint and closes it', async () => {
    const tunneled = [];
    const sshOpenTunnel = async (connection, secrets) => {
      const tunnel = await openSshTunnel(connection, secrets);
      tunneled.push(tunnel);
      return tunnel;
    };
    const runner = healthyRunner({version: '8.0.36'});
    const result = await diagnoseConnection({
      runner,
      connection: sshConnection(fixture),
      sshSecrets: {sshPassword: 'correct-horse'},
      sshOpenTunnel,
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, true);
    assert.equal(checkOf(result, 'dns').status, 'skip');
    assert.match(checkOf(result, 'dns').detail, /SSH/);
    assert.equal(checkOf(result, 'tcp').status, 'skip');
    assert.equal(checkOf(result, 'ssh').status, 'pass');
    assert.equal(result.details.ssh.enabled, true);
    assert.equal(result.details.ssh.verified, true);
    assert.equal(result.details.ssh.fingerprint, fixture.fingerprint);
    assert.equal(checkOf(result, 'auth').status, 'pass');
    assert.equal(tunneled.length, 1);
    assert.ok(tunneled[0].localPort > 0);
    // The real listener must be closed after the probe.
    assert.equal(await portRefuses(tunneled[0].localPort), true);
  });

  it('reports SSH authentication failure without leaking the password', async () => {
    const wrongPassword = 'wrong-battery-staple';
    const runner = healthyRunner();
    const result = await diagnoseConnection({
      runner,
      connection: sshConnection(fixture),
      sshSecrets: {sshPassword: wrongPassword},
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, false);
    assert.equal(checkOf(result, 'ssh').status, 'fail');
    assert.equal(result.error.category, 'ssh-auth');
    assert.equal(result.error.code, 'SSH_AUTH_FAILED');
    assert.equal(result.error.message.includes(wrongPassword), false);
    assert.equal(result.details.ssh.verified, false);
    assert.equal(result.details.ssh.enabled, true);
    assert.equal(checkOf(result, 'auth').status, 'skip');
    assert.equal(runner.calls.length, 0);
  });

  it('rejects a mismatched host key and reports the observed fingerprint', async () => {
    const wrongFingerprint = `SHA256:${'A'.repeat(43)}`;
    const result = await diagnoseConnection({
      runner: healthyRunner(),
      connection: sshConnection(fixture, {sshHostFingerprint: wrongFingerprint}),
      sshSecrets: {sshPassword: 'correct-horse'},
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, false);
    assert.equal(checkOf(result, 'ssh').status, 'fail');
    assert.equal(result.error.category, 'ssh-host-key');
    assert.equal(result.error.code, 'SSH_HOST_KEY_MISMATCH');
    assert.match(result.error.message, /不一致/);
    assert.equal(result.details.ssh.fingerprint, fixture.fingerprint);
    assert.equal(result.details.ssh.verified, false);
  });

  it('fails closed on an unknown host key and reports the observed fingerprint', async () => {
    const result = await diagnoseConnection({
      runner: healthyRunner(),
      connection: sshConnection(fixture, {sshHostFingerprint: undefined}),
      sshSecrets: {sshPassword: 'correct-horse'},
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, false);
    assert.equal(checkOf(result, 'ssh').status, 'fail');
    assert.equal(result.error.category, 'ssh-host-key');
    assert.equal(result.error.code, 'SSH_HOST_KEY_REQUIRED');
    assert.match(result.error.message, /尚未被信任/);
    assert.equal(result.details.ssh.fingerprint, fixture.fingerprint);
    assert.equal(result.details.ssh.verified, false);
  });

  /** Oracle TNS targets cannot be forwarded, so the SSH stage probes only. */
  const probeOnlyConnection = (fingerprint) => ({
    dialect: 'oracle',
    driverMode: 'cli',
    user: 'scott',
    serviceName: 'ORCLPDB1',
    oracleConnectType: 'tns',
    oracleTnsAlias: 'PROD',
    tlsMode: 'disabled',
    sshTunnel: true,
    sshHost: '127.0.0.1',
    sshPort: fixture.port,
    sshUser: 'tester',
    sshAuthMode: 'password',
    sshPasswordRef: 'ssh_test_password',
    ...(fingerprint === undefined ? {} : {sshHostFingerprint: fingerprint}),
  });

  it('verifies a saved fingerprint in the probe-only SSH stage before any authentication', async () => {
    const attemptsBefore = fixture.authAttempts();
    const wrong = `SHA256:${'A'.repeat(43)}`;
    const result = await diagnoseConnection({
      runner: healthyRunner(),
      connection: probeOnlyConnection(wrong),
      sshSecrets: {sshPassword: 'correct-horse'},
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, false);
    assert.equal(checkOf(result, 'ssh').status, 'fail');
    assert.equal(result.error.category, 'ssh-host-key');
    assert.equal(result.error.code, 'SSH_HOST_KEY_MISMATCH');
    assert.equal(result.details.ssh.fingerprint, fixture.fingerprint);
    assert.equal(result.details.ssh.verified, false);
    assert.equal(checkOf(result, 'auth').status, 'skip');
    // The mismatch is detected during key exchange: the probe must not have
    // offered the saved SSH credentials to that host.
    assert.equal(fixture.authAttempts(), attemptsBefore, '指纹不匹配时不得尝试认证');
  });

  it('labels a probe-only fingerprint acquisition without a saved fingerprint as unverified', async () => {
    const attemptsBefore = fixture.authAttempts();
    const result = await diagnoseConnection({
      runner: healthyRunner(),
      connection: probeOnlyConnection(undefined),
      sshSecrets: {sshPassword: 'correct-horse'},
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, true);
    assert.equal(checkOf(result, 'ssh').status, 'pass');
    assert.match(checkOf(result, 'ssh').detail, /未保存主机指纹/);
    assert.match(checkOf(result, 'ssh').detail, /未进行指纹比对/);
    assert.equal(result.details.ssh.verified, false, '获取指纹不等于已验证指纹');
    assert.equal(result.details.ssh.fingerprint, fixture.fingerprint);
    // This path necessarily authenticates to the unpinned host; the diagnostic
    // reports it as unverified instead of claiming the fingerprint was checked.
    assert.ok(fixture.authAttempts() > attemptsBefore);
  });
});

describe('resource cleanup', () => {
  it('closes a fake tunnel exactly once even when the close throws', async () => {
    let closed = 0;
    const sshOpenTunnel = async () => ({
      localHost: '127.0.0.1',
      localPort: 1,
      fingerprint: 'SHA256:FAKE-TUNNEL',
      async close() {
        closed += 1;
        throw new Error('close failed intentionally');
      },
    });
    const runner = recordingRunner(() => {
      const error = new Error('Access denied for user');
      error.code = 'ER_ACCESS_DENIED_ERROR';
      error.errno = 1045;
      throw error;
    });
    const result = await diagnoseConnection({
      runner,
      connection: sshConnection({port: 2222, fingerprint: 'SHA256:FAKE-TUNNEL'}),
      sshSecrets: {sshPassword: 'ssh-pass-123'},
      sshOpenTunnel,
    });
    assertDiagnosticShape(result);
    assert.equal(closed, 1);
    assert.equal(checkOf(result, 'ssh').status, 'pass');
    assert.equal(result.details.ssh.fingerprint, 'SHA256:FAKE-TUNNEL');
    assert.equal(checkOf(result, 'auth').status, 'fail');
    assert.equal(result.error.category, 'auth');
    assert.equal(checkOf(result, 'tls').status, 'unknown');
    assert.equal(checkOf(result, 'version').status, 'skip');
    assert.equal(result.error.message.includes('close failed intentionally'), false);
  });

  it('probes only the SSH host key when no forward target is resolvable', async () => {
    let probed = 0;
    const sshProbeHostKey = async () => {
      probed += 1;
      return 'SHA256:PROBED-ONLY';
    };
    let forwarded = 0;
    const sshOpenTunnel = async () => {
      forwarded += 1;
      return {fingerprint: 'SHA256:SHOULD-NOT-HAPPEN', async close() {}};
    };
    const result = await diagnoseConnection({
      runner: healthyRunner(),
      connection: {
        dialect: 'oracle',
        driverMode: 'cli',
        user: 'scott',
        serviceName: 'ORCLPDB1',
        oracleConnectType: 'tns',
        oracleTnsAlias: 'PROD',
        tlsMode: 'disabled',
        sshTunnel: true,
        sshHost: '127.0.0.1',
        sshPort: 2222,
        sshUser: 'tester',
        sshAuthMode: 'password',
        sshPasswordRef: 'ssh_test_password',
        sshHostFingerprint: 'SHA256:PROBED-ONLY',
      },
      sshSecrets: {sshPassword: 'ssh-pass-123'},
      sshOpenTunnel,
      sshProbeHostKey,
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, true);
    assert.equal(probed, 1);
    assert.equal(forwarded, 0);
    assert.equal(checkOf(result, 'ssh').status, 'pass');
    assert.match(checkOf(result, 'ssh').detail, /未建立转发/);
    assert.equal(result.details.ssh.fingerprint, 'SHA256:PROBED-ONLY');
  });

  it('reports an already-aborted signal without touching the network', async () => {
    const controller = new AbortController();
    controller.abort();
    const runner = healthyRunner();
    const result = await diagnoseConnection({
      runner,
      connection: mysqlNative({host: 'db.example.test'}),
      signal: controller.signal,
      lookupHost: async () => ({address: '127.0.0.1', family: 4}),
      tcpProbe: async () => {},
    });
    assertDiagnosticShape(result);
    assert.equal(result.ok, false);
    assert.equal(result.error.category, 'other');
    assert.match(result.error.message, /取消/);
    assert.equal(runner.calls.length, 0);
  });
});
