/**
 * MySQL native error classification.
 *
 * A single "mysql2 failed" message is not actionable and previously made a
 * missing module, a bad password, a permission error, a TLS failure, and a
 * network timeout look identical. This classifier keeps the original driver
 * code for diagnosis while producing a short, redacted, user-facing message.
 *
 * It never mutates an account or authentication policy; it only explains what
 * happened.
 *
 * @module src/db/adapters/mysql-errors
 */
import {driverErrorText} from '../driver-values.js';

/** Error codes/errno values that mean authentication failed. */
const AUTH_CODES = new Set([
  'ER_ACCESS_DENIED_ERROR',
  'ER_ACCESS_DENIED_NO_PASSWORD_ERROR',
  'ER_MUST_CHANGE_PASSWORD',
  'ER_ACCOUNT_HAS_BEEN_LOCKED',
  1045,
  1698,
  1820,
  3118,
]);

/** Authentication protocol/plugin support failures. */
const AUTH_UNSUPPORTED_CODES = new Set([
  'ER_NOT_SUPPORTED_AUTH_MODE',
  'ER_UNKNOWN_AUTH_PLUGIN',
  'ER_AUTH_PLUGIN_ERR',
  1251,
  2061,
]);

/** Authorization/permission failures (the login itself succeeded). */
const PERMISSION_CODES = new Set([
  'ER_DBACCESS_DENIED_ERROR',
  'ER_TABLEACCESS_DENIED_ERROR',
  'ER_COLUMNACCESS_DENIED_ERROR',
  'ER_SPECIFIC_ACCESS_DENIED_ERROR',
  'ER_PROCACCESS_DENIED_ERROR',
  'ER_ACCESS_DENIED_ERROR_FOR_USER',
  1044,
  1142,
  1143,
  1227,
  1370,
]);

/** Connection/query timeout codes. */
const TIMEOUT_CODES = new Set([
  // Server-side `max_execution_time` abort.
  'ER_QUERY_TIMEOUT',
  3024,
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'PROTOCOL_SEQUENCE_TIMEOUT',
  'PROTOCOL_SEQUENCE_IDLE_TIMEOUT',
]);

/** Network reachability/reset codes. */
const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'PROTOCOL_CONNECTION_LOST',
  'ER_CONNECTION_KILLED',
]);

/** TLS/certificate failures emitted by Node's TLS layer or mysql2. */
const TLS_CODES = new Set([
  'HANDSHAKE_NO_SSL_SUPPORT',
  'HANDSHAKE_SSL_ERROR',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_TLS_HANDSHAKE_TIMEOUT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_SSL_WRONG_VERSION_NUMBER',
  'ERR_SSL_TLSV1_ALERT_UNKNOWN_CA',
  'ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE',
  'ERR_SSL_SSLV3_ALERT_BAD_CERTIFICATE',
  'ERR_SSL_PACKET_LENGTH_TOO_LONG',
  'ER_SECURE_TRANSPORT_REQUIRED',
  3159,
]);

/**
 * Return a stable code from a mysql2/Node error.
 *
 * @param {unknown} error error.
 * @returns {string|number|null} code or errno.
 */
function codeOf(error) {
  if (error === null || error === undefined || typeof error !== 'object') return null;
  return error.code ?? error.errno ?? null;
}

/**
 * Classify a MySQL native failure.
 *
 * @param {unknown} error driver/Node error.
 * @param {{stage?: 'connect'|'prologue'|'query', secrets?: string[]}} [options] context.
 * @returns {{category: string, code: string|number|null, message: string}} classification.
 */
export function classifyMysqlError(error, options = {}) {
  const stage = options.stage ?? 'query';
  const secrets = Array.isArray(options.secrets) ? options.secrets : [];
  const raw = driverErrorText(error, secrets);
  const code = codeOf(error);
  const text = `${String(code ?? '')} ${raw}`;
  const prefix = stage === 'connect'
    ? 'MySQL 原生连接失败'
    : stage === 'prologue'
      ? 'MySQL 只读会话初始化失败（用户 SQL 未执行）'
      : 'MySQL 原生查询失败';
  const category = (() => {
    if (TLS_CODES.has(code) || /certificate|TLS|SSL|self.signed|altname|issuer|handshake/i.test(text)) return 'tls';
    if (AUTH_UNSUPPORTED_CODES.has(code) || /auth.*plugin|plugin.*auth|not supported auth/i.test(text)) return 'auth-unsupported';
    if (AUTH_CODES.has(code)) return 'auth';
    // Check explicit permission codes before the generic "access denied"
    // wording: error 1044 (no database privilege) also contains that phrase but
    // is not a failed login.
    if (PERMISSION_CODES.has(code)) return 'permission';
    if (/access denied for user|using password/i.test(text)) return 'auth';
    if (/access denied|command denied|permission/i.test(text)) return 'permission';
    if (TIMEOUT_CODES.has(code) || /timed? ?out|timeout/i.test(text)) return 'timeout';
    if (NETWORK_CODES.has(code) || /ECONN|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|socket hang up|connection lost/i.test(text)) return 'network';
    if (code === 'ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION' || code === 1792 || /READ ONLY transaction|read-only transaction/i.test(text)) return 'read-only';
    return stage === 'query' ? 'query' : 'connect';
  })();
  const guidance = {
    auth: '账号或密码认证失败。请检查连接配置与 DSH 凭据；如果账号要求 X509 客户端证书，请同时提供客户端证书与私钥。不会修改数据库账号或认证策略。',
    'auth-unsupported': '服务器要求当前驱动尚不支持的认证方式。请确认账号认证插件与 mysql2 的兼容性；不会要求修改生产账号。',
    permission: '登录成功但该账号没有所需权限。请使用只读分析账号，并由数据库管理员授予最小读取权限。',
    tls: 'TLS/SSL 配置或证书验证失败。请检查 TLS 模式、CA 证书、客户端证书/私钥与主机名；不会静默降级为明文连接。',
    timeout: '连接或查询超时。请检查网络、服务器负载与超时配置。',
    network: '无法连接 MySQL 服务器或连接中断。请检查主机、端口、防火墙与服务器状态。',
    'read-only': '数据库会话处于只读状态，拒绝了该语句；这是预期的只读保护。',
    query: '查询被服务器拒绝。请检查 SQL、对象权限与数据库状态。',
    connect: '连接未建立。请检查主机、端口、账号、TLS 与服务器状态。',
  };
  return {
    category,
    code,
    message: `${prefix}（${code ?? 'unknown'}）：${guidance[category] ?? guidance.connect} 原始信息：${raw}`,
  };
}
