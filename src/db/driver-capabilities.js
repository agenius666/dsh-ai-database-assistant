/**
 * Runtime capability checks for native drivers.
 *
 * These checks are intentionally stricter than "the import succeeded". A
 * native SQLite session is only offered when the runtime provides the APIs the
 * adapter uses to enforce its read-only boundary *and* the write-denying
 * authorizer actually blocks a write. If a required API is missing, the
 * adapter reports a reason and the user keeps the CLI compatibility mode; it
 * never silently runs with weaker protection.
 *
 * @module src/db/driver-capabilities
 */
import {existsSync} from 'node:fs';

/**
 * @typedef {Object} CapabilityResult
 * @property {boolean} available whether native SQLite may be selected.
 * @property {string} [reason] actionable reason when unavailable.
 * @property {string} [node] Node.js version.
 * @property {string} [sqlite] SQLite library version.
 * @property {boolean} [authorizer] whether a write-denying authorizer was verified.
 * @property {boolean} [defensive] whether defensive mode is available.
 */

/**
 * Check the runtime APIs required by the node:sqlite adapter.
 *
 * Required:
 *   * `node:sqlite` / `DatabaseSync`
 *   * `prepare`, `iterate`, `columns`, `setReturnArrays`, `setReadBigInts`
 *   * `setAuthorizer`, verified by attempting a denied `CREATE TABLE`
 *
 * `enableDefensive` is reported but optional: the adapter enables it when
 * available and keeps the read-only file + `query_only` + authorizer boundary
 * when it is not.
 *
 * @param {{loadDriver?: () => Promise<object>}} [options] injection for tests.
 * @returns {Promise<CapabilityResult>} capability result.
 */
export async function sqliteNativeCapability(options = {}) {
  const loadDriver = options.loadDriver ?? (() => import('node:sqlite'));
  let module;
  try {
    module = await loadDriver();
  } catch {
    return {
      available: false,
      reason: `当前 DSH Host 的 Node.js ${process.versions.node} 不提供 node:sqlite；SQLite 内置驱动不可用，请继续使用 sqlite3 命令行兼容模式，或升级 DSH Host 到 Node.js 24+。`,
    };
  }
  const api = module.default ?? module;
  if (typeof api.DatabaseSync !== 'function') {
    return {
      available: false,
      reason: `当前 DSH Host 的 Node.js ${process.versions.node} 不提供 node:sqlite 的 DatabaseSync；SQLite 内置驱动不可用，请继续使用命令行兼容模式。`,
    };
  }
  let database;
  try {
    database = new api.DatabaseSync(':memory:');
  } catch (error) {
    return {
      available: false,
      reason: `当前 DSH Host 无法打开 node:sqlite 内存数据库（${error instanceof Error ? error.message : String(error)}）；SQLite 内置驱动不可用，请继续使用命令行兼容模式。`,
    };
  }
  try {
    const required = ['prepare', 'iterate', 'columns', 'setReturnArrays', 'setReadBigInts'];
    for (const name of required) {
      const probe = name === 'prepare'
        ? typeof database.prepare === 'function'
        : typeof database.prepare('SELECT 1')[name] === 'function';
      if (!probe) {
        return {
          available: false,
          reason: `当前 DSH Host 的 node:sqlite 缺少 ${name} API；SQLite 内置驱动不可用，请继续使用命令行兼容模式。`,
        };
      }
    }
    if (typeof database.setAuthorizer !== 'function') {
      return {
        available: false,
        reason: `当前 DSH Host 的 Node.js ${process.versions.node} 不提供 node:sqlite 的 setAuthorizer 安全边界；为避免在缺少写入阻断时静默降低保护，SQLite 内置驱动不可用。请继续使用命令行兼容模式，或升级 DSH Host 到 Node.js 24+。`,
      };
    }
    // Verify the authorizer actually blocks a write; the presence of the
    // method alone is not proof that the security boundary works.
    const constants = api.constants ?? {};
    const deny = constants.SQLITE_DENY;
    const ok = constants.SQLITE_OK;
    if (typeof deny !== 'number' || typeof ok !== 'number') {
      return {
        available: false,
        reason: '当前 DSH Host 的 node:sqlite 缺少 authorizer 常量；SQLite 内置驱动不可用，请继续使用命令行兼容模式。',
      };
    }
    database.setAuthorizer((action) => (action === constants.SQLITE_INSERT
      || action === constants.SQLITE_UPDATE
      || action === constants.SQLITE_DELETE
      || action === constants.SQLITE_CREATE_TABLE
      || action === constants.SQLITE_DROP_TABLE
      || action === constants.SQLITE_ALTER_TABLE
      || action === constants.SQLITE_ATTACH
      || action === constants.SQLITE_DETACH
      ? deny : ok));
    let blocked = false;
    try {
      database.exec('CREATE TABLE dsh_authorizer_probe(x INTEGER)');
    } catch {
      blocked = true;
    }
    if (!blocked) {
      return {
        available: false,
        reason: '当前 DSH Host 的 node:sqlite setAuthorizer 未能阻止写入；为避免静默降低只读保护，SQLite 内置驱动不可用。请继续使用命令行兼容模式。',
      };
    }
    return {
      available: true,
      node: process.versions.node,
      sqlite: process.versions.sqlite,
      authorizer: true,
      defensive: typeof database.enableDefensive === 'function',
    };
  } catch (error) {
    return {
      available: false,
      reason: `当前 DSH Host 的 node:sqlite 能力检查失败（${error instanceof Error ? error.message : String(error)}）；SQLite 内置驱动不可用，请继续使用命令行兼容模式。`,
    };
  } finally {
    try { database.close(); } catch { /* already closed */ }
  }
}

