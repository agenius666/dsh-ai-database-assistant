#!/usr/bin/env node
/**
 * Isolated credential-fixture and test-target loader used by regression tests.
 *
 * The phase-7 acceptance run must use the user's *saved* DSH connections, not a
 * hand-copied connection string. This module reads:
 *
 *   $DSH_HOME/ai-database-assistant/projects/<project>/sources.json
 *   $DSH_HOME/.credentials.yaml   (refs section only)
 *
 * and returns connection objects plus their passwords. Nothing here prints a
 * password; callers may only report `passwordLength` for diagnostics.
 *
 * Environment overrides (`DSH_TEST_<DIALECT>_*`) win over the saved store, so
 * the same scripts can run on a Windows release machine without DSH state.
 *
 * @module test/helpers/credentials
 */
import {readFile, readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

/** DSH home directory. */
export function dshHome() {
  return process.env.DSH_HOME ?? join(homedir(), '.dsh');
}

/**
 * Parse the `refs:` section of DSH's credentials file.
 *
 * The file is a small YAML document written by DSH itself. Across DSH releases
 * the section is serialised in more than one shape, so the parser accepts all
 * of them:
 *
 *   - block style with two-space indentation (classic DSH writer):
 *       refs:
 *         NAME: value
 *   - block style with four-space indentation;
 *   - flow/JSON style with a braced map and trailing commas, which is what
 *     DSH Desktop 0.2.2-rc.5 writes on Windows:
 *       refs:
 *         {
 *           NAME: value,
 *         }
 *
 * A full YAML parser is deliberately avoided: this module must stay
 * dependency-free and must not interpret anything except those scalar entries.
 * The `records:` section (which also contains secret material) is never parsed.
 *
 * @param {string} text file text.
 * @returns {Map<string, string>} ref name → secret.
 */
export function parseCredentialRefs(text) {
  const refs = new Map();
  let inside = false;
  for (const raw of text.split(/\r?\n/u)) {
    if (!inside) {
      if (/^\s*refs:\s*(?:\{\s*)?$/u.test(raw)) inside = true;
      continue;
    }
    if (/^\S/u.test(raw)) break;
    const trimmed = raw.trim();
    if (trimmed === '' || /^[{}],?$/u.test(trimmed)) continue;
    // Key may be bare, single-quoted or double-quoted (JSON-style flow map).
    const match = /^\s+(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([A-Za-z_][A-Za-z0-9_]*))\s*:\s*(.*)$/u.exec(raw);
    if (match === null) continue;
    const name = match[1] ?? match[2]?.replace(/''/gu, "'") ?? match[3];
    let value = match[4].trim();
    // A trailing comma belongs to the flow-map syntax, not to the secret.
    if (value.endsWith(',')) value = value.slice(0, -1).trim();
    if (value === '' || /^[[{]/u.test(value)) continue;
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      try {
        value = JSON.parse(value);
      } catch {
        value = value.slice(1, -1);
      }
    } else if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
      value = value.slice(1, -1).replace(/''/gu, "'");
    }
    if (name !== undefined && name !== '') refs.set(name, value);
  }
  return refs;
}

/**
 * Load every credential ref known to this DSH home.
 *
 * @returns {Promise<Map<string, string>>} ref name → secret.
 */
export async function loadCredentialRefs() {
  const path = join(dshHome(), '.credentials.yaml');
  if (!existsSync(path)) return new Map();
  return parseCredentialRefs(await readFile(path, 'utf8'));
}

/**
 * Load every saved database source across all projects.
 *
 * @returns {Promise<object[]>} sources with `projectId` attached.
 */
export async function loadSavedSources() {
  const root = join(dshHome(), 'ai-database-assistant', 'projects');
  if (!existsSync(root)) return [];
  const out = [];
  for (const entry of await readdir(root, {withFileTypes: true})) {
    if (!entry.isDirectory()) continue;
    const file = join(root, entry.name, 'sources.json');
    if (!existsSync(file)) continue;
    let parsed;
    try {
      parsed = JSON.parse(await readFile(file, 'utf8'));
    } catch {
      continue;
    }
    for (const source of parsed?.sources ?? []) {
      if (source?.kind !== 'database') continue;
      out.push({...source, projectId: entry.name});
    }
  }
  return out;
}

/**
 * Pick the newest saved source for a dialect.
 *
 * @param {object[]} sources saved sources.
 * @param {string} dialect dialect.
 * @returns {object|undefined} newest source.
 */
export function newestSource(sources, dialect) {
  const matches = sources
    .filter((source) => source.dialect === dialect && typeof source.passwordRef === 'string' && source.passwordRef !== '')
    .sort((left, right) => String(right.updatedAt ?? '').localeCompare(String(left.updatedAt ?? '')));
  return matches[0];
}

/**
 * Environment variable lookup.
 *
 * @param {string} name variable name.
 * @returns {string|undefined} trimmed value.
 */
function env(name) {
  const value = process.env[name];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/**
 * Build a connection object from environment overrides.
 *
 * @param {string} dialect dialect.
 * @param {string} prefix `MYSQL`/`PG`/`MSSQL`/`ORACLE`/`SQLITE`.
 * @returns {{connection: object, password: string}|null} target or null.
 */
function fromEnvironment(dialect, prefix) {
  const host = env(`DSH_TEST_${prefix}_HOST`);
  if (host === undefined) return null;
  const port = Number(env(`DSH_TEST_${prefix}_PORT`) ?? 0);
  const connection = {
    dialect,
    host,
    port: Number.isFinite(port) && port > 0 ? port : undefined,
    user: env(`DSH_TEST_${prefix}_USER`) ?? '',
    database: env(`DSH_TEST_${prefix}_DATABASE`) ?? '',
    driverMode: env(`DSH_TEST_${prefix}_DRIVER_MODE`) ?? 'native',
    ...(env(`DSH_TEST_${prefix}_TLS_MODE`) === undefined ? {} : {tlsMode: env(`DSH_TEST_${prefix}_TLS_MODE`)}),
    ...(env(`DSH_TEST_${prefix}_TLS_CA`) === undefined ? {} : {tlsCaPath: env(`DSH_TEST_${prefix}_TLS_CA`)}),
    ...(env(`DSH_TEST_${prefix}_TLS_CERT`) === undefined ? {} : {tlsCertPath: env(`DSH_TEST_${prefix}_TLS_CERT`)}),
    ...(env(`DSH_TEST_${prefix}_TLS_KEY`) === undefined ? {} : {tlsKeyPath: env(`DSH_TEST_${prefix}_TLS_KEY`)}),
  };
  if (dialect === 'oracle') {
    // The Windows acceptance matrix documents DSH_TEST_ORACLE_SERVICE; the
    // generic DATABASE variable is kept for backwards compatibility.
    const service = env('DSH_TEST_ORACLE_SERVICE');
    if (service !== undefined) {
      connection.database = service;
      connection.serviceName = service;
    } else if (connection.database !== '') {
      connection.serviceName = connection.database;
    }
    const sid = env('DSH_TEST_ORACLE_SID');
    if (sid !== undefined) connection.sid = sid;
    const connectString = env('DSH_TEST_ORACLE_CONNECT_STRING');
    if (connectString !== undefined) connection.oracleConnectString = connectString;
    const wallet = env('DSH_TEST_ORACLE_WALLET');
    if (wallet !== undefined) connection.oracleWalletPath = wallet;
  }
  applyConnectionOverrides(connection, prefix);
  return {
    connection,
    password: env(`DSH_TEST_${prefix}_PASSWORD`) ?? '',
    source: null,
  };
}

/**
 * Apply per-test overrides that are not part of the connection identity.
 *
 * The RDS SQL Server test instance presents a self-signed certificate, so the
 * documented `trustServerCertificate` switch must be settable without editing
 * the user's saved connection. TLS itself stays enabled (`encrypt: true`).
 *
 * @param {object} connection connection object to mutate.
 * @param {string} prefix `MYSQL`/`PG`/`MSSQL`/`ORACLE`.
 * @returns {void}
 */
function applyConnectionOverrides(connection, prefix) {
  const trust = env(`DSH_TEST_${prefix}_TRUST_SERVER_CERTIFICATE`);
  if (trust !== undefined) connection.trustServerCertificate = /^(?:1|true|yes|on)$/iu.test(trust);
  const client = env(`DSH_TEST_${prefix}_CLIENT`);
  if (client !== undefined) connection.command = client;
  if (connection.dialect === 'oracle') {
    const service = env('DSH_TEST_ORACLE_SERVICE');
    if (service !== undefined) {
      connection.database = service;
      connection.serviceName = service;
    }
  }
  // TLS mode can be overridden per run without editing the user's saved
  // connection (for example the Neon test database requires TLS while the
  // historical saved source recorded `disabled`).
  const tlsMode = env(`DSH_TEST_${prefix}_TLS_MODE`);
  if (tlsMode !== undefined) {
    if (connection.dialect === 'oracle') connection.oracleTlsMode = tlsMode;
    else connection.tlsMode = tlsMode;
  }
  const tlsCa = env(`DSH_TEST_${prefix}_TLS_CA`);
  if (tlsCa !== undefined) connection.tlsCaPath = tlsCa;
  const tlsCert = env(`DSH_TEST_${prefix}_TLS_CERT`);
  if (tlsCert !== undefined) connection.tlsCertPath = tlsCert;
  const tlsKey = env(`DSH_TEST_${prefix}_TLS_KEY`);
  if (tlsKey !== undefined) connection.tlsKeyPath = tlsKey;
}

/**
 * Build one target from a saved source plus its credential.
 *
 * @param {object} source saved source.
 * @param {Map<string, string>} refs credential refs.
 * @param {string} [driverMode] override driver mode.
 * @returns {{connection: object, password: string, source: object}} target.
 */
export function targetFromSource(source, refs, driverMode) {
  const password = source.passwordRef === undefined ? '' : (refs.get(source.passwordRef) ?? '');
  return {
    connection: {
      ...source,
      driverMode: driverMode ?? source.driverMode ?? 'cli',
    },
    password,
    source,
  };
}

/**
 * Resolve all five phase-7 targets.
 *
 * Saved sources are preferred (that is what the user authorised); environment
 * variables are a fallback for a release machine without DSH state.
 *
 * @param {{projectId?: string, driverMode?: string}} [options] options.
 * @returns {Promise<{mysql: object|null, postgres: object|null, sqlserver: object|null, oracle: object|null, sqlite: object|null, warnings: string[]}>} targets.
 */
export async function resolveTargets(options = {}) {
  const refs = await loadCredentialRefs();
  const sources = await loadSavedSources();
  const warnings = [];
  const pick = (dialect, prefix) => {
    const fromEnv = fromEnvironment(dialect, prefix);
    if (fromEnv !== null) return {...fromEnv, origin: 'environment'};
    const pool = options.projectId === undefined
      ? sources
      : sources.filter((source) => source.projectId === options.projectId);
    const source = newestSource(pool, dialect);
    if (source === undefined) {
      warnings.push(`${dialect}: 没有已保存的连接（也没有 DSH_TEST_${prefix}_* 环境变量）`);
      return null;
    }
    if (source.passwordRef !== undefined && !refs.has(source.passwordRef)) {
      warnings.push(`${dialect}: 凭据引用 ${source.passwordRef} 在 DSH 凭据库中不存在`);
      return null;
    }
    const built = targetFromSource(source, refs, options.driverMode);
    // Test-only non-identity overrides (for example the RDS SQL Server
    // self-signed certificate switch) can be supplied without editing the
    // user's saved connection.
    applyConnectionOverrides(built.connection, prefix);
    return {...built, origin: 'dsh-store'};
  };
  return {
    mysql: pick('mysql', 'MYSQL'),
    postgres: pick('postgres', 'PG'),
    sqlserver: pick('sqlserver', 'MSSQL'),
    oracle: pick('oracle', 'ORACLE'),
    sqlite: null,
    warnings,
  };
}

/**
 * Describe a target without leaking its secret.
 *
 * @param {object|null} target target.
 * @returns {string} description.
 */
export function describeTarget(target) {
  if (target === null) return '(未配置)';
  const c = target.connection;
  const where = c.host === undefined ? (c.file ?? '') : `${c.host}:${c.port ?? ''}`;
  return `${c.dialect} ${where} user=${c.user ?? ''} db=${c.database ?? ''} password=${target.password === '' ? 'EMPTY' : `len=${target.password.length}`} source=${target.origin ?? 'unknown'}`;
}

/**
 * Assert that a target's saved connection identity matches what the server reports.
 *
 * @param {object} target target.
 * @param {{user?: string, database?: string}} actual server-reported identity.
 * @returns {string[]} mismatches.
 */
export function identityMismatches(target, actual) {
  const problems = [];
  const expectedUser = String(target.connection.user ?? '').toLowerCase();
  const actualUser = String(actual.user ?? '').toLowerCase();
  if (expectedUser !== '' && actualUser !== '' && expectedUser !== actualUser) {
    problems.push(`连接用户不一致：保存=${expectedUser} 实际=${actualUser}`);
  }
  const expectedDb = String(target.connection.database ?? '').toLowerCase();
  const actualDb = String(actual.database ?? '').toLowerCase();
  if (expectedDb !== '' && actualDb !== '' && expectedDb !== actualDb) {
    problems.push(`数据库/Schema 不一致：保存=${expectedDb} 实际=${actualDb}`);
  }
  return problems;
}
