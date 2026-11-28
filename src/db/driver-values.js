/**
 * Value serialisation shared by every native driver.
 *
 * The plugin's row model is deliberately narrow: a row is an ordered list of
 * `string | null` cells, exactly like the CLI parsers produce. Keeping that
 * contract for native drivers is what lets the AI query path, dataset engine,
 * snapshots, and exporters stay unchanged while the transport changes.
 *
 * Precision rules:
 *   * DECIMAL/NUMERIC/NUMBER must arrive as text. Drivers are configured to
 *     return strings, and `toCellText` never routes a decimal through Number.
 *   * BIGINT/INTEGER beyond 2^53 must arrive as text (mysql2 bigNumberStrings,
 *     pg int8 text parser, oracledb fetchAsString, SQLite setReadBigInts).
 *   * DATE/DATETIME/TIMESTAMP must not pass through a JS Date. Drivers are
 *     configured with dateStrings / raw text parsers / fetchAsString; the Date
 *     fallback below is only a last resort and preserves local wall-clock.
 *   * Binary values are rendered as lower-case hex, matching the verified SQL
 *     Server TDS reader. NULL stays NULL; an empty string stays ''.
 *
 * @module src/db/driver-values
 */
import {redactText} from '../core/redact.js';

/** MySQL `BIT` column type. */
const MYSQL_BIT = 16;
/** MySQL `BINARY_FLAG` in the column-definition flags. */
const MYSQL_BINARY_FLAG = 128;
/** MySQL BLOB/GEOMETRY type range. */
const MYSQL_BLOB_MIN = 249;
const MYSQL_BLOB_MAX = 255;
/** PostgreSQL `bytea` OID. */
const PG_BYTEA = 17;
/** PostgreSQL `bool` OID. */
const PG_BOOL = 16;

/**
 * Format a JS Date as local wall-clock text (no timezone conversion).
 *
 * @param {Date} value date.
 * @returns {string} `YYYY-MM-DD HH:mm:ss.SSS`.
 */
