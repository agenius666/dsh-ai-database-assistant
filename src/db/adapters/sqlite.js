/**
 * Native SQLite adapter (node:sqlite).
 *
 * `node:sqlite` is built into Node.js 22.5+ (unflagged from Node 23.4/24) and
 * needs no `sqlite3` executable. The DSH Host verified for this release runs
 * Electron 44.7.0 / Node 24.21.0, where `node:sqlite` and the write-denying
 * authorizer are available.
 *
 * Because the built-in API is synchronous, the statement runs in a child
 * process (`sqlite-reader.mjs`). The parent enforces row/byte ceilings,
 * timeout, and cancellation by killing the child with SIGKILL; a worker thread
 * was rejected because `worker.terminate()` cannot interrupt a native SQLite
 * call that is still executing. The child opens the file with `readOnly: true`,
 * sets `PRAGMA query_only = ON`, disables extension loading, and installs a
 * write-denying authorizer.
 *
 * Native mode is only offered when the runtime capability check passes; a
 * missing security API produces an actionable reason and the CLI compatibility
 * mode remains available. An explicit `driverMode: 'native'` never silently
 * falls back to CLI.
 *
 * @module src/db/adapters/sqlite
 */
import {fork} from 'node:child_process';
import {access} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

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
import {sqliteNativeCapability} from '../driver-capabilities.js';
import {BoundedRows, driverErrorText} from '../driver-values.js';

/** Rows per child-process batch. */
const BATCH_SIZE = 500;

/** Default connect/probe timeout. */
const CONNECT_TIMEOUT_MS = 10_000;

/** How long to wait for a killed child to exit before returning. */
const CHILD_EXIT_WAIT_MS = 500;

/** Absolute path of the child module. */
const CHILD_PATH = fileURLToPath(new URL('../workers/sqlite-reader.mjs', import.meta.url));

/**
 * Native SQLite adapter.
 */
export class SqliteAdapter {
  /** @type {string} */
  id = DRIVER_IDS.sqliteNative;
  /** @type {string} */
  dialect = 'sqlite';
  /** @type {string} */
  mode = DRIVER_MODE.NATIVE;
  /** @type {object} */
  capabilities = Object.freeze({
    stream: true,
    typedValues: true,
    persistentSession: false,
    cancel: 'child-kill',
    enforcement: 'session',
  });
  /** @type {() => Promise<object>} */
  #loadDriver;
  /** @type {Promise<object>|null} */
  #capability = null;

  /**
   * @param {{loadDriver?: () => Promise<object>}} [options] options.
   */
  constructor(options = {}) {
    this.#loadDriver = options.loadDriver ?? (() => import('node:sqlite'));
  }

