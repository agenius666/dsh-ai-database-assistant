/**
 * Redacted classification of a failed database connection attempt.
 *
 * A single "connect failed" message is not actionable: DNS, TCP, SSH, TLS,
 * database authentication, missing databases, permissions, missing CLI clients,
 * unavailable native drivers and version mismatches all used to collapse into
 * one opaque string. This module maps any thrown value (a Node network error, an
 * `ssh2` error wrapped by `SshTunnelError`, a mysql2/pg/tedious/oracledb error,
 * a CLI stderr text or a diagnostic config error) to the stable category set the
 * connection UI renders.
 *
 * Invariants:
 *   * the returned message never contains a resolved credential: known secrets
 *     are scrubbed, and `password=...` / URI userinfo patterns are masked even
 *     when the caller did not pass the secret;
 *   * a useful driver code (ORA-/NJS-, SQLSTATE, MySQL errno/name, SQL Server
 *     error number, Node network code) is preserved, redacted only if it
 *     embedded a secret;
 *   * classification is total: unknown errors become `other` instead of
 *     throwing.
 *
 * @module src/db/connection-errors
 */
import {redactText} from '../core/redact.js';

/**
 * Stable failure categories understood by the service layer and the UI.
 *
 * `tls-cert` / `tls-hostname` / `tls-timeout` keep certificate problems
 * distinguishable from plaintext/TCP failures. `query-timeout` is a statement
 * budget abort, not a connection failure.
 */
export const CONNECTION_FAILURE_CATEGORIES = Object.freeze([
  'dns',
  'tcp',
  'ssh-auth',
  'ssh-host-key',
  'tls-cert',
  'tls-hostname',
  'tls-timeout',
  'auth',
  'database',
  'permission',
  'client',
  'driver',
  'version',
  'timeout',
  'query-timeout',
  'other',
]);

/** Chinese labels for the stable categories (UI/diagnostic reuse). */
export const CONNECTION_FAILURE_LABELS = Object.freeze({
  dns: 'DNS 解析',
  tcp: 'TCP 连接',
  'ssh-auth': 'SSH 认证',
  'ssh-host-key': 'SSH 主机指纹',
  'tls-cert': 'TLS 证书',
  'tls-hostname': 'TLS 主机名',
  'tls-timeout': 'TLS 握手超时',
  auth: '数据库认证',
  database: '数据库/服务不存在',
  permission: '权限不足',
  client: '客户端未安装',
  driver: '驱动不可用',
  version: '版本不兼容',
  timeout: '连接超时',
  'query-timeout': '查询超时',
  other: '其他',
});

/** Human-readable stage labels used in the returned message. */
const STAGE_LABELS = Object.freeze({
  config: '连接配置',
  dns: 'DNS 解析',
  tcp: 'TCP 连接',
  ssh: 'SSH 隧道',
  tls: 'TLS 安全连接',
  auth: '数据库认证与连接',
  database: '数据库连接',
  version: '版本查询',
  query: '查询',
  other: '连接检测',
});

/** Actionable, category-specific guidance. */
const HINTS = Object.freeze({
  dns: '检查主机名拼写与 DNS/网络配置；SSH 隧道模式下由跳板机解析数据库主机名。',
  tcp: '检查主机、端口、防火墙/安全组与服务器监听状态。',
  'ssh-auth': '检查 SSH 用户名、密码/私钥与私钥口令（口令保存在 DSH 凭据中，不在连接配置里）。',
  'ssh-host-key': '核对服务器指纹后显式保存为受信任指纹；插件不会自动信任未知主机，也不会降级信任。',
  'tls-cert': '检查 TLS 模式、CA 证书、客户端证书/私钥与服务器证书链；不会自动降级为明文连接。',
  'tls-hostname': '证书主机名与连接主机不一致；SSH 隧道下请把 TLS 服务器名称设为真实数据库主机名。',
  'tls-timeout': 'TLS 握手超时；检查网络中间设备、服务器负载与连接超时配置。',
  auth: '检查数据库用户名/密码与认证方式；插件不会修改账号或认证策略。',
  database: '检查数据库名/Service Name/SID 是否存在、服务是否已启动。',
  permission: '认证已通过但权限不足；请使用只读分析账号并授予最小读取权限。',
  client: '未找到数据库客户端可执行文件；请安装客户端，或在连接配置中填写绝对路径。',
  driver: '内置驱动不可用或不受支持；请检查插件依赖安装，或改用命令行兼容模式。',
  version: '客户端/驱动与服务器版本不兼容；请升级客户端驱动或服务器版本。',
  timeout: '连接超时；检查网络、服务器负载与连接/查询超时配置。',
  'query-timeout': '查询超过语句超时；这是查询终止，不代表连接配置错误。',
  other: '请检查连接配置，并查看宿主日志中的完整错误。',
});

