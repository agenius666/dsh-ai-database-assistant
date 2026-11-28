# Database Support

**English** | [简体中文](DATABASES.zh-CN.md)

This document describes the database engines supported by AI Database Assistant (DSH Plugin), their connection methods, driver and client dependencies, access permissions, and known limitations.

**Applicable version:** `1.2.0`  
**Supported platforms:** Windows and macOS  
**Runtime:** DeepSeek Harness (DSH)  
**Node.js:** `>= 22`; the built-in SQLite reader requires Node.js `>= 24`

This release officially supports five database engines: **MySQL, PostgreSQL, SQL Server, Oracle, and SQLite**.

Other database engines are not currently supported. Linux is also outside the officially supported platform scope.

The product scope is **AI-assisted read-only SQL analysis and comparison; no separate reconciliation task, rule editor or difference report**.

---

## 1. Supported Databases

| Database | Default on a new connection | Compatibility mode (CLI) | Default port | Read-only mechanism |
|---|---|---|---|---|
| MySQL | Built-in `mysql2` 3.24.6 driver | `mysql` client | 3306 | Read-only session |
| PostgreSQL | Built-in `pg` 8.23.1 driver | `psql` client | 5432 | Read-only transaction |
| SQL Server | Built-in `tedious` 20.3.9 native TDS driver | `sqlcmd` client | 1433 | Read-only SQL validation |
| Oracle | Built-in `oracledb` 26.0.0 Thin driver | `sqlplus` client (required for Oracle 11.2) | 1521 (TCPS conventionally 2484) | SQL and client-command validation |
| SQLite | Built-in `node:sqlite` reader | `sqlite3` client | — (local file) | Read-only database access and statement validation |

**Connection methods:**

- **Built-in driver (default):** Every engine has a built-in driver where the runtime provides it, and a new connection defaults to it. The built-in drivers do not need an externally installed executable. SQLite is the one runtime-gated case: its reader is part of Node.js 24+, so on Node.js 22 a new SQLite connection defaults to the `sqlite3` compatibility mode.
- **Command-line compatibility mode:** Each engine can alternatively run through a local command-line client. This is the historical connection path and is needed only when the built-in driver cannot be used.
- **MySQL:** The built-in `mysql2` driver connects directly; the `mysql` client is used only in compatibility mode.
- **PostgreSQL:** The built-in `pg` driver connects directly; the `psql` client is used only in compatibility mode.
- **SQL Server:** The built-in `tedious` driver is the native TDS driver and one of the plugin’s built-in drivers; `sqlcmd` is used only in compatibility mode.
- **Oracle:** The built-in `oracledb` Thin driver is the default for new connections. **Oracle 11.2 must use SQL*Plus**: Thin rejects 11.2 with `NJS-138`, the interface explains this and offers an explicit "switch to SQL*Plus" action, nothing switches automatically, and the stored choice is never migrated. Existing connections without a driver mode keep their historical SQL*Plus mode.
- **SQLite:** The built-in `node:sqlite` reader requires Node.js 24+ because it needs the `setAuthorizer` write-blocking boundary. On Node.js 22 the plugin refuses the built-in SQLite driver with an explicit message and points to the `sqlite3` compatibility mode; it does not silently weaken protection.

Query restrictions and client behavior may differ across database engines.

The tables, columns, and data accessible to the plugin also depend on the permissions assigned to the database account.

---

## 2. Database Accounts and Access Permissions

AI Database Assistant is designed for read-only queries. It does not provide database write operations, DDL, or stored procedure execution.

The plugin validates SQL statements before execution and restricts certain potentially dangerous operations that could affect databases or host files.

However, **application-level read-only validation does not replace database-enforced access controls**.

### Recommended Account Configuration

Follow the principle of least privilege when configuring database accounts:

1. Create a dedicated account for data analysis or auditing.
2. Grant read permissions only to the required databases, schemas, and tables.
3. Prefer `SELECT` privileges or the equivalent database-provided read-only roles.
4. Avoid granting unnecessary INSERT, UPDATE, DELETE, or DDL permissions.
5. Do not grant elevated permissions for file operations, database administration, backup, or recovery.
6. Enable appropriate database access auditing and logging according to organizational security requirements.

