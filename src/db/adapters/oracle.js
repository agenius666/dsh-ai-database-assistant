/**
 * Native Oracle adapter (node-oracledb Thin mode).
 *
 * Thin mode is pure JavaScript: it speaks Oracle Net directly and needs no
 * Instant Client, no `sqlplus`, and no native addon. The adapter fetches a
 * result set in batches (`getRows`) instead of materialising the whole result,
 * and renders NUMBER/DATE/TIMESTAMP/CLOB as text so high-precision values are
 * not routed through JS Number/Date.
 *
 * Read-only enforcement is stronger than the existing `sqlplus` path: the
 * connection sets deterministic NLS formats, then each read runs inside
 * `SET TRANSACTION READ ONLY` and is rolled back afterwards. A rejected
 * read-only transaction fails the query; it is never retried without it.
 *
 * @module src/db/adapters/oracle
 */
import {createRequire} from 'node:module';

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
import {BoundedRows, driverErrorText, oracleCell, uniqueColumns} from '../driver-values.js';
import {oracleNativeCapability} from '../driver-capabilities.js';
import {buildOracleConnect} from '../oracle-connect.js';
import {classifyOracleError} from './oracle-errors.js';
import {installExactOracleDateReader} from '../oracle-values.js';

/** Only this node-oracledb version was verified for this adapter. */
export const VERIFIED_ORACLEDB_VERSION = '26.0.0';

/** Rows requested per getRows call. */
const FETCH_BATCH = 500;

/** Per-field LOB/text materialisation ceiling (bytes for BLOB, chars for CLOB). */
const MAX_FIELD_BYTES = 256 * 1024;

/** Default connect timeout. */
const CONNECT_TIMEOUT_MS = 10_000;

/** Upper bound for a caller-configured connect timeout. */
const MAX_CONNECT_TIMEOUT_MS = 120_000;

/**
 * Native Oracle adapter.
 */
export class OracleAdapter {
  /** @type {string} */
  id = DRIVER_IDS.oracleNative;
  /** @type {string} */
  dialect = 'oracle';
  /** @type {string} */
  mode = DRIVER_MODE.NATIVE;
  /** @type {object} */
  capabilities = Object.freeze({
    stream: true,
    typedValues: true,
    persistentSession: true,
    cancel: 'break',
    enforcement: 'session',
  });
  /** @type {() => Promise<object>} */
  #loadDriver;

  /**
   * @param {{loadDriver?: () => Promise<object>}} [options] options.
   */
  constructor(options = {}) {
    this.#loadDriver = options.loadDriver ?? (() => import('oracledb'));
  }