export function formatTemporal(value) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return String(value);
  const pad = (number, width = 2) => String(number).padStart(width, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} `
    + `${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}.${pad(value.getMilliseconds(), 3)}`;
}

/**
 * Render a MySQL BIT payload as an unsigned decimal string.
 *
 * The CLI's XML mode writes the raw bytes, which are control characters and
 * cannot be represented safely in JSON/CSV; a decimal string is the same value
 * and matches how SQL Server BIT is rendered (`1`/`0`).
 *
 * @param {Buffer|Uint8Array} value bit payload (big-endian).
 * @returns {string} decimal text.
 */
export function bitBufferText(value) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value);
  let number = 0n;
  for (const byte of buffer) number = (number << 8n) | BigInt(byte);
  return number.toString();
}

/**
 * Render a PostgreSQL array as the standard array literal text.
 *
 * pg parses many array OIDs into JS arrays; the plugin's row model needs text.
 * The literal follows PostgreSQL's own output format so a phase-2 comparison
 * against psql CSV sees the same value.
 *
 * @param {unknown[]} values array values.
 * @returns {string} array literal.
 */
export function pgArrayText(values) {
  const element = (value) => {
    if (value === null || value === undefined) return 'NULL';
    if (Array.isArray(value)) return pgArrayText(value);
    if (typeof value === 'boolean') return value ? 't' : 'f';
    const text = typeof value === 'string' ? value : toCellText(value);
    if (text === '' || /[{},"\\\s]/.test(text) || text.toUpperCase() === 'NULL') {
      return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    }
    return text;
  };
  return `{${values.map(element).join(',')}}`;
}

/**
 * Convert one driver value into the plugin's `string | null` cell model.
 *
 * @param {unknown} value driver value.
 * @returns {string|null} cell text.
 * @throws {Error} on a non-finite number (silently exporting `Infinity` would
 *   misrepresent the database value).
 */
export function toCellText(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('数据库返回了非有限数值，拒绝导出。');
    return Object.is(value, -0) ? '0' : String(value);
  }
  if (Buffer.isBuffer(value)) return value.toString('hex');
  if (value instanceof Uint8Array) return Buffer.from(value).toString('hex');
  if (value instanceof Date) return formatTemporal(value);
  if (Array.isArray(value)) return pgArrayText(value);
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value, (_key, nested) => (typeof nested === 'bigint' ? nested.toString() : nested));
    } catch {
      return String(value);
    }
  }
  return String(value);
}

/**
 * Convert one mysql2 cell.
 *
 * mysql2 is configured with `dateStrings`, `supportBigNumbers`,
 * `bigNumberStrings`, `decimalNumbers: false`, and `jsonStrings`, so the only
 * remaining special cases are BIT and binary payloads.
 *
 * @param {unknown} value cell value.
 * @param {{columnType?: number, type?: number, flags?: number}|undefined} field column metadata.
 * @returns {string|null} cell text.
 */
export function mysqlCell(value, field) {
  if (value === null || value === undefined) return null;
  const type = Number(field?.columnType ?? field?.type ?? -1);
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    if (type === MYSQL_BIT) return bitBufferText(value);
    const flags = Number(field?.flags ?? 0);
    if ((flags & MYSQL_BINARY_FLAG) !== 0 || (type >= MYSQL_BLOB_MIN && type <= MYSQL_BLOB_MAX)) {
      return Buffer.from(value).toString('hex');
    }
    // A driver that returns a Buffer for a non-binary column still has bytes;
    // hex is lossless and never invents a text encoding.
    return Buffer.from(value).toString('hex');
  }
  return toCellText(value);
}

/**
 * Convert one pg cell.
 *
 * @param {unknown} value cell value.
 * @param {{dataTypeID?: number}|undefined} field field metadata.
 * @returns {string|null} cell text.
 */
export function pgCell(value, field) {
  if (value === null || value === undefined) return null;
  const oid = Number(field?.dataTypeID ?? -1);
  if (oid === PG_BYTEA && (Buffer.isBuffer(value) || value instanceof Uint8Array)) {
    // psql CSV prints bytea as \x<hex>; keep that representation so a phase-2
    // switch does not change an exported PostgreSQL value.
    return `\\x${Buffer.from(value).toString('hex')}`;
  }
  if (oid === PG_BOOL && typeof value === 'boolean') return value ? 't' : 'f';
  return toCellText(value);
}

/**
 * Convert one node-oracledb cell.
 *
 * NUMBER/DATE/TIMESTAMP/CLOB columns are fetched as strings by the adapter;
 * BLOB/RAW arrive as Buffers and are hex-encoded.
 *
 * @param {unknown} value cell value.
 * @returns {string|null} cell text.
 */
export function oracleCell(value) {
  if (value === null || value === undefined) return null;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return Buffer.from(value).toString('hex');
  return toCellText(value);
}

/**
 * Convert one node:sqlite cell.
 *
 * SQLite has no DECIMAL type: NUMERIC affinity stores an integer or real, so
 * the database itself determines precision. INTEGER values are read as BigInt
 * by the adapter, which keeps 64-bit ids exact.
 *
 * @param {unknown} value cell value.
 * @returns {string|null} cell text.
 */
export function sqliteCell(value) {
  return toCellText(value);
}

/**
 * Byte size of one serialised row, matching the SQL Server reader's accounting.
 *
 * @param {string[]} columns column names.
 * @param {(string|null)[]} values cell values.
 * @returns {number} UTF-8 bytes.
 */
export function rowBytes(columns, values) {
  let total = 0;
  for (let index = 0; index < columns.length; index += 1) {
    total += Buffer.byteLength(columns[index], 'utf8');
    const value = values[index];
    if (value !== null && value !== undefined) total += Buffer.byteLength(value, 'utf8');
  }
  return total;
}

/**
 * Bounded row accumulator shared by native adapters.
 *
 * Memory is bounded by `maxRows` and `maxBytes`; the accumulator refuses the
 * row that would cross either ceiling and reports which ceiling was hit, so a
 * caller never presents a cut result as complete.
 */
export class BoundedRows {
  /** @type {string[]} */
  columns = [];
  /** @type {(string|null)[][]} */
  rows = [];
  /** @type {number} */
  #bytes = 0;
  /** @type {number} */
  #maxRows;
  /** @type {number} */
  #maxBytes;
  /** @type {boolean} */
  rowLimitExceeded = false;
  /** @type {boolean} */
  byteLimitExceeded = false;

  /**
   * @param {{maxRows: number, maxBytes: number}} limits ceilings.
   */
  constructor(limits) {
    this.#maxRows = Math.max(1, Number(limits.maxRows) || 1);
    this.#maxBytes = Math.max(1, Number(limits.maxBytes) || 1);
  }

  /** @returns {boolean} whether a ceiling was reached. */
  get truncated() {
    return this.rowLimitExceeded || this.byteLimitExceeded;
  }

  /** @returns {number} stored byte count. */
  get bytes() {
    return this.#bytes;
  }

  /**
   * Set the column list once, preserving the driver's order and names.
   *
   * @param {string[]} columns column names.
   * @returns {void}
   */
  setColumns(columns) {
    this.columns = columns;
  }

  /**
   * Try to append one row.
   *
   * @param {(string|null)[]} values cell values in column order.
   * @returns {'added'|'row-limit'|'byte-limit'} outcome.
   */
  push(values) {
    if (this.rows.length >= this.#maxRows) {
      this.rowLimitExceeded = true;
      return 'row-limit';
    }
    const bytes = rowBytes(this.columns, values);
    if (this.#bytes + bytes > this.#maxBytes) {
      this.byteLimitExceeded = true;
      return 'byte-limit';
    }
    this.#bytes += bytes;
    this.rows.push(values);
    return 'added';
  }

  /**
   * Convert the stored rows to the plugin's object rows.
   *
   * @returns {Record<string, string|null>[]} object rows.
   */
  toObjectRows() {
    return this.rows.map((values) => {
      const row = {};
      this.columns.forEach((column, index) => {
        row[column] = values[index] === undefined ? null : values[index];
      });
      return row;
    });
  }
}

/**
 * Bound and redact a driver error message.
 *
 * @param {unknown} error driver error.
 * @param {string[]} [secrets] resolved secrets to scrub.
 * @returns {string} safe message.
 */
export function driverErrorText(error, secrets = []) {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const cleaned = redactText(raw, secrets);
  return cleaned
    .replace(/(password|pwd|passwd)(\s*[=:]\s*)([^\s)]+)/gi, '$1$2***')
    .slice(0, 2000);
}

/**
 * Make duplicate column names unique in a stable way.
 *
 * Mirrors `dedupeColumns` in dialects.js; duplicated here so native adapters do
 * not import the CLI dialect table just for one helper.
 *
 * @param {string[]} columns raw names.
 * @returns {string[]} unique names.
 */
export function uniqueColumns(columns) {
  const used = new Set();
  return columns.map((raw, index) => {
    const column = raw === undefined || raw === null || raw === '' ? `column_${index + 1}` : String(raw);
    if (!used.has(column)) {
      used.add(column);
      return column;
    }
    let suffix = 2;
    while (used.has(`${column}_${suffix}`)) suffix += 1;
    const unique = `${column}_${suffix}`;
    used.add(unique);
    return unique;
  });
}
