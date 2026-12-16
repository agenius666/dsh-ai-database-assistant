# Changelog

**English** | [简体中文](CHANGELOG.zh-CN.md)

This document records the official releases, feature improvements, compatibility changes, and known limitations of AI Database Assistant (DSH Plugin).

## 1.2.1

> Development and local verification only; this version has not been published to GitHub or npm.

### Changed

- **Delivery settings use the same disclosure as database connections and start collapsed.** The left arrow expands or collapses the card, while the authorized-directory state remains visible in the header. Switching projects restores the collapsed state.

### Fixed

- **Current and older DSH Host admission both work.** Workbench routes explicitly require authentication and accept the Peer admitted by current WebServer versions. Older Hosts retain the `connection.requestRejection` fallback, and requests with neither mechanism still receive HTTP 503 before any sensitive action.
- **SQL Server dependency security update.** `tedious` is pinned at 20.4.4 to include GHSA-2mw9-3rwf-qwcg. The exact DECIMAL reader and SQL Server contract remain covered by the complete public regression suite.
- **No query or platform behavior changes.** Apart from the security patch, SQL read-only enforcement, TLS/SSH handling, exports, and Windows/macOS path rules are unchanged.

## 1.2.0

1.2.0 is the five-database release. Every supported engine now has a built-in driver where the runtime provides it, and one shared, security-first connection workflow, with optional TLS and SSH on top. Read-only querying, result history, and XLSX/CSV/SQL export keep working exactly as before.

> Version 1.1.0 was an internal development iteration and was never published to npm or GitHub Releases. All of its changes are included in 1.2.0.

### Added

- **Built-in drivers for all five databases.** MySQL uses `mysql2` 3.24.6, PostgreSQL uses `pg` 8.23.1, SQL Server uses the native `tedious` 20.3.9 TDS reader, Oracle uses the `oracledb` 26.0.0 Thin driver, and SQLite uses the built-in `node:sqlite` reader, which is part of Node.js 24+ rather than an npm package, so on Node.js 22 a new SQLite connection uses the `sqlite3` command-line client instead. The command-line clients (`mysql`, `psql`, `sqlcmd`, `sqlplus`, `sqlite3`) remain available as an explicit compatibility mode.
- **Oracle Thin is generally available.** New Oracle connections use the built-in Thin driver and support Service Name, SID, TNS Alias, and a custom descriptor, over plain TCP or TCPS. Oracle 11.2 and older cannot use Thin; the plugin explains the incompatibility and offers an explicit switch to SQL*Plus instead of changing your settings.
- **One connection workflow for the four network databases:** Basic → Driver & protocol → SSL/TLS → SSH tunnel → Advanced → Actions. SQLite uses the same form without the TLS and SSH sections. Sections collapse with a live summary, and the layout adapts from two columns to one on narrow windows, in light and dark themes.
- **Test and Save are separate actions.** *Test connection* exercises the form as typed, including a password or TLS key passphrase you have not saved, and writes nothing: no connection, no status, no credential. *Save connection* stores the configuration but does not claim the connection works.
- **Staged diagnostics** for configuration, DNS, TCP, SSH, TLS, authentication, and server version, with 16 stable error categories that keep the original database error codes while redacting secrets.
- **TLS for MySQL, PostgreSQL, SQL Server, and Oracle.** MySQL and PostgreSQL offer disabled / encrypted only / verify CA / verify CA and hostname; SQL Server adds a custom CA with server-name verification; Oracle offers `required` and `verify-dn`, and `verify-dn` can use the operating-system trust store. A certificate or identity failure always fails closed — the plugin never silently downgrades to an unencrypted connection.
- **SSH tunnels for MySQL, PostgreSQL, SQL Server, and Oracle**, with password or private-key authentication (including encrypted keys). The host key is always checked against a fingerprint you saved; an unknown key is refused, and the observed fingerprint is shown so you can confirm it deliberately.
- **SQL Server named instances** (`instanceName` without a fixed port), plus the `sqlcmd` compatibility mode.
- **Per-connection timeouts** for connecting and for queries, independent of each other.
- **Whitelisted custom parameters** for the advanced cases (MySQL `timezone`/`appName`, PostgreSQL `application_name`, SQL Server `appName`); unknown keys are rejected rather than silently ignored.
- **Native directory pickers and an in-app file browser** for CA files, client certificates and keys, Oracle Wallets, TNS directories, and SQLite database files.
- **Connection receipts** that record the driver, transport, TLS verification level, SSH use, server version, and the time of the last connection test, and are invalidated when the configuration changes.

### Changed

