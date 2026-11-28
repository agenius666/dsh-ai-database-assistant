/**
 * Native PostgreSQL adapter (pg).
 *
 * `pg` alone buffers a whole result set for a normal query. To keep the
 * plugin's bounded-memory promise without adding another dependency, this
 * adapter uses a server-side cursor inside a read-only transaction:
 *
 *   BEGIN; SET TRANSACTION READ ONLY;
 *   DECLARE dsh_read_cursor NO SCROLL CURSOR FOR <validated SELECT>;
 *   FETCH FORWARD <batch> FROM dsh_read_cursor;   -- repeated
 *   CLOSE dsh_read_cursor; COMMIT;
 *
 * A cursor is executed once and keeps its own snapshot, so concurrent writes
 * cannot shift a later batch the way OFFSET paging could. Rows and bytes are
 * capped by the shared `BoundedRows` accumulator; an extra row is fetched to
 * distinguish "exactly at the ceiling" from "truncated".
 *
 * Value fidelity: int8/numeric/timestamp/timestamptz/date/time/interval/bit/
 * money/json are parsed as their exact text, not through JS Number or Date.
 *
 * @module src/db/adapters/postgres
 */
import {connect as netConnect} from 'node:net';

import {assertReadOnly, maskSql} from '../../core/sql-safety.js';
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
import {BoundedRows, driverErrorText, pgCell, uniqueColumns} from '../driver-values.js';
import {postgresNativeCapability} from '../driver-capabilities.js';
import {buildPostgresTls} from '../postgres-tls.js';
import {classifyPostgresError} from './pg-errors.js';

/** Only this pg version was verified for this adapter. */
export const VERIFIED_PG_VERSION = '8.23.1';

/** Upper bound for an adaptive FETCH batch (narrow rows over a high-latency link). */
const MAX_FETCH_BATCH = 5000;

/** Rows requested per FETCH. */
// Keep one FETCH batch deliberately small: a single very wide row can already
// approach the byte ceiling, and the accumulator must be able to stop before
// the next batch is materialised.
const FETCH_BATCH = 500;

/** PostgreSQL OIDs that must stay text to preserve precision. */
const RAW_TEXT_OIDS = new Set([
  20, // int8
  1700, // numeric
  1114, // timestamp without time zone
  1184, // timestamp with time zone
  1082, // date
  1083, // time without time zone
  1266, // time with time zone
  1186, // interval
  1560, // bit
  1562, // varbit
  790, // money
  114, // json
  3802, // jsonb
]);

/** Default connect timeout. */
const CONNECT_TIMEOUT_MS = 10_000;

/** Upper bound for a caller-configured connect timeout. */
const MAX_CONNECT_TIMEOUT_MS = 120_000;

/** Default startup application_name when no custom parameter overrides it. */
const DEFAULT_APPLICATION_NAME = 'dsh-ai-database-assistant';

/**
 * Build an already-connecting socket that tolerates pg's second `connect()`.
 *
 * pg's Connection constructor stores the factory result and then calls
 * `stream.connect(port, host)` with the *driver-level* host (the certificate
 * identity). pg 8.23.1 has no host/identity split of its own, so the adapter
 * passes the certificate name as the host and redirects the TCP endpoint here.
 *
 * @param {string} host real TCP host.
 * @param {number} port real TCP port.
 * @returns {import('node:net').Socket} socket.
 */
export function redirectSocket(host, port) {
  const socket = netConnect({host, port});
  // pg calls connect() again on the socket returned by the factory; the real
  // connection is already in progress, so that second call must be a no-op.
  socket.connect = () => socket;
  return socket;
}

/**
 * Resolve the PostgreSQL `application_name` from verified custom parameters.
 *
 * @param {object} connection stored source.
 * @returns {string} application name.
 * @throws {Error} on an unverified parameter.
 */
