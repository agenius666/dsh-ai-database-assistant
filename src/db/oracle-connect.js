/**
 * Oracle Thin connection target and TLS/wallet mapping.
 *
 * node-oracledb Thin speaks Oracle Net directly. It accepts an Easy Connect
 * string, a full connect descriptor, or a TNS alias (with `configDir`/TNS_ADMIN).
 * The application stores the target as four separate concepts selected by
 * `oracleConnectType`:
 *
 *   service     host/port + Service Name (Easy Connect)
 *   sid         host/port + SID (full descriptor; Easy Connect has no SID form)
 *   tns         a TNS alias resolved from tnsnames.ora (`configDir`)
 *   descriptor  a full Easy Connect/connect-descriptor string
 *
 * Historical sources have no `oracleConnectType`; `oracleConnectTypeOf()`
 * derives the same mode the old builder effectively used, so an old
 * `oracleConnectString` alias keeps resolving through TNS and an old descriptor
 * keeps being used verbatim.
 *
 * Oracle does not expose libpq/mysql-style sslmode strings. TLS modes here are
 * application semantics:
 *   disabled     plain TCP
 *   required     TCPS, encrypted; server certificate/DN is NOT verified
 *   verify-dn    TCPS + server DN verification (trust root required)
 *
 * A TNS alias does not tell this application whether tnsnames.ora selects TCP
 * or TCPS. Alias mode is therefore allowed only when the application does not
 * claim TCPS (`disabled`); when a TCPS mode is requested the builder refuses
 * with an actionable message suggesting a `tcps://` descriptor instead of
 * silently trusting the alias.
 *
 * `required` is explicit and risky: the UI must not describe it as identity
 * verification. `verify-dn` is the only mode that checks the server identity.
 *
 * @module src/db/oracle-connect
 */
import {ORACLE_TLS_MODES, normalizeOracleTlsMode} from './tls-modes.js';

export {ORACLE_TLS_MODES, normalizeOracleTlsMode};

/** Supported Oracle connect-identifier modes. */
export const ORACLE_CONNECT_TYPES = Object.freeze(['service', 'sid', 'tns', 'descriptor']);

/** TNS alias/name shape accepted by the service layer and Oracle Net. */
const ALIAS_PATTERN = /^[A-Za-z0-9_.$-]+$/;

/**
 * Validate an optional custom Oracle connect string.
 *
 * @param {unknown} value input.
 * @returns {string|undefined} trimmed target.
 * @throws {Error} on unsafe content.
 */
export function customConnectString(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const text = String(value).trim();
  if (text.length > 2000) throw new Error('Oracle 自定义连接字符串过长（最多 2000 字符）。');
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
    throw new Error('Oracle 自定义连接字符串包含控制字符，已拒绝。');
  }
  if (/(password|pwd|passwd)\s*=/i.test(text) || /\/(password|pwd|passwd)@/i.test(text)) {
    throw new Error('Oracle 自定义连接字符串不得包含密码；请使用独立密码字段。');
  }
  return text;
}

/**
 * Whether a custom target explicitly requests TCPS.
 *
 * A bare TNS alias is not enough evidence; resolving it requires TNS_ADMIN and
 * could point at a plaintext listener. The UI/API must ask for an explicit
 * TCPS Easy Connect/descriptor in that case.
 *
 * @param {string} text target.
 * @returns {boolean} true when TCPS is explicit.
 */
function explicitlyTcps(text) {
  return /^tcps:\/\//i.test(text) || /\(\s*PROTOCOL\s*=\s*tcps\b/i.test(text);
}

/**
 * Whether a stored string looks like a bare TNS alias (rather than a
 * descriptor/Easy Connect target).
 *
 * @param {string} text candidate.
 * @returns {boolean} true for an alias-shaped name.
 */
function looksLikeAlias(text) {
  return ALIAS_PATTERN.test(text);
}

/**
 * Build a full descriptor for a SID connection.
 *
 * Easy Connect (`host:port/service`) only carries a service name; a SID needs
 * the descriptor form for both SQL*Plus and node-oracledb Thin.
 *
 * @param {'tcp'|'tcps'} protocol protocol.
 * @param {string} host host.
 * @param {number} port port.
 * @param {string} sid SID.
 * @returns {string} descriptor.
 */
export function oracleSidDescriptor(protocol, host, port, sid) {
  return `(DESCRIPTION=(ADDRESS=(PROTOCOL=${protocol})(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SID=${sid})))`;
}