/** MySQL/mysql2 authentication failures. */
const MYSQL_AUTH_CODES = Object.freeze([
  'ER_ACCESS_DENIED_ERROR',
  'ER_ACCESS_DENIED_NO_PASSWORD_ERROR',
  'ER_MUST_CHANGE_PASSWORD',
  'ER_ACCOUNT_HAS_BEEN_LOCKED',
  '1045',
  '1698',
  '1820',
  '3118',
]);

/** PostgreSQL authentication failures (SQLSTATE). */
const POSTGRES_AUTH_CODES = Object.freeze(['28P01', '28000', '28P02']);

/** Oracle Thin authentication failures. */
const ORACLE_AUTH_CODES = Object.freeze(['ORA-01017', 'ORA-28000', 'ORA-28001', 'ORA-28040', 'ORA-01005']);

/** SQL Server login failures (error numbers, plus the tedious `ELOGIN` code). */
const SQLSERVER_AUTH_CODES = Object.freeze(['18456', '18452', '18470', '18486', '18487', '18488', 'ELOGIN']);

/** Codes that mean "the requested database/service does not exist". */
const DATABASE_CODES = Object.freeze([
  '3D000',
  '1049',
  'ER_BAD_DB_ERROR',
  '4060',
  'ORA-01034',
  'ORA-27101',
  'ORA-12505',
  'ORA-12514',
]);

/** Codes that mean the login worked but the requested operation is denied. */
const PERMISSION_CODES = Object.freeze([
  '42501',
  '1044',
  '1142',
  '1143',
  '1227',
  '1370',
  '229',
  '230',
  '262',
  '300',
  'ORA-01031',
  'ORA-00942',
  // MySQL authorization failures: the login succeeded but the account lacks a
  // database/table/column/procedure privilege. They must not be reported as an
  // authentication failure just because the server wording says "Access denied".
  'ER_DBACCESS_DENIED_ERROR',
  'ER_TABLEACCESS_DENIED_ERROR',
  'ER_COLUMNACCESS_DENIED_ERROR',
  'ER_SPECIFIC_ACCESS_DENIED_ERROR',
  'ER_PROCACCESS_DENIED_ERROR',
]);

/** SQL statements aborted by the statement/query budget. */
const QUERY_TIMEOUT_CODES = Object.freeze([
  '57014',
  'ER_QUERY_TIMEOUT',
  '3024',
  '1222',
  'QUERY_TIMEOUT',
]);

/** TLS code prefixes/shapes emitted by Node's TLS layer and the drivers. */
const TLS_CODE_PATTERN = /^(?:ERR_TLS_|ERR_SSL_|UNABLE_TO_(?:VERIFY|GET_ISSUER)_|CERT_(?:HAS_EXPIRED|NOT_YET_VALID|REVOKED|UNTRUSTED)$|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|HANDSHAKE_(?:NO_SSL_SUPPORT|SSL_ERROR)|ER_SECURE_TRANSPORT_REQUIRED)/u;

/** TLS text that is specific enough to classify without a code. */
const TLS_TEXT_PATTERN = /certificate|self[- ]signed|unable to verify|unable to get issuer|unknown ca|altname|handshake|ssl routines|tlsv1|wrong version number|cert_|bad certificate|bad record mac|decryption failed|bad decrypt|bad password read|provider routines|could not read (?:private key|certificate)|客户端私钥已加密|私钥口令/iu;

/** Version negotiation text from clients/drivers. */
const VERSION_TEXT_PATTERN = /version.*(?:not supported|unsupported|incompatible|mismatch|too (?:old|new))|(?:unsupported|incompatible|unrecognized|invalid).*(?:server|client|protocol) version|protocol version|requires? (?:a )?(?:server|client) version|server version .* is not supported|client v?ersion|版本.*(?:不支持|不兼容|不匹配|过低|过高)/iu;

