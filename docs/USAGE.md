# User Guide

**English** | [简体中文](USAGE.zh-CN.md)

This guide explains how to use AI Database Assistant (DSH Plugin) to create projects, connect to databases, query data using natural language, review results, and export files.

**Applicable version:** `1.2.1`
**Supported platforms:** Windows and macOS\
**Supported databases:** MySQL, PostgreSQL, SQL Server, Oracle, and SQLite\
**Node.js:** `>= 22`; the built-in SQLite reader requires `>= 24`

Before proceeding, make sure the plugin is installed and enabled in DeepSeek Harness (DSH). For initial installation or upgrades, see the [Installation Guide](INSTALL.md).

---

## 1. Performing a Database Query

### Step 1: Create a Project

Open DSH, find **AI Database Assistant** in the left sidebar, and click **New Project**.

Each project independently manages:

- Database connection configurations
- Export directories
- Query results and history
- AI conversations associated with the project

Consider creating separate projects for different business systems, analysis tasks, or actual work engagements to keep information organized.

### Step 2: Add a Database Connection

Open a project, click **Add Connection**, select a database engine, and enter the required information.

The form is organised into collapsible sections — **Basic connection**, **Driver & protocol**, **SSL/TLS security**, **SSH tunnel**, and **More advanced settings** — followed by the action buttons. Each section collapses to a live summary of its settings and expands automatically when it contains an error.

| Setting | Description |
|---|---|
| Database type | MySQL, PostgreSQL, SQL Server, Oracle, or SQLite |
| Connection mode | Built-in driver (default for new connections) or command-line compatibility mode |
| Connection name | Identifies the data source within the plugin; saved results record which connection produced them |
| Host and port | Network address and service port of the target database |
| Username | Account used to access the target database |
| Database name | Target database or corresponding connection identifier, depending on the database engine |
| Schema | Optional for PostgreSQL, SQL Server, and Oracle; generally unnecessary for MySQL |
| Password | Used for connection authentication; can optionally be stored through DSH credential management |
| Credential reference | References database credentials already stored in DSH, as an alternative to entering a password directly |
| Remember password | Stores the password through the DSH credential system for subsequent queries |
| Client executable | Optional absolute path to the client executable; used only in command-line compatibility mode (MySQL, PostgreSQL, SQL Server, Oracle, or SQLite) |

**Built-in drivers and compatibility modes:**

| Database | Built-in driver (default) | Command-line compatibility mode | Default port |
|---|---|---|---|
| MySQL | `mysql2` 3.24.6 | `mysql` client | 3306 |
| PostgreSQL | `pg` 8.23.1 | `psql` client | 5432 |
| SQL Server | `tedious` 20.4.4 native TDS driver | `sqlcmd` client | 1433 |
| Oracle | `oracledb` 26.0.0 Thin driver | `sqlplus` client (required for Oracle 11.2) | 1521 (TCPS conventionally 2484) |
| SQLite | `node:sqlite` reader (Node.js 24+) | `sqlite3` client | — (local file) |

Built-in drivers need no external executable. The compatibility mode is the historical connection path and is needed only when the built-in driver cannot be used.

**Database-specific considerations:**

- **MySQL:** New connections use the built-in `mysql2` driver, which supports `mysql_native_password` accounts without a client plugin. The `mysql` client is used only in compatibility mode; error 2059 comes from that mode. If you encounter it, switch back to the built-in driver, or configure the path to a compatible `mysql` client version.
- **PostgreSQL:** New connections use the built-in `pg` driver. The `psql` client is used only in compatibility mode. Specify a Schema if needed.
- **SQL Server:** New connections use the built-in `tedious` native TDS driver, one of the plugin’s built-in drivers. SQL authentication only; Windows integrated authentication is unavailable. Named instances are supported, but a named instance cannot be combined with a fixed port. Available TLS modes are `disabled`, `required`, and `verify-identity`; `verify-ca` is refused. **Trust Server Certificate** applies only to the `sqlcmd` compatibility mode.
- **Oracle:** New connections use the built-in `oracledb` Thin driver. **Oracle 11.2 must use SQL*Plus**: Thin rejects 11.2 with `NJS-138`, and the plugin offers an explicit switch to SQL*Plus without switching automatically. Existing connections without a driver mode keep their historical SQL*Plus mode. SQL*Plus quoting of password special characters applies only to the SQL*Plus path; the Thin driver receives the password as a separate credential field. The connection target is chosen with separate fields: **Service name**, **SID**, **TNS alias**, or a custom connect descriptor (Easy Connect or a full descriptor). A TNS alias is resolved from `tnsnames.ora`, with the TNS configuration directory set under **More advanced settings**.
- **SQLite:** Primarily requires the database file path. The built-in `node:sqlite` reader requires Node.js 24+; on Node.js 22 the plugin refuses it with an explicit message and points to the `sqlite3` compatibility mode. The plugin accesses the file in read-only mode; no host, port, or network database account is required.

