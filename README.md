# AI Database Assistant (DSH Plugin)

**Query databases using natural language, with AI-assisted data exploration, analysis, and export.**

**English** | [简体中文](README.zh-CN.md)

AI Database Assistant is a database analysis plugin for DeepSeek Harness (DSH). Describe your requirements in natural language and let AI explore database schemas, generate and execute read-only SQL queries, explain query results, and export data to XLSX, CSV, and SQL files.

The plugin supports **MySQL, PostgreSQL, SQL Server, Oracle, and SQLite**.

> **Current version:** 1.2.0
> **Supported platforms:** Windows and macOS  
> **Runtime:** DeepSeek Harness (DSH)  
> **Node.js:** 22 or later  
> **Database access:** Read-only queries; the plugin does not provide database write operations.

This project is a DSH plugin, not a standalone database client. Linux is not currently an officially supported platform.

---

## Key Features

### Unified, Security-First Connection UI

The four network databases share one connection workflow: **Basic → Driver & protocol → SSL/TLS → SSH tunnel → Advanced → Actions**; SQLite uses the same form without the SSL/TLS and SSH-tunnel sections. Common fields stay visible; advanced and security settings are collapsible with a live summary. Defaults differ by engine: with their built-in drivers, new MySQL, PostgreSQL, and SQL Server connections use TLS with full server-identity verification (`verify-identity`); new Oracle Thin connections default to TCPS `required`, which is encryption without server-identity verification; SQLite opens a local database file read-only and uses no TLS. Historical connections are never migrated, and every certificate/fingerprint error fails closed.

- Separate **Test connection** and **Save connection** actions; testing a draft writes no source, status, or credential.
- Oracle Service Name / SID / TNS Alias / custom descriptor are separate modes; the built-in Thin driver is the default for new Oracle connections and supports plain TCP and TCPS. TCPS `verify-dn` requires both a trust root (a Wallet directory or the literal `SYSTEM` for the OS trust store) and the expected server DN; TCPS combined with a TNS alias or an SSH tunnel is refused; 2484 is the conventional TCPS port and the plugin never changes the port for you. Oracle 11.2 and older must use SQL*Plus.
- SQL Server named instances (`instanceName`, without a fixed port), SQL login, custom CA, `serverName`, and the `sqlcmd` compatibility mode are exposed honestly; Windows integrated authentication is unavailable because the driver has no SSPI path, so only SQL authentication is supported.
- Per-connection connect and query timeouts, whitelisted custom parameters, native directory pickers and an in-app file browser, staged diagnostics (config, DNS, TCP, SSH, TLS, authentication, version), and 16 error categories.
- Ten UI languages; responsive two-column/one-column layout; light/dark themes.


### Natural-Language Queries

You do not need to write SQL in advance. Simply describe your analysis requirements in everyday language, for example:

- "Count database backup failures during the previous month."
- "Find system accounts that remain enabled after the associated employees have left."
- "Summarize order counts and sales amounts by month."

AI can use the database schemas accessible within the current project to help generate, execute, and explain queries.

### Automatic Database Exploration

AI can use the plugin's tools to inspect database tables, columns, and other structural information before constructing queries based on your requirements.

When business definitions are unclear, such as date ranges, status definitions, or calculation methods, AI can ask follow-up questions to clarify the query conditions.

### Query Result Management

Each final query can be saved as an individual result. You can review:

- The SQL statement actually executed
- Query results and a preview of the first 20 rows
- Row counts and column information
- Query execution time
- Result completeness status

Historical query results remain available within the project for subsequent analysis and review.

### AI-Assisted Data Comparison

AI can generate read-only SQL to analyze and compare data across tables. This is **AI-assisted read-only SQL analysis and comparison**; there is no separate reconciliation task, rule editor or difference report.

### XLSX, CSV, and SQL Export

A single complete query result can be exported into three file formats:

| Format | Purpose |
|---|---|
| XLSX | Analysis, organization, and delivery using Excel |
| CSV | Data exchange and import into other systems |
| SQL | Preservation of the executed query for review or re-execution |

The SQL file contains the executed query statement, not a complete snapshot of the underlying database data. Re-executing the query may produce different results if the database contents, permissions, or environment have changed.

### AI-Assisted Troubleshooting

When a connection or operation fails, use the **Ask AI** option beside the error message to bring relevant project context and error information into a conversation for AI-assisted troubleshooting.

### Multilingual Interface

The plugin follows the language settings of DSH and provides an interface in **10 languages**:

