/**
 * SQL Server TDS TLS mapping.
 *
 * tedious always encrypts the login exchange; the `encrypt` option controls
 * whether the whole session is encrypted. Certificate validation is driven by
 * `trustServerCertificate`, and tedious exposes a separate `serverName` used
 * for both SNI and certificate identity (important through an SSH tunnel,
 * where the TCP peer is 127.0.0.1 but the certificate belongs to the real
 * database host).
 *
 * Application modes:
 *   disabled          do not encrypt the session (trusted test networks only)
 *   required          encrypt, do NOT verify the server certificate
 *   verify-identity   encrypt, verify the CA chain and server identity
 *
 * `verify-ca` (chain only, no hostname) is deliberately not offered: tedious
 * has no supported switch for it, and pretending otherwise would lower the
 * security guarantee. A self-signed server must therefore be given through a
 * CA file and pass identity verification, or the user must explicitly choose
 * `required` and accept the warning.
 *
 * @module src/db/sqlserver-tls
 */
import {readFileSync} from 'node:fs';

import {normalizeTlsMode} from './tls-modes.js';

/** Modes accepted for SQL Server. */
export const SQLSERVER_TLS_MODES = Object.freeze(['disabled', 'required', 'verify-identity']);

/**
 * Read a CA file without logging its content.
 *
 * @param {string} path absolute path.
 * @returns {Buffer} contents.
 */
function readCa(path) {
  try {
    return readFileSync(path);
  } catch (error) {
    throw new Error(`无法读取 SQL Server CA 证书（${path}）：${error?.code ?? 'UNKNOWN'}。请检查路径与文件权限。`);
  }
}

/**
 * Resolve the effective mode without changing a legacy connection's meaning.
 *
 * A source that predates `tlsMode` keeps its old `trustServerCertificate`
 * behaviour; a new source gets `verify-identity` (the adapter's historical
 * verify-on default).
 *
 * @param {object} connection stored connection.
 * @returns {'disabled'|'required'|'verify-identity'} mode.
 */
export function sqlserverTlsMode(connection) {
  const explicit = connection?.tlsMode;
  if (explicit !== undefined && explicit !== null && explicit !== '') return normalizeTlsMode(explicit);
  return connection?.trustServerCertificate === true ? 'required' : 'verify-identity';
}

/**
 * Build tedious TLS options for a connection.
 *
 * @param {object} connection stored source.
 * @returns {{mode: string, encrypt: boolean, trustServerCertificate: boolean, serverName?: string, cryptoCredentialsDetails?: object}} options.
 * @throws {Error} on an unsupported mode or CA combination.
 */
export function buildSqlServerTls(connection) {
  const mode = sqlserverTlsMode(connection);
  if (mode === 'verify-ca') {
    throw new Error('SQL Server 不支持「仅验证 CA、跳过主机名」模式；请选择「验证 CA 和服务器身份」或「仅加密」。');
  }
  const serverName = typeof connection.tlsServerName === 'string' && connection.tlsServerName.trim() !== ''
    ? connection.tlsServerName.trim()
    : undefined;
  if (serverName !== undefined && /[\r\n\u0000-\u001f]/.test(serverName)) {
    throw new Error('SQL Server TLS 服务器名称包含控制字符，已拒绝。');
  }
  if (mode === 'disabled') {
    if (connection.tlsCaPath !== undefined) {
      throw new Error('TLS 模式为禁用，但仍配置了 CA 证书；请启用以验证或清空 CA。');
    }
    if (serverName !== undefined) {
      throw new Error('TLS 模式为禁用，但仍配置了 TLS 服务器名称；请启用加密或清空该字段。');
    }
    return {mode, encrypt: false, trustServerCertificate: false};
  }
  if (mode === 'required') {
    if (connection.tlsCaPath !== undefined) {
      throw new Error('「仅加密」模式不验证服务器证书，不接受 CA 配置；请选择「验证 CA 和服务器身份」。');
    }
    return {
      mode,
      encrypt: true,
      trustServerCertificate: true,
      ...(serverName === undefined ? {} : {serverName}),
    };
  }
  const options = {
    mode,
    encrypt: true,
    trustServerCertificate: false,
    ...(serverName === undefined ? {} : {serverName}),
  };
  if (typeof connection.tlsCaPath === 'string' && connection.tlsCaPath !== '') {
    options.cryptoCredentialsDetails = {ca: readCa(connection.tlsCaPath)};
  }
  return options;
}