If the client executable path is left empty, the plugin attempts to locate the corresponding program through the system `PATH`. The path is only used in compatibility mode.

On Windows, the SQLite compatibility mode needs `sqlite3.exe`; install the SQLite command-line client and specify its path if necessary.

**Note:** in-app file browsing depends on the DSH host capability. If the host does not expose it, **Browse** reports that file browsing is unavailable and asks you to type an absolute path; directory fields keep using the native directory picker.

**About database passwords**

You can enter a password directly for connection testing or use an existing DSH credential reference. **Test connection** uses the values currently in the form, including a password, SSH secret, or TLS key passphrase that has not been saved yet, and writes nothing.

When **Remember Password** is enabled, the password is managed by the DSH credential system. Otherwise, the password is generally used only for the current operation. Configure a persistent credential reference if subsequent automated queries require authentication.

SSH passwords, SSH private-key passphrases, and TLS private-key passphrases are also stored in the DSH credential store and referenced by name (`sshPasswordRef`, `sshPrivateKeyPassphraseRef`, `tlsKeyPassphraseRef`). A plaintext secret in a source file is rejected.

Database passwords should not be written into query results, exported files, or ordinary logs.

**About TLS**

| Database | Available TLS modes |
|---|---|
| MySQL | `disabled`, `required`, `verify-ca`, `verify-identity` |
| PostgreSQL | `disabled`, `required`, `verify-ca`, `verify-identity` |
| SQL Server | `disabled`, `required`, `verify-identity` (`verify-ca` is refused) |
| Oracle | `disabled` (plain TCP), TCPS `required`, TCPS `verify-dn` |

- **`required` means encryption only: it does not verify the server identity.** Never read "encrypted" as "verified".
- New MySQL, PostgreSQL, and SQL Server connections default to `verify-identity`. New Oracle Thin connections default to TCPS `required` (encryption only).
- Oracle `verify-dn` needs both a trust root (a Wallet directory, or the literal `SYSTEM` for the OS trust store) and the expected server DN.
- A custom CA file can be supplied for the MySQL, PostgreSQL, and SQL Server built-in drivers; Oracle uses a Wallet directory or the literal `SYSTEM`.
- Every TLS failure fails closed. The plugin does not downgrade to plaintext and does not retry with weaker settings.
- TLS client certificates and encrypted private keys are supported for the MySQL and PostgreSQL built-in drivers; the private-key passphrase is stored as a DSH credential reference.

**About SSH tunnels**

- Authentication supports a password, or a private key, including an encrypted key with a passphrase.
- The SSH password and the private-key passphrase are stored in the DSH credential store and referenced by name (`sshPasswordRef` / `sshPrivateKeyPassphraseRef`); a plaintext secret in a source file is rejected.
- The SSH host fingerprint is verified against an explicitly saved SHA-256 fingerprint. An unknown or changed host key is refused, and the UI shows the observed fingerprint so that you can confirm it explicitly. The first probe used to obtain a fingerprint is reported as unverified; the connection uses the fingerprint only after you save it. There is no "trust anything" path.
- Refused by design: Oracle Thin TCPS through the tunnel; a TNS alias combined with TCPS; and MySQL, PostgreSQL, or SQL Server command-line modes with strict identity verification through the tunnel. Use the built-in driver for strict TLS identity verification over a tunnel.