  /**
   * Cached runtime capability for this adapter instance.
   *
   * The Host runtime cannot change without a restart, so caching avoids
   * opening a probe database for every query.
   *
   * @returns {Promise<object>} capability result.
   */
  async #runtimeCapability() {
    if (this.#capability === null) {
      this.#capability = sqliteNativeCapability({loadDriver: this.#loadDriver});
    }
    return this.#capability;
  }

  /**
   * Probe runtime capability and the database file.
   *
   * @param {object} connection connection.
   * @returns {Promise<object>} probe result.
   */
  async probe(connection) {
    const base = {
      enforcement: 'session',
      note: 'node:sqlite 内置驱动：只读打开 + PRAGMA query_only + 写操作 authorizer；子进程隔离，超时/取消可强制终止',
      driver: this.id,
      mode: this.mode,
    };
    const capability = await this.#runtimeCapability();
    if (!capability.available) {
      return probeResult({...base, available: false, reason: capability.reason});
    }
    if (typeof connection.file !== 'string' || connection.file.trim() === '') {
      return probeResult({...base, available: false, reason: 'SQLite 数据源缺少数据库文件路径。'});
    }
    try {
      await access(connection.file);
    } catch {
      return probeResult({...base, available: false, reason: `SQLite 数据库文件不存在或不可读：${connection.file}`});
    }
    return probeResult({
      ...base,
      available: true,
      executable: `node:sqlite (Node ${process.versions.node}, child process)`,
    });
  }

  /**
   * Open a logical SQLite session.
   *
   * @param {object} connection connection.
   * @param {{signal?: AbortSignal, timeoutMs?: number, queryTimeoutMs?: number}} [context] context.
   * @returns {Promise<object>} session.
   */
  async connect(connection, context = {}) {
    const capability = await this.#runtimeCapability();
    if (!capability.available) {
      throw new DriverUnavailableError(capability.reason, {driver: this.id});
    }
    if (typeof connection.file !== 'string' || connection.file.trim() === '') {
      throw new DriverUnavailableError('SQLite 数据源缺少数据库文件路径。', {driver: this.id});
    }
    try {
      await access(connection.file);
    } catch {
      throw new DriverUnavailableError(`SQLite 数据库文件不存在或不可读：${connection.file}`, {driver: this.id});
    }
    const {controller, dispose} = linkAbortSignal(context.signal);
    return {
      adapterId: this.id,
      dialect: this.dialect,
      mode: this.mode,
      connection,
      timeoutMs: timeoutOf(context.queryTimeoutMs, timeoutOf(context.timeoutMs, 30_000)),
      state: {
        controller,
        dispose,
        activeChild: null,
        exitWait: null,
        closed: false,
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
   * Stream one statement through the child process.
   *
   * @param {object} session session.
   * @param {object} request request.
   * @returns {Promise<object>} streamed result.
   */
  async streamRead(session, request) {
    const label = request.label ?? 'dataset-load';
    const sql = String(request.sql ?? '');
    assertReadOnly(sql, 'sqlite', label);
    const maxRows = Math.max(1, Number(request.maxRows) || 30_000);
    const maxBytes = Math.max(1, Number(request.maxBytes) || 8 * 1024 * 1024);
    const timeoutMs = timeoutOf(request.timeoutMs, session.timeoutMs);
    const {controller} = session.state;
    if (controller.signal.aborted) throw new DriverCancelledError(`${this.id}: 已取消。`, {driver: this.id});
    const bounded = new BoundedRows({maxRows, maxBytes});
    const started = Date.now();
    const warnings = [];
    let timedOut = false;
    let capStopped = false;
    let settled = false;
    /** @type {((value: object) => void)|null} */
    let resolveOutcome = null;
    const timer = setTimeout(() => {
      timedOut = true;
      if (!settled) {
        settled = true;
        resolveOutcome?.({truncated: true});
      }
      void stopChild(session);
    }, timeoutMs);
    const onAbort = () => {
      if (!settled) {
        settled = true;
        resolveOutcome?.({truncated: true});
      }
      void stopChild(session);
    };
    controller.signal.addEventListener('abort', onAbort, {once: true});
    try {
      throwIfAborted(controller, {driver: this.id, timeoutMs});
      const outcome = await new Promise((resolve, reject) => {
        resolveOutcome = resolve;
        let child;
        try {
          child = fork(CHILD_PATH, [], {
            // Never inherit test/CLI flags; the child is a normal ESM file.
            execArgv: [],
            env: childEnvironment(),
            stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
            windowsHide: true,
          });
        } catch (error) {
          settled = true;
          reject(error);
          return;
        }
        session.state.activeChild = child;
        child.on('message', (message) => {
          if (settled) return;
          if (message?.type === 'fields') {
            bounded.setColumns(Array.isArray(message.columns) ? message.columns : []);
            return;
          }
          if (message?.type === 'rows') {
            for (const row of Array.isArray(message.rows) ? message.rows : []) {
              if (bounded.rows.length >= maxRows) {
                bounded.rowLimitExceeded = true;
                capStopped = true;
                settled = true;
                void stopChild(session);
                resolve({truncated: true});
                return;
              }
              const result = bounded.push(row);
              if (result !== 'added') {
                capStopped = true;
                settled = true;
                void stopChild(session);
                resolve({truncated: true});
                return;
              }
            }
            return;
          }
          if (message?.type === 'done') {
            settled = true;
            resolve({truncated: message.truncated === true, byteTruncated: message.byteTruncated === true});
            return;
          }
          if (message?.type === 'error') {
            settled = true;
            reject(new Error(String(message.message ?? 'SQLite 读取失败')));
          }
        });
        child.on('error', (error) => {
          if (settled) return;
          settled = true;
          reject(error);
        });
        child.on('exit', (code) => {
          if (settled) return;
          if (code === 0) {
            settled = true;
            resolve({truncated: false});
            return;
          }
          settled = true;
          reject(new Error(`SQLite 读取子进程异常退出（code ${code}）。`));
        });
        child.send({
          type: 'start',
          file: session.connection.file,
          sql: sql.trim().replace(/;+(\s*--[^\n]*)?\s*$/, ''),
          maxRows,
          maxBytes,
          batchSize: BATCH_SIZE,
        }, (error) => {
          if (error === null || error === undefined || settled) return;
          settled = true;
          reject(error);
        });
      });
      // A cancel must be reported as cancelled, not as a successfully read
      // truncated result: the outcome promise resolves to unblock the parent
      // before the SIGKILL teardown finishes.
      if (controller.signal.aborted) throw new DriverCancelledError(`${label}: 已取消。`, {driver: this.id});
      if (outcome.truncated) bounded.rowLimitExceeded = true;
      if (outcome.byteTruncated) bounded.byteLimitExceeded = true;
    } catch (error) {
      if (timedOut) throw new DriverTimeoutError(`${label}: 查询超时（${timeoutMs}ms），结果不完整。`, {driver: this.id});
      if (controller.signal.aborted) throw new DriverCancelledError(`${label}: 已取消。`, {driver: this.id});
      if (error instanceof DriverCancelledError || error instanceof DriverTimeoutError) throw error;
      throw new DriverQueryError(`${label}: SQLite 原生查询失败：${driverErrorText(error)}`, {driver: this.id, cause: error});
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
      // SIGKILL is reliable, but a timeout/cancel must not wait on process
      // teardown before returning to the caller.
      if (timedOut || controller.signal.aborted) void stopChild(session);
      else await stopChild(session);
    }
    if (timedOut) throw new DriverTimeoutError(`${label}: 查询超时（${timeoutMs}ms），结果不完整。`, {driver: this.id});
    if (controller.signal.aborted && !bounded.truncated) throw new DriverCancelledError(`${label}: 已取消。`, {driver: this.id});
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
          ? 'SQLite 单条只读语句由子进程读取；因触及行数/字节上限提前终止，结果不完整。'
          : 'SQLite 单条只读语句在子进程中以只读连接读取；读取期间文件锁防止写入。',
        startedAt: new Date(started).toISOString(),
        finishedAt: new Date().toISOString(),
      },
      warnings,
    };
  }

  /**
   * Kill the active child process.
   *
   * @param {object} session session.
   * @returns {Promise<void>} resolves after the child is gone (bounded wait).
   */
  async cancel(session) {
    session.state.controller.abort(new Error('cancelled'));
    await stopChild(session);
  }

  /**
   * Close the logical session.
   *
   * @param {object} session session.
   * @returns {Promise<void>} resolves after cleanup.
   */
  async close(session) {
    session.state.dispose?.();
    session.state.controller.abort(new Error('closed'));
    session.state.closed = true;
    await stopChild(session);
  }
}

