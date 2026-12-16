/**
 * Unit tests for the phase-10 connection options at the driver boundary.
 *
 * These do not open a database: they verify the exact option mapping that the
 * service/runner hand to mysql2, pg, tedious, oracledb Thin and the CLI
 * clients, including the connect/query timeout split and the transient TLS
 * key passphrase.
 *
 * @module test/connection-options.test
 */
import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {ReadOnlyRunner, resolveConnectTimeout, resolveQueryTimeout} from '../src/db/read.js';
import {buildMysqlTls} from '../src/db/mysql-tls.js';
import {mysqlCustomConnectionOptions} from '../src/db/adapters/mysql2.js';
import {buildPostgresTls} from '../src/db/postgres-tls.js';
import {buildSqlServerTls} from '../src/db/sqlserver-tls.js';
import {buildSqlServerNativeConfig} from '../src/db/sqlserver-native.js';
import {buildOracleConnect, oracleCliTarget, oracleConnectTypeOf, oracleSidDescriptor} from '../src/db/oracle-connect.js';
import {buildTemplate} from '../src/db/dialects.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});
const DEFAULTS = Object.freeze({timeoutMs: 30_000, maxRows: 200, maxBytes: 8 * 1024 * 1024, graceMs: 5_000});

describe('connect/query timeout split', () => {
  it('caps connect and query independently and keeps legacy defaults', () => {
    assert.equal(resolveConnectTimeout({}, DEFAULTS), 30_000);
    assert.equal(resolveConnectTimeout({connectTimeoutMs: 5_000}, DEFAULTS), 5_000);
    assert.equal(resolveConnectTimeout({connectTimeoutMs: 90_000}, DEFAULTS), 30_000, 'runner default is the ceiling');
    assert.equal(resolveQueryTimeout({}, 5_000, DEFAULTS), 5_000);
    assert.equal(resolveQueryTimeout({queryTimeoutMs: 2_000}, 5_000, DEFAULTS), 2_000);
    assert.equal(resolveQueryTimeout({queryTimeoutMs: 2_000}, 1_000, DEFAULTS), 1_000, 'a request may lower the ceiling');
    assert.equal(resolveQueryTimeout({queryTimeoutMs: 60_000}, undefined, DEFAULTS), 30_000, 'default applies when unset');
  });
});

describe('MySQL TLS and custom parameters', () => {
  it('passes a transient key passphrase and a TLS server-name override', () => {
    const tls = buildMysqlTls({
      dialect: 'mysql', tlsMode: 'verify-identity', tlsServerName: 'db.internal',
    }, {tlsKeyPassphrase: 'unlock'});
    assert.equal(tls.mode, 'verify-identity');
    assert.equal(tls.serverName, 'db.internal');
    assert.equal(tls.ssl.passphrase, 'unlock');
    assert.equal(tls.ssl.rejectUnauthorized, true);
  });

  it('maps only verified custom parameters and rejects silent ones', () => {
    assert.deepEqual(mysqlCustomConnectionOptions({customParams: {timezone: '+08:00', appName: 'dsh'}}), {
      timezone: '+08:00', connectAttributes: {app_name: 'dsh'},
    });
    assert.throws(() => mysqlCustomConnectionOptions({customParams: {timezone: 'Asia/Shanghai'}}), /timezone/);
    assert.throws(() => mysqlCustomConnectionOptions({customParams: {sslmode: 'disable'}}), /无法应用/);
  });

  it('rejects TLS server name with encryption disabled', () => {
    assert.throws(() => buildMysqlTls({dialect: 'mysql', tlsMode: 'disabled', tlsServerName: 'x'}), /TLS 模式为禁用/);
  });
});

describe('PostgreSQL TLS', () => {
  it('passes server name and passphrase without disabling identity verification', () => {
    const tls = buildPostgresTls({dialect: 'postgres', tlsMode: 'verify-identity', tlsServerName: 'db.internal'}, {tlsKeyPassphrase: 'unlock'});
    assert.equal(tls.serverName, 'db.internal');
    assert.equal(tls.ssl.servername, 'db.internal');
    assert.equal(tls.ssl.passphrase, 'unlock');
    assert.notEqual(tls.ssl.rejectUnauthorized, false);
    assert.equal(tls.ssl.checkServerIdentity, undefined);
  });

  it('keeps verify-ca chain-only behaviour explicit', () => {
    const tls = buildPostgresTls({dialect: 'postgres', tlsMode: 'verify-ca'});
    assert.equal(typeof tls.ssl.checkServerIdentity, 'function');
    assert.equal(tls.ssl.checkServerIdentity(), undefined);
  });
});