After entering the connection information, click **Save connection**. Saving stores the configuration only: it does **not** verify the connection, and a newly saved connection is marked as not verified and cannot be used for queries. **Test connection** can be used before saving to check the values in the form; that draft check writes nothing.

Only the test on the saved connection changes the status. Run **Test connection** on the saved connection; when it passes, the connection is marked **Available** and permitted for subsequent queries.

If you edit the saved configuration after a successful test, the previous result is invalidated and the connection must be tested again.

Deleting a connection removes only the saved configuration in DSH; the database itself, SQLite files, and files already exported are not deleted.

### Step 3: Configure an Export Directory

Open the project's **Delivery Settings** and select a directory for saving exported files.

**Delivery Settings** is collapsed by default. Use the disclosure arrow on the left of its title to expand or collapse it; the authorized-directory state remains visible in the header.

This directory is used to store files generated from query results.

Verify that:

- The directory exists or can be created according to the plugin's rules.
- The current user has the necessary write permissions.
- The directory is located within an allowed path.
- The directory does not contain important business files that should not be overwritten.

The plugin can export files only to directories authorized for the project.

### Step 4: Ask Questions in Natural Language

After the connection is available (see Step 2), you can submit analysis requests directly from the plugin workspace.

For example:

- "Summarize monthly order counts and sales revenue for 2026, sorted by month in ascending order."
- "Find employees who have left the company but still have active system accounts."
- "Compare employee IDs in two tables and list records that exist in only one table."
- "Show tasks that failed in the last 30 days and summarize their main error causes."

AI attempts to identify relevant tables, columns, and relationships using accessible database schema information, then generates and executes read-only queries.

The plugin provides AI-assisted read-only SQL analysis and comparison. It does not provide a separate reconciliation, mapping, or rule-checking workbench, a rule editor, or a difference report.

When business requirements are ambiguous, AI may ask follow-up questions about date ranges, account status definitions, or whether amounts include tax.

**Important when using AI conversations:**

When you ask a question from the workspace, the plugin automatically creates or switches to the appropriate assistant conversation and associates it with the current project.

If you manually create an **AI Database Assistant** conversation, select the appropriate project in the left workspace before asking questions.

This helps prevent queries from being executed in the wrong project context.

### Step 5: Review Query Results

After a query finishes, its result card displays information such as:

| Item | Description |
|---|---|
| Query columns | Column names included in the result |
| Data preview | The first 20 rows are displayed by default |
| Result row count | Number of rows in the saved result |
| Executed SQL | SQL statement actually executed by the database |
| Execution time | Time taken to execute the query |
| Completeness status | Indicates whether the result is complete or a limit has been reached |

Click **View** to inspect more detailed query results.

**Note:** The preview displays only part of the data. It does not mean the complete result contains only those rows. Export eligibility depends on the result completeness status.

If a query reaches a row count, byte size, or other execution limit, the plugin marks the result as incomplete.

The two default limits for a final result are **200,000 rows** and **8 MiB (8,388,608 bytes) of raw query output** (`maxResultBytes`, configurable through the plugin bundle `config`; accepted range 1 MiB–256 MiB, values outside it are clamped; if the setting is missing or invalid the effective ceiling is the 8 MiB default). The byte ceiling is usually the one that binds first: 200,000 rows can only fit in 8 MiB when an average row stays below roughly 40 bytes, so wider results stop at 8 MiB well before the advertised row cap and are marked incomplete. An incomplete result cannot be exported as a complete result; aggregate or narrow the query, or raise `maxResultBytes` in the plugin configuration.

A running query cannot be cancelled by the user; it stops at the configured query timeout (default 30 s) or a row or byte limit. There is no cancel button and no cancel API.

### Step 6: Export Query Results

After confirming that the result is complete and an export directory has been configured, click **Export**.

The plugin generates three files from the same saved query result:

| Format | Contents and Purpose |
|---|---|
| XLSX | Query data and related information, suitable for viewing, analysis, and delivery in Excel |
| CSV | Query data, suitable for data exchange and import into other systems |
| SQL | The read-only SQL statement actually executed, suitable for review or re-execution |

**Export rules:**

- All three files correspond to the same query.
- XLSX is limited to 1,048,576 rows per worksheet including the header row (1,048,575 data rows); exceeding it fails with `XLSX_ROW_LIMIT` instead of writing a truncated workbook. CSV and SQL are generated independently, so an XLSX failure does not abort them.
- Existing files are never overwritten: when a name is already taken, a timestamp suffix is added to the new file name.
- An incomplete (truncated) result refuses a complete export.
- Results that have been cleaned up cannot be exported again directly.
- An authorized, valid export directory must be configured.

The SQL file contains the query statement and metadata, not a copy of the returned data. It is not a data snapshot.

Re-executing the query may produce different results because of changes in database contents, permissions, or the execution environment.

Queries involving functions that return the current time, random values, or similar dynamic values are especially likely to produce different results when executed again.

---

## 2. Troubleshooting with Ask AI

When a database connection or plugin operation fails, some error messages provide an **Ask AI** button.

Clicking this button sends the relevant project context, error details, and troubleshooting information to the associated AI Database Assistant conversation and switches to that conversation.

You do not need to manually copy the entire error message.

Typical scenarios include:

- Database driver or compatibility client not found
- Host or port unreachable
- Database authentication failure
- SQL query execution errors
- Insufficient database permissions
- File export failure

AI can suggest troubleshooting steps based on the error information. However, the actual cause still needs to be verified against the database, network, client, and DSH environment.

**Privacy notice:** Error messages may contain database hosts, database names, or other environment information. Before using **Ask AI**, confirm that your selected model service meets your data security requirements.

---

## 3. Copying Database Connections From Other Projects

If the same database has already been configured in another project, you can use **Copy Connection From Another Project**.

Follow these steps:

1. Open the target project.
2. Select **Copy Connection From Another Project** next to **Add Connection**.
3. Select the source project and an existing connection.
4. Review the copied connection information.
5. Provide credentials if needed, save the connection, then run **Test connection** on it.

The copied information includes connection settings such as the host, port, username, database name, TLS and SSH settings, and the credential reference.

**Database passwords, query results, project export directories, and the previous test result are not copied.**

Copying is not a verification, so the copied connection starts as not verified. Run **Test connection** on the saved connection; only after that test passes is the copied connection available for queries in the target project.

---

## 4. Query Results and History Management

Each final query saves a separate result record for later viewing and review.

You can typically inspect:

- Query time
- Associated project and data source
- Executed SQL statement
- Result row counts and columns
- Query completeness
- Saved result data

Historical results are stored in the plugin data directory by default and do not automatically disappear when you close the result page.

### Cleaning Up Historical Results

If some historical data is no longer needed, use **Clean Up Historical Results** in the result list.

Before cleaning up, note that:

- Cleaned-up result snapshots cannot be used directly for another export.
- XLSX, CSV, and SQL files already exported to the project's designated directory are generally unaffected by internal history cleanup.
- Cleaning up historical results does not delete original business data from the database.

For important query results that must be retained long-term, export and back them up separately before cleanup.

---

## 5. Recommended Practices

### Use a Dedicated Read-Only Account

Create a dedicated read-only database account and grant only the minimum permissions necessary for the analysis.

Do not use a database administrator account simply because the plugin provides read-only SQL validation.

### Define Business Requirements Clearly

When asking questions, provide clear conditions whenever possible, such as:

- Query date range
- Business entities to analyze
- Definitions of relevant statuses
- Whether deleted or canceled records should be excluded
- Whether monetary amounts include tax
- Sorting and aggregation requirements

The clearer your business requirements, the more likely AI is to generate queries that match your intended analysis.

### Control Query Scope

For large databases, consider:

- Limiting the date range
- Adding appropriate filters
- Using grouping and aggregation
- Avoiding unrestricted retrieval of large datasets
- Manually reviewing the results of complex queries

### Protect Sensitive Data

AI queries may include database schema information, portions of query results, and user questions in the model context.