/**
 * Derive the effective Oracle connect-identifier mode for a stored source.
 *
 * The order mirrors the persisted-field contract so an old source keeps its
 * effective behaviour without a migration:
 *   explicit type -> oracleTnsAlias -> alias-shaped oracleConnectString ->
 *   sid -> service.
 *
 * @param {object} source source fields.
 * @returns {'service'|'sid'|'tns'|'descriptor'} mode.
 * @throws {Error} on an unknown explicit type.
 */
export function oracleConnectTypeOf(source) {
  const explicit = source?.oracleConnectType;
  if (typeof explicit === 'string' && explicit !== '') {
    if (!ORACLE_CONNECT_TYPES.includes(explicit)) {
      throw new Error(`未知的 Oracle 连接标识类型：${explicit}。可选值：${ORACLE_CONNECT_TYPES.join('、')}。`);
    }
    return explicit;
  }
  if (typeof source?.oracleTnsAlias === 'string' && source.oracleTnsAlias.trim() !== '') return 'tns';
  const custom = typeof source?.oracleConnectString === 'string' ? source.oracleConnectString.trim() : '';
  if (custom !== '') return looksLikeAlias(custom) ? 'tns' : 'descriptor';
  if (typeof source?.sid === 'string' && source.sid.trim() !== '') return 'sid';
  return 'service';
}

/**
 * Resolve the TNS alias for a source.
 *
 * @param {object} source source fields.
 * @returns {string|undefined} alias.
 */
export function oracleTnsAliasOf(source) {
  const direct = typeof source?.oracleTnsAlias === 'string' ? source.oracleTnsAlias.trim() : '';
  if (direct !== '') return direct;
  // A historical source stored a bare alias in oracleConnectString.
  const custom = typeof source?.oracleConnectString === 'string' ? source.oracleConnectString.trim() : '';
  return custom !== '' && looksLikeAlias(custom) ? custom : undefined;
}

/**
 * Effective Oracle TLS/encryption mode, preserving the native default.
 *
 * @param {object} connection stored source.
 * @returns {'disabled'|'required'|'verify-dn'} mode.
 */
function oracleTlsModeOf(connection) {
  const requested = connection.oracleTlsMode;
  return requested === undefined || requested === null || requested === ''
    ? 'required'
    : normalizeOracleTlsMode(requested);
}

/**
 * Validate the TCPS/wallet/DN combination shared by every connect mode.
 *
 * @param {{mode: string, walletLocation?: string, serverDn?: string}} input connection fields.
 * @returns {void}
 * @throws {Error} on an inconsistent combination.
 */
function assertOracleTlsOptions({mode, walletLocation, serverDn}) {
  if (mode === 'disabled' && walletLocation !== undefined) {
    throw new Error('Oracle TLS 模式为禁用，但仍配置了 Wallet；请选择 TCPS 模式或清空 Wallet 路径。');
  }
  if (serverDn !== undefined && mode !== 'verify-dn') {
    throw new Error('Oracle 服务端 DN 校验只在「TCPS + 验证服务端 DN」模式下生效；请切换模式或清空 DN。');
  }
  if (mode === 'verify-dn') {
    // Trust root: either a Wallet directory, or the literal SYSTEM to use the
    // operating system trust store. A user is never forced to provision a
    // Wallet (phase 12 §5.2), but they must still supply the expected server DN
    // so "verified" is a real claim rather than an encryption-only default.
    if (walletLocation === undefined) {
      throw new Error('Oracle 「验证服务端 DN」模式需要信任根：填写 Wallet 目录，或在 Wallet 位置填写 SYSTEM 使用操作系统信任库。');
    }
    if (serverDn === undefined) throw new Error('Oracle 「验证服务端 DN」模式必须填写服务端证书 DN。');
  }
}

/**
 * Whether a Wallet location means the operating-system trust store.
 *
 * node-oracledb Thin accepts the literal `SYSTEM` for `walletLocation` and then
 * trusts the OS certificate store instead of reading a Wallet directory. This
 * helper keeps the comparison in one place so the UI and the connection builder
 * never disagree about which value means "system trust".
 *
 * @param {unknown} value wallet location.
 * @returns {boolean} true for SYSTEM.
 */
export function isSystemTrustStore(value) {
  return typeof value === 'string' && value.trim().toUpperCase() === 'SYSTEM';
}

/**
 * Build the node-oracledb Thin connection options for one source.
 *
 * @param {object} connection stored source.
 * @returns {{connectString: string, tlsMode: string, options: object}} options.
 * @throws {Error} on invalid combinations.
 */