export function postgresApplicationName(connection) {
  const params = connection?.customParams;
  if (params === undefined || params === null) return DEFAULT_APPLICATION_NAME;
  if (typeof params !== 'object' || Array.isArray(params)) {
    throw new Error('PostgreSQL 自定义连接参数必须是键值对象。');
  }
  let applicationName = DEFAULT_APPLICATION_NAME;
  for (const [key, raw] of Object.entries(params)) {
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    if (key !== 'application_name') {
      throw new Error(`PostgreSQL 原生驱动 pg 8.23.1 无法应用自定义连接参数「${key}」；可用参数：application_name。`);
    }
    applicationName = String(raw).trim();
  }
  return applicationName;
}

/**
 * Native PostgreSQL adapter.
 */
export class PostgresAdapter {
  /** @type {string} */
  id = DRIVER_IDS.postgresNative;
  /** @type {string} */
  dialect = 'postgres';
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
    this.#loadDriver = options.loadDriver ?? (() => import('pg'));
  }

  /**
   * Probe pg availability and the verified version.
   *
   * @returns {Promise<object>} probe result.
   */
  async probe() {
    const base = {
      enforcement: 'session',
      note: 'pg 原生驱动：default_transaction_read_only=on + 只读事务内游标分批读取；numeric/int8/时间类型以文本保真',
      driver: this.id,
      mode: this.mode,
    };
    const capability = await postgresNativeCapability({loadDriver: this.#loadDriver});
    if (capability.available !== true) {
      return probeResult({...base, available: false, reason: capability.reason});
    }
    return probeResult({...base, available: true, executable: `pg ${VERIFIED_PG_VERSION} (native)`});
  }

  /**
   * Open a native PostgreSQL session with session-level read-only defaults.
   *
   * @param {object} connection connection.
   * @param {{password?: string, tlsKeyPassphrase?: string, signal?: AbortSignal, timeoutMs?: number, queryTimeoutMs?: number}} [context] context.
   * @returns {Promise<object>} session.
   */
  async connect(connection, context = {}) {
    const capability = await postgresNativeCapability({loadDriver: this.#loadDriver});
    if (capability.available !== true) {
      throw new DriverUnavailableError(capability.reason, {driver: this.id});
    }
    const module = await this.#loadDriver().catch((error) => {
      const classified = classifyPostgresError(error, {stage: 'connect'});
      throw new DriverUnavailableError(classified.message, {driver: this.id, cause: error});
    });
    const pg = module.default ?? module;
    let tls;
    try {
      tls = buildPostgresTls(connection, {tlsKeyPassphrase: context.tlsKeyPassphrase});
    } catch (error) {
      throw new DriverUnavailableError(`PostgreSQL TLS/SSL 配置错误：${driverErrorText(error, [context.password, context.tlsKeyPassphrase])}`, {driver: this.id, cause: error});
    }
    let applicationName;
    try {
      applicationName = postgresApplicationName(connection);
    } catch (error) {
      throw new DriverUnavailableError(`PostgreSQL 连接参数配置错误：${driverErrorText(error, [context.password, context.tlsKeyPassphrase])}`, {driver: this.id, cause: error});
    }
    const {controller, dispose} = linkAbortSignal(context.signal);
    const password = context.password ?? '';
    // Handshake budget (the runner default applies when unspecified) and the
    // independent per-statement budget. A 60s query must not be cut by a 5s
    // connect timeout.
    const connectTimeoutMs = timeoutOf(context.timeoutMs, CONNECT_TIMEOUT_MS);
    const queryTimeoutMs = timeoutOf(context.queryTimeoutMs, timeoutOf(context.timeoutMs, 30_000));
    const endpointHost = connection.host ?? '127.0.0.1';
    const endpointPort = Number.isInteger(connection.port) && connection.port > 0 ? connection.port : 5432;
    // pg 8.23.1 derives SNI/identity from `host` and overwrites ssl.servername
    // with it, so a certificate name that differs from the TCP endpoint is
    // implemented by keeping `host` as that name and redirecting the stream.
    const tlsServerName = tls.mode === 'disabled' ? undefined : tls.serverName;
    const identityHost = tlsServerName ?? endpointHost;
    const tunnelled = connection.sshTunnelActive === true && Number.isInteger(connection.sshTunnelLocalPort);
    const redirect = tunnelled || (tlsServerName !== undefined && tlsServerName !== endpointHost);
    const client = new pg.Client({
      host: identityHost,
      port: endpointPort,
      user: connection.user ?? 'postgres',
      password,
      ...(connection.database ? {database: connection.database} : {}),
      application_name: applicationName,
      connectionTimeoutMillis: Math.min(MAX_CONNECT_TIMEOUT_MS, connectTimeoutMs),
      statement_timeout: queryTimeoutMs,
      query_timeout: queryTimeoutMs,
      // Explicit ssl object. The connection is built from fields, never from a
      // connection string, so sslmode/sslrootcert cannot override this policy.
      ssl: tls.ssl,
      // The redirect stream reaches the real endpoint (or the tunnel's local
      // forwarded port) while `host` stays the certificate/SNI name.
      ...(redirect
        ? {
            stream: () => redirectSocket(
              tunnelled ? (connection.sshTunnelLocalHost ?? '127.0.0.1') : endpointHost,
              tunnelled ? connection.sshTunnelLocalPort : endpointPort,
            ),
          }
        : {}),
      types: textTypes(pg),
    });
    let sessionRef = null;
    let fatalError = null;
    const errorHandler = (error) => {
      fatalError = error;
      if (sessionRef !== null) sessionRef.state.fatalError = error;
    };
    // Attach before connect(): a socket/handshake error after a failed close or
    // timeout must not surface as an unhandled 'error' event.
    client.on('error', errorHandler);
    try {
      await client.connect();
      // PGOPTIONS did this for psql; the native path sets the same session
      // defaults explicitly. A rejected prologue is fatal, never downgraded.
      await client.query('SET default_transaction_read_only = on');
      await client.query('SET standard_conforming_strings = on');
      await client.query("SET client_encoding = 'UTF8'");
    } catch (error) {
      try { await client.end(); } catch { /* already closed */ }
      dispose();
      const classified = classifyPostgresError(error, {stage: 'connect', secrets: [password]});
      throw new DriverUnavailableError(classified.message, {driver: this.id, cause: error});
    }
    const session = {
      adapterId: this.id,
      dialect: this.dialect,
      mode: this.mode,
      connection,
      // Statement budget (not the handshake budget); a caller-provided request
      // timeout can only lower it.
      timeoutMs: queryTimeoutMs,
      tlsMode: tls.mode,
      state: {
        client,
        controller,
        dispose,
        closed: false,
        inTransaction: false,
        timedOut: false,
        fatalError: null,
        errorHandler: null,
      },
    };
    sessionRef = session;
    session.state.fatalError = fatalError;
    session.state.errorHandler = errorHandler;
    return session;
  }

  /**
   * Run one statement, buffered only within the caller's ceilings.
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
   * Stream one statement through a read-only server-side cursor.
   *
   * @param {object} session session.
   * @param {object} request request.
   * @returns {Promise<object>} streamed result.
   */
  async streamRead(session, request) {
    const label = request.label ?? 'dataset-load';
    const sql = String(request.sql ?? '');
    assertReadOnly(sql, 'postgres', label);
    const maxRows = Math.max(1, Number(request.maxRows) || 30_000);
    const maxBytes = Math.max(1, Number(request.maxBytes) || 8 * 1024 * 1024);
    const timeoutMs = timeoutOf(request.timeoutMs, session.timeoutMs);
    const {controller} = session.state;
    if (controller.signal.aborted) throw new DriverCancelledError(`${this.id}: 已取消。`, {driver: this.id});
    const bounded = new BoundedRows({maxRows, maxBytes});
    const started = Date.now();
    const warnings = [];
    const cursorable = isCursorable(sql);
    let timedOut = false;
    let capStopped = false;
    let failed = false;
    let columnsSet = false;
    let cursorOpen = false;
    let transactionOpen = false;
    const timer = setTimeout(() => {
      timedOut = true;
      session.state.timedOut = true;
      destroyClient(session);
    }, timeoutMs);
    const onAbort = () => destroyClient(session);
    controller.signal.addEventListener('abort', onAbort, {once: true});
    try {
      throwIfAborted(controller, {driver: this.id, timeoutMs});
      await session.state.client.query('BEGIN');
      transactionOpen = true;
      session.state.inTransaction = true;
      // Explicit transaction-level guard in addition to the session default.
      await session.state.client.query('SET TRANSACTION READ ONLY');
      const timeoutValue = Math.max(1, Math.floor(timeoutMs));
      await session.state.client.query(`SET LOCAL statement_timeout = ${timeoutValue}`);
      await session.state.client.query(`SET LOCAL lock_timeout = ${timeoutValue}`);
      await session.state.client.query(`SET LOCAL idle_in_transaction_session_timeout = ${timeoutValue}`);
      let fetchedRows = 0;
      let fetchedBytes = 0;
      const absorb = (result) => {
        if (!columnsSet) {
          bounded.setColumns(uniqueColumns(result.fields.map((field) => field.name)));
          columnsSet = true;
        }
        for (const values of result.rows) {
          if (bounded.rows.length >= maxRows) {
            bounded.rowLimitExceeded = true;
            capStopped = true;
            return;
          }
          const row = values.map((value, index) => pgCell(value, result.fields[index]));
          const outcome = bounded.push(row);
          if (outcome !== 'added') {
            capStopped = true;
            return;
          }
          fetchedRows += 1;
          for (const cell of row) fetchedBytes += cell === null ? 0 : Buffer.byteLength(cell, 'utf8');
        }
      };
      if (cursorable) {
        const cursorSql = String(sql).trim().replace(/;+(\s*--[^\n]*)?\s*$/, '');
        await session.state.client.query(`DECLARE dsh_read_cursor NO SCROLL CURSOR FOR ${cursorSql}`);
        cursorOpen = true;
        for (;;) {
          const remaining = maxRows - bounded.rows.length;
          // A fixed 500-row batch means 400 network round trips for 200,000
          // rows: on a 200 ms link that alone exceeded a 180 s budget. Scale the
          // batch to the observed row size while keeping the same memory bound
          // (half of maxBytes in flight) and the same small first batch, so a
          // wide-row result never buffers more than before.
          const averageBytes = fetchedRows === 0 ? 0 : fetchedBytes / fetchedRows;
          const budgetRows = averageBytes > 0 ? Math.floor((maxBytes * 0.5) / averageBytes) : MAX_FETCH_BATCH;
          // The first batch stays small: row width is still unknown, and a very
          // wide row must not buffer maxBytes worth of data before any limit is
          // observed.
          const batch = fetchedRows === 0 ? FETCH_BATCH : Math.max(1, Math.min(MAX_FETCH_BATCH, budgetRows));
          const fetchCount = Math.min(batch, Math.max(0, remaining) + 1);
          if (fetchCount <= 0) {
            capStopped = true;
            break;
          }
          const result = await session.state.client.query({
            text: `FETCH FORWARD ${fetchCount} FROM dsh_read_cursor`,
            rowMode: 'array',
          });
          absorb(result);
          if (capStopped || result.rows.length === 0) break;
          if (result.rows.length < fetchCount) break;
        }
      } else {
        // SHOW / EXPLAIN cannot be declared as a cursor. Their output is
        // metadata-sized; the bounded accumulator still caps it, and the
        // read-only transaction still guarantees no writes.
        const result = await session.state.client.query({text: sql, rowMode: 'array'});
        absorb(result);
      }
    } catch (error) {
      failed = true;
      if (timedOut || (error?.code === '57014' && !controller.signal.aborted)) {
        session.state.timedOut = true;
        throw new DriverTimeoutError(`${label}: 查询超时（${timeoutMs}ms），结果不完整。`, {driver: this.id});
      }
      if (controller.signal.aborted) throw new DriverCancelledError(`${label}: 已取消。`, {driver: this.id});
      if (error instanceof DriverCancelledError || error instanceof DriverTimeoutError) throw error;
      const classified = classifyPostgresError(error, {stage: 'query', secrets: [request.password]});
      throw new DriverQueryError(`${label}: ${classified.message}`, {driver: this.id, cause: error});
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
      try {
        if (cursorOpen) await session.state.client.query('CLOSE dsh_read_cursor');
      } catch { /* connection may be gone */ }
      try {
        if (transactionOpen && !session.state.client.ended) {
          await session.state.client.query(capStopped || failed ? 'ROLLBACK' : 'COMMIT');
        }
      } catch { /* connection may be gone */ }
      session.state.inTransaction = false;
    }
    if (timedOut) throw new DriverTimeoutError(`${label}: 查询超时（${timeoutMs}ms），结果不完整。`, {driver: this.id});
    if (controller.signal.aborted) throw new DriverCancelledError(`${label}: 已取消。`, {driver: this.id});
    if (session.state.fatalError !== null && !capStopped) {
      const classified = classifyPostgresError(session.state.fatalError, {stage: 'query', secrets: [request.password]});
      throw new DriverQueryError(`${label}: ${classified.message}`, {driver: this.id, cause: session.state.fatalError});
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
        level: cursorable ? 'statement-snapshot' : 'single-statement-buffered',
        note: bounded.truncated
          ? (cursorable ? 'PostgreSQL 只读事务内游标读取；因触及行数/字节上限提前终止，结果不完整。' : 'PostgreSQL 只读事务内直接读取元数据语句；因触及行数/字节上限提前终止，结果不完整。')
          : (cursorable ? 'PostgreSQL 只读事务内游标读取；游标在 DECLARE 时确定结果集，分批 FETCH 不改变快照。' : 'PostgreSQL 只读事务内直接读取 SHOW/EXPLAIN 元数据语句。'),
        startedAt: new Date(started).toISOString(),
        finishedAt: new Date().toISOString(),
      },
      warnings,
    };
  }

  /**
   * Cancel by destroying the connection; pg has no public in-band cancel API.
   *
   * @param {object} session session.
   * @returns {Promise<void>} resolves after the connection is destroyed.
   */
  async cancel(session) {
    session.state.controller.abort(new Error('cancelled'));
    destroyClient(session);
  }

  /**
   * Close the client, rolling back any open transaction.
   *
   * @param {object} session session.
   * @returns {Promise<void>} resolves after cleanup.
   */
  async close(session) {
    const wasAborted = session.state.controller.signal.aborted || session.state.timedOut === true;
    session.state.dispose?.();
    session.state.controller.abort(new Error('closed'));
    if (session.state.closed) return;
    session.state.closed = true;
    if (wasAborted) {
      // A timeout/cancel already tore down the socket; a graceful end() can
      // wait on a server that is still finishing the statement.
      destroyClient(session);
      return;
    }
    try {
      if (session.state.inTransaction) await session.state.client.query('ROLLBACK');
    } catch { /* connection may be gone */ }
    try { await session.state.client.end(); } catch { /* already gone */ }
  }
}

