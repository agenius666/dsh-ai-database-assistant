/**
 * Native MySQL adapter (mysql2).
 *
 * Why mysql2: it is pure JavaScript, ships its own protocol implementation,
 * and can stream a result without buffering it. The adapter reproduces the CLI
 * path's safety and value contract:
 *
 *   * `SET SESSION TRANSACTION READ ONLY` is sent before any user SQL, and a
 *     rejected prologue fails the query (no downgrade retry);
 *   * `NO_BACKSLASH_ESCAPES` is forced, matching the lexical guard's assumption;
 *   * DECIMAL/BIGINT are returned as strings (`decimalNumbers: false`,
 *     `supportBigNumbers` + `bigNumberStrings`);
 *   * DATE/DATETIME/TIMESTAMP/TIME are returned as strings (`dateStrings`);
 *   * JSON is returned as its exact text (`jsonStrings`);
 *   * rows are streamed with `rowsAsArray` so duplicate column names survive.
 *
 * The adapter is opt-in in phase 1 (`driverMode: 'native'` plus an explicitly
 * enabled registry); the default remains the CLI adapter.
 *
 * @module src/db/adapters/mysql2
 */
import {connect as netConnect, isIP} from 'node:net';
import {checkServerIdentity as tlsCheckServerIdentity} from 'node:tls';

import {assertReadOnly} from '../../core/sql-safety.js';
import {
  DRIVER_IDS,
  DRIVER_MODE,
  DriverCancelledError,
  DriverQueryError,
  DriverTimeoutError,
  DriverUnavailableError,
  linkAbortSignal,
  probeResult,
  throwIfAborted,
  timeoutOf,
} from '../driver-contract.js';
import {BoundedRows, driverErrorText, mysqlCell, uniqueColumns} from '../driver-values.js';
import {mysqlNativeCapability} from '../driver-capabilities.js';
import {buildMysqlTls} from '../mysql-tls.js';
import {classifyMysqlError} from './mysql-errors.js';

/** Only this mysql2 version was verified for this adapter. */
export const VERIFIED_MYSQL2_VERSION = '3.24.6';

/** Default connect timeout, matching the CLI's `--connect-timeout=10`. */
const CONNECT_TIMEOUT_MS = 10_000;

/** Upper bound for a caller-configured connect timeout. */
const MAX_CONNECT_TIMEOUT_MS = 120_000;

/**
 * Map the whitelisted `customParams` entries to verified mysql2 3.24.6 options.
 *
 * Only mappings confirmed in the installed driver are accepted: `timezone`
 * maps to mysql2's `timezone` option, and `appName` maps to a connection
 * attribute (`connectAttributes.app_name`, merged with mysql2's own
 * attributes). An unknown key or an unsupported timezone value is rejected
 * rather than silently dropped or silently coerced by the driver.
 *
 * @param {object} connection stored source.
 * @returns {{timezone?: string, connectAttributes?: Record<string, string>}} mysql2 options.
 * @throws {Error} on an unverified/invalid parameter.
 */
export function mysqlCustomConnectionOptions(connection) {
  const params = connection?.customParams;
  if (params === undefined || params === null) return {};
  if (typeof params !== 'object' || Array.isArray(params)) {
    throw new Error('MySQL 自定义连接参数必须是键值对象。');
  }
  const options = {};
  for (const [key, raw] of Object.entries(params)) {
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    const value = String(raw).trim();
    if (key === 'timezone') {
      // mysql2 3.24.6 only accepts `local`, `Z` or a ±HH:MM offset. It logs a
      // warning and silently falls back to `Z` for anything else, which would
      // make a stored parameter look applied when it is not.
      if (!/^(?:local|Z|[+-]\d\d:\d\d)$/.test(value)) {
        throw new Error('MySQL 自定义连接参数 timezone 只支持 local、Z 或 ±HH:MM 偏移量（例如 +08:00）；mysql2 会静默忽略其他格式。');
      }
      options.timezone = value;
    } else if (key === 'appName') {
      options.connectAttributes = {app_name: value};
    } else {
      throw new Error(`MySQL 原生驱动 mysql2 3.24.6 无法应用自定义连接参数「${key}」；可用参数：timezone、appName。`);
    }
  }
  return options;
}

