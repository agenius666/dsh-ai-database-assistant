/**
 * Project, session binding, source, and catalog services.
 *
 * Isolation model: every call takes a project id, and tool calls additionally
 * take the calling session id which must be bound to that project. There is no
 * "current project" global, so one session can never reach another project's
 * sources by changing an argument.
 *
 * @module src/services/projects
 */
import {createHash} from 'node:crypto';
import {promises as fs} from 'node:fs';
import {basename, extname} from 'node:path';

import {AssistantError, ERROR_CODES} from '../core/errors.js';
import {credentialRefForSource, isCredentialRef} from '../core/credential-ref.js';
import {newId} from '../core/ids.js';
import {redactText} from '../core/redact.js';
import {hostPlatform, validateUserPath} from '../core/user-path.js';
import {DIALECTS, dialectMenu, explainClientFailure} from '../db/dialects.js';
import {connectionTlsMode} from '../db/read.js';
import {cliCapability, mysqlNativeCapability, oracleNativeCapability, postgresNativeCapability, sqliteNativeCapability} from '../db/driver-capabilities.js';
import {nativeDriverAllowed, normalizeNativeDrivers} from '../db/driver-policy.js';
import {normalizeOracleTlsMode, normalizeTlsMode} from '../db/tls-modes.js';
import {sqlserverTlsMode} from '../db/sqlserver-tls.js';
import {buildOracleConnect, customConnectString} from '../db/oracle-connect.js';
import {SshTunnelError, normalizeSshConfig, probeSshHostKey} from '../db/ssh-tunnel.js';
import {StoreCorruptError} from '../store.js';

/** Maximum bytes accepted for one imported file. */
export const MAX_IMPORT_BYTES = 512 * 1024 * 1024;
/** Hard ceiling for a per-source row override. */
export const MAX_ROWS_PER_SOURCE = 1_000_000;
/** Largest valid TCP port. */
export const MAX_PORT = 65_535;
/** Supported file extensions. */
export const SUPPORTED_FILE_EXTENSIONS = Object.freeze(['.xlsx', '.csv', '.tsv', '.json', '.jsonl', '.ndjson', '.txt']);

/** Oracle-native-only fields kept separate from CLI sqlplus configuration. */
const ORACLE_CONFIG_KEYS = Object.freeze([
  'oracleConnectString', 'oracleTlsMode', 'oracleWalletPath', 'oracleServerDn',
  'oracleConfigDir', 'sid', 'oracleConnectType', 'oracleTnsAlias',
]);

/** Per-connection transport options shared by the four network databases. */
const CONNECTION_OPTION_KEYS = Object.freeze([
  'connectTimeoutMs', 'queryTimeoutMs', 'tlsServerName', 'customParams',
]);

/** Per-connection SQL Server options. */
const SQLSERVER_OPTION_KEYS = Object.freeze(['sqlserverInstance', 'sqlserverAuthMode']);

/** Oracle connection-identifier modes. */
export const ORACLE_CONNECT_TYPES = Object.freeze(['service', 'sid', 'tns', 'descriptor']);

/** Whitelisted custom connection parameters per dialect. */
const CUSTOM_PARAM_SPECS = Object.freeze({
  mysql: Object.freeze(['timezone', 'appName']),
  postgres: Object.freeze(['application_name']),
  sqlserver: Object.freeze(['appName']),
});

/** SSH tunnel fields persisted on a database source. */
const SSH_CONFIG_KEYS = Object.freeze([
  'sshTunnel', 'sshHost', 'sshPort', 'sshUser', 'sshAuthMode', 'sshPrivateKeyPath',
  'sshPasswordRef', 'sshPrivateKeyPassphraseRef', 'sshHostFingerprint',
  'sshConnectTimeoutMs', 'sshKeepaliveIntervalMs', 'sshKeepaliveCountMax',
  'sshRemoteHost', 'sshRemotePort',
]);

/** Literal SSH secrets that must never be persisted. */
const SSH_SECRET_FIELDS = Object.freeze(['sshPassword', 'sshPrivateKeyPassphrase', 'sshKeyPassphrase']);

/**
 * Pick the SSH fields present on an input object.
 *
 * @param {object} input input.
 * @returns {object} SSH fields.
 */
function pickSsh(input) {
  const picked = {};
  for (const key of SSH_CONFIG_KEYS) {
    if (input?.[key] !== undefined) picked[key] = input[key];
  }
  return picked;
}

/**
 * Read the id of a freshly created source.
 *
 * @param {object} source created source.
 * @returns {string} source id.
 */
function sourceIdOf(source) {
  return String(source?.id ?? '');
}

/**
 * Build the credential-reference half of an SSH patch from recorded writes.
 *
 * @param {Array<{kind: string, ref: string}>} written writes performed by the save.
 * @returns {Record<string, string>} patch fragment.
 */
function sshRefPatch(written) {
  const patch = {};
  for (const entry of written) {
    patch[entry.kind === 'password' ? 'sshPasswordRef' : 'sshPrivateKeyPassphraseRef'] = entry.ref;
  }
  return patch;
}

/**
 * Resolve one stored credential value without ever surfacing it.
 *
 * @param {object} credentials DSH credential provider.
 * @param {string} ref credential reference.
 * @returns {Promise<string|undefined>} stored value, or undefined when absent.
 */
async function resolveSecretValue(credentials, ref) {
  const resolved = await credentials.resolve(ref);
  const value = resolved === undefined || resolved === null ? '' : String(resolved.value ?? '');
  return value === '' ? undefined : value;
}

/**
 * Flatten an error into a single message line for a compound failure.
 *
 * @param {unknown} error failure.
 * @returns {string} message.
 */
function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Normalise SSH fields with the tunnel module's validation.
 *
 * Off-dialect fields are rejected, literal secrets are rejected, and a
 * configured private key must be a readable absolute path.
 *
 * @param {object} input input fields.
 * @param {string} dialect dialect.
 * @returns {Promise<object|null>} normalised SSH fields, or null for SQLite.
 * @throws {AssistantError} on invalid input.
 */
async function normalizeSshFields(input, dialect, options = {}) {
  for (const key of SSH_SECRET_FIELDS) {
    if (input?.[key] !== undefined) {
      throw new AssistantError(ERROR_CODES.invalidInput, 'SSH 密码/私钥口令不接受明文；请保存到 DSH 凭据并填写凭据引用（sshPasswordRef / sshPrivateKeyPassphraseRef）。');
    }
  }
  let normalised;
  try {
    normalised = normalizeSshConfig(input, dialect, options);
  } catch (error) {
    if (error instanceof SshTunnelError) throw new AssistantError(ERROR_CODES.invalidInput, error.message);
    throw error;
  }
  if (normalised === null) return null;
  for (const key of ['sshPasswordRef', 'sshPrivateKeyPassphraseRef']) {
    const value = normalised[key];
    if (value !== undefined && !isCredentialRef(value)) {
      throw new AssistantError(ERROR_CODES.invalidInput, `${key} 只能包含字母、数字和下划线，且必须以字母或下划线开头。`);
    }
  }
  if (normalised.sshPrivateKeyPath !== undefined) {
    normalised.sshPrivateKeyPath = requireUserPath(normalised.sshPrivateKeyPath, 'SSH 私钥文件');
    if (normalised.sshTunnel === true) {
      await fs.access(normalised.sshPrivateKeyPath).catch(() => {
        throw new AssistantError(ERROR_CODES.sourceUnavailable, `SSH 私钥文件不存在或不可读：${normalised.sshPrivateKeyPath}`);
      });
    }
  }
  return normalised;
}

/**
 * Collect the credential references used by one source.
 *
 * @param {object} source source.
 * @returns {string[]} non-empty credential refs.
 */
export function credentialRefsOfSource(source) {
  return ['passwordRef', 'sshPasswordRef', 'sshPrivateKeyPassphraseRef', 'tlsKeyPassphraseRef']
    .map((key) => source?.[key])
    .filter((ref) => typeof ref === 'string' && ref !== '');
}

/**
 * Resolve the connection schema.
 *
 * PostgreSQL databases contain schemas, SQL Server uses dbo by default, Oracle
 * is owned by the connecting user and SQLite is always `main`. Treating the
 * database name as a schema (the previous behavior) hides every PostgreSQL
 * table because the database name is not a schema.
 *
 * @param {object} source database source.
 * @returns {string|undefined} schema to inspect.
 */
export function connectionSchemaOf(source) {
  if (typeof source.schema === 'string' && source.schema !== '') return source.schema;
  if (source.dialect === 'postgres') return 'public';
  if (source.dialect === 'sqlserver') return 'dbo';
  if (source.dialect === 'sqlite') return 'main';
  if (source.dialect === 'oracle') return source.user ? String(source.user).toUpperCase() : undefined;
  return source.database;
}

/**
 * Project registry and per-project resources.
 */
export class ProjectService {
  /** @type {import('../store.js').JsonStore} */
  #store;
  /** @type {object} */
  #logger;
  /** @type {object|null} */
  #runner;
  /** @type {Map<string, Promise<void>>} per-file read/modify/write locks. */
  #locks = new Map();
  /** @type {Promise<object>|null} cached SQLite native capability. */
  #sqliteCapability = null;
  /** @type {Promise<object>|null} cached MySQL native capability. */
  #mysqlCapability = null;
  /** @type {Promise<object>|null} cached PostgreSQL native capability. */
  #pgCapability = null;
  /** @type {Promise<object>|null} cached Oracle native capability. */
  #oracleCapability = null;
  /** @type {{mysql: boolean, postgres: boolean, oracle: boolean}} */
  #nativePolicy;

  /**
   * @param {{store: object, runner?: object, logger?: object}} options services.
   */
  constructor(options) {
    this.#store = options.store;
    this.#runner = options.runner ?? null;
    this.#logger = options.logger ?? {};
    this.#nativePolicy = normalizeNativeDrivers(options.nativeDrivers);
  }

