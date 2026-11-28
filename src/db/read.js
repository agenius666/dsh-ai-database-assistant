/**
 * Controlled read-only execution layer.
 *
 * Every database access in this plugin goes through this module. The module owns:
 *   * statement validation (single statement, read-only, no client directives),
 *   * row-limit rewriting and a second truncation at parse time,
 *   * adapter selection (CLI transport vs native driver),
 *   * credential handling and redaction of all output,
 *   * recording which read-only enforcement level actually applied.
 *
 * Phase 1 keeps the public surface unchanged (`run`, `streamRead`, `probe`,
 * `listSchemas`, `listTables`, `describeTable`) while delegating transport work
 * to the unified adapter contract in `src/db/driver-contract.js`. The default
 * transport for the four client-backed dialects is still the CLI adapter, so
 * existing projects and receipts keep their exact behaviour.
 *
 * @module src/db/read
 */
import {assertReadOnly, enforceRowLimit} from '../core/sql-safety.js';
import {DIALECTS, escapeSqlLiteral, listSchemasSql, listTablesSql} from './dialects.js';
import {createDriverRegistry} from './driver-registry.js';
import {DriverUnavailableError} from './driver-contract.js';
import {assertSshTlsCombination, openSshTunnel, sshEnabled} from './ssh-tunnel.js';

/** Defaults applied when the Config does not override them. */
export const RUNNER_DEFAULTS = Object.freeze({
  timeoutMs: 30_000,
  maxRows: 200,
  maxBytes: 8 * 1024 * 1024,
  graceMs: 5_000,
});

/** Hard ceiling for a configured timeout (matches `timeoutOf`). */
const MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000;

/**
 * Normalise an optional positive timeout without inventing a value.
 *
 * @param {unknown} value candidate.
 * @returns {number|undefined} positive integer milliseconds, or undefined.
 */
function configuredTimeout(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return undefined;
  return Math.min(Math.floor(number), MAX_TIMEOUT_MS);
}

/**
 * Connect budget for one connection.
 *
 * Connect work (TCP, DB handshake, TLS, SSH tunnel open) is capped by the
 * runner default and by the per-connection `connectTimeoutMs`; it is never the
 * query budget. A historical source without the field keeps the old default.
 *
 * @param {object} connection stored connection.
 * @param {{timeoutMs?: number}} [defaults] runner defaults.
 * @returns {number} connect timeout in milliseconds.
 */
export function resolveConnectTimeout(connection, defaults = RUNNER_DEFAULTS) {
  const ceiling = configuredTimeout(defaults?.timeoutMs) ?? RUNNER_DEFAULTS.timeoutMs;
  const configured = configuredTimeout(connection?.connectTimeoutMs);
  return configured === undefined ? ceiling : Math.min(ceiling, configured);
}

/**
 * Statement budget for one connection/request.
 *
 * A per-request timeout can only lower the connection's `queryTimeoutMs`; it
 * cannot raise the persisted ceiling. The runner default is the fallback for
 * both, so a source without the field behaves exactly as before.
 *
 * @param {object} connection stored connection.
 * @param {number|undefined} requestTimeoutMs caller-provided timeout.
 * @param {{timeoutMs?: number}} [defaults] runner defaults.
 * @returns {number} query timeout in milliseconds.
 */
export function resolveQueryTimeout(connection, requestTimeoutMs, defaults = RUNNER_DEFAULTS) {
  const fallback = configuredTimeout(defaults?.timeoutMs) ?? RUNNER_DEFAULTS.timeoutMs;
  const requestBudget = configuredTimeout(requestTimeoutMs) ?? fallback;
  const configured = configuredTimeout(connection?.queryTimeoutMs);
  return configured === undefined ? requestBudget : Math.min(requestBudget, configured);
}

/**
 * The effective TLS mode of a connection for tunnel/identity decisions.
 *
 * This mirrors the per-dialect defaults used by the adapters; it never enables
 * TLS for a legacy connection that did not ask for it.
 *
 * @param {object} connection stored connection.
 * @param {'cli'|'native'} driverMode effective driver mode.
 * @returns {string} TLS mode.
 */
