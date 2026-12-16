/**
 * Phase-12 Oracle Thin release tests.
 *
 * These are fake-driver/headless tests. They prove the *product* gate and the
 * *runtime* gate are separate decisions, that opening Thin never migrates a
 * stored connection, and that the compatibility/security rules around TCP,
 * TCPS, Wallet/DN and the SSH tunnel are unchanged. Real Oracle 26ai / 11.2
 * connections are covered by separate integration tests.
 *
 * @module test/oracle-thin-release.test
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {describe, it} from 'node:test';
import vm from 'node:vm';

import {classifyOracleError} from '../src/db/adapters/oracle-errors.js';
import {oracleNativeCapability} from '../src/db/driver-capabilities.js';
import {classifyConnectionFailure} from '../src/db/connection-errors.js';
import {diagnoseConnection} from '../src/db/connection-diagnostic.js';
import {createDriverRegistry} from '../src/db/driver-registry.js';
import {DEFAULT_NATIVE_DRIVERS} from '../src/db/driver-policy.js';
import {buildOracleConnect} from '../src/db/oracle-connect.js';
import {assertSshTlsCombination} from '../src/db/ssh-tunnel.js';
import {createAssistantService} from '../src/services/index.js';
import {effectiveDriverMode} from '../src/services/projects.js';
import {JsonStore} from '../src/store.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});
const DEFAULTS = {timeoutMs: 30_000, maxRows: 200, maxBytes: 8 * 1024 * 1024, graceMs: 5_000};

/**
 * Fake SQL*Plus executable used by the fake-driver fixtures.
 *
 * The product validates user-supplied executable paths per platform: a POSIX
 * absolute path is rejected on Windows (and vice versa). Use a path that is
 * valid on the platform running the test so the fixture exercises the driver
 * persistence logic rather than the path validator.
 */
const FAKE_SQLPLUS = process.platform === 'win32' ? 'C:\\oracle\\sqlplus.exe' : '/opt/oracle/sqlplus';

/** Build a registry whose executables resolve without a real client. */
function registry(policy) {
  return createDriverRegistry({
    spawn() { throw new Error('CLI must not be used'); },
    resolveExecutable: async (command) => command,
    logger,
    defaults: DEFAULTS,
    nativeEnabled: policy,
  });
}

/** Service fixture backed by a temp store. */
async function fixture(nativeDrivers, runner = registry(nativeDrivers)) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-ora-p12-'));
  const store = new JsonStore(root, {logger});
  const service = createAssistantService({store, runner, logger, config: {nativeDrivers}});
  return {root, store, service, runner, cleanup: () => rm(root, {recursive: true, force: true})};
}

/* ------------------------------------------------------------------ */
/* Headless client surface                                             */
/* ------------------------------------------------------------------ */

/** Minimal React stub: only createElement/class shape is used at render time. */
function reactStub() {
  class Component {
    constructor(props) { this.props = props ?? {}; }
    setState() {}
    render() { return null; }
  }
  return {
    createElement(type, props, ...children) { return {type, props: props ?? {}, children}; },
    Component,
    Fragment: Symbol('Fragment'),
    createContext(value) { return {Provider: Symbol('Provider'), Consumer: Symbol('Consumer'), _value: value}; },
    useRef(value) { return {current: value}; },
    useState(value) { return [typeof value === 'function' ? value() : value, () => {}]; },
    useEffect() {},
    useCallback(fn) { return fn; },
    useMemo(fn) { return fn(); },
    useContext() { return {}; },
    useReducer(_reducer, initial) { return [initial, () => {}]; },
    memo(fn) { return fn; },
    forwardRef(fn) { return fn; },
  };
}