describe('SQL Server config', () => {
  it('uses a named instance without a port and keeps the certificate name', () => {
    const {config} = buildSqlServerNativeConfig({
      dialect: 'sqlserver', host: 'sql.example.com', port: 1433, database: 'app', user: 'reader',
      sqlserverInstance: 'SQLEXPRESS', tlsMode: 'verify-identity', tlsServerName: 'cert.example.com',
      customParams: {appName: 'dsh-test'},
    }, {timeoutMs: 12_000, connectTimeoutMs: 4_000});
    assert.equal(config.options.instanceName, 'SQLEXPRESS');
    assert.equal(config.options.port, undefined);
    assert.equal(config.options.serverName, 'cert.example.com');
    assert.equal(config.options.appName, 'dsh-test');
    assert.equal(config.options.connectionTimeout, 4_000);
    assert.equal(config.options.requestTimeout, 12_000);
  });

  it('rejects named instance over SSH and unknown custom params', () => {
    assert.throws(() => buildSqlServerNativeConfig({
      dialect: 'sqlserver', host: 'sql', sqlserverInstance: 'X', sshTunnelActive: true, sshTunnelLocalPort: 1234,
    }), /SSH 隧道/);
    assert.throws(() => buildSqlServerNativeConfig({
      dialect: 'sqlserver', host: 'sql', customParams: {useUTC: 'true'},
    }), /无法应用/);
  });

  it('does not offer verify-ca as a supported TLS mode', () => {
    assert.throws(() => buildSqlServerTls({dialect: 'sqlserver', tlsMode: 'verify-ca'}), /不支持/);
  });
});