  /**
   * Product default for a newly-created connection.
   *
   * This is deliberately NOT used for a stored source without `driverMode`:
   * `effectiveDriverMode()` keeps those on their historic CLI/existing transport,
   * so opening a native driver never migrates an existing connection.
   *
   * Since phase 12 Oracle follows the same rule as MySQL/PostgreSQL: a new
   * connection defaults to the built-in Thin driver when the product gate is on
   * AND the current runtime really provides a usable node-oracledb Thin. An
   * unusable runtime (or an administrator's explicit disable) falls back to
   * SQL*Plus rather than offering a driver that cannot connect.
   *
   * @param {string} dialect dialect.
   * @returns {Promise<'cli'|'native'>} default for a new connection.
   */
  async #defaultDriverMode(dialect) {
    if (dialect === 'sqlserver') return 'native';
    if (dialect === 'oracle') {
      if (!nativeDriverAllowed(this.#nativePolicy, 'oracle')) return 'cli';
      if (this.#oracleCapability === null) this.#oracleCapability = oracleNativeCapability();
      return (await this.#oracleCapability).available === true ? 'native' : 'cli';
    }
    if (dialect === 'sqlite') {
      if (this.#sqliteCapability === null) this.#sqliteCapability = sqliteNativeCapability();
      return (await this.#sqliteCapability).available === true ? 'native' : 'cli';
    }
    if (dialect === 'mysql') {
      if (!nativeDriverAllowed(this.#nativePolicy, 'mysql')) return 'cli';
      if (this.#mysqlCapability === null) this.#mysqlCapability = mysqlNativeCapability();
      return (await this.#mysqlCapability).available === true ? 'native' : 'cli';
    }
    if (dialect === 'postgres') {
      if (!nativeDriverAllowed(this.#nativePolicy, 'postgres')) return 'cli';
      if (this.#pgCapability === null) this.#pgCapability = postgresNativeCapability();
      return (await this.#pgCapability).available === true ? 'native' : 'cli';
    }
    return 'cli';
  }

  /**
   * Refuse to persist MySQL native when it is not authorized or mysql2 is absent.
   *
   * @returns {Promise<void>} resolves when native is available.
   * @throws {AssistantError} with an actionable reason.
   */
  async #requireNativeMysql() {
    if (!nativeDriverAllowed(this.#nativePolicy, 'mysql')) {
      throw new AssistantError(ERROR_CODES.sourceUnavailable, 'MySQL 内置驱动已被宿主配置禁用（nativeDrivers.mysql=false）；请改用命令行兼容模式，或由管理员重新启用。');
    }
    if (this.#mysqlCapability === null) this.#mysqlCapability = mysqlNativeCapability();
    const capability = await this.#mysqlCapability;
    if (capability.available !== true) {
      throw new AssistantError(ERROR_CODES.sourceUnavailable, `MySQL 内置驱动当前不可用：${capability.reason ?? '运行时能力检查未通过'} 可改用命令行兼容模式。`);
    }
  }

  /**
   * Refuse to persist PostgreSQL native when it is not authorized or pg is absent.
   *
   * @returns {Promise<void>} resolves when native is available.
   * @throws {AssistantError} with an actionable reason.
   */
  async #requireNativePostgres() {
    if (!nativeDriverAllowed(this.#nativePolicy, 'postgres')) {
      throw new AssistantError(ERROR_CODES.sourceUnavailable, 'PostgreSQL 内置驱动已被宿主配置禁用（nativeDrivers.postgres=false）；请改用命令行兼容模式，或由管理员重新启用。');
    }
    if (this.#pgCapability === null) this.#pgCapability = postgresNativeCapability();
    const capability = await this.#pgCapability;
    if (capability.available !== true) {
      throw new AssistantError(ERROR_CODES.sourceUnavailable, `PostgreSQL 内置驱动当前不可用：${capability.reason ?? '运行时能力检查未通过'} 可改用命令行兼容模式。`);
    }
  }

  /**
   * Refuse to persist Oracle native unless it is authorized and Thin is usable.
   *
   * @returns {Promise<void>} resolves when native is available.
   * @throws {AssistantError} with an actionable reason.
   */
  async #requireNativeOracle() {
    if (!nativeDriverAllowed(this.#nativePolicy, 'oracle')) {
      throw new AssistantError(ERROR_CODES.sourceUnavailable, 'Oracle 内置驱动已被宿主配置禁用（nativeDrivers.oracle=false）；请改用 SQL*Plus 命令行兼容模式，或由管理员重新启用。');
    }
    if (this.#oracleCapability === null) this.#oracleCapability = oracleNativeCapability();
    const capability = await this.#oracleCapability;
    if (capability.available !== true) {
      throw new AssistantError(ERROR_CODES.sourceUnavailable, `Oracle 内置驱动当前不可用：${capability.reason ?? '运行时能力检查未通过'} 可改用命令行兼容模式。`);
    }
  }

  /**
   * Report the native-driver capability the connection form can offer.
   *
   * The result is cached because the Host runtime does not change while the
   * plugin is loaded; a Node upgrade requires a DSH restart anyway.
   *
   * @returns {Promise<{sqlite: {native: object}, mysql: {native: object}, postgres: {native: object}, oracle: {native: object}}>} capabilities.
   */
  async driverCapabilities() {
    if (this.#sqliteCapability === null) this.#sqliteCapability = sqliteNativeCapability();
    const sqlite = await this.#sqliteCapability;
    if (this.#mysqlCapability === null) this.#mysqlCapability = mysqlNativeCapability();
    const mysql = await this.#mysqlCapability;
    if (this.#pgCapability === null) this.#pgCapability = postgresNativeCapability();
    const postgres = await this.#pgCapability;
    if (this.#oracleCapability === null) this.#oracleCapability = oracleNativeCapability();
    const oracle = await this.#oracleCapability;
    const mysqlAuthorized = nativeDriverAllowed(this.#nativePolicy, 'mysql');
    const postgresAuthorized = nativeDriverAllowed(this.#nativePolicy, 'postgres');
    const oracleAuthorized = nativeDriverAllowed(this.#nativePolicy, 'oracle');
    const cli = (dialect) => {
      const command = DIALECTS[dialect]?.client ?? dialect;
      const capability = cliCapability(command);
      return {
        available: capability.available === true,
        command,
        ...(capability.executable === undefined ? {} : {executable: capability.executable}),
        ...(capability.reason === undefined ? {} : {reason: capability.reason}),
      };
    };
    return {
      sqlite: {
        native: {
          available: sqlite.available === true,
          authorized: true,
          ...(sqlite.available === true
            ? {node: sqlite.node, sqlite: sqlite.sqlite, authorizer: sqlite.authorizer === true}
            : {reason: sqlite.reason}),
        },
        cli: cli('sqlite'),
      },
      mysql: {
        native: {
          available: mysqlAuthorized && mysql.available === true,
          authorized: mysqlAuthorized,
          ...(mysql.available === true
            ? {version: mysql.version}
            : {reason: mysql.reason}),
          ...(mysqlAuthorized ? {} : {reason: 'MySQL 内置驱动已被宿主配置禁用（nativeDrivers.mysql=false）；可改用命令行兼容模式，或由管理员重新启用。'}),
        },
        cli: cli('mysql'),
      },
      postgres: {
        native: {
          available: postgresAuthorized && postgres.available === true,
          authorized: postgresAuthorized,
          ...(postgres.available === true
            ? {version: postgres.version}
            : {reason: postgres.reason}),
          ...(postgresAuthorized ? {} : {reason: 'PostgreSQL 内置驱动已被宿主配置禁用（nativeDrivers.postgres=false）；可改用命令行兼容模式，或由管理员重新启用。'}),
        },
        cli: cli('postgres'),
      },
      sqlserver: {
        native: {
          available: true,
          authorized: true,
          // The exact tedious version is checked by its adapter probe; the UI
          // only needs the availability decision at page load.
        },
        cli: cli('sqlserver'),
      },
      oracle: {
        native: {
          available: oracleAuthorized && oracle.available === true,
          authorized: oracleAuthorized,
          ...(oracle.available === true
            ? {version: oracle.version, thin: oracle.thin === true}
            : {reason: oracle.reason}),
          ...(oracleAuthorized ? {} : {reason: 'Oracle 内置驱动已被宿主配置禁用（nativeDrivers.oracle=false）；可改用 SQL*Plus 命令行兼容模式，或由管理员重新启用。'}),
        },
        cli: cli('oracle'),
      },
    };
  }

  /**
   * Serialize one read/modify/write sequence.
   *
   * `JsonStore.writeText` serializes writes, but two callers that each read,
   * change and write the same JSON file still lose one update. Every registry
   * mutation goes through this lock.
   *
   * @template T
   * @param {string} key lock key (normally the relative file path).
   * @param {() => Promise<T>} operation critical section.
   * @returns {Promise<T>} operation result.
   */
  async #withLock(key, operation) {
    const previous = this.#locks.get(key) ?? Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    const queued = previous.then(() => current);
    this.#locks.set(key, queued);
    await previous.catch(() => {});
    try {
      return await operation();
    } finally {
      release();
      if (this.#locks.get(key) === queued) this.#locks.delete(key);
    }
  }

  /**
   * Read / mutate / write one JSON registry under its file lock.
   *
   * @template T
   * @param {string} relative relative file path.
   * @param {object} fallback value used when the file is missing.
   * @param {(state: object) => Promise<{state?: object, result?: T}|void>} mutation mutation.
   * @param {{corrupt?: 'throw', label?: string, validate?: (state: unknown) => void}} [options] corrupt-file policy.
   *   With `'throw'` a damaged file becomes an actionable `storage-corrupt`
   *   error and keeps its bytes instead of being quarantined and then replaced
   *   by a later write. `validate` runs on the parsed state before the mutation
   *   so an invalid shape is refused without a write.
   * @returns {Promise<T|undefined>} mutation result.
   */
  async #mutateJson(relative, fallback, mutation, options = {}) {
    return this.#withLock(relative, async () => {
      let state;
      try {
        state = await this.#store.readJson(
          relative,
          fallback,
          options.corrupt === 'throw' ? {corrupt: 'throw'} : {},
        );
      } catch (error) {
        throw this.#registryCorruptError(relative, options.label ?? '存储文件', error);
      }
      if (typeof options.validate === 'function') options.validate(state);
      const outcome = await mutation(state);
      if (outcome !== undefined && outcome !== null) {
        await this.#store.writeJson(relative, outcome.state ?? state);
        return outcome.result;
      }
      await this.#store.writeJson(relative, state);
      return undefined;
    });
  }

  /**
   * Read the project registry, refusing to treat a corrupt file as empty.
   *
   * The registry is the only index of the user's projects. A corrupt JSON file
   * used to be quarantined and then replaced by `{projects: []}` on the next
   * write, which made every existing project disappear from the workbench while
   * its data directory stayed on disk. A missing file is still the legitimate
   * first-start state; a corrupt/invalid file is not, and every read and write
   * fails with an actionable error until the user repairs it.
   *
   * @returns {Promise<{projects: object[]}>} validated registry.
   * @throws {AssistantError} when the registry exists but cannot be used.
   */
  async #readRegistry() {
    let state;
    try {
      state = await this.#store.readJson('projects.json', {projects: []}, {corrupt: 'throw'});
    } catch (error) {
      if (error instanceof StoreCorruptError) {
        this.#logger.warn?.(`ai-database-assistant: 项目索引损坏，拒绝读取/写入：${error.filePath}`);
        throw new AssistantError(
          ERROR_CODES.storageCorrupt,
          '项目索引 projects.json 无法解析（JSON 损坏）。为避免用空配置覆盖现有项目，已拒绝读取和写入；原文件未被修改或删除。请修复或恢复插件数据目录下的 projects.json 后重试（项目数据目录未被删除）。',
          {status: 500},
        );
      }
      throw error;
    }
    const validEntry = (entry) => entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      && typeof entry.id === 'string' && entry.id !== ''
      && typeof entry.name === 'string'
      // listProjects sorts on createdAt; a missing/non-string value would throw
      // a TypeError instead of the actionable storage-corrupt error.
      && typeof entry.createdAt === 'string';
    const uniqueIds = Array.isArray(state?.projects)
      && new Set(state.projects.map((entry) => entry?.id)).size === state.projects.length;
    if (state === null || typeof state !== 'object' || Array.isArray(state)
      || !Array.isArray(state.projects) || !state.projects.every(validEntry) || !uniqueIds) {
      this.#logger.warn?.('ai-database-assistant: 项目索引结构不合法，拒绝读取/写入');
      throw new AssistantError(
        ERROR_CODES.storageCorrupt,
        '项目索引 projects.json 格式不正确（projects 必须为项目对象数组）。为避免覆盖现有项目，已拒绝读取和写入；原文件未被修改。请修复或恢复该文件后重试。',
        {status: 500},
      );
    }
    return state;
  }

  /**
   * Mutate the project registry under its lock, using the strict reader.
   *
   * @template T
   * @param {(state: {projects: object[]}) => Promise<{state?: object, result?: T}|void>} mutation mutation.
   * @returns {Promise<T|undefined>} mutation result.
   */
  async #mutateRegistry(mutation) {
    return this.#withLock('projects.json', async () => {
      const state = await this.#readRegistry();
      const outcome = await mutation(state);
      if (outcome !== undefined && outcome !== null) {
        await this.#store.writeJson('projects.json', outcome.state ?? state);
        return outcome.result;
      }
      await this.#store.writeJson('projects.json', state);
      return undefined;
    });
  }

  /**
   * Turn a damaged durable registry into the actionable storage error.
   *
   * Non-corruption failures are returned unchanged so callers keep their real
   * cause (permissions, IO, ...).
   *
   * @param {string} relative relative file path.
   * @param {string} label human label used in the message.
   * @param {unknown} error read failure.
   * @returns {unknown} an AssistantError for corruption, otherwise the original error.
   */
  #registryCorruptError(relative, label, error) {
    if (!(error instanceof StoreCorruptError)) return error;
    this.#logger.warn?.(`ai-database-assistant: ${label}损坏，拒绝读取/写入：${error.filePath}`);
    return new AssistantError(
      ERROR_CODES.storageCorrupt,
      `${label} ${relative} 无法解析（JSON 损坏）。为避免用空配置覆盖现有数据，已拒绝读取和写入；原文件未被修改或删除。请修复或恢复插件数据目录下的该文件后重试。`,
      {status: 500},
    );
  }

  /**
   * Read one project's source registry without ever destroying it.
   *
   * sources.json is durable user configuration: every saved connection lives
   * there. The store's default corrupt policy quarantines a damaged file and
   * returns the empty fallback, so the next write persisted `{sources: []}` and
   * the project silently showed zero connections. A missing file is still the
   * legitimate "no connections yet" state; a damaged one fails with
   * `storage-corrupt` and keeps its bytes on disk.
   *
   * @param {string} projectId project id.
   * @returns {Promise<{sources: object[]}>} validated source registry.
   * @throws {AssistantError} when the file exists but cannot be used.
   */
  async #readSources(projectId) {
    const relative = `projects/${projectId}/sources.json`;
    let state;
    try {
      state = await this.#store.readJson(relative, {sources: []}, {corrupt: 'throw'});
    } catch (error) {
      throw this.#registryCorruptError(relative, '数据源索引', error);
    }
    return this.#assertSourcesShape(state, relative);
  }

  /**
   * Reject a structurally invalid source registry without touching the file.
   *
   * The same check guards reads and writes: a syntactically valid but invalidly
   * shaped file (`{"sources": {}}`) used to pass #mutateSources and the first
   * write replaced it with an empty array. Both paths now fail with
   * `storage-corrupt` and leave the bytes in place.
   *
   * @param {unknown} state parsed file content.
   * @param {string} relative relative file path.
   * @returns {{sources: object[]}} validated state.
   * @throws {AssistantError} when the shape is invalid.
   */
  #assertSourcesShape(state, relative) {
    const valid = state !== null && typeof state === 'object' && !Array.isArray(state)
      && Array.isArray(state.sources)
      && state.sources.every((entry) => entry !== null && typeof entry === 'object' && !Array.isArray(entry));
    if (!valid) {
      this.#logger.warn?.(`ai-database-assistant: 数据源索引结构不合法，拒绝读取/写入：${relative}`);
      throw new AssistantError(
        ERROR_CODES.storageCorrupt,
        `数据源索引 ${relative} 格式不正确（sources 必须为数据源对象数组）。为避免用空配置覆盖现有连接，已拒绝读取和写入；原文件未被修改。请修复或恢复该文件后重试。`,
        {status: 500},
      );
    }
    return state;
  }

  /**
   * Mutate one project's source registry with the strict reader.
   *
   * @template T
   * @param {string} projectId project id.
   * @param {(state: {sources: object[]}) => Promise<{state?: object, result?: T}|void>} mutation mutation.
   * @returns {Promise<T|undefined>} mutation result.
   */
  async #mutateSources(projectId, mutation) {
    const relative = `projects/${projectId}/sources.json`;
    return this.#mutateJson(
      relative,
      {sources: []},
      mutation,
      {
        corrupt: 'throw',
        label: '数据源索引',
        // A syntactically valid but wrong-shaped file must be refused before the
        // mutation, exactly like a read; otherwise the first write silently
        // replaced it with an empty connection list.
        validate: (state) => this.#assertSourcesShape(state, relative),
      },
    );
  }

  /**
   * Database dialect menu for the workbench; unsupported dialects carry a reason.
   *
   * @returns {object[]} menu entries.
   */
  dialectMenu() {
    return dialectMenu();
  }

  /**
   * List projects.
   *
   * @returns {Promise<object[]>} projects sorted by creation time.
   */
  async listProjects() {
    const registry = await this.#readRegistry();
    return [...registry.projects].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  /**
   * Read one project or fail.
   *
   * @param {string} projectId project id.
   * @returns {Promise<object>} project.
   */
  async requireProject(projectId) {
    if (typeof projectId !== 'string' || projectId.trim() === '') {
      throw new AssistantError(ERROR_CODES.invalidInput, '缺少分析项目 ID。');
    }
    const projects = await this.listProjects();
    const project = projects.find((entry) => entry.id === projectId);
    if (project === undefined) throw new AssistantError(ERROR_CODES.notFound, `分析项目不存在：${projectId}`);
    return project;
  }

  /**
   * Create a project.
   *
   * @param {{name: string, description?: string}} input project input.
   * @returns {Promise<object>} created project.
   */
  async createProject(input) {
    const name = String(input.name ?? '').trim();
    if (name === '') throw new AssistantError(ERROR_CODES.invalidInput, '项目名称不能为空。');
    if (name.length > 120) throw new AssistantError(ERROR_CODES.invalidInput, '项目名称不能超过 120 个字符。');
    const now = new Date().toISOString();
    const project = {
      id: newId('P'),
      name,
      description: String(input.description ?? '').slice(0, 2000),
      createdAt: now,
      updatedAt: now,
      archived: false,
    };
    await this.#mutateRegistry((state) => {
      const projects = state.projects;
      if (projects.some((entry) => entry.name === name)) {
        throw new AssistantError(ERROR_CODES.conflict, `项目名称已存在：${name}`);
      }
      state.projects = [...projects, project];
      return {result: project};
    });
    await this.#store.ensureDir('projects', project.id);
    return project;
  }

  /**
   * Rename or re-describe a project.
   *
   * @param {string} projectId project id.
   * @param {{name?: string, description?: string}} patch changes.
   * @returns {Promise<object>} updated project.
   */
  async updateProject(projectId, patch) {
    return this.#mutateRegistry((state) => {
      const projects = state.projects;
      const index = projects.findIndex((project) => project.id === projectId);
      if (index === -1) throw new AssistantError(ERROR_CODES.notFound, `分析项目不存在：${projectId}`);
      const next = {...projects[index]};
      if (patch.name !== undefined) {
        const name = String(patch.name).trim();
        if (name === '') throw new AssistantError(ERROR_CODES.invalidInput, '项目名称不能为空。');
        if (projects.some((project, position) => position !== index && project.name === name)) {
          throw new AssistantError(ERROR_CODES.conflict, `项目名称已存在：${name}`);
        }
        next.name = name;
      }
      if (patch.description !== undefined) next.description = String(patch.description).slice(0, 2000);
      if (patch.outputDir !== undefined) {
        // The delivery directory belongs to the Host machine; accept the rule of
        // the platform that will actually write there (Windows drive/UNC paths
        // included) instead of a POSIX "starts with /" test.
        next.outputDir = requireUserPath(patch.outputDir, '保存目录');
      }
      next.updatedAt = new Date().toISOString();
      projects[index] = next;
      return {result: next};
    });
  }

  /**
   * Delete a project record and its session bindings.
   *
   * Analysis artifacts on disk are retained: a deleted project must not silently
   * remove evidence that may already be referenced by a working paper.
   *
   * @param {string} projectId project id.
   * @returns {Promise<{deleted: boolean, retainedData: string}>} result.
   */
  async deleteProject(projectId) {
    // Read the credential references before the project disappears so the route
    // can release the ones no other project still uses. A corrupt sources.json
    // must not block deleting the project record: the data directory is retained
    // anyway, and blocking left the user unable to remove the broken project.
    let sources = [];
    try {
      ({sources} = await this.#readSources(projectId));
    } catch (error) {
      if (!(error instanceof AssistantError) || error.code !== ERROR_CODES.storageCorrupt) throw error;
      this.#logger.warn?.(`ai-database-assistant: 项目 ${projectId} 的数据源索引损坏；仍删除项目记录，凭据清理按尽力而为处理。`);
    }
    const passwordRefs = [...new Set(sources.flatMap((source) => credentialRefsOfSource(source)))];
    const removed = await this.#mutateRegistry((state) => {
      const projects = state.projects;
      const remaining = projects.filter((project) => project.id !== projectId);
      if (remaining.length === projects.length) throw new AssistantError(ERROR_CODES.notFound, `分析项目不存在：${projectId}`);
      state.projects = remaining;
      return {result: true};
    });
    if (removed !== true) throw new AssistantError(ERROR_CODES.notFound, `分析项目不存在：${projectId}`);
    await this.#mutateJson('sessions.json', {bindings: {}}, (state) => {
      const bindings = state.bindings ?? {};
      for (const [sessionId, binding] of Object.entries(bindings)) {
        if (binding.projectId === projectId) delete bindings[sessionId];
      }
      state.bindings = bindings;
      return {};
    });
    return {deleted: true, retainedData: this.#store.projectPath(projectId), passwordRefs};
  }

  /**
   * Collect every credential reference still used by any project.
   *
   * @returns {Promise<Set<string>>} references in use.
   */
  async credentialRefsInUse() {
    const projects = await this.listProjects();
    const used = new Set();
    for (const project of projects) {
      let state;
      try {
        state = await this.#readSources(project.id);
      } catch (error) {
        // Cross-project coupling: a damaged registry in one project must not
        // block saving/deleting connections in every other project. Skip that
        // project's references (the caller only uses this set to decide whether
        // to release credentials, so an unclear project errs towards keeping
        // them) and keep the failure visible in the log.
        if (!(error instanceof AssistantError) || error.code !== ERROR_CODES.storageCorrupt) throw error;
        this.#logger.warn?.(`ai-database-assistant: 项目 ${project.id} 的数据源索引损坏；凭据占用检查已跳过该项目。`);
        continue;
      }
      const sources = state.sources;
      for (const source of sources) {
        for (const ref of credentialRefsOfSource(source)) used.add(ref);
      }
    }
    return used;
  }

  /**
   * Bind a session to a project.
   *
   * @param {string} sessionId DSH session id.
   * @param {string} projectId project id.
   * @returns {Promise<object>} binding.
   */
  async bindSession(sessionId, projectId) {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
      throw new AssistantError(ERROR_CODES.invalidInput, '缺少会话 ID。');
    }
    await this.requireProject(projectId);
    const binding = {projectId, boundAt: new Date().toISOString()};
    return this.#mutateJson('sessions.json', {bindings: {}}, (state) => {
      const bindings = state.bindings ?? {};
      bindings[sessionId] = binding;
      state.bindings = bindings;
      return {result: {sessionId, ...binding}};
    });
  }

  /**
   * Remove one session binding.
   *
   * @param {string} sessionId DSH session id.
   * @returns {Promise<{unbound: boolean}>} result.
   */
  async unbindSession(sessionId) {
    return this.#mutateJson('sessions.json', {bindings: {}}, (state) => {
      const bindings = state.bindings ?? {};
      if (bindings[sessionId] === undefined) return {skipWrite: true, result: {unbound: false}};
      delete bindings[sessionId];
      state.bindings = bindings;
      return {result: {unbound: true}};
    });
  }

