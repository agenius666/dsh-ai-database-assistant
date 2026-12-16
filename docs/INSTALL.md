# Installation and Upgrade Guide

**English** | [简体中文](INSTALL.zh-CN.md)

This guide explains how to install, upgrade, uninstall, roll back, and troubleshoot AI Database Assistant (DSH Plugin).

**Applicable version:** `1.2.1`

AI Database Assistant runs as a plugin within DeepSeek Harness (DSH). It is not a standalone database client.

It provides AI-assisted read-only SQL analysis and comparison; there is no separate reconciliation task, rule editor or difference report.

## 1. System Requirements

| Component | Requirement |
|---|---|
| Supported platforms | **Windows and macOS** |
| DSH version | `>= 0.2.2-rc.1` |
| Node.js | `>= 22`; the built-in SQLite reader requires `>= 24` |
| Database account | A dedicated read-only account with only the necessary query permissions is recommended |
| Network | The device running DSH must be able to access the target database |
| External clients | Needed only for the command-line compatibility mode; built-in drivers need no external executable |

**Platform support:** This version officially supports Windows and macOS only. Linux is not officially supported.

**Runtime:** The plugin runs inside the DSH host process, so the effective Node.js version is the one your DSH installation provides; a separate Node.js installation is usually unnecessary. The plugin's overall floor is Node.js 22. The built-in SQLite reader requires Node.js 24+ because it depends on `node:sqlite`'s `setAuthorizer` write-blocking boundary; on Node.js 22 the plugin refuses the built-in SQLite driver with an explicit message and points to the `sqlite3` compatibility mode. When running installation commands locally, ensure that the required Node.js and npm environment is available.

### Database Drivers and Clients

| Database | Default on a new connection | Compatibility mode (CLI) | Default port |
|---|---|---|---|
| MySQL | Built-in `mysql2` 3.24.6 driver | `mysql` | 3306 |
| PostgreSQL | Built-in `pg` 8.23.1 driver | `psql` | 5432 |
| SQL Server | Built-in `tedious` 20.4.4 native TDS driver | `sqlcmd` | 1433 |
| Oracle | Built-in `oracledb` 26.0.0 Thin driver | `sqlplus` (required for Oracle 11.2) | 1521 (TCPS conventionally 2484) |
| SQLite | Built-in `node:sqlite` reader | `sqlite3` | — |

The plugin has five runtime dependencies: `mysql2` 3.24.6, `pg` 8.23.1, `oracledb` 26.0.0, `ssh2` 1.17.0 (SSH tunnels), and `tedious` 20.4.4. They are installed together with the plugin, and the built-in drivers need no external executable.

External command-line clients are needed **only** for the compatibility mode, and for SQLite on Node.js 22, where the built-in SQLite reader is unavailable because it requires Node.js 24+.

SQL Server uses the built-in `tedious` driver, one of the plugin’s built-in drivers. **You do not need to install `sqlcmd`** unless you select the compatibility mode.

`ssh2` works in pure JavaScript; its optional native acceleration module is not required, so SSH tunnels need no compiled binding.

The plugin can locate compatibility-mode clients through the system `PATH`. Alternatively, you can specify an absolute executable path in the database connection settings.

Windows does not necessarily include the SQLite command-line client. It is only needed for the SQLite compatibility mode; verify that `sqlite3.exe` is installed before selecting that mode.

For details, see [Database Support](DATABASES.md).

### Connection Security Defaults (TLS and SSH)

| Database | Available TLS modes |
|---|---|
| MySQL | `disabled`, `required`, `verify-ca`, `verify-identity` |
| PostgreSQL | `disabled`, `required`, `verify-ca`, `verify-identity` |
| SQL Server | `disabled`, `required`, `verify-identity` (`verify-ca` is refused) |
| Oracle | Plain TCP, TCPS `required`, TCPS `verify-dn` |

