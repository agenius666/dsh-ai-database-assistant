/**
 * SQL Server adapter over the verified native TDS reader.
 *
 * This adapter is a contract wrapper around `runSqlServerNative`, which stays
 * the single implementation of SQL Server querying. Phase 1 must not regress
 * that path, so the wrapper deliberately does not reimplement connection
 * setup, DECIMAL/MONEY patching, temporal formatting, or cancellation: it only
 * exposes the six adapter operations and forwards the exact arguments the
 * runner used before.
 *
 * @module src/db/adapters/tedious
 */
import {createRequire} from 'node:module';

import {
  DRIVER_IDS,
  DRIVER_MODE,
  DriverCancelledError,
  probeResult,
} from '../driver-contract.js';
import {runSqlServerNative, VERIFIED_TEDIOUS_VERSION} from '../sqlserver-native.js';

/**
 * Native TDS adapter.
 */
export class TediousAdapter {
  /** @type {string} */
  id = DRIVER_IDS.sqlserverNative;
  /** @type {string} */
  dialect = 'sqlserver';
  /** @type {string} */
  mode = DRIVER_MODE.NATIVE;
  /** @type {object} */
  capabilities = Object.freeze({
    stream: false,
    typedValues: true,
    persistentSession: false,
    cancel: 'signal',
    enforcement: 'account',
  });
  /** @type {() => Promise<object>} */
  #loadDriver;
  /** @type {(connection: object, request: object) => Promise<object>} */
  #runNative;

  /**
   * @param {{loadDriver?: () => Promise<object>, runNative?: (connection: object, request: object) => Promise<object>}} [options] options.
   */
  constructor(options = {}) {
    this.#loadDriver = options.loadDriver ?? (() => import('tedious'));
    this.#runNative = options.runNative ?? runSqlServerNative;
  }

  /**
   * Probe tedious and the exact-decimal parser the reader patches.
   *
   * @returns {Promise<object>} probe result.
   */
  async probe() {
    const base = {
      enforcement: 'account',
      note: 'tedious 原生 TDS：服务端类型化结果，DECIMAL/MONEY 与 NULL 保真；无会话级只读开关，依赖账号只读 + 语句级拦截',
      driver: this.id,
      mode: this.mode,
    };
    try {
      await this.#loadDriver();
    } catch {
      return probeResult({
        ...base,
        available: false,
        reason: 'SQL Server 原生驱动 tedious 未加载：请在 DSH 插件管理中重新安装或更新本插件（按提示允许安装脚本），然后重启 DSH；本地开发目录可执行 npm ci --omit=dev。',
      });
    }
    try {
      const require = createRequire(import.meta.url);
      const manifest = require('tedious/package.json');
      if (manifest.version !== VERIFIED_TEDIOUS_VERSION) {
        return probeResult({
          ...base,
          available: false,
          reason: `SQL Server 原生驱动版本为 ${manifest.version}，本插件只验证过 ${VERIFIED_TEDIOUS_VERSION}；请勿单独升级 tedious。`,
        });
      }
      require.resolve('tedious/lib/value-parser');
    } catch {
      return probeResult({
        ...base,
        available: false,
        reason: 'SQL Server 原生驱动的 value-parser 不可用，拒绝使用有精度歧义的解析；请在 DSH 插件管理中重新安装本插件后重启 DSH。',
      });
    }
    return probeResult({...base, available: true, executable: `tedious ${VERIFIED_TEDIOUS_VERSION} (native TDS)`});
  }

  /**
   * Open a logical session.
   *
   * @param {object} connection connection.
   * @param {{signal?: AbortSignal, timeoutMs?: number, queryTimeoutMs?: number}} [context] context.
   * @returns {Promise<object>} session.
   */
  async connect(connection, context = {}) {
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
      // Statement budget; the native reader also receives the separate connect
      // budget per call.
      timeoutMs: context.queryTimeoutMs ?? context.timeoutMs,
      state: {
        controller,
        connectTimeoutMs: context.timeoutMs,
        dispose() {
          context.signal?.removeEventListener('abort', onAbort);
        },
      },
    };
  }

  /**
   * Run one validated statement through the verified native reader.
   *
   * @param {object} session session.
   * @param {object} request request.
   * @returns {Promise<object>} run result.
   */
  async query(session, request) {
    try {
      return await this.#runNative(session.connection, {
        sql: request.sql,
        password: request.password,
        maxRows: request.maxRows,
        maxBytes: request.maxBytes,
        // Statement budget vs handshake budget: a large query must not be
        // killed because the TCP/TLS connect was capped.
        timeoutMs: request.timeoutMs ?? session.timeoutMs,
        connectTimeoutMs: session.state.connectTimeoutMs,
        signal: combine(session, request.signal),
      });
    } catch (error) {
      if (session.state.controller.signal.aborted) {
        throw new DriverCancelledError(`${this.id}: 已取消。`, {driver: this.id});
      }
      throw error;
    }
  }

  /**
   * Stream-shaped access to the same reader.
   *
   * The native reader already bounds rows/bytes while it accumulates the
   * result, so this is a shape adapter, not a second implementation.
   *
   * @param {object} session session.
   * @param {object} request request.
   * @returns {Promise<object>} streamed result.
   */
  async streamRead(session, request) {
    const result = await this.query(session, request);
    return {
      ...result,
      capReached: result.rowLimitExceeded === true,
      bytesReached: result.truncated === true,
      consistency: {
        level: 'single-statement-buffered',
        note: 'SQL Server 原生 TDS 单条语句读取；行/字节上限内完整。',
        startedAt: new Date(Date.now() - (result.elapsedMs ?? 0)).toISOString(),
        finishedAt: new Date().toISOString(),
      },
    };
  }

  /**
   * Cancel the in-flight request through its signal.
   *
   * @param {object} session session.
   * @returns {Promise<void>} resolves after the signal fires.
   */
  async cancel(session) {
    session.state.controller.abort(new Error('cancelled'));
  }

  /**
   * Release the logical session.
   *
   * @param {object} session session.
   * @returns {Promise<void>} resolves after cleanup.
   */
  async close(session) {
    session.state.dispose?.();
    session.state.controller.abort(new Error('closed'));
  }
}

/**
 * Build the signal handed to `runSqlServerNative`.
 *
 * @param {object} session session.
 * @param {AbortSignal|undefined} external request signal.
 * @returns {AbortSignal} signal.
 */
function combine(session, external) {
  const internal = session.state.controller.signal;
  if (external === undefined || external === null) return internal;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([external, internal]);
  return internal;
}
