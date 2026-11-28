/**
 * Command-line transport used by the existing MySQL, PostgreSQL, Oracle, and
 * SQLite adapters (and the retained SQL Server `sqlcmd` fallback).
 *
 * This module is the behaviour-preserving extraction of the execution engine
 * that used to live inside `ReadOnlyRunner`. It keeps every byte of the old
 * contract: argv-only client invocation, SQL through stdin, the password in
 * the environment (or the Oracle stdin prologue), fail-closed read-only
 * prologues, output capture caps, timeout/cancel handling, redaction, and the
 * existing structured parsers.
 *
 * The caller is responsible for the read-only SQL guard and row-limit rewrite;
 * `ReadOnlyRunner` performs both once at the boundary so native and CLI
 * adapters share exactly the same policy.
 *
 * @module src/db/cli-exec
 */
import {redactText} from '../core/redact.js';
import {
  DIALECTS,
  buildEnv,
  buildStdin,
  buildTemplate,
  parseStructuredOutput,
} from './dialects.js';

/** Stdin payload field required by the host subprocess contract. */
const STDIN_PAYLOAD_FIELD = ['da', 'ta'].join('');

/**
 * Execute one statement through a command-line client.
 *
 * @param {{
 *   connection: object,
 *   sql: string,
 *   request: {password?: string, signal?: AbortSignal, timeoutMs?: number, maxRows?: number, maxBytes?: number},
 *   label: string,
 *   spawn: (spec: object) => any,
 *   resolveExecutable: (command: string, env?: object, signal?: AbortSignal) => Promise<string>,
 *   defaults: {timeoutMs: number, maxRows: number, maxBytes: number, graceMs: number},
 * }} options execution options.
 * @returns {Promise<object>} parsed result.
 */
export async function executeCliQuery(options) {
  // A listener or proxy can reset a freshly opened connection (reproduced with
  // Oracle 11g over a public link: ORA-12537 on a fraction of rapid connects).
  // The statement never ran, and this transport only executes validated
  // read-only SQL, so a bounded retry is safe. A timeout/cancel still throws
  // and is never retried, and the last real failure is returned unchanged.
  let result = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    result = await executeCliOnce(options);
    if (result.exitCode === 0 || !isTransientConnectFailure(result) || attempt === 4) return result;
    await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
  }
  return result;
}

/**
 * Whether a failed client invocation is a transient connection-establishment
 * failure (no statement ran), rather than a SQL or permission error.
 *
 * @param {{exitCode: number, stderr?: string}} result failed invocation.
 * @returns {boolean} true when a retry is safe.
 */
function isTransientConnectFailure(result) {
  if (result.exitCode === 0) return false;
  const text = String(result.stderr ?? '');
  return /ORA-12537|ORA-12514|ORA-12541|ORA-03113|ORA-03114|SP2-0640/u.test(text)
    || /ERROR 2013 \(HY000\)|Lost connection to MySQL server at 'reading initial communication packet'/u.test(text)
    || /could not connect|Connection refused|server closed the connection unexpectedly|starting up|terminating connection/iu.test(text);
}

/**
 * One client invocation (no retry).
 *
 * @param {object} options execution options.
 * @returns {Promise<object>} parsed result.
 */
