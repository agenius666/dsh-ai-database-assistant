/**
 * Staged connection diagnosis for the draft "test connection" action.
 *
 * The diagnosis answers *where* a connection fails instead of only reporting
 * that it failed. Stages run in this order and are reported exactly once:
 *
 *   config  — dialect support, required fields, effective driver/客户端 availability
 *   dns     — `node:dns/promises` lookup, only for a direct (non-SSH) connection
 *   tcp     — `node:net` connect probe, only for a direct, fixed-port connection
 *   ssh     — real tunnel open + close (or a host-key-only probe when forwarding
 *             is impossible), including host-key verification
 *   tls     — transport-security summary derived from the configured mode and
 *             the actual database result (never claims CLI verification)
 *   auth    — `runner.run(connection, {sql: 'SELECT 1 ...'})`, the real
 *             session/TLS/tunnel path owned by the runner
 *   version — optional server-version query with a safe `null` fallback
 *
 * Every stage that cannot be measured is `skip`/`unknown`, never `pass`.
 * Resources are always released: the SSH probe tunnel is closed in `finally`,
 * the TCP socket is destroyed, and the runner closes its own session/tunnel.
 *
 * The module depends on node builtins and existing plugin modules only; the
 * caller resolves credentials (`password`, `sshSecrets`) so this module never
 * touches the credential store.
 *
 * @module src/db/connection-diagnostic
 */
import {lookup as dnsLookup} from 'node:dns/promises';
import {connect as netConnect, isIP} from 'node:net';

import {classifyConnectionFailure} from './connection-errors.js';
import {DIALECTS} from './dialects.js';
import {defaultDriverMode} from './driver-contract.js';
import {connectionTlsMode, resolveConnectTimeout} from './read.js';
import {openSshTunnel, probeSshHostKey, sshEnabled} from './ssh-tunnel.js';

/** Stable check ids, in display order. */
const CHECK_ORDER = Object.freeze(['config', 'dns', 'tcp', 'ssh', 'tls', 'auth', 'version']);

/** Check labels shown by the connection UI. */
const CHECK_LABELS = Object.freeze({
  config: '连接配置',
  dns: 'DNS 解析',
  tcp: 'TCP 连接',
  ssh: 'SSH 隧道',
  tls: 'TLS 传输安全',
  auth: '数据库认证与 SELECT 1',
  version: '服务器版本',
});

/** DNS resolution budget: bounded independently from the DB connect budget. */
const DNS_TIMEOUT_MIN_MS = 1_000;
const DNS_TIMEOUT_MAX_MS = 10_000;

/** Version text longer than this is not a version string; keep the answer short. */
const VERSION_MAX_CHARS = 160;

/** The real session probe; `SELECT 1` needs a FROM clause on Oracle. */
const PROBE_SQL = Object.freeze({
  oracle: 'SELECT 1 AS ai_database_assistant_probe FROM dual',
  default: 'SELECT 1 AS ai_database_assistant_probe',
});

/** Safe per-dialect version queries (an unreadable version is reported as null). */
const DEFAULT_VERSION_QUERIES = Object.freeze({
  mysql: 'SELECT VERSION() AS ai_database_assistant_version',
  postgres: 'SHOW server_version',
  sqlserver: 'SELECT @@VERSION AS ai_database_assistant_version',
  oracle: 'SELECT banner AS ai_database_assistant_version FROM v$version WHERE ROWNUM = 1',
  sqlite: 'SELECT sqlite_version() AS ai_database_assistant_version',
});

/**
 * Build the standard cancellation error.
 *
 * @returns {Error} abort error with a stable code.
 */
function abortError() {
  const error = new Error('连接检测已取消。');
  error.name = 'AbortError';
  error.code = 'ABORT_ERR';
  return error;
}

/**
 * Build a configuration-stage error with a machine-readable code.
 *
 * @param {string} message actionable message.
 * @param {string} [code] stable code understood by the classifier.
 * @returns {Error} error.
 */
function configError(message, code = 'DIAG_CONFIG_INVALID') {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Race one promise against a timeout and the caller's abort signal.
 *
 * @template T
 * @param {() => Promise<T>} action work to run.
 * @param {{timeoutMs: number, message: string, signal?: AbortSignal}} options limits.
 * @returns {Promise<T>} action result.
 */
function withTimeout(action, options) {
  const {timeoutMs, message, signal} = options;
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const onAbort = () => finish(reject, abortError());
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      callback(value);
    };
    timer = setTimeout(() => {
      const error = new Error(message);
      error.code = 'ETIMEDOUT';
      finish(reject, error);
    }, timeoutMs);
    if (signal?.aborted === true) {
      onAbort();
      return;
    }
    signal?.addEventListener?.('abort', onAbort, {once: true});
    Promise.resolve()
      .then(action)
      .then((value) => finish(resolve, value), (error) => finish(reject, error));
  });
}

/**
 * Effective driver mode for a connection, mirroring the service layer default.
 *
 * @param {object} connection connection.
 * @returns {'cli'|'native'} driver mode.
 */
function effectiveDriverMode(connection) {
  if (connection?.driverMode === 'native' || connection?.driverMode === 'cli') return connection.driverMode;
  return defaultDriverMode(connection?.dialect);
}

/**
 * Effective Oracle identifier mode for a draft or historical connection.
 *
 * @param {object} connection connection.
 * @returns {'service'|'sid'|'tns'|'descriptor'} identifier mode.
 */
