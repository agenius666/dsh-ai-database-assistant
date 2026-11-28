/**
 * SSH tunnel support for the four network databases.
 *
 * A tunnel is opened for exactly one adapter session and closed with it: the
 * plugin never keeps a background SSH connection, so a cancelled query, a DSH
 * restart or a crashed client cannot leave a listener or an SSH session behind.
 *
 * Security invariants:
 *   * the SSH host key is verified against a configured SHA-256 fingerprint;
 *     an unknown key fails closed and reports the observed fingerprint so the
 *     UI can ask the user to trust it (never `hostVerifier: () => true`);
 *   * the local listener binds 127.0.0.1 on an ephemeral port only;
 *   * SSH passwords/passphrases travel through the existing credential store
 *     (`sshPasswordRef` / `sshPrivateKeyPassphraseRef`), never in sources.json;
 *   * a tunnel never replaces database TLS: the original database host name is
 *     kept for certificate identity where the transport supports it, and a
 *     combination that cannot preserve identity is rejected (see
 *     `assertSshTlsCombination`).
 *
 * @module src/db/ssh-tunnel
 */
import {createHash, timingSafeEqual} from 'node:crypto';
import {existsSync, statSync} from 'node:fs';
import {createServer} from 'node:net';

import {isCredentialRef} from '../core/credential-ref.js';

/** Defaults for a tunnel. */
export const SSH_DEFAULTS = Object.freeze({
  port: 22,
  connectTimeoutMs: 15_000,
  keepaliveIntervalMs: 10_000,
  keepaliveCountMax: 3,
});

/** Supported SSH authentication modes. */
export const SSH_AUTH_MODES = Object.freeze(['password', 'privateKey']);

/** Tunnel lifecycle error with a stable code for the UI/service layer. */
export class SshTunnelError extends Error {
  /**
   * @param {string} message actionable message.
   * @param {{code?: string, details?: object, cause?: unknown}} [options] options.
   */
  constructor(message, options = {}) {
    super(message, options.cause === undefined ? undefined : {cause: options.cause});
    this.name = 'SshTunnelError';
    this.code = options.code ?? 'SSH_TUNNEL_ERROR';
    this.details = options.details ?? {};
  }
}

/**
 * Compute the OpenSSH-style SHA-256 fingerprint of a host key.
 *
 * @param {Buffer|Uint8Array} key raw host key.
 * @returns {string} `SHA256:<base64 without padding>`.
 */
export function sshHostFingerprint(key) {
  const buffer = Buffer.isBuffer(key) ? key : Buffer.from(key);
  return `SHA256:${createHash('sha256').update(buffer).digest('base64').replace(/=+$/u, '')}`;
}

/**
 * Normalise a user-supplied fingerprint.
 *
 * Accepts `SHA256:base64`, `sha256:base64`, bare base64 (padding optional) and
 * MD5 colon-hex form for older records. Returns a canonical string.
 *
 * @param {string} value fingerprint text.
 * @returns {string} canonical fingerprint.
 * @throws {SshTunnelError} on an unsupported shape.
 */
export function normalizeFingerprint(value) {
  const text = String(value ?? '').trim();
  if (text === '') throw new SshTunnelError('SSH 主机指纹不能为空。', {code: 'SSH_FINGERPRINT_INVALID'});
  const sha = /^sha256:\s*([A-Za-z0-9+/=_-]+)$/iu.exec(text);
  if (sha !== null) {
    return `SHA256:${sha[1].replace(/-/gu, '+').replace(/_/gu, '/').replace(/=+$/u, '')}`;
  }
  if (/^[A-Za-z0-9+/]{40,}={0,2}$/u.test(text)) {
    return `SHA256:${text.replace(/=+$/u, '')}`;
  }
  const md5 = /^md5:\s*([0-9a-f]{2}(?::[0-9a-f]{2}){15})$/iu.exec(text);
  if (md5 !== null) return `MD5:${md5[1].toLowerCase()}`;
  throw new SshTunnelError(
    'SSH 主机指纹格式无法识别；请使用 `SHA256:<base64>`（推荐）或 `MD5:aa:bb:...`。',
    {code: 'SSH_FINGERPRINT_INVALID'},
  );
}