  /**
   * Read the project bound to a session.
   *
   * @param {string} sessionId DSH session id.
   * @returns {Promise<object|null>} binding plus project, or null.
   */
  async bindingOf(sessionId) {
    const {bindings} = await this.#store.readJson('sessions.json', {bindings: {}});
    const binding = bindings[sessionId];
    if (binding === undefined) return null;
    const projects = await this.listProjects();
    const project = projects.find((entry) => entry.id === binding.projectId);
    if (project === undefined) return null;
    return {...binding, sessionId, project};
  }

  /**
   * Resolve the project bound to a tool call's session, or explain the remedy.
   *
   * @param {string|undefined} sessionId calling session.
   * @returns {Promise<object>} project.
   */
  async requireBoundProject(sessionId) {
    if (typeof sessionId !== 'string' || sessionId === '') {
      throw new AssistantError(ERROR_CODES.notBound, '当前调用没有会话标识，无法确定分析项目。');
    }
    const binding = await this.bindingOf(sessionId);
    if (binding === null) {
      throw new AssistantError(
        ERROR_CODES.notBound,
        '当前会话尚未绑定分析项目。请在「AI 数据库助手」选中项目（会自动绑定当前会话），或在工作台底部发送一次提问；若刚操作过，请刷新页面后重试。',
      );
    }
    return binding.project;
  }

  /**
   * List sources of a project.
   *
   * @param {string} projectId project id.
   * @returns {Promise<object[]>} sources without secrets.
   */
  async listSources(projectId) {
    await this.requireProject(projectId);
    const state = await this.#readSources(projectId);
    return state.sources.map(publicSource);
  }

  /**
   * Database connections from other projects that can be copied.
   *
   * @param {string} excludeProjectId current project id.
   * @returns {Promise<object[]>} [{project, sources}] with safe config only.
   */
  async listCopyCandidates(excludeProjectId) {
    await this.requireProject(excludeProjectId);
    const projects = await this.listProjects();
    const result = [];
    for (const project of projects) {
      if (project.id === excludeProjectId) continue;
      const sources = (await this.listSources(project.id)).filter((source) => source.kind === 'database');
      if (sources.length === 0) continue;
      result.push({
        project: {id: project.id, name: project.name},
        sources: sources.map((source) => ({
          sourceId: source.id,
          name: source.name,
          dialect: source.dialect,
          host: source.host ?? '',
          port: source.port ?? null,
          user: source.user ?? '',
          database: source.database ?? '',
          file: source.file ?? '',
          passwordRef: source.passwordRef ?? '',
        })),
      });
    }
    return result;
  }

  /**
   * Copy one database connection's configuration into a project.
   *
   * Only connection settings are copied: no results, sessions, output directory,
   * catalog or status. The credential reference (not the password) is reused.
   *
   * @param {string} projectId target project.
   * @param {string} fromProjectId source project.
   * @param {string} sourceId source connection.
   * @returns {Promise<object>} created public source.
   */
  async copySource(projectId, fromProjectId, sourceId) {
    await this.requireProject(projectId);
    await this.requireProject(fromProjectId);
    const source = await this.requireSource(fromProjectId, sourceId);
    if (source.kind !== 'database') {
      throw new AssistantError(ERROR_CODES.invalidInput, '只能复制数据库连接；文件数据源不支持复制。');
    }
    const existing = await this.listSources(projectId);
    let name = `${source.name}（复制）`;
    let counter = 2;
    while (existing.some((entry) => entry.name === name)) {
      name = `${source.name}（复制 ${counter}）`;
      counter += 1;
    }
    return this.createDatabaseSource(projectId, {
      name,
      dialect: source.dialect,
      host: source.host,
      port: source.port,
      user: source.user,
      database: source.database,
      serviceName: source.serviceName,
      schema: source.schema,
      file: source.file,
      // The client executable override is part of the connection: without it a
      // copy whose client is not on PATH (the normal Windows case) tests as
      // "client not found" even though the original connection works.
      command: source.command,
      trustServerCertificate: source.trustServerCertificate === true,
      passwordRef: source.passwordRef,
      // Copying is not a brand-new connection: preserve the effective historic
      // choice even when the stored source predates the driverMode field.
      driverMode: effectiveDriverMode(source),
      tlsMode: source.tlsMode,
      tlsCaPath: source.tlsCaPath,
      tlsCertPath: source.tlsCertPath,
      tlsKeyPath: source.tlsKeyPath,
      oracleConnectString: source.oracleConnectString,
      oracleTlsMode: source.oracleTlsMode,
      oracleWalletPath: source.oracleWalletPath,
      oracleServerDn: source.oracleServerDn,
      oracleConfigDir: source.oracleConfigDir,
      sid: source.sid,
      oracleConnectType: source.oracleConnectType,
      oracleTnsAlias: source.oracleTnsAlias,
      connectTimeoutMs: source.connectTimeoutMs,
      queryTimeoutMs: source.queryTimeoutMs,
      tlsServerName: source.tlsServerName,
      tlsKeyPassphraseRef: source.tlsKeyPassphraseRef,
      customParams: source.customParams,
      sqlserverInstance: source.sqlserverInstance,
      sqlserverAuthMode: source.sqlserverAuthMode,
      // A copy keeps the tunnel disabled if it was disabled, and shares the
      // same credential references (the password is never copied).
      ...pickSsh(source),
    });
  }

  /**
   * Read one source and assert the source belongs to the project.
   *
   * @param {string} projectId project id.
   * @param {string} sourceId source id.
   * @returns {Promise<object>} source (internal shape, still no password).
   */
  async requireSource(projectId, sourceId) {
    await this.requireProject(projectId);
    if (typeof sourceId !== 'string' || sourceId.trim() === '') {
      throw new AssistantError(ERROR_CODES.invalidInput, '缺少数据源 ID。');
    }
    const state = await this.#readSources(projectId);
    const source = state.sources.find((entry) => entry.id === sourceId);
    if (source === undefined) throw new AssistantError(ERROR_CODES.notFound, `数据源不存在或不属于当前项目：${sourceId}`);
    return source;
  }