/**
 * Build an already-open socket for a fixed endpoint.
 *
 * mysql2 3.24.6 calls a function-valued `stream` option and uses the returned
 * socket directly (it never calls `.connect()` again), so the factory can
 * redirect the TCP endpoint while `host` stays the TLS identity name.
 *
 * @param {string} host real TCP host.
 * @param {number} port real TCP port.
 * @returns {import('node:net').Socket} socket.
 */
export function endpointSocket(host, port) {
  return netConnect({host, port});
}

/**
 * Verify the peer certificate identity for a host mysql2 does not check.
 *
 * mysql2 3.24.6 derives its SNI name from the driver-level `host` and skips the
 * identity check entirely when that host is an IP address (it only calls
 * `tls.checkServerIdentity` for a non-empty `servername`). Without this helper
 * `verify-identity` against an IP endpoint silently degrades to `verify-ca`.
 * The real peer certificate is checked with Node's own identity rules, so IP
 * SAN entries, DNS SAN entries and CN fallback behave exactly like a TLS
 * client's.
 *
 * @param {string} host identity name (IP or DNS) used for the handshake.
 * @param {{getPeerCertificate?: (detailed?: boolean) => object}} [stream] live TLS socket.
 * @returns {Error|null} identity error, or null when the certificate matches.
 */
export function verifyMysqlPeerIdentity(host, stream) {
  const empty = () => Object.assign(
    new Error(`TLS 连接未提供可验证的服务器证书，无法验证身份「${host}」。`),
    {code: 'ERR_TLS_CERT_ALTNAME_INVALID'},
  );
  if (typeof stream?.getPeerCertificate !== 'function') return empty();
  let certificate;
  try {
    certificate = stream.getPeerCertificate(true);
  } catch {
    return empty();
  }
  if (certificate === null || typeof certificate !== 'object' || (certificate.raw === undefined && certificate.subjectaltname === undefined && certificate.subject === undefined)) {
    return empty();
  }
  const error = tlsCheckServerIdentity(host, certificate);
  return error ?? null;
}

/**
 * Native MySQL adapter.
 */
export class Mysql2Adapter {
  /** @type {string} */
  id = DRIVER_IDS.mysqlNative;
  /** @type {string} */
  dialect = 'mysql';
  /** @type {string} */
  mode = DRIVER_MODE.NATIVE;
  /** @type {object} */
  capabilities = Object.freeze({
    stream: true,
    typedValues: true,
    persistentSession: true,
    cancel: 'connection-destroy',
    enforcement: 'session',
  });
  /** @type {() => Promise<object>} */
  #loadDriver;

  /**
   * @param {{loadDriver?: () => Promise<object>}} [options] options.
   */
  constructor(options = {}) {
    this.#loadDriver = options.loadDriver ?? (() => import('mysql2/promise'));
  }