Before analyzing databases containing personal information, financial data, or other sensitive content, confirm the applicable model configuration, access permissions, and data usage requirements.

---

## 6. Frequently Asked Questions

### Why Does AI Need to Inspect the Database Schema First?

Table names, column names, and business meanings may differ across databases.

Inspecting the actual schema reduces the risk of referencing incorrect tables or columns. It also helps AI identify relationships between tables and determine appropriate aggregation logic.

However, AI may not automatically understand every business definition. Important conclusions still require human review.

### Why Does AI Ask Follow-Up Questions?

When a request lacks necessary conditions or has multiple reasonable interpretations, AI may ask about date ranges, business statuses, aggregation rules, or other details.

Answer according to the actual business rules rather than relying only on assumptions based on column names.

### Why Was My Query Result Truncated?

The query may have reached a row count, output byte size, execution time limit, or another execution restriction.

The defaults for one final result are 200,000 rows and 8 MiB (8,388,608 bytes) of raw output (`maxResultBytes`). Because the byte ceiling is shared by the whole result, wide rows reach the 8 MiB limit long before 200,000 rows: at 8 MiB only rows averaging roughly 40 bytes or less can reach the row cap.

Try narrowing the query period, adding filters, or performing an aggregated query first. If a larger complete result is genuinely required, raise `maxResultBytes` in the plugin configuration (accepted range 1 MiB–256 MiB; the effective fallback when it is unset or invalid is 8 MiB).

An incomplete (truncated) result refuses a complete export.

### Does SQL Server Support Windows Integrated Authentication?

No. The built-in SQL Server driver uses SQL authentication only; Windows integrated authentication is unavailable.

Use a SQL login for the connection. Named instances are supported, but a named instance cannot be combined with a fixed port.

### Why Can't the Built-in SQLite Driver Be Used?

The built-in SQLite reader requires Node.js 24+ because it depends on `node:sqlite`'s `setAuthorizer` write-blocking boundary.

On Node.js 22 the plugin refuses the built-in SQLite driver with an explicit message and points to the `sqlite3` compatibility mode instead of weakening protection.

### Why Does the Built-in Oracle Thin Driver Reject Oracle 11.2?

Oracle 11.2 must use SQL*Plus. Thin rejects 11.2 with `NJS-138`, and the plugin explains this and offers an explicit switch to SQL*Plus.

Nothing switches automatically, and the stored choice is never migrated.

### Can I Modify Database Records Through the Plugin?

No.

The plugin issues read-only queries only; it does not provide database writes, DDL operations, or stored procedure execution.

Read-only enforcement is defense in depth: single-statement enforcement, a lexical read-only SQL guard, and read-only connection settings. The authoritative boundary is the privileges of the database account itself, so always connect with a dedicated read-only account.

### Can Exported SQL Files Be Executed Directly?

SQL files contain the query statements actually executed. They can be used for review or re-execution in a compatible database environment with appropriate permissions.

However, SQL files do not preserve the original result data snapshot.

If database contents, permissions, or the execution environment change, re-execution may produce different results.

### Will Query History Be Retained Forever?

The current version does not automatically clean up historical query results by default.

However, history may still be lost through manual cleanup, deletion of the data directory, storage failures, or environment migration.

Export and independently back up results that must be retained long-term.

### Why Must I Test a Connection After Copying It?

Connection copying reuses configuration information only. It does not copy the password or the previous test result, and it does not guarantee that the credentials, network conditions, or database permissions remain valid.

Run **Test connection** on the copied, saved connection; the copied connection is usable in the target project only after that test passes.

### Can Query Results Be Shared Across Projects?

Database connections, export directories, and result histories are isolated between projects.

If another project needs access to the same database, you can copy the connection configuration and test it again.

However, historical query results from one project cannot automatically be treated as results belonging to another project.

---

## 7. Related Documentation

- [Project Overview](../README.md)
- [Installation and Upgrade](INSTALL.md)
- [Database Support](DATABASES.md)
- [Plugin Details](DETAIL.md)
- [Changelog](../CHANGELOG.md)