- **`required` means encryption only: it does not verify the server identity.** Never read "encrypted" as "verified".
- New MySQL, PostgreSQL, and SQL Server connections default to `verify-identity`. New Oracle Thin connections default to TCPS `required` (encryption only).
- Oracle `verify-dn` needs **both** a trust root (a Wallet directory, or the literal `SYSTEM` for the OS trust store) **and** the expected server DN (`oracleServerDn`).
- Every TLS failure fails closed. No mode downgrades to plaintext, and no error is retried with weaker settings.
- TLS client certificates and encrypted private keys are supported for the MySQL and PostgreSQL built-in drivers; the private-key passphrase is stored as a DSH credential reference (`tlsKeyPassphraseRef`).

SSH tunnels support password authentication or a private key, including an encrypted key with a passphrase. The SSH password and the key passphrase are stored in the DSH credential store and referenced by `sshPasswordRef` / `sshPrivateKeyPassphraseRef`; a plaintext secret in a source file is rejected. The SSH host fingerprint is **always** verified against the pinned fingerprint, and an unknown or changed host key is refused; the UI shows the observed fingerprint so that it can be confirmed explicitly. There is no "trust anything" path, and the tunnel forwards to `127.0.0.1` on a local ephemeral port.

Refused by design: Oracle Thin TCPS through the tunnel; a TNS alias combined with TCPS; and MySQL, PostgreSQL, or SQL Server **command-line** modes with strict identity verification through the tunnel, because the client would verify the local tunnel endpoint instead of the real server name. The built-in drivers keep the real server name, so built-in MySQL, PostgreSQL, and SQL Server connections with TLS identity verification through the tunnel are supported.

### SQL Server and Oracle Notes

- **SQL Server** connections use the built-in `tedious` driver and SQL authentication only; Windows integrated authentication is unavailable. Named instances are supported, but a named instance cannot be combined with a fixed port. `verify-ca` is refused; use `verify-identity`. The **Trust Server Certificate** switch belongs to the `sqlcmd` compatibility mode only.
- **Oracle 11.2** must use SQL*Plus: the built-in Thin driver rejects 11.2 with `NJS-138`, and the plugin offers an explicit switch to SQL*Plus without switching automatically. Existing Oracle connections without a driver mode keep their historical SQL*Plus mode.
- **Oracle password special characters:** SQL*Plus quoting applies only to the SQL*Plus path. The Thin driver receives the password as a separate credential field, so `@`, `/`, spaces, and quotes need no escaping there.

---

## 2. Installing the Plugin

Three installation methods are available. Using DSH's built-in plugin management feature is recommended.

### Option 1: Install Through DSH (Recommended)

1. Open DeepSeek Harness.
2. Navigate to **Plugins → Add plugin**.
3. Enter the package name:

```text
@agenius/dsh-ai-database-assistant
```

4. Follow the on-screen instructions to install and enable the plugin.
5. Restart DSH to complete plugin loading.

DSH's plugin manager performs managed installs with its own bundled package manager (pnpm) inside the DSH profile directory; you do not run it manually. npm is not used by the plugin manager and is described below only as the manual or development path.

**Build scripts on a first managed install**

The manager may report ignored dependency build scripts (`ERR_PNPM_IGNORED_BUILDS`) for `cpu-features@0.0.10`, `oracledb@26.0.0`, and `ssh2@1.17.0`. This is expected on a first install. DSH recognises the report and offers **Allow these scripts and retry**; approve it and let the retry finish. One in-app approval is usually enough, and no command line is required.

If the scripts are not approved, the built-in drivers still load and SSH tunnels still work: `ssh2` runs in pure JavaScript and `oracledb` runs in Thin mode. No compiled binding is required, and SSH does not depend on a compiler result. (The built-in SQLite reader is unaffected either way: it is part of Node.js 24+, not an installed package.)

