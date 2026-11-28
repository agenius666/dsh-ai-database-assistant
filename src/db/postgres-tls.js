/**
 * PostgreSQL native TLS mapping.
 *
 * `pg` accepts a Node TLS options object, not libpq's `sslmode` strings. The
 * three verification modes are mapped explicitly; there is no silent fallback
 * to plaintext and no silent disabling of certificate verification.
 *
 * The adapter builds the connection from individual fields, never from a
 * connection string. If a connection string is added later, it must not be
 * allowed to override this `ssl` object; explicit application fields win.
 *
 * Security levels:
 *   disabled         no TLS
 *   required         encrypted, server certificate NOT verified
 *   verify-ca        encrypted, certificate chain verified, hostname NOT checked
 *   verify-identity  encrypted, certificate chain + hostname verified
 *
 * For PostgreSQL native, the application default is `required` rather than
 * `disabled`: psql commonly uses opportunistic TLS, so switching a connection
 * to pg must not silently downgrade it to plaintext.
 *
 * @module src/db/postgres-tls
 */
import {readFileSync} from 'node:fs';

import {normalizeTlsMode} from './tls-modes.js';

/**
 * Read one PEM file without logging its contents.
 *
 * @param {string} path absolute path.
 * @param {string} label human-readable label.
 * @returns {Buffer} contents.
 */
function readCertificate(path, label) {
  try {
    return readFileSync(path);
  } catch (error) {
    const code = error?.code ?? 'UNKNOWN';
    throw new Error(`无法读取 ${label}（${path}）：${code}。请检查路径与文件权限。`);
  }
}

/**
 * Build the pg `ssl` option for a connection.
 *
 * @param {object} connection stored source.
 * @param {{tlsKeyPassphrase?: string}} [context] transient per-call secrets.
 * @returns {{mode: string, ssl: object|boolean, verifyIdentity: boolean, serverName?: string}} TLS settings.
 * @throws {Error} on invalid mode/file.
 */
export function buildPostgresTls(connection, context = {}) {
  // PostgreSQL native defaults to TLS-required. An explicit disabled mode is
  // still honored, but an old/internal source without the field must not silently
  // fall back to plaintext after a CLI-to-native switch.
  const requested = connection.tlsMode;
  const mode = requested === undefined || requested === null || requested === '' ? 'required' : normalizeTlsMode(requested);
  const serverName = typeof connection.tlsServerName === 'string' && connection.tlsServerName.trim() !== ''
    ? connection.tlsServerName.trim()
    : undefined;
  if (serverName !== undefined && /[\r\n\u0000-\u001f]/.test(serverName)) {
    throw new Error('PostgreSQL TLS 服务器名称包含控制字符，已拒绝。');
  }
  const passphrase = typeof context.tlsKeyPassphrase === 'string' && context.tlsKeyPassphrase !== ''
    ? context.tlsKeyPassphrase
    : undefined;
  if (mode === 'disabled') {
    if (connection.tlsCaPath !== undefined || connection.tlsCertPath !== undefined || connection.tlsKeyPath !== undefined) {
      throw new Error('TLS 模式为禁用，但仍配置了证书路径；请清空证书路径或选择 TLS 连接设置。');
    }
    if (serverName !== undefined) {
      throw new Error('TLS 模式为禁用，但仍配置了 TLS 服务器名称；请启用 TLS 或清空该字段。');
    }
    return {mode, ssl: false, verifyIdentity: false};
  }
  if (connection.tlsCertPath !== undefined && connection.tlsKeyPath === undefined) {
    throw new Error('已配置 PostgreSQL 客户端证书，但缺少客户端私钥；请同时提供证书和私钥，或清空这两项。');
  }
  if (connection.tlsKeyPath !== undefined && connection.tlsCertPath === undefined) {
    throw new Error('已配置 PostgreSQL 客户端私钥，但缺少客户端证书；请同时提供证书和私钥，或清空这两项。');
  }
  const ssl = {
    rejectUnauthorized: mode !== 'required',
    minVersion: 'TLSv1.2',
  };
  // pg passes the ssl object through to tls.connect, which supports
  // `passphrase`; the value only lives for the connection handshake.
  if (passphrase !== undefined) ssl.passphrase = passphrase;
  if (mode === 'verify-ca') {
    // Verify the chain but deliberately skip hostname matching. pg passes this
    // option through to tls.connect; verify-identity leaves it unset.
    ssl.checkServerIdentity = () => undefined;
  }
  if (serverName !== undefined) {
    // pg 8.23.1 overwrites `servername` from the connection host, so the
    // adapter also uses this value as the host with an explicit stream. Keep
    // it here for direct tls.connect consumers and diagnostics.
    ssl.servername = serverName;
  }
  if (typeof connection.tlsCaPath === 'string' && connection.tlsCaPath !== '') {
    ssl.ca = readCertificate(connection.tlsCaPath, 'PostgreSQL CA 证书');
  }
  if (typeof connection.tlsCertPath === 'string' && connection.tlsCertPath !== '') {
    ssl.cert = readCertificate(connection.tlsCertPath, 'PostgreSQL 客户端证书');
  }
  if (typeof connection.tlsKeyPath === 'string' && connection.tlsKeyPath !== '') {
    const key = readCertificate(connection.tlsKeyPath, 'PostgreSQL 客户端私钥');
    if (/-----BEGIN ENCRYPTED PRIVATE KEY-----/.test(key.toString('utf8')) && passphrase === undefined) {
      throw new Error('PostgreSQL 客户端私钥已加密；请用凭据引用（tlsKeyPassphraseRef）配置私钥口令，或改用未加密私钥。');
    }
    ssl.key = key;
  }
  return {
    mode,
    ssl,
    verifyIdentity: mode === 'verify-identity',
    ...(serverName === undefined ? {} : {serverName}),
  };
}
