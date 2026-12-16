/**
 * Headless connection-form verification (no browser, no real click).
 *
 * The client bundle is a DSH browser loader module. This test evaluates it in a
 * VM with a tiny React-createElement stub, then exercises the pure `__test`
 * surface that the real render path uses: field planning, validation, payload
 * building, summaries, and the fully rendered virtual tree for all five
 * dialects. A separate Windows/macOS pass still performs real clicking.
 *
 * @module test/ui-connection-form.test
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {describe, it} from 'node:test';
import vm from 'node:vm';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * Build a minimal React stub. Only createElement and the class shape are used
 * at module load / pure-view render time.
 */
function reactStub() {
  class Component {
    constructor(props) { this.props = props ?? {}; }
    setState() {}
    render() { return null; }
  }
  return {
    createElement(type, props, ...children) {
      return {type, props: props ?? {}, children};
    },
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

/**
 * Evaluate client.js and return its `__test` surface.
 *
 * @returns {object} test helpers.
 */
function loadClientTestSurface() {
  const source = readFileSync(join(HERE, '..', 'client.js'), 'utf8');
  let definition = null;
  const window = {
    __ModuleLoader__: {
      load(next) { definition = next; },
    },
  };
  const sandbox = {
    window,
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
  return {api: plugin.__test, reactHooks: react};
}

const {api, reactHooks} = loadClientTestSurface();

/**
 * Flatten a rendered tree into nodes.
 *
 * @param {unknown} node root.
 * @param {object[]} out collected nodes.
 * @returns {object[]} nodes.
 */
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

/**
 * Render the pure form and flatten it.
 *
 * @param {object} form form.
 * @param {object} [ctx] context overrides.
 * @returns {{tree: object, nodes: object[]}} render.
 */
function render(form, ctx = {}) {
  const tree = api.connectionFormView({
    form,
    setForm: () => {},
    ctx: {
      capabilities: capabilities(),
      busy: '',
      editing: false,
      openSections: {...api.DB_DEFAULT_OPEN_SECTIONS, ...(ctx.openSections ?? {})},
      fieldErrors: ctx.fieldErrors ?? {},
      showPassword: false,
      testResult: ctx.testResult ?? null,
      testStale: ctx.testStale ?? false,
      ...ctx,
    },
  });
  return {tree, nodes: walk(tree)};
}

/** Capabilities shape returned by the Host. */
function capabilities() {
  return {
    sqlite: {native: {available: true, authorized: true}},
    mysql: {native: {available: true, authorized: true, version: '3.24.6'}, cli: {available: true, command: 'mysql'}},
    postgres: {native: {available: true, authorized: true, version: '8.23.1'}, cli: {available: true, command: 'psql'}},
    sqlserver: {native: {available: true, authorized: true}, cli: {available: true, command: 'sqlcmd'}},
    oracle: {native: {available: false, authorized: false, reason: '尚未开放'}, cli: {available: true, command: 'sqlplus'}},
  };
}

/**
 * Expand function components into their rendered elements.
 *
 * The plain walker stops at a function component, which is enough for field
 * lookups (controls are passed as children) but hides markup a component
 * creates itself, such as the field-help icon. Class components stay opaque.
 *
 * @param {unknown} node virtual node.
 * @returns {unknown} expanded node.
 */
function expand(node) {
  if (node === null || node === undefined || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(expand);
  if (typeof node.type === 'function') {
    if (node.type.prototype !== undefined && node.type.prototype.render !== undefined) return node;
    return expand(node.type({...node.props, children: node.children}));
  }
  return {...node, children: (node.children ?? []).map(expand)};
}

/**
 * Render, expand function components and flatten.
 *
 * @param {object} form form.
 * @param {object} [ctx] context overrides.
 * @returns {object[]} flat expanded nodes.
 */
function renderDeep(form, ctx = {}) {
  const {tree} = render(form, ctx);
  return walk(expand(tree));
}

/**
 * Find the control node for one data-field id.
 *
 * @param {object[]} nodes nodes.
 * @param {string} id field id.
 * @returns {object|undefined} node.
 */
function field(nodes, id) {
  return nodes.find((node) => node?.props?.['data-field'] === id);
}

/** TLS certificate inputs that are hidden while the built-in TLS mode is disabled. */
const TLS_CERTIFICATE_FIELD_IDS = ['tlsServerName', 'tlsCaPath', 'tlsCertPath', 'tlsKeyPath', 'tlsKeyPassphrase', 'tlsKeyPassphraseRef'];

/**
 * Whether a section body is rendered open.
 *
 * @param {object[]} nodes nodes.
 * @param {string} id section id.
 * @returns {boolean} open.
 */
function sectionOpen(nodes, id) {
  const section = nodes.find((node) => node?.props?.['data-section'] === id);
  assert.ok(section !== undefined, `section ${id} is missing`);
  return section.props['data-open'] === 'true';
}

describe('unified connection form: field plans', () => {
  it('SQLite shows only type, name, file and browse; no network/security fields', () => {
    const form = api.blankDatabaseForm('sqlite', capabilities());
    const plan = api.connectionFieldPlan(form, capabilities());
    assert.deepEqual(Array.from(plan.fields).filter((id) => ['dialect', 'name', 'file'].includes(id)), ['dialect', 'name', 'file']);
    assert.equal(plan.sectionsVisible.tls, false);
    assert.equal(plan.sectionsVisible.ssh, false);
    assert.equal(plan.sectionsVisible.advanced, false);
    assert.equal(plan.visible.host, false);
    assert.equal(plan.visible.password, false);
    const {nodes} = render(form);
    assert.ok(field(nodes, 'file') !== undefined);
    assert.ok(nodes.some((node) => node.text === '浏览'));
    assert.equal(field(nodes, 'host'), undefined);
    assert.equal(field(nodes, 'sshTunnel'), undefined);
    assert.equal(field(nodes, 'tlsMode'), undefined);
    assert.equal(nodes.some((node) => node?.props?.['data-section'] === 'tls'), false);
    assert.equal(nodes.some((node) => node?.props?.['data-section'] === 'ssh'), false);
  });

  it('MySQL/PostgreSQL expose all security, SSH and advanced groups', () => {
    for (const dialect of ['mysql', 'postgres']) {
      const form = api.blankDatabaseForm(dialect, capabilities());
      const plan = api.connectionFieldPlan(form, capabilities());
      for (const id of ['host', 'port', 'database', 'user', 'password', 'rememberPassword', 'driverMode', 'tlsMode', 'tlsServerName', 'tlsCaPath', 'tlsCertPath', 'tlsKeyPath', 'sshTunnel', 'connectTimeoutMs', 'queryTimeoutMs', 'passwordRef', 'customParams']) {
        assert.equal(plan.visible[id], true, `${dialect}:${id}`);
      }
      assert.equal(plan.visible.file, false);
      const {nodes} = render(form);
      assert.ok(field(nodes, 'tlsMode') !== undefined);
      assert.ok(field(nodes, 'sshTunnel') !== undefined);
      assert.equal(sectionOpen(nodes, 'basic'), true);
      assert.equal(sectionOpen(nodes, 'tls'), false, 'advanced groups start collapsed');
      assert.equal(sectionOpen(nodes, 'ssh'), false);
    }
  });

  it('Oracle adapts to service, SID, TNS alias and descriptor modes', () => {
    const base = api.blankDatabaseForm('oracle', capabilities());
    const servicePlan = api.connectionFieldPlan({...base, oracleConnectType: 'service', database: 'ORCLPDB1'}, capabilities());
    assert.equal(servicePlan.visible.oracleService, true);
    assert.equal(servicePlan.visible.oracleSid, false);
    assert.equal(servicePlan.visible.oracleTnsAlias, false);
    assert.equal(servicePlan.visible.oracleDescriptor, false);

    const sidPlan = api.connectionFieldPlan({...base, oracleConnectType: 'sid', sid: 'ORCL'}, capabilities());
    assert.equal(sidPlan.visible.oracleSid, true);
    assert.equal(sidPlan.visible.oracleService, false);

    const tnsPlan = api.connectionFieldPlan({...base, oracleConnectType: 'tns', oracleTnsAlias: 'ORCL_ALIAS'}, capabilities());
    assert.equal(tnsPlan.visible.oracleTnsAlias, true);
    assert.equal(tnsPlan.visible.host, false);
    assert.equal(tnsPlan.visible.port, false);
    assert.equal(tlsPlanVisible(tnsPlan), true);

    const descriptorPlan = api.connectionFieldPlan({...base, oracleConnectType: 'descriptor', oracleConnectString: 'tcps://host:2484/svc'}, capabilities());
    assert.equal(descriptorPlan.visible.oracleDescriptor, true);
    assert.equal(descriptorPlan.visible.host, false);

    const {nodes} = render({...base, oracleConnectType: 'tns', oracleTnsAlias: 'ORCL_ALIAS', port: ''});
    assert.ok(field(nodes, 'oracleTnsAlias') !== undefined);
    assert.ok(nodes.some((node) => node.type === 'textarea' && node.props?.['data-field'] === 'oracleDescriptor') === false);
  });

  it('SQL Server instance disables the fixed port; auth options stay honest', () => {
    const form = {...api.blankDatabaseForm('sqlserver', capabilities()), sqlserverInstance: 'SQLEXPRESS'};
    const plan = api.connectionFieldPlan(form, capabilities());
    assert.equal(plan.visible.sqlserverInstance, true);
    assert.equal(plan.disabled.port, true);
    assert.match(plan.reasons.port, /命名实例/);
    const {nodes} = render(form);
    assert.equal(field(nodes, 'port').props.disabled, true);
    const auth = field(nodes, 'sqlserverAuthMode');
    assert.ok(auth !== undefined);
    assert.ok(Array.isArray(auth.props.options));
    assert.ok(auth.props.options.some((option) => option.disabled === true));
  });

  it('keeps the SQL Server sqlcmd compatibility mode and its trust switch', () => {
    const options = api.driverOptions('sqlserver', capabilities());
    assert.deepEqual(Array.from(options, (option) => option.value).sort(), ['cli', 'native']);
    const form = {...api.blankDatabaseForm('sqlserver', capabilities()), driverMode: 'cli', trustServerCertificate: true, name: 'ms', host: 'h'};
    const plan = api.connectionFieldPlan(form, capabilities());
    assert.equal(plan.visible.trustServerCertificate, true);
    const payload = api.buildConnectionPayload(form);
    assert.equal(payload.driverMode, 'cli');
    assert.equal(payload.trustServerCertificate, true);
    assert.equal(payload.tlsMode, undefined, 'native TLS settings stay dormant for sqlcmd');
    const {nodes} = render(form);
    const trust = field(nodes, 'trustServerCertificate');
    assert.ok(trust !== undefined);
    const checkbox = walk(trust).find((node) => node.type === 'input');
    assert.equal(checkbox.props.checked, true);
  });

  it('SSH fields follow the authentication mode and stay hidden when off', () => {
    const form = api.blankDatabaseForm('mysql', capabilities());
    let plan = api.connectionFieldPlan(form, capabilities());
    assert.equal(plan.visible.sshHost, false);
    plan = api.connectionFieldPlan({...form, sshTunnel: true, sshAuthMode: 'password'}, capabilities());
    assert.equal(plan.visible.sshPassword, true);
    assert.equal(plan.visible.sshPrivateKeyPath, false);
    plan = api.connectionFieldPlan({...form, sshTunnel: true, sshAuthMode: 'privateKey'}, capabilities());
    assert.equal(plan.visible.sshPassword, false);
    assert.equal(plan.visible.sshPrivateKeyPath, true);
    assert.equal(plan.visible.sshPassphrase, true);
  });

  it('hides TLS certificate fields when native TLS is disabled', () => {
    for (const dialect of ['mysql', 'postgres', 'sqlserver']) {
      const form = {...api.blankDatabaseForm(dialect, capabilities()), tlsMode: 'disabled'};
      const plan = api.connectionFieldPlan(form, capabilities());
      const {nodes} = render(form);
      assert.ok(field(nodes, 'tlsMode') !== undefined, `${dialect}: TLS mode selector stays visible`);
      assert.equal(plan.visible.tlsMode, true);
      for (const id of TLS_CERTIFICATE_FIELD_IDS) {
        assert.equal(field(nodes, id), undefined, `${dialect}:${id} is hidden when TLS is disabled`);
        assert.equal(plan.visible[id], false, `${dialect}:${id} is not planned when TLS is disabled`);
      }
    }
  });

  it('keeps TLS certificate fields for verify-identity and for the dormant CLI config', () => {
    const base = api.blankDatabaseForm('mysql', capabilities());
    const verified = {...base, tlsMode: 'verify-identity'};
    const verifiedNodes = render(verified).nodes;
    const verifiedPlan = api.connectionFieldPlan(verified, capabilities());
    for (const id of TLS_CERTIFICATE_FIELD_IDS) {
      assert.ok(field(verifiedNodes, id) !== undefined, `${id} is shown for verify-identity`);
      assert.equal(verifiedPlan.visible[id], true, `${id} is planned for verify-identity`);
    }
    const cli = {...base, driverMode: 'cli', tlsMode: 'disabled'};
    const cliNodes = render(cli).nodes;
    const cliPlan = api.connectionFieldPlan(cli, capabilities());
    for (const id of TLS_CERTIFICATE_FIELD_IDS) {
      const node = field(cliNodes, id);
      assert.ok(node !== undefined, `${id} stays visible as the dormant CLI config`);
      assert.equal(node.props.disabled, true, `${id} is disabled in CLI mode`);
      assert.equal(cliPlan.visible[id], true, `${id} is planned in CLI mode`);
      assert.equal(cliPlan.disabled[id], true, `${id} is disabled in the CLI plan`);
    }
  });
});

/** TNS mode still exposes TLS (it is disabled with a reason rather than hidden). */
function tlsPlanVisible(plan) {
  return plan.sectionsVisible.tls === true && plan.visible.oracleTlsMode === true;
}

describe('unified connection form: validation', () => {
  it('reports required basic fields with their owning section', () => {
    const errors = api.validateConnectionForm({...api.blankDatabaseForm('mysql', capabilities()), name: '', host: ''});
    const fields = errors.map((entry) => entry.field);
    assert.ok(fields.includes('name'));
    assert.ok(fields.includes('host'));
    for (const entry of errors) assert.ok(['basic', 'driver', 'tls', 'ssh', 'advanced'].includes(entry.section));
    assert.deepEqual(api.dbOpenSectionsFor(errors).basic, true);
    assert.equal(api.dbErrorMap(errors).host.length > 0, true);
  });

  it('catches Oracle TNS + TCPS ambiguity and key-passphrase misuse', () => {
    const oracle = {...api.blankDatabaseForm('oracle', capabilities()), name: 'ora', oracleConnectType: 'tns', oracleTnsAlias: 'ORCL', oracleTlsMode: 'required', oracleConfigDir: '/tmp'};
    const oracleErrors = api.validateConnectionForm(oracle);
    assert.ok(oracleErrors.some((entry) => entry.field === 'oracleTlsMode' && /TNS Alias/.test(entry.message)));
    // The protocol control lives in the driver section, so that is the section
    // that must open. TLS must not grow a duplicate red dot for a field it
    // does not render.
    assert.equal(api.dbOpenSectionsFor(oracleErrors).driver, true);
    assert.equal(api.dbOpenSectionsFor(oracleErrors).tls, undefined);
    const oraclePlan = api.connectionFieldPlan(oracle, capabilities());
    assert.equal(oraclePlan.section.tls.includes('oracleTlsMode'), false);
    assert.equal(oraclePlan.section.advanced.includes('oracleTnsAlias'), false);

    const mysql = {...api.blankDatabaseForm('mysql', capabilities()), name: 'm', host: 'db', user: 'u', tlsKeyPassphrase: 'secret'};
    const mysqlErrors = api.validateConnectionForm(mysql);
    assert.ok(mysqlErrors.some((entry) => entry.field === 'tlsKeyPassphrase'));
  });

  it('validates the SQLite file path and SQL Server instance/port rules', () => {
    const sqlite = {...api.blankDatabaseForm('sqlite', capabilities()), name: 's', file: 'relative.db'};
    assert.ok(api.validateConnectionForm(sqlite).some((entry) => entry.field === 'file'));
    const sqlserver = {...api.blankDatabaseForm('sqlserver', capabilities()), name: 's', host: 'h', sqlserverInstance: 'bad name!'};
    assert.ok(api.validateConnectionForm(sqlserver).some((entry) => entry.field === 'sqlserverInstance'));
  });
});

describe('unified connection form: payloads', () => {
  it('never includes typed passwords or SSH passphrases in the saved payload', () => {
    const form = {...api.blankDatabaseForm('mysql', capabilities()), name: 'm', host: 'db', user: 'u', password: 'db-secret', sshTunnel: true, sshAuthMode: 'password', sshPassword: 'ssh-secret', sshHost: 'jump', sshUser: 'j', sshHostFingerprint: 'SHA256:x'};
    const payload = api.buildConnectionPayload(form);
    assert.equal(JSON.stringify(payload).includes('db-secret'), false);
    assert.equal(JSON.stringify(payload).includes('ssh-secret'), false);
    const draft = api.buildDraftTestPayload(form);
    assert.equal(draft.password, 'db-secret');
    assert.equal(draft.sshPassword, 'ssh-secret');
    assert.equal(draft.source.password, undefined);
  });

  it('maps Oracle modes without leaving conflicting identifiers', () => {
    const base = api.blankDatabaseForm('oracle', capabilities());
    const service = api.buildConnectionPayload({...base, name: 'o', host: 'h', database: 'SVC', oracleConnectType: 'service', sid: 'OLD'});
    assert.equal(service.oracleConnectType, 'service');
    assert.equal(service.sid, '');
    const tns = api.buildConnectionPayload({...base, name: 'o', oracleConnectType: 'tns', oracleTnsAlias: 'ALIAS', database: 'SVC'});
    assert.equal(tns.oracleTnsAlias, 'ALIAS');
    assert.equal(tns.port, null);
    const descriptor = api.buildConnectionPayload({...base, name: 'o', oracleConnectType: 'descriptor', oracleConnectString: 'tcps://h:2484/s'});
    assert.match(descriptor.oracleConnectString, /^tcps:/);
    assert.equal(descriptor.host, '');
  });

  it('omits native TLS settings when MySQL/PostgreSQL use CLI, preserving dormant fields', () => {
    for (const dialect of ['mysql', 'postgres']) {
      const form = {...api.blankDatabaseForm(dialect, capabilities()), name: 'x', host: 'h', user: 'u', driverMode: 'cli', tlsMode: 'verify-identity', tlsCaPath: '/ca.pem'};
      const payload = api.buildConnectionPayload(form);
      assert.equal(payload.tlsMode, undefined);
      assert.equal(payload.tlsCaPath, undefined);
    }
  });

  it('sets SQL Server instance without a port and keeps unknown params out', () => {
    const form = {...api.blankDatabaseForm('sqlserver', capabilities()), name: 's', host: 'h', sqlserverInstance: 'SQLEXPRESS', port: '1433'};
    const payload = api.buildConnectionPayload(form);
    assert.equal(payload.sqlserverInstance, 'SQLEXPRESS');
    assert.equal(payload.port, null);
    assert.equal(payload.sqlserverAuthMode, 'sql');
  });
});

describe('unified connection form: summaries and result panel', () => {
  it('summarises driver, TLS and SSH in the collapsed header', () => {
    const form = {...api.blankDatabaseForm('postgres', capabilities()), host: 'db', port: '5432', user: 'reader'};
    assert.match(api.connectionSummary(form), /PostgreSQL|pg/);
    assert.match(api.sectionSummaries(form).tls, /验证服务器证书/);
    const disabled = {...form, tlsMode: 'disabled'};
    assert.match(api.sectionSummaries(disabled).tls, /明文/);
    const cli = {...form, driverMode: 'cli'};
    assert.match(api.sectionSummaries(cli).tls, /不接管/);
    assert.equal(api.sectionSummaries({...form, sshTunnel: true}).ssh, '已启用');
  });

  it('renders a success panel only from measured fields', () => {
    const result = {
      ok: true,
      status: {available: true, reason: 'MySQL 8.4.2 · mysql2 3.24.6 · TLS 验证','enforcement': 'session'},
      details: {dialect: 'mysql', serverVersion: '8.4.2', driver: 'mysql2 3.24.6', driverMode: 'native', transport: 'tls', tlsMode: 'verify-identity', tlsVerified: true, ssh: {enabled: false, verified: false}, elapsedMs: 812},
      checks: [{id: 'tcp', status: 'pass', label: 'TCP 连接', detail: 'ok', elapsedMs: 3}],
      error: null,
    };
    const {nodes} = render(api.blankDatabaseForm('mysql', capabilities()), {testResult: result});
    const text = nodes.map((node) => node.text ?? '').join(' ');
    assert.match(text, /连接成功/);
    assert.match(text, /8\.4\.2/);
    assert.match(text, /证书验证/);
    const failure = {...result, ok: false, details: null, error: {category: 'tls-cert', message: 'certificate expired', hint: '更换 CA'}};
    const failed = render(api.blankDatabaseForm('mysql', capabilities()), {testResult: failure});
    const failedText = failed.nodes.map((node) => node.text ?? '').join(' ');
    assert.match(failedText, /TLS 证书/);
    assert.match(failedText, /更换 CA/);
  });
});

describe('unified connection form: host directory listing normalisation', () => {
  it('accepts plain, object-flag and Dirent-like entries', () => {
    const plain = api.normaliseDbListing({path: '/tmp/x', entries: [{name: 'a.pem', path: '/tmp/x/a.pem', type: 'file'}, {name: 'sub', path: '/tmp/x/sub', type: 'dir'}]}, '');
    assert.deepEqual(Array.from(plain.entries, (entry) => entry.type), ['dir', 'file']);
    const flags = api.normaliseDbListing({path: '/tmp/x', entries: [{name: 'ca.pem', isDirectory: false, isFile: true}, {name: 'dir', isDirectory: true}]}, '');
    assert.equal(flags.entries.find((entry) => entry.name === 'dir').path, '/tmp/x/dir');
    assert.equal(flags.entries.find((entry) => entry.name === 'ca.pem').type, 'file');
    const dirent = api.normaliseDbListing({entries: [{name: 'k', isDirectory: () => false}, {name: 'd', isDirectory: () => true}]}, '/home/u');
    assert.equal(dirent.path, '/home/u');
    assert.equal(dirent.entries.length, 2);
  });
});

describe('connection form visual system (Phase 13)', () => {
  const seed = (dialect = 'mysql', overrides = {}) => ({
    ...api.blankDatabaseForm(dialect, capabilities()),
    name: 'conn',
    host: 'db.example.com',
    user: 'reader',
    ...overrides,
  });

  it('renders the connection card as a collapsed disclosure by default', () => {
    const props = {title: '数据库连接', collapsible: true, open: false, summary: 'MySQL · PostgreSQL', count: 5, bodyId: 'ita-db-connections-body', onToggle: () => {}, children: 'BODY'};
    const closed = api.Card(props);
    assert.equal(closed.props.className, 'ita-card');
    assert.equal(closed.props['data-open'], 'false');
    const closedNodes = walk(closed);
    const toggle = closedNodes.find((node) => node?.props?.className === 'ita-card-toggle');
    assert.equal(toggle.type, 'button');
    assert.equal(toggle.props['aria-expanded'], 'false');
    assert.equal(toggle.props['aria-controls'], 'ita-db-connections-body');
    assert.match(toggle.props['aria-label'], /展开.*数据库连接/u);
    const count = closedNodes.find((node) => node?.props?.className === 'ita-card-count');
    assert.deepEqual(count.children, ['5']);
    const summary = closedNodes.find((node) => node?.props?.className === 'ita-card-summary');
    assert.deepEqual(summary.children, ['MySQL · PostgreSQL']);
    const body = closedNodes.find((node) => node?.props?.className === 'ita-card-body');
    assert.equal(body.props.hidden, true);

    const openNodes = walk(api.Card({...props, open: true}));
    assert.equal(openNodes.find((node) => node?.props?.className === 'ita-card-toggle').props['aria-expanded'], 'true');
    assert.equal(openNodes.find((node) => node?.props?.className === 'ita-card-body').props.hidden, false);
    assert.match(openNodes.find((node) => node?.props?.className === 'ita-card-toggle').props['aria-label'], /收起.*数据库连接/u);

    const plain = walk(api.Card({title: '普通卡片', children: 'BODY'}));
    assert.equal(plain.some((node) => node?.props?.className === 'ita-card-body'), false);
  });

  it('renders delivery settings with the same disclosure and collapsed default', () => {
    const props = api.deliverySettingsCardProps(false, '/example/results', () => {});
    assert.equal(props.collapsible, true);
    assert.equal(props.open, false);
    assert.equal(props.bodyId, 'ita-delivery-settings-body');
    assert.equal(props.summary, '/example/results');
    assert.ok(props.actions !== null, 'authorized delivery state stays visible while collapsed');

    const closed = api.Card(props);
    assert.equal(closed.props['data-open'], 'false');
    const closedNodes = walk(closed);
    const toggle = closedNodes.find((node) => node?.props?.className === 'ita-card-toggle');
    assert.equal(toggle.props['aria-expanded'], 'false');
    assert.equal(toggle.props['aria-controls'], 'ita-delivery-settings-body');
    assert.match(toggle.props['aria-label'], /展开.*交付设置/u);
    assert.equal(closedNodes.find((node) => node?.props?.className === 'ita-card-body').props.hidden, true);

    const open = api.Card({...props, open: true});
    const openNodes = walk(open);
    assert.equal(openNodes.find((node) => node?.props?.className === 'ita-card-toggle').props['aria-expanded'], 'true');
    assert.equal(openNodes.find((node) => node?.props?.className === 'ita-card-body').props.hidden, false);
    assert.match(openNodes.find((node) => node?.props?.className === 'ita-card-toggle').props['aria-label'], /收起.*交付设置/u);

    const empty = api.deliverySettingsCardProps(false, '', () => {});
    assert.equal(empty.actions, null);
  });

  it('renders accessible help buttons instead of long always-visible hints', () => {
    const form = seed('mysql', {tlsMode: 'verify-identity', tlsCaPath: '/etc/ssl/ca.pem'});
    const nodes = renderDeep(form, {openSections: {tls: true}});
    const buttons = nodes.filter((node) => String(node?.props?.className ?? '').includes('ita-help-btn'));
    assert.ok(buttons.length >= 8, `expected help buttons on the form, got ${buttons.length}`);
    for (const button of buttons) {
      assert.equal(button.type, 'button');
      assert.equal(button.props['aria-expanded'], 'false');
      assert.equal(typeof button.props['aria-controls'], 'string');
      assert.match(String(button.props['aria-label']), / — 字段说明$/u);
    }
    const tips = nodes.filter((node) => node?.props?.role === 'tooltip');
    assert.equal(tips.length, buttons.length, 'every help button owns exactly one tooltip');
    assert.equal(tips.every((tip) => tip.props['aria-hidden'] === 'true'), true);
    // The old always-visible CA explanation must no longer be a permanent hint line.
    const permanent = nodes.filter((node) => {
      if (node?.props?.className !== 'ita-hint') return false;
      const text = (node.children ?? []).map((child) => (typeof child === 'string' ? child : '')).join('');
      return text.includes('不记录证书内容');
    });
    assert.equal(permanent.length, 0);
  });

  it('uses an in-field eye button for password fields without touching the value', () => {
    const form = seed('mysql', {password: 'typed-secret'});
    const nodes = renderDeep(form);
    const input = field(nodes, 'password');
    assert.equal(input.props.type, 'password');
    assert.equal(input.props.value, 'typed-secret');
    const eye = nodes.filter((node) => String(node?.props?.className ?? '').includes('ita-input-icon'));
    assert.ok(eye.length >= 1);
    assert.equal(eye[0].props['aria-label'], '显示密码');
    assert.equal(eye[0].props['aria-pressed'], 'false');
    const revealedNodes = renderDeep(form, {revealField: 'password'});
    const revealedInput = field(revealedNodes, 'password');
    assert.equal(revealedInput.props.type, 'text');
    assert.equal(revealedInput.props.value, 'typed-secret');
    assert.equal(
      revealedNodes.find((node) => String(node?.props?.className ?? '').includes('ita-input-icon')).props['aria-label'],
      '隐藏密码',
    );
  });

  it('can reveal several password fields independently', () => {
    const form = seed('mysql', {
      password: 'db-secret',
      tlsMode: 'verify-identity',
      tlsKeyPath: '/etc/ssl/client.key',
      tlsKeyPassphrase: 'key-secret',
      sshTunnel: true,
      sshAuthMode: 'password',
      sshPassword: 'ssh-secret',
    });
    const nodes = renderDeep(form, {
      openSections: {tls: true, ssh: true},
      revealed: {password: true, tlsKeyPassphrase: true, sshPassword: true},
    });
    for (const id of ['password', 'tlsKeyPassphrase', 'sshPassword']) {
      const input = field(nodes, id);
      assert.ok(input !== undefined, `${id} is rendered`);
      assert.equal(input.props.type, 'text', `${id} keeps its own visible state`);
    }
    const hiddenAgain = renderDeep(form, {
      openSections: {tls: true, ssh: true},
      revealed: {password: true},
    });
    assert.equal(field(hiddenAgain, 'password').props.type, 'text');
    assert.equal(field(hiddenAgain, 'tlsKeyPassphrase').props.type, 'password');
    assert.equal(field(hiddenAgain, 'sshPassword').props.type, 'password');
  });

  it('associates every field label with a real control id', () => {
    const nodes = renderDeep(seed('postgres', {tlsMode: 'verify-identity'}), {
      openSections: {tls: true, ssh: true, advanced: true},
    });
    const ids = new Set(nodes.filter((node) => typeof node?.props?.id === 'string').map((node) => node.props.id));
    const labels = nodes.filter((node) => node?.type === 'label' && typeof node.props?.htmlFor === 'string');
    assert.ok(labels.length >= 8);
    for (const label of labels) {
      assert.ok(ids.has(label.props.htmlFor), `label for="${label.props.htmlFor}" has a matching control`);
    }
    // The custom-parameter group is a labelled group, not a broken single label.
    const group = nodes.find((node) => node?.props?.role === 'group');
    assert.equal(group?.props['aria-label'], '自定义连接参数');
    assert.equal(nodes.some((node) => node.props?.htmlFor === 'ita-ctrl-customParams'), false);
  });

  it('shows the client path only for CLI mode and keeps the stored value in the payload', () => {
    const native = seed('mysql', {driverMode: 'native', command: '/usr/local/bin/mysql'});
    assert.equal(field(render(native).nodes, 'command'), undefined, 'native mode must not render the client path');
    const cli = {...native, driverMode: 'cli'};
    assert.ok(field(render(cli).nodes, 'command') !== undefined, 'CLI mode must render the client path');
    assert.equal(api.buildConnectionPayload(native).command, '/usr/local/bin/mysql', 'hiding must not clear the stored path');
    assert.equal(api.buildConnectionPayload(cli).command, '/usr/local/bin/mysql');
  });

  it('keeps the SSH switch in the section header and shows fields only when enabled', () => {
    const off = seed('mysql', {sshTunnel: false});
    const rendered = render(off);
    const section = rendered.nodes.find((node) => node?.props?.['data-section'] === 'ssh');
    assert.ok(section !== undefined);
    assert.equal(section.props['data-open'], 'false');
    const head = rendered.nodes.find((node) => node?.props?.className === 'ita-db-sec-head'
      && walk(node).some((child) => child?.props?.['data-field'] === 'sshTunnel'));
    assert.ok(head !== undefined, 'the SSH switch belongs to the section header');
    assert.equal(field(rendered.nodes, 'sshHost'), undefined, 'no tunnel fields while SSH is off');
    const on = render({...off, sshTunnel: true}, {openSections: {ssh: true}});
    assert.ok(field(on.nodes, 'sshHost') !== undefined);
    assert.ok(field(on.nodes, 'sshHostFingerprint') !== undefined);
    assert.ok(field(on.nodes, 'sshAuthMode') !== undefined);
  });

  it('renders the unified control classes and a custom select surface', () => {
    const nodes = renderDeep(seed('postgres', {tlsMode: 'verify-identity'}));
    const controls = nodes.filter((node) => node?.type === 'input' && typeof node?.props?.className === 'string');
    assert.ok(controls.length >= 5);
    assert.equal(
      controls.every((node) => /ita-(input|checkbox)/u.test(node.props.className)),
      true,
      'every input uses one unified control class',
    );
    assert.ok(nodes.some((node) => node?.props?.className === 'ita-select'));
    // Every text/select control must carry an id for its <label for>.
    const labelled = nodes.filter((node) => node?.props?.className === 'ita-input' && node?.props?.id !== undefined);
    assert.ok(labelled.length >= 5);
  });
});

describe('connection-test failure de-duplication', () => {
  const fullMessage = '数据库认证与连接失败（TLS 证书 · DRIVER_UNAVAILABLE）：MySQL 原生连接失败（HANDSHAKE_SSL_ERROR）：TLS/SSL 配置或证书验证失败。请检查 TLS 模式、CA 证书、客户端证书/私钥与主机名；不会静默降级为明文连接。原始信息：self signed certificate in certificate chain';
  const failed = {
    ok: false,
    status: {reason: fullMessage},
    checks: [
      {id: 'tls', status: 'fail', label: 'TLS 传输安全', detail: fullMessage},
      {id: 'auth', status: 'fail', label: '数据库认证与 SELECT 1', detail: fullMessage},
    ],
    error: {category: 'tls-cert', message: fullMessage, hint: '检查 TLS 模式、CA 证书、客户端证书/私钥与服务器证书链。'},
  };

  it('shows one full message, a short header, and one ask-AI action', () => {
    const nodes = walk(expand(api.dbTestResultView(failed, false, undefined, {
      project: {id: 'P-TEST', name: '测试项目'},
      bridge: {},
    })));
    const texts = nodes.filter((node) => typeof node.text === 'string').map((node) => node.text);
    assert.ok(texts.includes('连接失败 · TLS 证书'), 'header uses the short failure category');
    assert.equal(
      texts.filter((text) => text.includes('self signed certificate')).length,
      1,
      'the full TLS message is rendered exactly once',
    );
    assert.equal(
      nodes.filter((node) => node?.props?.className === 'ita-test-check-detail').length,
      0,
      'check details identical to the full message are hidden',
    );
    assert.ok(texts.includes('TLS 传输安全'));
    assert.ok(texts.includes('数据库认证与 SELECT 1'));
    assert.equal(
      nodes.filter((node) => typeof node?.props?.className === 'string' && node.props.className.includes('ita-err-ask')).length,
      1,
      'the test panel exposes exactly one ask-AI action',
    );
  });

  it('keeps a distinct check detail as one short reason', () => {
    const distinct = {
      ...failed,
      checks: [{id: 'tls', status: 'fail', label: 'TLS 传输安全', detail: '证书链不完整：缺少中间证书'}],
    };
    const nodes = walk(expand(api.dbTestResultView(distinct, false, undefined, {})));
    const detail = nodes.find((node) => node?.props?.className === 'ita-test-check-detail');
    assert.equal(detail?.children?.[0], '证书链不完整：缺少中间证书');
  });
});

describe('connection form lifecycle', () => {
  const source = readFileSync(join(HERE, '..', 'client.js'), 'utf8');
  const between = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));

  it('keeps a failed draft test inside the test panel', () => {
    const block = between('const testDraftConnection', 'const probeDraftFingerprint');
    assert.match(block, /setError\(null\)/, 'starting a test clears the previous page error');
    assert.doesNotMatch(block, /setError\((new Error|failure|result)/, 'a failed test must not become a page error');
  });

  it('closes and resets the form after a successful save', () => {
    const block = between('const saveConnection', 'const startEditConnection');
    assert.match(block, /setSettingsOpen\(false\)/, 'save closes the form');
    assert.match(block, /resetDbForm\(\)/, 'save resets the draft');
  });

  it('does not repeat the global page error inside the query-results card', () => {
    const block = between("title: '查询结果'", 'copyOpen ?');
    assert.doesNotMatch(block, /e\(ErrorLine, \{error\}\)/, 'the results card must not re-render the global error');
    assert.match(block, /resultsError === null/, 'the results card uses its own compact load error');
  });

  it('keeps a saved connection saved when only its credential write fails', () => {
    const block = between('const saveConnection', 'const saveOutputDir');
    // The source is persisted before the password/TLS secret. Each secret write
    // must be guarded: an unguarded rejection re-enters the failed-save path,
    // keeps the form open and makes the retry collide with the stored name.
    for (const call of ["post('source.password'", "post('source.tls-secret'"]) {
      const start = block.indexOf(call);
      assert.ok(start !== -1, `${call} must stay part of the save flow`);
      const guarded = block.slice(start, start + 1200);
      assert.match(guarded, /catch \(failure\)/, `${call} failure must be caught`);
      assert.match(guarded, /secretWarnings\.push/, `${call} failure must become a notice`);
    }
    // The saved-connection + failed-credential state gets one explicit notice
    // instead of "save failed", and the connection save itself still throws.
    assert.match(block, /setNotice\(tf\('savedCredentialWarning'/, 'saved connection with a failed credential renders an explicit notice');
    assert.match(block, /secretWarnings\.push\(tf\('credentialDetail'/, 'the credential problem is described by a localisable template');
    assert.match(block, /handleSaveFailure/, 'genuine save failures keep the form error path');
    assert.match(block, /setSettingsOpen\(false\)/, 'a saved connection still closes the form');
  });
});

describe('contextual form errors', () => {
  it('renders a save failure at the form actions instead of the page banner', () => {
    const nodes = renderDeep(api.blankDatabaseForm('mysql'), {
      saveError: new Error('保存失败：凭据服务不可用'),
      project: {id: 'P-TEST', name: '测试项目'},
      bridge: {},
    });
    const texts = nodes.filter((node) => typeof node.text === 'string').map((node) => node.text);
    assert.ok(texts.includes('保存失败：凭据服务不可用'));
    assert.equal(
      nodes.filter((node) => typeof node?.props?.className === 'string' && node.props.className.includes('ita-err-ask')).length,
      1,
    );
  });

  it('renders an SSH probe failure inside the open SSH section', () => {
    const nodes = renderDeep({...api.blankDatabaseForm('mysql'), sshTunnel: true}, {
      openSections: {ssh: true},
      sshError: new Error('SSH 认证失败：All configured authentication methods failed'),
      project: {id: 'P-TEST', name: '测试项目'},
      bridge: {},
    });
    const texts = nodes.filter((node) => typeof node.text === 'string').map((node) => node.text);
    assert.ok(texts.some((text) => text.includes('SSH 认证失败')));
    assert.ok(texts.includes('SSH 主机指纹'));
  });
});

describe('field help tooltip interaction', () => {
  const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const click = {preventDefault() {}, stopPropagation() {}};

  /**
   * Render one field-help instance with recording hook stubs.
   *
   * The headless harness has no DOM, so the tooltip's mouse handlers are driven
   * directly. `pin` is a React ref (stable for the lifetime of the instance) and
   * `open` is state; recording the state writes is enough to prove the contract,
   * and the shared ref makes the second click of a mouse sequence see the pin
   * set by the first one, exactly as a re-render would.
   *
   * @param {(help: {span: object, button: object, calls: boolean[]}) => Promise<void>|void} body test body.
   * @returns {Promise<void>} resolves after the body and hook restoration.
   */
  async function withFieldHelp(body) {
    const form = {...api.blankDatabaseForm('mysql', capabilities()), name: 'conn', host: 'db.example.com', user: 'reader'};
    const {tree} = render(form, {openSections: {tls: true, ssh: true}});
    const calls = [];
    const originalUseState = reactHooks.useState;
    const originalUseRef = reactHooks.useRef;
    reactHooks.useRef = (value) => ({current: value});
    reactHooks.useState = (value) => [typeof value === 'function' ? value() : value, (next) => { calls.push(next); }];
    try {
      const nodes = walk(expand(tree));
      const span = nodes.find((node) => node?.props?.className === 'ita-help');
      assert.ok(span !== undefined, '连接表单必须渲染字段帮助提示');
      const button = span.children.find((child) => String(child?.props?.className ?? '').includes('ita-help-btn'));
      assert.ok(button !== undefined, '字段帮助提示必须带有问号按钮');
      await body({span, button, calls});
    } finally {
      reactHooks.useState = originalUseState;
      reactHooks.useRef = originalUseRef;
    }
  }

  it('opens the hover preview only after 250ms and cancels it when the pointer leaves', async () => {
    await withFieldHelp(async ({span, calls}) => {
      span.props.onMouseEnter();
      assert.deepEqual(calls, [], '悬停不得同步打开提示框');
      await wait(320);
      assert.deepEqual(calls, [true], '悬停 250ms 后应打开提示框');
    });
    await withFieldHelp(async ({span, calls}) => {
      span.props.onMouseEnter();
      span.props.onMouseLeave();
      await wait(320);
      assert.equal(calls.includes(true), false, '悬停延迟内移出必须取消打开');
    });
  });

  it('pins on the first click even during the hover delay and closes on the second', async () => {
    await withFieldHelp(({span, button, calls}) => {
      span.props.onMouseEnter();
      button.props.onClick(click);
      assert.deepEqual(calls, [true], '悬停延迟内点击应立即固定提示框');
      button.props.onClick(click);
      assert.deepEqual(calls, [true, false], '再次点击应关闭提示框');
    });
  });

  it('keeps a pinned tooltip open after the pointer leaves', async () => {
    await withFieldHelp(async ({span, button, calls}) => {
      span.props.onMouseEnter();
      button.props.onClick(click);
      span.props.onMouseLeave();
      await wait(320);
      assert.deepEqual(calls, [true], '固定展开后移出指针不应自动关闭');
    });
  });

  it('keeps a hover-only tooltip closed when Esc restores focus', async () => {
    await withFieldHelp(async ({span, button, calls}) => {
      span.props.onMouseEnter();
      await wait(320);
      assert.deepEqual(calls, [true], 'hover preview must be open first');
      button.props.onKeyDown({key: 'Escape', preventDefault() {}, stopPropagation() {}});
      assert.equal(calls.at(-1), false, 'Esc must close the tooltip');
      // Browsers fire focus synchronously from focus(); Esc restores focus to
      // the trigger, and that focus event must not count as a new open intent.
      button.props.onFocus();
      assert.deepEqual(calls, [true, false], 'Esc 恢复焦点不得重新打开提示框');
    });
  });

  it('opens immediately for keyboard focus instead of waiting for hover', async () => {
    await withFieldHelp(({button, calls}) => {
      button.props.onFocus();
      assert.deepEqual(calls, [true], '键盘聚焦应立即显示提示');
    });
  });
});

describe('Phase-15 UI acceptance regressions (D-001, D-002, D-007)', () => {
  const source = readFileSync(join(HERE, '..', 'client.js'), 'utf8');
  const between = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));

  it('labels the tested engine from the form when a failure payload omits it', () => {
    // D-002: a failed SQLite test used to be labelled "MySQL" because the
    // failure payload carries no dialect and the panel defaulted to MySQL.
    const failed = {
      ok: false,
      status: {reason: '数据库文件不存在或不可读：/tmp/missing.db'},
      checks: [{id: 'file', status: 'fail', label: '数据库文件', detail: '数据库文件不存在'}],
      error: {category: 'other', message: '数据库文件不存在或不可读：/tmp/missing.db', hint: ''},
    };
    const sqliteNodes = walk(expand(api.dbTestResultView(failed, false, undefined, {}, 'sqlite')));
    const sqliteTexts = sqliteNodes.filter((node) => typeof node.text === 'string').map((node) => node.text);
    assert.ok(sqliteTexts.includes('SQLite'), 'a SQLite failure must be labelled SQLite');
    assert.equal(sqliteTexts.includes('MySQL'), false, 'a SQLite failure must not be labelled MySQL');

    // Nothing known at all: say so instead of inventing an engine.
    const unknownNodes = walk(expand(api.dbTestResultView(failed, false, undefined, {})));
    const unknownTexts = unknownNodes.filter((node) => typeof node.text === 'string').map((node) => node.text);
    assert.equal(unknownTexts.includes('MySQL'), false, 'an unknown engine must not default to MySQL');
    assert.ok(unknownTexts.includes('未确认'), 'an unknown engine is reported as 未确认');
  });

  it('fails the in-app file browser closed when the host cannot list files (D-001)', () => {
    const browse = between('const browseDbPath', 'const openDbFileBrowser');
    assert.match(browse, /unavailable: true/, 'a capability error marks the browser unavailable');
    assert.match(browse, /entries: \[\]/, 'the unavailable state clears the list instead of showing an empty folder');
    assert.match(between('const openDbFileBrowser', 'const chooseDbBrowserEntry'), /unavailable: false/, 'each open resets the flag');
    // The dead control must be gone: exactly one "前往" button, and it lives in
    // the capable branch only.
    assert.equal((source.match(/'前往'/gu) ?? []).length, 1, 'exactly one Go button remains');
    assert.ok(source.indexOf("'前往'") > source.indexOf('dbFileBrowser.unavailable === true'), 'the Go button is rendered after the fail-closed branch');
  });

  it('derives the result-count badge from the selected project (D-007)', () => {
    // D-007: deleting the only project left "1 条结果" in the header because
    // the badge read a stale page payload.
    assert.match(
      source,
      /const totalResults = project === null \? 0 :/u,
      'no project selected must mean zero results in the header',
    );
  });
});
