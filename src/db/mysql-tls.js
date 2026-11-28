/**
 * MySQL native TLS mapping.
 *
 * mysql2 does not accept the mysql CLI's `--ssl-mode` values verbatim. It
 * accepts a Node TLS options object with `ca`, `cert`, `key`,
 * `rejectUnauthorized` and its own `verifyIdentity` switch. This module is the
 * single application-level mapping so the UI, persisted config, and adapter
 * cannot drift.
 *
 * Security levels:
 *   disabled         no TLS (preserves the pre-phase-3 behavior)
 *   required         encrypted, server certificate NOT verified
 *   verify-ca        encrypted, certificate chain verified, hostname NOT checked
 *   verify-identity  encrypted, certificate chain + hostname verified
 *
 * There is deliberately no silent fallback from an encrypted mode to plaintext.
 *
 * @module src/db/mysql-tls
 */
import {readFileSync} from 'node:fs';

export {TLS_MODES as MYSQL_TLS_MODES, normalizeTlsMode} from './tls-modes.js';
import {normalizeTlsMode} from './tls-modes.js';

/**
 * Read one certificate file without ever logging its contents.
 *
 * @param {string} path absolute path.
 * @param {string} label human-readable label.
 * @returns {Buffer} file contents.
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
 * Build the mysql2 `ssl` option for a connection.
 *
 * @param {object} connection stored source.
 * @param {{tlsKeyPassphrase?: string}} [context] transient per-call secrets.
 * @returns {{mode: string, ssl: object|undefined, verifyIdentity: boolean, serverName?: string, caPath?: string, certPath?: string, keyPath?: string}} TLS settings.
 * @throws {Error} on invalid mode/file.
 */
export function buildMysqlTls(connection, context = {}) {
  const mode = normalizeTlsMode(connection.tlsMode);
  const serverName = typeof connection.tlsServerName === 'string' && connection.tlsServerName.trim() !== ''
    ? connection.tlsServerName.trim()
    : undefined;
  if (serverName !== undefined && /[\r\n\u0000-\u001f]/.test(serverName)) {
    throw new Error('MySQL TLS 服务器名称包含控制字符，已拒绝。');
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
    return {mode, ssl: undefined, verifyIdentity: false};
  }
  if (connection.tlsCertPath !== undefined && connection.tlsKeyPath === undefined) {
    throw new Error('已配置 MySQL 客户端证书，但缺少客户端私钥；请同时提供证书和私钥，或清空这两项。');
  }
  if (connection.tlsKeyPath !== undefined && connection.tlsCertPath === undefined) {
    throw new Error('已配置 MySQL 客户端私钥，但缺少客户端证书；请同时提供证书和私钥，或清空这两项。');
  }
  const ssl = {
    rejectUnauthorized: mode !== 'required',
    verifyIdentity: mode === 'verify-identity',
    minVersion: 'TLSv1.2',
  };
  // mysql2 3.24.6 forwards `passphrase` to tls.createSecureContext, so an
  // encrypted client key can be unlocked without ever persisting the
  // passphrase. It is only valid for this call/session.
  if (passphrase !== undefined) ssl.passphrase = passphrase;
  if (typeof connection.tlsCaPath === 'string' && connection.tlsCaPath !== '') {
    ssl.ca = readCertificate(connection.tlsCaPath, 'MySQL CA 证书');
  }
  if (typeof connection.tlsCertPath === 'string' && connection.tlsCertPath !== '') {
    ssl.cert = readCertificate(connection.tlsCertPath, 'MySQL 客户端证书');
  }
  if (typeof connection.tlsKeyPath === 'string' && connection.tlsKeyPath !== '') {
    const key = readCertificate(connection.tlsKeyPath, 'MySQL 客户端私钥');
    if (/-----BEGIN ENCRYPTED PRIVATE KEY-----/.test(key.toString('utf8')) && passphrase === undefined) {
      throw new Error('MySQL 客户端私钥已加密；请用凭据引用（tlsKeyPassphraseRef）配置私钥口令，或改用未加密私钥。');
    }
    ssl.key = key;
  }
  return {
    mode,
    ssl,
    verifyIdentity: mode === 'verify-identity',
    // mysql2 3.24.6 derives TLS SNI/identity from `host` and has no
    // `ssl.servername` switch; the adapter passes this as `host` and keeps the
    // real TCP endpoint in an explicit stream.
    ...(serverName === undefined ? {} : {serverName}),
    ...(typeof connection.tlsCaPath === 'string' && connection.tlsCaPath !== '' ? {caPath: connection.tlsCaPath} : {}),
    ...(typeof connection.tlsCertPath === 'string' && connection.tlsCertPath !== '' ? {certPath: connection.tlsCertPath} : {}),
    ...(typeof connection.tlsKeyPath === 'string' && connection.tlsKeyPath !== '' ? {keyPath: connection.tlsKeyPath} : {}),
  };
}

/**
 * Human-readable security description for diagnostics/UI.
 *
 * @param {unknown} value mode.
 * @returns {string} description.
 */
export function describeTlsMode(value) {
  switch (normalizeTlsMode(value)) {
    case 'required':
      return 'TLS 加密，但不验证服务端证书（不推荐用于不可信网络）';
    case 'verify-ca':
      return 'TLS 加密并验证证书链，但不校验证书主机名';
    case 'verify-identity':
      return 'TLS 加密并验证证书链与主机名（推荐）';
    default:
      return '不使用 TLS（保持现有明文连接行为）';
  }
}