export function buildOracleConnect(connection) {
  const tunnelled = connection.sshTunnelActive === true && Number.isInteger(connection.sshTunnelLocalPort);
  const mode = oracleTlsModeOf(connection);
  const walletLocation = typeof connection.oracleWalletPath === 'string' && connection.oracleWalletPath !== ''
    ? connection.oracleWalletPath
    : undefined;
  const serverDn = typeof connection.oracleServerDn === 'string' && connection.oracleServerDn.trim() !== ''
    ? connection.oracleServerDn.trim()
    : undefined;
  const configDir = typeof connection.oracleConfigDir === 'string' && connection.oracleConfigDir !== ''
    ? connection.oracleConfigDir
    : undefined;
  assertOracleTlsOptions({mode, walletLocation, serverDn});
  const type = oracleConnectTypeOf(connection);
  if (tunnelled && (type === 'tns' || type === 'descriptor' || configDir !== undefined)) {
    throw new Error('Oracle TNS Alias/自定义连接字符串无法经 SSH 隧道安全转发；请改用 Host/Port/Service 或 SID 配置。');
  }
  if (type === 'tns') {
    const alias = oracleTnsAliasOf(connection);
    if (alias === undefined) throw new Error('Oracle TNS Alias 连接必须填写 Alias。');
    if (!looksLikeAlias(alias)) throw new Error('Oracle TNS Alias 包含不支持的字符。');
    if (mode !== 'disabled') {
      // tnsnames.ora decides the protocol; claiming TCPS would be a silent
      // downgrade if the alias points at a plaintext listener. Only an
      // explicit descriptor can be verified by this application.
      throw new Error('Oracle TNS Alias 模式无法验证 tnsnames.ora 中的协议；需要 TCPS 时不能使用别名。请改用 tcps:// 连接描述符（oracleConnectType=descriptor），或把 TLS 模式设为禁用并确认该别名指向可接受的目标。');
    }
    if (configDir === undefined && (process.env.TNS_ADMIN === undefined || process.env.TNS_ADMIN === '')) {
      throw new Error('Oracle TNS Alias 连接需要 TNS 配置目录（oracleConfigDir 或 TNS_ADMIN 环境变量）才能解析别名。');
    }
    return {
      connectString: alias,
      tlsMode: mode,
      options: {
        ...(walletLocation === undefined ? {} : {walletLocation}),
        ...(serverDn === undefined ? {} : {sslServerCertDN: serverDn}),
        ...(configDir === undefined ? {} : {configDir}),
      },
    };
  }
  if (type === 'descriptor') {
    const custom = customConnectString(connection.oracleConnectString);
    if (custom === undefined) {
      throw new Error('Oracle 自定义描述符连接必须填写 Easy Connect 字符串或连接描述符。');
    }
    const customIsTcps = explicitlyTcps(custom);
    if (mode !== 'disabled' && !customIsTcps) {
      throw new Error('自定义 Oracle 连接字符串未显式使用 TCPS；为避免静默明文连接，请改用 tcps:// 或 PROTOCOL=tcps 描述符，或显式选择禁用 TLS。');
    }
    if (mode === 'disabled' && customIsTcps) {
      throw new Error('自定义 Oracle 连接字符串使用 TCPS，但 TLS 模式为禁用；请选择 TCPS 模式，避免配置与实际连接不一致。');
    }
    return {
      connectString: custom,
      tlsMode: mode,
      options: {
        ...(walletLocation === undefined ? {} : {walletLocation}),
        ...(serverDn === undefined ? {} : {sslServerCertDN: serverDn}),
        ...(configDir === undefined ? {} : {configDir}),
      },
    };
  }
  const host = tunnelled ? (connection.sshTunnelLocalHost ?? '127.0.0.1') : String(connection.host ?? '127.0.0.1');
  const port = tunnelled
    ? connection.sshTunnelLocalPort
    : (Number.isInteger(connection.port) && connection.port > 0 ? connection.port : 1521);
  if (!/^[A-Za-z0-9_.:\[\]-]+$/.test(host)) throw new Error('Oracle 主机名包含不支持的字符。');
  const protocol = mode === 'disabled' ? 'tcp' : 'tcps';
  const sid = typeof connection.sid === 'string' && connection.sid.trim() !== '' ? connection.sid.trim() : undefined;
  if (sid !== undefined && !looksLikeAlias(sid)) throw new Error('Oracle SID 包含不支持的字符。');
  if (type === 'sid') {
    if (sid === undefined) throw new Error('Oracle SID 连接必须填写 SID。');
    return {
      connectString: oracleSidDescriptor(protocol, host, port, sid),
      tlsMode: mode,
      options: {
        ...(walletLocation === undefined ? {} : {walletLocation}),
        ...(serverDn === undefined ? {} : {sslServerCertDN: serverDn}),
        ...(configDir === undefined ? {} : {configDir}),
      },
    };
  }
  const service = connection.serviceName ?? connection.database ?? '';
  if (service === '') throw new Error('Oracle 连接缺少 Service Name 或 SID。');
  if (!/^[A-Za-z0-9_.$-]+$/.test(service)) throw new Error('Oracle Service Name 包含不支持的字符。');
  const connectString = `${protocol === 'tcps' ? 'tcps://' : ''}${host}:${port}/${service}`;
  return {
    connectString,
    tlsMode: mode,
    options: {
      ...(walletLocation === undefined ? {} : {walletLocation}),
      ...(serverDn === undefined ? {} : {sslServerCertDN: serverDn}),
      ...(configDir === undefined ? {} : {configDir}),
    },
  };
}