/**
 * Compare two fingerprints without leaking timing information.
 *
 * @param {string} left canonical fingerprint.
 * @param {string} right canonical fingerprint.
 * @returns {boolean} equal.
 */
function fingerprintEquals(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Whether the tunnel is enabled on a stored connection.
 *
 * @param {object} connection stored connection.
 * @returns {boolean} enabled.
 */
export function sshEnabled(connection) {
  return connection?.sshTunnel === true;
}

/**
 * Normalise and validate the SSH fields of one connection.
 *
 * Fields are kept dormant when the tunnel is disabled so switching it off does
 * not lose the configuration (matching the Oracle CLI/native field policy).
 *
 * @param {object} input form/source fields.
 * @param {string} dialect database dialect.
 * @param {{allowTransientPassword?: boolean}} [options] draft-test exemption.
 * @returns {{sshTunnel: boolean, [key: string]: unknown}|null} normalised fields, or null for non-network dialects.
 * @throws {SshTunnelError} on invalid values.
 */
export function normalizeSshConfig(input, dialect, options = {}) {
  const keys = [
    'sshTunnel', 'sshHost', 'sshPort', 'sshUser', 'sshAuthMode', 'sshPrivateKeyPath',
    'sshPasswordRef', 'sshPrivateKeyPassphraseRef', 'sshHostFingerprint',
    'sshConnectTimeoutMs', 'sshKeepaliveIntervalMs', 'sshKeepaliveCountMax',
    'sshRemoteHost', 'sshRemotePort',
  ];
  const present = keys.some((key) => input?.[key] !== undefined && input?.[key] !== null && input?.[key] !== '');
  if (dialect === 'sqlite') {
    if (present) throw new SshTunnelError('SQLite 连接不支持 SSH 隧道。', {code: 'SSH_UNSUPPORTED'});
    return null;
  }
  const enabled = input?.sshTunnel === true || input?.sshTunnel === 'true';
  const result = {sshTunnel: enabled};
  const text = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);
  const host = text(input?.sshHost);
  if (host !== undefined) {
    if (host.length > 255 || /[\s\u0000-\u001f]/u.test(host)) {
      throw new SshTunnelError('SSH 主机名无效。', {code: 'SSH_CONFIG_INVALID'});
    }
    result.sshHost = host;
  }
  const port = Number(input?.sshPort);
  if (input?.sshPort !== undefined && input?.sshPort !== '') {
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      throw new SshTunnelError('SSH 端口必须是 1-65535 的整数。', {code: 'SSH_CONFIG_INVALID'});
    }
    result.sshPort = port;
  }
  const user = text(input?.sshUser);
  if (user !== undefined) {
    if (user.length > 200 || /[\u0000-\u001f]/u.test(user)) {
      throw new SshTunnelError('SSH 用户名无效。', {code: 'SSH_CONFIG_INVALID'});
    }
    result.sshUser = user;
  }
  const authMode = text(input?.sshAuthMode);
  if (authMode !== undefined) {
    if (!SSH_AUTH_MODES.includes(authMode)) {
      throw new SshTunnelError('SSH 认证方式必须是 password 或 privateKey。', {code: 'SSH_CONFIG_INVALID'});
    }
    result.sshAuthMode = authMode;
  }
  const keyPath = text(input?.sshPrivateKeyPath);
  if (keyPath !== undefined) {
    if (keyPath.length > 1000 || /[\u0000-\u001f]/u.test(keyPath)) {
      throw new SshTunnelError('SSH 私钥路径无效。', {code: 'SSH_CONFIG_INVALID'});
    }
    result.sshPrivateKeyPath = keyPath;
  }
  for (const key of ['sshPasswordRef', 'sshPrivateKeyPassphraseRef']) {
    const value = text(input?.[key]);
    if (value === undefined) continue;
    if (!isCredentialRef(value)) {
      throw new SshTunnelError(`${key} 只能使用字母、数字和下划线，并以字母或下划线开头（不能是明文密码）。`, {code: 'SSH_CONFIG_INVALID'});
    }
    result[key] = value;
  }
  const fingerprint = text(input?.sshHostFingerprint);
  if (fingerprint !== undefined) result.sshHostFingerprint = normalizeFingerprint(fingerprint);
  const remoteHost = text(input?.sshRemoteHost);
  if (remoteHost !== undefined) {
    if (remoteHost.length > 255 || /[\s\u0000-\u001f]/u.test(remoteHost)) {
      throw new SshTunnelError('SSH 远端数据库主机名无效。', {code: 'SSH_CONFIG_INVALID'});
    }
    result.sshRemoteHost = remoteHost;
  }
  const remotePort = Number(input?.sshRemotePort);
  if (input?.sshRemotePort !== undefined && input?.sshRemotePort !== '') {
    if (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65_535) {
      throw new SshTunnelError('SSH 远端数据库端口必须是 1-65535 的整数。', {code: 'SSH_CONFIG_INVALID'});
    }
    result.sshRemotePort = remotePort;
  }
  for (const [key, min, max] of [
    ['sshConnectTimeoutMs', 1_000, 120_000],
    ['sshKeepaliveIntervalMs', 0, 600_000],
    ['sshKeepaliveCountMax', 0, 100],
  ]) {
    if (input?.[key] === undefined || input?.[key] === '') continue;
    const value = Number(input[key]);
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new SshTunnelError(`${key} 必须在 ${min}-${max} 之间。`, {code: 'SSH_CONFIG_INVALID'});
    }
    result[key] = value;
  }
  if (enabled) {
    if (result.sshHost === undefined) throw new SshTunnelError('启用 SSH 隧道时必须填写 SSH 主机。', {code: 'SSH_CONFIG_INVALID'});
    if (result.sshUser === undefined) throw new SshTunnelError('启用 SSH 隧道时必须填写 SSH 用户名。', {code: 'SSH_CONFIG_INVALID'});
    if (result.sshAuthMode === undefined) throw new SshTunnelError('启用 SSH 隧道时必须选择认证方式。', {code: 'SSH_CONFIG_INVALID'});
    if (result.sshAuthMode === 'privateKey' && result.sshPrivateKeyPath === undefined) {
      throw new SshTunnelError('私钥认证必须填写 SSH 私钥文件路径。', {code: 'SSH_CONFIG_INVALID'});
    }
    if (result.sshAuthMode === 'password' && result.sshPasswordRef === undefined
      && options.allowTransientPassword !== true) {
      throw new SshTunnelError('密码认证必须配置 SSH 密码凭据引用（sshPasswordRef）。', {code: 'SSH_CONFIG_INVALID'});
    }
    // The fingerprint may be absent while the user is first configuring the
    // tunnel: connecting then fails closed with the observed fingerprint so the
    // UI can show it and ask the user to trust it explicitly. It is never
    // accepted implicitly.
  }
  return result;
}