- **New connections are secure by default.** New MySQL, PostgreSQL, and SQL Server connections with built-in drivers use TLS with full server-identity verification; a new Oracle Thin connection uses TCPS `required`; SQLite opens the file read-only and needs no TLS.
- **Existing connections are never migrated.** A connection saved without a driver, TLS mode, or SSH setting keeps the transport and protections it had. Loading, copying, importing, and restarting do not rewrite it.
- **Switching between the built-in driver and the command-line client keeps the TLS and SSH settings dormant** instead of deleting them, so switching back restores the same configuration.
- **Saving no longer implies a working connection.** The interface distinguishes "not verified", "last test failed", and "saved but unavailable".
- **Missing-driver messages point first at the supported fix:** reinstall or update the plugin in the DSH plugin manager and restart DSH. A local development directory may still install dependencies with `npm ci --omit=dev`.
- **XLSX exports respect Excel's 1,048,576-row sheet limit** and report `XLSX_ROW_LIMIT` instead of writing a truncated or incomplete workbook.

### Fixed

- **SSH password and private-key passphrase saving.** A connection that tested successfully could fail to save with a missing-credential error; SSH secrets are now written as DSH credentials before the connection is validated, and a failed save removes only the credential it created and restores the previous one when editing.
- **MySQL query timeouts now stop the statement on the server**, instead of leaving it running and blocking later operations.
- **Truncated results are now detected reliably**, including the case where the row limit is reached exactly, so an incomplete result is never presented or exported as complete.
- **Oracle connection and TLS failures are classified correctly**: transport interruptions are no longer reported as "database does not exist", and TLS handshake failures are no longer reported as an unsupported feature.
- **Long-latency reads** adapt their fetch batch to the observed row width, and the command-line transport retries connection establishment only, never a SQL error or a timeout.
- **A damaged connection store now fails closed.** If the saved-connection file cannot be parsed, the plugin refuses the operation instead of replacing it with an empty list, so a damaged file cannot silently erase every saved connection.
- **Password and TLS-secret saves are compensated.** A failed save no longer leaves an orphan credential behind, and a connection is not reported as failed because of the credential it just wrote.
- **A saved SSH host key is verified before authentication** on the diagnostic probe path as well as on query connections, so a changed host key is refused before any credential is sent.
- **`maxResultBytes` is clamped to the supported 1 MiB–256 MiB range** instead of accepting an out-of-range value.

### Known limitations

- **No user-initiated query cancel.** A query stops at its timeout or when it reaches the row or byte ceiling.
- **No separate reconciliation workbench.** The plugin supports AI-assisted read-only SQL analysis and comparison; there is no reconciliation task, rule editor, mapping editor, or difference report.
- **Oracle 11.2 requires SQL*Plus.** The built-in Thin driver needs Oracle 12.1 or later.
- **The built-in SQLite reader requires Node.js 24+.** On Node.js 22 a new SQLite connection uses the `sqlite3` command-line client instead; the plugin states the reason rather than weakening read-only protection.
- **Some TCP/TLS combinations are refused by design** rather than downgraded: Oracle Thin with TCPS and an SSH tunnel, a TNS alias combined with TCPS, and strict command-line TLS verification behind a local tunnel.
- **In-app file browsing depends on a host capability.** When the DSH build exposes only the native directory picker, the Browse button explains that in-app browsing is unavailable and asks for an absolute path.
- **Results are limited by default to 8 MiB** (configurable from 1 MiB to 256 MiB) and 200,000 rows per source. An incomplete result cannot be exported as complete.
- **Saving a connection does not verify it.** Use *Test connection* before relying on a saved connection, and again after copying or editing it.
- **SQL Server time precision:** fractional seconds beyond millisecond precision in `datetime2`, `time`, and `datetimeoffset` may be read at millisecond precision. Convert the column to text in the query to keep full precision.

## 1.0.4

This release is a documentation and packaging update. No changes were made to database queries, read-only safety checks, business logic, or user interface behavior.

### Documentation and Packaging

- **Chinese documentation is now included in the npm package:** `README.zh-CN.md`, `CHANGELOG.zh-CN.md`, and the Chinese versions of the installation, usage, database support, and plugin detail guides now ship with the package, so they are available in an installed copy.
- **The Chinese plugin detail page is selected automatically:** the `zh` locale points to `docs/DETAIL.zh-CN.md`, while the `en` locale continues to point to `docs/DETAIL.md`.
- **Improved bilingual documentation links:** navigation links between the English and Chinese README, changelog, installation guide, user guide, database support guide, and plugin detail page now point to the matching language.

### Interface Languages

- The plugin continues to support 10 interface languages: Simplified Chinese, Traditional Chinese, English, Japanese, Korean, Spanish, French, German, Russian, and Portuguese.
- Plugin directory detail pages are maintained in Chinese and English only; other interface languages use the English detail page according to DSH rules.