/**
 * Whether a code looks like a database server error (as opposed to a local
 * socket/filesystem error).
 *
 * @param {string} value candidate code.
 * @returns {boolean} true for ORA-/NJS-/SQLSTATE/numeric/named driver codes.
 */
function isServerCode(value) {
  return /^(?:ORA-\d+|NJS-\d+|DPI-\d+|ER_[A-Z0-9_]+|[0-9]{3,5}|[0-9A-Z]{5})$/u.test(String(value));
}

/**
 * Flatten a thrown value into one redactable text (message + safe detail fields).
 *
 * @param {unknown} error thrown value.
 * @param {number} [depth] recursion depth for wrapped causes.
 * @returns {string} raw text.
 */
function errorTextOf(error, depth = 0) {
  if (error === null || error === undefined) return '';
  if (typeof error === 'string') return error;
  if (error instanceof Error) {
    let text = typeof error.message === 'string' ? error.message : '';
    for (const key of ['detail', 'hint', 'sqlMessage', 'description']) {
      const value = error?.[key];
      if (typeof value === 'string' && value !== '' && !text.includes(value)) {
        text = text === '' ? value : `${text} ${value}`;
      }
    }
    if (depth < 2 && error.cause instanceof Error && error.cause !== error
      && !text.includes(error.cause.message)) {
      const cause = errorTextOf(error.cause, depth + 1);
      if (cause !== '') text = text === '' ? cause : `${text} ${cause}`;
    }
    return text;
  }
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/**
 * Scrub credentials from an error text.
 *
 * @param {unknown} error thrown value.
 * @param {string[]} secrets resolved secrets to remove.
 * @returns {string} redacted text.
 */
function redactErrorText(error, secrets) {
  let text = errorTextOf(error);
  text = redactText(text, secrets);
  text = text
    // `password=value`, `"passphrase": "value"` and similar assignments.
    .replace(/\b(password|passwd|pwd|passphrase|token|secret|api[_-]?key|access[_-]?key)\b(["']?\s*[=:]\s*["']?)([^\s,;，；)）}"']+)/giu, '$1$2***')
    .replace(/\b(password|passwd|pwd|passphrase|token|secret|api[_-]?key)\b\s+(?:is|was)\s+["']?[^\s,;]+/giu, '$1 ***')
    // `scheme://user:password@host`.
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+):[^@\s/]+@/giu, '$1:***@')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu, 'Bearer ***');
  return text.trim();
}

/**
 * Collect every plausible driver/Node code from an error and its text.
 *
 * @param {unknown} error thrown value.
 * @param {string} text redacted error text.
 * @returns {Set<string>} codes.
 */
function collectCodes(error, text) {
  const codes = new Set();
  const add = (value) => {
    if (value === undefined || value === null) return;
    if (typeof value === 'object') return;
    const rawValue = String(value).trim();
    if (rawValue === '' || rawValue.length > 80) return;
    codes.add(rawValue);
  };
  if (error !== null && typeof error === 'object') {
    // The native adapters wrap driver failures in a DriverUnavailableError with
    // the original driver error as `cause`. Walk that chain (bounded) so a
    // wrapped ER_ACCESS_DENIED_ERROR / ER_DBACCESS_DENIED_ERROR / SQLSTATE keeps
    // its code and can be classified from the code instead of only the text.
    let current = error;
    for (let depth = 0; depth < 3 && current !== null && typeof current === 'object'; depth += 1) {
      add(current.code);
      add(current.errno);
      add(current.sqlState);
      add(current.number);
      if (current.errorNum !== undefined && /^\d+$/u.test(String(current.errorNum))) {
        add(`ORA-${String(current.errorNum).padStart(5, '0')}`);
      }
      if (current.info !== null && typeof current.info === 'object') add(current.info.number);
      current = current.cause;
    }
  }
  for (const match of text.matchAll(/\b(ORA-\d{3,5})\b/giu)) codes.add(match[1].toUpperCase());
  for (const match of text.matchAll(/\b((?:NJS|DPI)-\d{2,5})\b/giu)) codes.add(match[1].toUpperCase());
  for (const match of text.matchAll(/\bSQLSTATE\s*(?:code)?\s*[:=]?\s*([0-9A-Z]{5})\b/giu)) codes.add(match[1].toUpperCase());
  return codes;
}