  /**
   * Probe node-oracledb Thin availability and the verified version.
   *
   * @returns {Promise<object>} probe result.
   */
  async probe() {
    const base = {
      enforcement: 'session',
      note: 'node-oracledb Thin：无需 Instant Client/sqlplus；只读事务内分批 getRows，NUMBER/日期以字符串保真，LOB 受单字段上限约束',
      driver: this.id,
      mode: this.mode,
    };
    const capability = await oracleNativeCapability({loadDriver: this.#loadDriver});
    if (capability.available !== true) {
      return probeResult({...base, available: false, reason: capability.reason});
    }
    return probeResult({...base, available: true, executable: `oracledb ${VERIFIED_ORACLEDB_VERSION} (Thin)`});
  }

  /**
   * Open a native Oracle session and pin deterministic NLS formats.
   *
   * @param {object} connection connection.
   * @param {{password?: string, signal?: AbortSignal, timeoutMs?: number, queryTimeoutMs?: number}} [context] context.
   * @returns {Promise<object>} session.
   */
  async connect(connection, context = {}) {
    // Render DATE/TIMESTAMP from the raw TNS bytes (microsecond-exact) instead
    // of the driver's millisecond Date, which loses FF6 digits.
    installExactOracleDateReader();
    const capability = await oracleNativeCapability({loadDriver: this.#loadDriver});
    if (capability.available !== true) {
      throw new DriverUnavailableError(capability.reason, {driver: this.id});
    }
    const module = await this.#loadDriver().catch((error) => {
      const classified = classifyOracleError(error, {stage: 'connect'});
      throw new DriverUnavailableError(classified.message, {driver: this.id, cause: error});
    });
    const oracledb = module.default ?? module;
    let target;
    try {
      target = buildOracleConnect(connection);
    } catch (error) {
      throw new DriverUnavailableError(`Oracle 连接配置错误：${driverErrorText(error, [context.password])}`, {driver: this.id, cause: error});
    }
    const {controller, dispose} = linkAbortSignal(context.signal);
    const password = context.password ?? '';
    const connectTimeoutMs = timeoutOf(context.timeoutMs, CONNECT_TIMEOUT_MS);
    const queryTimeoutMs = timeoutOf(context.queryTimeoutMs, timeoutOf(context.timeoutMs, 30_000));
    let conn;
    try {
      conn = await oracledb.getConnection({
        user: connection.user ?? '',
        password,
        connectString: target.connectString,
        ...target.options,
      });
      if (conn.thin !== true) {
        throw new Error('Oracle 连接未处于 Thin 模式；本插件不会调用全局 initOracleClient()。');
      }
      // Some node-oracledb builds surface asynchronous socket errors as an
      // 'error' event; keep one listener so a close/race cannot crash DSH.
      conn.on?.('error', () => {});
      // The handshake uses the connect budget only...
      conn.callTimeout = Math.min(MAX_CONNECT_TIMEOUT_MS, connectTimeoutMs);
      await conn.execute("ALTER SESSION SET NLS_DATE_FORMAT = 'YYYY-MM-DD HH24:MI:SS'");
      await conn.execute("ALTER SESSION SET NLS_TIMESTAMP_FORMAT = 'YYYY-MM-DD HH24:MI:SS.FF6'");
      await conn.execute("ALTER SESSION SET NLS_TIMESTAMP_TZ_FORMAT = 'YYYY-MM-DD HH24:MI:SS.FF6 TZH:TZM'");
      await conn.execute("ALTER SESSION SET NLS_NUMERIC_CHARACTERS = '.,'");
      // ...and normal statements use the independent query budget.
      conn.callTimeout = queryTimeoutMs;
    } catch (error) {
      try { await conn?.close(); } catch { /* already closed */ }
      dispose();
      const classified = classifyOracleError(error, {stage: 'connect', secrets: [password]});
      throw new DriverUnavailableError(classified.message, {driver: this.id, cause: error});
    }
    return {
      adapterId: this.id,
      dialect: this.dialect,
      mode: this.mode,
      connection,
      timeoutMs: queryTimeoutMs,
      tlsMode: target.tlsMode,
      state: {
        oracledb,
        conn,
        controller,
        dispose,
        connectTimeoutMs,
        closed: false,
        inTransaction: false,
        busy: false,
        timedOut: false,
      },
    };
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
   * Stream one statement through a bounded result set.
   *
   * @param {object} session session.
   * @param {object} request request.
   * @returns {Promise<object>} streamed result.
   */
  async streamRead(session, request) {
    const label = request.label ?? 'dataset-load';
    const sql = String(request.sql ?? '');
    assertReadOnly(sql, 'oracle', label);
    const maxRows = Math.max(1, Number(request.maxRows) || 30_000);
    const maxBytes = Math.max(1, Number(request.maxBytes) || 8 * 1024 * 1024);
    const timeoutMs = timeoutOf(request.timeoutMs, session.timeoutMs);
    const {controller, oracledb, conn} = session.state;
    if (controller.signal.aborted) throw new DriverCancelledError(`${this.id}: 已取消。`, {driver: this.id});
    if (session.state.busy) throw new Error('Oracle 原生连接同一时间只允许一条语句。');
    session.state.busy = true;
    const maxFieldBytes = Math.max(1, Math.min(Number(request.maxFieldBytes) || MAX_FIELD_BYTES, maxBytes));
    const bounded = new BoundedRows({maxRows, maxBytes});
    let fieldTruncated = false;
    const started = Date.now();
    const warnings = [];
    let timedOut = false;
    let capStopped = false;
    let resultSet = null;
    let inTransaction = false;
    conn.callTimeout = timeoutMs;
    const timer = setTimeout(() => {
      timedOut = true;
      session.state.timedOut = true;
      breakQuietly(conn);
    }, timeoutMs);
    const onAbort = () => breakQuietly(conn);
    controller.signal.addEventListener('abort', onAbort, {once: true});
    try {
      throwIfAborted(controller, {driver: this.id, timeoutMs});
      // A previous read-only transaction must end before a new one can start.
      if (session.state.inTransaction) {
        try { await conn.rollback(); } catch { /* already gone */ }
        session.state.inTransaction = false;
      }
      await conn.execute('SET TRANSACTION READ ONLY');
      inTransaction = true;
      session.state.inTransaction = true;
      // SQL*Plus strips a trailing semicolon before sending; execute() would
      // reject it with ORA-00911. Keep the original text in the receipt.
      const executableSql = sql.trim().replace(/;+(\s*--[^\n]*)?\s*$/, '');
      const result = await conn.execute(executableSql, [], {
        resultSet: true,
        outFormat: oracledb.OUT_FORMAT_ARRAY,
        fetchArraySize: FETCH_BATCH,
        fetchTypeHandler: (metadata) => textFetch(metadata, oracledb),
      });
      resultSet = result.resultSet ?? null;
      if (resultSet === null) {
        // A statement without a result set is not a read query the assistant
        // can use; refuse rather than pretending the empty result is complete.
        throw new Error('Oracle 语句没有返回结果集。');
      }
      const metadata = result.metaData ?? resultSet.metaData ?? [];
      bounded.setColumns(uniqueColumns(metadata.map((column) => column.name)));
      for (;;) {
        const remaining = maxRows - bounded.rows.length;
        const fetchCount = Math.min(FETCH_BATCH, Math.max(0, remaining) + 1);
        if (fetchCount <= 0) {
          capStopped = true;
          break;
        }
        const rows = await resultSet.getRows(fetchCount);
        if (rows.length === 0) break;
        for (const values of rows) {
          if (bounded.rows.length >= maxRows) {
            bounded.rowLimitExceeded = true;
            capStopped = true;
            break;
          }
          const row = [];
          for (let index = 0; index < values.length; index += 1) {
            const cell = await materializeCell(values[index], metadata[index], oracledb, maxFieldBytes);
            if (cell.truncated) fieldTruncated = true;
            row.push(cell.text);
          }
          const outcome = bounded.push(row);
          if (outcome !== 'added') {
            capStopped = true;
            break;
          }
        }
        if (capStopped) break;
        if (rows.length < fetchCount) break;
      }
    } catch (error) {
      if (timedOut) throw new DriverTimeoutError(`${label}: 查询超时（${timeoutMs}ms），结果不完整。`, {driver: this.id});
      if (controller.signal.aborted) throw new DriverCancelledError(`${label}: 已取消。`, {driver: this.id});
      if (error instanceof DriverCancelledError || error instanceof DriverTimeoutError) throw error;
      const classified = classifyOracleError(error, {stage: 'query', secrets: [request.password]});
      throw new DriverQueryError(`${label}: ${classified.message}`, {driver: this.id, cause: error});
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
      try { await resultSet?.close(); } catch { /* already closed */ }
      try {
        if (inTransaction) await conn.rollback();
      } catch { /* connection may be gone */ }
      session.state.inTransaction = false;
      session.state.busy = false;
    }
    if (timedOut) throw new DriverTimeoutError(`${label}: 查询超时（${timeoutMs}ms），结果不完整。`, {driver: this.id});
    if (controller.signal.aborted) throw new DriverCancelledError(`${label}: 已取消。`, {driver: this.id});
    if (bounded.rowLimitExceeded) warnings.push('结果超过行数上限，已被截断。');
    if (bounded.byteLimitExceeded) warnings.push('结果超过字节上限，已被截断。');
    if (fieldTruncated) warnings.push(`单个大字段超过 ${maxFieldBytes} 字节/字符上限，内容已截断；结果不完整。`);
    return {
      columns: bounded.columns,
      rows: bounded.toObjectRows(),
      truncated: bounded.truncated || fieldTruncated,
      capReached: bounded.rowLimitExceeded,
      bytesReached: bounded.byteLimitExceeded || fieldTruncated,
      rowLimitExceeded: bounded.rowLimitExceeded,
      elapsedMs: Date.now() - started,
      executedSql: sql,
      enforcement: 'session',
      consistency: {
        level: 'statement-snapshot',
        note: bounded.truncated || fieldTruncated
          ? 'Oracle 只读事务内结果集分批读取；因触及行数/字节/单字段上限提前终止，结果不完整。'
          : 'Oracle 只读事务内结果集分批读取；语句使用单一读取视图。',
        startedAt: new Date(started).toISOString(),
        finishedAt: new Date().toISOString(),
      },
      warnings,
    };
  }

  /**
   * Cancel the in-flight call with the Oracle break mechanism.
   *
   * @param {object} session session.
   * @returns {Promise<void>} resolves after break is requested.
   */
  async cancel(session) {
    session.state.controller.abort(new Error('cancelled'));
    await breakQuietly(session.state.conn);
  }

  /**
   * Close the Oracle connection.
   *
   * @param {object} session session.
   * @returns {Promise<void>} resolves after cleanup.
   */
  async close(session) {
    session.state.dispose?.();
    session.state.controller.abort(new Error('closed'));
    if (session.state.closed) return;
    session.state.closed = true;
    if (session.state.busy || session.state.timedOut) await breakQuietly(session.state.conn);
    try {
      if (session.state.inTransaction) await session.state.conn.rollback();
    } catch { /* connection may be gone */ }
    try { await session.state.conn.close(); } catch { /* already gone */ }
  }
}

/**
 * Materialise one cell, reading LOBs with a hard per-field ceiling.
 *
 * node-oracledb returns CLOB/NCLOB/BLOB locators by default. `getData` is
 * bounded so a huge LOB cannot be turned into an unbounded String/Buffer
 * before the row/byte ceilings are checked. A truncated LOB is closed and
 * reported as an incomplete field; it is never silently shortened.
 *
 * @param {unknown} value cell value.
 * @param {{dbType?: object}|undefined} metadata column metadata.
 * @param {object} oracledb module.
 * @param {number} maxFieldBytes per-field limit.
 * @returns {Promise<{text: string|null, truncated: boolean}>} cell.
 */
async function materializeCell(value, metadata, oracledb, maxFieldBytes) {
  if (value === null || value === undefined) return {text: null, truncated: false};
  const isLob = typeof value.getData === 'function' && typeof value.close === 'function';
  if (!isLob) {
    if (typeof value === 'string' && value.length > maxFieldBytes) {
      return {text: value.slice(0, maxFieldBytes), truncated: true};
    }
    if ((Buffer.isBuffer(value) || value instanceof Uint8Array) && value.byteLength > maxFieldBytes) {
      return {text: oracleCell(value.subarray(0, maxFieldBytes)), truncated: true};
    }
    return {text: oracleCell(value), truncated: false};
  }
  const length = Number(value.length);
  const binary = metadata?.dbType === oracledb.DB_TYPE_BLOB || metadata?.dbType === oracledb.DB_TYPE_RAW;
  const amount = Number.isFinite(length) && length > 0
    ? Math.min(maxFieldBytes, length)
    : maxFieldBytes;
  const truncated = Number.isFinite(length) && length > maxFieldBytes;
  try {
    const data = await value.getData(1, amount);
    return {text: oracleCell(data), truncated};
  } catch (error) {
    const classified = classifyOracleError(error, {stage: 'lob'});
    throw new Error(classified.message);
  } finally {
    try { await value.close(); } catch { /* already closed */ }
  }
}

/**
 * Ask Oracle to stop the current call, ignoring "no call in progress".
 *
 * @param {object} conn node-oracledb connection.
 * @returns {Promise<void>} resolves after the break attempt.
 */
async function breakQuietly(conn) {
  try { await conn.break(); } catch { /* already finished or unsupported */ }
}

/**
 * Fetch high-precision columns as strings.
 *
 * @param {{dbType: object, name: string}} metadata column metadata.
 * @param {object} oracledb node-oracledb module.
 * @returns {{type: object}|undefined} fetch override.
 */
function textFetch(metadata, oracledb) {
  const type = metadata?.dbType;
  const textTypes = [
    oracledb.DB_TYPE_NUMBER,
    oracledb.DB_TYPE_DATE,
    oracledb.DB_TYPE_TIMESTAMP,
    oracledb.DB_TYPE_TIMESTAMP_TZ,
    oracledb.DB_TYPE_TIMESTAMP_LTZ,
    oracledb.DB_TYPE_BOOLEAN,
    oracledb.DB_TYPE_BINARY_FLOAT,
    oracledb.DB_TYPE_BINARY_DOUBLE,
  ].filter((type) => type !== undefined);
  if (textTypes.includes(type)) return {type: oracledb.STRING};
  return undefined;
}