/**
 * Assert that a driver can preserve TLS server identity through the tunnel.
 *
 * The tunnel always terminates at 127.0.0.1. A transport that can only derive
 * the certificate name from the TCP peer address would then verify the wrong
 * identity. The native MySQL/PostgreSQL adapters keep the original host name
 * and use an explicit socket, and tedious supports a separate `serverName`;
 * transports that cannot do this are rejected instead of silently lowering TLS
 * security.
 *
 * @param {object} connection stored connection.
 * @param {{dialect: string, driver: 'native'|'cli', mode: string, trustServerCertificate?: boolean}} target transport.
 * @returns {void}
 * @throws {SshTunnelError} when the combination would lower TLS security.
 */
export function assertSshTlsCombination(connection, target) {
  if (!sshEnabled(connection)) return;
  const {dialect, driver, mode} = target;
  if (mode === 'disabled') return;
  if (driver === 'native') {
    // Oracle Thin has no separate endpoint/identity option: the host in the
    // Easy Connect string is both the TCP peer and the identity source, so
    // TCPS through 127.0.0.1 would either fail or verify the wrong name.
    if (dialect === 'oracle' && (connection.oracleConnectString !== undefined || connection.oracleConfigDir !== undefined)) {
      throw new SshTunnelError(
        'Oracle 自定义连接字符串/TNS 别名无法经 SSH 隧道安全转发；请改用 Host/Port/Service 或 SID 配置。',
        {code: 'SSH_TARGET_UNREWRITABLE'},
      );
    }
    if (dialect === 'oracle') {
      throw new SshTunnelError(
        'Oracle 原生驱动经 SSH 隧道时无法保持 TCPS 服务器主机名验证；请显式选择普通 TCP（oracleTlsMode=disabled）并了解其安全性，或关闭隧道。',
        {code: 'SSH_TLS_IDENTITY_UNSUPPORTED'},
      );
    }
    return;
  }
  if (dialect === 'mysql' && (mode === 'verify-ca' || mode === 'verify-identity')) {
    throw new SshTunnelError(
      'MySQL 命令行客户端经 SSH 隧道时只能验证 127.0.0.1，无法验证真实数据库主机名；请使用内置驱动，或把 TLS 模式改为禁用/仅加密。',
      {code: 'SSH_TLS_IDENTITY_UNSUPPORTED'},
    );
  }
  if (dialect === 'sqlserver' && connection.trustServerCertificate !== true) {
    throw new SshTunnelError(
      'sqlcmd 经 SSH 隧道时无法用真实主机名校验证书；请改用内置驱动，或显式设置 trustServerCertificate=true（仅加密、不验证身份）。',
      {code: 'SSH_TLS_IDENTITY_UNSUPPORTED'},
    );
  }
  if (dialect === 'oracle') {
    throw new SshTunnelError(
      'SQL*Plus 经 SSH 隧道时无法保持 TCPS 服务器主机名验证；请显式选择普通 TCP，或关闭隧道。',
      {code: 'SSH_TLS_IDENTITY_UNSUPPORTED'},
    );
  }
  if (dialect === 'postgres' && (mode === 'verify-ca' || mode === 'verify-identity')) {
    throw new SshTunnelError(
      'psql 经 SSH 隧道时当前实现无法同时分离连接地址与证书主机名；请使用内置驱动，或把 SSL 模式改为禁用/仅加密。',
      {code: 'SSH_TLS_IDENTITY_UNSUPPORTED'},
    );
  }
}