/** Evaluate client.js in a VM and return its `__test` surface. */
function loadClientTestSurface() {
  const source = readFileSync(join(HERE, '..', 'client.js'), 'utf8');
  let definition = null;
  const sandbox = {
    window: {__ModuleLoader__: {load(next) { definition = next; }}},
    console,
    setTimeout,
    clearTimeout,
    URL,
    TextEncoder,
    TextDecoder,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, {filename: 'client.js', timeout: 20_000});
  assert.ok(definition !== null, 'client.js did not register a DSH module');
  const react = reactStub();
  const plugin = definition.factory((id) => {
    if (id === 'react') return react;
    throw new Error(`unexpected require: ${id}`);
  });
  assert.ok(plugin?.__test !== undefined, 'client plugin did not expose __test');
  return plugin.__test;
}

const api = loadClientTestSurface();

/** Flatten a rendered element tree into a node list. */
function walk(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') {
    out.push({text: String(node)});
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) walk(child, out);
    return out;
  }
  if (typeof node === 'object' && node.type !== undefined) {
    out.push(node);
    for (const child of node.children ?? []) walk(child, out);
  }
  return out;
}

/** Host capability payload with Oracle Thin available and authorized. */
function capabilities(overrides = {}) {
  return {
    sqlite: {native: {available: true, authorized: true}},
    mysql: {native: {available: true, authorized: true, version: '3.24.6'}, cli: {available: true, command: 'mysql'}},
    postgres: {native: {available: true, authorized: true, version: '8.23.1'}, cli: {available: true, command: 'psql'}},
    sqlserver: {native: {available: true, authorized: true}, cli: {available: true, command: 'sqlcmd'}},
    oracle: {
      native: {available: true, authorized: true, version: '26.0.0', thin: true},
      cli: {available: true, command: 'sqlplus'},
    },
    ...overrides,
  };
}

/** Oracle form with a complete service-name connection. */
function oracleForm(patch = {}) {
  return {
    ...api.blankDatabaseForm('oracle', capabilities()),
    host: 'db.example.test',
    port: '1521',
    user: 'RO',
    database: 'ORCLPDB1',
    password: 'secret',
    ...patch,
  };
}

/* ------------------------------------------------------------------ */
/* 1-3: product gate, Thin selectable, CLI still selectable            */
/* ------------------------------------------------------------------ */

describe('phase-12 Oracle Thin product gate', () => {
  it('opens Oracle Thin by default at both the policy and Host-config layers', async () => {
    assert.equal(DEFAULT_NATIVE_DRIVERS.oracle, true);
    const {DEFAULTS: HOST_DEFAULTS} = await import('../index.js');
    assert.equal(HOST_DEFAULTS.nativeDrivers.oracle, true);
  });

  it('reports Oracle Thin as authorized and available with the real runtime', async () => {
    const f = await fixture({mysql: true, postgres: true, oracle: true});
    try {
      const caps = await f.service.projects.driverCapabilities();
      assert.equal(caps.oracle.native.authorized, true);
      const capability = await oracleNativeCapability();
      assert.equal(caps.oracle.native.available, capability.available === true);
      if (capability.available === true) {
        assert.equal(caps.oracle.native.version, '26.0.0');
        assert.equal(caps.oracle.native.thin, true);
      }
      // An administrator's explicit disable is still honoured and explained.
      const disabled = await fixture({mysql: true, postgres: true, oracle: false});
      try {
        const offCaps = await disabled.service.projects.driverCapabilities();
        assert.equal(offCaps.oracle.native.authorized, false);
        assert.equal(offCaps.oracle.native.available, false);
        assert.match(String(offCaps.oracle.native.reason), /nativeDrivers\.oracle=false/);
      } finally {
        await disabled.cleanup();
      }
    } finally {
      await f.cleanup();
    }
  });

  it('makes Thin selectable in the form and keeps SQL*Plus a first-class choice', () => {
    const caps = capabilities();
    const form = api.blankDatabaseForm('oracle', caps);
    assert.equal(form.driverMode, 'native');
    assert.equal(form.oracleTlsMode, 'required');
    const options = api.driverOptions('oracle', caps);
    const native = options.find((option) => option.value === 'native');
    const cli = options.find((option) => option.value === 'cli');
    assert.ok(native !== undefined && cli !== undefined);
    assert.equal(native.disabled, false);
    assert.equal(cli.disabled, false);
    assert.match(native.label, /Oracle Thin/);
    assert.match(native.label, /推荐/);
    assert.match(native.description, /无需安装 SQL\*Plus/);
    assert.match(native.description, /11g\/11\.2 不兼容/);
    assert.match(cli.description, /Oracle 11g/);
    assert.match(cli.description, /SQL\*Plus/);
    // A runtime without Thin offers CLI as the recommendation instead.
    const fallbackCaps = capabilities({
      oracle: {native: {available: false, authorized: true, reason: 'Oracle 原生驱动 oracledb 未安装'}, cli: {available: true, command: 'sqlplus'}},
    });
    const fallbackForm = api.blankDatabaseForm('oracle', fallbackCaps);
    assert.equal(fallbackForm.driverMode, 'cli');
    const fallbackOptions = api.driverOptions('oracle', fallbackCaps);
    assert.equal(fallbackOptions[0].value, 'cli');
    assert.equal(fallbackOptions.find((option) => option.value === 'native').disabled, true);
    assert.match(fallbackOptions.find((option) => option.value === 'native').status.label, /未安装/);
    // A product-level disable is reported as disabled, never as "not open yet".
    const disabledCaps = capabilities({
      oracle: {native: {available: false, authorized: false, reason: 'Oracle 内置驱动已被宿主配置禁用（nativeDrivers.oracle=false）'}, cli: {available: true, command: 'sqlplus'}},
    });
    const disabledOptions = api.driverOptions('oracle', disabledCaps);
    const disabledNative = disabledOptions.find((option) => option.value === 'native');
    assert.equal(disabledNative.disabled, true);
    assert.equal(disabledNative.status.label, '已被禁用');
    assert.doesNotMatch(disabledNative.label, /尚未开放/);
  });
});