function oracleConnectTypeOf(connection) {
  const explicit = connection?.oracleConnectType;
  if (explicit === 'service' || explicit === 'sid' || explicit === 'tns' || explicit === 'descriptor') return explicit;
  if (typeof connection?.oracleTnsAlias === 'string' && connection.oracleTnsAlias !== '') return 'tns';
  if (typeof connection?.oracleConnectString === 'string' && connection.oracleConnectString.trim() !== '') return 'descriptor';
  if (typeof connection?.sid === 'string' && connection.sid !== '') return 'sid';
  return 'service';
}

/**
 * Resolve the TCP port a direct probe should use.
 *
 * @param {object} connection connection.
 * @returns {number|null} port, or null when the target has no fixed local port.
 */
function effectivePort(connection) {
  const port = Number(connection?.port);
  if (Number.isInteger(port) && port > 0) return port;
  if (connection?.dialect === 'sqlserver'
    && typeof connection.sqlserverInstance === 'string' && connection.sqlserverInstance !== '') {
    // Named instances are resolved by the SQL Browser; there is no fixed port.
    return null;
  }
  const fallback = DIALECTS[connection?.dialect]?.defaultPort;
  return Number.isInteger(fallback) && fallback > 0 ? fallback : null;
}

/**
 * Validate the transport target fields of one connection.
 *
 * @param {object} connection connection.
 * @param {object} descriptor dialect descriptor.
 * @returns {void}
 * @throws {Error} configuration error with a stable code.
 */
function validateConnectionFields(connection, descriptor) {
  if (descriptor.file === true) {
    if (typeof connection.file !== 'string' || connection.file.trim() === '') {
      throw configError('SQLite 连接缺少数据库文件路径。');
    }
    if (sshEnabled(connection)) throw configError('SQLite 连接不支持 SSH 隧道。');
    return;
  }
  if (connection.dialect === 'oracle') {
    const type = oracleConnectTypeOf(connection);
    if (connection.oracleConnectType !== undefined && connection.oracleConnectType !== ''
      && !['service', 'sid', 'tns', 'descriptor'].includes(connection.oracleConnectType)) {
      throw configError('Oracle 连接标识类型无效；可选 service、sid、tns、descriptor。');
    }
    if (type === 'tns') {
      if (typeof connection.oracleTnsAlias !== 'string' || connection.oracleTnsAlias.trim() === '') {
        throw configError('Oracle TNS Alias 连接必须填写 Alias，并设置 TNS 配置目录。');
      }
    } else if (type === 'descriptor') {
      if (typeof connection.oracleConnectString !== 'string' || connection.oracleConnectString.trim() === '') {
        throw configError('Oracle 自定义描述符连接必须填写 Easy Connect 或完整描述符。');
      }
    } else {
      if (typeof connection.host !== 'string' || connection.host.trim() === '') {
        throw configError('Oracle 连接必须填写主机名。');
      }
      if (type === 'sid') {
        if (typeof connection.sid !== 'string' || connection.sid.trim() === '') {
          throw configError('Oracle SID 连接必须填写 SID。');
        }
      } else if ((typeof connection.serviceName !== 'string' || connection.serviceName === '')
        && (typeof connection.database !== 'string' || connection.database === '')) {
        throw configError('Oracle Service Name 连接必须填写 Service Name 或数据库名。');
      }
    }
  } else if (typeof connection.host !== 'string' || connection.host.trim() === '') {
    throw configError(`${DIALECTS[connection.dialect]?.label ?? connection.dialect} 连接必须填写主机名。`);
  }
  const port = connection.port;
  if (port !== undefined && port !== null && port !== '') {
    const number = Number(port);
    if (!Number.isInteger(number) || number < 1 || number > 65_535) {
      throw configError('端口必须是 1-65535 的整数。');
    }
  }
  if (connection.dialect === 'sqlserver'
    && typeof connection.sqlserverInstance === 'string' && connection.sqlserverInstance !== ''
    && port !== undefined && port !== null && port !== '') {
    throw configError('SQL Server 命名实例与固定端口不能同时指定；请填写实例名或端口之一。');
  }
  if (sshEnabled(connection)) {
    if (typeof connection.sshHost !== 'string' || connection.sshHost.trim() === '') {
      throw configError('启用 SSH 隧道时必须填写 SSH 主机。');
    }
    if (typeof connection.sshUser !== 'string' || connection.sshUser.trim() === '') {
      throw configError('启用 SSH 隧道时必须填写 SSH 用户名。');
    }
    if (connection.sshAuthMode !== 'password' && connection.sshAuthMode !== 'privateKey') {
      throw configError('SSH 认证方式必须是 password 或 privateKey。');
    }
    if (connection.sshAuthMode === 'privateKey'
      && (typeof connection.sshPrivateKeyPath !== 'string' || connection.sshPrivateKeyPath.trim() === '')) {
      throw configError('私钥认证必须填写 SSH 私钥文件路径。');
    }
    const sshPort = connection.sshPort;
    if (sshPort !== undefined && sshPort !== null && sshPort !== '') {
      const number = Number(sshPort);
      if (!Number.isInteger(number) || number < 1 || number > 65_535) {
        throw configError('SSH 端口必须是 1-65535 的整数。');
      }
    }
  }
}

/**
 * Inspect configuration and resolve the effective driver/transport.
 *
 * Runs the runner's availability probe (driver/client installed) when the
 * runner exposes one, so a missing CLI client or an unavailable native driver
 * is reported before any network work.
 *
 * @param {{
 *   runner: object|null,
 *   connection: object,
 *   signal?: AbortSignal,
 *   details: object,
 *   state: object,
 * }} options inspection options.
 * @returns {Promise<void>} resolves when the configuration is usable.
 * @throws {Error} configuration error with a stable code.
 */