export function connectionTlsMode(connection, driverMode) {
  const dialect = connection?.dialect;
  if (dialect === 'mysql' || dialect === 'postgres') {
    if (typeof connection.tlsMode === 'string' && connection.tlsMode !== '') return connection.tlsMode;
    return dialect === 'postgres' && driverMode === 'native' ? 'required' : 'disabled';
  }
  if (dialect === 'oracle') {
    // SQL*Plus never consumes the Thin TCPS/Wallet fields; a dormant
    // oracleTlsMode left over from a native switch must not block CLI + SSH.
    if (driverMode === 'cli') return 'disabled';
    if (typeof connection.oracleTlsMode === 'string' && connection.oracleTlsMode !== '') return connection.oracleTlsMode;
    return 'required';
  }
  if (dialect === 'sqlserver') {
    if (typeof connection.tlsMode === 'string' && connection.tlsMode !== '') return connection.tlsMode;
    return connection.trustServerCertificate === true ? 'required' : 'verify-identity';
  }
  return 'disabled';
}

/**
 * Read-only database runner.
 */
export class ReadOnlyRunner {
  /** @type {object} */
  #logger;
  /** @type {{timeoutMs: number, maxRows: number, maxBytes: number, graceMs: number}} */
  #defaults;
  /** @type {import('./driver-registry.js').DriverRegistry} */
  #registry;
  /** @type {((ref: string) => Promise<string|undefined>)|undefined} */
  #resolveSecret;

