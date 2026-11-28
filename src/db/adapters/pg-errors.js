/**
 * PostgreSQL native error classification.
 *
 * Keeps SQLSTATE and the redacted server text, while producing an actionable
 * category so authentication, authorization, missing database, TLS, network,
 * timeout, cancellation and query errors are not collapsed into one message.
 *
 * @module src/db/adapters/pg-errors
 */
import {driverErrorText} from '../driver-values.js';

/** TLS errors emitted by Node's TLS layer. */
const TLS_CODES = new Set([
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
]);

/** Network-level Node errors and PostgreSQL connection exceptions. */
const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ETIMEDOUT',
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '08007',
  '08P01',
  '57P01',
  '57P02',
  '57P03',
]);

/**
 * Classify a pg/Node error.
 *
 * @param {unknown} error error.
 * @param {{stage?: 'connect'|'prologue'|'query', secrets?: string[]}} [options] context.
 * @returns {{category: string, code: string|number|null, message: string}} classification.
 */
export function classifyPostgresError(error, options = {}) {
  const stage = options.stage ?? 'query';
  const secrets = Array.isArray(options.secrets) ? options.secrets : [];
  const raw = driverErrorText(error, secrets);
  const code = error?.code ?? error?.errno ?? null;
  const text = `${String(code ?? '')} ${raw}`;
  const prefix = stage === 'connect'
    ? 'PostgreSQL 原生连接失败'
    : stage === 'prologue'
      ? 'PostgreSQL 只读会话初始化失败（用户 SQL 未执行）'
      : 'PostgreSQL 原生查询失败';
  let category;
  if (code === '28P01' || code === '28000' || code === '28P02' || /password authentication failed|pg_hba\.conf rejects|invalid authorization|role .* does not exist/i.test(text)) {
    category = 'auth';
  } else if (code === '3D000' || /database .* does not exist/i.test(text)) {
    category = 'database-not-found';
  } else if (code === '42501' || /permission denied|insufficient privilege/i.test(text)) {
    category = 'permission';
  } else if (TLS_CODES.has(code) || /certificate|self.signed|altname|issuer|handshake/i.test(text)) {
    category = 'tls';
  } else if (code === '57014' || /canceling statement due to|query canceled|statement timeout/i.test(text)) {
    category = 'cancelled';
  } else if (code === 'ETIMEDOUT' || /timeout expired|connection timeout|timeout exceeded/i.test(text)) {
    category = 'timeout';
  } else if (NETWORK_CODES.has(code) || /ECONN|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|socket hang up|connection terminated|server closed the connection/i.test(text)) {
    category = 'network';
  } else if (code === '25006' || /cannot execute .* in a read-only transaction|read-only transaction/i.test(text)) {
    category = 'read-only';
  } else {
    category = stage === 'query' ? 'query' : 'connect';
  }
  const guidance = {
    auth: '账号或密码认证失败。请检查连接配置、DSH 凭据与 pg_hba.conf；不会修改数据库账号或认证策略。',
    'database-not-found': '目标数据库不存在。请检查数据库名或服务端配置。',
    permission: '认证成功但账号没有所需权限。请使用只读分析账号并授予最小读取权限。',
    tls: 'TLS/SSL 配置或证书验证失败。请检查 TLS 模式、CA、客户端证书/私钥与主机名；不会静默降级为明文连接。',
    timeout: '连接或查询超时。请检查网络、服务器负载与超时配置。',
    network: '无法连接 PostgreSQL 服务器或连接中断。请检查主机、端口、pg_hba.conf、防火墙与服务器状态。',
    cancelled: '查询被取消或超过语句超时；这是查询终止，不代表结果完整。',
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