async function inspectConfig(options) {
  const {runner, connection, signal, details, state} = options;
  if (runner === null || typeof runner !== 'object' || typeof runner.run !== 'function') {
    throw configError('数据库执行器未就绪，无法测试连接。');
  }
  const dialect = connection.dialect;
  const descriptor = DIALECTS[dialect];
  if (descriptor === undefined) {
    throw configError(`未知数据库类型：${typeof dialect === 'string' && dialect !== '' ? dialect : '(未填写)'}。`, 'DIAG_UNSUPPORTED_DIALECT');
  }
  if (descriptor.supported !== true) {
    throw configError(`${descriptor.label} 本版未实现，不能测试该连接。`, 'DIAG_UNSUPPORTED_DIALECT');
  }
  state.descriptor = descriptor;
  validateConnectionFields(connection, descriptor);
  let adapter = null;
  const registry = runner.registry;
  if (registry !== null && typeof registry === 'object' && typeof registry.adapterFor === 'function') {
    adapter = registry.adapterFor(connection);
  }
  const driverMode = adapter?.mode === 'native' || adapter?.mode === 'cli'
    ? adapter.mode
    : effectiveDriverMode(connection);
  state.driverMode = driverMode;
  details.driverMode = driverMode;
  let driver = adapter !== null && typeof adapter.id === 'string' && adapter.id !== ''
    ? adapter.id
    : `${dialect}:${driverMode}`;
  let enforcement = descriptor.readOnly ?? 'none';
  if (typeof runner.probe === 'function') {
    let probe = null;
    try {
      probe = await runner.probe(connection, signal);
    } catch {
      probe = null;
    }
    if (probe !== null && typeof probe === 'object') {
      if (typeof probe.enforcement === 'string' && probe.enforcement !== '') enforcement = probe.enforcement;
      if (typeof probe.executable === 'string' && probe.executable !== '') driver = probe.executable;
      else if (typeof probe.driver === 'string' && probe.driver !== '') driver = probe.driver;
      if (probe.available !== true) {
        state.enforcement = enforcement;
        details.driver = driver;
        const reason = typeof probe.reason === 'string' && probe.reason.trim() !== ''
          ? probe.reason.trim()
          : '数据库驱动/客户端不可用。';
        throw configError(reason, driverMode === 'cli' ? 'DIAG_CLIENT_UNAVAILABLE' : 'DIAG_DRIVER_UNAVAILABLE');
      }
    }
  }
  state.driver = driver;
  state.enforcement = enforcement;
  details.driver = driver;
}

/**
 * Default DNS lookup with the resolved address.
 *
 * @param {string} host hostname.
 * @returns {Promise<{address: string, family: number}>} lookup result.
 */
function defaultLookupHost(host) {
  return dnsLookup(host);
}

/**
 * Default TCP connect probe.
 *
 * @param {string} host host.
 * @param {number} port port.
 * @param {{timeoutMs: number, signal?: AbortSignal}} options limits.
 * @returns {Promise<void>} resolves when the TCP handshake succeeds.
 */
function defaultTcpProbe(host, port, options) {
  const {timeoutMs, signal} = options;
  return new Promise((resolve, reject) => {
    let socket = null;
    let settled = false;
    let timer = null;
    const onAbort = () => finish(abortError());
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      try {
        socket?.destroy();
      } catch {
        /* already gone */
      }
      if (error === undefined) resolve();
      else reject(error);
    };
    try {
      socket = netConnect({host, port});
    } catch (error) {
      finish(error);
      return;
    }
    socket.once('connect', () => finish());
    socket.once('error', (error) => finish(error));
    if (signal?.aborted === true) {
      onAbort();
      return;
    }
    signal?.addEventListener?.('abort', onAbort, {once: true});
    timer = setTimeout(() => {
      const error = new Error(`TCP 连接超时（${host}:${port}，${timeoutMs}ms）。`);
      error.code = 'ETIMEDOUT';
      finish(error);
    }, timeoutMs);
  });
}

/**
 * Run the DNS stage.
 *
 * @param {{connection: object, lookupHost: Function, signal?: AbortSignal}} options context.
 * @returns {Promise<{status: string, detail: string, elapsedMs: number}>} check result.
 */
async function checkDns(options) {
  const {connection, lookupHost, signal} = options;
  const startedAt = Date.now();
  const host = String(connection.host ?? '').trim();
  if (isIP(host) !== 0) {
    return {status: 'pass', detail: `主机为 IP 地址（${host}），无需 DNS 解析。`, elapsedMs: Date.now() - startedAt};
  }
  const timeoutMs = Math.max(
    DNS_TIMEOUT_MIN_MS,
    Math.min(resolveConnectTimeout(connection), DNS_TIMEOUT_MAX_MS),
  );
  const result = await withTimeout(() => lookupHost(host, {signal}), {
    timeoutMs,
    signal,
    message: `DNS 解析超时（${host}，${timeoutMs}ms）。`,
  });
  const address = result?.address
    ?? (Array.isArray(result) ? result[0]?.address : undefined);
  return {
    status: 'pass',
    detail: address === undefined || address === ''
      ? `DNS 解析成功：${host}。`
      : `DNS 解析成功：${host} → ${address}。`,
    elapsedMs: Date.now() - startedAt,
  };
}

/**
 * Run the TCP stage.
 *
 * @param {{connection: object, tcpProbe: Function, signal?: AbortSignal}} options context.
 * @returns {Promise<{status: string, detail: string, elapsedMs: number}>} check result.
 */