  /**
   * Add a database source. The password may be supplied as a credential
   * reference only; a literal password is rejected here so a literal password can never be
   * persisted by accident.
   *
   * @param {string} projectId project id.
   * @param {object} input source input.
   * @returns {Promise<object>} created source.
   */
  async createDatabaseSource(projectId, input) {
    await this.requireProject(projectId);
    const source = await this.#buildDatabaseSource(projectId, input);
    return this.#mutateSources(projectId, (state) => {
      const sources = Array.isArray(state.sources) ? state.sources : [];
      if (sources.some((entry) => entry.name === source.name)) {
        throw new AssistantError(ERROR_CODES.conflict, `数据源名称已存在：${source.name}`);
      }
      state.sources = [...sources, source];
      return {result: publicSource(source)};
    });
  }

  /**
   * Validate and build a database source without persisting it.
   *
   * Shared by create and by the draft connection test, so a test uses exactly
   * the same validation, defaults and field mapping that a save would use.
   * The returned object is a normal source shape; the draft test never writes
   * it and never resolves a literal password into it.
   *
   * @param {string} projectId project id.
   * @param {object} input source input.
   * @param {{id?: string, status?: object}} [options] overrides.
   * @returns {Promise<object>} source.
   * @throws {AssistantError} on invalid input.
   */
  async #buildDatabaseSource(projectId, input, options = {}) {
    const dialect = String(input.dialect ?? '');
    const descriptor = DIALECTS[dialect];
    if (descriptor === undefined) throw new AssistantError(ERROR_CODES.invalidInput, `未知数据库类型：${dialect}`);
    if (!descriptor.supported) {
      throw new AssistantError(ERROR_CODES.invalidInput, `${descriptor.label} 本版未实现，不能添加该数据源。`);
    }
    if (input.password !== undefined || input.passwd !== undefined) {
      throw new AssistantError(ERROR_CODES.invalidInput, '数据源配置不接受明文密码。请在 DSH 凭据中保存密码，并填写凭据引用名（passwordRef）。');
    }
    const name = String(input.name ?? '').trim();
    if (name === '') throw new AssistantError(ERROR_CODES.invalidInput, '数据源名称不能为空。');
    if (name.length > 200) throw new AssistantError(ERROR_CODES.invalidInput, '数据源名称不能超过 200 个字符。');
    if (input.passwordRef !== undefined && input.passwordRef !== '' && !isCredentialRef(input.passwordRef)) {
      throw new AssistantError(ERROR_CODES.invalidInput, '凭据引用只能包含字母、数字和下划线，且必须以字母或下划线开头（不能包含 / 或 -）。');
    }
    let sqliteFile;
    if (descriptor.file) {
      if (input.file === undefined || input.file === null || String(input.file).trim() === '') {
        throw new AssistantError(ERROR_CODES.invalidInput, 'SQLite 数据源必须填写数据库文件路径。');
      }
      sqliteFile = requireUserPath(input.file, 'SQLite 数据库文件');
      await fs.access(sqliteFile).catch(() => {
        throw new AssistantError(ERROR_CODES.sourceUnavailable, `SQLite 数据库文件不存在或不可读：${sqliteFile}`);
      });
    }
    let port = requirePort(input.port);
    const command = optionalString(input.command, 1000);
    if (command !== undefined) assertClientCommand(command);
    const requestedDriverMode = normalizeDriverModeInput(input.driverMode);
    const driverMode = requestedDriverMode ?? await this.#defaultDriverMode(dialect);
    if (driverMode === 'native' && dialect === 'sqlite') await requireNativeSqlite();
    if (driverMode === 'native' && dialect === 'mysql') await this.#requireNativeMysql();
    if (driverMode === 'native' && dialect === 'postgres') await this.#requireNativePostgres();
    if (driverMode === 'native' && dialect === 'oracle') await this.#requireNativeOracle();
    // A brand-new network connection defaults to TLS with certificate identity
    // verification. Historical sources have no stored tlsMode and keep their
    // old behaviour (the defaults here are only applied on creation).
    const secureDefault = (dialect === 'mysql' || dialect === 'postgres') && driverMode === 'native'
      && input.tlsMode === undefined && input.tlsCaPath === undefined && input.tlsCertPath === undefined && input.tlsKeyPath === undefined;
    const tls = await normalizeTlsConfig(secureDefault ? {...input, tlsMode: 'verify-identity'} : input, dialect, driverMode ?? 'cli');
    const oracleConfig = await normalizeOracleConfig(input, dialect, driverMode ?? 'cli');
    const ssh = await normalizeSshFields(input, dialect, {allowTransientPassword: options.allowTransientSsh === true});
    const connectionOptions = normalizeConnectionOptions(input, dialect, driverMode ?? 'cli');
    const sqlserverOptions = normalizeSqlServerOptions(input, dialect);
    if (sqlserverOptions.sqlserverInstance !== undefined && port !== undefined) {
      throw new AssistantError(ERROR_CODES.invalidInput, 'SQL Server 命名实例与固定端口不能同时指定；请填写实例名或端口之一。');
    }
    if (sqlserverOptions.sqlserverInstance !== undefined) port = undefined;
    let tlsKeyPassphraseRef;
    if (input.tlsKeyPassphrase !== undefined && input.tlsKeyPassphrase !== null && input.tlsKeyPassphrase !== '') {
      throw new AssistantError(ERROR_CODES.invalidInput, 'TLS 私钥口令不接受明文；请保存到 DSH 凭据并填写凭据引用（tlsKeyPassphraseRef）。');
    }
    if (input.tlsKeyPassphraseRef !== undefined && input.tlsKeyPassphraseRef !== null && input.tlsKeyPassphraseRef !== '') {
      if (dialect !== 'mysql' && dialect !== 'postgres') {
        throw new AssistantError(ERROR_CODES.invalidInput, 'TLS 私钥口令只适用于 MySQL/PostgreSQL 客户端证书。');
      }
      const ref = String(input.tlsKeyPassphraseRef).trim();
      if (!isCredentialRef(ref)) throw new AssistantError(ERROR_CODES.invalidInput, 'TLS 私钥口令引用只能包含字母、数字和下划线，且必须以字母或下划线开头。');
      if (driverMode !== 'native') throw new AssistantError(ERROR_CODES.invalidInput, 'TLS 私钥口令只适用于内置驱动；命令行客户端不接管证书。');
      if (input.tlsKeyPath === undefined || String(input.tlsKeyPath).trim() === '') {
        throw new AssistantError(ERROR_CODES.invalidInput, '配置 TLS 私钥口令时必须同时提供客户端私钥路径。');
      }
      tlsKeyPassphraseRef = ref;
    }
    const now = new Date().toISOString();
    const source = {
      id: options.id ?? newId('S'),
      projectId,
      kind: 'database',
      name,
      dialect,
      host: connectionText(input.host, '主机'),
      port,
      user: connectionText(input.user, '用户名'),
      database: connectionText(input.database, '数据库名'),
      serviceName: connectionText(input.serviceName, '服务名'),
      sid: connectionText(input.sid, 'SID'),
      schema: connectionText(input.schema, 'schema'),
      file: descriptor.file ? sqliteFile : optionalString(input.file, 1000),
      command,
      ...(driverMode === undefined ? {} : {driverMode}),
      ...(tls === null ? {} : tls),
      ...(oracleConfig === null ? {} : oracleConfig),
      ...(ssh === null ? {} : ssh),
      ...connectionOptions,
      ...sqlserverOptions,
      ...(tlsKeyPassphraseRef === undefined ? {} : {tlsKeyPassphraseRef}),
      passwordRef: optionalString(input.passwordRef, 200),
      trustServerCertificate: input.trustServerCertificate === true,
      maxRowsPerSource: positiveInt(input.maxRowsPerSource, 200_000),
      status: options.status ?? {available: null, reason: '尚未测试连接', enforcement: descriptor.readOnly, checkedAt: null},
      catalog: null,
      createdAt: now,
      updatedAt: now,
    };
    if (descriptor.file && source.file === undefined) {
      throw new AssistantError(ERROR_CODES.invalidInput, 'SQLite 数据源必须填写数据库文件路径。');
    }
    return source;
  }

  /**
   * Update a database source (never its password).
   *
   * @param {string} projectId project id.
   * @param {string} sourceId source id.
   * @param {object} patch changes.
   * @returns {Promise<object>} updated source.
   */
  async updateSource(projectId, sourceId, patch) {
    await this.requireProject(projectId);
    if (patch.password !== undefined) throw new AssistantError(ERROR_CODES.invalidInput, '数据源配置不接受明文密码。');
    if (patch.passwordRef !== undefined && patch.passwordRef !== '' && !isCredentialRef(patch.passwordRef)) {
      throw new AssistantError(ERROR_CODES.invalidInput, '凭据引用只能包含字母、数字和下划线，且必须以字母或下划线开头（不能包含 / 或 -）。');
    }
    return this.#mutateSources(projectId, async (state) => {
      const sources = Array.isArray(state.sources) ? state.sources : [];
      const index = sources.findIndex((source) => source.id === sourceId);
      if (index === -1) throw new AssistantError(ERROR_CODES.notFound, `数据源不存在：${sourceId}`);
      if (patch.dialect !== undefined && patch.dialect !== sources[index].dialect) {
        throw new AssistantError(ERROR_CODES.invalidInput, '数据源类型创建后不可修改；请新建一个数据源。');
      }
      const current = sources[index];
      const next = {...current, updatedAt: new Date().toISOString()};
      if (patch.name !== undefined) {
        const name = String(patch.name).trim();
        if (name === '') throw new AssistantError(ERROR_CODES.invalidInput, '数据源名称不能为空。');
        if (name.length > 200) throw new AssistantError(ERROR_CODES.invalidInput, '数据源名称不能超过 200 个字符。');
        if (sources.some((entry, position) => position !== index && entry.name === name)) {
          throw new AssistantError(ERROR_CODES.conflict, `数据源名称已存在：${name}`);
        }
        next.name = name;
      }
      for (const key of ['host', 'user', 'database', 'serviceName', 'schema', 'sid']) {
        if (patch[key] !== undefined) next[key] = connectionText(patch[key], key);
      }
      if (patch.passwordRef !== undefined) next.passwordRef = optionalString(patch.passwordRef, 1000);
      if (patch.file !== undefined) {
        // A SQLite database file must stay a complete absolute path for the Host
        // platform; Windows drive/UNC paths are valid, `C:Results` is not.
        const file = optionalString(patch.file, 1000);
        if (DIALECTS[next.dialect]?.file === true) {
          if (file === undefined) throw new AssistantError(ERROR_CODES.invalidInput, 'SQLite 数据源必须填写数据库文件路径。');
          next.file = requireUserPath(file, 'SQLite 数据库文件');
          await fs.access(next.file).catch(() => {
            throw new AssistantError(ERROR_CODES.sourceUnavailable, `SQLite 数据库文件不存在或不可读：${next.file}`);
          });
        } else {
          next.file = file;
        }
      }
      if (patch.command !== undefined) {
        const command = optionalString(patch.command, 1000);
        if (command !== undefined) assertClientCommand(command);
        next.command = command;
      }
      if (patch.trustServerCertificate !== undefined) next.trustServerCertificate = patch.trustServerCertificate === true;
      if (patch.port !== undefined) next.port = requirePort(patch.port);
      if (patch.tlsMode !== undefined) next.tlsMode = patch.tlsMode;
      for (const key of ['tlsCaPath', 'tlsCertPath', 'tlsKeyPath']) {
        if (patch[key] === undefined) continue;
        const value = optionalString(patch[key], 1000);
        if (value === undefined) delete next[key];
        else next[key] = value;
      }
      // Per-connection transport options. An explicitly empty value clears the
      // stored option; omitting the key keeps the previous value.
      const connectionOptions = normalizeConnectionOptions(
        patch,
        next.dialect,
        normalizeDriverModeInput(patch.driverMode) ?? next.driverMode ?? effectiveDriverMode(next),
      );
      for (const key of CONNECTION_OPTION_KEYS) {
        if (patch[key] === undefined) continue;
        if (connectionOptions[key] === undefined) delete next[key];
        else next[key] = connectionOptions[key];
      }
      const sqlserverOptions = normalizeSqlServerOptions(patch, next.dialect);
      for (const key of SQLSERVER_OPTION_KEYS) {
        if (patch[key] === undefined) continue;
        if (sqlserverOptions[key] === undefined) delete next[key];
        else next[key] = sqlserverOptions[key];
      }
      if (sqlserverOptions.sqlserverInstance !== undefined) {
        if (next.port !== undefined) {
          throw new AssistantError(ERROR_CODES.invalidInput, 'SQL Server 命名实例与固定端口不能同时指定；请清空端口或删除实例名。');
        }
      }
      if (patch.oracleConnectType !== undefined) {
        const type = normalizeOracleConnectTypeInput(patch.oracleConnectType);
        if (type === undefined) delete next.oracleConnectType;
        else next.oracleConnectType = type;
        // Switching the identifier mode must clear fields that belong to the
        // previous mode, otherwise the builder would keep using a stale SID,
        // alias or descriptor.
        if (type === 'service') {
          delete next.sid;
          delete next.oracleTnsAlias;
          delete next.oracleConnectString;
        } else if (type === 'sid') {
          delete next.oracleTnsAlias;
          delete next.oracleConnectString;
        } else if (type === 'tns') {
          delete next.sid;
          delete next.oracleConnectString;
        } else if (type === 'descriptor') {
          delete next.sid;
          delete next.oracleTnsAlias;
        }
      }
      if (patch.oracleTnsAlias !== undefined) {
        const alias = optionalString(patch.oracleTnsAlias, 128);
        if (alias === undefined) delete next.oracleTnsAlias;
        else next.oracleTnsAlias = alias;
      }
      if (patch.tlsKeyPassphraseRef !== undefined) {
        const ref = optionalString(patch.tlsKeyPassphraseRef, 200);
        if (ref === undefined) delete next.tlsKeyPassphraseRef;
        else {
          if (next.dialect !== 'mysql' && next.dialect !== 'postgres') {
            throw new AssistantError(ERROR_CODES.invalidInput, 'TLS 私钥口令只适用于 MySQL/PostgreSQL 客户端证书。');
          }
          if (!isCredentialRef(ref)) throw new AssistantError(ERROR_CODES.invalidInput, 'TLS 私钥口令引用只能包含字母、数字和下划线，且必须以字母或下划线开头。');
          next.tlsKeyPassphraseRef = ref;
        }
      }
      if (patch.driverMode !== undefined) {
        const mode = normalizeDriverModeInput(patch.driverMode);
        if (mode === undefined) delete next.driverMode;
        else next.driverMode = mode;
        if (mode === 'native' && next.dialect === 'sqlite') await requireNativeSqlite();
        if (mode === 'native' && next.dialect === 'mysql') await this.#requireNativeMysql();
        if (mode === 'native' && next.dialect === 'postgres') await this.#requireNativePostgres();
        if (mode === 'native' && next.dialect === 'oracle') await this.#requireNativeOracle();
      }
      if (patch.tlsMode === 'disabled') {
        delete next.tlsCaPath;
        delete next.tlsCertPath;
        delete next.tlsKeyPath;
        delete next.tlsKeyPassphraseRef;
      }
      const effectiveMode = next.driverMode ?? effectiveDriverMode(next);
      // Switching to CLI keeps the native-only certificate configuration
      // dormant instead of destroying it; the CLI transport never reads it and
      // switching back to native restores the exact configuration.
      const dormantCliTls = effectiveMode === 'cli'
        && next.dialect !== 'sqlserver'
        && patch.tlsMode === undefined
        && next.tlsMode !== undefined;
      if (!dormantCliTls) {
        const tls = await normalizeTlsConfig(next, next.dialect, effectiveMode);
        if (tls === null) {
          // SQL Server keeps TLS fields dormant when switching back to CLI so
          // switching to native again restores the CA configuration.
          if (next.dialect !== 'sqlserver') {
            delete next.tlsMode;
            delete next.tlsCaPath;
            delete next.tlsCertPath;
            delete next.tlsKeyPath;
          }
        } else {
          Object.assign(next, tls);
        }
      }
      const oracleConfig = await normalizeOracleConfig(next, next.dialect, effectiveMode);
      if (oracleConfig === null) {
        for (const key of ORACLE_CONFIG_KEYS) delete next[key];
      } else {
        for (const key of ORACLE_CONFIG_KEYS) {
          if (oracleConfig[key] === undefined) delete next[key];
          else next[key] = oracleConfig[key];
        }
      }
      const sshPatch = pickSsh(patch);
      if (Object.keys(sshPatch).length > 0) {
        // Merge with the stored fields so toggling the tunnel off keeps the
        // rest of the configuration dormant for a later re-enable.
        const ssh = await normalizeSshFields({...pickSsh(next), ...sshPatch}, next.dialect);
        for (const key of SSH_CONFIG_KEYS) {
          if (ssh === null || ssh[key] === undefined) delete next[key];
          else next[key] = ssh[key];
        }
      }
      if (patch.maxRowsPerSource !== undefined) next.maxRowsPerSource = positiveInt(patch.maxRowsPerSource, 200_000);
      // A changed host/database/schema/credential invalidates the cached catalog
      // and the previous "available" receipt; otherwise db-schema keeps serving
      // tables from the old target.
      const connectionChanged = ['host', 'port', 'user', 'database', 'serviceName', 'schema', 'file', 'command', 'passwordRef', 'trustServerCertificate', 'driverMode', 'tlsMode', 'tlsCaPath', 'tlsCertPath', 'tlsKeyPath', 'tlsServerName', 'tlsKeyPassphraseRef', 'oracleConnectString', 'oracleTlsMode', 'oracleWalletPath', 'oracleServerDn', 'oracleConfigDir', 'sid', 'oracleConnectType', 'oracleTnsAlias', 'connectTimeoutMs', 'queryTimeoutMs', 'customParams', 'sqlserverInstance', 'sqlserverAuthMode', ...SSH_CONFIG_KEYS]
        .some((key) => {
          if (patch[key] === undefined) return false;
          // An empty optional field sent by the form means "absent"; it must not
          // look like a change on connections that never had the field.
          const next = patch[key] === '' ? null : patch[key];
          const previous = current[key] === undefined || current[key] === '' ? null : current[key];
          return JSON.stringify(next) !== JSON.stringify(previous);
        });
      if (connectionChanged) {
        next.catalog = null;
        next.status = {
          available: null,
          reason: '连接配置已变更，请重新测试连接',
          enforcement: DIALECTS[next.dialect]?.readOnly ?? 'account',
          checkedAt: null,
        };
      }
      sources[index] = next;
      state.sources = sources;
      return {result: publicSource(next)};
    });
  }

  /**
   * Save a database connection together with freshly typed SSH secrets as one
   * compensated unit.
   *
   * The plugin never persists an SSH password or key passphrase, so a
   * password-authenticated tunnel cannot be validated until its credential
   * reference exists: the source store and the DSH credential store are two
   * separate writes. A failure between them must never leave a source that
   * looks saved, because the user asked for an SSH connection and a plain
   * record would silently mean "direct connection".
   *
   * - create: the source is created with the tunnel disabled, the secrets are
   *   written, then the source is updated with the full SSH configuration. Any
   *   failure removes the secrets this call wrote and the temporary source.
   * - edit: the previous secret values are snapshotted, the new ones written,
   *   then the patch applied. Any failure restores the snapshot, so a failed
   *   edit leaves the working connection exactly as it was.
   *
   * @param {string} projectId project id.
   * @param {{sourceId?: string, patch: object, sshPassword?: string, sshPrivateKeyPassphrase?: string}} input save request.
   * @param {{credentials?: object}} [context] host services.
   * @returns {Promise<{created: boolean, id: string, source: object}>} saved source.
   */
  async saveSshSource(projectId, input, context = {}) {
    await this.requireProject(projectId);
    const patch = input?.patch;
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new AssistantError(ERROR_CODES.invalidInput, '缺少参数：patch（连接配置对象）');
    }
    for (const key of ['password', 'passwd', 'sshPassword', 'sshPrivateKeyPassphrase']) {
      if (patch[key] !== undefined) {
        throw new AssistantError(ERROR_CODES.invalidInput, 'SSH 密码/私钥口令不接受明文；请通过 SSH 凭据保存接口提交。');
      }
    }
    const sshPassword = typeof input?.sshPassword === 'string' && input.sshPassword !== '' ? input.sshPassword : undefined;
    const sshPrivateKeyPassphrase = typeof input?.sshPrivateKeyPassphrase === 'string' && input.sshPrivateKeyPassphrase !== ''
      ? input.sshPrivateKeyPassphrase
      : undefined;
    const sourceId = typeof input?.sourceId === 'string' && input.sourceId !== '' ? input.sourceId : undefined;
    // Nothing secret to store: a plain save already has exactly these semantics.
    if (sshPassword === undefined && sshPrivateKeyPassphrase === undefined) {
      if (sourceId === undefined) {
        const created = await this.createDatabaseSource(projectId, patch);
        return {created: true, id: created.id, source: created};
      }
      const updated = await this.updateSource(projectId, sourceId, patch);
      return {created: false, id: updated.id, source: updated};
    }
    if (patch.sshTunnel !== true) {
      throw new AssistantError(ERROR_CODES.invalidInput, 'SSH 密码/私钥口令只能随已启用的 SSH 隧道保存。');
    }
    const dialect = sourceId === undefined
      ? String(patch.dialect ?? '')
      : (await this.requireSource(projectId, sourceId)).dialect;
    if (dialect === 'sqlite') throw new AssistantError(ERROR_CODES.invalidInput, 'SQLite 数据源不支持 SSH 隧道。');
    const credentials = context.credentials;
    if (credentials === undefined || credentials === null
      || typeof credentials.set !== 'function' || typeof credentials.unset !== 'function') {
      throw new AssistantError(ERROR_CODES.internal, 'DSH 凭据服务不可用，无法保存 SSH 凭据。');
    }
    const secrets = {sshPassword, sshPrivateKeyPassphrase};
    if (sourceId === undefined) return this.#createWithSshSecrets(projectId, patch, secrets, credentials);
    return this.#updateWithSshSecrets(projectId, sourceId, patch, secrets, credentials);
  }

  /**
   * Create a source and its SSH credentials, rolling both back on failure.
   *
   * @param {string} projectId project id.
   * @param {object} patch full connection configuration.
   * @param {{sshPassword?: string, sshPrivateKeyPassphrase?: string}} secrets typed secrets.
   * @param {object} credentials DSH credential provider.
   * @returns {Promise<{created: boolean, id: string, source: object}>} saved source.
   */
  async #createWithSshSecrets(projectId, patch, secrets, credentials) {
    const written = [];
    let created;
    try {
      // The tunnel stays disabled until its credential reference exists: the
      // service rejects a password tunnel without one, so this temporary
      // record holds nothing but the non-SSH configuration.
      created = await this.createDatabaseSource(projectId, {
        ...patch,
        sshTunnel: false,
        sshHost: '',
        sshPort: '',
        sshUser: '',
        sshAuthMode: 'password',
        sshPrivateKeyPath: '',
        sshHostFingerprint: '',
        sshConnectTimeoutMs: '',
        sshRemoteHost: '',
        sshRemotePort: '',
        sshPasswordRef: undefined,
        sshPrivateKeyPassphraseRef: undefined,
      });
      await this.#writeSshSecrets(sourceIdOf(created), secrets, credentials, written);
      const updated = await this.updateSource(projectId, created.id, {...patch, ...sshRefPatch(written)});
      return {created: true, id: updated.id, source: updated};
    } catch (error) {
      const incomplete = [];
      try {
        await this.#restoreSshSecrets(written, credentials);
      } catch {
        incomplete.push('SSH 凭据未能回滚');
      }
      if (created !== undefined) {
        try {
          await this.deleteSource(projectId, created.id);
        } catch {
          incomplete.push(`临时连接 ${created.id} 未能删除`);
        }
      }
      if (incomplete.length > 0) {
        throw new AssistantError(
          ERROR_CODES.internal,
          `${errorText(error)}；${incomplete.join('；')}。请在连接列表中核对这条未完成的连接，删除后重试。`,
        );
      }
      throw error;
    }
  }

  /**
   * Apply an SSH credential change and a source patch, restoring the previous
   * secret values when the patch fails.
   *
   * @param {string} projectId project id.
   * @param {string} sourceId existing source id.
   * @param {object} patch connection patch.
   * @param {{sshPassword?: string, sshPrivateKeyPassphrase?: string}} secrets typed secrets.
   * @param {object} credentials DSH credential provider.
   * @returns {Promise<{created: boolean, id: string, source: object}>} saved source.
   */
  async #updateWithSshSecrets(projectId, sourceId, patch, secrets, credentials) {
    const written = [];
    try {
      await this.#writeSshSecrets(sourceId, secrets, credentials, written);
      const updated = await this.updateSource(projectId, sourceId, {...patch, ...sshRefPatch(written)});
      return {created: false, id: updated.id, source: updated};
    } catch (error) {
      try {
        await this.#restoreSshSecrets(written, credentials);
      } catch {
        throw new AssistantError(
          ERROR_CODES.internal,
          `${errorText(error)}；SSH 凭据回滚失败，原有密码可能已被覆盖，请重新保存该连接的 SSH 密码。`,
        );
      }
      throw error;
    }
  }

  /**
   * Write the typed SSH secrets under the plugin-owned references.
   *
   * Each entry records the previous value so a later patch failure can restore
   * exactly what was stored before, including "nothing was stored".
   *
   * @param {string} sourceId source id.
   * @param {{sshPassword?: string, sshPrivateKeyPassphrase?: string}} secrets typed secrets.
   * @param {object} credentials DSH credential provider.
   * @param {Array<{kind: string, ref: string, previous?: string}>} written collector.
   * @returns {Promise<void>} resolves after both writes.
   */
  async #writeSshSecrets(sourceId, secrets, credentials, written) {
    const base = credentialRefForSource(sourceId);
    for (const [kind, value] of [['password', secrets.sshPassword], ['passphrase', secrets.sshPrivateKeyPassphrase]]) {
      if (value === undefined) continue;
      const ref = kind === 'password' ? `${base}_ssh` : `${base}_ssh_key`;
      if (!isCredentialRef(ref)) {
        throw new AssistantError(ERROR_CODES.internal, '生成的 SSH 凭据引用不符合 DSH 命名规则。');
      }
      const previous = typeof credentials.resolve === 'function'
        ? await resolveSecretValue(credentials, ref)
        : undefined;
      // A provider error must not quote the value it was given, so the secret
      // never reaches an error message, a log or the browser.
      try {
        await credentials.set(ref, value);
      } catch {
        throw new AssistantError(ERROR_CODES.internal, 'DSH 凭据写入失败，SSH 凭据未保存。');
      }
      written.push({kind, ref, previous});
    }
  }

  /**
   * Undo the writes this call made, newest first.
   *
   * A previous value is written back; a reference that did not exist before is
   * removed, so a failed save leaves no orphan credential behind.
   *
   * @param {Array<{kind: string, ref: string, previous?: string}>} written writes to undo.
   * @param {object} credentials DSH credential provider.
   * @returns {Promise<void>} resolves after the rollback.
   */
  async #restoreSshSecrets(written, credentials) {
    for (const entry of [...written].reverse()) {
      if (typeof entry.previous === 'string' && entry.previous !== '') await credentials.set(entry.ref, entry.previous);
      else await credentials.unset(entry.ref);
    }
  }
  /**
   * Remove a source. Runs that referenced the source keep their recorded coverage.
   *
   * @param {string} projectId project id.
   * @param {string} sourceId source id.
   * @returns {Promise<{deleted: boolean}>} result.
   */
  async deleteSource(projectId, sourceId) {
    await this.requireProject(projectId);
    return this.#mutateSources(projectId, (state) => {
      const sources = Array.isArray(state.sources) ? state.sources : [];
      const remaining = sources.filter((source) => source.id !== sourceId);
      if (remaining.length === sources.length) throw new AssistantError(ERROR_CODES.notFound, `数据源不存在：${sourceId}`);
      state.sources = remaining;
      return {result: {deleted: true}};
    });
  }

  /**
   * Resolve a source password through DSH credentials.
   *
   * @param {object} source source.
   * @param {{credentials?: object}} context host services.
   * @returns {Promise<string|undefined>} password (never persisted).
   */
  async resolvePassword(source, context = {}) {
    if (typeof source.passwordRef !== 'string' || source.passwordRef === '') return undefined;
    const credentials = context.credentials;
    if (credentials === undefined || credentials === null) {
      throw new AssistantError(ERROR_CODES.sourceUnavailable, '宿主凭据服务不可用，无法解析数据库密码。请改用免密账号或在宿主中配置凭据。');
    }
    const resolved = await credentials.resolve(source.passwordRef);
    if (resolved === undefined || resolved === null || String(resolved.value ?? '') === '') {
      throw new AssistantError(ERROR_CODES.sourceUnavailable, `凭据引用「${source.passwordRef}」未配置密码。`);
    }
    return String(resolved.value);
  }

  /**
   * Resolve the SSH secrets referenced by a source.
   *
   * @param {object} source source.
   * @param {{credentials?: object}} context host services.
   * @returns {Promise<{sshPassword?: string, sshPrivateKeyPassphrase?: string}>} secrets.
   */
  async resolveSshSecrets(source, context = {}) {
    const credentials = context.credentials;
    const secrets = {};
    for (const [refKey, secretKey, label] of [
      ['sshPasswordRef', 'sshPassword', 'SSH 密码'],
      ['sshPrivateKeyPassphraseRef', 'sshPrivateKeyPassphrase', 'SSH 私钥口令'],
    ]) {
      const ref = source?.[refKey];
      if (typeof ref !== 'string' || ref === '') continue;
      if (credentials === undefined || credentials === null || typeof credentials.resolve !== 'function') {
        throw new AssistantError(ERROR_CODES.sourceUnavailable, '宿主凭据服务不可用，无法解析 SSH 凭据。');
      }
      const resolved = await credentials.resolve(ref);
      if (resolved === undefined || resolved === null || String(resolved.value ?? '') === '') {
        throw new AssistantError(ERROR_CODES.sourceUnavailable, `SSH 凭据引用「${ref}」未配置内容。`);
      }
      secrets[secretKey] = String(resolved.value);
      void label;
    }
    return secrets;
  }

  /**
   * Connect to the SSH server only, to obtain its host key fingerprint.
   *
   * Nothing is forwarded and no database session is opened. The caller must
   * show the value and let the user explicitly save it as trusted.
   *
   * @param {string} projectId project id.
   * @param {string} sourceId source id.
   * @param {{credentials?: object}} context host services.
   * @returns {Promise<{fingerprint: string}>} observed fingerprint.
   */
  async probeSourceSshHostKey(projectId, sourceId, context = {}) {
    const source = await this.requireSource(projectId, sourceId);
    if (source.sshTunnel !== true) {
      throw new AssistantError(ERROR_CODES.invalidInput, '该数据源未启用 SSH 隧道。');
    }
    const secrets = await this.resolveSshSecrets(source, context);
    try {
      const fingerprint = await probeSshHostKey(source, secrets);
      return {fingerprint};
    } catch (error) {
      if (error instanceof SshTunnelError) throw new AssistantError(ERROR_CODES.sourceUnavailable, error.message);
      throw error;
    }
  }

  /**
   * Test an unsaved connection form without writing anything.
   *
   * The draft goes through exactly the same normalisation as a save, then a
   * staged diagnostic opens and releases its own database/SSH resources. No
   * source record, credential, catalog, status receipt or historical result is
   * touched; an optional sourceId is used only to reuse already-saved
   * password/SSH references when the form did not type a new secret.
   *
   * @param {string} projectId project id.
   * @param {{sourceId?: string, source: object}} input draft input.
   * @param {{credentials?: object, password?: string, sshPassword?: string, sshPrivateKeyPassphrase?: string, signal?: AbortSignal}} context host services.
   * @returns {Promise<object>} diagnostic result.
   */
  async testDraftSource(projectId, input, context = {}) {
    await this.requireProject(projectId);
    const existing = input.sourceId === undefined ? null : await this.requireSource(projectId, input.sourceId);
    const draft = await this.#buildDatabaseSource(projectId, input.source ?? {}, {
      id: existing?.id ?? newId('S'),
      allowTransientSsh: true,
      status: {available: null, reason: '草稿连接（未保存）', enforcement: DIALECTS[input.source?.dialect]?.readOnly ?? 'account', checkedAt: null},
    });
    if (this.#runner === null) throw new AssistantError(ERROR_CODES.internal, '数据库执行器未就绪。');
    const secretSource = existing ?? draft;
    const password = typeof context.password === 'string' && context.password !== ''
      ? context.password
      : await this.resolvePassword(secretSource, context).catch((error) => {
        // A missing credential is a real test failure, not a crash: report it
        // as "not configured" so the UI can explain what to fill in.
        if (error instanceof AssistantError) return undefined;
        throw error;
      });
    const sshSecrets = {};
    if (typeof context.sshPassword === 'string' && context.sshPassword !== '') sshSecrets.sshPassword = context.sshPassword;
    if (typeof context.sshPrivateKeyPassphrase === 'string' && context.sshPrivateKeyPassphrase !== '') {
      sshSecrets.sshPrivateKeyPassphrase = context.sshPrivateKeyPassphrase;
    }
    if (draft.sshTunnel === true) {
      const stored = await this.resolveSshSecrets(secretSource, context).catch(() => ({}));
      if (sshSecrets.sshPassword === undefined && stored.sshPassword !== undefined) sshSecrets.sshPassword = stored.sshPassword;
      if (sshSecrets.sshPrivateKeyPassphrase === undefined && stored.sshPrivateKeyPassphrase !== undefined) {
        sshSecrets.sshPrivateKeyPassphrase = stored.sshPrivateKeyPassphrase;
      }
    }
    const {diagnoseConnection} = await import('../db/connection-diagnostic.js');
    return diagnoseConnection({
      runner: this.#runner,
      connection: draft,
      password,
      sshSecrets,
      ...(typeof context.tlsKeyPassphrase === 'string' && context.tlsKeyPassphrase !== ''
        ? {tlsKeyPassphrase: context.tlsKeyPassphrase}
        : {}),
      signal: context.signal,
      credentials: context.credentials,
    });
  }

  /**
   * Probe the SSH host key of an unsaved draft.
   *
   * No source is persisted and no database session is opened.
   *
   * @param {string} projectId project id.
   * @param {{sourceId?: string, source: object}} input draft input.
   * @param {{credentials?: object}} context host services.
   * @returns {Promise<{fingerprint: string}>} observed fingerprint.
   */
  async probeDraftSshHostKey(projectId, input, context = {}) {
    await this.requireProject(projectId);
    const existing = input.sourceId === undefined ? null : await this.requireSource(projectId, input.sourceId);
    const draft = await this.#buildDatabaseSource(projectId, input.source ?? {}, {id: existing?.id ?? newId('S'), allowTransientSsh: true});
    if (draft.sshTunnel !== true) {
      throw new AssistantError(ERROR_CODES.invalidInput, '该连接未启用 SSH 隧道。');
    }
    const stored = await this.resolveSshSecrets(existing ?? draft, context).catch(() => ({}));
    const secrets = {...stored};
    if (typeof context.sshPassword === 'string' && context.sshPassword !== '') secrets.sshPassword = context.sshPassword;
    if (typeof context.sshPrivateKeyPassphrase === 'string' && context.sshPrivateKeyPassphrase !== '') {
      secrets.sshPrivateKeyPassphrase = context.sshPrivateKeyPassphrase;
    }
    try {
      const fingerprint = await probeSshHostKey(draft, secrets);
      return {fingerprint};
    } catch (error) {
      if (error instanceof SshTunnelError) throw new AssistantError(ERROR_CODES.sourceUnavailable, error.message);
      throw error;
    }
  }

  /**
   * Probe a source and record the outcome in its status.
   *
   * @param {string} projectId project id.
   * @param {string} sourceId source id.
   * @param {{credentials?: object, signal?: AbortSignal}} context host services.
   * @returns {Promise<object>} probe result.
   */
  async testSource(projectId, sourceId, context = {}) {
    const source = await this.requireSource(projectId, sourceId);
    if (source.kind === 'file') {
      const status = {available: true, reason: '已导入文件', enforcement: 'read-only-copy', checkedAt: new Date().toISOString()};
      await this.#patchStatus(projectId, sourceId, status);
      return status;
    }
    if (this.#runner === null) throw new AssistantError(ERROR_CODES.internal, '数据库执行器未就绪。');
    const started = Date.now();
    const probe = await this.#runner.probe(source, context.signal);
    const baseDetails = {
      dialect: source.dialect,
      driverMode: effectiveDriverMode(source),
      driver: probe.executable ?? probe.driver ?? null,
      transport: transportOf(source, effectiveDriverMode(source)),
      tlsMode: typeof source.oracleTlsMode === 'string' && source.dialect === 'oracle' ? source.oracleTlsMode : connectionTlsMode(source, effectiveDriverMode(source)),
      tlsVerified: null,
      ssh: {
        enabled: source.sshTunnel === true,
        verified: false,
        fingerprint: source.sshHostFingerprint ?? null,
      },
      serverVersion: null,
      elapsedMs: null,
    };
    let status = {
      available: probe.available,
      reason: probe.available ? (probe.executable ?? '客户端可用') : probe.reason,
      enforcement: probe.enforcement,
      note: probe.note,
      checkedAt: new Date().toISOString(),
      details: {...baseDetails, elapsedMs: Date.now() - started},
    };
    /** @type {string|undefined} */
    let resolvedPassword;
    if (probe.available) {
      try {
        const password = typeof context.password === 'string' && context.password !== ''
          ? context.password
          : await this.resolvePassword(source, context);
        resolvedPassword = password;
        const sql = source.dialect === 'oracle' ? 'SELECT 1 AS ai_database_assistant_probe FROM dual' : 'SELECT 1 AS ai_database_assistant_probe';
        const result = await this.#runner.run(source, {sql, password, signal: context.signal, maxRows: 1, label: 'db-info'});
        if (result.exitCode !== 0) {
          status = {
            available: false,
            reason: explainClientFailure(redactDiagnostic(result.stderr || '连接失败', resolvedPassword)),
            enforcement: probe.enforcement,
            note: probe.note,
            checkedAt: status.checkedAt,
            details: {...baseDetails, elapsedMs: Date.now() - started},
          };
        } else {
          const version = await this.#serverVersion(source, password, context.signal).catch(() => null);
          const mode = status.details.tlsMode;
          const verified = effectiveDriverMode(source) === 'native'
            && (mode === 'verify-identity' || mode === 'verify-dn');
          status.reason = `${status.reason}${version === null ? '' : ` · ${version}`}`;
          status.details = {
            ...baseDetails,
            serverVersion: version,
            // A successful native handshake under a verify-* mode is proof that
            // the certificate chain/host name passed; `required` only proves
            // encryption. CLI clients decide for themselves and stay null.
            tlsVerified: effectiveDriverMode(source) === 'native' ? verified : null,
            ssh: {...baseDetails.ssh, verified: source.sshTunnel === true},
            elapsedMs: Date.now() - started,
          };
        }
      } catch (error) {
        status = {
          available: false,
          reason: explainClientFailure(redactDiagnostic(error instanceof Error ? error.message : String(error), resolvedPassword)),
          enforcement: probe.enforcement,
          note: probe.note,
          checkedAt: status.checkedAt,
          details: {...baseDetails, elapsedMs: Date.now() - started},
        };
      }
    }
    await this.#patchStatus(projectId, sourceId, status);
    return status;
  }

  /**
   * Read a short server version without failing the connection test.
   *
   * A version query may be blocked by server permissions (Oracle `v$version`
   * is the common case); that is reported as "not confirmed", never invented.
   *
   * @param {object} source source.
   * @param {string|undefined} password resolved password.
   * @param {AbortSignal|undefined} signal cancellation.
   * @returns {Promise<string|null>} version text.
   */
  async #serverVersion(source, password, signal) {
    const queries = {
      mysql: 'SELECT VERSION() AS ai_database_assistant_version',
      postgres: 'SHOW server_version',
      sqlserver: 'SELECT @@VERSION AS ai_database_assistant_version',
      oracle: 'SELECT banner AS ai_database_assistant_version FROM v$version WHERE ROWNUM = 1',
      sqlite: 'SELECT sqlite_version() AS ai_database_assistant_version',
    };
    const sql = queries[source.dialect];
    if (sql === undefined || this.#runner === null) return null;
    const result = await this.#runner.run(source, {
      sql, password, signal, maxRows: 1, label: 'db-info',
    });
    if (result.exitCode !== 0) return null;
    const key = result.columns?.[0];
    const value = key === undefined ? undefined : result.rows?.[0]?.[key];
    if (value === null || value === undefined) return null;
    const text = String(value).split(/\r?\n/u)[0].trim().replace(/\s+/gu, ' ');
    return text === '' ? null : text.slice(0, 160);
  }

  /**
   * Persist a source status patch.
   *
   * @param {string} projectId project id.
   * @param {string} sourceId source id.
   * @param {object} status status.
   * @returns {Promise<void>} resolves after the write.
   */
  async #patchStatus(projectId, sourceId, status) {
    await this.#mutateSources(projectId, (state) => {
      const sources = Array.isArray(state.sources) ? state.sources : [];
      const index = sources.findIndex((source) => source.id === sourceId);
      if (index === -1) return {};
      sources[index] = {...sources[index], status, updatedAt: new Date().toISOString()};
      state.sources = sources;
      return {};
    });
  }

  /**
   * Import a file as a source.
   *
   * @param {string} projectId project id.
   * @param {{path: string, name?: string, sheet?: string}} input import input.
   * @returns {Promise<object>} created source.
   */
  async importFileSource(projectId, input) {
    await this.requireProject(projectId);
    const sourcePath = String(input.path ?? '').trim();
    if (sourcePath === '') throw new AssistantError(ERROR_CODES.invalidInput, '缺少文件路径。');
    // An imported file is read by the Host, so its path must be a complete
    // absolute path for the Host platform. A relative value used to resolve
    // against the Host process CWD (the DSH install directory), which is never
    // what the user meant and made the file that gets imported unpredictable.
    const absoluteSourcePath = requireUserPath(sourcePath, '导入文件');
    const extension = extname(absoluteSourcePath).toLowerCase();
    if (!SUPPORTED_FILE_EXTENSIONS.includes(extension)) {
      throw new AssistantError(ERROR_CODES.invalidInput, `不支持的文件类型：${extension || '(无扩展名)'}。支持 ${SUPPORTED_FILE_EXTENSIONS.join(' / ')}。`);
    }
    const stat = await fs.stat(absoluteSourcePath).catch(() => {
      throw new AssistantError(ERROR_CODES.sourceUnavailable, `文件不存在或不可读：${absoluteSourcePath}`);
    });
    if (!stat.isFile()) throw new AssistantError(ERROR_CODES.invalidInput, '指定路径不是文件。');
    if (stat.size > MAX_IMPORT_BYTES) throw new AssistantError(ERROR_CODES.invalidInput, `文件超过导入上限 ${MAX_IMPORT_BYTES} 字节。`);
    const bytes = await fs.readFile(absoluteSourcePath);
    const hash = createHash('sha256').update(bytes).digest('hex');
    const fileId = newId('F');
    const storedName = `source${extension}`;
    await this.#store.ensureDir('projects', projectId, 'files', fileId);
    const storedPath = this.#store.path('projects', projectId, 'files', fileId, storedName);
    // Byte-identical copy: imports are evidence, so the stored file is the
    // original bytes, never a re-encoding.
    await fs.copyFile(absoluteSourcePath, storedPath);
    const {readTableFile} = await import('../formats/index.js');
    let parsed;
    try {
      parsed = await readTableFile(storedPath, {sheet: input.sheet, maxRows: 50_000});
    } catch (error) {
      throw new AssistantError(ERROR_CODES.invalidInput, `解析文件失败：${error instanceof Error ? error.message : String(error)}`);
    }
    const now = new Date().toISOString();
    const source = {
      id: newId('S'),
      projectId,
      kind: 'file',
      name: String(input.name ?? basename(absoluteSourcePath)).slice(0, 200),
      fileId,
      originalName: basename(absoluteSourcePath),
      storedPath,
      relativePath: `projects/${projectId}/files/${fileId}/${storedName}`,
      hash,
      size: stat.size,
      sheet: input.sheet ?? parsed.meta.sheet ?? null,
      encoding: parsed.meta.encoding,
      delimiter: parsed.meta.delimiter,
      columns: parsed.fields,
      rowCount: parsed.meta.rowCount,
      truncated: parsed.meta.truncated,
      parseIssues: parsed.issues.slice(0, 500),
      formulaCells: parsed.meta.formulaCells,
      uncomputableCells: parsed.meta.uncomputableCells,
      importedAt: now,
      maxRowsPerSource: 200_000,
      status: {available: true, reason: '已导入文件（只读副本）', enforcement: 'read-only-copy', checkedAt: now},
      createdAt: now,
      updatedAt: now,
    };
    return this.#mutateSources(projectId, (state) => {
      const sources = Array.isArray(state.sources) ? state.sources : [];
      if (sources.some((entry) => entry.name === source.name)) {
        source.name = `${source.name} (${fileId.slice(-4)})`;
      }
      state.sources = [...sources, source];
      return {result: publicSource(source)};
    });
  }

  /**
   * Read the table/column catalog of a database source.
   *
   * @param {string} projectId project id.
   * @param {string} sourceId source id.
   * @param {{schema?: string, refresh?: boolean, credentials?: object, signal?: AbortSignal}} options options.
   * @returns {Promise<object>} catalog.
   */
  async inspectCatalog(projectId, sourceId, options = {}) {
    const source = await this.requireSource(projectId, sourceId);
    if (source.kind === 'file') {
      return {sourceId: source.id, kind: 'file', tables: [], columns: source.columns ?? [], importedAt: source.importedAt};
    }
    if (options.refresh !== true && source.catalog !== null && source.catalog !== undefined) return source.catalog;
    if (this.#runner === null) throw new AssistantError(ERROR_CODES.internal, '数据库执行器未就绪。');
    const password = await this.resolvePassword(source, options);
    const allSchemas = await this.#runner.listSchemas(source, {password, signal: options.signal});
    // A configured database/schema is the analysis scope. Listing every accessible
    // schema pulls in information_schema/performance_schema (107 tables instead
    // of the analyzed 12) and is never what the user asked for.
    const configuredSchema = optionalString(connectionSchemaOf(source), 200);
    // The configured schema is matched exactly first; a single case-insensitive
    // match is accepted because the same logical schema is spelled `HR` on
    // Oracle, `DBO` on Windows SQL Server and `Public` on some servers, while
    // users type lower case. Two schemas that differ only by case stay an error
    // (choosing one silently could scan the wrong scope).
    let scoped = configuredSchema;
    if (configuredSchema !== undefined && allSchemas.length > 0 && !allSchemas.includes(configuredSchema)) {
      const folded = allSchemas.filter((name) => name.toLowerCase() === configuredSchema.toLowerCase());
      if (folded.length === 1) scoped = folded[0];
      else {
        const sample = allSchemas.slice(0, 20).join(', ');
        throw new AssistantError(ERROR_CODES.notFound, `配置的 schema「${configuredSchema}」在该连接中不存在${folded.length > 1 ? '（存在多个仅大小写不同的同名 schema，请填写完整名称）' : ''}；可用 schema：${sample}${allSchemas.length > 20 ? ' …' : ''}。请在连接配置中更正后重试。`);
      }
    }
    const schemas = scoped === undefined ? allSchemas : allSchemas.filter((name) => name === scoped);
    const tables = [];
    for (const schema of (schemas.length === 0 ? [scoped] : schemas).slice(0, 50)) {
      const listed = await this.#runner.listTables(source, {password, schema, signal: options.signal});
      tables.push(...listed.map((entry) => ({schema: entry.schema ?? schema, table: entry.table, type: entry.type})));
      if (tables.length > 5000) break;
    }
    const catalog = {
      sourceId: source.id,
      kind: 'database',
      dialect: source.dialect,
      schemas,
      tables,
      scannedAt: new Date().toISOString(),
      complete: tables.length <= 5000,
    };
    await this.#mutateSources(projectId, (state) => {
      const sources = Array.isArray(state.sources) ? state.sources : [];
      const index = sources.findIndex((entry) => entry.id === sourceId);
      if (index !== -1) {
        sources[index] = {...sources[index], catalog, updatedAt: new Date().toISOString()};
        state.sources = sources;
      }
      return {};
    });
    return catalog;
  }

  /**
   * Describe one table's columns.
   *
   * @param {string} projectId project id.
   * @param {string} sourceId source id.
   * @param {{table: string, schema?: string, credentials?: object, signal?: AbortSignal}} request request.
   * @returns {Promise<object[]>} columns.
   */
  async describeTable(projectId, sourceId, request) {
    if (typeof request.table !== 'string' || request.table.trim() === '') throw new AssistantError(ERROR_CODES.invalidInput, '缺少表名。');
    if (request.table.length > 200) throw new AssistantError(ERROR_CODES.invalidInput, '表名不能超过 200 个字符。');
    const source = await this.requireSource(projectId, sourceId);
    if (source.kind === 'file') return source.columns ?? [];
    if (this.#runner === null) throw new AssistantError(ERROR_CODES.internal, '数据库执行器未就绪。');
    const password = await this.resolvePassword(source, request);
    return this.#runner.describeTable(source, {...request, password});
  }

  /**
   * Search the cached catalog by table or column name.
   *
   * @param {string} projectId project id.
   * @param {{query: string, sourceId?: string, limit?: number}} request search request.
   * @returns {Promise<object[]>} matches.
   */
  async searchCatalog(projectId, request) {
    const query = String(request.query ?? '').trim().toLowerCase();
    if (query === '') throw new AssistantError(ERROR_CODES.invalidInput, '检索词不能为空。');
    const limit = Math.min(Math.max(Number(request.limit ?? 20), 1), 100);
    const sources = await this.listSources(projectId);
    const results = [];
    for (const source of sources) {
      if (request.sourceId !== undefined && source.id !== request.sourceId) continue;
      if (source.kind === 'file') {
        for (const column of source.columns ?? []) {
          if (String(column.name).toLowerCase().includes(query)) {
            results.push({sourceId: source.id, sourceName: source.name, kind: 'column', table: null, name: column.name, type: column.kind});
          }
        }
        continue;
      }
      for (const table of source.catalog?.tables ?? []) {
        if (String(table.table).toLowerCase().includes(query)) {
          results.push({sourceId: source.id, sourceName: source.name, kind: 'table', schema: table.schema, table: table.table, name: table.table, type: table.type});
        }
      }
    }
    return results.slice(0, limit);
  }
}