- Simplified Chinese (简体中文)
- Traditional Chinese (繁體中文)
- English
- Japanese (日本語)
- Korean (한국어)
- Spanish (Español)
- French (Français)
- German (Deutsch)
- Russian (Русский)
- Portuguese (Português)

### Read-Only Queries and Safety Controls

The plugin provides read-only SQL validation and query resource limits, including:

- Single-statement, read-only SQL: writes, DDL, stored procedures, `INTO OUTFILE`, and multiple statements are rejected
- A configurable query timeout (`queryTimeoutMs`, default 30 seconds)
- Result row count and output size limits
- Detection of incomplete or truncated results
- Prevention of exports from incomplete results
- Restrictions on file exports to user-authorized directories

**A running query cannot be cancelled by the user.** There is no cancel button and no cancel API; a query stops at the configured query timeout or when a row or byte limit is reached.

**Always use a dedicated database account with the minimum necessary read-only permissions.** Application-level SQL validation is not a substitute for database-enforced permissions.

### SSH Tunnels and TLS Connections

- **SSH tunnels for MySQL, PostgreSQL, SQL Server, and Oracle** — built on the bundled `ssh2` driver, with mandatory SSH host-key fingerprint verification, credential-store references for SSH passwords and private-key passphrases, and local forwarding on `127.0.0.1`. Oracle Thin TCPS through the tunnel is refused; MySQL, PostgreSQL, and SQL Server CLI modes with strict identity verification are refused through the tunnel as well, while their native drivers keep the real server name and are supported.
- **TLS modes with CA and client certificates** — MySQL and PostgreSQL offer `disabled`, `required` (encryption only), `verify-ca`, and `verify-identity`; SQL Server offers `disabled`, `required`, and `verify-identity` and refuses chain-only `verify-ca`; Oracle Thin offers plain TCP, TCPS `required` (encryption only), and TCPS `verify-dn` (encryption plus server DN). Custom CA files are supported for MySQL, PostgreSQL, and SQL Server, and the MySQL and PostgreSQL built-in drivers also accept client certificates and encrypted private keys.
- **SQL Server CA and identity verification** — custom CA plus `serverName` identity checks; certificate-chain-only verification is not offered by the driver and is refused rather than downgraded.
- **Secure defaults for new connections** — when using their built-in drivers, new MySQL, PostgreSQL, and SQL Server connections default to full server-identity verification; new Oracle Thin connections default to TCPS `required` (encryption only, without identity verification). Existing connections keep their saved settings and are never migrated or silently rewritten.
- **Oracle compatibility paths** — Oracle Thin is the default for new Oracle connections and supports plain TCP, TCPS `required`, and TCPS `verify-dn`. Oracle 11.2 and older must use SQL*Plus: Thin rejects it with NJS-138, the UI explains why and offers an explicit switch, and nothing changes automatically. Existing connections without a stored driver choice keep SQL*Plus. TCPS `verify-dn` needs both a trust root (Wallet or `SYSTEM`) and the server DN; TCPS with a TNS alias or an SSH tunnel is refused; 2484 is conventional and the plugin never changes the port.

---

## How It Works

AI Database Assistant operates through DSH conversations and the plugin workspace.

1. Create a project and configure database connections in the workspace.
2. Ask a question from the workspace or use an AI Database Assistant conversation associated with the project.
3. AI explores accessible tables and columns based on your request.
4. AI generates and executes read-only SQL that complies with the plugin's restrictions.
5. The plugin saves the final query result and related metadata.
6. Review the result and export complete data when needed.

When you start a question from the workspace, the plugin automatically creates or switches to the appropriate assistant conversation and associates it with the current project.

If you create an AI Database Assistant conversation manually, select the relevant project in the left workspace before asking questions.

---

## Use Cases

| Use Case | Example |
|---|---|
| Operations analysis | Analyze business metrics by month, region, or channel |
| Financial analysis | Summarize revenue, costs, expenses, and transaction details |
| Data comparison | Compare records across database tables with AI-generated read-only SQL |
| IT auditing | Examine account permissions, operation logs, and anomalies |
| Troubleshooting | Analyze task execution states, error logs, and failures |
| Data exploration | Understand the structure and contents of unfamiliar databases |
| Result delivery | Export Excel data and reproducible SQL query statements |

---

## Installation

### Option 1: Install Through DSH (Recommended)

In DeepSeek Harness, open:

**Plugins → Add plugin**

Enter the npm package name:

```text
@agenius/dsh-ai-database-assistant
```

Follow the instructions to install and enable the plugin, then restart DSH.

