/**
 * Oracle Thin error classification.
 *
 * node-oracledb reports ORA-/NJS- messages plus connection/TLS error codes from
 * Node. This module keeps the redacted server text but produces an actionable
 * category; a generic connection failure is never reported as "driver not
 * installed".
 *
 * @module src/db/adapters/oracle-errors
 */
import {driverErrorText} from '../driver-values.js';

/** Oracle errors that indicate authentication/authorization. */
const AUTH_CODES = new Set(['ORA-01017', 'ORA-28000', 'ORA-28001', 'ORA-28040']);
/** Oracle errors for service/TNS/listener/network. */
const NETWORK_CODES = new Set([
  'ORA-12154', 'ORA-12514', 'ORA-12541', 'ORA-12543', 'ORA-12545', 'ORA-12547', 'ORA-12560',
  'ORA-03113', 'ORA-03114', 'ORA-03135', 'ORA-03136',
  // NJS-500/NJS-521 mean the server closed the connection (or sent EOF). That is
  // a transport outcome, not "Thin does not support this feature"; old Oracle
  // listeners close the Thin handshake this way instead of returning NJS-138.
  'NJS-500', 'NJS-521',
  'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'ETIMEDOUT',
]);
/** Oracle TLS/wallet/certificate errors. */
const TLS_CODES = new Set(['ORA-28759', 'ORA-29024', 'ORA-28860', 'ORA-28865', 'ORA-29273']);

/**
 * Extract a stable error code from a node-oracledb/Node error.
 *
 * @param {unknown} error error.
 * @returns {string|null} code.
 */
function codeOf(error) {
  if (error === null || error === undefined) return null;
  if (typeof error.code === 'string') return error.code;
  if (typeof error.errorNum === 'number') return `ORA-${String(error.errorNum).padStart(5, '0')}`;
  const match = /(?:ORA|NJS|DPI)-\d{5}/i.exec(error.message ?? '');
  return match === null ? null : match[0].toUpperCase();
}

/**
 * Classify an Oracle Thin error.
 *
 * @param {unknown} error error.
 * @param {{stage?: 'connect'|'prologue'|'query'|'lob', secrets?: string[]}} [options] context.
 * @returns {{category: string, code: string|null, message: string}} classification.
 */
export function classifyOracleError(error, options = {}) {
  const stage = options.stage ?? 'query';
  const secrets = Array.isArray(options.secrets) ? options.secrets : [];
  const raw = driverErrorText(error, secrets);
  const code = codeOf(error);
  const text = `${code ?? ''} ${raw}`;
  const prefix = stage === 'connect'
    ? 'Oracle 原生连接失败'
    : stage === 'prologue'
      ? 'Oracle 只读/NLS 会话初始化失败（用户 SQL 未执行）'
      : stage === 'lob'
        ? 'Oracle 大字段读取失败'
        : 'Oracle 原生查询失败';
  let category;
  if (TLS_CODES.has(code) || /wallet|certificate|SSL|TLS|TCPS/i.test(text) && /ORA-28|ORA-29/.test(text)) {
    category = 'tls';
  } else if (AUTH_CODES.has(code) || /invalid username\/password|account is locked|password authentication/i.test(text)) {
    category = 'auth';
  } else if (code === 'ORA-01031' || code === 'ORA-00942' || /insufficient privileges|table or view does not exist|permission denied/i.test(text)) {
    category = 'permission';
  } else if (code === 'ORA-01013' || /user requested cancel|operation timed out|timeout/i.test(text)) {
    category = 'cancelled';
  } else if (NETWORK_CODES.has(code) || /listener|TNS:|cannot connect|connection refused|network|connect timeout|closed the connection/i.test(text)) {
    category = code === 'ETIMEDOUT' || /timeout/i.test(text) ? 'timeout' : 'network';
  } else if (code === 'ORA-00936' || code === 'ORA-01756' || /syntax error|invalid SQL/i.test(text)) {
    category = 'query';
  } else if (code === 'NJS-506' || code === 'NJS-507') {
    // A TCPS handshake failure is a TLS outcome, not "Thin does not support this
    // feature": it is produced by a wrong port (no TCPS listener), a missing or
    // wrong trust root, or a server DN mismatch. Say so instead of pointing the
    // user at the driver.
    category = 'tls';
    return {
      category,
      code,
      message: `${prefix}（${code}）：TCPS/TLS 握手失败。请确认目标端口提供 TCPS 监听（常用 2484）、Wallet 目录或 SYSTEM 信任根可用、服务端 DN 与证书一致；不会自动降级为明文。原始信息：${raw}`,
    };
  } else if (code === 'NJS-138' || /connections to this database server version are not supported/i.test(text)) {
    // Known compatibility limit, not a product defect: node-oracledb Thin does
    // not speak the wire protocol of Oracle 11.2 and older servers. The answer
    // must keep the user's connection fields untouched and point at SQL*Plus;
    // it must never switch the driver on its own.
    category = 'unsupported';
    return {
      category,
      code: code ?? 'NJS-138',
      serverVersionIncompatible: true,
      message: `${prefix}（${code ?? 'NJS-138'}）：Oracle 服务器版本不兼容内置 Thin 驱动（Oracle 11g/11.2 等旧版不在 node-oracledb Thin 支持范围内）。已保留你填写的连接信息；请把「驱动方式」改为 SQL*Plus 命令行兼容模式后重试；不会自动切换驱动，也不会修改 TLS 或认证配置。原始信息：${raw}`,
    };
  } else if (code?.startsWith('NJS-') || /thin mode|not supported/i.test(text)) {
    category = 'unsupported';
  } else if (stage === 'connect') {
    category = 'connect';
  } else {
    category = 'query';
  }
  const guidance = {
    auth: '账号或密码认证失败，或账号被锁定。请检查 Oracle 用户、凭据与账号状态；不会修改数据库账号。',
    permission: '账号权限不足或对象不存在。请使用只读分析账号并确认对象已授权。',
    tls: 'TLS/TCPS/Wallet/证书配置失败。请检查 Wallet、服务端 DN、CA 与证书主机名；不会自动降级为明文。',
    cancelled: 'Oracle 调用被取消或超时；这不代表结果完整。',
    timeout: 'Oracle 连接或查询超时。请检查网络、监听器与超时配置。',
    network: '无法连接 Oracle 监听器或连接中断。请检查主机、端口、Service Name/SID、TNS 与防火墙。',
    query: 'SQL 被 Oracle 拒绝。请检查语法、对象和权限。',
    unsupported: '当前 Thin 模式不支持该连接/特性；请改用命令行兼容模式或调整连接配置。',
    connect: '连接未建立。请检查连接字符串、认证、TLS/Wallet 与服务器状态。',
  };
  return {
    category,
    code,
    message: `${prefix}（${code ?? 'unknown'}）：${guidance[category] ?? guidance.connect} 原始信息：${raw}`,
  };
}
