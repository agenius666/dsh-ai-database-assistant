/**
 * Cross-platform helpers used only by the public regression suite.
 *
 * @module test/helpers/cli
 */
import {accessSync, constants, existsSync, statSync} from 'node:fs';
import {delimiter, join} from 'node:path';

/**
 * Resolve the MySQL command-line client, with explicit overrides taking priority.
 *
 * @param {Record<string, string|undefined>} [env] environment.
 * @returns {string} command or absolute path.
 */
export function mysqlClientCommand(env = process.env) {
  for (const name of ['DSH_TEST_MYSQL_CLIENT', 'DSH_PHASE7_MYSQL_CLIENT']) {
    const value = env[name];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return process.platform === 'darwin' ? '/opt/homebrew/opt/mysql-client@8.4/bin/mysql' : 'mysql';
}

/**
 * Return whether a probe reports an optional command-line client as missing.
 *
 * @param {object|undefined} probe probe result.
 * @returns {boolean} true when the client is missing.
 */
export function clientMissing(probe) {
  if (probe === null || probe === undefined) return true;
  if (probe.available === true) return false;
  const text = `${probe.reason ?? ''}`;
  return /未找到|not found|ENOENT|可执行文件不存在|命令/u.test(text);
}

/**
 * Resolve an optional Oracle Instant Client directory without a personal path.
 *
 * @returns {string|undefined} configured directory, a generic macOS example, or undefined.
 */
export function oracleLibDirDefault() {
  const explicit = process.env.DSH_PHASE7_ORACLE_LIB_DIR;
  if (typeof explicit === 'string' && explicit.trim() !== '') return explicit.trim();
  if (process.platform === 'darwin') return '/opt/oracle/instantclient_23_26';
  return undefined;
}

/**
 * Resolve an executable using POSIX PATH or Windows PATHEXT rules.
 *
 * @param {string} command command or path.
 * @param {object} [env] environment.
 * @returns {string} absolute path.
 * @throws {Error} when the command is missing or not executable.
 */
export function resolveExecutable(command, env = undefined) {
  const isExecutable = (path) => {
    try {
      if (!statSync(path).isFile()) return false;
      accessSync(path, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  const extensions = platformExtensions(command, env);
  if (command.includes('/') || command.includes('\\')) {
    for (const extension of extensions) {
      const candidate = command + extension;
      if (existsSync(candidate) && isExecutable(candidate)) return candidate;
    }
    throw new Error(`可执行文件不存在或不可执行：${command}`);
  }
  const searchPath = String(env?.PATH ?? process.env.PATH ?? '');
  for (const dir of searchPath.split(delimiter)) {
    if (dir === '') continue;
    for (const extension of extensions) {
      const candidate = join(dir, command + extension);
      if (isExecutable(candidate)) return candidate;
    }
  }
  throw new Error(`未找到命令：${command}`);
}

/**
 * Return executable suffixes in search order.
 *
 * @param {string} command command or path.
 * @param {object} [env] environment.
 * @returns {string[]} suffixes, including the empty suffix.
 */
function platformExtensions(command, env) {
  if (process.platform !== 'win32') return [''];
  if (/\.[A-Za-z0-9]{1,8}$/u.test(command)) return [''];
  const raw = String(env?.PATHEXT ?? process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD');
  const suffixes = raw.split(';').map((entry) => entry.trim()).filter((entry) => entry !== '');
  return ['', ...(suffixes.length === 0 ? ['.COM', '.EXE', '.BAT', '.CMD'] : suffixes)];
}
