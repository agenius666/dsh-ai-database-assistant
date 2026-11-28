/**
 * Unified database-driver contract.
 *
 * Phase 1 introduces this contract so every execution path (the four existing
 * command-line clients, the verified SQL Server TDS reader, and the new native
 * Node.js drivers) exposes the same six operations:
 *
 *   probe      — is the driver/runtime available for this connection?
 *   connect    — open a logical session (a CLI session may be lazy)
 *   query      — run one validated read-only statement
 *   streamRead — read one validated read-only statement with bounded memory
 *   cancel     — abort the in-flight statement
 *   close      — release the session and its resources
 *
 * The contract is deliberately transport-neutral. The upper layers keep using
 * `ReadOnlyRunner.run/streamRead/probe/listSchemas/listTables/describeTable`;
 * only the runner knows whether a dialect is served by a CLI process or an
 * in-process driver.
 *
 * Security invariants that every adapter must preserve:
 *   * the SQL has already passed `assertReadOnly` at the runner boundary, and
 *     adapters repeat the check before touching the network/file;
 *   * the row, byte, and timeout ceilings are never raised by an adapter;
 *   * a password is accepted only as a call argument and is never placed in
 *     argv, SQL, a session summary, or an error message;
 *   * a failure is fail-closed: no adapter retries a rejected read-only
 *     prologue without it.
 *
 * @module src/db/driver-contract
 */

/** Supported adapter transports. */
export const DRIVER_MODE = Object.freeze({
  CLI: 'cli',
  NATIVE: 'native',
});

/** Methods every adapter must implement. */
export const ADAPTER_METHODS = Object.freeze(['probe', 'connect', 'query', 'streamRead', 'cancel', 'close']);

/** Stable adapter ids used in diagnostics, receipts, and tests. */
export const DRIVER_IDS = Object.freeze({
  mysqlCli: 'mysql:cli',
  mysqlNative: 'mysql:mysql2',
  postgresCli: 'postgres:cli',
  postgresNative: 'postgres:pg',
  sqlserverCli: 'sqlserver:cli',
  sqlserverNative: 'sqlserver:tedious',
  oracleCli: 'oracle:cli',
  oracleNative: 'oracle:thin',
  sqliteCli: 'sqlite:cli',
  sqliteNative: 'sqlite:node',
});

/** Native adapter id for each dialect. */
const NATIVE_IDS = Object.freeze({
  mysql: DRIVER_IDS.mysqlNative,
  postgres: DRIVER_IDS.postgresNative,
  sqlserver: DRIVER_IDS.sqlserverNative,
  oracle: DRIVER_IDS.oracleNative,
  sqlite: DRIVER_IDS.sqliteNative,
});

/** CLI adapter id for each dialect. */
const CLI_IDS = Object.freeze({
  mysql: DRIVER_IDS.mysqlCli,
  postgres: DRIVER_IDS.postgresCli,
  sqlserver: DRIVER_IDS.sqlserverCli,
  oracle: DRIVER_IDS.oracleCli,
  sqlite: DRIVER_IDS.sqliteCli,
});

/**
 * A driver/runtime is not installed or cannot be used on this host.
 *
 * `probe` returns `{available: false}` instead of throwing; `connect` throws
 * this error so the caller can surface an actionable, redacted reason.
 */
export class DriverUnavailableError extends Error {
  /**
   * @param {string} message actionable reason.
   * @param {{driver?: string, cause?: unknown}} [options] context.
   */
  constructor(message, options = {}) {
    super(message, options.cause === undefined ? undefined : {cause: options.cause});
    this.name = 'DriverUnavailableError';
    this.code = 'DRIVER_UNAVAILABLE';
    this.driver = options.driver ?? null;
  }
}

/** The caller aborted the statement. */
export class DriverCancelledError extends Error {
  /**
   * @param {string} message reason.
   * @param {{driver?: string}} [options] context.
   */
  constructor(message, options = {}) {
    super(message);
    this.name = 'DriverCancelledError';
    this.code = 'DRIVER_CANCELLED';
    this.driver = options.driver ?? null;
  }
}

/** The driver was usable but the database rejected or failed the statement. */
export class DriverQueryError extends Error {
  /**
   * @param {string} message redacted, actionable message.
   * @param {{driver?: string, cause?: unknown}} [options] context.
   */
  constructor(message, options = {}) {
    super(message, options.cause === undefined ? undefined : {cause: options.cause});
    this.name = 'DriverQueryError';
    this.code = 'DRIVER_QUERY';
    this.driver = options.driver ?? null;
  }
}

/** The statement exceeded the caller's timeout. */
export class DriverTimeoutError extends Error {
  /**
   * @param {string} message reason.
   * @param {{driver?: string}} [options] context.
   */
  constructor(message, options = {}) {
    super(message);
    this.name = 'DriverTimeoutError';
    this.code = 'DRIVER_TIMEOUT';
    this.driver = options.driver ?? null;
  }
}

/**
 * Whether an error is a driver lifecycle error rather than a database error.
 *
 * @param {unknown} error candidate.
 * @returns {boolean} true for unavailable/cancelled/timeout.
 */
export function isDriverLifecycleError(error) {
  return error instanceof DriverUnavailableError
    || error instanceof DriverCancelledError
    || error instanceof DriverTimeoutError;
}