For production databases, a database administrator should assign permissions based on actual business requirements.

**Do not connect the plugin directly using a database administrator account.**

---

## 3. Driver and Client Requirements

### Built-in Drivers and Command-Line Clients

| Database | Built-in driver (default) | Command-line compatibility client | Client installation |
|---|---|---|---|
| MySQL | `mysql2` 3.24.6 | `mysql` / `mysql.exe` | Only for compatibility mode |
| PostgreSQL | `pg` 8.23.1 | `psql` / `psql.exe` | Only for compatibility mode |
| SQL Server | `tedious` 20.3.9 | `sqlcmd` / `sqlcmd.exe` | Only for compatibility mode |
| Oracle | `oracledb` 26.0.0 (Thin) | `sqlplus` / `sqlplus.exe` | Only for compatibility mode; required for Oracle 11.2 |
| SQLite | `node:sqlite` (Node.js 24+) | `sqlite3` / `sqlite3.exe` | Only for compatibility mode; required on Node.js 22 |

The MySQL, PostgreSQL, SQL Server, and Oracle built-in drivers are installed as runtime dependencies together with the plugin and need no separately installed client executable; the SQLite reader is built into Node.js rather than installed by npm. If a built-in driver dependency is missing, the driver for that engine cannot load.

External command-line clients are needed **only** for the command-line compatibility mode, and for SQLite on Node.js 22 because the built-in SQLite reader requires Node.js 24+. The overall runtime floor remains Node.js 22.

If you install the plugin from a local source ZIP or source directory, first run the following command inside the plugin directory:

```bash
npm ci --omit=dev
```

For detailed instructions, see the [Installation and Upgrade Guide](INSTALL.md).

### Specifying a Client Executable Path

The plugin supports two ways to locate the command-line clients used by the compatibility mode:

- **Automatic discovery:** Leave the client executable path empty. The plugin searches the system `PATH`.
- **Manual configuration:** Specify the absolute executable path under **Edit Connection → Client Executable**.

For example, on macOS:

```text
/opt/homebrew/bin/mysql
```

On Windows:

```text
C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe
```

These are example paths. The actual locations depend on your installation method and system configuration.

If multiple versions of a database client are installed, specifying the intended version explicitly is recommended. This helps avoid incompatibilities caused by the order of directories in `PATH`. The client executable path applies only to the compatibility mode; the built-in drivers do not use it.

---

## 4. Database-Specific Connection Details

### MySQL

New MySQL connections use the built-in `mysql2` driver. The local `mysql` command-line client is used only in compatibility mode.

A typical connection requires:

- Host
- Port
- Username
- Password
- Database name

The built-in driver supports the TLS modes listed in the TLS section below, a custom CA file, an optional client certificate and key, and `tlsServerName` when the certificate name differs from the host. Two custom connection parameters are accepted: `timezone` (`local`, `Z`, or a `±HH:MM` offset such as `+08:00`) and `appName`.

**Authentication compatibility**

The built-in `mysql2` driver supports accounts that use `mysql_native_password` without any client authentication plugin.

The following error can therefore only come from the `mysql` command-line compatibility mode:

```text
ERROR 2059 (HY000): Authentication plugin 'mysql_native_password' cannot be loaded
```

In compatibility mode it means that the local client cannot load the authentication plugin used by the server-side database account. Some newer MySQL clients no longer provide support for `mysql_native_password`, while certain older database accounts still use this authentication method.

If you see this error, switch the connection back to the built-in driver, which handles these accounts directly. If you must keep the compatibility mode, follow these steps:

1. Identify the version of the `mysql` client actually being used.
2. Check the authentication plugin configured for the server-side account.
3. Select a client compatible with the server's authentication method.
4. Specify that client's absolute executable path in the plugin connection settings.
5. Save the connection, then run **Test connection** again.

For environments that still use `mysql_native_password`, check whether MySQL 8.4 or another compatible client meets the connection requirements.

