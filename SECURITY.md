# Security Policy

## Supported Versions

Security fixes are prioritized for the latest stable release of AI Database Assistant.

Older versions may not receive security updates. Users are encouraged to keep the plugin up to date.

## Reporting a Vulnerability

If you discover a security vulnerability, please report it privately through GitHub's vulnerability reporting feature:

https://github.com/agenius666/dsh-ai-database-assistant/security/advisories/new

Please do not disclose security vulnerabilities through public GitHub Issues, discussions, or pull requests before coordinated disclosure.

When submitting a report, please include:

- A description of the vulnerability and its potential impact.
- The affected plugin version and operating system.
- Steps to reproduce the issue.
- A proof of concept, if available and safe to share.
- Any relevant logs with sensitive information removed.

**Never include real database passwords, API keys, access tokens, production data, or other confidential information in reports.**

## Security Considerations

AI Database Assistant is designed for read-only database analysis. This section describes what the plugin itself enforces, and what remains the responsibility of the database and the operator.

### Read-Only Controls

Read-only behaviour is enforced in layers, and every database access passes through the same controlled execution layer:

- **Single-statement validation.** Multi-statement input is rejected before execution, so a read-only statement cannot be followed by a second statement.
- **A read-only SQL guard.** Statements are classified on a masked copy of the SQL (string literals, quoted identifiers, comments, and dollar-quoted bodies are removed first), and write statements, DDL, client directives such as `INTO OUTFILE`, and statements with hidden side effects are refused.
- **Connection-level read-only settings** applied by the execution layer, plus, for the built-in SQLite reader, an authorizer that blocks writes at the database interface.
- **Resource ceilings.** Row limits, result byte limits, and query timeouts bound every query; an incomplete result is marked as such and cannot be exported as complete.

**These checks are defense in depth, not an absolute guarantee.** The authoritative boundary is the privilege of the database account. A lexical guard cannot detect a user-defined function that writes rows, and a stored procedure or view can have side effects the plugin cannot see. **Always connect with a dedicated read-only account.**

### Credential Handling

- Passwords, SSH passwords, SSH private-key passphrases, and TLS client-key passphrases can be stored as references to the DSH credential store; the secret itself is not written into the plugin's connection files.
- Secret values are read from the credential store only when a connection is opened, and output is redacted: known secrets are replaced before error text, diagnostics, logs, or results are shown.
- Credential-provider error text is never forwarded to the interface, because it may quote the secret.
- Plaintext secrets supplied in a source file are rejected rather than silently accepted.

### Workbench Host Admission

- Every workbench route explicitly requires authentication. Current DSH Hosts admit the request through WebServer and pass the resulting Peer to the route handler; older Hosts use the legacy `connection.requestRejection` fallback.
- If neither admission mechanism is available, the route returns HTTP 503 before project, credential, query, result, or export code runs. The compatibility change does not make sensitive routes anonymous.

### TLS and SSH

- **TLS modes are explicit and fail closed.** MySQL and PostgreSQL offer `disabled`, `required`, `verify-ca`, and `verify-identity`; SQL Server offers `disabled`, `required`, and `verify-identity` (chain-only verification is deliberately not offered, because the driver has no supported switch for it); Oracle offers `disabled`, `required`, and `verify-dn`. A certificate or identity failure aborts the connection; the plugin never retries the same connection unencrypted.
- **New connections default to strong settings.** New MySQL, PostgreSQL, and SQL Server connections with built-in drivers default to full server-identity verification; new Oracle Thin connections default to TCPS `required`, which encrypts without claiming identity verification.
- **SSH host keys are pinned.** An SSH tunnel requires a saved host-key fingerprint. An unknown or changed key is refused and the observed fingerprint is shown so the user can confirm it deliberately; there is no "trust any host" path.
- **Some combinations are refused instead of silently downgraded**, because the client would end up validating the local tunnel endpoint rather than the real server name.
- SSH tunnels listen only on a temporary loopback port and are created inside the read-only execution layer.

### Data Protection

- Projects, connections, results, and exports are stored under the DSH home directory (`~/.dsh/ai-database-assistant/` by default) and are isolated per project.
- A corrupted or malformed project index is never overwritten with an empty configuration; the plugin refuses the operation and reports the problem instead.
- Query results are saved as snapshots; exporting never re-runs a query to fill a gap.
- Database content is treated as untrusted data. Table names, column values, and comments are never interpreted as instructions by the plugin.

### Operator Responsibilities

Users should:

- Use dedicated database accounts with the minimum necessary read permissions.
- Avoid connecting with database administrator credentials.
- Review generated SQL and AI-assisted analysis for correctness.
- Ensure that AI model providers and data handling policies meet their security requirements.
- Keep DeepSeek Harness, database clients, and plugin dependencies updated.
- V1.2.1 pins `tedious` at 20.4.4 to include the GHSA-2mw9-3rwf-qwcg fix; source installations should keep the lockfile-aligned dependency rather than mixing versions.

Application-level SQL restrictions do not replace database-level access controls. Network exposure of the database servers, database auditing, and account lifecycle management remain the operator's responsibility.

## Responsible Disclosure

Please allow maintainers an opportunity to investigate and address reported vulnerabilities before public disclosure.

Confirmed vulnerabilities may be addressed through security updates and GitHub Security Advisories.

## Scope

This security policy applies to the AI Database Assistant plugin maintained in this repository.

Security issues affecting DeepSeek Harness itself or third-party database software should also be reported to their respective maintainers.
