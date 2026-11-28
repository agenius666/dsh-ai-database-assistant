/**
 * Native-driver authorization policy.
 *
 * SQLite native is a public per-connection choice. The other native drivers are
 * gated by dialect so a product roll-out stays explicit and an administrator can
 * still disable one dialect without affecting the others.
 *
 * Phase 12 opens the last of them: the Oracle Thin adapter has passed release
 * acceptance (Oracle 26ai TCP/TCPS, Oracle 11.2 rejected with NJS-138 while the
 * SQL*Plus compatibility path stays available), so `oracle` now defaults to
 * `true` like MySQL and PostgreSQL. Opening the product gate does NOT weaken the
 * runtime checks: the service still verifies the real node-oracledb Thin
 * capability and the adapter still refuses an unusable runtime. An explicit
 * `false` from a user or administrator keeps that dialect disabled.
 *
 * Backward-compatible config shapes:
 *   * `false` / `undefined`: all gated native drivers disabled (legacy shape).
 *   * `true`: all gated native drivers enabled (legacy internal-test shape).
 *   * `{mysql, postgres, oracle}`: per-dialect booleans.
 *
 * @module src/db/driver-policy
 */

/** Dialects whose native adapter is behind an authorization gate. */
export const GATED_NATIVE_DIALECTS = Object.freeze(['mysql', 'postgres', 'oracle']);

/**
 * Product default: every native adapter that passed release acceptance is open.
 * MySQL (phase 3), PostgreSQL (phase 4) and Oracle (phase 12) are all public.
 */
export const DEFAULT_NATIVE_DRIVERS = Object.freeze({
  mysql: true,
  postgres: true,
  oracle: true,
});

/**
 * Normalise a native-driver policy.
 *
 * @param {unknown} value boolean, object, or undefined.
 * @returns {{mysql: boolean, postgres: boolean, oracle: boolean}} normalized policy.
 */
export function normalizeNativeDrivers(value) {
  if (value === true) return {mysql: true, postgres: true, oracle: true};
  if (value === false || value === undefined || value === null) {
    return {mysql: false, postgres: false, oracle: false};
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return {mysql: false, postgres: false, oracle: false};
  }
  return {
    mysql: value.mysql === true,
    postgres: value.postgres === true,
    oracle: value.oracle === true,
  };
}

/**
 * Whether native mode is authorized for one dialect.
 *
 * SQLite and SQL Server are not in this gate: SQLite native is a public
 * connection choice, and SQL Server has always used native tedious.
 *
 * @param {unknown} value policy config.
 * @param {string} dialect dialect.
 * @returns {boolean} authorized.
 */
export function nativeDriverAllowed(value, dialect) {
  if (dialect === 'sqlite' || dialect === 'sqlserver') return true;
  const policy = normalizeNativeDrivers(value);
  return policy[dialect] === true;
}

/**
 * Human-readable policy summary for diagnostics/tests.
 *
 * @param {unknown} value policy config.
 * @returns {string} summary.
 */
export function describeNativePolicy(value) {
  const policy = normalizeNativeDrivers(value);
  return GATED_NATIVE_DIALECTS.map((dialect) => `${dialect}=${policy[dialect] ? 'on' : 'off'}`).join(', ');
}