/**
 * Choose the single code worth showing to the user.
 *
 * @param {unknown} error thrown value.
 * @param {Set<string>} codes all collected codes.
 * @returns {string|null} primary code (may be a `CODE (errno n)` composite).
 */
function primaryCode(error, codes) {
  const values = [...codes];
  const first = (predicate) => values.find(predicate) ?? null;
  const oracle = first((value) => /^ORA-\d+$/u.test(value));
  if (oracle !== null) return oracle;
  const oracleNative = first((value) => /^(?:NJS|DPI)-\d+$/u.test(value));
  if (oracleNative !== null) return oracleNative;
  // PostgreSQL/driver SQLSTATE arrives as a five-character string code.
  if (typeof error?.code === 'string' && /^[0-9A-Z]{5}$/u.test(error.code)) return error.code.toUpperCase();
  // MySQL named code: keep errno as well, since both identify the failure.
  if (typeof error?.code === 'string' && /^ER_[A-Z0-9_]+$/u.test(error.code)) {
    const errno = error.errno;
    return errno === undefined || errno === null || String(errno) === ''
      ? error.code
      : `${error.code} (errno ${String(errno)})`;
  }
  // SQL Server numeric error number (tedious `number` or `info.number`).
  const sqlServerNumber = error?.number ?? error?.info?.number;
  if (sqlServerNumber !== undefined && /^\d+$/u.test(String(sqlServerNumber))) return String(sqlServerNumber);
  if (typeof error?.code === 'string' && error.code !== '') return error.code;
  if (error?.errno !== undefined && error.errno !== null && String(error.errno) !== '') return String(error.errno);
  return values.length > 0 ? values[0] : null;
}

/**
 * Classify one connection failure.
 *
 * @param {unknown} error thrown value (any driver/Node/diagnostic error).
 * @param {{
 *   stage?: 'config'|'dns'|'tcp'|'ssh'|'tls'|'auth'|'database'|'version'|'query'|'other',
 *   dialect?: string,
 *   driverMode?: 'cli'|'native',
 *   secrets?: (string|undefined|null)[],
 *   host?: string,
 *   port?: number|string,
 * }} [context] diagnostic context.
 * @returns {{category: string, message: string, hint: string, code: string|null}} classification.
 */