/**
 * Check mysql2 availability, loadability and the verified version.
 *
 * This is intentionally separate from an actual connection: a missing module,
 * a module that throws while loading, and an unverified version are different
 * failures and must not all be reported as "mysql2 not installed".
 *
 * @param {{loadDriver?: () => Promise<object>}} [options] injection for tests.
 * @returns {Promise<{available: boolean, reason?: string, version?: string, category?: string}>} capability.
 */
export async function mysqlNativeCapability(options = {}) {
  const loadDriver = options.loadDriver ?? (() => import('mysql2/promise'));
  let module;
  try {
    module = await loadDriver();
  } catch (error) {
    const code = error?.code ?? '';
    if (code === 'ERR_MODULE_NOT_FOUND' || /Cannot find package ['"]mysql2['"]/.test(error?.message ?? '')) {
      return {
        available: false,
        category: 'driver-missing',
        reason: 'MySQL 原生驱动 mysql2 未加载：请在 DSH 插件管理中重新安装或更新本插件（按提示允许安装脚本），然后重启 DSH；本地开发目录可执行 npm ci --omit=dev。',
      };
    }
    return {
      available: false,
      category: 'driver-load',
      reason: `MySQL 原生驱动 mysql2 加载失败（${code || 'unknown'}）：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const mysql = module.default ?? module;
  if (typeof mysql.createConnection !== 'function') {
    return {available: false, category: 'driver-load', reason: 'MySQL 原生驱动 mysql2 缺少 createConnection。'};
  }
  try {
    const {createRequire} = await import('node:module');
    const require = createRequire(import.meta.url);
    const manifest = require('mysql2/package.json');
    if (manifest.version !== '3.24.6') {
      return {
        available: false,
        category: 'driver-version',
        version: manifest.version,
        reason: `MySQL 原生驱动版本为 ${manifest.version}，本插件只验证过 3.24.6；请勿单独升级 mysql2。`,
      };
    }
    return {available: true, version: manifest.version};
  } catch (error) {
    return {
      available: false,
      category: 'driver-version',
      reason: `无法确认 MySQL 原生驱动版本，拒绝使用未经验证的协议实现（${error instanceof Error ? error.message : String(error)}）。`,
    };
  }
}

/**
 * Check pg availability, loadability and the verified version.
 *
 * @param {{loadDriver?: () => Promise<object>}} [options] injection for tests.
 * @returns {Promise<{available: boolean, reason?: string, version?: string, category?: string}>} capability.
 */
export async function postgresNativeCapability(options = {}) {
  const loadDriver = options.loadDriver ?? (() => import('pg'));
  let module;
  try {
    module = await loadDriver();
  } catch (error) {
    const code = error?.code ?? '';
    if (code === 'ERR_MODULE_NOT_FOUND' || /Cannot find package ['"]pg['"]/.test(error?.message ?? '')) {
      return {
        available: false,
        category: 'driver-missing',
        reason: 'PostgreSQL 原生驱动 pg 未加载：请在 DSH 插件管理中重新安装或更新本插件（按提示允许安装脚本），然后重启 DSH；本地开发目录可执行 npm ci --omit=dev。',
      };
    }
    return {
      available: false,
      category: 'driver-load',
      reason: `PostgreSQL 原生驱动 pg 加载失败（${code || 'unknown'}）：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const pg = module.default ?? module;
  if (typeof pg.Client !== 'function') {
    return {available: false, category: 'driver-load', reason: 'PostgreSQL 原生驱动 pg 缺少 Client。'};
  }
  try {
    const {createRequire} = await import('node:module');
    const require = createRequire(import.meta.url);
    const manifest = require('pg/package.json');
    if (manifest.version !== '8.23.1') {
      return {
        available: false,
        category: 'driver-version',
        version: manifest.version,
        reason: `PostgreSQL 原生驱动版本为 ${manifest.version}，本插件只验证过 8.23.1；请勿单独升级 pg。`,
      };
    }
    return {available: true, version: manifest.version};
  } catch (error) {
    return {
      available: false,
      category: 'driver-version',
      reason: `无法确认 PostgreSQL 原生驱动版本，拒绝使用未经验证的协议实现（${error instanceof Error ? error.message : String(error)}）。`,
    };
  }
}

/**
 * Check node-oracledb availability, Thin mode and the verified version.
 *
 * Installing the package is not enough: if a Thick client was initialized,
 * `oracledb.thin` is false and this adapter must not claim Thin is available.
 *
 * @param {{loadDriver?: () => Promise<object>}} [options] injection for tests.
 * @returns {Promise<{available: boolean, reason?: string, version?: string, thin?: boolean, category?: string}>} capability.
 */
export async function oracleNativeCapability(options = {}) {
  const loadDriver = options.loadDriver ?? (() => import('oracledb'));
  let module;
  try {
    module = await loadDriver();
  } catch (error) {
    const code = error?.code ?? '';
    if (code === 'ERR_MODULE_NOT_FOUND' || /Cannot find package ['"]oracledb['"]/.test(error?.message ?? '')) {
      return {
        available: false,
        category: 'driver-missing',
        reason: 'Oracle 原生驱动 oracledb 未加载：请在 DSH 插件管理中重新安装或更新本插件（按提示允许安装脚本），然后重启 DSH；本地开发目录可执行 npm ci --omit=dev。',
      };
    }
    return {
      available: false,
      category: 'driver-load',
      reason: `Oracle 原生驱动 oracledb 加载失败（${code || 'unknown'}）：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const oracledb = module.default ?? module;
  if (typeof oracledb.getConnection !== 'function') {
    return {available: false, category: 'driver-load', reason: 'Oracle 原生驱动 oracledb 缺少 getConnection。'};
  }
  if (oracledb.thin !== true) {
    return {
      available: false,
      category: 'driver-mode',
      reason: 'Oracle 原生驱动当前不是 Thin 模式；本插件不会调用全局 initOracleClient()，请确保使用未初始化 Thick 的 oracledb。',
    };
  }
  try {
    const {createRequire} = await import('node:module');
    const require = createRequire(import.meta.url);
    const manifest = require('oracledb/package.json');
    if (manifest.version !== '26.0.0') {
      return {
        available: false,
        category: 'driver-version',
        version: manifest.version,
        reason: `Oracle 原生驱动版本为 ${manifest.version}，本插件只验证过 26.0.0；请勿单独升级 oracledb。`,
      };
    }
    return {available: true, version: manifest.version, thin: true};
  } catch (error) {
    return {
      available: false,
      category: 'driver-version',
      reason: `无法确认 Oracle 原生驱动版本，拒绝使用未经验证的协议实现（${error instanceof Error ? error.message : String(error)}）。`,
    };
  }
}

/**
 * Locate a CLI client on the Host PATH without executing it.
 *
 * The driver-status panel must distinguish "client not installed" from
 * "runtime unsupported"; probing the executable directly is enough for that
 * and avoids starting a database client during a page load. A configured
 * per-connection `command` is not considered here (the status is generic).
 *
 * @param {string} command executable name (`mysql`, `psql`, `sqlcmd`, ...).
 * @returns {{available: boolean, executable?: string, reason?: string}} result.
 */
export function cliCapability(command) {
  if (typeof command !== 'string' || command === '') {
    return {available: false, reason: '客户端名称无效。'};
  }
  const path = process.env.PATH ?? '';
  const extensions = process.platform === 'win32'
    ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];
  const candidates = [];
  for (const directory of path.split(process.platform === 'win32' ? ';' : ':')) {
    if (directory === '') continue;
    for (const extension of extensions) candidates.push(`${directory}/${command}${extension.toLowerCase()}`);
  }
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) {
        return {available: true, executable: candidate};
      }
    } catch {
      // An unreadable PATH entry is not a reason to stop looking.
    }
  }
  return {
    available: false,
    reason: `未在 PATH 中找到 ${command} 客户端；请安装客户端，或在连接配置中填写其绝对路径。`,
  };
}