On macOS, you may be able to install a compatible client through Homebrew, depending on package availability:

```bash
brew install mysql-client@8.4
```

The executable path may be:

```text
/opt/homebrew/opt/mysql-client@8.4/bin/mysql
```

These compatibility steps apply to the command-line mode only. Windows users can install a compatible MySQL client and specify the full path to the corresponding `mysql.exe`.

**Important:** Do not modify the authentication method of a production database account solely to resolve client compatibility issues. Server-side authentication changes should undergo appropriate security and compatibility assessments.

### PostgreSQL

New PostgreSQL connections use the built-in `pg` driver. The local `psql` client is used only in compatibility mode.

Typical connection information includes:

- Host and port
- Database name
- Username and password
- Schema, when required

The built-in driver supports the TLS modes listed in the TLS section below, together with a custom CA file, an optional client certificate and key, and `tlsServerName`. `application_name` is accepted as a custom connection parameter.

The plugin restricts each request to one read-only `SELECT`. The compatibility mode executes that statement through `psql` in a read-only transaction.

For analysis tasks, grant read permissions only to the required schemas and tables. Avoid using privileged database accounts.

### SQL Server

SQL Server connections use the plugin's built-in `tedious` 20.3.9 native TDS driver, one of the plugin’s built-in drivers.

**The SQL Server command-line tool `sqlcmd` is not required.** It is used only in the command-line compatibility mode.

**Authentication:** SQL authentication only. Windows integrated authentication is unavailable because the built-in driver has no SSPI path.

**Named instances:** Named instances are supported through `instanceName` (the `sqlcmd` compatibility mode uses `host\instance`). A named instance and a fixed port cannot be combined: providing both is rejected.

Key capabilities include:

- Native SQL Server connectivity
- Distinguishing NULL values from empty strings
- Support for high-precision numeric values
- Read-only SQL validation
- Configurable TLS verification

**TLS modes**

The available modes are `disabled`, `required`, and `verify-identity`; chain-only verification is deliberately not offered for SQL Server because the driver has no switch for it. `required` means encryption only and does not verify the server identity. A custom CA can be supplied for chain verification, and `tlsServerName` overrides the certificate name; the built-in driver accepts a custom CA only, not client certificates or keys. A self-signed server therefore needs its CA file together with `verify-identity`, or an explicit choice of `required`.

**Trust Server Certificate**

The **Trust Server Certificate** switch belongs to the `sqlcmd` compatibility mode only. It does not apply to the built-in driver.

**Monetary and high-precision numeric values**

The plugin attempts to preserve the numeric precision of `MONEY`, `SMALLMONEY`, and high-precision `DECIMAL` values.

This helps avoid monetary rounding errors caused by conversion through ordinary floating-point numbers.

**Date and time precision**

For SQL Server data types such as `datetime2`, `time`, and `datetimeoffset`, the current driver may preserve fractional seconds only to millisecond precision.

If higher precision is required, convert the relevant date or time columns to text within the SQL query.

### Oracle

New Oracle connections use the built-in `oracledb` 26.0.0 Thin driver. The local `sqlplus` client is used in compatibility mode and is **required for Oracle 11.2**.

Provide the appropriate database connection information and account credentials according to your Oracle environment. The connection target is stored as one of four separate forms: **Service Name**, **SID**, **TNS Alias**, or a custom Easy Connect string / connect descriptor. The default port is 1521; TCPS conventionally uses 2484, but the plugin never changes the port automatically.

**Oracle 11.2**

Thin rejects Oracle 11.2 with `NJS-138`. The interface explains the rejection and offers an explicit "switch to SQL*Plus" action; nothing switches automatically, and the stored choice is never migrated. Existing connections without a driver mode keep their historical SQL*Plus mode.

**Special characters in passwords**

SQL*Plus quoting rules apply only to the SQL*Plus compatibility mode, including:

- `@`
- `/`
- Spaces
- Quotation marks

In the SQL*Plus path, users normally do not need to escape these characters manually. The built-in Thin driver receives the password as a separate credential field, so these characters need no escaping there.