describe('Oracle target builders', () => {
  const base = Object.freeze({dialect: 'oracle', host: 'ora.example.com', port: 1521, user: 'reader'});

  it('builds service, SID, TNS alias and descriptor targets for Thin', () => {
    const service = buildOracleConnect({...base, oracleConnectType: 'service', database: 'ORCLPDB1', oracleTlsMode: 'disabled'});
    assert.equal(service.connectString, 'ora.example.com:1521/ORCLPDB1');
    assert.equal(service.tlsMode, 'disabled');

    const sid = buildOracleConnect({...base, oracleConnectType: 'sid', sid: 'ORCL', oracleTlsMode: 'disabled'});
    assert.equal(sid.connectString, oracleSidDescriptor('tcp', 'ora.example.com', 1521, 'ORCL'));

    const tns = buildOracleConnect({...base, oracleConnectType: 'tns', oracleTnsAlias: 'ORCL_ALIAS', oracleConfigDir: '/tmp/tns', oracleTlsMode: 'disabled'});
    assert.equal(tns.connectString, 'ORCL_ALIAS');
    assert.equal(tns.options.configDir, '/tmp/tns');

    const tcps = buildOracleConnect({...base, oracleConnectType: 'descriptor', oracleConnectString: 'tcps://ora.example.com:2484/ORCLPDB1', oracleTlsMode: 'required'});
    assert.match(tcps.connectString, /^tcps:/);
    assert.equal(tcps.tlsMode, 'required');
  });

  it('refuses a TNS alias while claiming TCPS instead of silently trusting it', () => {
    assert.throws(() => buildOracleConnect({...base, oracleConnectType: 'tns', oracleTnsAlias: 'ALIAS', oracleConfigDir: '/tmp', oracleTlsMode: 'required'}), /无法验证/);
  });

  it('supports SYSTEM as the Thin trust root for verify-dn', () => {
    const connect = buildOracleConnect({...base, port: 2484, oracleConnectType: 'service', database: 'SVC', oracleTlsMode: 'verify-dn', oracleWalletPath: 'SYSTEM', oracleServerDn: 'CN=db'});
    assert.equal(connect.options.walletLocation, 'SYSTEM');
    assert.equal(connect.options.sslServerCertDN, 'CN=db');
    assert.match(connect.connectString, /^tcps:\/\//);
  });

  it('builds all four SQL*Plus targets, with TNS_ADMIN for alias mode', () => {
    assert.equal(oracleCliTarget({...base, oracleConnectType: 'service', database: 'SVC'}).connectTarget, 'ora.example.com:1521/SVC');
    assert.equal(oracleCliTarget({...base, oracleConnectType: 'sid', sid: 'ORCL'}).connectTarget, oracleSidDescriptor('tcp', 'ora.example.com', 1521, 'ORCL'));
    const tns = oracleCliTarget({...base, oracleConnectType: 'tns', oracleTnsAlias: 'ALIAS', oracleConfigDir: '/tmp/tns'});
    assert.equal(tns.connectTarget, 'ALIAS');
    assert.equal(tns.env.TNS_ADMIN, '/tmp/tns');
    const descriptor = oracleCliTarget({...base, oracleConnectType: 'descriptor', oracleConnectString: '(DESCRIPTION=(ADDRESS=(PROTOCOL=TCPS)(HOST=h)(PORT=2484))(CONNECT_DATA=(SERVICE_NAME=S)))'});
    assert.equal(descriptor.connectTarget, '(DESCRIPTION=(ADDRESS=(PROTOCOL=TCPS)(HOST=h)(PORT=2484))(CONNECT_DATA=(SERVICE_NAME=S)))');
  });

  it('derives legacy modes without migrating fields', () => {
    assert.equal(oracleConnectTypeOf({oracleConnectString: 'ALIAS'}), 'tns');
    assert.equal(oracleConnectTypeOf({oracleConnectString: '(DESCRIPTION=...)'}), 'descriptor');
    assert.equal(oracleConnectTypeOf({sid: 'ORCL'}), 'sid');
    assert.equal(oracleConnectTypeOf({}), 'service');
  });
});

describe('CLI templates for named instance and TNS', () => {
  it('uses host\\instance for sqlcmd and no port', () => {
    const template = buildTemplate({dialect: 'sqlserver', host: 'sql', port: 1433, sqlserverInstance: 'SQLEXPRESS', user: 'u'}, {});
    const at = template.argv.indexOf('-S');
    assert.equal(template.argv[at + 1], 'sql\\SQLEXPRESS');
  });

  it('refuses named instance over SSH in the CLI too', () => {
    assert.throws(() => buildTemplate({dialect: 'sqlserver', host: 'sql', sqlserverInstance: 'X', sshTunnelActive: true, sshTunnelLocalPort: 1234}), /SQL Browser/);
  });
});

describe('runner wiring', () => {
  it('hands the connect budget, query budget and passphrase to the adapter', async () => {
    const seen = [];
    const adapter = {
      id: 'test:adapter', dialect: 'mysql', mode: 'native',
      capabilities: {},
      async probe() { return {available: true, enforcement: 'session'}; },
      async connect(connection, context) { seen.push({connection, context}); return {state: {}}; },
      async query() { return {columns: ['x'], rows: [{x: 1}], exitCode: 0}; },
      async streamRead() { return {columns: ['x'], rows: [{x: 1}], exitCode: 0}; },
      async cancel() {},
      async close() {},
    };
    let secrets = 0;
    const runner = new ReadOnlyRunner({
      adapters: {'mysql:mysql2': adapter},
      nativeEnabled: {mysql: true},
      defaults: DEFAULTS,
      spawn: () => { throw new Error('no cli'); },
      resolveExecutable: async (command) => command,
      logger,
      resolveSecret: async (ref) => { secrets += 1; return ref === 'ref_key' ? 'unlock' : undefined; },
    });
    const result = await runner.run({
      dialect: 'mysql', driverMode: 'native', host: 'db', port: 3306, user: 'u', database: 'd',
      connectTimeoutMs: 4_000, queryTimeoutMs: 7_000, tlsKeyPassphraseRef: 'ref_key',
    }, {sql: 'SELECT 1 AS x', password: 'p', maxRows: 1});
    assert.equal(result.rows[0].x, 1);
    assert.equal(secrets, 1);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].context.timeoutMs, 4_000);
    assert.equal(seen[0].context.queryTimeoutMs, 7_000);
    assert.equal(seen[0].context.tlsKeyPassphrase, 'unlock');
    assert.equal(seen[0].connection.tlsKeyPassphrase, undefined, 'passphrase never copied onto the connection');
  });
});