/**
 * Whether a statement can be declared as a PostgreSQL cursor.
 *
 * Only SELECT/WITH/VALUES produce a cursor-compatible result set; SHOW and
 * EXPLAIN use the bounded direct path instead.
 *
 * @param {string} sql validated statement.
 * @returns {boolean} true when a cursor can be used.
 */
function isCursorable(sql) {
  const keyword = /^\s*([A-Za-z_]+)/.exec(maskSql(sql, 'postgres'));
  return keyword !== null && ['SELECT', 'WITH', 'VALUES'].includes(keyword[1].toUpperCase());
}

/**
 * Build the per-client type parser map.
 *
 * `TypeOverrides` accepts an object with `getTypeParser`; the fallback keeps
 * every non-listed OID on pg's own parser.
 *
 * @param {object} pg pg module.
 * @returns {{getTypeParser: (oid: number, format: string) => Function}} parser map.
 */
function textTypes(pg) {
  return {
    getTypeParser(oid, format) {
      if (format === 'text' && RAW_TEXT_OIDS.has(Number(oid))) return (value) => value;
      return pg.types.getTypeParser(oid, format);
    },
  };
}

/**
 * Destroy a client connection without an unhandled rejection.
 *
 * @param {object} session session.
 * @returns {void}
 */
function destroyClient(session) {
  try {
    const client = session.state.client;
    if (client?.connection?.stream !== undefined) client.connection.stream.destroy();
    else client?.end?.().catch?.(() => {});
  } catch { /* already gone */ }
}