If a connection still fails, verify the account, network connectivity, and service connection details. If you are using SQL*Plus, first confirm the credentials directly with `sqlplus` using the same values, then return to the plugin and run the connection test again.

**TCPS through SSH and TNS aliases**

Oracle TCPS through an SSH tunnel is refused, and a TNS alias combined with TCPS is refused because the alias's protocol cannot be verified.

A dedicated read-only account with access only to the required business tables is recommended.

### SQLite

New SQLite connections use the built-in `node:sqlite` reader, which opens the database file read-only with a write-denying authorizer. The local `sqlite3` command-line client is used only in compatibility mode.

The built-in reader requires **Node.js 24+** because it needs `node:sqlite`'s `setAuthorizer` write-blocking boundary. On Node.js 22 the plugin refuses the built-in SQLite driver with an explicit message and points to the `sqlite3` compatibility mode; it does not silently weaken protection.

Unlike network database engines, SQLite does not require a remote host or port. The primary connection setting is the database file path. The plugin opens the database file in read-only mode and restricts operations that could access or modify host files. SQLite connections have no TLS and no SSH tunnel options.

Database paths that contain Chinese characters or spaces are supported.

**Windows-specific considerations**

Windows does not necessarily include `sqlite3.exe` by default.

`sqlite3` is only needed when you use the compatibility mode. Before using it, install the SQLite command-line client from a trusted source and verify that the executable runs correctly.

If the client is not available through the system `PATH`, specify the absolute path to `sqlite3.exe` in the plugin connection settings.

The current operating system user must also have appropriate read permissions for the database file.

### TLS Modes (MySQL, PostgreSQL, SQL Server, Oracle)

| Database | Available TLS modes |
|---|---|
| MySQL | `disabled`, `required`, `verify-ca`, `verify-identity` |
| PostgreSQL | `disabled`, `required`, `verify-ca`, `verify-identity` |
| SQL Server | `disabled`, `required`, `verify-identity` |
| Oracle | Plain TCP, TCPS `required`, TCPS `verify-dn` |

- **`required` means encryption only: it does not verify the server identity.** Never read "encrypted" as "verified".
- New MySQL, PostgreSQL, and SQL Server connections default to `verify-identity`.
- New Oracle Thin connections default to TCPS `required` (encryption only).
- Oracle `verify-dn` needs **both** a trust root (a Wallet directory, or the literal `SYSTEM` for the OS trust store) **and** the expected server DN (`oracleServerDn`). A wrong DN fails closed.
- Every TLS failure fails closed. No mode downgrades to plaintext, and no error is retried with weaker settings.
- A custom CA is supported for MySQL, PostgreSQL and SQL Server, and `tlsServerName` overrides the certificate name used for identity verification. TLS client certificates and encrypted private keys are supported for the MySQL and PostgreSQL built-in drivers; SQL Server accepts a custom CA only. The private-key passphrase is stored as a DSH credential reference (`tlsKeyPassphraseRef`).

### SSH Tunnels (MySQL, PostgreSQL, SQL Server, Oracle)