After installation, **AI Database Assistant** should appear in the left sidebar. You should also be able to select the corresponding assistant from the preset list when creating a new conversation.

When DSH installs the package, the five runtime dependencies are installed along with it.

### Option 2: Install Using npm (Manual or Development Path)

The DSH plugin manager does not use npm. This option is for manual installs, local development, and offline copying.

To install the package from the command line, run:

```bash
npm install @agenius/dsh-ai-database-assistant
```

npm installs the plugin and its five runtime dependencies: `mysql2` 3.24.6, `pg` 8.23.1, `oracledb` 26.0.0, `ssh2` 1.17.0, and `tedious` 20.4.4.

**Important:** This command installs the npm package only. It does not automatically register the plugin in DSH.

After installation, you must still add and enable the plugin through **Plugins → Add plugin**.

### Option 3: Install From a Local ZIP or Source Directory

This method is suitable for offline deployment, local testing, or installation from GitHub source code.

Source archives typically do not include `node_modules`, so runtime dependencies must be installed first.

**Step 1: Download and extract**

Download the source ZIP from GitHub and extract it into the directory where you intend to install the plugin.

Project repository:

https://github.com/agenius666/dsh-ai-database-assistant

**Step 2: Install runtime dependencies**

Open a terminal and navigate to the extracted plugin directory.

macOS:

```bash
cd "/path/to/dsh-ai-database-assistant"
npm ci --omit=dev
```

Windows PowerShell:

```powershell
Set-Location "C:\path\to\dsh-ai-database-assistant"
npm ci --omit=dev
```

Replace the example path with your actual installation directory.

If the directory does not contain `package-lock.json`, use:

```bash
npm install --omit=dev
```

Using an official source package that includes `package-lock.json` is recommended so that the locked dependency versions can be installed.

**Step 3: Enable the plugin in DSH**

1. Open **Plugins → Add plugin**.
2. Select the local plugin directory where the runtime dependencies were installed.
3. Add and enable the plugin.
4. Restart DSH.

**Important notes:**

Installing from a local ZIP or source directory does not automatically generate `node_modules`.

If runtime dependencies have not been installed, an engine may report that its built-in driver is missing (for example `tedious` for SQL Server). Reinstall or update the plugin from the DSH plugin manager, allow the install scripts when prompted, then restart DSH. If you manage the plugin from a local development directory instead, run `npm ci --omit=dev` in that directory. Modifying the plugin source code is not necessary.

External command-line clients are needed only if you use the command-line compatibility mode.

---

## 3. Verifying the Installation

Complete the following checks after the first installation.

### Verify Plugin Loading

Confirm that:

- **AI Database Assistant** appears in the DSH sidebar.
- The **AI Database Assistant** preset is available when creating a new conversation.
- The plugin workspace opens correctly.
- Project, database connection, and query result pages are displayed normally.

### Verify Database Connectivity

1. Create a test project.
2. Select a database engine.
3. Enter the database connection information.
4. Choose the connection mode. New connections use the built-in driver by default; only the command-line compatibility mode needs a client executable, and an absolute path can be specified when the client is not on `PATH`.
5. Configure TLS or an SSH tunnel only if the environment requires them.
6. Optionally click **Test connection** to check the values currently in the form. This test uses the form values (including a secret that has not been saved) and writes nothing: no connection, status, or credential is stored.
7. Click **Save connection**. Saving stores the configuration only; a newly saved connection is listed as **not tested**, even when the draft test passed.
8. In the connection list, click **Test connection** on the saved connection and wait for its status to become **available**.

A saved connection is not usable for queries until this test succeeds and its status is **available**.

A failed TLS handshake, an unconfirmed SSH host fingerprint, or a missing driver dependency fails the test; the plugin does not retry with weaker security settings.

For the initial test, use a dedicated test account with minimum read permissions. Do not use a production database administrator account.

### Verify Result Exports

If you plan to use the export feature:

1. Select an export directory in the project's delivery settings.
2. Execute a read-only query.
3. Confirm that the query result is complete.
4. Click **Export**.
5. Verify that XLSX, CSV, and SQL files are generated correctly.

An incomplete (truncated) result refuses a complete export. If XLSX is requested, the result must also fit within the XLSX limit of 1,048,576 rows per worksheet, including the header; CSV and SQL exports are independent of that limit.

The plugin may reject exports if the result is incomplete, the export directory has not been authorized, or the saved data snapshot has been cleaned up.

After installation, continue with the [User Guide](USAGE.md).

---

## 4. Upgrading the Plugin

Upgrading to a new stable release through DSH's plugin management feature is recommended.

### V1.2.1 Host compatibility

- On current DSH Hosts, the workbench uses the Peer admitted by WebServer; on older Hosts, it retains the legacy `connection.requestRejection` fallback. Every workbench route explicitly requires authentication and fails closed when neither mechanism is available.
- Existing projects, saved connections and query results need no migration. The update does not change SQL read-only enforcement or the Windows/macOS path rules.
- SQL Server uses `tedious` 20.4.4, which includes the GHSA-2mw9-3rwf-qwcg security fix. Keep the lockfile-aligned dependency when installing from source.

### Before Upgrading

To reduce the risk of data loss, complete the following steps before upgrading:

1. Record the current plugin version.
2. Back up project configurations and historical query results.
3. Check the Node.js and DSH compatibility requirements of the new version.
4. Review the new release's changelog and known limitations.

Plugin data is typically stored in the user's home directory:

```text
~/.dsh/ai-database-assistant/
```

The actual location may vary depending on DSH configuration and the runtime environment. Use the actual configured data directory as the source of truth.

**Back up the entire data directory after stopping relevant plugin operations, rather than backing up individual configuration files only.**

Files previously exported to other locations should be backed up separately when necessary.

### Performing the Upgrade

Update the plugin through the DSH plugin management interface and follow the on-screen instructions.

If the plugin manager reports ignored build scripts during the upgrade, approve **Allow these scripts and retry** as described in Section 2. No command line is required.

If you installed the plugin from a local source directory, replace the source with the complete target version and reinstall the runtime dependencies according to that version's dependency declarations.

Restart DSH after the upgrade.

### After Upgrading

Verify that:

- The correct plugin version is displayed.
- Existing projects are still accessible.
- Database connection configurations remain intact.
- Oracle connections created before this release keep their historical SQL*Plus mode when no driver mode is stored.
- Historical query results are accessible.
- Export directory configurations remain valid.
- Database connection tests succeed.
- Query and export features work correctly.

A normal upgrade generally does not intentionally delete existing project data. However, retaining a pre-upgrade backup is recommended in case recovery becomes necessary.

---

## 5. Uninstalling the Plugin

Uninstalling the plugin and deleting project data are two separate operations.

### Uninstalling the Plugin Only

Uninstall or disable the plugin through the DSH Plugins management interface, then restart DSH as instructed.

Under normal circumstances, uninstalling the plugin does not automatically remove project configurations, historical query results, or previously exported files.

### Completely Removing Project Data

If you are certain that existing data is no longer required, you may manually clean up the plugin's data directory after creating a backup.

The default location is typically:

```text
~/.dsh/ai-database-assistant/
```

Verify the actual directory location and its contents before taking action. Make sure that no project configurations, historical query results, or other files need to be retained.

**Warning: Manually deleting the data directory may cause irreversible data loss. Do not proceed without verifying your backups.**

---

## 6. Rolling Back to an Earlier Version

If a new release introduces compatibility problems, consider rolling back to a previously used version.

However, **an older version may not be able to read data formats saved by a newer version**.

The recommended rollback procedure is:

1. Identify the target version and its runtime requirements.
2. Back up the current plugin data directory.
3. Check whether the target version is compatible with existing configurations and data formats.
4. Reinstall the target version through DSH plugin management or the corresponding installation package.
5. Restart DSH.
6. Verify projects, database connections, queries, and exports.