async function checkTcp(options) {
  const {connection, tcpProbe, signal} = options;
  const startedAt = Date.now();
  const host = String(connection.host ?? '').trim();
  const port = effectivePort(connection);
  if (port === null) {
    return {
      status: 'skip',
      detail: '该连接没有固定端口（命名实例/TNS/描述符由客户端解析），无法执行本地 TCP 探测。',
      elapsedMs: Date.now() - startedAt,
    };
  }
  if (host === '') {
    return {status: 'skip', detail: '缺少主机名，未执行 TCP 探测。', elapsedMs: Date.now() - startedAt};
  }
  const timeoutMs = resolveConnectTimeout(connection);
  await withTimeout(() => tcpProbe(host, port, {signal, timeoutMs}), {
    timeoutMs,
    signal,
    message: `TCP 连接超时（${host}:${port}，${timeoutMs}ms）。`,
  });
  return {status: 'pass', detail: `TCP 连接成功：${host}:${port}。`, elapsedMs: Date.now() - startedAt};
}

/**
 * Resolve the remote database endpoint an SSH tunnel would forward to.
 *
 * @param {object} connection connection.
 * @returns {{host: string, port: number}|null} target, or null when forwarding is not possible.
 */
function sshForwardTarget(connection) {
  const host = typeof connection.sshRemoteHost === 'string' && connection.sshRemoteHost.trim() !== ''
    ? connection.sshRemoteHost.trim()
    : String(connection.host ?? '').trim();
  let port = Number(connection.sshRemotePort);
  if (!Number.isInteger(port) || port <= 0) port = effectivePort(connection) ?? 0;
  if (host === '' || !Number.isInteger(port) || port <= 0) return null;
  return {host, port};
}

/**
 * Run the SSH stage: open and close a real tunnel, or probe the host key only.
 *
 * @param {{
 *   connection: object,
 *   sshSecrets: object,
 *   signal?: AbortSignal,
 *   openTunnel: Function,
 *   probeHostKey: Function,
 * }} options context.
 * @returns {Promise<{status: string, detail: string, elapsedMs: number, fingerprint: string|null, verified: boolean}>} check result.
 */
async function checkSsh(options) {
  const {connection, sshSecrets, signal, openTunnel, probeHostKey} = options;
  const startedAt = Date.now();
  const secrets = {
    ...(typeof sshSecrets?.sshPassword === 'string' && sshSecrets.sshPassword !== ''
      ? {sshPassword: sshSecrets.sshPassword}
      : {}),
    ...(typeof sshSecrets?.sshPrivateKeyPassphrase === 'string' && sshSecrets.sshPrivateKeyPassphrase !== ''
      ? {sshPrivateKeyPassphrase: sshSecrets.sshPrivateKeyPassphrase}
      : {}),
    signal,
    timeoutMs: resolveConnectTimeout(connection),
  };
  const target = sshForwardTarget(connection);
  let tunnel = null;
  try {
    if (target === null) {
      // Oracle TNS/descriptor targets (or a named SQL Server instance) cannot be
      // forwarded to a fixed local port; verify SSH authentication and the host
      // key, and let the database client resolve the real target.
      const fingerprint = await probeHostKey(connection, secrets);
      const pinned = typeof connection.sshHostFingerprint === 'string'
        && connection.sshHostFingerprint.trim() !== '';
      return {
        status: 'pass',
        // Be explicit about what the probe did: with a saved fingerprint it
        // verified it (a mismatch would have thrown before authentication);
        // without one it merely acquired an unverified fingerprint.
        detail: pinned
          ? `SSH 认证通过，主机指纹与保存的指纹一致（${String(fingerprint)}）；远端连接目标由数据库客户端/TNS 解析，未建立转发。`
          : `SSH 认证通过；该连接未保存主机指纹，本次仅获取指纹 ${String(fingerprint)} 供人工核对，未进行指纹比对。远端连接目标由数据库客户端/TNS 解析，未建立转发。`,
        elapsedMs: Date.now() - startedAt,
        fingerprint: typeof fingerprint === 'string' && fingerprint !== '' ? fingerprint : null,
        verified: pinned,
      };
    }
    tunnel = await openTunnel(connection, secrets);
    const observed = typeof tunnel?.fingerprint === 'string' && tunnel.fingerprint !== ''
      ? tunnel.fingerprint
      : (typeof connection.sshHostFingerprint === 'string' && connection.sshHostFingerprint !== ''
        ? connection.sshHostFingerprint
        : null);
    return {
      status: 'pass',
      detail: `SSH 隧道建立成功（转发目标 ${target.host}:${target.port}，主机指纹 ${observed ?? '未返回'}）。`,
      elapsedMs: Date.now() - startedAt,
      fingerprint: observed,
      verified: true,
    };
  } finally {
    if (tunnel !== null) {
      // A close failure must not mask a successful SSH verification, and must
      // never leave the listener open: openSshTunnel's close is idempotent.
      try {
        await tunnel.close();
      } catch {
        /* the tunnel object already released what it could */
      }
    }
  }
}

/**
 * Execute one statement through the runner.
 *
 * CLI transports report failures with a non-zero `exitCode` instead of throwing;
 * convert that into an error so one failure path classifies both transports.
 *
 * @param {object} runner runner.
 * @param {object} connection connection.
 * @param {object} request runner request.
 * @returns {Promise<object>} runner result.
 * @throws {Error} when the transport reports a non-zero exit code.
 */
async function runStatement(runner, connection, request) {
  const result = await runner.run(connection, request);
  if (result !== null && typeof result === 'object'
    && typeof result.exitCode === 'number' && result.exitCode !== 0) {
    const stderr = typeof result.stderr === 'string' ? result.stderr.trim() : '';
    const error = new Error(stderr !== ''
      ? stderr
      : `数据库客户端以非零状态退出（${result.exitCode}）。`);
    error.code = `DB_CLIENT_EXIT_${result.exitCode}`;
    throw error;
  }
  return result;
}

