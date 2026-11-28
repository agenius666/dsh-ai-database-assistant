/**
 * Shared TLS safety levels for native database drivers.
 *
 * These are application-level semantics, not libpq/mysql CLI `ssl-mode`
 * strings. Each adapter maps them to its own driver's TLS options.
 *
 * @module src/db/tls-modes
 */

/** Supported TLS modes, ordered from least to most strict. */
export const TLS_MODES = Object.freeze(['disabled', 'required', 'verify-ca', 'verify-identity']);

/**
 * Normalise an optional stored/UI TLS mode.
 *
 * @param {unknown} value candidate.
 * @returns {'disabled'|'required'|'verify-ca'|'verify-identity'} effective mode.
 * @throws {Error} on an unknown value.
 */
export function normalizeTlsMode(value) {
  if (value === undefined || value === null || value === '') return 'disabled';
  if (!TLS_MODES.includes(value)) {
    throw new Error(`未知的 TLS 模式：${String(value)}。可选值：${TLS_MODES.join(', ')}。`);
  }
  return value;
}

/**
 * Human-readable security description for diagnostics/UI.
 *
 * @param {unknown} value mode.
 * @param {string} [label] database label.
 * @returns {string} description.
 */
export function describeTlsMode(value, label = '数据库') {
  switch (normalizeTlsMode(value)) {
    case 'required':
      return `${label} TLS 加密，但不验证服务端证书（不推荐用于不可信网络）`;
    case 'verify-ca':
      return `${label} TLS 加密并验证证书链，但不校验证书主机名`;
    case 'verify-identity':
      return `${label} TLS 加密并验证证书链与主机名（推荐）`;
    default:
      return `${label} 不使用 TLS（保持现有明文连接行为）`;
  }
}


/** Oracle Thin TCPS modes. */
export const ORACLE_TLS_MODES = Object.freeze(['disabled', 'required', 'verify-dn']);

/**
 * Normalise an Oracle TLS mode.
 *
 * @param {unknown} value candidate.
 * @returns {'disabled'|'required'|'verify-dn'} effective mode.
 * @throws {Error} on unknown values.
 */
export function normalizeOracleTlsMode(value) {
  if (value === undefined || value === null || value === '') return 'disabled';
  if (!ORACLE_TLS_MODES.includes(value)) {
    throw new Error(`未知的 Oracle TLS 模式：${String(value)}。可选值：${ORACLE_TLS_MODES.join(', ')}。`);
  }
  return value;
}