/**
 * Normalise an optional connection driver mode from user input.
 *
 * Undefined/empty means "keep the existing/default transport"; unknown values
 * are rejected instead of being silently treated as CLI.
 *
 * @param {unknown} value input value.
 * @returns {'cli'|'native'|undefined} normalised mode.
 * @throws {AssistantError} on an unknown value.
 */
function normalizeDriverModeInput(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (value !== 'cli' && value !== 'native') {
    throw new AssistantError(ERROR_CODES.invalidInput, '驱动方式只能是 cli（命令行兼容模式）或 native（内置驱动）。');
  }
  return value;
}

/**
 * Normalise an optional integer with bounds.
 *
 * @param {unknown} value input value.
 * @param {string} label user-facing label.
 * @param {number} min minimum.
 * @param {number} max maximum.
 * @returns {number|undefined} integer, or undefined when absent.
 * @throws {AssistantError} on a non-integer or out-of-range value.
 */
function optionalBoundedInteger(value, label, min, max) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = typeof value === 'number'
    ? value
    : (typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : Number.NaN);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new AssistantError(ERROR_CODES.invalidInput, `${label}必须是 ${min}-${max} 之间的整数。`);
  }
  return number;
}

/**
 * Normalise per-connection timeouts and TLS identity metadata.
 *
 * `connectTimeoutMs` covers TCP/TLS/SSH connect work only; `queryTimeoutMs`
 * covers statement execution. They are persisted separately and are applied by
 * the runner, never merged into one parameter.
 *
 * @param {object} input connection fields.
 * @param {string} dialect dialect.
 * @param {'cli'|'native'} driverMode effective mode.
 * @returns {object} normalised fields (empty when absent).
 * @throws {AssistantError} on invalid values.
 */