- SSH tunnels are available for the four network engines and not for SQLite. Tunnelling uses the bundled `ssh2` 1.17.0 library; no system `ssh` executable is required.
- Authentication supports a password, or a private key, including an encrypted key with a passphrase.
- The SSH password and the private-key passphrase are stored in the DSH credential store and referenced by `sshPasswordRef` / `sshPrivateKeyPassphraseRef`. A plaintext secret in a source file is rejected.
- The SSH host fingerprint is **always** verified against the pinned fingerprint. An unknown or changed host key is refused; the UI shows the observed fingerprint so that you can confirm it explicitly. There is no "trust anything" path.
- **Fingerprint acquisition is the only path that authenticates to an unpinned host.** When a connection has no saved fingerprint, **Get fingerprint** — and the probe-only SSH stage that the connection diagnostic uses for targets that cannot be forwarded (Oracle TNS alias/descriptor, SQL Server named instance) — must authenticate with the configured SSH credentials before any fingerprint can be compared. That probe is reported as unverified (the diagnostic sets `details.ssh.verified = false` and says no fingerprint comparison happened), and the observed value is only a candidate until you confirm and save it. On an untrusted network, pre-pin the known `SHA256:` fingerprint instead, or verify it out of band before using the connection. Once a fingerprint is saved, every path, including the probe, verifies it and fails with `SSH_HOST_KEY_MISMATCH` **before** authentication.
- The tunnel forwards to `127.0.0.1` on a local ephemeral port.
- Refused by design: Oracle Thin TCPS through the tunnel; a TNS alias combined with TCPS; and MySQL, PostgreSQL, or SQL Server **command-line** modes with strict identity verification through the tunnel, because the client would verify the local tunnel endpoint instead of the real server name. The built-in drivers keep the real server name, so built-in MySQL, PostgreSQL, and SQL Server connections with TLS identity verification through the tunnel are supported.
- Saving an SSH connection is transactional: if the credential or the source write fails, the plugin rolls back the temporary source and restores the previous secret. A failed save never leaves a plain connection that looks saved.

---

## 5. Connection Testing

For a new connection, the full flow is:

1. Fill in the connection form.
2. Optionally click **Test connection** to try the values currently in the form. This draft test writes nothing: no connection, no status, no catalog and no credential. It accepts a password, an SSH secret or a TLS key passphrase that has not been saved.
3. Click **Save connection**. Saving stores the configuration only and does not verify the connection; the saved connection is shown as **not tested**.
4. Run **Test connection** on the saved connection.
5. When the test passes, the connection becomes **Available** and can be used for queries.

Depending on the database engine and the selected connection mode, the connection test checks conditions including:

- Availability of the built-in driver or, in compatibility mode, the required client
- Correctness of host, port, and database connection information
- Network connectivity to the database, including any configured SSH tunnel
- SSH host fingerprint verification when a tunnel is used
- TLS handshake and server identity verification according to the configured TLS mode
- Successful account authentication
- Availability of the necessary query permissions

Only a saved connection whose test has passed is marked **Available** and permitted for subsequent queries. Changing the configuration invalidates the previous successful test and resets the status until the connection is tested again.

**Saving a connection configuration does not mean the connection test has succeeded.**

If a test fails, review the displayed error message and verify the connection mode, authentication details, TLS and SSH settings, and access permissions.

---

## 6. Query and Data Safety Restrictions

To reduce accidental operations and excessive resource usage, the plugin applies restrictions to query execution and result processing.

### Read-Only Queries

Each request runs one read-only `SELECT`. Writes, DDL, stored procedures, `INTO OUTFILE`, and multiple statements are refused.

Read-only enforcement mechanisms differ between database engines and drivers, but all connections should use database accounts with minimum necessary permissions.

### Query Resource Limits

The plugin enforces limits on:

- Query execution time (`queryTimeoutMs`, default 30 s)
- Result row counts
- Query output size in bytes (`maxResultBytes`)
- Resource limits enforced by the query runner

The defaults that apply to one final query are:

| Limit | Default | Meaning |
|---|---|---|
| Final rows | 200,000 rows (`maxRowsPerSource`, configurable) | Row ceiling for one final query |
| Final result bytes | 8 MiB, i.e. 8,388,608 bytes (`maxResultBytes`, configurable through the plugin bundle `config`) | Ceiling on the raw output bytes the runner reads for one query |
| Query timeout | 30 s (`queryTimeoutMs`) | Wall-clock ceiling for one query |

**The byte ceiling usually binds before the row ceiling.** The runner counts the raw output produced by the driver/client (protocol and format overhead included), so the usable payload is slightly below the configured value. The advertised 200,000-row cap is only reachable when a row stays below roughly 40 bytes on average (8 MiB ÷ 200,000); with wider rows the 8 MiB limit is hit first, much earlier than 200,000 rows. Either limit marks the result **incomplete**, and an incomplete result cannot be exported as a complete result.

**A running query cannot be cancelled by the user; it stops at the configured query timeout (default 30 s) or a row or byte limit.** There is no cancel button and no cancel API.