/**
 * Normalise a persisted connection's driver preference.
 *
 * Phase 1 only honours `native` when the registry explicitly enables native
 * drivers. Anything else (including legacy connections with no field) is CLI,
 * which keeps existing projects byte-for-byte compatible.
 *
 * @param {unknown} value stored value.
 * @returns {'cli'|'native'} mode.
 */
export function normalizeDriverMode(value) {
  return value === DRIVER_MODE.NATIVE ? DRIVER_MODE.NATIVE : DRIVER_MODE.CLI;
}

/**
 * Default transport for a dialect.
 *
 * SQL Server already runs on the verified tedious TDS reader, so it stays
 * native. The other four stay on their existing CLI path in phase 1.
 *
 * @param {string} dialect dialect.
 * @returns {'cli'|'native'} default mode.
 */
export function defaultDriverMode(dialect) {
  return dialect === 'sqlserver' ? DRIVER_MODE.NATIVE : DRIVER_MODE.CLI;
}

/**
 * Resolve the adapter id for one connection.
 *
 * @param {object} connection connection.
 * @returns {string} adapter id.
 */
export function driverIdOf(connection) {
  const dialect = connection?.dialect;
  const requested = connection?.driverMode;
  if (dialect === 'sqlserver') {
    // The verified native TDS path is the default. `driverMode: 'cli'` keeps
    // the retained sqlcmd fallback reachable for diagnostics only.
    return requested === DRIVER_MODE.CLI ? DRIVER_IDS.sqlserverCli : DRIVER_IDS.sqlserverNative;
  }
  if (requested === DRIVER_MODE.NATIVE) {
    // Explicit native is never silently rewritten to CLI. The registry decides
    // whether the dialect is allowed (SQLite is public in phase 2; the other
    // three are internal-test-only), and the adapter's connect()/probe()
    // reports a missing runtime instead of falling back.
    return NATIVE_IDS[dialect] ?? CLI_IDS[dialect] ?? `unknown:${String(dialect)}`;
  }
  return CLI_IDS[dialect] ?? `unknown:${String(dialect)}`;
}

/**
 * Assert that an object implements the adapter contract.
 *
 * @param {object} adapter candidate.
 * @returns {object} the same adapter.
 * @throws {TypeError} when a required method is missing.
 */
export function assertDriverAdapter(adapter) {
  if (adapter === null || typeof adapter !== 'object') throw new TypeError('数据库驱动适配器必须是对象。');
  for (const method of ADAPTER_METHODS) {
    if (typeof adapter[method] !== 'function') {
      throw new TypeError(`数据库驱动适配器「${String(adapter.id ?? '?')}」缺少 ${method}()。`);
    }
  }
  if (typeof adapter.id !== 'string' || adapter.id === '') throw new TypeError('数据库驱动适配器缺少 id。');
  if (typeof adapter.dialect !== 'string' || adapter.dialect === '') throw new TypeError(`数据库驱动适配器「${adapter.id}」缺少 dialect。`);
  if (adapter.mode !== DRIVER_MODE.CLI && adapter.mode !== DRIVER_MODE.NATIVE) {
    throw new TypeError(`数据库驱动适配器「${adapter.id}」的 mode 必须是 cli 或 native。`);
  }
  return adapter;
}

/**
 * Build the stable probe result shape the service persists.
 *
 * @param {object} input probe fields.
 * @returns {{available: boolean, reason?: string, executable?: string, enforcement: string, note: string, driver: string, mode: string}} probe result.
 */
export function probeResult(input) {
  const result = {
    available: input.available === true,
    enforcement: input.enforcement ?? 'none',
    note: input.note ?? '',
    driver: input.driver,
    mode: input.mode,
  };
  if (result.available) {
    if (typeof input.executable === 'string' && input.executable !== '') result.executable = input.executable;
  } else {
    result.reason = input.reason ?? '驱动不可用。';
  }
  return result;
}

/**
 * Link an adapter's internal abort controller to the caller's signal.
 *
 * @param {AbortSignal|undefined} external caller signal.
 * @returns {{controller: AbortController, dispose: () => void}} controller and cleanup.
 */
export function linkAbortSignal(external) {
  const controller = new AbortController();
  if (external === undefined || external === null) return {controller, dispose() {}};
  if (external.aborted) {
    controller.abort(external.reason);
    return {controller, dispose() {}};
  }
  const onAbort = () => controller.abort(external.reason);
  external.addEventListener('abort', onAbort, {once: true});
  return {
    controller,
    dispose() {
      external.removeEventListener('abort', onAbort);
    },
  };
}

/**
 * Convert a timeout in milliseconds to a positive safe integer.
 *
 * @param {unknown} value candidate.
 * @param {number} fallback default.
 * @returns {number} bounded timeout.
 */
export function timeoutOf(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(Math.floor(number), 24 * 60 * 60 * 1000);
}

/**
 * Throw the adapter's cancellation or timeout error when the controller fired.
 *
 * @param {AbortController} controller controller.
 * @param {{driver: string, timeoutMs: number, timeoutError?: boolean}} options context.
 * @returns {void}
 */
export function throwIfAborted(controller, options) {
  if (!controller.signal.aborted) return;
  if (options.timeoutError === true) {
    throw new DriverTimeoutError(`${options.driver}: 查询超时（${options.timeoutMs}ms），结果不完整。`, {driver: options.driver});
  }
  throw new DriverCancelledError(`${options.driver}: 已取消。`, {driver: options.driver});
}