function normalizeConnectionOptions(input, dialect, driverMode) {
  const network = dialect !== 'sqlite';
  const result = {};
  const connectTimeoutMs = optionalBoundedInteger(input.connectTimeoutMs, '连接超时（毫秒）', 1000, 120_000);
  if (connectTimeoutMs !== undefined) {
    if (!network) throw new AssistantError(ERROR_CODES.invalidInput, 'SQLite 不使用连接超时。');
    result.connectTimeoutMs = connectTimeoutMs;
  }
  const queryTimeoutMs = optionalBoundedInteger(input.queryTimeoutMs, '查询超时（毫秒）', 1000, 600_000);
  if (queryTimeoutMs !== undefined) result.queryTimeoutMs = queryTimeoutMs;
  const serverName = optionalString(input.tlsServerName, 255);
  if (serverName !== undefined) {
    if (!network) throw new AssistantError(ERROR_CODES.invalidInput, 'TLS 服务器名称只适用于网络数据库连接。');
    if (!/^[A-Za-z0-9_.:[\]-]+$/.test(serverName) || /[\r\n\u0000-\u001f]/.test(serverName)) {
      throw new AssistantError(ERROR_CODES.invalidInput, 'TLS 服务器名称只能是主机名或 IP 地址。');
    }
    if (driverMode !== 'native') {
      throw new AssistantError(ERROR_CODES.invalidInput, 'TLS 服务器名称只适用于内置驱动；命令行客户端使用自己的证书验证配置。');
    }
    result.tlsServerName = serverName;
  }
  const customParams = normalizeCustomParams(input.customParams, dialect);
  if (customParams !== undefined) result.customParams = customParams;
  return result;
}