When a query reaches one of these limits, its result may be marked as incomplete.

For large queries, narrow the date range, add filters, or perform grouping and aggregation in SQL before retrieving detailed data. If a project routinely needs more than 8 MiB per result, raise `maxResultBytes` in the plugin configuration (accepted range 1 MiB–256 MiB; a lower value is raised to 1 MiB and a higher one is capped at 256 MiB) instead of lowering query scope. If the plugin configuration omits or misconfigures `maxResultBytes`, the effective ceiling falls back to the 8 MiB default documented above.

### Result Precision

Results keep full precision: `DECIMAL`, `NUMERIC`, `BIGINT`, `INT8`, `MONEY`, and `NUMBER` values are never coerced to a float.

**Windows line endings in command-line compatibility mode.** On a Windows host the `mysql`, `psql`, and `sqlplus` clients run in text mode and emit a line break stored inside a field as CRLF, so the plugin folds CRLF back to LF. A genuine CRLF inside a value is therefore normalized to LF on Windows. If byte-exact line endings matter, cast or replace the column to text in the query, or export from a macOS host. The built-in drivers and the SQLite reader are not affected.

### File Exports

The plugin supports XLSX, CSV, and SQL export formats.

File exports are subject to the following restrictions:

- XLSX export limit: 1,048,576 rows per worksheet, including the header row (1,048,575 data rows). Exceeding it fails with `XLSX_ROW_LIMIT` instead of writing a truncated workbook.
- CSV and SQL exports are independent of the XLSX limit.
- The SQL export contains the statement plus metadata; it is not a data snapshot.
- Files can only be written to directories authorized for the project.
- Existing files are never overwritten: when a name is already taken, a timestamp suffix is added to the new file name.
- An incomplete (truncated) result refuses a complete export.
- Historical results that have been cleaned up cannot be exported again directly.

---

## 7. Known Limitations

| Area | Limitation | Recommendation |
|---|---|---|
| TLS `required` | Encrypts the session but does not verify the server identity | Use `verify-identity` (MySQL, PostgreSQL, SQL Server) or Oracle `verify-dn` when server identity matters |
| SQL Server TLS | Chain-only verification is not offered because the driver has no chain-only switch | Select `verify-identity` with the server's CA file, or accept encryption only |
| SQL Server authentication | SQL authentication only; Windows integrated authentication is unavailable | Use a SQL login |
| SQL Server instance and port | A named instance and a fixed port cannot be combined | Provide either the instance name or the port |
| SQL Server named instance over SSH | A named instance cannot be reached through an SSH tunnel, because instance discovery needs SQL Browser over UDP 1434, which a TCP tunnel does not forward | Connect directly, or specify the instance's actual TCP port instead of the instance name |
| Oracle 11.2 | The built-in Thin driver rejects 11.2 with `NJS-138` | Use the SQL*Plus compatibility mode |
| Oracle TLS through SSH | TCPS through an SSH tunnel is refused, and a TNS alias combined with TCPS is refused | Connect to the database directly when TCPS is required |
| SQLite built-in driver | Requires Node.js 24+ | On Node.js 22, use the `sqlite3` compatibility mode |
| CLI compatibility plus TLS | MySQL, PostgreSQL, or SQL Server command-line modes with strict identity verification are refused through an SSH tunnel | Use the built-in driver, which keeps the real server name |
| Historical connections | A connection saved by an earlier version keeps its historical driver mode; nothing is migrated automatically | Edit the connection and select the built-in driver explicitly when you want it |
| SQL Server time precision | Fractional seconds of some high-precision time types may be preserved only to milliseconds | Convert the value to text in SQL |
| Empty result set column names | Some complex queries do not allow reliable recovery of result column names | Explicitly select columns or adjust query structure |
| Large queries | Results exceeding the row count (default 200,000), byte size (default 8 MiB), or execution time limit are marked as incomplete | Narrow the query scope or aggregate first; raise `maxResultBytes` in the plugin configuration when a larger complete result is genuinely required |
| Advertised row cap | The 200,000-row cap is rarely the binding limit: at the default 8 MiB byte ceiling only rows averaging roughly 40 bytes or less can reach it, so wide-row queries stop early and are marked incomplete | Treat 8 MiB as the practical limit and aggregate before retrieving detail |
| SSH fingerprint acquisition | With no saved fingerprint, the first "Get fingerprint" probe must authenticate to the host before the fingerprint can be compared, and the diagnostic reports that probe as unverified | Save the fingerprint after out-of-band verification, or pre-pin a known `SHA256:` value; a saved fingerprint is verified before authentication on every path |
| Database clients | Client versions may be incompatible with server authentication methods or protocols, but only the compatibility mode uses them | Use the built-in driver first, or a compatible client version |
| Oracle passwords with special characters | SQL*Plus quoting applies only to the compatibility mode; the Thin driver takes the password as a credential field | Use the built-in driver, or verify the connection with SQL*Plus |
| Windows file paths | Network shares, permissions, path formats, and filesystem rules may affect access | Check destination directories and operating system permissions |
| File exports | Only complete results can be exported; XLSX is limited to 1,048,576 rows per worksheet including the header | Check result completeness, export format, and directory settings |
| Platform support | Only Windows and macOS are officially supported | Use a verified DSH Host environment |