/**
 * Run the database stage: real connect plus `SELECT 1`.
 *
 * @param {{runner: object, connection: object, password?: string, signal?: AbortSignal}} options context.
 * @returns {Promise<{status: string, detail: string, elapsedMs: number, result: object}>} check result.
 */
async function checkDatabase(options) {
  const {runner, connection, password, signal, transient = {}} = options;
  const startedAt = Date.now();
  const sql = PROBE_SQL[connection.dialect] ?? PROBE_SQL.default;
  const result = await runStatement(runner, connection, {
    sql,
    password,
    signal,
    ...transient,
    maxRows: 1,
    label: 'connection-diagnostic',
  });
  const elapsedMs = Date.now() - startedAt;
  return {
    status: 'pass',
    detail: `数据库已连接并执行 SELECT 1（${elapsedMs}ms）。`,
    elapsedMs,
    result,
  };
}

/**
 * Read the first cell of a runner result (object rows or array rows).
 *
 * @param {object} result runner result.
 * @returns {unknown} first cell value, or undefined.
 */
function firstCell(result) {
  const columns = Array.isArray(result?.columns) ? result.columns : [];
  const rows = Array.isArray(result?.rows) ? result.rows : [];
  const row = rows[0];
  if (row === null || row === undefined) return undefined;
  if (Array.isArray(row)) return row[0];
  if (columns.length > 0 && row[columns[0]] !== undefined) return row[columns[0]];
  const keys = Object.keys(row);
  return keys.length === 0 ? undefined : row[keys[0]];
}

/**
 * Normalise a server-version cell into a short display string.
 *
 * @param {unknown} value raw cell.
 * @returns {string|null} version text, or null when unknown.
 */
function normalizeVersion(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).split(/\r?\n/u)[0].trim().replace(/\s+/gu, ' ');
  if (text === '') return null;
  return text.slice(0, VERSION_MAX_CHARS);
}

/**
 * Resolve the version query for a connection.
 *
 * `versionQuery` may be a SQL string, an async/sync function, or `false` to
 * skip the stage.
 *
 * @param {object} connection connection.
 * @param {unknown} versionQuery caller override.
 * @returns {Promise<string|false|null>} SQL, false to skip, or null when the
 *   dialect has no known query.
 */
async function versionSqlOf(connection, versionQuery) {
  if (versionQuery === false) return false;
  if (typeof versionQuery === 'function') {
    const value = await versionQuery(connection);
    if (value === false || value === null || value === undefined) return value === false ? false : null;
    const sql = String(value).trim();
    return sql === '' ? null : sql;
  }
  if (typeof versionQuery === 'string' && versionQuery.trim() !== '') return versionQuery.trim();
  return DEFAULT_VERSION_QUERIES[connection?.dialect] ?? null;
}

/**
 * Run the version stage.
 *
 * A version query is informational: a permission error, timeout or any other
 * failure is reported as `unknown` with `serverVersion: null` and never turns a
 * working connection into a failed test.
 *
 * @param {{
 *   runner: object,
 *   connection: object,
 *   password?: string,
 *   signal?: AbortSignal,
 *   versionQuery?: unknown,
 *   context: object,
 * }} options context.
 * @returns {Promise<{status: string, detail: string, elapsedMs: number, version: string|null}>} check result.
 */
async function checkVersion(options) {
  const {runner, connection, password, signal, versionQuery, context, transient = {}} = options;
  const startedAt = Date.now();
  let sql;
  try {
    sql = await versionSqlOf(connection, versionQuery);
  } catch (error) {
    const classified = classifyConnectionFailure(error, {...context, stage: 'version'});
    return {
      status: 'unknown',
      detail: `版本查询未执行：${classified.message}`,
      elapsedMs: Date.now() - startedAt,
      version: null,
    };
  }
  if (sql === false) {
    return {status: 'skip', detail: '调用方要求跳过版本查询。', elapsedMs: 0, version: null};
  }
  if (sql === null) {
    return {status: 'skip', detail: '没有适用于该数据库类型的版本查询。', elapsedMs: 0, version: null};
  }
  try {
    const result = await runStatement(runner, connection, {
      sql,
      password,
      signal,
      ...transient,
      maxRows: 1,
      label: 'connection-diagnostic-version',
    });
    const version = normalizeVersion(firstCell(result));
    if (version === null) {
      return {status: 'unknown', detail: '版本查询成功但服务器未返回版本信息。', elapsedMs: Date.now() - startedAt, version: null};
    }
    return {status: 'pass', detail: `服务器版本：${version}。`, elapsedMs: Date.now() - startedAt, version};
  } catch (error) {
    const classified = classifyConnectionFailure(error, {...context, stage: 'version'});
    if (classified.category === 'permission') {
      return {
        status: 'unknown',
        detail: `已连接，但当前账号无权读取服务器版本（${classified.code ?? 'permission'}）。`,
        elapsedMs: Date.now() - startedAt,
        version: null,
      };
    }
    if (classified.category === 'timeout' || classified.category === 'query-timeout') {
      return {status: 'unknown', detail: '版本查询超时；连接本身已通过测试。', elapsedMs: Date.now() - startedAt, version: null};
    }
    return {
      status: 'unknown',
      detail: `版本查询未完成：${classified.message}`,
      elapsedMs: Date.now() - startedAt,
      version: null,
    };
  }
}

/**
 * Human-readable TLS summary for `status.reason`.
 *
 * @param {object} details diagnostic details.
 * @returns {string} summary fragment.
 */
function tlsReason(details) {
  if (details.transport === 'file') return '本地文件';
  if (details.transport === 'client-managed') return '传输方式由客户端协商（未确认）';
  if (details.tlsVerified === true) return 'TLS 验证通过';
  if (details.tlsMode === 'required') return 'TLS 已加密（未验证身份）';
  if (details.tlsMode === 'verify-ca') return 'TLS 已加密（未验证主机名）';
  if (details.transport === 'tcp') return '明文连接';
  return '传输方式未确认';
}