/**
 * Resolve the SSH endpoint for one connection.
 *
 * @param {object} connection stored connection.
 * @returns {{host: string, port: number, user: string, authMode: string, privateKeyPath?: string, fingerprint: string, connectTimeoutMs: number, keepaliveIntervalMs: number, keepaliveCountMax: number, remoteHost: string, remotePort: number}} endpoint.
 */
export function sshEndpoint(connection) {
  return {
    host: connection.sshHost,
    port: connection.sshPort ?? SSH_DEFAULTS.port,
    user: connection.sshUser,
    authMode: connection.sshAuthMode,
    ...(connection.sshPrivateKeyPath === undefined ? {} : {privateKeyPath: connection.sshPrivateKeyPath}),
    fingerprint: connection.sshHostFingerprint,
    connectTimeoutMs: connection.sshConnectTimeoutMs ?? SSH_DEFAULTS.connectTimeoutMs,
    keepaliveIntervalMs: connection.sshKeepaliveIntervalMs ?? SSH_DEFAULTS.keepaliveIntervalMs,
    keepaliveCountMax: connection.sshKeepaliveCountMax ?? SSH_DEFAULTS.keepaliveCountMax,
    remoteHost: connection.sshRemoteHost ?? connection.host,
    remotePort: connection.sshRemotePort ?? connection.port,
  };
}