### Platforms

- Windows and macOS remain the supported platforms. Linux is not supported.

## 1.0.3

This release focuses on improving **Windows/macOS compatibility, database read-only safety, query result accuracy, and runtime stability**, along with enhancements to installation procedures, error handling, and multilingual interfaces.

### Installation and Compatibility

- **Official support for Windows and macOS** through DeepSeek Harness (DSH). Linux is not an officially supported platform.
- **Minimum Node.js version increased to 22** to align with database driver requirements. Verified Windows/macOS DSH Host environments use Node.js 24.21.0.
- **SQL Server now uses the built-in native TDS driver** `tedious@20.3.9`, eliminating the need to install `sqlcmd`.
- **Improved runtime dependency installation guidance:** Required dependencies are installed automatically through npm. When installing from a local ZIP or source directory, run `npm ci --omit=dev` first.
- Improved connection compatibility and error reporting across database clients to make configuration, authentication, and driver issues easier to diagnose.

### Database Security

- **Strengthened read-only SQL validation** to further restrict multi-statement execution and client commands that could bypass read-only protections.
- Enhanced SQL Server multi-statement validation to prevent non-read-only operations from being combined using unusual line breaks, comments, or similar techniques.
- Strengthened Oracle SQL*Plus client-command validation to reject dangerous commands and non-read-only statements concealed by blank lines or control characters.
- Improved SQLite query restrictions to prevent related extension functions from accessing or modifying host files.
- Retained query timeout, result row count, and output size limits. Results exceeding these limits are explicitly marked as incomplete and cannot be exported.

**Security recommendation:** Always use a dedicated read-only database account with only the permissions required for the intended queries. The plugin's SQL safety checks do not replace database-level access controls.

### Query Results and Data Accuracy

- **Improved high-precision SQL Server numeric handling** to avoid precision loss when `MONEY`, `SMALLMONEY`, and high-precision `DECIMAL` values are converted through ordinary numeric representations.
- Improved query result snapshot management so previews, completeness checks, and exports use a consistent source of saved data.
- Corrected completeness checks in certain pagination and result truncation scenarios to prevent incomplete datasets from being incorrectly marked as complete.
- Improved column name preservation and display for empty result sets, helping users identify the structure of returned query data.
- Improved messages related to query truncation and `LEFT JOIN` validation.
- Enhanced XLSX, CSV, and SQL export handling to improve the accuracy and consistency of monetary and high-precision numeric values.

### Project and Data Protection

- **Strengthened project configuration file protection:** When a project configuration index is corrupted or malformed, the plugin rejects operations that could overwrite the original configuration and provides a clear error message.
- A corrupted project index is not automatically replaced with an empty configuration, and the original project data directory is preserved.
- Under normal operation, projects, database connections, export directories, and query histories are organized and isolated by project.
- Improved exception handling and error reporting to reduce the impact of configuration errors on subsequent operations.

Corrupted project configurations may still require manual repair or restoration from a backup.

### User Interface and Experience

- **Expanded and refined support for 10 interface languages:** Simplified Chinese, Traditional Chinese, English, Japanese, Korean, Spanish, French, German, Russian, and Portuguese.
- Interface language follows the DSH language settings, with improvements to selected labels, status messages, and error notifications.
- Improved database connection testing and failure feedback, preserving useful original error details where possible while handling sensitive information.
- Refined the **Ask AI** entry point and error context transfer to help users investigate connection and query failures through AI conversations.
- Improved stability when switching projects, displaying query results, and exporting files.

### Known Limitations

- **SQL Server time precision:** For `datetime2`, `time`, and `datetimeoffset`, fractional seconds with more than three digits may be retrieved at millisecond precision only. To preserve full precision, convert the relevant column to text in the SQL query.
- **Query result size:** Results exceeding row count or output byte limits are marked as incomplete and cannot be exported directly. Narrow the query scope, add filters, or aggregate data first.
- **Windows network shares:** The availability of UNC paths depends on network connectivity, share permissions, and system configuration. Directories that cannot be accessed safely will be rejected.
- **External database clients:** MySQL, PostgreSQL, Oracle, and SQLite still require their corresponding command-line clients. SQL Server uses the built-in driver.
- **Project configuration recovery:** Corrupted project configuration indexes are protected against overwriting, but automatic backup restoration is not currently provided.
- **Platform scope:** This release officially supports Windows and macOS only. Linux compatibility is not guaranteed.

---

For more information about installation, database connections, and usage, see:

- [Installation Guide](docs/INSTALL.md)
- [User Guide](docs/USAGE.md)
- [Database Support](docs/DATABASES.md)