**About empty result sets**

For simple queries where column names can be determined reliably, the plugin may recover the result column names from the database schema.

For complex queries involving joins, expressions, or similar structures where column names cannot be reliably determined, the plugin may reject exports to avoid generating files without valid column headers.

**About query accuracy**

AI-generated SQL and analysis results may be affected by database schemas, data quality, account permissions, and business definitions.

For important financial data, audit conclusions, or business statistics, manually review query conditions, table relationships, and statistical results.

---

## 8. Frequently Asked Questions

### What Should I Do If a Command-Line Compatibility Client Cannot Be Found?

First confirm whether the connection uses the built-in driver or the command-line compatibility mode. Built-in drivers do not need an external client; only the compatibility mode does.

If the compatibility mode is selected and the executable cannot be found through the system `PATH`, specify its full path under **Edit Connection → Client Executable**.

SQL Server does not require `sqlcmd` for the built-in driver; `sqlcmd` is only used in compatibility mode.

### Why Is the Built-in SQLite Reader Unavailable?

The built-in SQLite reader requires Node.js 24+ because it depends on `node:sqlite`'s `setAuthorizer` write-blocking boundary.

On Node.js 22 the plugin refuses the built-in SQLite driver with an explicit message instead of weakening protection. Use the `sqlite3` compatibility mode on that runtime, or run DSH on Node.js 24+.

### Why Can AI Not Access Certain Tables Even Though the Database Connection Succeeds?

The current account may lack read permissions for the target schema or tables.

Alternatively, the relevant database schema information may not be visible to the account.

Review the account permissions, database name, and schema configuration.

Do not grant administrator privileges solely to resolve this issue.

### Why Does SQL Server Return Date and Time Values With Different Precision?

When some high-precision date and time types are retrieved through the current driver, fractional seconds may be preserved only to millisecond precision.

If full fractional-second precision is required, convert the relevant date or time columns to text in the SQL query.

### Why Can't Query Results Be Exported?

Check the following:

1. Is the query result complete?
2. Does the result fit within the XLSX limit of 1,048,576 rows per worksheet, including the header row?
3. Has a valid export directory been configured and authorized?
4. Does the saved result data still exist?
5. Does the export directory have the necessary write permissions?
6. Are there filename conflicts or other file operation restrictions?

### Why Is a Read-Only Database Account Recommended?

Even when the plugin restricts non-read-only SQL statements, database-level permissions remain an important security safeguard.

Using an account with minimum necessary permissions reduces the potential impact of unexpected queries, configuration mistakes, or other issues.

---

## 9. Related Documentation

- [Project Overview](../README.md)
- [Installation and Upgrade](INSTALL.md)
- [User Guide](USAGE.md)
- [Plugin Details](DETAIL.md)
- [Changelog](../CHANGELOG.md)