/**
 * Derive the TLS check and the transport details from the configured mode and
 * the actual database result.
 *
 * Verification is only claimed when the plugin owns the TLS layer (native
 * driver), the mode is `verify-*`, and the connection+query succeeded. CLI
 * clients decide certificate handling themselves, so their transport is
 * reported as `client-managed` with `tlsVerified: null`.
 *
 * @param {{
 *   connection: object,
 *   driverMode: string|null,
 *   authCheck: {status: string}|undefined,
 *   error: object|null,
 * }} options context.
 * @returns {{status: string, detail: string, tlsMode: string|null, tlsVerified: boolean|null, transport: string|null}} TLS result.
 */
function evaluateTls(options) {
  const {connection, driverMode, authCheck, error} = options;
  if (DIALECTS[connection?.dialect]?.file === true) {
    return {
      status: 'skip',
      detail: 'SQLite 使用本地文件，不涉及网络 TLS。',
      tlsMode: 'disabled',
      tlsVerified: null,
      transport: 'file',
    };
  }
  const knownMode = driverMode === 'native' || driverMode === 'cli';
  const mode = knownMode ? connectionTlsMode(connection, driverMode) : null;
  if (authCheck === undefined) {
    return {status: 'skip', detail: '前置检查未通过，未执行 TLS 检查。', tlsMode: mode, tlsVerified: null, transport: null};
  }
  const cli = driverMode === 'cli';
  if (authCheck.status === 'fail') {
    if (error !== null && typeof error.category === 'string' && error.category.startsWith('tls-')) {
      return {
        status: 'fail',
        detail: error.message,
        tlsMode: mode,
        tlsVerified: false,
        transport: cli ? 'client-managed' : (mode === 'disabled' ? 'tcp' : 'tls'),
      };
    }
    return {
      status: 'unknown',
      detail: '数据库连接未成功，无法确认传输安全。',
      tlsMode: mode,
      tlsVerified: null,
      transport: null,
    };
  }
  if (cli) {
    return {
      status: 'unknown',
      detail: mode === 'disabled'
        ? '插件未接管 TLS；命令行客户端是否加密由客户端与服务器协商，无法确认。'
        : `配置的 TLS 模式为 ${mode}，但命令行客户端自行协商证书验证，无法确认实际结果。`,
      tlsMode: mode,
      tlsVerified: null,
      transport: 'client-managed',
    };
  }
  switch (mode) {
    case 'disabled':
      return {status: 'skip', detail: '连接未使用 TLS（明文传输）。', tlsMode: mode, tlsVerified: false, transport: 'tcp'};
    case 'required':
      return {status: 'pass', detail: 'TLS 已加密，但未验证服务端证书身份。', tlsMode: mode, tlsVerified: false, transport: 'tls'};
    case 'verify-ca':
      return {
        status: 'pass',
        detail: 'TLS 已加密并验证证书链，但未校验证书主机名。',
        tlsMode: mode,
        tlsVerified: false,
        transport: 'tls',
      };
    case 'verify-identity':
      return {status: 'pass', detail: 'TLS 已加密并验证证书链与主机名。', tlsMode: mode, tlsVerified: true, transport: 'tls'};
    case 'verify-dn':
      return {status: 'pass', detail: 'TLS/TCPS 已加密并验证服务端 DN。', tlsMode: mode, tlsVerified: true, transport: 'tls'};
    default:
      return {status: 'unknown', detail: '无法确认该连接的 TLS 模式。', tlsMode: mode, tlsVerified: null, transport: null};
  }
}

/**
 * Build the user-facing status reason for a successful test.
 *
 * @param {{descriptor: object|null, details: object, driver: string|null, version: string|null}} options reason parts.
 * @returns {string} reason text.
 */
function buildReason(options) {
  const {descriptor, details, driver, version} = options;
  const label = descriptor?.label ?? details.dialect ?? '数据库';
  const parts = [version === null ? `${label}（版本未确认）` : `${label} ${version}`];
  if (typeof driver === 'string' && driver !== '') parts.push(driver);
  parts.push(tlsReason(details));
  return parts.join(' · ');
}

/**
 * Diagnose one connection without persisting anything.
 *
 * @param {{
 *   runner: object,
 *   connection: object,
 *   password?: string,
 *   sshSecrets?: {sshPassword?: string, sshPrivateKeyPassphrase?: string},
 *   signal?: AbortSignal,
 *   versionQuery?: string|false|((connection: object) => string|false|Promise<string|false>),
 *   credentials?: object,
 *   lookupHost?: (host: string, options: {signal?: AbortSignal}) => Promise<{address: string, family: number}>,
 *   tcpProbe?: (host: string, port: number, options: {signal?: AbortSignal}) => Promise<void>,
 *   sshOpenTunnel?: (connection: object, secrets: object) => Promise<object>,
 *   sshProbeHostKey?: (connection: object, secrets: object) => Promise<string>,
 * }} input diagnosis input.
 *   `credentials` is accepted for forward compatibility with the service layer;
 *   passwords and SSH secrets are already resolved by the caller and are never
 *   read from the credential store here.
 * @returns {Promise<{
 *   ok: boolean,
 *   checks: {id: string, status: string, label: string, detail: string, elapsedMs: number}[],
 *   details: object,
 *   error: {category: string, message: string, hint: string, code: string|null}|null,
 *   status: {available: boolean, reason: string, enforcement: string, checkedAt: string, details: object},
 * }>} diagnosis result.
 */
