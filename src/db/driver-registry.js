/**
 * Driver registry.
 *
 * One place decides which adapter serves a connection. Phase 1 defaults to the
 * existing CLI transport for MySQL/PostgreSQL/Oracle/SQLite and the verified
 * tedious transport for SQL Server; native adapters are constructed and
 * probeable but are only selected when the registry is explicitly created with
 * the per-dialect `nativeEnabled` policy and the connection asks for
 * `driverMode: 'native'`.
 *
 * Keeping selection in one registry means the read-only guard, row/byte
 * ceilings, credential handling, and result shape are shared by construction,
 * not re-implemented per call site.
 *
 * @module src/db/driver-registry
 */
import {CliAdapter} from './adapters/cli.js';
import {Mysql2Adapter} from './adapters/mysql2.js';
import {OracleAdapter} from './adapters/oracle.js';
import {PostgresAdapter} from './adapters/postgres.js';
import {SqliteAdapter} from './adapters/sqlite.js';
import {TediousAdapter} from './adapters/tedious.js';
import {
  DRIVER_IDS,
  DRIVER_MODE,
  DriverUnavailableError,
  assertDriverAdapter,
  driverIdOf,
} from './driver-contract.js';
import {nativeDriverAllowed, normalizeNativeDrivers} from './driver-policy.js';

/**
 * Build the adapter map for one runner.
 *
 * @param {{
 *   spawn: (spec: object) => any,
 *   resolveExecutable: (command: string, env?: object, signal?: AbortSignal) => Promise<string>,
 *   logger?: object,
 *   defaults: object,
 *   adapters?: Record<string, object>,
 * }} options registry options.
 * @returns {Map<string, object>} adapter map.
 */
function buildAdapters(options) {
  const cli = (dialect) => new CliAdapter({
    dialect,
    spawn: options.spawn,
    resolveExecutable: options.resolveExecutable,
    logger: options.logger,
    defaults: options.defaults,
  });
  const map = new Map();
  map.set(DRIVER_IDS.mysqlCli, cli('mysql'));
  map.set(DRIVER_IDS.postgresCli, cli('postgres'));
  map.set(DRIVER_IDS.sqlserverCli, cli('sqlserver'));
  map.set(DRIVER_IDS.oracleCli, cli('oracle'));
  map.set(DRIVER_IDS.sqliteCli, cli('sqlite'));
  map.set(DRIVER_IDS.sqlserverNative, new TediousAdapter());
  map.set(DRIVER_IDS.mysqlNative, new Mysql2Adapter());
  map.set(DRIVER_IDS.postgresNative, new PostgresAdapter());
  map.set(DRIVER_IDS.oracleNative, new OracleAdapter());
  map.set(DRIVER_IDS.sqliteNative, new SqliteAdapter());
  for (const [id, adapter] of Object.entries(options.adapters ?? {})) map.set(id, assertDriverAdapter(adapter));
  for (const [id, adapter] of map) assertDriverAdapter(adapter);
  return map;
}

/**
 * Driver registry.
 */
export class DriverRegistry {
  /** @type {Map<string, object>} */
  #adapters;
  /** @type {{mysql: boolean, postgres: boolean, oracle: boolean}} */
  #nativePolicy;

  /**
   * @param {{
   *   spawn: (spec: object) => any,
   *   resolveExecutable: (command: string, env?: object, signal?: AbortSignal) => Promise<string>,
   *   logger?: object,
   *   defaults: object,
   *   nativeEnabled?: boolean|{mysql?: boolean, postgres?: boolean, oracle?: boolean},
   *   adapters?: Record<string, object>,
   * }} options options.
   */
  constructor(options) {
    this.#adapters = buildAdapters(options);
    this.#nativePolicy = normalizeNativeDrivers(options.nativeEnabled);
  }

  /** @returns {{mysql: boolean, postgres: boolean, oracle: boolean}} per-dialect native policy. */
  get nativeEnabled() {
    return {...this.#nativePolicy};
  }

  /**
   * Resolve the adapter for a connection.
   *
   * @param {object} connection connection.
   * @returns {object} adapter.
   */
  adapterFor(connection) {
    const id = driverIdOf(connection);
    const adapter = this.#adapters.get(id);
    if (adapter === undefined) {
      throw new DriverUnavailableError(`没有可用于「${connection?.dialect ?? '未知'}」的数据库驱动（${id}）。`, {driver: id});
    }
    // SQLite native is the public phase-2 path. MySQL/PostgreSQL/Oracle
    // Native adapters stay behind the per-dialect authorization gate: an
    // explicit native request must fail loudly rather than silently using CLI.
    // Since phase 12 the product default is open for MySQL/PostgreSQL/Oracle,
    // so this path only triggers when an administrator disabled the dialect.
    if (adapter.mode === DRIVER_MODE.NATIVE
      && connection?.dialect !== 'sqlserver'
      && connection?.dialect !== 'sqlite'
      && connection?.driverMode === DRIVER_MODE.NATIVE
      && nativeDriverAllowed(this.#nativePolicy, connection.dialect) !== true) {
      throw new DriverUnavailableError(
        `${connection.dialect} 原生驱动已被宿主配置禁用（nativeDrivers.${connection.dialect}=false）；请把 driverMode 改为 cli 使用命令行兼容模式，或由管理员重新启用该内置驱动。`,
        {driver: id},
      );
    }
    return adapter;
  }

  /**
   * List every adapter the registry knows, for diagnostics and tests.
   *
   * @returns {{id: string, dialect: string, mode: string, capabilities: object}[]} catalog.
   */
  catalog() {
    return [...this.#adapters.values()].map((adapter) => ({
      id: adapter.id,
      dialect: adapter.dialect,
      mode: adapter.mode,
      capabilities: adapter.capabilities,
    }));
  }

  /**
   * Probe one adapter without selecting it for execution.
   *
   * @param {string} id adapter id.
   * @param {object} connection connection.
   * @param {{signal?: AbortSignal}} [context] context.
   * @returns {Promise<object>} probe result.
   */
  async probeDriver(id, connection, context = {}) {
    const adapter = this.#adapters.get(id);
    if (adapter === undefined) throw new DriverUnavailableError(`未知数据库驱动：${id}`, {driver: id});
    return adapter.probe(connection, context);
  }

  /**
   * The mode that will actually be used for a connection.
   *
   * @param {object} connection connection.
   * @returns {string} `cli` or `native`.
   */
  modeFor(connection) {
    return this.adapterFor(connection).mode;
  }
}

/**
 * Create a registry.
 *
 * @param {object} options options (see DriverRegistry).
 * @returns {DriverRegistry} registry.
 */
export function createDriverRegistry(options) {
  return new DriverRegistry(options);
}

/** Re-export mode constants for callers that only import the registry. */
export {DRIVER_MODE};
