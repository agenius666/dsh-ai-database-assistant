# AI Database Assistant

**Query databases using natural language and simplify data analysis.**

**English** | [简体中文](DETAIL.zh-CN.md)

AI Database Assistant supports five database engines: MySQL, PostgreSQL, SQL Server, Oracle, and SQLite. AI can automatically explore table schemas, generate and execute read-only SQL queries, analyze query results, and export XLSX, CSV, and SQL files.

## Key Features

- **Natural-language queries:** Ask questions directly without writing SQL manually.
- **AI-assisted analysis:** Automatically explore database schemas to help with statistics, joins, and data comparison.
- **Built-in drivers:** MySQL (`mysql2`), PostgreSQL (`pg`), SQL Server (native TDS), Oracle (Thin), and SQLite (`node:sqlite`); the command-line clients remain available as a compatibility mode.
- **Secure connections:** Explicit TLS modes that fail closed, optional SSH tunnels with pinned host-key fingerprints, and separate *Test connection* and *Save connection* actions.
- **Result management:** Save query history and review executed SQL, row counts, and result details.
- **Multiple export formats:** Export XLSX, CSV, and SQL files with one action.
- **Multi-project management:** Manage database connections and query results independently across projects.
- **Read-only safety:** Restrict non-read-only operations. Dedicated read-only database accounts are recommended.
- **Multilingual interface:** Supports 10 interface languages: Simplified Chinese (简体中文), Traditional Chinese (繁體中文), English, Japanese (日本語), Korean (한국어), Spanish (Español), French (Français), German (Deutsch), Russian (Русский), and Portuguese (Português).

AI-assisted read-only SQL analysis and comparison is supported; there is no separate reconciliation task, rule editor or difference report.

## Quick Start

1. Create a project and add a database connection.
2. Click **Save connection** to store it, then run **Test connection** on the saved connection. Saving does not verify the connection by itself; queries are enabled once the connection is marked **Available**.
3. Describe your query requirements to AI in natural language.
4. Review the analysis results and export files as needed.

## Requirements

- **Version:** 1.2.0
- **Platforms:** Windows and macOS
- **Environment:** DeepSeek Harness (DSH), Node.js >= 22 (the built-in SQLite reader requires Node.js 24+)

For detailed information, see the [README](../README.md).