/* ------------------------------------------------------------------ */
/* 4: Oracle 11.2 incompatibility is actionable                        */
/* ------------------------------------------------------------------ */

describe('phase-12 NJS-138 server-version incompatibility', () => {
  const thinError = Object.assign(
    new Error('NJS-138: connections to this database server version are not supported by node-oracledb in Thin mode'),
    {code: 'NJS-138'},
  );

  it('classifies NJS-138 as a version limit and suggests SQL*Plus without switching', () => {
    const classified = classifyConnectionFailure(thinError, {stage: 'auth', dialect: 'oracle', driverMode: 'native', host: 'h', port: 1529});
    assert.equal(classified.category, 'version');
    assert.deepEqual(classified.driverSwitch, {from: 'native', to: 'cli', reason: 'oracle-server-version-incompatible'});
    assert.match(classified.message, /NJS-138/);
    assert.match(classified.message, /SQL\*Plus/);
    assert.match(classified.message, /不会自动切换/);
    assert.match(classified.hint, /11g/);
    // A different failure must not carry the Oracle suggestion.
    const other = classifyConnectionFailure(Object.assign(new Error('ORA-01017: invalid username/password'), {code: 'ORA-01017'}), {stage: 'auth', dialect: 'oracle'});
    assert.equal(other.driverSwitch, undefined);
  });

  it('classifies a server-side handshake closure as a transport failure, not a missing database', () => {
    const closed = Object.assign(
      new Error('NJS-500: connection to Oracle Database was closed or broken\nNJS-521: connection to host 192.0.2.10 port 1529 received end-of-file on communication channel'),
      {code: 'NJS-500'},
    );
    const classified = classifyConnectionFailure(closed, {stage: 'auth', dialect: 'oracle', driverMode: 'native', host: 'h', port: 1529});
    assert.equal(classified.category, 'tcp');
    assert.match(classified.hint, /SQL\*Plus/);
    assert.doesNotMatch(classified.message, /数据库\/服务不存在/);
    const adapterView = classifyOracleError(closed, {stage: 'connect', secrets: []});
    assert.equal(adapterView.category, 'network');
  });

  it('classifies a TCPS handshake failure as TLS, not as an unsupported driver', () => {
    const handshake = Object.assign(
      new Error('NJS-506: connection to host 198.18.0.123 port 2484 encountered TLS handshake failure\nNJS-507: TLS detected a malformed or unreadable packet'),
      {code: 'NJS-506'},
    );
    const classified = classifyOracleError(handshake, {stage: 'connect', secrets: []});
    assert.equal(classified.category, 'tls');
    assert.match(classified.message, /TCPS/);
    assert.match(classified.message, /DN/);
    assert.doesNotMatch(classified.message, /不支持该连接\/特性/);
    const shared = classifyConnectionFailure(handshake, {stage: 'auth', dialect: 'oracle'});
    assert.equal(shared.category, 'tls-cert');
  });

  it('adapter-level classification marks the server version as incompatible', () => {
    const classified = classifyOracleError(thinError, {stage: 'connect', secrets: []});
    assert.equal(classified.category, 'unsupported');
    assert.equal(classified.serverVersionIncompatible, true);
    assert.match(classified.message, /SQL\*Plus/);
  });

  it('surfaces the suggestion in diagnosis details without touching the form', async () => {
    const runner = {
      registry: registry({oracle: true}),
      probe: async () => ({available: true, driver: 'oracledb 26.0.0 (Thin)'}),
      run: async () => { throw thinError; },
    };
    const result = await diagnoseConnection({
      runner,
      connection: {
        dialect: 'oracle', driverMode: 'native', host: '127.0.0.1', port: 1529,
        user: 'RO', database: 'oratest', oracleConnectType: 'service', oracleTlsMode: 'required',
      },
      password: 'secret',
      lookupHost: async () => ({address: '127.0.0.1', family: 4}),
      tcpProbe: async () => ({ok: true}),
    });
    assert.equal(result.ok, false);
    assert.equal(result.error.category, 'version');
    assert.deepEqual(result.details.driverSwitchSuggestion, {
      from: 'native',
      to: 'cli',
      reason: 'oracle-server-version-incompatible',
    });
    // The suggestion is advisory data only: the connection still says native.
    assert.equal(result.details.driverMode, 'native');
    // Headless UI renders the guidance and the explicit switch action.
    const tree = api.dbTestResultView(
      {ok: false, details: result.details, error: result.error, status: result.status, checks: []},
      false,
      () => {},
    );
    const text = walk(tree).filter((node) => typeof node.text === 'string').map((node) => node.text).join(' ');
    assert.match(text, /NJS-138/);
    assert.match(text, /改为 SQL\*Plus 命令行兼容/);
  });
});

