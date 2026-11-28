/**
 * Command-line adapter.
 *
 * Phase 1 keeps the four existing client-backed dialects on this adapter by
 * default. It is a thin contract wrapper around the unchanged CLI engine in
 * `src/db/cli-exec.js` and the unchanged MySQL stream reader in
 * `src/db/stream.js`; no argv, parser, prologue, or limit behaviour moved.
 *
 * A CLI "session" is logical: the client process is spawned per statement, so
 * `connect` only validates the connection shape and prepares a cancellation
 * controller. That matches the previous behaviour, where a fresh client
 * process (and therefore a fresh session) was used for every query.
 *
 * @module src/db/adapters/cli
 */
import {DIALECTS} from '../dialects.js';
import {MysqlStreamReader} from '../stream.js';
import {
  DRIVER_IDS,
  DRIVER_MODE,
  probeResult,
  throwIfAborted,
} from '../driver-contract.js';
import {executeCliQuery, probeCliClient} from '../cli-exec.js';

/** Adapter id for one CLI dialect. */
const IDS = Object.freeze({
  mysql: DRIVER_IDS.mysqlCli,
  postgres: DRIVER_IDS.postgresCli,
  sqlserver: DRIVER_IDS.sqlserverCli,
  oracle: DRIVER_IDS.oracleCli,
  sqlite: DRIVER_IDS.sqliteCli,
});

/**
 * CLI adapter for one dialect.
 */
export class CliAdapter {
  /** @type {string} */
  id;
  /** @type {string} */
  dialect;
  /** @type {string} */
  mode = DRIVER_MODE.CLI;
  /** @type {object} */
  capabilities;
  /** @type {(spec: object) => any} */
  #spawn;
  /** @type {(command: string, env?: object, signal?: AbortSignal) => Promise<string>} */
  #resolveExecutable;
  /** @type {object} */
  #logger;
  /** @type {{timeoutMs: number, maxRows: number, maxBytes: number, graceMs: number}} */
  #defaults;
  /** @type {MysqlStreamReader|null} */
  #streamer = null;

  /**
   * @param {{
   *   dialect: string,
   *   spawn: (spec: object) => any,
   *   resolveExecutable: (command: string, env?: object, signal?: AbortSignal) => Promise<string>,
   *   logger?: object,
   *   defaults: {timeoutMs: number, maxRows: number, maxBytes: number, graceMs: number},
   * }} options adapter options.
   */
  constructor(options) {
    this.dialect = options.dialect;
    this.id = IDS[options.dialect] ?? `${options.dialect}:cli`;
    this.#spawn = options.spawn;
    this.#resolveExecutable = options.resolveExecutable;
    this.#logger = options.logger ?? {};
    this.#defaults = options.defaults;
    this.capabilities = Object.freeze({
      stream: options.dialect === 'mysql',
      typedValues: false,
      persistentSession: false,
      cancel: 'signal',
      enforcement: DIALECTS[options.dialect]?.readOnly ?? 'account',
    });
  }