If the older version cannot recognize the current data, consider restoring a backup created before the upgrade.

Do not delete or overwrite the current data directory without a backup.

---

## 7. Troubleshooting

### The Plugin Does Not Appear After Installation

Check that:

- The plugin was installed successfully.
- The plugin is enabled in **Plugins**.
- DSH has been restarted.
- All plugin runtime dependencies are installed.

If the plugin still fails to load, inspect DSH's plugin loading error messages.

### A Managed Install Reports Ignored Build Scripts

On a first managed install, DSH may report ignored dependency build scripts (`ERR_PNPM_IGNORED_BUILDS`) for `cpu-features@0.0.10`, `oracledb@26.0.0`, and `ssh2@1.17.0`. The plugin manager offers **Allow these scripts and retry**; approve it and let the retry complete, then restart DSH.

Approval is not a compiler requirement. Whether or not the scripts run, the built-in drivers load and SSH tunnels work, because `ssh2` falls back to pure JavaScript and `oracledb` uses Thin mode. No compiled binding is required. The built-in SQLite reader is unaffected either way, because it is part of Node.js 24+ rather than an installed package.

If you install from a local development directory with npm instead, run `npm ci --omit=dev` there.

### Database Client Not Found

MySQL, PostgreSQL, SQL Server, Oracle, and SQLite do not need an external client when the built-in driver is used. Only the command-line compatibility mode needs the corresponding client executable.

Verify that:

- The required client is installed, if the compatibility mode is selected.
- The client executable works correctly.
- The client version is compatible with the target database.
- The system `PATH` is configured correctly, or an absolute executable path has been provided.

You can specify the executable path under **Edit Connection → Client Executable**. `sqlcmd` is only needed for the SQL Server compatibility mode.

### MySQL ERROR 2059: mysql_native_password Cannot Be Loaded

This error can only come from the `mysql` command-line compatibility mode, where the local client cannot load the authentication plugin used by the server-side database account. The built-in `mysql2` driver supports `mysql_native_password` accounts without any client authentication plugin, so it cannot produce this error.

If you encounter this error, switch the connection back to the built-in driver first. If you must keep the compatibility mode, follow these troubleshooting steps:

1. Check the version of the `mysql` client actually being used.
2. Identify the authentication method configured for the server-side database account.
3. Select a client compatible with that authentication method.
4. Enter the client's absolute executable path in the plugin connection settings.
5. Save the connection, then run the connection test on the saved connection again.

For legacy environments that still require `mysql_native_password`, check whether a MySQL 8.4 client or another compatible client meets your requirements.

On macOS, you can select a compatible `mysql` client based on your installed Homebrew packages.

On Windows, you can specify the full path to the appropriate `mysql.exe`.

**Important:** Do not change a production database account's authentication method solely to eliminate a connection error. Any server-side modification should undergo compatibility and security assessment.

### SQL Server Reports a Missing Driver

SQL Server uses the built-in `tedious` driver, one of the plugin’s built-in drivers, and does not require `sqlcmd` unless you use the compatibility mode.

If the engine reports that its driver is missing, reinstall or update the plugin from the DSH plugin manager, allow the install scripts when prompted, then restart DSH. If you manage the plugin from a local development directory, open a terminal in that directory and run:

```bash
npm ci --omit=dev
```

Then reload the DSH plugin.

### SQLite Reports That sqlite3 Is Missing

`sqlite3` is only needed for the SQLite command-line compatibility mode. The built-in SQLite reader requires Node.js 24+ and does not use `sqlite3`.

If you want the built-in reader, run DSH on Node.js 24+. On Node.js 22 the plugin refuses the built-in SQLite driver with an explicit message and points to the `sqlite3` compatibility mode; install `sqlite3` and select that mode instead.