export function classifyConnectionFailure(error, context = {}) {
  const stage = typeof context?.stage === 'string' && context.stage !== '' ? context.stage : 'other';
  const secrets = Array.isArray(context?.secrets)
    ? context.secrets.filter((value) => typeof value === 'string' && value !== '')
    : [];
  const raw = redactErrorText(error, secrets);
  const codes = collectCodes(error, raw);
  const code = primaryCode(error, codes);
  const haystack = `${code ?? ''} ${raw}`;
  const has = (...values) => values.some((value) => codes.has(String(value)));
  const matches = (pattern) => pattern.test(haystack);
  const sshCodes = [...codes].filter((value) => /^SSH_/u.test(value));
  const hasTlsCode = [...codes].some((value) => TLS_CODE_PATTERN.test(value));
  let category;
  let overrideMessage = null;
  // NJS-138 is a known compatibility limit, not a defect: when it is hit the
  // answer must point at the SQL*Plus compatibility mode, keep the user's
  // connection fields, and never switch the driver automatically.
  let driverSwitch = null;
  let overrideHint = null;

  if (error?.name === 'AbortError' || has('ABORT_ERR', 'DRIVER_CANCELLED', 'SSH_CANCELLED')
    || /已取消|cancell?ed by user/iu.test(raw)) {
    category = 'other';
    overrideMessage = '连接检测已取消，未完成全部检查。';
  } else if (sshCodes.some((value) => value.startsWith('SSH_HOST_KEY'))) {
    category = 'ssh-host-key';
  } else if (sshCodes.some((value) => value.startsWith('SSH_AUTH')
    || value === 'SSH_KEY_PASSPHRASE_REQUIRED' || value === 'SSH_KEY_UNREADABLE')) {
    category = 'ssh-auth';
  } else if (sshCodes.includes('SSH_DRIVER_MISSING')
    || /ssh2.*(?:未安装|not installed)|cannot find (?:package|module).*ssh2/iu.test(haystack)) {
    category = 'driver';
  } else if (sshCodes.includes('SSH_TIMEOUT')) {
    category = 'timeout';
  } else if (stage === 'ssh' && /permission denied|authentication failed|all configured authentication/iu.test(raw)) {
    category = 'ssh-auth';
  } else if (sshCodes.some((value) => ['SSH_CONFIG_INVALID', 'SSH_UNSUPPORTED', 'SSH_NOT_ENABLED',
    'SSH_TARGET_UNREWRITABLE', 'SSH_TLS_IDENTITY_UNSUPPORTED', 'SSH_FORWARD_FAILED'].includes(value))) {
    category = 'other';
  } else if (sshCodes.includes('SSH_CONNECT_FAILED')) {
    category = 'tcp';
  } else if (has('DIAG_CLIENT_UNAVAILABLE')) {
    category = 'client';
  } else if (/凭据(?:服务不可用|引用.*未配置)|credential.*(?:unavailable|not configured)/iu.test(raw)) {
    category = stage === 'ssh' ? 'ssh-auth' : 'auth';
  } else if (has('ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'EAI_NONAME', 'ENODATA', 'ESERVFAIL')
    || /getaddrinfo|name or service not known|nodename nor servname|temporary failure in name resolution|dns 解析|dns lookup|dns resolution/iu.test(haystack)) {
    category = 'dns';
  } else if (has('ERR_TLS_CERT_ALTNAME_INVALID')
    || /altname|hostname\/ip does not match|does not match (?:the )?certificate|certificate.*(?:not valid for|does not cover|mismatch)|wrong host/iu.test(haystack)) {
    category = 'tls-hostname';
  } else if (has('ERR_TLS_HANDSHAKE_TIMEOUT') || /tls handshake timeout|tls.*timed? ?out|handshake.*timed? ?out/iu.test(haystack)) {
    category = 'tls-timeout';
  } else if (hasTlsCode || matches(TLS_TEXT_PATTERN)) {
    category = 'tls-cert';
  } else if (has('ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL', 'ECONNABORTED', 'EPIPE', 'ENETDOWN')
    || /connection refused|no route to host|network is unreachable|connection reset|socket hang up|broken pipe|connect ECONN|connection closed/iu.test(haystack)) {
    category = 'tcp';
  } else if (has('NJS-138') || /connections to this database server version are not supported/iu.test(raw)) {
    // Oracle 11.2 and older do not speak a protocol node-oracledb Thin supports.
    category = 'version';
    overrideMessage = 'Oracle 服务器版本不兼容内置 Thin 驱动（NJS-138）：node-oracledb Thin 不支持 Oracle 11.2 等旧版协议。连接信息已保留；请把驱动改为「SQL*Plus 命令行兼容」后重试；不会自动切换驱动，也不会修改 TLS 或认证配置。';
    overrideHint = 'Oracle 11g/11.2 请使用 SQL*Plus 命令行兼容模式（需要本机安装 SQL*Plus）；内置 Thin 只适用于兼容的 Oracle 版本。';
    driverSwitch = {from: 'native', to: 'cli', reason: 'oracle-server-version-incompatible'};
  } else if (has('NJS-500', 'NJS-521', 'ORA-03113', 'ORA-03114', 'ORA-03135', 'ORA-03136')
    || /connection to oracle database was closed or broken|received end-of-file on communication channel/iu.test(haystack)) {
    // The server closed the socket. Reporting this as "database does not exist"
    // (the generic server-code fallback) would send the user to the wrong field:
    // the login never reached the database. Old Oracle listeners close the Thin
    // handshake this way instead of returning NJS-138, so the hint names both.
    category = 'tcp';
    overrideHint = context?.dialect === 'oracle'
      ? '服务器在握手阶段关闭了连接。若目标是 Oracle 11g/11.2 等旧版服务器，内置 Thin 不支持这些版本，请改用 SQL*Plus 命令行兼容模式；监听器或网络不稳定也会产生该错误，请重试。'
      : HINTS.tcp;
  } else if (matches(VERSION_TEXT_PATTERN)) {
    category = 'version';
  } else if ((has('ENOENT') && (error?.syscall === 'spawn' || /spawn\b/iu.test(raw) || /客户端|可执行文件/iu.test(raw)))
    || /spawn .*enoent|command not found|未找到数据库客户端|客户端未安装|可执行文件.*(?:不存在|未找到)|no such file or directory.*(?:psql|mysql|sqlcmd|sqlplus|sqlite3)/iu.test(haystack)) {
    category = 'client';
  } else if (context?.dialect === 'sqlite' && has('ENOENT')) {
    category = 'database';
  } else if (!has(...MYSQL_AUTH_CODES, ...POSTGRES_AUTH_CODES, ...ORACLE_AUTH_CODES, ...SQLSERVER_AUTH_CODES)
    && has(...PERMISSION_CODES)) {
    // An explicit authorization code wins over the generic "Access denied for
    // user" wording: MySQL 1044/1142 and PostgreSQL 42501 mean the login
    // succeeded but the object/statement privilege is missing.
    category = 'permission';
  } else if (has(...MYSQL_AUTH_CODES, ...POSTGRES_AUTH_CODES, ...ORACLE_AUTH_CODES, ...SQLSERVER_AUTH_CODES)
    || /access denied for user|password authentication failed|invalid (?:username|password|authorization)|login failed for user|account .*(?:locked|expired)|authentication failed|authentication plugin|认证失败|用户名或密码|密码错误|密码不正确/iu.test(haystack)) {
    category = 'auth';
  } else if (has(...DATABASE_CODES)
    || /unknown database|database .* does not exist|cannot open (?:the )?(?:database|user default database)|database .* not found|database is not open|数据库.*不存在|服务名.*(?:不存在|未注册)|service .* not registered/iu.test(haystack)) {
    category = 'database';
  } else if (has(...PERMISSION_CODES)
    || /permission denied|insufficient privilege|not authorized|command denied|access denied|没有.*权限|权限不足|无权访问/iu.test(haystack)) {
    category = 'permission';
  } else if (has(...QUERY_TIMEOUT_CODES)
    || (stage === 'query'
      && /query.*(?:timed? ?out|timeout)|statement timeout|canceling statement due to statement timeout|execution timeout|max_execution_time|查询超时|执行超时|query execution was interrupted/iu.test(haystack))) {
    category = 'query-timeout';
  } else if (has('ETIMEDOUT', 'ESOCKETTIMEDOUT', 'PROTOCOL_SEQUENCE_TIMEOUT', 'PROTOCOL_SEQUENCE_IDLE_TIMEOUT')
    || /timed? ?out|timeout|超时/iu.test(haystack)) {
    category = 'timeout';
  } else if (has('DIAG_DRIVER_UNAVAILABLE', 'MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND', 'ERR_DLOPEN_FAILED')
    || /cannot find module|module not found|driver.*(?:not installed|unavailable|unsupported|not available)|原生驱动.*(?:不可用|未安装|未开放)|驱动.*(?:未安装|不可用|不受支持)|尚未开放|not supported by (?:this|the) driver/iu.test(haystack)) {
    category = 'driver';
  } else if (stage === 'dns') {
    category = 'dns';
  } else if (stage === 'tcp') {
    category = 'tcp';
  } else if (stage === 'tls') {
    category = 'tls-cert';
  } else if ((stage === 'auth' || stage === 'database' || stage === 'version')
    && [...codes].some((value) => isServerCode(value))) {
    category = 'database';
  } else {
    category = 'other';
  }

  if (!CONNECTION_FAILURE_CATEGORIES.includes(category)) category = 'other';
  const label = CONNECTION_FAILURE_LABELS[category] ?? CONNECTION_FAILURE_LABELS.other;
  const stageLabel = STAGE_LABELS[stage] ?? STAGE_LABELS.other;
  const detail = overrideMessage ?? (raw === '' ? '未提供错误细节。' : raw);
  const trimmed = detail.length > 800 ? `${detail.slice(0, 800)}…` : detail;
  const message = overrideMessage ?? `${stageLabel}失败（${label}${code === null ? '' : ` · ${code}`}）：${trimmed}`;
  return {
    category,
    message,
    hint: overrideHint ?? HINTS[category] ?? HINTS.other,
    code,
    ...(driverSwitch === null ? {} : {driverSwitch}),
  };
}
