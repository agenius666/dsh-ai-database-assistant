/**
 * SQLite reader child process.
 *
 * `node:sqlite` is synchronous: a long statement cannot be interrupted from
 * the thread executing it, and `worker.terminate()` only waits for the native
 * call to yield. A child process is used instead so the Host can terminate the
 * whole process with SIGKILL on timeout or cancellation, guaranteeing that the
 * query and its file handle stop.
 *
 * The child receives only a file path, already-validated SQL, and ceilings over
 * the IPC channel. It re-applies file-level read-only mode, a write-denying
 * authorizer, and `query_only`, then streams row batches to the parent. It never
 * sees a credential.
 *
 * @module src/db/workers/sqlite-reader
 */
import {DatabaseSync, constants} from 'node:sqlite';

import {rowBytes, sqliteCell, uniqueColumns} from '../driver-values.js';

/** SQLite authorizer actions that mutate the database or attach another one. */
const WRITE_ACTIONS = new Set([
  constants.SQLITE_INSERT,
  constants.SQLITE_UPDATE,
  constants.SQLITE_DELETE,
  constants.SQLITE_CREATE_INDEX,
  constants.SQLITE_CREATE_TABLE,
  constants.SQLITE_CREATE_TEMP_INDEX,
  constants.SQLITE_CREATE_TEMP_TABLE,
  constants.SQLITE_CREATE_TEMP_TRIGGER,
  constants.SQLITE_CREATE_TEMP_VIEW,
  constants.SQLITE_CREATE_TEMP_TRIGGER,
  constants.SQLITE_CREATE_VTABLE,
  constants.SQLITE_CREATE_TRIGGER,
  constants.SQLITE_CREATE_VIEW,
  constants.SQLITE_DROP_INDEX,
  constants.SQLITE_DROP_TABLE,
  constants.SQLITE_DROP_TEMP_INDEX,
  constants.SQLITE_DROP_TEMP_TABLE,
  constants.SQLITE_DROP_TEMP_TRIGGER,
  constants.SQLITE_DROP_TEMP_VIEW,
  constants.SQLITE_DROP_TRIGGER,
  constants.SQLITE_DROP_VIEW,
  constants.SQLITE_DROP_VTABLE,
  constants.SQLITE_ALTER_TABLE,
  constants.SQLITE_REINDEX,
  constants.SQLITE_ANALYZE,
  constants.SQLITE_ATTACH,
  constants.SQLITE_DETACH,
].filter((value) => value !== undefined));

/** @type {DatabaseSync|null} */
let database = null;

/**
 * Send one message to the parent, ignoring a closed channel.
 *
 * @param {object} message message.
 * @param {(error?: Error|null) => void} [callback] delivery callback.
 * @returns {void}
 */
function post(message, callback) {
  try {
    if (typeof process.send !== 'function') {
      callback?.(new Error('IPC channel is closed'));
      return;
    }
    process.send(message, callback);
  } catch (error) {
    callback?.(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Read one SQLite result and stream it to the parent.
 *
 * @param {{file: string, sql: string, maxRows: number, maxBytes: number, batchSize: number}} config query config.
 * @returns {{truncated: boolean, byteTruncated: boolean}} outcome.
 */
function run(config) {
  const maxRows = Math.max(1, Number(config.maxRows) || 1);
  const maxBytes = Math.max(1, Number(config.maxBytes) || 8 * 1024 * 1024);
  const batchSize = Math.max(1, Number(config.batchSize) || 500);
  database = new DatabaseSync(String(config.file ?? ''), {readOnly: true});
  database.exec('PRAGMA query_only = ON');
  if (typeof database.enableDefensive === 'function') database.enableDefensive(true);
  if (typeof database.enableLoadExtension === 'function') database.enableLoadExtension(false);
  if (typeof database.setAuthorizer === 'function') {
    database.setAuthorizer((action) => (WRITE_ACTIONS.has(action) ? constants.SQLITE_DENY : constants.SQLITE_OK));
  }
  const statement = database.prepare(String(config.sql ?? ''));
  statement.setReturnArrays(true);
  statement.setReadBigInts(true);
  const columns = uniqueColumns(statement.columns().map((column) => column.name));
  post({type: 'fields', columns});
  let sent = 0;
  let bytes = 0;
  let truncated = false;
  let byteTruncated = false;
  let batch = [];
  for (const values of statement.iterate()) {
    if (sent >= maxRows) {
      truncated = true;
      break;
    }
    const row = values.map((value) => sqliteCell(value));
    const size = rowBytes(columns, row);
    if (bytes + size > maxBytes) {
      byteTruncated = true;
      break;
    }
    bytes += size;
    batch.push(row);
    sent += 1;
    if (batch.length >= batchSize) {
      post({type: 'rows', rows: batch});
      batch = [];
    }
  }
  if (batch.length > 0) post({type: 'rows', rows: batch});
  return {truncated, byteTruncated};
}

process.on('message', (message) => {
  if (message?.type !== 'start') return;
  try {
    const outcome = run(message);
    try { database?.close(); } catch { /* already closed */ }
    // Wait until the final IPC message is flushed before exiting; calling
    // process.exit() immediately can drop the last batch or the truncation flag.
    post({type: 'done', truncated: outcome.truncated, byteTruncated: outcome.byteTruncated}, () => process.exit(0));
  } catch (error) {
    try { database?.close(); } catch { /* already closed */ }
    post({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
      code: error?.code ?? null,
    }, () => process.exit(1));
  }
});

// If the parent disappears, do not keep a database handle alive.
process.on('disconnect', () => {
  try { database?.close(); } catch { /* already closed */ }
  process.exit(0);
});