/* ------------------------------------------------------------------ */
/* 5-6: new connections default Thin, history stays CLI                */
/* ------------------------------------------------------------------ */

describe('phase-12 new Oracle default and history protection', () => {
  it('defaults a new Oracle connection to Thin when the runtime provides it', async () => {
    const f = await fixture({mysql: true, postgres: true, oracle: true});
    try {
      const capability = await oracleNativeCapability();
      const project = await f.service.projects.createProject({name: 'p'});
      const source = await f.service.projects.createDatabaseSource(project.id, {
        name: 'ora', dialect: 'oracle', host: 'h', port: 1521, user: 'RO', database: 'svc', passwordRef: 'ref',
      });
      assert.equal(source.driverMode, capability.available === true ? 'native' : 'cli');
      if (capability.available === true) {
        // Native default gets the explicit TCPS-encrypted mode, not plaintext.
        assert.equal(source.oracleTlsMode, 'required');
        assert.equal(source.database, 'svc');
      }
    } finally {
      await f.cleanup();
    }
  });

  it('never migrates a stored connection that has no driverMode', async () => {
    const f = await fixture({mysql: true, postgres: true, oracle: true});
    try {
      const project = await f.service.projects.createProject({name: 'p'});
      const created = await f.service.projects.createDatabaseSource(project.id, {
        name: 'legacy', dialect: 'oracle', host: 'h', port: 1529, user: 'TESTUSER', database: 'oratest',
        driverMode: 'cli', command: FAKE_SQLPLUS, passwordRef: 'legacy_ref',
        oracleConnectType: 'service', oracleTlsMode: 'disabled',
      });
      // Simulate a pre-driverMode connection: only the stored field is removed.
      const state = await f.store.readJson(`projects/${project.id}/sources.json`, {sources: []});
      delete state.sources[0].driverMode;
      await f.store.writeJson(`projects/${project.id}/sources.json`, state);
      const loaded = await f.service.projects.requireSource(project.id, created.id);
      assert.equal(effectiveDriverMode(loaded), 'cli');
      assert.equal(loaded.command, FAKE_SQLPLUS);
      assert.equal(loaded.passwordRef, 'legacy_ref');
      // A fresh service instance (DSH restart) still keeps the historic choice.
      const restartedRunner = registry({oracle: true});
      const restarted = createAssistantService({
        store: f.store, runner: restartedRunner, logger, config: {nativeDrivers: {mysql: true, postgres: true, oracle: true}},
      });
      const afterRestart = await restarted.projects.requireSource(project.id, created.id);
      assert.equal(effectiveDriverMode(afterRestart), 'cli');
      const listed = await restarted.projects.listSources(project.id);
      assert.equal(listed.find((entry) => entry.id === created.id).driverMode, 'cli');
      assert.equal(restartedRunner.adapterFor(afterRestart).id, 'oracle:cli');
      // Copying a historic connection preserves CLI rather than following the
      // new default.
      const other = await restarted.projects.createProject({name: 'q'});
      const copied = await restarted.projects.copySource(other.id, project.id, created.id);
      assert.equal(copied.driverMode, 'cli');
      assert.equal(copied.command, FAKE_SQLPLUS);
    } finally {
      await f.cleanup();
    }
  });

  it('keeps an explicit native choice across restart and an explicit CLI choice too', async () => {
    const f = await fixture({mysql: true, postgres: true, oracle: true});
    try {
      const project = await f.service.projects.createProject({name: 'p'});
      const capability = await oracleNativeCapability();
      if (capability.available !== true) return;
      const native = await f.service.projects.createDatabaseSource(project.id, {
        name: 'thin', dialect: 'oracle', host: 'h', port: 2484, user: 'RO', database: 'svc',
        driverMode: 'native', oracleTlsMode: 'verify-dn', oracleWalletPath: 'SYSTEM', oracleServerDn: 'CN=db.freesql.com',
      });
      assert.equal(native.driverMode, 'native');
      assert.equal(native.oracleTlsMode, 'verify-dn');
      assert.equal(native.oracleWalletPath, 'SYSTEM');
      const reopenedRunner = registry({oracle: true});
      const restarted = createAssistantService({
        store: f.store, runner: reopenedRunner, logger, config: {nativeDrivers: {mysql: true, postgres: true, oracle: true}},
      });
      const reopened = await restarted.projects.requireSource(project.id, native.id);
      assert.equal(effectiveDriverMode(reopened), 'native');
      assert.equal(reopened.oracleTlsMode, 'verify-dn');
      assert.equal(reopened.oracleServerDn, 'CN=db.freesql.com');
      assert.equal(reopenedRunner.adapterFor(reopened).id, 'oracle:thin');
    } finally {
      await f.cleanup();
    }
  });
});