/**
 * Kill the active child and wait briefly for its exit.
 *
 * The bounded wait is tracked on the session rather than being discarded: a
 * timeout/cancel returns before process teardown on purpose (the Host must stay
 * responsive), but a later `close()` must observe that teardown. On Windows a
 * killed child can still hold the SQLite file handle for a few milliseconds;
 * resolving `close()` before the kernel has reaped it made the next
 * `unlink()`/rename fail with EBUSY. POSIX hid the race because unlinking an
 * open file is allowed there.
 *
 * @param {object} session session.
 * @returns {Promise<void>} resolves after the child is gone or the wait expires.
 */
async function stopChild(session) {
  const state = session.state;
  if (state.exitWait !== null) {
    await state.exitWait;
    return;
  }
  const active = state.activeChild;
  if (active === null || active === undefined) return;
  state.activeChild = null;
  if (active.exitCode !== null || active.signalCode !== null) return;
  const exited = new Promise((resolve) => {
    const timer = setTimeout(resolve, CHILD_EXIT_WAIT_MS);
    timer.unref?.();
    active.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  state.exitWait = exited;
  try { active.kill('SIGKILL'); } catch { /* already gone */ }
  await exited;
  state.exitWait = null;
}

/**
 * Build a minimal environment for the child.
 *
 * The child needs only the Node executable and SQLite; passing the full Host
 * environment would hand unrelated DSH variables to a database reader.
 *
 * @returns {Record<string, string>} environment.
 */
function childEnvironment() {
  const env = {};
  for (const key of ['PATH', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'HOME', 'LANG', 'LC_ALL']) {
    if (typeof process.env[key] === 'string') env[key] = process.env[key];
  }
  // The desktop Host runs in Electron: fork() would otherwise launch another
  // copy of the app instead of a Node child.
  if (process.versions.electron !== undefined) env.ELECTRON_RUN_AS_NODE = '1';
  return env;
}