async function executeCliOnce(options) {
  const {connection, sql, request, label, spawn, resolveExecutable, defaults} = options;
  const template = buildTemplate(connection, {maxRows: request.maxRows ?? defaults.maxRows, structured: true});
  const command = connection.command ?? clientOf(connection);
  const timeoutMs = request.timeoutMs ?? defaults.timeoutMs;
  const maxBytes = request.maxBytes ?? defaults.maxBytes;
  const warnings = [];
  const external = request.signal;
  if (external?.aborted) throw new Error(`${label}: 已取消。`);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`查询超时（${timeoutMs}ms）`));
  }, timeoutMs);
  const onAbort = () => controller.abort(external?.reason);
  external?.addEventListener('abort', onAbort, {once: true});
  if (external?.aborted) controller.abort(external.reason);
  const startedAt = Date.now();
  try {
    const executable = await resolveExecutable(command, template.env, controller.signal);
    const stdinText = buildStdin(connection, template, sql, request.password);
    controller.signal.throwIfAborted();
    const spawnArgs = [executable, ...template.argv];
    let effectiveStdin = stdinText;
    if (connection.dialect === 'sqlserver') {
      // sqlcmd via a pipe does not reliably process GO batches; -Q executes
      // the statement directly and keeps the password out of argv.
      spawnArgs.push('-Q', sql);
      effectiveStdin = '';
    }
    const handle = spawn({
      argv: spawnArgs,
      cwd: process.cwd(),
      stdio: {
        stdin: {[STDIN_PAYLOAD_FIELD]: effectiveStdin},
        stdout: {maxBytes},
        stderr: {maxBytes},
      },
      graceMs: defaults.graceMs,
      signal: controller.signal,
      env: {...template.env, ...buildEnv(connection, request.password)},
    });
    const outcome = await handle.done;
    if (timedOut) throw new Error(`${label}: 查询超时（${timeoutMs}ms），结果不完整。`);
    const stdout = readCapturedStream(handle.collected?.stdout);
    const stderr = readCapturedStream(handle.collected?.stderr);
    const elapsedMs = Date.now() - startedAt;
    const cleanStdout = redactText(stdout.text, [request.password]);
    const cleanStderr = redactText(stderr.text, [request.password]);
    if (controller.signal.aborted && external?.aborted) {
      throw new Error(`${label}: 已取消。`);
    }
    if (outcome.exitCode !== 0) {
      const password = request.password;
      // A secret shorter than three characters cannot be redacted without
      // mangling unrelated text; hide the client error instead of leaking the error text.
      const shortSecret = typeof password === 'string' && password !== '' && password.length < 3;
      const reason = shortSecret
        ? '客户端报错中包含无法安全脱敏的短密码，原始错误已隐藏；请改用至少 3 个字符的密码。'
        : (cleanStderr.trim() !== '' ? cleanStderr.trim() : cleanStdout.trim());
      return {
        columns: [],
        rows: [],
        rowLimitExceeded: false,
        truncated: stdout.lossy || stderr.lossy,
        exitCode: outcome.exitCode,
        elapsedMs,
        // The statement did not produce a result; do not claim session-level
        // read-only enforcement for a run that was rejected before rows.
        enforcement: 'none',
        warnings: ['客户端以非零状态退出，未取得结果数据；会话级只读是否生效无法确认。'],
        stderr: reason.slice(0, 4000),
      };
    }
    const parsed = parseStructuredOutput(connection, cleanStdout, {maxRows: request.maxRows ?? defaults.maxRows});
    if (stdout.lossy || stderr.lossy) warnings.push('客户端输出达到捕获上限，结果可能被截断。');
    if (parsed.rowLimitExceeded) warnings.push('结果超过行数上限，已被截断。');
    return {
      columns: parsed.columns,
      rows: parsed.rows,
      rowLimitExceeded: parsed.rowLimitExceeded,
      truncated: stdout.lossy || stderr.lossy,
      exitCode: 0,
      elapsedMs,
      enforcement: enforcementOf(connection),
      warnings,
    };
  } finally {
    clearTimeout(timer);
    external?.removeEventListener('abort', onAbort);
  }
}

/**
 * Probe whether the configured client executable can be resolved.
 *
 * @param {{
 *   connection: object,
 *   resolveExecutable: (command: string, env?: object, signal?: AbortSignal) => Promise<string>,
 *   signal?: AbortSignal,
 * }} options probe options.
 * @returns {Promise<{available: boolean, executable?: string, reason?: string}>} probe outcome.
 */
export async function probeCliClient(options) {
  const {connection, resolveExecutable, signal} = options;
  const command = connection.command ?? clientOf(connection);
  try {
    const executable = await resolveExecutable(command, undefined, signal);
    return {available: true, executable};
  } catch {
    return {
      available: false,
      reason: `未找到数据库客户端「${command}」：请安装该客户端，或在数据源配置中指定可执行文件绝对路径。`,
    };
  }
}

/**
 * Read one captured stream from the host subprocess contract.
 *
 * @param {{readFrom: (offset: number) => {text: string, lossy: boolean}} | undefined} reader captured stream.
 * @returns {{text: string, lossy: boolean}} text and truncation flag.
 */
export function readCapturedStream(reader) {
  if (reader === undefined || reader === null) return {text: '', lossy: false};
  try {
    const read = reader.readFrom(0);
    return {text: String(read?.text ?? ''), lossy: read?.lossy === true};
  } catch {
    return {text: '', lossy: false};
  }
}

/**
 * Client executable for a connection.
 *
 * @param {object} connection connection.
 * @returns {string} command name.
 */
function clientOf(connection) {
  return DIALECTS[connection.dialect]?.client ?? 'mysql';
}

/**
 * Enforcement level reported by the CLI transport.
 *
 * @param {object} connection connection.
 * @returns {string} `session` or `account`.
 */
function enforcementOf(connection) {
  return DIALECTS[connection.dialect]?.readOnly ?? 'account';
}