  /**
   * Probe the client executable and connection shape.
   *
   * @param {object} connection connection.
   * @param {{signal?: AbortSignal}} [context] context.
   * @returns {Promise<object>} probe result.
   */
  async probe(connection, context = {}) {
    const descriptor = DIALECTS[connection.dialect];
    if (descriptor === undefined) {
      return probeResult({available: false, reason: `未知数据库类型：${connection.dialect}`, enforcement: 'none', note: '', driver: this.id, mode: this.mode});
    }
    if (!descriptor.supported) {
      return probeResult({available: false, reason: `${descriptor.label} 本版未实现，连接不会被启用。`, enforcement: 'none', note: descriptor.readOnlyNote, driver: this.id, mode: this.mode});
    }
    if (descriptor.file && (typeof connection.file !== 'string' || connection.file.trim() === '')) {
      return probeResult({available: false, reason: 'SQLite 数据源缺少数据库文件路径。', enforcement: 'none', note: descriptor.readOnlyNote, driver: this.id, mode: this.mode});
    }
    const probe = await probeCliClient({connection, resolveExecutable: this.#resolveExecutable, signal: context.signal});
    return probeResult({
      available: probe.available,
      ...(probe.available ? {executable: probe.executable} : {reason: probe.reason}),
      enforcement: probe.available ? descriptor.readOnly : 'none',
      note: descriptor.readOnlyNote,
      driver: this.id,
      mode: this.mode,
    });
  }

  /**
   * Open a logical CLI session.
   *
   * @param {object} connection connection.
   * @param {{password?: string, signal?: AbortSignal, timeoutMs?: number, queryTimeoutMs?: number}} [context] context.
   * @returns {Promise<object>} session.
   */
  async connect(connection, context = {}) {
    const descriptor = DIALECTS[connection.dialect];
    if (descriptor === undefined || descriptor.supported !== true) {
      throw new Error(`数据库类型 ${connection.dialect} 本版未实现。`);
    }
    const controller = new AbortController();
    const onAbort = () => controller.abort(context.signal?.reason);
    if (context.signal !== undefined) {
      if (context.signal.aborted) controller.abort(context.signal.reason);
      else context.signal.addEventListener('abort', onAbort, {once: true});
    }
    return {
      adapterId: this.id,
      dialect: this.dialect,
      mode: this.mode,
      connection,
      // Statement budget (the CLI has no separate handshake phase).
      timeoutMs: context.queryTimeoutMs ?? context.timeoutMs ?? this.#defaults.timeoutMs,
      state: {
        controller,
        dispose() {
          context.signal?.removeEventListener('abort', onAbort);
        },
      },
    };
  }

  /**
   * Run one validated statement through the CLI engine.
   *
   * @param {object} session session.
   * @param {object} request request.
   * @returns {Promise<object>} run result.
   */
  async query(session, request) {
    const {signal, dispose} = combineSignal(session, request.signal);
    try {
      throwIfAborted(session.state.controller, {
        driver: this.id,
        timeoutMs: session.timeoutMs,
        timeoutError: session.state.timedOut === true,
      });
      return await executeCliQuery({
        connection: session.connection,
        sql: request.sql,
        request: {...request, signal},
        label: request.label ?? 'db-query-read',
        spawn: this.#spawn,
        resolveExecutable: this.#resolveExecutable,
        defaults: this.#defaults,
      });
    } finally {
      dispose();
    }
  }

  /**
   * Stream one MySQL statement.
   *
   * @param {object} session session.
   * @param {object} request request.
   * @returns {Promise<object>} streamed result.
   */
  async streamRead(session, request) {
    if (this.dialect !== 'mysql') throw new Error('streamRead 目前只支持 MySQL。');
    if (this.#streamer === null) {
      this.#streamer = new MysqlStreamReader({
        resolveExecutable: (command, env, signal) => this.#resolveExecutable(command, env, signal),
        logger: this.#logger,
        defaults: {
          timeoutMs: this.#defaults.timeoutMs,
          maxRows: this.#defaults.maxRows,
          maxBytes: this.#defaults.maxBytes,
        },
      });
    }
    const {signal, dispose} = combineSignal(session, request.signal);
    try {
      throwIfAborted(session.state.controller, {
        driver: this.id,
        timeoutMs: session.timeoutMs,
        timeoutError: session.state.timedOut === true,
      });
      return await this.#streamer.read(session.connection, {...request, signal});
    } finally {
      dispose();
    }
  }

  /**
   * Cancel the in-flight statement, if any.
   *
   * @param {object} session session.
   * @returns {Promise<void>} resolves after the signal fires.
   */
  async cancel(session) {
    session.state.controller.abort(new Error('cancelled'));
  }

  /**
   * Close the logical session.
   *
   * @param {object} session session.
   * @returns {Promise<void>} resolves after cleanup.
   */
  async close(session) {
    session.state.dispose?.();
    // Aborting a settled controller is a no-op; aborting a still-running one
    // makes the engine kill the client process on the next tick.
    session.state.controller.abort(new Error('closed'));
  }
}

/**
 * Combine a session's cancellation controller with a per-request signal.
 *
 * @param {object} session session.
 * @param {AbortSignal|undefined} external request signal.
 * @returns {{signal: AbortSignal|undefined, dispose: () => void}} combined signal.
 */
function combineSignal(session, external) {
  const internal = session.state.controller.signal;
  if (external === undefined || external === null) return {signal: internal, dispose() {}};
  if (typeof AbortSignal.any === 'function') {
    return {signal: AbortSignal.any([external, internal]), dispose() {}};
  }
  const controller = new AbortController();
  const forward = () => controller.abort(external.reason ?? internal.reason);
  if (external.aborted || internal.aborted) {
    controller.abort(external.reason ?? internal.reason);
    return {signal: controller.signal, dispose() {}};
  }
  external.addEventListener('abort', forward, {once: true});
  internal.addEventListener('abort', forward, {once: true});
  return {
    signal: controller.signal,
    dispose() {
      external.removeEventListener('abort', forward);
      internal.removeEventListener('abort', forward);
    },
  };
}