/**
 * Open one tunnel and return the local endpoint.
 *
 * @param {object} connection stored connection.
 * @param {{sshPassword?: string, sshPrivateKeyPassphrase?: string, signal?: AbortSignal, timeoutMs?: number}} secrets resolved secrets/context.
 * @returns {Promise<{localHost: string, localPort: number, remoteHost: string, remotePort: number, fingerprint: string, close: () => Promise<void>}>} tunnel.
 */
export async function openSshTunnel(connection, secrets = {}) {
  if (!sshEnabled(connection)) throw new SshTunnelError('该连接未启用 SSH 隧道。', {code: 'SSH_NOT_ENABLED'});
  const endpoint = sshEndpoint(connection);
  let ssh2;
  try {
    ssh2 = await import('ssh2');
  } catch {
    throw new SshTunnelError('SSH 隧道依赖 ssh2 未加载；请在 DSH 插件管理中重新安装或更新本插件，然后重启 DSH。', {code: 'SSH_DRIVER_MISSING'});
  }
  const {Client} = ssh2.default ?? ssh2;
  let privateKey;
  if (endpoint.authMode === 'privateKey') {
    if (typeof endpoint.privateKeyPath !== 'string' || endpoint.privateKeyPath === '') {
      throw new SshTunnelError('SSH 私钥认证缺少私钥文件路径。', {code: 'SSH_KEY_UNREADABLE'});
    }
    try {
      privateKey = (await import('node:fs')).readFileSync(endpoint.privateKeyPath);
    } catch (error) {
      throw new SshTunnelError(`无法读取 SSH 私钥（${endpoint.privateKeyPath}）：${error?.code ?? 'UNKNOWN'}。`, {code: 'SSH_KEY_UNREADABLE', cause: error});
    }
  } else if (typeof secrets.sshPassword !== 'string' || secrets.sshPassword === '') {
    throw new SshTunnelError('SSH 密码认证缺少密码：请在凭据中配置 sshPasswordRef。', {code: 'SSH_AUTH_MISSING'});
  }
  const expected = endpoint.fingerprint === undefined || endpoint.fingerprint === ''
    ? null
    : normalizeFingerprint(endpoint.fingerprint);
  let observed = null;
  let hostKeyMismatch = null;
  let hostKeyUntrusted = null;
  const client = new Client();
  const probeOnly = secrets.probeHostKey === true;
  const connectOptions = {
    host: endpoint.host,
    port: endpoint.port,
    username: endpoint.user,
    readyTimeout: typeof secrets.timeoutMs === 'number' && secrets.timeoutMs > 0
      ? Math.min(endpoint.connectTimeoutMs, secrets.timeoutMs)
      : endpoint.connectTimeoutMs,
    keepaliveInterval: endpoint.keepaliveIntervalMs,
    keepaliveCountMax: endpoint.keepaliveCountMax,
    hostVerifier: (key) => {
      observed = sshHostFingerprint(key);
      if (expected === null) {
        if (probeOnly) {
          // Fingerprint acquisition: nothing is pinned yet, so there is no
          // value to compare. This path necessarily authenticates to a host the
          // user has not trusted yet; callers must report the result as
          // unverified instead of claiming the fingerprint was checked.
          return true;
        }
        // Fail closed, but remember the observed value so the caller can show
        // it and ask the user to trust it explicitly.
        hostKeyUntrusted = observed;
        return false;
      }
      // A saved fingerprint is verified on every path, including the host-key
      // probe: probing must never authenticate to a host the saved record says
      // is a different server.
      if (observed.startsWith('SHA256:') && expected.startsWith('SHA256:')) {
        const ok = fingerprintEquals(observed, expected);
        if (!ok) hostKeyMismatch = {expected, observed};
        return ok;
      }
      // MD5 records are compared in their canonical text form.
      const md5 = `MD5:${createHash('md5').update(key).digest('hex').replace(/(..)(?!$)/gu, '$1:')}`;
      const ok = md5.toLowerCase() === expected.toLowerCase();
      if (!ok) hostKeyMismatch = {expected, observed: md5};
      return ok;
    },
    ...(endpoint.authMode === 'password' ? {password: secrets.sshPassword} : {privateKey}),
    ...(typeof secrets.sshPrivateKeyPassphrase === 'string' && secrets.sshPrivateKeyPassphrase !== ''
      ? {passphrase: secrets.sshPrivateKeyPassphrase}
      : {}),
  };
  const closeClient = () => {
    try { client.end(); } catch { /* already closed */ }
    try { client.destroy?.(); } catch { /* already closed */ }
  };
  try {
    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        secrets.signal?.removeEventListener('abort', onAbort);
        fn(value);
      };
      const onAbort = () => {
        closeClient();
        finish(reject, new SshTunnelError('SSH 隧道连接已取消。', {code: 'SSH_CANCELLED'}));
      };
      if (secrets.signal !== undefined) {
        if (secrets.signal.aborted) { onAbort(); return; }
        secrets.signal.addEventListener('abort', onAbort, {once: true});
      }
      client.once('ready', () => finish(resolve));
      client.once('error', (error) => finish(reject, error));
      try { client.connect(connectOptions); } catch (error) { finish(reject, error); }
    });
  } catch (error) {
    closeClient();
    if (hostKeyUntrusted !== null) {
      throw new SshTunnelError(
        `SSH 服务器主机密钥尚未被信任。观测到指纹 ${hostKeyUntrusted}；请核对后显式保存该指纹再连接（不会自动信任未知主机）。`,
        {code: 'SSH_HOST_KEY_REQUIRED', details: {observed: hostKeyUntrusted}},
      );
    }
    if (hostKeyMismatch !== null) {
      throw new SshTunnelError(
        `SSH 服务器主机密钥与已保存指纹不一致，已拒绝连接。期望 ${hostKeyMismatch.expected}，实际 ${hostKeyMismatch.observed}。请确认服务器未被替换后再更新指纹。`,
        {code: 'SSH_HOST_KEY_MISMATCH', details: hostKeyMismatch},
      );
    }
    if (error instanceof SshTunnelError) throw error;
    const text = String(error?.message ?? error);
    if (/Encrypted private OpenSSH key detected|no passphrase|bad passphrase/iu.test(text)) {
      throw new SshTunnelError(
        'SSH 私钥已加密且口令缺失或不正确；请配置 sshPrivateKeyPassphraseRef（不会把口令写入项目文件）。',
        {code: 'SSH_KEY_PASSPHRASE_REQUIRED', cause: error},
      );
    }
    if (/authentication|All configured authentication methods failed|Permission denied/iu.test(text)) {
      throw new SshTunnelError(`SSH 认证失败：${text.slice(0, 200)}`, {code: 'SSH_AUTH_FAILED', cause: error});
    }
    if (/timed out|timeout/iu.test(text)) {
      throw new SshTunnelError(`SSH 连接超时（${endpoint.connectTimeoutMs}ms）。`, {code: 'SSH_TIMEOUT', cause: error});
    }
    throw new SshTunnelError(`SSH 连接失败：${text.slice(0, 240)}`, {code: 'SSH_CONNECT_FAILED', cause: error});
  }
  if (probeOnly) {
    closeClient();
    return {
      localHost: '127.0.0.1',
      localPort: null,
      remoteHost: endpoint.remoteHost,
      remotePort: endpoint.remotePort,
      fingerprint: observed,
      probe: true,
      async close() { /* already closed */ },
    };
  }
  // Local listener on 127.0.0.1 with an ephemeral port. Each accepted socket is
  // forwarded through the single authenticated SSH connection.
  const sockets = new Set();
  let disconnected = false;
  const server = createServer((socket) => {
    if (disconnected) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    client.forwardOut('127.0.0.1', socket.remotePort ?? 0, endpoint.remoteHost, endpoint.remotePort, (error, stream) => {
      if (error) {
        socket.destroy();
        return;
      }
      socket.pipe(stream).pipe(socket);
      stream.on('error', () => socket.destroy());
      stream.on('close', () => socket.destroy());
      socket.on('error', () => stream.destroy());
    });
  });
  const localPort = await new Promise((resolve, reject) => {
    const onListenError = (error) => {
      closeClient();
      reject(new SshTunnelError(`无法在 127.0.0.1 建立本地转发端口：${error?.message ?? error}`, {code: 'SSH_FORWARD_FAILED', cause: error}));
    };
    server.once('error', onListenError);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', onListenError);
      server.on('error', () => { /* listener errors after start surface on sockets */ });
      resolve(server.address().port);
    });
  });
  // If the SSH connection drops mid-query, fail every forwarded socket instead
  // of leaving a half-open local listener that a client could mistake for a
  // working database connection.
  client.once('close', () => {
    disconnected = true;
    for (const socket of sockets) {
      try { socket.destroy(); } catch { /* already gone */ }
    }
    try { server.close(); } catch { /* already closed */ }
  });
  let closed = false;
  return {
    localHost: '127.0.0.1',
    localPort,
    remoteHost: endpoint.remoteHost,
    remotePort: endpoint.remotePort,
    fingerprint: observed,
    probe: false,
    async close() {
      if (closed) return;
      closed = true;
      disconnected = true;
      // Destroy forwarded sockets before server.close(): net.Server.close()
      // waits for active connections, so the reverse order can hang a
      // cancelled query forever.
      for (const socket of sockets) {
        try { socket.destroy(); } catch { /* already gone */ }
      }
      await new Promise((resolve) => {
        try { server.close(() => resolve()); } catch { resolve(); }
      });
      closeClient();
    },
  };
}