  /**
   * @param {{
   *   spawn?: (spec: object) => any,
   *   resolveExecutable?: (command: string, env?: object, signal?: AbortSignal) => Promise<string>,
   *   logger?: object,
   *   defaults?: Partial<typeof RUNNER_DEFAULTS>,
   *   registry?: import('./driver-registry.js').DriverRegistry,
   *   nativeEnabled?: boolean|{mysql?: boolean, postgres?: boolean, oracle?: boolean},
   *   adapters?: Record<string, object>,
   *   resolveSecret?: (ref: string) => Promise<string|undefined>,
   * }} options injected primitives.
   */
  constructor(options) {
    this.#logger = options.logger ?? {};
    this.#defaults = {...RUNNER_DEFAULTS, ...(options.defaults ?? {})};
    this.#resolveSecret = typeof options.resolveSecret === 'function' ? options.resolveSecret : undefined;
    this.#registry = options.registry ?? createDriverRegistry({
      spawn: options.spawn,
      resolveExecutable: options.resolveExecutable,
      logger: this.#logger,
      defaults: this.#defaults,
      nativeEnabled: options.nativeEnabled,
      adapters: options.adapters,
    });
  }

  /**
   * Resolve the SSH secrets referenced by a connection.
   *
   * Secrets are resolved per call and never stored on the connection or in a
   * session. A reference that exists but cannot be resolved fails closed.
   *
   * @param {object} connection stored connection.
   * @param {{sshPassword?: string, sshPrivateKeyPassphrase?: string}} request request.
   * @returns {Promise<{sshPassword?: string, sshPrivateKeyPassphrase?: string}>} secrets.
   */
  async #sshSecrets(connection, request) {
    const secrets = {};
    let password = typeof request?.sshPassword === 'string' && request.sshPassword !== '' ? request.sshPassword : undefined;
    if (password === undefined && typeof connection.sshPasswordRef === 'string' && connection.sshPasswordRef !== '') {
      password = await this.#secret(connection.sshPasswordRef, 'SSH 密码');
    }
    if (password !== undefined) secrets.sshPassword = password;
    let passphrase = typeof request?.sshPrivateKeyPassphrase === 'string' && request.sshPrivateKeyPassphrase !== ''
      ? request.sshPrivateKeyPassphrase
      : undefined;
    if (passphrase === undefined && typeof connection.sshPrivateKeyPassphraseRef === 'string' && connection.sshPrivateKeyPassphraseRef !== '') {
      passphrase = await this.#secret(connection.sshPrivateKeyPassphraseRef, 'SSH 私钥口令');
    }
    if (passphrase !== undefined) secrets.sshPrivateKeyPassphrase = passphrase;
    return secrets;
  }

  /**
   * Resolve one credential reference through the host credential service.
   *
   * @param {string} ref credential reference.
   * @param {string} label human-readable label.
   * @param {string} [driver] diagnostic driver label.
   * @returns {Promise<string>} secret.
   */
  async #secret(ref, label, driver = 'ssh') {
    if (this.#resolveSecret === undefined) {
      throw new DriverUnavailableError(`${label}的凭据服务不可用，无法解析 ${ref}。`, {driver});
    }
    const value = await this.#resolveSecret(ref);
    if (typeof value !== 'string' || value === '') {
      throw new DriverUnavailableError(`${label}的凭据引用「${ref}」未配置内容。`, {driver});
    }
    return value;
  }

  /**
   * Resolve the transient TLS client-key passphrase for one call.
   *
   * A stored source only carries `tlsKeyPassphraseRef`; the passphrase itself
   * is resolved per call, handed to the adapter in the connect context, and
   * never copied onto the connection object, a session summary, a receipt, or
   * a log line. A request-level transient value is accepted for the draft
   * connection test, mirroring the SSH passphrase.
   *
   * @param {object} connection stored connection.
   * @param {object|undefined} request runner request.
   * @returns {Promise<string|undefined>} passphrase, when configured.
   */
  async #tlsKeyPassphrase(connection, request) {
    if (typeof request?.tlsKeyPassphrase === 'string' && request.tlsKeyPassphrase !== '') return request.tlsKeyPassphrase;
    const ref = connection?.tlsKeyPassphraseRef;
    if (typeof ref !== 'string' || ref === '') return undefined;
    return this.#secret(ref, 'TLS 客户端私钥口令', 'tls');
  }

  /**
   * Open one adapter session, behind an SSH tunnel when configured.
   *
   * The tunnel is opened before the database connection and closed by
   * `#closeSession` even when the query or connect fails. A tunnel never
   * replaces database TLS: the effective connection keeps the original host
   * for certificate identity and only exposes the local forwarded endpoint.
   *
   * @param {object} connection connection.
   * @param {object} request runner request.
   * @returns {Promise<{adapter: object, session: object, tunnel: object|null}>} opened session.
   */
  async #openSession(connection, request) {
    const adapter = this.#registry.adapterFor(connection);
    const connectTimeoutMs = resolveConnectTimeout(connection, this.#defaults);
    const queryTimeoutMs = resolveQueryTimeout(connection, request?.timeoutMs, this.#defaults);
    // Resolve the passphrase before any network work so an unreadable
    // credential fails closed without opening a tunnel or a socket.
    const tlsKeyPassphrase = await this.#tlsKeyPassphrase(connection, request);
    let tunnel = null;
    let effective = connection;
    if (sshEnabled(connection)) {
      assertSshTlsCombination(connection, {
        dialect: connection.dialect,
        driver: adapter.mode,
        mode: connectionTlsMode(connection, adapter.mode),
        trustServerCertificate: connection.trustServerCertificate === true,
      });
      const secrets = await this.#sshSecrets(connection, request);
      tunnel = await openSshTunnel(connection, {
        ...secrets,
        signal: request?.signal,
        timeoutMs: connectTimeoutMs,
      });
      effective = {
        ...connection,
        sshTunnelActive: true,
        sshTunnelLocalHost: tunnel.localHost,
        sshTunnelLocalPort: tunnel.localPort,
        sshTunnelFingerprint: tunnel.fingerprint,
      };
    }
    try {
      const session = await adapter.connect(effective, {
        password: request?.password,
        signal: request?.signal,
        // The connect budget is deliberately separate from the statement
        // budget: a big query may legitimately outlive the TCP/TLS handshake.
        timeoutMs: connectTimeoutMs,
        queryTimeoutMs,
        // Transient only: never persisted on the connection or logged.
        ...(tlsKeyPassphrase === undefined ? {} : {tlsKeyPassphrase}),
      });
      return {adapter, session, tunnel};
    } catch (error) {
      if (tunnel !== null) await tunnel.close().catch(() => {});
      throw error;
    }
  }

  /**
   * Close an adapter session and its tunnel, preserving the first failure.
   *
   * @param {{adapter: object, session: object, tunnel: object|null}} opened opened session.
   * @returns {Promise<void>} resolves after both are closed.
   */
  async #closeSession(opened) {
    let failure = null;
    try {
      await opened.adapter.close(opened.session);
    } catch (error) {
      failure = error;
    }
    if (opened.tunnel !== null) {
      try {
        await opened.tunnel.close();
      } catch (error) {
        if (failure === null) failure = error;
      }
    }
    if (failure !== null) throw failure;
  }

  /** @returns {import('./driver-registry.js').DriverRegistry} the driver registry. */
  get registry() {
    return this.#registry;
  }

  /**
   * Whether the selected adapter supports bounded streaming for a connection.
   *
   * The dataset loader uses this to avoid falling back to LIMIT/OFFSET paging
   * for native PostgreSQL (which would lose the single-query snapshot).
   *
   * @param {import('./dialects.js').Connection} connection connection.
   * @returns {boolean} true when streamRead can be used.
   */
  streamable(connection) {
    const adapter = this.#registry.adapterFor(connection);
    return adapter.capabilities?.stream === true;
  }

  /**
   * Stream one statement through the selected adapter.
   *
   * The CLI transport supports streaming only for MySQL (its client's XML mode
   * is the only stream the existing reader can consume); native adapters
   * declare streaming support in `capabilities.stream`.
   *
   * @param {object} connection connection.
   * @param {object} request stream request.
   * @returns {Promise<object>} streamed result.
   */
  async streamRead(connection, request) {
    const adapter = this.#registry.adapterFor(connection);
    if (adapter.capabilities?.stream !== true) {
      throw new Error('streamRead 目前只支持 MySQL。');
    }
    const opened = await this.#openSession(connection, request);
    try {
      return await opened.adapter.streamRead(opened.session, {
        ...request,
        // The connection-level query ceiling is enforced here, once, so every
        // adapter and every caller observe the same budget.
        timeoutMs: resolveQueryTimeout(connection, request.timeoutMs, this.#defaults),
        maxRows: request.maxRows ?? this.#defaults.maxRows,
        maxBytes: request.maxBytes ?? this.#defaults.maxBytes,
      });
    } finally {
      await this.#closeSession(opened);
    }
  }

  /**
   * Check whether a connection can be used, without executing a query.
   *
   * `available: false` always carries a machine-readable reason; the workbench
   * shows the reason verbatim rather than pretending the source is connected.
   *
   * @param {import('./dialects.js').Connection} connection connection.
   * @param {AbortSignal} [signal] cancellation.
   * @returns {Promise<object>} probe result.
   */
  async probe(connection, signal) {
    const descriptor = DIALECTS[connection.dialect];
    if (descriptor === undefined) return {available: false, reason: `未知数据库类型：${connection.dialect}`, enforcement: 'none', note: ''};
    if (!descriptor.supported) {
      return {available: false, reason: `${descriptor.label} 本版未实现，连接不会被启用。`, enforcement: 'none', note: descriptor.readOnlyNote};
    }
    let adapter;
    try {
      adapter = this.#registry.adapterFor(connection);
    } catch (error) {
      if (error instanceof DriverUnavailableError) {
        return {available: false, reason: error.message, enforcement: 'none', note: ''};
      }
      throw error;
    }
    const probe = await adapter.probe(connection, {signal});
    if (!sshEnabled(connection)) return probe;
    // Probe reports the *configured* tunnel; a real SSH handshake happens when
    // the test query opens the session, so a probe never claims the tunnel is
    // already verified.
    try {
      await import('ssh2');
    } catch {
      return {
        ...probe,
        available: false,
        reason: 'SSH 隧道依赖 ssh2 未加载：请在 DSH 插件管理中重新安装或更新本插件，然后重启 DSH；本地开发目录可执行 npm ci。',
        ssh: {enabled: true, verified: false},
      };
    }
    return {
      ...probe,
      ssh: {
        enabled: true,
        host: connection.sshHost,
        port: connection.sshPort ?? 22,
        authMode: connection.sshAuthMode,
        fingerprint: connection.sshHostFingerprint ?? null,
        verified: false,
      },
    };
  }

  /**
   * Run one validated read-only statement.
   *
   * @param {import('./dialects.js').Connection} connection connection.
   * @param {{
   *   sql: string,
   *   password?: string,
   *   tlsKeyPassphrase?: string,
   *   signal?: AbortSignal,
   *   timeoutMs?: number,
   *   maxRows?: number,
   *   maxBytes?: number,
   *   label?: string,
   * }} request query request.
   * @returns {Promise<object>} parsed result.
   */
  async run(connection, request) {
    const label = request.label ?? 'db-query-read';
    const statement = String(request.sql ?? '');
    assertReadOnly(statement, connection.dialect, label);
    const maxRows = request.maxRows ?? this.#defaults.maxRows;
    // A final export must keep the exact statement; the caller trims after
    // parsing instead of silently appending a preview limit.
    const limited = request.limitInSql === false
      ? {sql: statement, rowLimitExceeded: false}
      : enforceRowLimit(statement, connection.dialect, maxRows);
    const opened = await this.#openSession(connection, request);
    try {
      const result = await opened.adapter.query(opened.session, {
        ...request,
        sql: limited.sql,
        maxRows,
        maxBytes: request.maxBytes ?? this.#defaults.maxBytes,
        // Separate from the connect budget and bounded by both the caller and
        // the persisted per-connection query timeout.
        timeoutMs: resolveQueryTimeout(connection, request.timeoutMs, this.#defaults),
      });
      // The row ceiling is enforced inside the SQL for every dialect that
      // accepts a limit clause, so the adapter can only ever observe exactly
      // `maxRows` rows — never `maxRows + 1`. Without promoting that fact here
      // the caller could not distinguish a complete N-row result from a
      // silently truncated one. A dialect whose client output already reports
      // the overflow keeps its own (exact) flag.
      const rowLimitExceeded = result.rowLimitExceeded === true
        || (limited.limited === true && result.rows.length >= maxRows);
      const warnings = rowLimitExceeded && result.rowLimitExceeded !== true
        ? [...(result.warnings ?? []), `结果达到行数上限 ${maxRows} 行，可能仍有未返回的行。`]
        : result.warnings;
      return {...result, rowLimitExceeded, warnings, executedSql: limited.sql};
    } finally {
      await this.#closeSession(opened);
    }
  }

  /**
   * List schemas for a connection.
   *
   * @param {import('./dialects.js').Connection} connection connection.
   * @param {{password?: string, signal?: AbortSignal}} request request.
   * @returns {Promise<string[]>} schema names.
   */
  async listSchemas(connection, request = {}) {
    const result = await this.run(connection, {
      ...request,
      sql: listSchemasSql(connection.dialect),
      maxRows: 500,
      label: 'db-schema-inspect',
    });
    if (result.exitCode !== 0) throw new Error(`列举 schema 失败：${result.stderr ?? '未知错误'}`);
    const first = result.columns[0];
    return result.rows.map((row) => row[first]).filter((value) => typeof value === 'string');
  }

  /**
   * List tables and views.
   *
   * @param {import('./dialects.js').Connection} connection connection.
   * @param {{password?: string, signal?: AbortSignal, schema?: string}} request request.
   * @returns {Promise<{schema: string|null, table: string, type: string|null}[]>} table list.
   */
  async listTables(connection, request = {}) {
    const result = await this.run(connection, {
      password: request.password,
      signal: request.signal,
      sql: listTablesSql(connection.dialect, request.schema),
      maxRows: 5000,
      label: 'db-schema-inspect',
    });
    if (result.exitCode !== 0) throw new Error(`列举表失败：${result.stderr ?? '未知错误'}`);
    const keys = result.columns;
    const schemaKey = keys.find((key) => /schema|owner|table_schema/i.test(key)) ?? keys[0];
    const tableKey = keys.find((key) => /table_name|name/i.test(key)) ?? keys[1];
    const typeKey = keys.find((key) => /type/i.test(key));
    return result.rows.map((row) => ({
      schema: schemaKey === tableKey ? null : row[schemaKey],
      table: row[tableKey],
      type: typeKey === undefined ? null : row[typeKey],
    }));
  }

  /**
   * Describe one table's columns.
   *
   * @param {import('./dialects.js').Connection} connection connection.
   * @param {{password?: string, signal?: AbortSignal, schema?: string, table: string}} request request.
   * @returns {Promise<{name: string, type: string|null, nullable: boolean|null, position: number}[]>} columns.
   */
  async describeTable(connection, request) {
    if (typeof request.table !== 'string' || request.table.trim() === '') throw new Error('describeTable 需要表名。');
    const dialect = connection.dialect;
    // Table and schema names are always interpolated through the dialect's
    // string-literal escaper (never as bare identifiers), so names containing
    // hyphens/spaces stay usable and quotes/backslashes cannot break out.
    const tableLiteral = (value) => escapeSqlLiteral(value, dialect);
    let sql;
    if (dialect === 'sqlite') sql = `SELECT name, type, CASE WHEN "notnull" = 0 THEN 1 ELSE 0 END AS nullable, cid AS position FROM pragma_table_info(${tableLiteral(request.table)})`;
    else if (dialect === 'mysql') sql = `SELECT column_name AS name, column_type AS type, is_nullable AS nullable, ordinal_position AS position FROM information_schema.columns WHERE table_schema = ${tableLiteral(request.schema ?? connection.database ?? '')} AND table_name = ${tableLiteral(request.table)} ORDER BY ordinal_position`;
    else if (dialect === 'postgres') sql = `SELECT column_name AS name, data_type AS type, is_nullable AS nullable, ordinal_position AS position FROM information_schema.columns WHERE table_schema = ${tableLiteral(request.schema ?? 'public')} AND table_name = ${tableLiteral(request.table)} ORDER BY ordinal_position`;
    else if (dialect === 'sqlserver') sql = `SELECT COLUMN_NAME AS name, DATA_TYPE AS type, IS_NULLABLE AS nullable, ORDINAL_POSITION AS position FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ${tableLiteral(request.schema ?? 'dbo')} AND TABLE_NAME = ${tableLiteral(request.table)} ORDER BY ORDINAL_POSITION`;
    else if (dialect === 'oracle') {
      // Oracle stores unquoted names in upper case; a quoted mixed-case name is
      // stored verbatim, so accept both forms instead of forcing upper case.
      const upper = request.table.toUpperCase();
      const owner = request.schema ?? (connection.user ?? '').toUpperCase();
      const ownerClause = owner === '' ? '' : `owner = ${tableLiteral(owner)} AND `;
      sql = `SELECT column_name AS name, data_type AS type, CASE WHEN nullable = 'Y' THEN 'YES' ELSE 'NO' END AS nullable, column_id AS position FROM all_tab_columns WHERE ${ownerClause}(table_name = ${tableLiteral(request.table)} OR table_name = ${tableLiteral(upper)}) ORDER BY column_id`;
    }
    else throw new Error(`数据库类型 ${dialect} 本版未实现。`);
    const result = await this.run(connection, {...request, sql, maxRows: 2000, label: 'db-schema-inspect'});
    if (result.exitCode !== 0) throw new Error(`读取表结构失败：${result.stderr ?? '未知错误'}`);
    // Oracle SQL*Plus returns projected aliases in upper case (`AS name` arrives
    // as `NAME`), so reading only the lower-case key silently dropped every
    // column name, type and nullability and produced column_1..N with nulls.
    // Resolve by key case-insensitively; other dialects keep exact matches.
    const field = (row, key) => {
      if (row[key] !== undefined) return row[key];
      const actual = Object.keys(row).find((name) => name.toLowerCase() === key);
      return actual === undefined ? undefined : row[actual];
    };
    return result.rows.map((row, index) => {
      const nullable = field(row, 'nullable');
      return {
        name: String(field(row, 'name') ?? `column_${index + 1}`),
        type: field(row, 'type') ?? null,
        nullable: nullable === null || nullable === undefined ? null : /^(yes|true|1)$/i.test(String(nullable)),
        position: Number(field(row, 'position') ?? index + 1),
      };
    }).sort((left, right) => left.position - right.position);
  }
}

/**
 * Create a runner backed by the Cordis subprocess service.
 *
 * @param {{subprocess: object, logger?: object, defaults?: object, nativeDrivers?: boolean|{mysql?: boolean, postgres?: boolean, oracle?: boolean}, resolveSecret?: (ref: string) => Promise<string|undefined>}} context host context.
 * @returns {ReadOnlyRunner} runner.
 */
export function createRunner(context) {
  const subprocess = context.subprocess;
  return new ReadOnlyRunner({
    spawn: (spec) => subprocess.spawn(spec),
    resolveExecutable: (command, env, signal) => subprocess.resolveExecutable(command, env, signal),
    logger: context.logger,
    defaults: context.defaults,
    nativeEnabled: context.nativeDrivers,
    resolveSecret: context.resolveSecret,
  });
}