/* ------------------------------------------------------------------ */
/* 7: switching driver keeps the other mode's configuration            */
/* ------------------------------------------------------------------ */

describe('phase-12 Thin <-> CLI switching', () => {
  it('preserves Thin configuration while on CLI and restores it on switch back', async () => {
    const f = await fixture({mysql: true, postgres: true, oracle: true});
    try {
      const capability = await oracleNativeCapability();
      if (capability.available !== true) return;
      const project = await f.service.projects.createProject({name: 'p'});
      const source = await f.service.projects.createDatabaseSource(project.id, {
        name: 'switch', dialect: 'oracle', host: 'h', port: 2484, user: 'RO', database: 'svc',
        driverMode: 'native', oracleTlsMode: 'verify-dn', oracleWalletPath: 'SYSTEM',
        oracleServerDn: 'CN=db', command: FAKE_SQLPLUS, passwordRef: 'ref',
      });
      const cli = await f.service.projects.updateSource(project.id, source.id, {driverMode: 'cli'});
      assert.equal(cli.driverMode, 'cli');
      assert.equal(cli.oracleTlsMode, 'verify-dn');
      assert.equal(cli.oracleWalletPath, 'SYSTEM');
      assert.equal(cli.oracleServerDn, 'CN=db');
      assert.equal(cli.command, FAKE_SQLPLUS);
      assert.equal(cli.passwordRef, 'ref');
      const back = await f.service.projects.updateSource(project.id, source.id, {driverMode: 'native'});
      assert.equal(back.driverMode, 'native');
      assert.equal(back.oracleTlsMode, 'verify-dn');
      assert.equal(back.oracleServerDn, 'CN=db');
    } finally {
      await f.cleanup();
    }
  });
});