/**
 * Connect only to learn the SSH server host key fingerprint.
 *
 * The connection is authenticated with the configured credentials, the host key
 * is captured, and the client is closed immediately. No TCP forwarding is
 * opened. The caller can show the fingerprint and ask the user to trust it.
 *
 * Trust rule: when the connection already carries a saved fingerprint, the
 * probe verifies it exactly like a real tunnel and fails with
 * `SSH_HOST_KEY_MISMATCH` before any authentication. Only a connection without
 * a saved fingerprint may acquire one, and such a result is unverified — the
 * user must confirm it before it is saved.
 *
 * @param {object} connection stored connection.
 * @param {{sshPassword?: string, sshPrivateKeyPassphrase?: string, signal?: AbortSignal, timeoutMs?: number}} secrets secrets.
 * @returns {Promise<string>} observed fingerprint.
 */
export async function probeSshHostKey(connection, secrets = {}) {
  const tunnel = await openSshTunnel(connection, {...secrets, probeHostKey: true});
  await tunnel.close();
  if (typeof tunnel.fingerprint !== 'string' || tunnel.fingerprint === '') {
    throw new SshTunnelError('SSH 服务器未返回主机密钥，无法确认指纹。', {code: 'SSH_HOST_KEY_UNAVAILABLE'});
  }
  return tunnel.fingerprint;
}

/**
 * Check that a private key path is readable (used by source validation).
 *
 * @param {string} path absolute path.
 * @returns {boolean} readable file.
 */
export function sshKeyPathUsable(path) {
  try {
    return existsSync(path) && statSync(path).isFile();
  } catch {
    return false;
  }
}