/**
 * Build the SQL*Plus connect target and environment for one source.
 *
 * SQL*Plus gets the password through stdin (never argv), so this helper only
 * decides the `connect user/password@<target>` target and the TNS_ADMIN
 * environment. CLI TCPS ownership stays with SQL*Plus/tnsnames.ora; the
 * application does not claim to verify the CLI's TLS identity here.
 *
 * A full connect descriptor is condensed to one line because the SQL*Plus
 * `CONNECT` line is whitespace-delimited.
 *
 * @param {object} connection stored source.
 * @returns {{connectType: string, connectTarget: string, env: Record<string, string>}} target.
 * @throws {Error} on an invalid combination.
 */
export function oracleCliTarget(connection) {
  const type = oracleConnectTypeOf(connection);
  const tunnelled = connection.sshTunnelActive === true && Number.isInteger(connection.sshTunnelLocalPort);
  const configDir = typeof connection.oracleConfigDir === 'string' && connection.oracleConfigDir !== ''
    ? connection.oracleConfigDir
    : undefined;
  const env = configDir === undefined ? {} : {TNS_ADMIN: configDir};
  if (type === 'tns') {
    if (tunnelled) {
      throw new Error('Oracle TNS Alias 无法经 SSH 隧道安全转发（别名里的主机/端口不会指向本地转发端口）；请改用 Host/Port/Service 或 SID 配置。');
    }
    const alias = oracleTnsAliasOf(connection);
    if (alias === undefined) throw new Error('Oracle TNS Alias 连接必须填写 Alias。');
    if (!looksLikeAlias(alias)) throw new Error('Oracle TNS Alias 包含不支持的字符。');
    return {connectType: type, connectTarget: alias, env};
  }
  if (type === 'descriptor') {
    if (tunnelled) {
      throw new Error('Oracle 自定义连接字符串无法经 SSH 隧道安全转发（描述符里的主机/端口不会指向本地转发端口）；请改用 Host/Port/Service 或 SID 配置。');
    }
    const custom = customConnectString(connection.oracleConnectString);
    if (custom === undefined) {
      throw new Error('Oracle 自定义描述符连接必须填写 Easy Connect 字符串或连接描述符。');
    }
    const target = custom.replace(/\s+/g, '');
    if (target === '') throw new Error('Oracle 自定义描述符连接不能为空。');
    return {connectType: type, connectTarget: target, env};
  }
  const host = tunnelled ? (connection.sshTunnelLocalHost ?? '127.0.0.1') : String(connection.host ?? '127.0.0.1');
  const port = tunnelled
    ? connection.sshTunnelLocalPort
    : (Number.isInteger(connection.port) && connection.port > 0 ? connection.port : 1521);
  if (type === 'sid') {
    const sid = typeof connection.sid === 'string' && connection.sid.trim() !== '' ? connection.sid.trim() : undefined;
    if (sid === undefined) throw new Error('Oracle SID 连接必须填写 SID。');
    if (!looksLikeAlias(sid)) throw new Error('Oracle SID 包含不支持的字符。');
    return {connectType: type, connectTarget: oracleSidDescriptor('tcp', host, port, sid), env};
  }
  const service = connection.serviceName ?? connection.database ?? '';
  if (service === '') throw new Error('Oracle 连接缺少 Service Name 或 SID。');
  if (!/^[A-Za-z0-9_.$-]+$/.test(service)) throw new Error('Oracle Service Name 包含不支持的字符。');
  return {connectType: type, connectTarget: `${host}:${port}/${service}`, env};
}