/* ------------------------------------------------------------------ */
/* 8-9: TCP/TCPS never degrades silently; bad combinations rejected    */
/* ------------------------------------------------------------------ */

describe('phase-12 Oracle TCP/TCPS safety', () => {
  const base = {
    dialect: 'oracle', host: 'db.example.test', port: 1521, user: 'RO', database: 'svc',
    oracleConnectType: 'service', driverMode: 'native',
  };

  it('maps each TLS mode to an explicit protocol without fallback', () => {
    const tcp = buildOracleConnect({...base, oracleTlsMode: 'disabled'});
    assert.equal(tcp.connectString, 'db.example.test:1521/svc');
    assert.equal(tcp.tlsMode, 'disabled');
    const tcps = buildOracleConnect({...base, port: 2484, oracleTlsMode: 'required'});
    assert.equal(tcps.connectString, 'tcps://db.example.test:2484/svc');
    assert.equal(tcps.tlsMode, 'required');
    // `required` encrypts but must not claim identity verification: no DN option.
    assert.equal(tcps.options.sslServerCertDN, undefined);
    const verified = buildOracleConnect({
      ...base, port: 2484, oracleTlsMode: 'verify-dn', oracleWalletPath: 'SYSTEM', oracleServerDn: 'CN=db.example.test',
    });
    assert.equal(verified.connectString, 'tcps://db.example.test:2484/svc');
    assert.equal(verified.options.walletLocation, 'SYSTEM');
    assert.equal(verified.options.sslServerCertDN, 'CN=db.example.test');
  });

  it('rejects unsafe combinations instead of degrading them', () => {
    // A descriptor without explicit TCPS cannot be used in a TCPS mode: a plain
    // descriptor would be a silent downgrade.
    assert.throws(() => buildOracleConnect({
      ...base, oracleConnectType: 'descriptor', oracleConnectString: 'db.example.test:1521/svc', oracleTlsMode: 'required',
    }), /未显式使用 TCPS|静默明文/);
    // A TCPS descriptor with TLS disabled is a configuration mismatch.
    assert.throws(() => buildOracleConnect({
      ...base, oracleConnectType: 'descriptor', oracleConnectString: 'tcps://db.example.test:2484/svc', oracleTlsMode: 'disabled',
    }), /TLS 模式为禁用/);
    // TCPS with a TNS alias cannot be verified by this application.
    assert.throws(() => buildOracleConnect({
      ...base, oracleConnectType: 'tns', oracleTnsAlias: 'ORCL', oracleConfigDir: '/tmp', oracleTlsMode: 'required',
    }), /TNS Alias|别名/);
    // verify-dn without DN or without a trust root is refused.
    assert.throws(() => buildOracleConnect({
      ...base, oracleTlsMode: 'verify-dn', oracleWalletPath: 'SYSTEM',
    }), /必须填写服务端证书 DN/);
    assert.throws(() => buildOracleConnect({
      ...base, oracleTlsMode: 'verify-dn', oracleServerDn: 'CN=db',
    }), /需要信任根/);
    // A DN configured while the mode is not verify-dn would be misleading.
    assert.throws(() => buildOracleConnect({
      ...base, oracleTlsMode: 'required', oracleServerDn: 'CN=db',
    }), /只在「TCPS \+ 验证服务端 DN」模式下生效/);
  });

  it('still refuses Oracle Thin TCPS through an SSH tunnel', () => {
    const tunnelled = {
      ...base,
      sshTunnel: true,
      sshTunnelActive: true,
      sshTunnelLocalPort: 40000,
      sshTunnelLocalHost: '127.0.0.1',
      oracleTlsMode: 'required',
      oracleWalletPath: 'SYSTEM',
      oracleServerDn: 'CN=db.example.test',
    };
    // The tunnel terminates at 127.0.0.1, so a TCPS identity check would verify
    // the wrong name: the combination is refused, never downgraded to plaintext.
    assert.throws(() => assertSshTlsCombination(tunnelled, {dialect: 'oracle', driver: 'native', mode: 'required'}),
      /SSH 隧道|TCPS/);
    assert.throws(() => assertSshTlsCombination({...tunnelled, oracleConnectType: 'descriptor', oracleConnectString: 'tcps://db:2484/svc'}, {dialect: 'oracle', driver: 'native', mode: 'required'}),
      /SSH 隧道|TNS/);
    // Explicit plain TCP through the tunnel remains a documented, explicit choice.
    assert.doesNotThrow(() => assertSshTlsCombination(tunnelled, {dialect: 'oracle', driver: 'native', mode: 'disabled'}));
    // SQL*Plus over the tunnel with TCPS is refused the same way.
    assert.throws(() => assertSshTlsCombination(tunnelled, {dialect: 'oracle', driver: 'cli', mode: 'required'}),
      /主机名|TCPS/);
  });
});