  /**
   * Probe mysql2 availability and the verified version.
   *
   * @returns {Promise<object>} probe result.
   */
  async probe() {
    const base = {
      enforcement: 'session',
      note: 'mysql2 原生驱动：会话级 SET TRANSACTION READ ONLY，DECIMAL/BIGINT/日期以字符串保真，单条语句流式读取',
      driver: this.id,
      mode: this.mode,
    };
    const capability = await mysqlNativeCapability({loadDriver: this.#loadDriver});
    if (capability.available !== true) {
      return probeResult({...base, available: false, reason: capability.reason});
    }
    return probeResult({...base, available: true, executable: `mysql2 ${VERIFIED_MYSQL2_VERSION} (native)`});
  }

  /**
   * Open a native MySQL session and apply the read-only prologue.
   *
   * @param {object} connection connection.
   * @param {{password?: string, tlsKeyPassphrase?: string, signal?: AbortSignal, timeoutMs?: number, queryTimeoutMs?: number}} [context] context.
   * @returns {Promise<object>} session.
   */
  async connect(connection, context = {}) {
    const capability = await mysqlNativeCapability({loadDriver: this.#loadDriver});
    if (capability.available !== true) {
      throw new DriverUnavailableError(capability.reason, {driver: this.id});
    }
    const module = await this.#loadDriver().catch((error) => {
      const classified = classifyMysqlError(error, {stage: 'connect'});
      throw new DriverUnavailableError(classified.message, {driver: this.id, cause: error});
    });
    const mysql = module.default ?? module;
    if (typeof mysql.createConnection !== 'function') {
      throw new DriverUnavailableError('MySQL 原生驱动 mysql2 缺少 createConnection。', {driver: this.id});
    }
    let tls;
    try {
      tls = buildMysqlTls(connection, {tlsKeyPassphrase: context.tlsKeyPassphrase});
    } catch (error) {
      throw new DriverUnavailableError(`MySQL TLS/SSL 配置错误：${driverErrorText(error, [context.password, context.tlsKeyPassphrase])}`, {driver: this.id, cause: error});
    }
    let customOptions;
    try {
      customOptions = mysqlCustomConnectionOptions(connection);
    } catch (error) {
      throw new DriverUnavailableError(`MySQL 连接参数配置错误：${driverErrorText(error, [context.password, context.tlsKeyPassphrase])}`, {driver: this.id, cause: error});
    }
    const {controller, dispose} = linkAbortSignal(context.signal);
    const password = context.password ?? '';
    const endpointHost = connection.host ?? '127.0.0.1';
    const endpointPort = Number.isInteger(connection.port) && connection.port > 0 ? connection.port : 3306;
    // mysql2 derives the TLS SNI/certificate identity from `host` and has no
    // supported `ssl.servername` override in 3.24.6. When a different
    // certificate name is configured, keep the driver-level host as that name
    // and redirect the actual socket to the real endpoint (or to the SSH
    // tunnel's local forwarded port).
    const tlsServerName = tls.mode === 'disabled' ? undefined : tls.serverName;
    const identityHost = tlsServerName ?? endpointHost;
    const tunnelStream = connection.sshTunnelActive === true && Number.isInteger(connection.sshTunnelLocalPort)
      ? () => netConnect({host: connection.sshTunnelLocalHost ?? '127.0.0.1', port: connection.sshTunnelLocalPort})
      : undefined;
    const stream = tunnelStream ?? (tlsServerName !== undefined && tlsServerName !== endpointHost
      ? () => netConnect({host: endpointHost, port: endpointPort})
      : undefined);
    let conn;
    try {
      conn = await mysql.createConnection({
        host: identityHost,
        port: endpointPort,
        user: connection.user ?? 'root',
        password,
        ...(connection.database ? {database: connection.database} : {}),
        charset: 'utf8mb4',
        dateStrings: true,
        supportBigNumbers: true,
        bigNumberStrings: true,
        decimalNumbers: false,
        jsonStrings: true,
        multipleStatements: false,
        connectTimeout: Math.min(MAX_CONNECT_TIMEOUT_MS, timeoutOf(context.timeoutMs, CONNECT_TIMEOUT_MS)),
        ...customOptions,
        ...(tls.ssl === undefined ? {} : {ssl: tls.ssl}),
        ...(stream === undefined ? {} : {stream}),
      });
    } catch (error) {
      try {
        const stream = conn?.connection?.stream;
        if (stream !== undefined && typeof stream.destroy === 'function') stream.destroy();
        else conn?.destroy?.();
      } catch { /* already closed */ }
      dispose();
      const classified = classifyMysqlError(error, {stage: 'connect', secrets: [password, context.tlsKeyPassphrase]});
      throw new DriverUnavailableError(classified.message, {driver: this.id, cause: error});
    }
    // Fail closed: mysql2 3.24.6 skips the certificate identity check when the
    // driver-level host is an IP address, so `verify-identity` would otherwise
    // only verify the chain. The adapter promised identity verification in the
    // UI and diagnostics, therefore the peer is checked here explicitly.
    if (tls.mode === 'verify-identity' && isIP(identityHost) !== 0) {
      const identityError = verifyMysqlPeerIdentity(identityHost, conn?.connection?.stream);
      if (identityError !== null) {
        try {
          const peerStream = conn?.connection?.stream;
          if (peerStream !== undefined && typeof peerStream.destroy === 'function') peerStream.destroy();
          else conn?.destroy?.();
        } catch { /* already closed */ }
        dispose();
        const classified = classifyMysqlError(identityError, {stage: 'connect', secrets: [password, context.tlsKeyPassphrase]});
        throw new DriverUnavailableError(classified.message, {driver: this.id, cause: identityError});
      }
    }
    try {
      // Fail closed: a server that rejects the read-only prologue must not run
      // the user statement under weaker enforcement.
      await conn.query('SET SESSION TRANSACTION READ ONLY');
      await conn.query(
        "SET SESSION sql_mode = TRIM(BOTH ',' FROM CONCAT(@@SESSION.sql_mode, IF(FIND_IN_SET('NO_BACKSLASH_ESCAPES', @@SESSION.sql_mode) > 0, '', ',NO_BACKSLASH_ESCAPES')));",
      );
      // Server-side timeout: destroying the client socket does not stop a
      // server that is still computing (a COUNT over a huge join keeps running
      // for minutes after the client is gone, holding locks that block later
      // DDL). `max_execution_time` makes MySQL abort the statement itself. It
      // only exists on MySQL 5.7.8+, so an older server is tolerated.
      const queryTimeoutMs = timeoutOf(context.queryTimeoutMs, timeoutOf(context.timeoutMs, 30_000));
      const serverTimeoutMs = Math.max(1000, Math.min(Math.trunc(queryTimeoutMs), 2_147_483_647));
      try {
        await conn.query(`SET SESSION max_execution_time = ${serverTimeoutMs}`);
      } catch { /* older server without the variable: client timeout still applies */ }
    } catch (error) {
      try {
        const stream = conn?.connection?.stream;
        if (stream !== undefined && typeof stream.destroy === 'function') stream.destroy();
        else conn?.destroy?.();
      } catch { /* already closed */ }
      dispose();
      const classified = classifyMysqlError(error, {stage: 'prologue', secrets: [password, context.tlsKeyPassphrase]});
      throw new DriverQueryError(classified.message, {driver: this.id, cause: error});
    }
    const session = {
      adapterId: this.id,
      dialect: this.dialect,
      mode: this.mode,
      connection,
      // The statement budget, never the connect budget: a slow query must not
      // be cut because the TCP/TLS handshake was configured for 5 seconds.
      timeoutMs: timeoutOf(context.queryTimeoutMs, timeoutOf(context.timeoutMs, 30_000)),
      tlsMode: tls.mode,
      state: {
        conn,
        controller,
        dispose,
        closed: false,
        active: null,
        errorHandler: null,
        // Needed to abort a server-side statement: MySQL has no in-band cancel,
        // so `KILL QUERY <threadId>` must be issued from a second connection.
        // The factory is what carries the TLS/client-key options; a resolved
        // passphrase is captured only inside the ssl options and is never
        // stored as a session property or written to a receipt.
        mysql,
        password,
        controlOptions: () => ({
          // Through an SSH tunnel the TCP peer is 127.0.0.1, but `host` stays
          // the certificate name so mysql2's TLS SNI and identity check use it.
          // The custom stream is what actually reaches the endpoint; mysql2
          // re-invokes it for the KILL QUERY socket.
          host: identityHost,
          port: endpointPort,
          user: connection.user ?? 'root',
          ...(connection.database ? {database: connection.database} : {}),
          ...(tls.ssl === undefined ? {} : {ssl: tls.ssl}),
          ...(stream === undefined ? {} : {stream}),
        }),
      },
    };
    const errorHandler = (error) => {
      session.state.fatalError = error;
      if (session.state.active !== null) session.state.active.fail(error);
    };
    session.state.errorHandler = errorHandler;
    conn.on('error', errorHandler);
    return session;
  }

  /**
   * Run one statement, buffered only within the caller's row/byte ceilings.
   *
   * @param {object} session session.
   * @param {object} request request.
   * @returns {Promise<object>} run result.
   */
  async query(session, request) {
    const streamed = await this.streamRead(session, request);
    const maxRows = Math.max(1, Number(request.maxRows) || 1);
    return {
      columns: streamed.columns,
      rows: streamed.rows,
      // The buffered path's parser marks a result that fills the ceiling as
      // possibly truncated; keep that receipt semantics for native drivers.
      rowLimitExceeded: streamed.rowLimitExceeded === true || streamed.rows.length >= maxRows,
      truncated: streamed.truncated === true,
      exitCode: 0,
      elapsedMs: streamed.elapsedMs,
      executedSql: streamed.executedSql,
      enforcement: 'session',
      warnings: streamed.warnings,
    };
  }

  /**
   * Stream one statement with bounded memory.
   *
   * @param {object} session session.
   * @param {object} request request.
   * @returns {Promise<object>} streamed result.
   */
  async streamRead(session, request) {
    const label = request.label ?? 'dataset-load';
    const sql = String(request.sql ?? '');
    // Defense in depth: the runner already validated, but an adapter must not
    // execute text it has not checked itself.
    assertReadOnly(sql, 'mysql', label);
    const maxRows = Math.max(1, Number(request.maxRows) || 30_000);
    const maxBytes = Math.max(1, Number(request.maxBytes) || 8 * 1024 * 1024);
    const timeoutMs = timeoutOf(request.timeoutMs, session.timeoutMs);
    const {controller} = session.state;
    if (controller.signal.aborted) throw new DriverCancelledError(`${this.id}: 已取消。`, {driver: this.id});
    const bounded = new BoundedRows({maxRows, maxBytes});
    const started = Date.now();
    const warnings = [];
    /** @type {any} */
    let fields = null;
    let timedOut = false;
    let stopped = false;
    let capStopped = false;
    let streamError = null;
    /**
     * Stop the active stream and connection.
     *
     * Destroying only the connection can leave the async iterator waiting for
     * an end event that never arrives (reproduced with a long cross join);
     * destroying the stream with the reason settles the iterator immediately.
     *
     * @param {Error} reason stop reason.
     * @returns {void}
     */
    const stop = (reason) => {
      stopped = true;
      try { session.state.active?.stream?.destroy(reason); } catch { /* already gone */ }
      destroyQuietly(session);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop(new DriverTimeoutError(`${label}: 查询超时（${timeoutMs}ms），结果不完整。`, {driver: this.id}));
    }, timeoutMs);
    const onAbort = () => {
      // Ask the server to abort before dropping the socket: a cancelled
      // statement must not keep running (and holding locks) on the server.
      void killQueryQuietly(session);
      stop(new DriverCancelledError(`${label}: 已取消。`, {driver: this.id}));
    };
    controller.signal.addEventListener('abort', onAbort, {once: true});
    session.state.active = {
      stream: null,
      fail(error) {
        streamError = error;
        stop(error instanceof Error ? error : new Error(String(error)));
      },
    };
    try {
      throwIfAborted(controller, {driver: this.id, timeoutMs});
      const query = session.state.conn.connection.query({sql, rowsAsArray: true});
      const stream = query.stream();
      session.state.active.stream = stream;
      stream.on('fields', (metadata) => {
        fields = metadata;
        bounded.setColumns(uniqueColumns(metadata.map((field) => field.name)));
      });
      try {
        for await (const values of stream) {
          if (stopped) break;
          if (fields === null) {
            // Defensive: a driver without a fields event cannot map duplicate
            // names safely, so refuse instead of inventing column names.
            throw new Error('MySQL 原生驱动未提供列元数据，拒绝按位置猜测列名。');
          }
          const row = values.map((value, index) => mysqlCell(value, fields[index]));
          const outcome = bounded.push(row);
          if (outcome !== 'added') {
            stopped = true;
            capStopped = true;
            destroyQuietly(session);
            break;
          }
        }
      } catch (error) {
        if (!stopped) throw error;
      }
    } catch (error) {
      if (timedOut) throw new DriverTimeoutError(`${label}: 查询超时（${timeoutMs}ms），结果不完整。`, {driver: this.id});
      if (controller.signal.aborted) throw new DriverCancelledError(`${label}: 已取消。`, {driver: this.id});
      if (error instanceof DriverCancelledError || error instanceof DriverTimeoutError) throw error;
      const classified = classifyMysqlError(error, {stage: 'query', secrets: [request.password]});
      throw new DriverQueryError(`${label}: ${classified.message}`, {driver: this.id, cause: error});
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
      session.state.active = null;
    }
    if (timedOut) throw new DriverTimeoutError(`${label}: 查询超时（${timeoutMs}ms），结果不完整。`, {driver: this.id});
    if (controller.signal.aborted && !bounded.truncated) throw new DriverCancelledError(`${label}: 已取消。`, {driver: this.id});
    if (streamError !== null && !capStopped && !timedOut && !controller.signal.aborted) {
      const classified = classifyMysqlError(streamError, {stage: 'query', secrets: [request.password]});
      throw new DriverQueryError(`${label}: ${classified.message}`, {driver: this.id, cause: streamError});
    }
    if (bounded.rowLimitExceeded) warnings.push('结果超过行数上限，已被截断。');
    if (bounded.byteLimitExceeded) warnings.push('结果超过字节上限，已被截断。');
    return {
      columns: bounded.columns,
      rows: bounded.toObjectRows(),
      truncated: bounded.truncated,
      capReached: bounded.rowLimitExceeded,
      bytesReached: bounded.byteLimitExceeded,
      rowLimitExceeded: bounded.rowLimitExceeded,
      elapsedMs: Date.now() - started,
      executedSql: sql,
      enforcement: 'session',
      consistency: {
        level: 'statement-snapshot',
        note: bounded.truncated
          ? 'mysql2 单条 SELECT 读取期间使用 InnoDB 语句级读视图；因触及行数/字节上限提前终止，结果不完整。非 InnoDB 引擎不提供相同的快照保证。'
          : 'mysql2 单条 SELECT 在 InnoDB 中基于语句级读视图读取，读取期间的数据变更不影响本次结果；MyISAM 等非事务引擎不提供该保证。',
        startedAt: new Date(started).toISOString(),
        finishedAt: new Date().toISOString(),
      },
      warnings,
    };
  }

  /**
   * Cancel by destroying the connection (MySQL has no in-band cancel).
   *
   * @param {object} session session.
   * @returns {Promise<void>} resolves after the connection is destroyed.
   */
  async cancel(session) {
    session.state.controller.abort(new Error('cancelled'));
    await killQueryQuietly(session);
    destroyQuietly(session);
  }

  /**
   * Close the native connection.
   *
   * @param {object} session session.
   * @returns {Promise<void>} resolves after cleanup.
   */
  async close(session) {
    session.state.dispose?.();
    session.state.controller.abort(new Error('closed'));
    const conn = session.state.conn;
    if (conn === undefined || conn === null || session.state.closed) return;
    session.state.closed = true;
    try {
      if (session.state.errorHandler !== null) {
        if (typeof conn.connection?.removeListener === 'function') conn.connection.removeListener('error', session.state.errorHandler);
        else if (typeof conn.removeListener === 'function') conn.removeListener('error', session.state.errorHandler);
      }
    } catch { /* already gone */ }
    // Each runner call owns a short-lived connection. mysql2's `destroy()`
    // aliases `close()`, which only calls `stream.end()`; the socket can stay
    // open forever while the server is still busy with an aborted statement.
    // Destroy the underlying socket directly.
    destroyQuietly(session);
  }
}

/**
 * Ask the server to abort the session's running statement.
 *
 * Best effort by design: the statement may already have finished, the account
 * may lack permission, or the server may be gone. The caller still destroys the
 * socket, so a failed KILL never leaves the plugin waiting.
 *
 * @param {object} session session.
 * @returns {Promise<void>} resolves after the attempt.
 */
async function killQueryQuietly(session) {
  const threadId = Number(session.state.conn?.threadId);
  const {mysql, password, controlOptions} = session.state;
  if (!Number.isInteger(threadId) || threadId <= 0 || mysql === undefined || typeof password !== 'string' || typeof controlOptions !== 'function') return;
  let control = null;
  try {
    control = await mysql.createConnection({...controlOptions(), password, connectTimeout: 2000});
    await control.query(`KILL QUERY ${threadId}`);
  } catch { /* best effort */ } finally {
    try { control?.connection?.stream?.destroy?.(); } catch { /* already gone */ }
    try { control?.destroy?.(); } catch { /* already gone */ }
  }
}

/**
 * Destroy a mysql2 connection without letting a secondary error escape.
 *
 * @param {object} session session.
 * @returns {void}
 */
function destroyQuietly(session) {
  try {
    const core = session.state.conn?.connection;
    if (core?.stream !== undefined && typeof core.stream.destroy === 'function') {
      core.stream.destroy();
      return;
    }
    session.state.conn?.destroy?.();
  } catch { /* already gone */ }
}