export async function diagnoseConnection(input = {}) {
  const startedAt = Date.now();
  const options = input !== null && typeof input === 'object' ? input : {};
  const runner = options.runner ?? null;
  const connection = options.connection !== null && typeof options.connection === 'object'
    ? options.connection
    : {};
  const signal = options.signal;
  const password = typeof options.password === 'string' && options.password !== ''
    ? options.password
    : undefined;
  const sshSecrets = options.sshSecrets !== null && typeof options.sshSecrets === 'object'
    ? options.sshSecrets
    : {};
  const tlsKeyPassphrase = typeof options.tlsKeyPassphrase === 'string' && options.tlsKeyPassphrase !== ''
    ? options.tlsKeyPassphrase
    : undefined;
  const transient = {
    ...(typeof sshSecrets.sshPassword === 'string' && sshSecrets.sshPassword !== ''
      ? {sshPassword: sshSecrets.sshPassword}
      : {}),
    ...(typeof sshSecrets.sshPrivateKeyPassphrase === 'string' && sshSecrets.sshPrivateKeyPassphrase !== ''
      ? {sshPrivateKeyPassphrase: sshSecrets.sshPrivateKeyPassphrase}
      : {}),
    ...(tlsKeyPassphrase === undefined ? {} : {tlsKeyPassphrase}),
  };
  const versionQuery = options.versionQuery;
  const lookupHost = typeof options.lookupHost === 'function' ? options.lookupHost : defaultLookupHost;
  const tcpProbe = typeof options.tcpProbe === 'function' ? options.tcpProbe : defaultTcpProbe;
  const openTunnel = typeof options.sshOpenTunnel === 'function' ? options.sshOpenTunnel : openSshTunnel;
  const probeHostKey = typeof options.sshProbeHostKey === 'function' ? options.sshProbeHostKey : probeSshHostKey;
  const secrets = [password, sshSecrets.sshPassword, sshSecrets.sshPrivateKeyPassphrase, tlsKeyPassphrase]
    .filter((value) => typeof value === 'string' && value !== '');
  const details = {
    dialect: typeof connection.dialect === 'string' && connection.dialect !== '' ? connection.dialect : null,
    serverVersion: null,
    driver: null,
    driverMode: null,
    transport: null,
    tlsMode: null,
    tlsVerified: null,
    ssh: {
      enabled: sshEnabled(connection),
      verified: false,
      fingerprint: sshEnabled(connection)
        && typeof connection.sshHostFingerprint === 'string' && connection.sshHostFingerprint !== ''
        ? connection.sshHostFingerprint
        : null,
    },
    elapsedMs: 0,
  };
  const state = {descriptor: null, driverMode: null, driver: null, enforcement: 'none'};
  const results = new Map();
  const record = (id, result) => {
    results.set(id, result);
  };
  const skipFrom = (id, detail) => {
    const index = CHECK_ORDER.indexOf(id);
    for (const remaining of CHECK_ORDER.slice(index)) {
      if (!results.has(remaining)) record(remaining, {status: 'skip', detail, elapsedMs: 0});
    }
  };
  const classify = (error, stage) => classifyConnectionFailure(error, {
    stage,
    dialect: connection.dialect,
    driverMode: state.driverMode ?? undefined,
    secrets,
    host: connection.host,
    port: connection.port,
  });
  let error = null;

  // ---- config ---------------------------------------------------------------
  const configStartedAt = Date.now();
  try {
    await inspectConfig({runner, connection, signal, details, state});
    record('config', {
      status: 'pass',
      detail: state.driver === null ? '连接配置有效。' : `连接配置有效；驱动 ${state.driver}。`,
      elapsedMs: Date.now() - configStartedAt,
    });
  } catch (caught) {
    error = classify(caught, 'config');
    record('config', {status: 'fail', detail: error.message, elapsedMs: Date.now() - configStartedAt});
    skipFrom('dns', '前置配置检查未通过，未执行。');
  }

  // ---- dns ------------------------------------------------------------------
  if (error === null) {
    const descriptor = state.descriptor;
    if (descriptor.file === true) {
      record('dns', {status: 'skip', detail: 'SQLite 使用本地文件，无需 DNS 解析。', elapsedMs: 0});
    } else if (sshEnabled(connection)) {
      record('dns', {
        status: 'skip',
        detail: 'SSH 隧道模式下由跳板机解析数据库主机名，本机无法直接探测 DNS。',
        elapsedMs: 0,
      });
    } else {
      const startedAtDns = Date.now();
      try {
        record('dns', await checkDns({connection, lookupHost, signal}));
      } catch (caught) {
        error = classify(caught, 'dns');
        record('dns', {status: 'fail', detail: error.message, elapsedMs: Date.now() - startedAtDns});
        skipFrom('tcp', 'DNS 检查未通过，未执行。');
      }
    }
  }

  // ---- tcp ------------------------------------------------------------------
  if (error === null) {
    const descriptor = state.descriptor;
    if (descriptor.file === true) {
      record('tcp', {status: 'skip', detail: 'SQLite 使用本地文件，无需 TCP 连接。', elapsedMs: 0});
    } else if (sshEnabled(connection)) {
      record('tcp', {
        status: 'skip',
        detail: 'SSH 隧道模式下数据库连接经跳板机转发，本机不直接探测数据库端口。',
        elapsedMs: 0,
      });
    } else if (connection.dialect === 'oracle'
      && (oracleConnectTypeOf(connection) === 'tns' || oracleConnectTypeOf(connection) === 'descriptor')) {
      record('tcp', {
        status: 'skip',
        detail: 'TNS Alias/描述符的目标地址由数据库客户端解析，本机无法执行 TCP 探测。',
        elapsedMs: 0,
      });
    } else {
      const startedAtTcp = Date.now();
      try {
        record('tcp', await checkTcp({connection, tcpProbe, signal}));
      } catch (caught) {
        error = classify(caught, 'tcp');
        record('tcp', {status: 'fail', detail: error.message, elapsedMs: Date.now() - startedAtTcp});
        skipFrom('ssh', 'TCP 连接未通过，未执行。');
      }
    }
  }

  // ---- ssh ------------------------------------------------------------------
  if (error === null) {
    if (!sshEnabled(connection)) {
      record('ssh', {status: 'skip', detail: '未启用 SSH 隧道。', elapsedMs: 0});
    } else {
      const startedAtSsh = Date.now();
      try {
        const outcome = await checkSsh({connection, sshSecrets, signal, openTunnel, probeHostKey});
        // `verified` is false only for a fingerprint-acquisition probe: it
        // authenticated to a host with no saved fingerprint, so the SSH stage
        // must not claim the pinned host key was checked.
        details.ssh.verified = outcome.verified !== false;
        if (typeof outcome.fingerprint === 'string' && outcome.fingerprint !== '') {
          details.ssh.fingerprint = outcome.fingerprint;
        }
        record('ssh', {status: outcome.status, detail: outcome.detail, elapsedMs: outcome.elapsedMs});
      } catch (caught) {
        const observed = caught?.details?.observed;
        if (typeof observed === 'string' && observed !== '') details.ssh.fingerprint = observed;
        details.ssh.verified = false;
        error = classify(caught, 'ssh');
        record('ssh', {status: 'fail', detail: error.message, elapsedMs: Date.now() - startedAtSsh});
        skipFrom('tls', 'SSH 检查未通过，未执行。');
      }
    }
  }

  // ---- auth (database connect + SELECT 1) -----------------------------------
  if (error === null) {
    const startedAtAuth = Date.now();
    try {
      const outcome = await checkDatabase({runner, connection, password, signal, transient});
      record('auth', {status: outcome.status, detail: outcome.detail, elapsedMs: outcome.elapsedMs});
    } catch (caught) {
      error = classify(caught, 'auth');
      record('auth', {status: 'fail', detail: error.message, elapsedMs: Date.now() - startedAtAuth});
      skipFrom('version', '数据库连接未通过，未读取服务器版本。');
    }
  }

  // ---- tls (derived, but reported before auth in the check order) -----------
  const authCheck = results.get('auth');
  if (authCheck !== undefined && (authCheck.status === 'pass' || authCheck.status === 'fail')) {
    const tls = evaluateTls({connection, driverMode: state.driverMode, authCheck, error});
    details.tlsMode = tls.tlsMode;
    details.tlsVerified = tls.tlsVerified;
    details.transport = tls.transport;
    record('tls', {status: tls.status, detail: tls.detail, elapsedMs: 0});
  } else if (!results.has('tls')) {
    const tls = evaluateTls({connection, driverMode: state.driverMode, authCheck, error});
    details.tlsMode = tls.tlsMode;
    details.tlsVerified = tls.tlsVerified;
    details.transport = tls.transport;
    record('tls', {status: tls.status, detail: tls.detail, elapsedMs: 0});
  }

  // ---- version --------------------------------------------------------------
  if (error === null && results.get('auth')?.status === 'pass') {
    const outcome = await checkVersion({
      runner,
      connection,
      password,
      signal,
      versionQuery,
      transient,
      context: {
        dialect: connection.dialect,
        driverMode: state.driverMode,
        secrets,
        host: connection.host,
        port: connection.port,
      },
    });
    details.serverVersion = outcome.version ?? null;
    record('version', {status: outcome.status, detail: outcome.detail, elapsedMs: outcome.elapsedMs});
  } else if (!results.has('version')) {
    record('version', {status: 'skip', detail: '数据库连接未通过，未读取服务器版本。', elapsedMs: 0});
  }

  // Any stage that was never reached is reported as skipped, never as a pass.
  for (const id of CHECK_ORDER) {
    if (!results.has(id)) record(id, {status: 'skip', detail: '前置检查未通过，未执行。', elapsedMs: 0});
  }

  const checks = CHECK_ORDER.map((id) => {
    const result = results.get(id);
    return {
      id,
      status: typeof result?.status === 'string' ? result.status : 'skip',
      label: CHECK_LABELS[id],
      detail: typeof result?.detail === 'string' ? result.detail : '',
      elapsedMs: Number.isFinite(result?.elapsedMs) ? Math.max(0, Math.round(result.elapsedMs)) : 0,
    };
  });
  const ok = error === null;
  // A failure may carry an explicit, user-actionable driver suggestion (today:
  // Oracle Thin hitting NJS-138 on an old server). It is surfaced as structured
  // data so the UI can offer the switch without parsing the error text — and it
  // is only ever a suggestion: nothing here changes driverMode automatically.
  if (error !== null && typeof error === 'object' && error.driverSwitch !== null
    && typeof error.driverSwitch === 'object' && typeof error.driverSwitch.to === 'string') {
    details.driverSwitchSuggestion = {
      from: typeof error.driverSwitch.from === 'string' ? error.driverSwitch.from : null,
      to: error.driverSwitch.to,
      reason: typeof error.driverSwitch.reason === 'string' ? error.driverSwitch.reason : null,
    };
  }
  details.elapsedMs = Math.max(0, Date.now() - startedAt);
  const status = {
    available: ok,
    reason: ok
      ? buildReason({descriptor: state.descriptor, details, driver: state.driver, version: details.serverVersion})
      : error.message,
    enforcement: typeof state.enforcement === 'string' && state.enforcement !== '' ? state.enforcement : 'none',
    checkedAt: new Date().toISOString(),
    details,
  };
  return {ok, checks, details, error, status};
}
