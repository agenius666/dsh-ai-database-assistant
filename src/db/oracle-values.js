/**
 * Exact Oracle DATE/TIMESTAMP text for the Thin driver.
 *
 * node-oracledb Thin decodes DATE/TIMESTAMP into a JavaScript `Date`; the
 * microseconds Oracle stores are already discarded in
 * `parseOracleDate()` (it divides the 32-bit fractional-second field down to
 * milliseconds). Requesting `VARCHAR` through `fetchTypeHandler` does not help:
 * the driver converts the same `Date` with `Date.prototype.toString()`, which
 * loses the fractional part and produces a locale-dependent string.
 *
 * This module installs one narrow, version-guarded reader that renders the
 * decoded TNS date bytes as the same text Oracle's NLS formats produce:
 *
 *   DATE                    YYYY-MM-DD HH24:MI:SS
 *   TIMESTAMP(n)            YYYY-MM-DD HH24:MI:SS.FF6
 *   TIMESTAMP(n) WITH TZ    YYYY-MM-DD HH24:MI:SS.FF6 +HH:MM
 *
 * It is the Oracle analogue of the verified tedious DECIMAL/MONEY reader: only
 * the decode function is replaced, and only for the pinned driver version. If
 * the internal module cannot be loaded the adapter keeps the default behaviour
 * (millisecond `Date` formatting) instead of failing.
 *
 * @module src/db/oracle-values
 */
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';

/** The only oracledb version whose private buffer shape was verified. */
export const VERIFIED_ORACLEDB_VERSION = '26.0.0';

/** TNS timestamp with time zone type bytes carry the offset after the fraction. */
const TZ_BYTES = 13;
/** TNS timestamp (with fraction) payload length. */
const TIMESTAMP_BYTES = 11;

let installed = false;

/**
 * Format one TNS date/timestamp payload as exact text.
 *
 * Byte layout (Oracle Net): century, year, month, day, hour+1, minute+1,
 * second+1, then (for TIMESTAMP) a 32-bit big-endian nanosecond fraction, then
 * (for TIMESTAMP WITH TIME ZONE) hour+20 and minute+60.
 *
 * @param {Buffer} buffer payload.
 * @returns {string} text.
 */
export function formatOracleDateBytes(buffer) {
  const pad = (value, width = 2) => String(value).padStart(width, '0');
  const year = (buffer[0] - 100) * 100 + buffer[1] - 100;
  const month = buffer[2];
  const day = buffer[3];
  const hour = buffer[4] - 1;
  const minute = buffer[5] - 1;
  const second = buffer[6] - 1;
  const date = `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;
  const time = `${pad(hour)}:${pad(minute)}:${pad(second)}`;
  let fraction = '';
  if (buffer.length >= TIMESTAMP_BYTES) {
    // Oracle stores fractional seconds in nanoseconds; the text form keeps six
    // digits (microseconds) exactly like NLS_TIMESTAMP_FORMAT ...FF6.
    const nanoseconds = buffer.readUInt32BE(7);
    fraction = `.${String(Math.floor(nanoseconds / 1000)).padStart(6, '0')}`;
  }
  if (buffer.length >= TZ_BYTES) {
    // Oracle sends TIMESTAMP WITH TIME ZONE as the UTC wall clock plus the
    // original offset. The plugin renders the value the way SQL*Plus does:
    // local wall clock + the stored offset (10:52:39.123456 +08:00), not the
    // UTC components with an unrelated suffix.
    const tzHour = buffer[11] - 20;
    const tzMinuteRaw = buffer[12] - 60;
    const numericOffset = Math.abs(tzHour) <= 14 && Math.abs(tzMinuteRaw) <= 59
      && !(Math.abs(tzHour) === 14 && tzMinuteRaw !== 0);
    if (numericOffset) {
      const negative = tzHour < 0 || (tzHour === 0 && tzMinuteRaw < 0);
      const totalMinutes = Math.abs(tzHour) * 60 + Math.abs(tzMinuteRaw);
      const sign = negative ? '-' : '+';
      const offset = `${sign}${pad(Math.floor(totalMinutes / 60))}:${pad(totalMinutes % 60)}`;
      const wall = new Date(Date.UTC(year, month - 1, day, hour, minute, second) + (negative ? -totalMinutes : totalMinutes) * 60_000);
      const wallDate = `${String(wall.getUTCFullYear()).padStart(4, '0')}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}`;
      const wallTime = `${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}:${pad(wall.getUTCSeconds())}`;
      return `${wallDate} ${wallTime}${fraction} ${offset}`;
    }
    // Named time zone region: the payload carries a region id, not an offset.
    // The previous driver behaviour rendered the UTC instant in the process
    // local time zone; keep that (no regression) instead of inventing an offset.
    const instant = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    const localOffset = -instant.getTimezoneOffset();
    const localSign = localOffset < 0 ? '-' : '+';
    const localAbs = Math.abs(localOffset);
    const localOffsetText = `${localSign}${pad(Math.floor(localAbs / 60))}:${pad(localAbs % 60)}`;
    const localDate = `${String(instant.getFullYear()).padStart(4, '0')}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())}`;
    const localTime = `${pad(instant.getHours())}:${pad(instant.getMinutes())}:${pad(instant.getSeconds())}`;
    return `${localDate} ${localTime}${fraction} ${localOffsetText}`;
  }
  return `${date} ${time}${fraction}`;
}

/**
 * Install the exact date reader once.
 *
 * @returns {boolean} true when the patch is active.
 */
export function installExactOracleDateReader() {
  if (installed) return true;
  const require = createRequire(import.meta.url);
  let manifest;
  try {
    manifest = require('oracledb/package.json');
  } catch {
    return false;
  }
  if (manifest.version !== VERIFIED_ORACLEDB_VERSION) return false;
  let bufferModule;
  try {
    const packageDir = dirname(require.resolve('oracledb/package.json'));
    bufferModule = require(join(packageDir, 'lib/impl/datahandlers/buffer.js'));
  } catch {
    return false;
  }
  const prototype = bufferModule?.BaseBuffer?.prototype;
  if (prototype === undefined || typeof prototype.parseOracleDate !== 'function') return false;
  prototype.parseOracleDate = function parseOracleDateExact(buffer) {
    if (buffer === null || buffer === undefined) return null;
    return formatOracleDateBytes(buffer);
  };
  installed = true;
  return true;
}

/**
 * Whether the exact reader is active (diagnostics/tests).
 *
 * @returns {boolean} true when installed.
 */
export function exactOracleDateReaderInstalled() {
  return installed;
}