/**
 * Normalise the whitelisted custom connection parameters.
 *
 * Only parameters with a verified mapping in the installed driver are
 * accepted. An unknown key is rejected instead of being silently dropped,
 * because a silently dropped parameter looks like it took effect.
 *
 * @param {unknown} value input value.
 * @param {string} dialect dialect.
 * @returns {Record<string, string>|undefined} parameters.
 * @throws {AssistantError} on unsupported content.
 */
function normalizeCustomParams(value, dialect) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new AssistantError(ERROR_CODES.invalidInput, '自定义连接参数必须是键值对象。');
  }
  const entries = Object.entries(value).filter(([, item]) => item !== undefined && item !== null && String(item).trim() !== '');
  if (entries.length === 0) return undefined;
  const allowed = CUSTOM_PARAM_SPECS[dialect];
  if (allowed === undefined) {
    throw new AssistantError(ERROR_CODES.invalidInput, `${DIALECTS[dialect]?.label ?? dialect} 连接不支持自定义连接参数。`);
  }
  if (entries.length > 8) throw new AssistantError(ERROR_CODES.invalidInput, '自定义连接参数最多 8 项。');
  const result = {};
  for (const [key, item] of entries) {
    if (!allowed.includes(key)) {
      throw new AssistantError(ERROR_CODES.invalidInput, `${DIALECTS[dialect]?.label ?? dialect} 不支持自定义连接参数「${key}」；可用参数：${allowed.join('、')}。`);
    }
    const text = String(item).trim();
    if (text.length > 200 || /[\r\n\u0000-\u001f]/.test(text)) {
      throw new AssistantError(ERROR_CODES.invalidInput, `自定义连接参数「${key}」的值过长或包含控制字符。`);
    }
    result[key] = text;
  }
  return result;
}

/**
 * Normalise SQL Server named-instance and authentication fields.
 *
 * Only SQL login is verified with the installed tedious build. Windows
 * integrated authentication is not offered by this plugin: pretending to
 * support SSPI would produce a confusing failure at connect time.
 *
 * @param {object} input connection fields.
 * @param {string} dialect dialect.
 * @returns {object} normalised fields (empty when absent).
 * @throws {AssistantError} on invalid values.
 */
function normalizeSqlServerOptions(input, dialect) {
  const result = {};
  const instance = optionalString(input.sqlserverInstance, 128);
  if (instance !== undefined) {
    if (dialect !== 'sqlserver') throw new AssistantError(ERROR_CODES.invalidInput, '命名实例只适用于 SQL Server 连接。');
    if (!/^[A-Za-z0-9_.$-]+$/.test(instance)) throw new AssistantError(ERROR_CODES.invalidInput, 'SQL Server 实例名包含不支持的字符。');
    result.sqlserverInstance = instance;
  }
  const authMode = optionalString(input.sqlserverAuthMode, 32);
  if (authMode !== undefined) {
    if (dialect !== 'sqlserver') throw new AssistantError(ERROR_CODES.invalidInput, '认证方式只适用于 SQL Server 连接。');
    if (authMode !== 'sql') {
      throw new AssistantError(ERROR_CODES.invalidInput, '当前内置驱动只支持 SQL Server 身份验证；Windows 集成认证（SSPI）未实现，不能用未验证的认证模式建立连接。');
    }
    result.sqlserverAuthMode = 'sql';
  }
  return result;
}

/**
 * Normalise the Oracle connection-identifier mode.
 *
 * @param {unknown} value input value.
 * @returns {'service'|'sid'|'tns'|'descriptor'|undefined} mode.
 * @throws {AssistantError} on an unknown value.
 */
function normalizeOracleConnectTypeInput(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (!ORACLE_CONNECT_TYPES.includes(value)) {
    throw new AssistantError(ERROR_CODES.invalidInput, 'Oracle 连接标识类型只能是 service、sid、tns 或 descriptor。');
  }
  return value;
}

/**
 * Derive the effective Oracle identifier mode for a stored source.
 *
 * @param {object} source source fields.
 * @returns {'service'|'sid'|'tns'|'descriptor'} mode.
 */
export function oracleConnectTypeOf(source) {
  const explicit = normalizeOracleConnectTypeInput(source?.oracleConnectType);
  if (explicit !== undefined) return explicit;
  if (typeof source?.oracleTnsAlias === 'string' && source.oracleTnsAlias !== '') return 'tns';
  const custom = typeof source?.oracleConnectString === 'string' ? source.oracleConnectString.trim() : '';
  // A legacy connect string (including a bare TNS alias) is shown as a
  // descriptor: it is passed through verbatim and is not silently converted
  // into the new alias field.
  if (custom !== '') return 'descriptor';
  if (typeof source?.sid === 'string' && source.sid !== '') return 'sid';
  return 'service';
}

/**
 * Normalise Oracle target fields for the selected identifier mode.
 *
 * The three concepts stay separate: `service`/`sid` are database identifiers,
 * `tns` is an alias resolved from tnsnames.ora, and `descriptor` is a full
 * connect string. A value from one mode is never silently used by another.
 *
 * @param {object} input connection fields.
 * @param {string} dialect dialect.
 * @param {'cli'|'native'} driverMode effective mode.
 * @param {object} [base] stored source used when the input omits the mode.
 * @returns {object} normalised Oracle fields.
 * @throws {AssistantError} on invalid combinations.
 */
function normalizeOracleTarget(input, dialect, driverMode, base = {}) {
  if (dialect !== 'oracle') return {};
  const merged = {...base, ...input};
  const explicitType = normalizeOracleConnectTypeInput(input.oracleConnectType);
  const explicitAlias = input.oracleTnsAlias !== undefined && input.oracleTnsAlias !== null && String(input.oracleTnsAlias).trim() !== '';
  const serviceName = connectionText(merged.serviceName, 'Oracle Service Name');
  const database = connectionText(merged.database, 'Oracle 数据库名');
  const sid = optionalString(merged.sid, 200);
  const alias = optionalString(merged.oracleTnsAlias, 128);
  const descriptor = typeof merged.oracleConnectString === 'string' ? merged.oracleConnectString.trim() : '';
  const hasAny = explicitType !== undefined || explicitAlias
    || input.oracleConnectString !== undefined || input.sid !== undefined
    || input.serviceName !== undefined || input.database !== undefined;

  // A stored source that predates `oracleConnectType` keeps its original
  // fields untouched: its connect string is not reinterpreted as a TNS alias
  // and the identifier mode is not silently migrated. The UI derives the
  // displayed mode for information only; choosing a mode explicitly writes the
  // new field and performs the conversion.
  if (explicitType === undefined && !explicitAlias && (input.oracleConnectString !== undefined || merged.oracleConnectString !== undefined)) {
    if (descriptor !== '') {
      let custom;
      try { custom = customConnectString(descriptor); } catch (error) {
        throw new AssistantError(ERROR_CODES.invalidInput, error instanceof Error ? error.message : String(error));
      }
      return {oracleConnectType: 'descriptor', oracleConnectString: custom};
    }
  }
  if (!hasAny) return {};
  const type = explicitType ?? oracleConnectTypeOf({...merged, oracleConnectType: undefined});
  const result = {oracleConnectType: type};
  if (type === 'service') {
    if (serviceName === undefined && database === undefined) {
      throw new AssistantError(ERROR_CODES.invalidInput, 'Oracle Service Name 连接必须填写 Service Name 或数据库名。');
    }
  } else if (type === 'sid') {
    if (sid === undefined) throw new AssistantError(ERROR_CODES.invalidInput, 'Oracle SID 连接必须填写 SID。');
    if (!/^[A-Za-z0-9_.$-]+$/.test(sid)) throw new AssistantError(ERROR_CODES.invalidInput, 'Oracle SID 包含不支持的字符。');
    result.sid = sid;
  } else if (type === 'tns') {
    if (alias === undefined) throw new AssistantError(ERROR_CODES.invalidInput, 'Oracle TNS Alias 连接必须填写 Alias，并设置 TNS 配置目录。');
    if (!/^[A-Za-z0-9_.$-]+$/.test(alias)) throw new AssistantError(ERROR_CODES.invalidInput, 'Oracle TNS Alias 包含不支持的字符。');
    result.oracleTnsAlias = alias;
  } else if (type === 'descriptor') {
    let custom;
    try { custom = customConnectString(descriptor); } catch (error) {
      throw new AssistantError(ERROR_CODES.invalidInput, error instanceof Error ? error.message : String(error));
    }
    if (custom === undefined) throw new AssistantError(ERROR_CODES.invalidInput, 'Oracle 自定义描述符连接必须填写 Easy Connect 或完整描述符。');
    result.oracleConnectString = custom;
  }
  void driverMode;
  return result;
}

/**
 * Normalise and validate TLS fields for MySQL/PostgreSQL.
 *
 * Returns `null` for other dialects so callers can remove stale fields.
 * MySQL without TLS fields keeps `disabled` (pre-phase-3 behavior).
 * PostgreSQL native without an explicit mode defaults to `required`, because
 * psql may have used opportunistic TLS and a native switch must not silently
 * become plaintext.
 *
 * @param {object} input connection fields.
 * @param {string} dialect dialect.
 * @param {'cli'|'native'} driverMode effective driver mode.
 * @returns {Promise<{tlsMode: string, tlsCaPath?: string, tlsCertPath?: string, tlsKeyPath?: string}|null>} normalised TLS fields.
 * @throws {AssistantError} on invalid fields.
 */