/* ------------------------------------------------------------------ */
/* 10-11: state invalidation and a non-persisting test connection      */
/* ------------------------------------------------------------------ */

describe('phase-12 driver change and test connection side effects', () => {
  it('invalidates the rendered test result when the driver changes', () => {
    const native = oracleForm();
    const cli = {...native, driverMode: 'cli'};
    assert.notEqual(api.connectionFingerprint(native), api.connectionFingerprint(cli));
    assert.equal(api.connectionFingerprint(native), api.connectionFingerprint({...native}));
  });

  it('includes the selected driver in the save payload', () => {
    const native = api.buildConnectionPayload(oracleForm());
    assert.equal(native.driverMode, 'native');
    assert.equal(native.oracleTlsMode, 'required');
    const cli = api.buildConnectionPayload(oracleForm({driverMode: 'cli'}));
    assert.equal(cli.driverMode, 'cli');
    // The Thin-only fields are not silently dropped when CLI is selected.
    assert.equal(cli.oracleTlsMode, 'required');
  });

  it('does not write a source, catalog or credential when testing a draft', async () => {
    // A disabled dialect makes the draft fail at the configuration stage, so the
    // test never touches the network while still exercising the real API path.
    const f = await fixture({mysql: true, postgres: true, oracle: false});
    try {
      const project = await f.service.projects.createProject({name: 'p'});
      const draft = api.buildDraftTestPayload(oracleForm()).source;
      const before = await readFile(join(f.root, 'projects', project.id, 'sources.json'), 'utf8').catch(() => '');
      await assert.rejects(
        f.service.projects.testDraftSource(project.id, {source: draft}, {
          password: 'secret',
          credentials: {resolve: async () => undefined},
        }),
        /已被宿主配置禁用（nativeDrivers\.oracle=false）/,
      );
      const after = await readFile(join(f.root, 'projects', project.id, 'sources.json'), 'utf8').catch(() => '');
      assert.equal(after, before, 'testing a draft must not write a source record');
      const sources = await f.service.projects.listSources(project.id);
      assert.deepEqual(sources, []);
      // No credential was persisted for the transient password.
      const credentialFile = await readFile(join(f.root, 'credentials.json'), 'utf8').catch(() => '');
      assert.equal(credentialFile.includes('secret'), false);
    } finally {
      await f.cleanup();
    }
  });
});