Once installed, **AI Database Assistant** appears in the left sidebar and becomes available as an assistant preset when creating a new conversation.

### Option 2: Install Using npm

```bash
npm install @agenius/dsh-ai-database-assistant
```

This command installs the npm package and its five direct runtime dependencies: `mysql2` (MySQL), `pg` (PostgreSQL), `oracledb` (Oracle Thin), `ssh2` (SSH tunnels), and `tedious` (SQL Server). A missing runtime dependency prevents the corresponding built-in driver from loading, not only the SQL Server driver.

**Installing the package with npm does not automatically register it as a DSH plugin.** You must still add and enable the plugin through the DSH plugin management interface.

### Option 3: Install From a Local ZIP or Source Directory

If you downloaded a source ZIP or are using a local source directory, extract the files and install the runtime dependencies inside the plugin directory:

```bash
cd /path/to/dsh-ai-database-assistant
npm ci --omit=dev
```

If the source directory does not contain `package-lock.json`, use:

```bash
npm install --omit=dev
```

Then select the local directory through **Plugins → Add plugin** and enable the plugin.

**Note:** Source ZIP archives do not include `node_modules`. A missing runtime dependency prevents the corresponding built-in driver from loading: `mysql2` for MySQL, `pg` for PostgreSQL, `oracledb` for Oracle Thin, `ssh2` for SSH tunnels, and `tedious` for SQL Server.

For more information, see the [Installation Guide](docs/INSTALL.md).

---

## System Requirements

| Component | Requirement |
|---|---|
| Operating system | Windows or macOS |
| DSH version | 0.2.2-rc.1 or later |
| Node.js | 22 or later (the built-in SQLite reader requires 24 or later) |
| Database connectivity | Access to the target database with appropriate read permissions |
| External clients | Only for the compatibility mode, and for SQLite on Node.js 22 |

The plugin runs inside the DSH host process, so the effective Node.js version is the one your DSH installation provides; a separate Node.js installation is normally unnecessary.

### Supported Databases

| Database | New connections default to | Compatibility mode | Default Port | Query Restrictions |
|---|---|---|---|---|
| MySQL | Built-in `mysql2` 3.24.6 driver | `mysql` client | 3306 | Session read-only mode |
| PostgreSQL | Built-in `pg` 8.23.1 driver | `psql` client | 5432 | Read-only transactions |
| SQL Server | Built-in `tedious` 20.3.9 native TDS driver | `sqlcmd` client | 1433 | Read-only SQL validation |
| Oracle | Built-in `oracledb` 26.0.0 **Thin** driver | `sqlplus` client (required for Oracle 11.2 and older) | 1521 (TCPS conventionally 2484) | Read-only SQL validation |
| SQLite | Built-in `node:sqlite` reader (requires Node.js 24+) | `sqlite3` client | — (local file) | Read-only file opening and statement validation |

Built-in drivers are the default for new connections; existing connections are never migrated, and an explicit native choice is never silently rewritten. A built-in driver is offered only when the current runtime and its installed dependency really provide it; otherwise a new connection defaults to the compatibility mode and the UI states the exact reason. An administrator can still disable a built-in driver per dialect (`nativeDrivers`). The built-in SQLite reader requires Node.js 24+; on Node.js 22, use the `sqlite3` compatibility mode. Oracle 11.2 and older must use SQL*Plus because node-oracledb Thin does not support those server generations (NJS-138).

Only compatibility modes require the corresponding command-line client. Clients must be executable from the system PATH or explicitly configured with the full executable path in the data source settings.

The default SQLite path needs no `sqlite3` executable: the built-in reader opens the database file directly and requires Node.js 24+. Install the SQLite command-line client only when using the `sqlite3` compatibility mode (including all SQLite connections on Node.js 22). On Windows, the client may not be present by default; configure the full path to `sqlite3.exe` if it is not on `PATH`.

`ERROR 2059` can only occur in the `mysql` command-line compatibility mode when the client lacks an authentication plugin required by the server. The built-in `mysql2` driver supports `mysql_native_password` accounts without a client plugin. If the compatibility mode reports `ERROR 2059`, use a compatible client version (for example MySQL 8.4) or review the account's authentication settings.

For connection requirements and known limitations, see [Database Support](docs/DATABASES.md).

---

## Quick Start

### 1. Create a Project

Open AI Database Assistant from the DSH sidebar and create a new project.

Projects organize database connections, query results, and export settings.

### 2. Add a Database Connection

Select the database engine and enter the required connection details, such as:

- Host and port
- Database name
- Username
- Password or DSH credential reference
- Client executable path, only for compatibility mode

### 3. Test the Connection

After filling in the connection details, you can click **Test connection** for an immediate check. It uses only the values currently in the form (including a password or SSH secret you have not saved) and writes nothing: no connection, status, or credential.

Click **Save connection** to store the configuration. Saving stores configuration only and does not verify the connection, so a newly saved connection shows as **not tested**. Run the connection test on the saved connection; once its status is **available**, you can use the data source for queries. Changing the configuration invalidates the previous successful test.

### 4. Configure an Export Directory

In the project's delivery settings, select and authorize a directory for exported files.

The plugin allows exports only to the designated authorized directory.

### 5. Ask a Question in Natural Language

For example:

> Summarize monthly order counts and sales revenue for 2026, sorted by month in ascending order.

Or:

> Find employees who have left the company but still have active system accounts.

You can also ask AI to compare two tables with read-only SQL:

> Compare employee IDs in these two tables and list records that exist in only one table.

This is AI-assisted read-only SQL analysis and comparison; the plugin does not provide a separate reconciliation task, rule editor or difference report.

AI uses accessible database schema information to construct queries and may ask for clarification when business definitions are ambiguous.

### 6. Review Query Results

After execution, you can review:

- Query columns and returned data
- A preview of the first 20 rows
- The complete row count
- The executed SQL
- Query execution time
- Result completeness

### 7. Export Results

Click **Export** to generate:

- `.xlsx`
- `.csv`
- `.sql`

All three files are produced from the same saved complete query result.

Exports are rejected when results are incomplete, the saved data has been cleaned up, or no valid authorized export directory is configured.

---

## Data Export Details

### XLSX

Contains query data and related query information, suitable for viewing, analyzing, and organizing in Excel.

### CSV

Uses UTF-8 encoding for data exchange and importing into other systems.

The plugin applies safety handling to common prefixes that spreadsheet applications may interpret as formulas.

### SQL

Contains the read-only SQL statement actually executed, allowing review or re-execution.

Unlike XLSX and CSV, SQL exports do not contain the complete result dataset.

### Export Restrictions

- Existing files are never overwritten: when a name is already taken, a timestamp suffix is added to the new file name.
- Incomplete or truncated results cannot be exported.
- Data snapshots that have been cleaned up cannot be exported again.
- Files can only be written to authorized export directories.

---

## Data and Security

### Database Permissions

The plugin is designed for read-only queries and does not provide database writes, DDL operations, or stored procedure execution.

Use dedicated read-only database accounts and follow the principle of least privilege.

### Credential Management

Connection configurations do not directly store plaintext passwords.

Database credentials can be managed through the DSH credential system or provided temporarily as needed.

Do not include real passwords in chat messages, SQL text, or publicly shared logs.

### AI and Data Processing

AI may need access to database schema information, query results, and user-provided business questions to perform analysis.

This information may be included in the model context. The specific data handling behavior depends on the DSH model configuration and the selected model provider.

**Before processing sensitive, personal, or regulated data, review your model configuration, the provider's data handling policies, and your organization's security requirements.**

### Untrusted Database Content

Database table names, column names, comments, and stored data must be treated as untrusted input.

Although the plugin restricts SQL execution, AI-generated analysis should still be reviewed by users against actual business requirements.

### Query and File Protection

The plugin limits query duration, result row counts, and output size. Results exceeding these limits are marked as incomplete and cannot be exported as complete datasets.

Export directories are subject to path and file-operation restrictions. Existing files are never overwritten: when a name is already taken, a timestamp suffix is added to the new file name.

---

## Frequently Asked Questions

### What should I do if a connection test fails?

Check the built-in driver's installed runtime dependency (or the compatibility-mode client), network connectivity, host and port, credentials, and the account's read permissions.

Saving a connection configuration does not mean the connection has succeeded. The connection test must complete successfully before querying.

### Why does the plugin say the database is not connected?

Open the current project's data source settings and run the connection test on the saved connection. If the connection has not been saved yet, click **Save connection** first. The query can run after the test succeeds and the connection status is **available**.

### Why is my result marked as incomplete?

The query may have exceeded row count or output size limits, or (in compatibility mode) the database client's output may have been truncated.

Try narrowing the query range, adding filters, or aggregating the data before retrieving detailed records.

### Why can't I export the results?

Common reasons include:

- The query result is incomplete.
- The saved result data has been cleaned up.
- No valid export directory has been configured.
- The current project does not meet the required export conditions or permissions.

### Does SQL Server require sqlcmd?