async function normalizeTlsConfig(input, dialect, driverMode) {
  const supported = dialect === 'mysql' || dialect === 'postgres' || dialect === 'sqlserver';
  const present = ['tlsMode', 'tlsCaPath', 'tlsCertPath', 'tlsKeyPath']
    .some((key) => input[key] !== undefined && input[key] !== null && input[key] !== '');
  if (!supported) {
    if (present) throw new AssistantError(ERROR_CODES.invalidInput, 'TLS 配置只适用于 MySQL、PostgreSQL 或 SQL Server 连接。');
    return null;
  }
  const label = dialect === 'mysql' ? 'MySQL' : dialect === 'postgres' ? 'PostgreSQL' : 'SQL Server';
  const isSqlServer = dialect === 'sqlserver';
  // A legacy SQL Server source has no TLS fields and keeps its historical
  // trustServerCertificate behaviour; do not persist an implicit mode.
  if (isSqlServer && !present) return null;
  const explicitMode = input.tlsMode !== undefined && input.tlsMode !== null && input.tlsMode !== '';
  let mode;
  try {
    mode = normalizeTlsMode(input.tlsMode);
  } catch (error) {
    throw new AssistantError(ERROR_CODES.invalidInput, error instanceof Error ? error.message : String(error));
  }
  if (isSqlServer && mode === 'verify-ca') {
    throw new AssistantError(ERROR_CODES.invalidInput, 'SQL Server 不支持「仅验证 CA、跳过主机名」；请选择「验证 CA 和服务器身份」或「仅加密」。');
  }
  const paths = {};
  for (const [key, pathLabel] of [
    ['tlsCaPath', `${label} CA 证书`],
    ['tlsCertPath', `${label} 客户端证书`],
    ['tlsKeyPath', `${label} 客户端私钥`],
  ]) {
    const value = optionalString(input[key], 1000);
    if (value === undefined) continue;
    if (isSqlServer && key !== 'tlsCaPath') {
      throw new AssistantError(ERROR_CODES.invalidInput, 'SQL Server 内置驱动当前只支持自定义 CA，不支持客户端证书/私钥。');
    }
    const absolute = requireUserPath(value, pathLabel);
    await fs.access(absolute).catch(() => {
      throw new AssistantError(ERROR_CODES.sourceUnavailable, `${pathLabel}不存在或不可读：${absolute}`);
    });
    paths[key] = absolute;
  }
  if ((paths.tlsCertPath === undefined) !== (paths.tlsKeyPath === undefined)) {
    throw new AssistantError(ERROR_CODES.invalidInput, `${label} 客户端证书与私钥必须同时提供，或同时留空。`);
  }
  if (!explicitMode && driverMode === 'native' && (dialect === 'postgres' || isSqlServer)) {
    if (Object.keys(paths).length > 0) {
      throw new AssistantError(ERROR_CODES.invalidInput, `配置 ${label} 证书时必须明确选择 TLS 模式（仅加密 / 验证 CA / 验证 CA+主机名）。`);
    }
    mode = isSqlServer ? 'verify-identity' : 'required';
  }
  if (mode === 'disabled') {
    if (paths.tlsCaPath !== undefined || paths.tlsCertPath !== undefined || paths.tlsKeyPath !== undefined) {
      throw new AssistantError(ERROR_CODES.invalidInput, '已配置 TLS 证书但 TLS 模式为禁用；请选择 TLS 连接设置或清空证书路径。');
    }
    return {tlsMode: 'disabled'};
  }
  if (driverMode !== 'native') {
    throw new AssistantError(ERROR_CODES.invalidInput, `TLS 配置只适用于 ${label} 内置驱动；请选择内置驱动，或把 TLS 连接设置改为禁用。`);
  }
  return {tlsMode: mode, ...paths};
}

/**
 * Normalise Oracle-native connection/TLS fields.
 *
 * These fields are deliberately separate from the generic MySQL/PostgreSQL
 * `tlsMode` fields and from the CLI `command`: switching between sqlplus CLI
 * and Thin must not overwrite the legacy client path or the Thin wallet.
 * Fields remain persisted in CLI mode (dormant) so switching back restores
 * them; CLI never reads them.
 *
 * @param {object} input connection fields.
 * @param {string} dialect dialect.
 * @param {'cli'|'native'} driverMode effective mode.
 * @returns {Promise<object|null>} normalised Oracle fields, or null for non-Oracle.
 * @throws {AssistantError} on invalid fields.
 */
async function normalizeOracleConfig(input, dialect, driverMode) {
  const present = ORACLE_CONFIG_KEYS.some((key) => input[key] !== undefined && input[key] !== null && input[key] !== '');
  if (dialect !== 'oracle') {
    if (present) throw new AssistantError(ERROR_CODES.invalidInput, 'Oracle 连接/TCPS/Wallet 配置只适用于 Oracle 连接。');
    return null;
  }
  const result = {};
  // `database` may hold the historic service name; keep the separate
  // serviceName field authoritative when both are present.
  const serviceName = input.serviceName ?? input.database;
  const target = normalizeOracleTarget({...input, serviceName}, dialect, driverMode);
  Object.assign(result, target);
  let mode;
  const explicitMode = input.oracleTlsMode !== undefined && input.oracleTlsMode !== null && input.oracleTlsMode !== '';
  try {
    mode = normalizeOracleTlsMode(input.oracleTlsMode);
  } catch (error) {
    throw new AssistantError(ERROR_CODES.invalidInput, error instanceof Error ? error.message : String(error));
  }
  if (driverMode === 'native' && !explicitMode) mode = 'required';
  const wallet = optionalString(input.oracleWalletPath, 1000);
  if (wallet !== undefined) {
    // node-oracledb Thin understands `SYSTEM` as "use the operating system
    // trust store" (no wallet directory). Keep the literal keyword without
    // trying to stat it as a path.
    if (wallet.toUpperCase() === 'SYSTEM') {
      result.oracleWalletPath = 'SYSTEM';
    } else {
      result.oracleWalletPath = requireUserPath(wallet, 'Oracle Wallet 目录');
      await fs.access(result.oracleWalletPath).catch(() => {
        throw new AssistantError(ERROR_CODES.sourceUnavailable, `Oracle Wallet 目录不存在或不可读：${result.oracleWalletPath}`);
      });
    }
  }
  const configDir = optionalString(input.oracleConfigDir, 1000);
  if (configDir !== undefined) {
    result.oracleConfigDir = requireUserPath(configDir, 'Oracle TNS 配置目录');
    await fs.access(result.oracleConfigDir).catch(() => {
      throw new AssistantError(ERROR_CODES.sourceUnavailable, `Oracle TNS 配置目录不存在或不可读：${result.oracleConfigDir}`);
    });
  }
  const serverDn = optionalString(input.oracleServerDn, 500);
  if (serverDn !== undefined) {
    if (/[\u0000-\u001f\u007f]/.test(serverDn)) throw new AssistantError(ERROR_CODES.invalidInput, 'Oracle 服务端 DN 包含控制字符。');
    result.oracleServerDn = serverDn;
  }
  if (mode !== 'disabled') result.oracleTlsMode = mode;
  else if (explicitMode) result.oracleTlsMode = 'disabled';
  if (driverMode === 'native') {
    if (result.oracleWalletPath !== undefined && mode === 'disabled') {
      throw new AssistantError(ERROR_CODES.invalidInput, 'Oracle TLS 模式为禁用，但仍配置了 Wallet；请选择 TCPS 模式或清空 Wallet。');
    }
    if (result.oracleServerDn !== undefined && mode !== 'verify-dn') {
      throw new AssistantError(ERROR_CODES.invalidInput, 'Oracle 服务端 DN 校验只在「TCPS + 验证服务端 DN」模式下生效。');
    }
    if (mode === 'verify-dn' && (result.oracleWalletPath === undefined || result.oracleServerDn === undefined)) {
      throw new AssistantError(ERROR_CODES.invalidInput, 'Oracle「验证服务端 DN」需要信任根（Wallet 目录或 SYSTEM）和服务端 DN。');
    }
    if (target.oracleConnectType === 'tns' && mode !== 'disabled') {
      throw new AssistantError(
        ERROR_CODES.invalidInput,
        'TNS Alias 的传输协议由 tnsnames.ora 决定，插件无法验证它是否为 TCPS；为保证「显示的加密模式 = 实际连接」，请改用 tcps:// Easy Connect 或 PROTOCOL=tcps 描述符，或把 TLS 模式设为禁用。',
      );
    }
    try {
      buildOracleConnect({...input, ...result, serviceName, oracleTlsMode: mode});
    } catch (error) {
      throw new AssistantError(ERROR_CODES.invalidInput, error instanceof Error ? error.message : String(error));
    }
  }
  return result;
}

/**
 * Human-readable transport for connection receipts.
 *
 * @param {object} source source.
 * @param {'cli'|'native'} driverMode effective mode.
 * @returns {'tls'|'tcp'|'file'|'client-managed'} transport.
 */
function transportOf(source, driverMode) {
  if (source.dialect === 'sqlite') return 'file';
  if (driverMode === 'cli') return 'client-managed';
  const mode = source.dialect === 'oracle'
    ? (source.oracleTlsMode ?? 'required')
    : connectionTlsMode(source, driverMode);
  return mode === 'disabled' ? 'tcp' : 'tls';
}

/**
 * The effective driver mode for an old or new source.
 *
 * Old SQLite sources have no `driverMode` and therefore keep CLI. Old SQL
 * Server sources also have no field, but their existing transport is native
 * tedious; exposing that default keeps the UI honest without changing it.
 *
 * @param {object} source stored source.
 * @returns {'cli'|'native'} effective mode.
 */
export function effectiveDriverMode(source) {
  if (source.driverMode === 'native') return 'native';
  if (source.driverMode === 'cli') return 'cli';
  return source.dialect === 'sqlserver' ? 'native' : 'cli';
}

/**
 * Refuse to persist SQLite native when the Host cannot enforce its boundary.
 *
 * @returns {Promise<void>} resolves when native is available.
 * @throws {AssistantError} with an actionable reason.
 */
async function requireNativeSqlite() {
  const capability = await sqliteNativeCapability();
  if (capability.available !== true) {
    throw new AssistantError(ERROR_CODES.sourceUnavailable, `SQLite 内置驱动当前不可用：${capability.reason ?? '运行时能力检查未通过'} 可改用命令行兼容模式。`);
  }
}

/**
 * Convert a stored source into its public shape (no filesystem internals).
 *
 * @param {object} source stored source.
 * @returns {object} public source.
 */
export function publicSource(source) {
  // `storedPath` is a Host filesystem internal: the public source shape must not
  // hand absolute Host paths to the browser or the model.
  const {passwordRef, relativePath, storedPath, ...rest} = source;
  return {
    ...rest,
    ...(source.kind === 'database' ? {driverMode: effectiveDriverMode(source)} : {}),
    ...(source.kind === 'database' && (source.dialect === 'mysql' || source.dialect === 'postgres')
      ? {tlsMode: source.tlsMode ?? (source.dialect === 'postgres' && effectiveDriverMode(source) === 'native' ? 'required' : 'disabled')}
      : {}),
    ...(source.kind === 'database' && source.dialect === 'sqlserver'
      ? {tlsMode: sqlserverTlsMode(source)}
      : {}),
    ...(source.kind === 'database' && source.dialect === 'oracle' && effectiveDriverMode(source) === 'native'
      ? {oracleTlsMode: source.oracleTlsMode ?? 'required'}
      : {}),
    ...(source.kind === 'database' && source.dialect === 'oracle'
      ? {oracleConnectType: oracleConnectTypeOf(source)}
      : {}),
    hasCredential: typeof passwordRef === 'string' && passwordRef !== '',
    hasTlsKeyPassphrase: typeof source.tlsKeyPassphraseRef === 'string' && source.tlsKeyPassphraseRef !== '',
    ...(passwordRef === undefined ? {} : {passwordRef}),
  };
}

/**
 * Redact diagnostics before they are persisted or returned.
 *
 * The exact resolved secret is scrubbed first; credential-shaped fragments
 * (`password=...`) are masked afterwards so a driver message cannot leak a
 * secret that arrived in a different encoding.
 *
 * @param {string} text diagnostic text.
 * @param {string|undefined} secret resolved password, if any.
 * @returns {string} redacted, bounded text.
 */
function redactDiagnostic(text, secret) {
  const cleaned = redactText(String(text ?? ''), [secret]);
  // Mask only the value token: the MySQL client writes `(using password: YES)`,
  // and the old pattern consumed the closing `)`, truncating the message.
  return cleaned.replace(/(password|pwd|passwd)(\s*[=:]\s*)([^\s)]+)/gi, '$1$2***').slice(0, 2000);
}

/**
 * Return a bounded optional string.
 *
 * @param {unknown} value candidate.
 * @param {number} maxLength maximum length.
 * @returns {string|undefined} trimmed value.
 */
function optionalString(value, maxLength) {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  if (text === '') return undefined;
  return text.slice(0, maxLength);
}

/**
 * Return one connection metadata string, rejecting line breaks.
 *
 * database/schema/user/host end up in generated SQL files and client argv;
 * a newline in a stored value would otherwise be able to start another line in
 * a delivered `.sql` file. Control characters are never valid there.
 *
 * @param {unknown} value candidate.
 * @param {string} field user-facing field name.
 * @returns {string|undefined} trimmed value.
 * @throws {AssistantError} on a control character.
 */
function connectionText(value, field) {
  const text = optionalString(value, 200);
  if (text === undefined) return undefined;
  if (/[\r\n\u0000-\u001f]/.test(text)) {
    throw new AssistantError(ERROR_CODES.invalidInput, `${field}不能包含换行或控制字符。`);
  }
  return text;
}

/**
 * Return a positive integer or a default.
 *
 * @param {unknown} value candidate.
 * @param {number} fallback default.
 * @returns {number} value.
 */
function positiveInt(value, fallback) {
  const number = typeof value === 'number'
    ? value
    : (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : Number.NaN);
  if (!Number.isInteger(number) || number < 1) return fallback;
  return Math.min(number, MAX_ROWS_PER_SOURCE);
}

/**
 * Validate an optional TCP port.
 *
 * @param {unknown} value candidate.
 * @returns {number|undefined} port, or undefined when absent.
 * @throws {AssistantError} on a non-integer or out-of-range port.
 */
function requirePort(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = typeof value === 'number' ? value : (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : Number.NaN);
  if (!Number.isInteger(number) || number < 1 || number > MAX_PORT) {
    throw new AssistantError(ERROR_CODES.invalidInput, `端口必须是 1-${MAX_PORT} 之间的整数。`);
  }
  return number;
}

/**
 * Validate an optional client-executable override.
 *
 * The executable is launched by the Host, so it must be a complete absolute
 * path for the Host platform (`/opt/homebrew/bin/mysql` on macOS,
 * `C:\Program Files\MySQL\bin\mysql.exe` on Windows).
 *
 * @param {string} command absolute path.
 * @throws {AssistantError} when the path is not absolute.
 */
function assertClientCommand(command) {
  requireUserPath(command, '客户端可执行文件');
}

/**
 * Validate a user-supplied path against the Host platform rules.
 *
 * @param {unknown} value candidate.
 * @param {string} label user-facing field name.
 * @returns {string} normalized absolute path.
 * @throws {AssistantError} when the path is not a complete absolute path for the Host.
 */
function requireUserPath(value, label) {
  return validateUserPath(value, {platform: hostPlatform(), label, maxLength: 1000});
}