Windows users can enter the absolute path to `sqlite3.exe` in the connection settings.

### Database Connection Test Fails

Check the following:

- Whether the database service is running normally
- Whether the host and port are correct
- Whether network and firewall settings permit connections
- Whether the username and password are correct
- Whether the account has the required database read permissions
- Whether the selected connection mode is available: the built-in driver on this DSH Host, or the command-line compatibility client

**Saving a database connection configuration does not test it.** A newly saved connection is shown as **not tested**.

Run the connection test on the saved connection; only a connection whose status is **available** can be used for queries.

### TLS Connection Fails

Check the configured TLS mode against the server certificate:

- `required` means encryption only. It does not verify the server identity, so a failure to verify identity is not expected to be fixed by staying on `required`.
- Every TLS failure fails closed: the plugin does not downgrade to plaintext and does not retry with weaker settings.
- SQL Server refuses `verify-ca`; select `verify-identity` instead.
- Oracle `verify-dn` needs a trust root (a Wallet directory, or the literal `SYSTEM` for the OS trust store) and the expected server DN.
- For MySQL and PostgreSQL with a client certificate, provide the private key and, when the key is encrypted, its passphrase as a DSH credential reference.

### SSH Tunnel Is Refused

- Authentication supports a password or a private key, including an encrypted key with a passphrase. The SSH password and the key passphrase are stored as DSH credential references; a plaintext secret in a source file is rejected.
- The SSH host fingerprint is always verified. An unknown or changed host key is refused, and the UI shows the observed fingerprint so that you can confirm it explicitly. There is no "trust anything" path.
- Refused by design: Oracle Thin TCPS through the tunnel; a TNS alias combined with TCPS; and MySQL, PostgreSQL, or SQL Server command-line modes with strict identity verification through the tunnel. Select the built-in driver for strict TLS identity verification over a tunnel.

### Why Is My Query Result Incomplete?

When a query reaches a row count limit, byte size limit, another execution restriction, or the configured query timeout, the plugin marks its result as incomplete.

A running query cannot be cancelled by the user; it stops at the configured query timeout (default 30 s) or a row or byte limit. There is no cancel button and no cancel API.

Try narrowing the date range, adding filters, or performing aggregation first.

An incomplete (truncated) result refuses a complete export.

### Why Can't I Export Files?

Check that:

- The query result is complete.
- If XLSX is requested, the result fits within the XLSX limit of 1,048,576 rows per worksheet, including the header; CSV and SQL exports are independent of that limit.
- An export directory has been authorized for the project.
- The export directory is accessible.
- Historical result data still exists.
- No conflicting file with the same name prevents the operation.
- The requested operation complies with file safety restrictions.

### Projects Fail to Load After an Upgrade

Do not immediately delete or recreate the data directory.

Check DSH error messages and determine whether the problem involves damaged project configurations, incompatible data formats, or abnormal file permissions.

If project configuration corruption is detected, the plugin may reject further reading or writing to prevent the original data from being overwritten.

Back up the existing files before attempting repairs or restoring a historical backup.

---

## 8. Downloads and Support

**npm package**

```text
@agenius/dsh-ai-database-assistant
```

**GitHub source code and issue reporting**

https://github.com/agenius666/dsh-ai-database-assistant

When reporting an issue, include the plugin version, operating system, DSH version, database engine, steps to reproduce, and sanitized error messages.

Do not submit database passwords, API keys, connection credentials, or complete logs containing sensitive data in public GitHub Issues.

---

## 9. Related Documentation

- [Project Overview](../README.md)
- [User Guide](USAGE.md)
- [Database Support](DATABASES.md)
- [Plugin Details](DETAIL.md)
- [Changelog](../CHANGELOG.md)

## 10. License

This project is licensed under the [Apache License 2.0](../LICENSE).

For copyright information and third-party license notices, see [NOTICE](../NOTICE).