No.

SQL Server connections use the built-in `tedious` native TDS driver. Named instances are supported through `instanceName` (without a fixed port). Only SQL authentication is available; Windows integrated authentication is not supported because the driver has no SSPI path. Query results distinguish NULL from empty strings and preserve high-precision DECIMAL values.

### Can the plugin modify database records?

No.

The plugin does not provide INSERT, UPDATE, DELETE, DDL, or stored procedure execution capabilities.

Always use a read-only database account rather than relying solely on application-level restrictions.

### What if an Oracle password contains special characters?

In the SQL*Plus compatibility path the plugin quotes the Oracle password for you, including `@`, `/`, spaces and quotation marks, so you do not need to escape it yourself. The built-in Thin driver receives the password as a separate credential field.

If the connection still fails, verify network connectivity and authentication using the same account (for example through `sqlplus` when using the compatibility path).

### What if SQLite reports that sqlite3 is missing?

The built-in SQLite reader needs only the database file and requires Node.js 24+; it does not use the `sqlite3` command-line client. If you are using the `sqlite3` compatibility mode and the executable is missing, install the SQLite command-line client and confirm that `sqlite3` can be executed.

On Windows, configure the full path to `sqlite3.exe` in the data source settings if it is not on `PATH`.

### Does the plugin provide a data reconciliation workbench?

No.

The plugin supports AI-assisted read-only SQL analysis and comparison; there is no separate reconciliation task, rule editor, mapping editor, evidence-pack tab or difference report.

### Does uninstalling the plugin delete existing projects?

Usually not.

Uninstalling the plugin generally does not automatically remove project configurations, historical query results, or exported files.

For complete cleanup, first back up and inspect the corresponding data directory:

```text
~/.dsh/ai-database-assistant/
```

**Manually deleting the data directory may cause irreversible data loss. Proceed carefully.**

---

## Known Limitations

- **No user-initiated query cancel.** A query stops only at `queryTimeoutMs` (default 30 s) or at the row/byte ceiling.
- **No separate reconciliation, mapping or rule workbench.** The plugin provides AI-assisted read-only SQL analysis and comparison only.
- **Host diagnostic body text stays Simplified Chinese.** The plugin's own UI, tooltips, buttons and error titles are translated into all ten supported languages, but the check-item names, reasons and raw error bodies that the **DSH Host diagnostics layer** renders inside the test panel remain Simplified Chinese. Those strings belong to the Host layer rather than this plugin's translation table; the limitation is disclosed here and it does not affect connecting or querying.
- **Results are capped at 8 MiB by default** (`maxResultBytes`, accepted range 1 MiB–256 MiB). The byte ceiling can bind before the 200,000-row cap, and an incomplete result cannot be exported as complete.
- **Fingerprint acquisition authenticates to an unpinned host once.** A saved fingerprint is verified before authentication on every path; with no saved fingerprint the first probe has to authenticate before the key can be read, and that probe is reported as unverified.
- **The in-app file browser depends on a host capability.** When the DSH Desktop build exposes only the native directory picker, the **Browse** button on a file field explains that in-app browsing is unavailable and asks for a manual absolute path instead of leaving a control that cannot work. Directory fields keep using the native picker.

The full per-engine limitation table is in [Database Support](docs/DATABASES.md).

---

## Project Documentation

| Document | Description |
|---|---|
| [Installation Guide](docs/INSTALL.md) | Installation, upgrades, uninstallation, rollback, and troubleshooting |
| [User Guide](docs/USAGE.md) | Project management, natural-language queries, and result exports |
| [Database Support](docs/DATABASES.md) | Database connections, built-in drivers and compatibility modes, permissions, and limitations |
| [Plugin Details](docs/DETAIL.md) | Plugin overview and functionality |
| [Changelog](CHANGELOG.md) | Features, fixes, and updates in official releases |
| [Security Policy](SECURITY.md) | Security guidance and private vulnerability reporting |

---

## Downloads and Support

**npm package**

```text
@agenius/dsh-ai-database-assistant
```

**GitHub repository**

https://github.com/agenius666/dsh-ai-database-assistant

You can report bugs and suggest improvements through [GitHub Issues](https://github.com/agenius666/dsh-ai-database-assistant/issues).

For security vulnerabilities, follow the [Security Policy](SECURITY.md) and use private vulnerability reporting.

---

## License

This project is licensed under the **Apache License 2.0**.

For license terms and third-party attribution notices, see:

- [LICENSE](LICENSE)
- [NOTICE](NOTICE)
