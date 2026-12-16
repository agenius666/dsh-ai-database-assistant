window.__ModuleLoader__.load({
  id: '@agenius/dsh-ai-database-assistant',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const {useCallback, useEffect, useMemo, useRef, useState} = React;
    // Render-time translation: the workbench is written with Simplified
    // Chinese source strings; `e()` translates text children and display-only
    // props through the active DSH locale table. Values, keys and handlers are
    // never touched.
    const DATA_TAGS = new Set(['pre', 'code', 'td', 'th']);
    const e = (tag, props, ...children) => {
      // SQL, code and table cells carry database data: translating a cell whose
      // text happens to equal a UI key (a value of `保存` became `Save` in the
      // English UI) silently rewrites the data on screen. `raw` opts a specific
      // text node (a column name, a data-source name) out as well.
      const {raw, ...rest} = props ?? {};
      const translate = raw !== true && !DATA_TAGS.has(tag);
      return h(
        tag,
        translateDisplayProps(rest),
        ...children.map((child) => (typeof child === 'string' && translate ? tr(child) : child)),
      );
    };

    const PANEL_ID = 'ai-database-assistant';
    const NS = 'ai-database-assistant';
    const ROUTE = '/__ai-database-assistant';
    const STORE_KEY = 'dsh.ai-database-assistant.project.v1';
    const REVIEWER_KEY = 'dsh.ai-database-assistant.reviewer.v1';
    const SESSION_KEY = (projectId) => `dsh.ai-database-assistant.session.${projectId}`;
    const DRAFT_KEY = (projectId) => `dsh.ai-database-assistant.draft.${projectId}`;
    const PROJECT_EVENT = 'ai-database-assistant:project';

    /* ------------------------------------------------------------------ */
    /* i18n                                                                */
    /* ------------------------------------------------------------------ */

    const DICT = {
      zh: {
        'panel.label': 'AI 数据库助手',
        'tab.sources': '项目与数据源',
        'tab.mapping': '字段映射',
        'tab.rules': '核对规则',
        'tab.tasks': '核对任务',
        'tab.results': '核对结果',
        'tab.evidence': '分析证据',
        'common.refresh': '刷新',
        'common.save': '保存',
        'common.cancel': '取消',
        'common.delete': '删除',
        'common.close': '关闭',
        'common.loading': '加载中…',
        'common.none': '暂无数据',
        'common.optional': '可留空',
        'common.copy': '复制',
        'common.copied': '已复制',
        'project.title': '分析项目',
        'project.new': '新建项目',
        'project.name': '项目名称',
        'project.desc': '项目说明',
        'project.current': '当前项目',
        'project.rename': '重命名',
        'project.deleteHint': '删除只移除项目记录，已生成的成果文件与证据包会保留在磁盘。',
        'session.pick': '选择要绑定的会话',
        'session.boundTo': '已绑定会话',
        'source.addDb': '添加数据库连接',
        'source.import': '导入数据文件',
        'source.name': '数据源名称',
        'source.dialect': '数据库类型',
        'source.host': '主机',
        'source.port': '端口',
        'source.user': '账号',
        'source.database': '数据库/服务名',
        'source.passwordRef': '凭据引用名（可选）',
        'source.passwordRefHint': '密码不保存在插件里；请先在 DSH 凭据中保存，再填写引用名。',
        'source.filePath': 'SQLite 数据库文件（绝对路径）',
        'source.importPath': '文件绝对路径',
        'source.sheet': '工作表（可选）',
        'source.test': '测试连接',
        'source.inspect': '查看库表',
        'source.describe': '查看字段',
        'source.status': '状态',
        'source.available': '可用',
        'source.unavailable': '不可用',
        'source.untested': '未测试',
        'source.rows': '行数',
        'source.cols': '字段数',
        'source.enforcement': '只读级别',
        'source.delete': '移除数据源',
        'mapping.title': '字段映射助手',
        'mapping.hint': '选择左右数据源，查看双方字段，生成主键映射建议。AI 或程序给出的映射都只是“待确认”，必须由你确认后才能用于正式核对。',
        'mapping.left': '左侧数据源',
        'mapping.right': '右侧数据源',
        'mapping.keyLeft': '左侧主键列',
        'mapping.keyRight': '右侧主键列',
        'mapping.fieldLeft': '左侧比较列',
        'mapping.fieldRight': '右侧比较列',
        'mapping.createRule': '用此映射新建规则',
        'mapping.preview': '字段对照',
        'rule.title': '核对规则',
        'rule.new': '新建规则',
        'rule.kind': '规则类型',
        'rule.name': '规则名称',
        'rule.status': '状态',
        'rule.version': '版本',
        'rule.preview': '预览与校验',
        'rule.confirm': '确认规则',
        'rule.disable': '停用',
        'rule.run': '执行核对',
        'rule.previewOk': '校验通过',
        'rule.saved': '规则已保存',
        'rule.needConfirm': '未确认规则不能正式执行；可先用“预览执行”并标注未确认。',
        'run.title': '核对任务',
        'run.start': '启动任务',
        'run.cancel': '取消任务',
        'run.status': '状态',
        'run.progress': '进度',
        'run.exceptions': '异常数',
        'run.duration': '耗时',
        'run.complete': '完整性',
        'run.error': '错误原因',
        'run.rule': '规则',
        'run.empty': '还没有任务。选择一条已确认规则并执行。',
        'result.title': '核对结果',
        'result.pickRun': '选择任务',
        'result.summary': '结果概览',
        'result.exceptions': '异常明细',
        'result.review': '复核',
        'result.reviewer': '复核人',
        'result.note': '复核意见',
        'result.mark': '记录复核',
        'result.detail': '查看详情',
        'result.sql': '执行语句',
        'result.coverage': '覆盖范围',
        'result.noException': '本任务没有异常记录。注意：这不等于不存在问题。',
        'result.incomplete': '结果不完整，不得据此认定全量无异常。',
        'evidence.title': '分析证据',
        'evidence.export': '导出证据包',
        'evidence.report': '导出报告',
        'evidence.lastExport': '最近导出',
        'evidence.verified': '哈希校验通过',
        'evidence.note': '证据包不会覆盖既有目录；哈希用于校验导出后未被改动，不是第三方存证。',
      },
      en: {
        'panel.label': 'AI Database Assistant',
        'tab.sources': 'Project & sources',
        'tab.mapping': 'Field mapping',
        'tab.rules': 'Rules',
        'tab.tasks': 'Tasks',
        'tab.results': 'Results',
        'tab.evidence': 'Evidence',
        'common.refresh': 'Refresh',
        'common.save': 'Save',
        'common.cancel': 'Cancel',
        'common.delete': 'Delete',
        'common.close': 'Close',
        'common.loading': 'Loading…',
        'common.none': 'Nothing yet',
        'common.optional': 'optional',
        'common.copy': 'Copy',
        'common.copied': 'Copied',
        'project.title': 'Analysis project',
        'project.new': 'New project',
        'project.name': 'Project name',
        'project.desc': 'Description',
        'project.current': 'Current project',
        'project.rename': 'Rename',
        'project.deleteHint': 'Deleting removes the project record only; exported files and evidence packs stay on disk.',
        'session.pick': 'Session to bind',
        'session.boundTo': 'Bound session',
        'source.addDb': 'Add database',
        'source.import': 'Import record file',
        'source.name': 'Source name',
        'source.dialect': 'Database type',
        'source.host': 'Host',
        'source.port': 'Port',
        'source.user': 'User',
        'source.database': 'Database / service',
        'source.passwordRef': 'Credential reference (optional)',
        'source.passwordRefHint': 'Passwords are never stored by the plugin; save one in DSH credentials and reference the credential here.',
        'source.filePath': 'SQLite file (absolute path)',
        'source.importPath': 'File absolute path',
        'source.sheet': 'Sheet (optional)',
        'source.test': 'Test connection',
        'source.inspect': 'Inspect tables',
        'source.describe': 'Inspect columns',
        'source.status': 'Status',
        'source.available': 'Available',
        'source.unavailable': 'Unavailable',
        'source.untested': 'Not tested',
        'source.rows': 'Rows',
        'source.cols': 'Columns',
        'source.enforcement': 'Read-only level',
        'source.delete': 'Remove source',
        'mapping.title': 'Field mapping helper',
        'mapping.hint': 'Pick both sources and compare their columns. Any mapping produced by AI or by this page is a proposal that you must confirm.',
        'mapping.left': 'Left source',
        'mapping.right': 'Right source',
        'mapping.keyLeft': 'Left key column',
        'mapping.keyRight': 'Right key column',
        'mapping.fieldLeft': 'Left compare column',
        'mapping.fieldRight': 'Right compare column',
        'mapping.createRule': 'Create rule from this mapping',
        'mapping.preview': 'Column pairs',
        'rule.title': 'Rules',
        'rule.new': 'New rule',
        'rule.kind': 'Rule kind',
        'rule.name': 'Rule name',
        'rule.status': 'Status',
        'rule.version': 'Version',
        'rule.preview': 'Preview & validate',
        'rule.confirm': 'Confirm rule',
        'rule.disable': 'Disable',
        'rule.run': 'Run reconciliation',
        'rule.previewOk': 'Validation passed',
        'rule.saved': 'Rule saved',
        'rule.needConfirm': 'An unconfirmed rule cannot run formally; use preview run and mark the run unconfirmed.',
        'run.title': 'Tasks',
        'run.start': 'Start',
        'run.cancel': 'Cancel',
        'run.status': 'Status',
        'run.progress': 'Progress',
        'run.exceptions': 'Exceptions',
        'run.duration': 'Duration',
        'run.complete': 'Completeness',
        'run.error': 'Error',
        'run.rule': 'Rule',
        'run.empty': 'No task yet. Pick a confirmed rule and run the rule.',
        'result.title': 'Results',
        'result.pickRun': 'Task',
        'result.summary': 'Summary',
        'result.exceptions': 'Exceptions',
        'result.review': 'Review',
        'result.reviewer': 'Reviewer',
        'result.note': 'Note',
        'result.mark': 'Record review',
        'result.detail': 'Details',
        'result.sql': 'Statements',
        'result.coverage': 'Coverage',
        'result.noException': 'No exception in this run. That does not mean nothing is wrong.',
        'result.incomplete': 'The result is incomplete; do not conclude that everything is fine.',
        'evidence.title': 'Evidence',
        'evidence.export': 'Export evidence pack',
        'evidence.report': 'Export report',
        'evidence.lastExport': 'Last export',
        'evidence.verified': 'Hashes verified',
        'evidence.note': 'Packs are never overwritten. Hashes prove the files were not modified after export; they are not third-party notarization.',
      },
    };

    /* ------------------------------------------------------------------ */
    /* Runtime UI translation (zh / zh-TW / en)                            */
    /* ------------------------------------------------------------------ */

    /**
     * Exact Simplified-Chinese surface strings → English / Traditional.
     *
     * A table keyed by the rendered Simplified text keeps translations close to
     * the UI without rewriting every render site: the `e()` helper translates
     * text children and the display-only props below at render time.
     */
    const UI_TRANSLATIONS = [
      ["AI 数据库助手", "AI Database Assistant", "AI 資料庫助手"],
      ["用自然语言查询与分析数据", "Query and analyze data in natural language", "以自然語言查詢與分析資料"],
      ["只读连接 MySQL / PostgreSQL / SQL Server / Oracle / SQLite；AI 自己查表、写 SQL、执行并解释结果。需要导出时生成 Excel、CSV 和最终 SQL。", "Read-only connections to MySQL, PostgreSQL, SQL Server, Oracle and SQLite. The assistant explores schemas, writes SQL, runs it and explains the result. Exports produce Excel, CSV and the final SQL.", "唯讀連線 MySQL / PostgreSQL / SQL Server / Oracle / SQLite；AI 自行查表、撰寫 SQL、執行並解釋結果。需要匯出時產生 Excel、CSV 與最終 SQL。"],
      ["正在切换项目…", "Switching project…", "正在切換專案…"],
      ["正在切换项目", "Switching project", "正在切換專案"],
      ["未选择项目", "No project selected", "未選擇專案"],
      ["工作台加载失败", "Failed to load the workbench", "工作台載入失敗"],
      ["重试", "Retry", "重試"],
      ["本地插件服务暂时没有返回数据。已有项目不会丢失；可直接重试，仍失败时请查看宿主日志。", "The local plugin service returned no data. Existing projects are safe; retry, and check the host log if it keeps failing.", "本機外掛服務暫時沒有回傳資料。既有專案不會遺失；可直接重試，仍失敗時請查看宿主日誌。"],
      ["正在加载新项目的数据…", "Loading the new project…", "正在載入新專案的資料…"],
      ["先建一个项目", "Create a project first", "先建立一個專案"],
      ["项目保存数据库连接、保存目录和会话历史。点上方「新建项目」开始。", "A project stores database connections, the delivery directory and session history. Start with “New project” above.", "專案會保存資料庫連線、交付目錄與工作階段歷史。點上方「新增專案」開始。"],
      ["数据库连接", "Database connections", "資料庫連線"],
      ["收起设置", "Hide settings", "收合設定"],
      ["添加连接", "Add connection", "新增連線"],
      ["复制其他项目连接", "Copy from another project", "複製其他專案連線"],
      ["刷新", "Refresh", "重新整理"],
      ["还没有数据库连接。点「添加连接」选择数据库类型（MySQL / PostgreSQL / SQL Server / Oracle / SQLite）。", "No database connections yet. Choose “Add connection” and pick MySQL, PostgreSQL, SQL Server, Oracle or SQLite.", "尚無資料庫連線。點「新增連線」選擇資料庫類型（MySQL / PostgreSQL / SQL Server / Oracle / SQLite）。"],
      ["测试连接", "Test connection", "測試連線"],
      ["编辑", "Edit", "編輯"],
      ["删除连接", "Delete connection", "刪除連線"],
      ["可用", "Available", "可用"],
      ["不可用", "Unavailable", "不可用"],
      ["未测试", "Not tested", "未測試"],
      ["新建数据库连接", "New database connection", "新增資料庫連線"],
      ["编辑数据库连接", "Edit database connection", "編輯資料庫連線"],
      ["使用只读账号；密码保存在 DSH 凭据中，这里只填引用名。SQLite 以只读方式打开文件。", "Use a read-only account. Passwords live in DSH credentials; enter only the credential reference here. SQLite is opened read-only.", "使用唯讀帳號；密碼保存在 DSH 憑證中，這裡只填參照名稱。SQLite 以唯讀方式開啟檔案。"],
      ["数据库类型", "Database type", "資料庫類型"],
      ["连接名称", "Connection name", "連線名稱"],
      ["数据库文件路径", "Database file path", "資料庫檔案路徑"],
      ["绝对路径；只会以只读方式打开，不会创建或修改文件", "Absolute path; opened read-only and never created or modified", "絕對路徑；只會以唯讀方式開啟，不會建立或修改檔案"],
      ["本机绝对路径（按当前操作系统填写）", "Absolute path on this machine (use this OS format)", "本機絕對路徑（依目前作業系統填寫）"],
      ["主机", "Host", "主機"],
      ["端口", "Port", "連接埠"],
      ["只读账号", "Read-only user", "唯讀帳號"],
      ["数据库", "Database", "資料庫"],
      ["可选；Oracle/SQL Server/PostgreSQL 的默认 schema", "Optional; default schema for Oracle / SQL Server / PostgreSQL", "選填；Oracle / SQL Server / PostgreSQL 的預設 schema"],
      ["信任服务器证书（仅用于自签名测试环境；默认关闭）", "Trust server certificate (self-signed test environments only; off by default)", "信任伺服器憑證（僅供自簽測試環境；預設關閉）"],
      ["密码", "Password", "密碼"],
      ["仅用于本次保存，不会写入配置或日志", "Used only for this save; never written to configuration or logs", "僅用於本次儲存，不會寫入設定或日誌"],
      ["可选；留空则使用凭据引用", "Optional; leave empty to use the credential reference", "選填；留空則使用憑證參照"],
      ["凭据引用", "Credential reference", "憑證參照"],
      ["只能使用字母、数字、下划线，且必须以字母或下划线开头；与上方密码二选一", "Letters, digits and underscores only, starting with a letter or underscore; use either this or the password above", "僅可使用字母、數字與底線，且必須以字母或底線開頭；與上方密碼擇一"],
      ["记住密码（保存到 DSH 凭据）", "Remember password (saved in DSH credentials)", "記住密碼（儲存至 DSH 憑證）"],
      ["客户端可执行文件", "Client executable", "用戶端執行檔"],
      ["可选；留空则自动从系统 PATH 查找。填写本机 MySQL 客户端可执行文件的绝对路径。", "Optional; when empty the client is resolved from the system PATH. Enter the absolute path of the MySQL client on this machine.", "選填；留空則自動從系統 PATH 尋找。填寫本機 MySQL 用戶端執行檔的絕對路徑。"],
      ["可选；留空则自动从系统 PATH 查找。填写本机 MySQL 客户端可执行文件的绝对路径。", "Optional; when empty the client is resolved from the system PATH. Enter the absolute path of the MySQL client on this machine.", "選填；留空則自動從系統 PATH 尋找。填寫本機 MySQL 用戶端執行檔的絕對路徑。"],
      ["本机 MySQL 客户端可执行文件的绝对路径", "Absolute path of the local MySQL client", "本機 MySQL 用戶端執行檔的絕對路徑"],
      ["保存并测试", "Save and test", "儲存並測試"],
      ["取消编辑", "Cancel editing", "取消編輯"],
      ["更新并测试", "Update and test", "更新並測試"],
      ["交付设置", "Delivery settings", "交付設定"],
      ["已授权目录", "Authorized directory", "已授權目錄"],
      ["结果保存目录", "Result directory", "結果儲存目錄"],
      ["Excel、CSV、SQL 只会写入这里", "Excel, CSV and SQL files are written here only", "Excel、CSV、SQL 只會寫入這裡"],
      ["选择目录", "Choose directory", "選擇目錄"],
      ["保存目录", "Save directory", "儲存目錄"],
      ["问 AI", "Ask AI", "詢問 AI"],
      ["直接用自然语言描述你要的数据。AI 会自己查表、写并执行只读 SQL；不清楚时会反问你，可继续补充或修改。", "Describe the data you need in natural language. The assistant explores schemas, writes and runs read-only SQL, and asks follow-up questions when the requirement is ambiguous.", "直接用自然語言描述你要的資料。AI 會自行查表、撰寫並執行唯讀 SQL；不清楚時會反問，可繼續補充或修改。"],
      ["例如：统计 2026 年各数据库备份失败的次数，按失败次数从高到低排序", "e.g. Count failed backups per database in 2026, highest first", "例如：統計 2026 年各資料庫備份失敗的次數，依失敗次數由高到低排序"],
      ["发送", "Send", "傳送"],
      ["查询结果", "Query results", "查詢結果"],
      ["清理历史结果", "Clear history", "清除歷史結果"],
      ["清理插件内部历史快照，仅保留最近 10 个；已导出的 Excel/CSV/SQL 文件不会受影响。", "Clear the plugin's internal result snapshots, keeping the latest 10. Exported Excel/CSV/SQL files are untouched.", "清除外掛內部歷史快照，僅保留最近 10 個；已匯出的 Excel/CSV/SQL 檔案不受影響。"],
      ["还没有结果。向 AI 提问并执行查询后，这里会列出可查看与导出的结果。", "No results yet. Ask the assistant and run a query; viewable and exportable results will appear here.", "尚無結果。向 AI 提問並執行查詢後，這裡會列出可檢視與匯出的結果。"],
      ["查看", "View", "檢視"],
      ["导出", "Export", "匯出"],
      ["导出 Excel、CSV、SQL 三个文件", "Export Excel, CSV and SQL", "匯出 Excel、CSV、SQL 三個檔案"],
      ["已导出", "Exported", "已匯出"],
      ["完整", "Complete", "完整"],
      ["不完整", "Incomplete", "不完整"],
      ["数据快照已清理；不能导出，但仍可查看当时执行的 SQL。", "The data snapshot was cleared; it cannot be exported, but the SQL is still available.", "資料快照已清除；無法匯出，但仍可檢視當時執行的 SQL。"],
      ["该结果的数据快照已清理，不能再查看预览或导出；SQL 仍保留在下方。", "The snapshot for this result was cleared; preview and export are unavailable, but the SQL is kept below.", "該結果的資料快照已清除，無法再檢視預覽或匯出；SQL 仍保留在下方。"],
      ["本次结果不完整（达到行数或字节上限），不能导出；请缩小范围或先聚合再重试。", "This result is incomplete (row or byte limit reached) and cannot be exported. Narrow the query or aggregate first.", "本次結果不完整（達到列數或位元組上限），無法匯出；請縮小範圍或先彙總再重試。"],
      ["仅预览前 20 行；导出使用完整结果。", "Preview shows the first 20 rows only; export uses the complete result.", "僅預覽前 20 列；匯出使用完整結果。"],
      ["上一页", "Previous", "上一頁"],
      ["下一页", "Next", "下一頁"],
      ["复制其他项目的数据库连接", "Copy a database connection from another project", "複製其他專案的資料庫連線"],
      ["只复制连接配置（主机、端口、账号、库名、凭据引用），不复制查询结果、会话和保存目录。", "Copies connection settings only (host, port, user, database, credential reference); results, sessions and the delivery directory are not copied.", "僅複製連線設定（主機、連接埠、帳號、資料庫、憑證參照），不複製查詢結果、工作階段與儲存目錄。"],
      ["正在读取其他项目的连接…", "Reading connections from other projects…", "正在讀取其他專案的連線…"],
      ["没有其他项目可复制的数据库连接。", "No connections in other projects to copy.", "沒有其他專案可複製的資料庫連線。"],
      ["读取失败，请重试。", "Failed to read. Please retry.", "讀取失敗，請重試。"],
      ["复制", "Copy", "複製"],
      ["已复制", "Copied", "已複製"],
      ["项目", "Project", "專案"],
      ["还没有项目", "No projects yet", "尚無專案"],
      ["选择项目", "Select project", "選擇專案"],
      ["删除项目", "Delete project", "刪除專案"],
      ["用于区分不同的数据库分析项目", "Identifies this analysis project", "用於區分不同的資料庫分析專案"],
      ["例如：2026 年备份分析", "e.g. 2026 backup analysis", "例如：2026 年備份分析"],
      ["可选，写一句项目说明", "Optional one-line description", "選填，寫一句專案說明"],
      ["例如：只读连接 app_db，分析备份失败", "e.g. read-only connection to app_db, analyzing backup failures", "例如：唯讀連線 app_db，分析備份失敗"],
      ["新建项目", "New project", "新增專案"],
      ["重命名", "Rename", "重新命名"],
      ["项目名称", "Project name", "專案名稱"],
      ["项目说明", "Description", "專案說明"],
      ["删除只移除项目记录，已生成的成果文件与证据包会保留在磁盘。", "Deleting removes the project record only; generated files and evidence packs stay on disk.", "刪除只移除專案記錄，已產生的成果檔案與證據包會保留在磁碟。"],
      ["保存", "Save", "儲存"],
      ["取消", "Cancel", "取消"],
      ["删除", "Delete", "刪除"],
      ["连接未通过测试", "Connection did not pass the test", "連線未通過測試"],
      ["询问 AI", "Ask AI", "詢問 AI"],
      ["已发送到 AI 会话，正在切换过去…", "Sent to an AI session; switching over…", "已傳送至 AI 工作階段，正在切換過去…"],
      ["密码与凭据引用只能二选一：要记住密码就清空引用名，要用已有引用就不填密码。", "Use either a password or a credential reference: clear the reference to remember a password, or leave the password empty to use the reference.", "密碼與憑證參照只能擇一：要記住密碼就清空參照名稱，要使用既有參照就不填密碼。"],
      ["端口必须是 1-65535 之间的整数。", "Port must be an integer between 1 and 65535.", "連接埠必須是 1–65535 之間的整數。"],
      ["当前环境不支持目录选择，请手动输入本机绝对路径。", "Directory picking is unavailable here; enter the absolute path manually.", "目前環境不支援目錄選擇，請手動輸入本機絕對路徑。"],
      ["数据库连接已保存", "Connection saved", "資料庫連線已儲存"],
      ["数据库连接已更新", "Connection updated", "資料庫連線已更新"],
      ["例如 生产库 / 本地 SQLite", "e.g. Production DB / local SQLite", "例如 生產庫 / 本機 SQLite"],
      ["只能使用字母、数字、下划线，且以字母或下划线开头；与上方密码二选一", "Letters, digits and underscores only, starting with a letter or underscore; use either this or the password above", "僅可使用字母、數字與底線，且必須以字母或底線開頭；與上方密碼擇一"],
      ["未设置凭据引用", "No credential reference", "未設定憑證參照"],
      ["凭据引用已配置", "Credential reference configured", "憑證參照已設定"],
      ["左侧", "Left", "左側"],
      [" 发送", " Send", " 傳送"],
      [" 正在加载新项目的数据…", " Loading the new project…", " 正在載入新專案的資料…"],
      [" 正在读取其他项目的连接…", " Reading connections from other projects…", " 正在讀取其他專案的連線…"],
      ["会话服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。", "Session service is unavailable. Refresh the page; if it still fails, restart DSH.", "工作階段服務無法使用，請重新整理頁面後重試；若仍失敗，請重新啟動 DSH。"],
      ["会话发送服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。", "Session delivery is unavailable. Refresh the page; if it still fails, restart DSH.", "工作階段傳送服務無法使用，請重新整理頁面後重試；若仍失敗，請重新啟動 DSH。"],
      ["会话拒绝接收本次请求。", "The session rejected this request.", "工作階段拒絕接收本次請求。"],
      ["文件", "File", "檔案"],
      ["服务名 / SID", "Service name / SID", "服務名稱 / SID"],
      ["连接已保存，但本次密码未记住；后续查询需要改用 DSH 凭据引用。", "The connection was saved, but this password was not remembered; later queries must use a DSH credential reference.", "連線已儲存，但本次密碼未被記住；後續查詢需改用 DSH 憑證參照。"],
      ["数据库连接已保存，并已通过测试连接。", "Connection saved and test passed.", "資料庫連線已儲存，並已通過測試連線。"],
      ["数据库连接已更新，并已通过测试连接。", "Connection updated and test passed.", "資料庫連線已更新，並已通過測試連線。"],
      ["已复制数据库连接", "Copied database connection", "已複製資料庫連線"],
      ["已删除连接", "Deleted connection", "已刪除連線"],
      ["已导出到", "Exported to", "已匯出至"],
      ["已清理", "Cleared", "已清除"],
      ["个历史快照，保留", "snapshots, kept", "個歷史快照，保留"],
      ["个；导出的文件未受影响。", "; exported files are untouched.", "個；匯出的檔案未受影響。"],
      ["个数据源", "sources", "個資料來源"],
      ["条结果", "results", "筆結果"],
      ["第", "Page", "第"],
      ["页 · 共", "·", "頁 · 共"],
      ["保存目录：", "Save directory: ", "儲存目錄："],
      ["询问 AI 时出错", "Failed to ask AI", "詢問 AI 時發生錯誤"],
      ["基础连接信息", "Basic connection", "基本連線資訊"],
      ["驱动与连接协议", "Driver & protocol", "驅動與連線協定"],
      ["SSL/TLS 连接安全", "SSL/TLS security", "SSL/TLS 連線安全"],
      ["SSH 隧道", "SSH tunnel", "SSH 通道"],
      ["更多高级设置", "More advanced settings", "更多進階設定"],
      ["当前连接方式", "Current connection mode", "目前連線方式"],
      ["测试连接不会保存配置或凭据；保存连接不会自动验证连接。", "Testing does not save the configuration or credentials; saving does not verify the connection automatically.", "測試連線不會儲存設定或憑證；儲存連線不會自動驗證連線。"],
      ["新连接建议使用只读数据库账号；插件同时执行只读安全检查。", "Use a read-only database account for new connections; the plugin also enforces read-only safety checks.", "新建議使用唯讀資料庫帳號；外掛同時執行唯讀安全檢查。"],
      ["必填", "Required", "必填"],
      ["未填写", "Not set", "未填寫"],
      ["已填写", "Set", "已填寫"],
      ["默认", "Default", "預設"],
      ["已自定义", "Customized", "已自訂"],
      ["高级选项；修改后保存才会生效。", "Advanced options; changes take effect when you save.", "進階選項；修改後儲存才會生效。"],
      ["显示", "Show", "顯示"],
      ["隐藏", "Hide", "隱藏"],
      ["连接标识类型", "Connection identifier", "連線識別類型"],
      ["填写 SID 时按 SID 描述符连接；Service Name 与 SID 二选一。", "SID mode connects with a SID descriptor; choose either Service Name or SID.", "填寫 SID 時以 SID 描述符連線；Service Name 與 SID 二選一。"],
      ["TNS Alias 由 tnsnames.ora 解析；请在「更多高级设置」中填写 TNS 配置目录。", "The TNS alias is resolved from tnsnames.ora; set the TNS configuration directory under More advanced settings.", "TNS Alias 由 tnsnames.ora 解析；請在「更多進階設定」中填寫 TNS 設定目錄。"],
      ["自定义连接描述符（Easy Connect 或完整 DESCRIPTOR）；不要写入密码。", "Custom connect descriptor (Easy Connect or a full DESCRIPTOR); never put the password in it.", "自訂連線描述符（Easy Connect 或完整 DESCRIPTOR）；請勿寫入密碼。"],
      ["选择文件", "Choose file", "選擇檔案"],
      ["目录为空。", "This directory is empty.", "目錄為空。"],
      ["上一级", "Up", "上層"],
      ["打开", "Open", "開啟"],
      ["使用该路径", "Use this path", "使用此路徑"],
      ["手动输入绝对路径", "Enter an absolute path", "手動輸入絕對路徑"],
      ["目标", "Target", "目標"],
      ["文件夹", "Folder", "資料夾"],
      ["当前环境不支持文件浏览，请直接输入绝对路径。", "File browsing is unavailable here; type an absolute path instead.", "目前環境不支援檔案瀏覽，請直接輸入絕對路徑。"],
      ["读取目录失败，请直接输入绝对路径。", "Could not read the directory; type an absolute path instead.", "讀取目錄失敗，請直接輸入絕對路徑。"],
      ["正在读取目录…", "Reading directory…", "正在讀取目錄…"],
      ["驱动方式", "Driver mode", "驅動方式"],
      ["命令行兼容模式", "CLI compatibility mode", "命令列相容模式"],
      ["内置驱动 mysql2", "Built-in driver mysql2", "內建驅動 mysql2"],
      ["内置驱动 pg", "Built-in driver pg", "內建驅動 pg"],
      ["内置驱动 SQL Server（tedious）", "Built-in driver SQL Server (tedious)", "內建驅動 SQL Server（tedious）"],
      ["内置驱动 Oracle Thin", "Built-in driver Oracle Thin", "內建驅動 Oracle Thin"],
      ["内置驱动 node:sqlite", "Built-in driver node:sqlite", "內建驅動 node:sqlite"],
      ["推荐", "Recommended", "建議"],
      ["未安装客户端", "Client not installed", "未安裝用戶端"],
      ["当前运行时不支持", "Not supported by this runtime", "目前執行環境不支援"],
      ["数据库版本不兼容", "Incompatible database version", "資料庫版本不相容"],
      ["尚未开放", "Not enabled yet", "尚未開放"],
      ["仅命令行兼容模式使用；留空则从系统 PATH 查找。", "Used only in CLI compatibility mode; leave empty to search the system PATH.", "僅命令列相容模式使用；留空則從系統 PATH 尋找。"],
      ["MySQL 客户端路径（mysql）", "MySQL client path (mysql)", "MySQL 用戶端路徑（mysql）"],
      ["PostgreSQL 客户端路径（psql）", "PostgreSQL client path (psql)", "PostgreSQL 用戶端路徑（psql）"],
      ["SQL*Plus 路径（sqlplus）", "SQL*Plus path (sqlplus)", "SQL*Plus 路徑（sqlplus）"],
      ["SQLite 客户端路径（sqlite3）", "SQLite client path (sqlite3)", "SQLite 用戶端路徑（sqlite3）"],
      ["SQL Server 客户端路径（sqlcmd）", "SQL Server client path (sqlcmd)", "SQL Server 用戶端路徑（sqlcmd）"],
      ["本机 mysql 客户端可执行文件的绝对路径", "Absolute path to the local mysql client executable", "本機 mysql 用戶端執行檔的絕對路徑"],
      ["本机 psql 可执行文件的绝对路径", "Absolute path to the local psql executable", "本機 psql 執行檔的絕對路徑"],
      ["本机 sqlplus 可执行文件的绝对路径", "Absolute path to the local sqlplus executable", "本機 sqlplus 執行檔的絕對路徑"],
      ["本机 sqlite3 可执行文件的绝对路径", "Absolute path to the local sqlite3 executable", "本機 sqlite3 執行檔的絕對路徑"],
      ["本机 sqlcmd 可执行文件的绝对路径", "Absolute path to the local sqlcmd executable", "本機 sqlcmd 執行檔的絕對路徑"],
      ["Oracle 网络协议", "Oracle network protocol", "Oracle 網路協定"],
      ["普通 TCP（不加密）", "Plain TCP (no encryption)", "一般 TCP（不加密）"],
      ["TCPS 仅加密（不验证服务端 DN）", "TCPS encrypted only (no server DN verification)", "TCPS 僅加密（不驗證伺服器 DN）"],
      ["TCPS + 验证服务端 DN（推荐）", "TCPS + verify server DN (recommended)", "TCPS + 驗證伺服器 DN（建議）"],
      ["TCP / TCPS 选择只对内置驱动生效；命令行兼容模式由 SQL*Plus 自己的配置决定。", "The TCP/TCPS choice applies to the built-in driver only; SQL*Plus in CLI mode follows its own configuration.", "TCP / TCPS 選擇僅對內建驅動生效；命令列相容模式由 SQL*Plus 自己的設定決定。"],
      ["TCPS 常用端口为 2484；当前端口仍为 1521。", "TCPS commonly uses port 2484; the port is still 1521.", "TCPS 常用連接埠為 2484；目前連接埠仍為 1521。"],
      ["切换到 2484", "Switch to 2484", "切換到 2484"],
      ["使用 TCPS 时通常改用 2484；插件不会自动修改端口。", "TCPS usually uses port 2484; the plugin never changes the port automatically.", "使用 TCPS 時通常改用 2484；外掛不會自動修改連接埠。"],
      ["驱动状态", "Driver status", "驅動狀態"],
      ["原因", "Reason", "原因"],
      ["内置驱动仅使用内置协议；命令行兼容模式需要本机客户端。", "The built-in driver uses its own protocol; CLI compatibility mode needs a local client.", "內建驅動僅使用內建協定；命令列相容模式需要本機用戶端。"],
      ["TLS 模式", "TLS mode", "TLS 模式"],
      ["禁用 TLS", "Disable TLS", "停用 TLS"],
      ["仅加密（不验证服务端证书）", "Encrypted only (server certificate not verified)", "僅加密（不驗證伺服器憑證）"],
      ["验证 CA 证书链（不校验主机名）", "Verify CA chain (host name not checked)", "驗證 CA 憑證鏈（不檢查主機名稱）"],
      ["验证 CA 与主机名（推荐）", "Verify CA and host name (recommended)", "驗證 CA 與主機名稱（建議）"],
      ["禁用 TLS（不加密会话）", "Disable TLS (unencrypted session)", "停用 TLS（不加密工作階段）"],
      ["验证 CA 与服务器身份（推荐）", "Verify CA and server identity (recommended)", "驗證 CA 與伺服器身分（建議）"],
      ["验证 CA 证书链（不验证主机名）", "Verify CA chain (host name not verified)", "驗證 CA 憑證鏈（不驗證主機名稱）"],
      ["当前驱动不支持", "Not supported by this driver", "目前驅動不支援"],
      ["SQL Server 内置驱动没有「只验证 CA、不验证主机名」的开关。", "The built-in SQL Server driver has no switch for “verify CA only, skip host name”.", "SQL Server 內建驅動沒有「僅驗證 CA、不驗證主機名稱」的開關。"],
      ["TLS 加密，并验证证书链与主机名（推荐）。请使用与证书主机名一致的主机地址。", "TLS encryption with certificate-chain and host-name verification (recommended). Use a host that matches the certificate name.", "TLS 加密，並驗證憑證鏈與主機名稱（建議）。請使用與憑證主機名稱一致的主機位址。"],
      ["TLS 加密并验证证书链，但不校验证书主机名；仅在明确接受该风险时使用。", "TLS encryption with chain verification but no host-name check; use only when you accept that risk.", "TLS 加密並驗證憑證鏈，但不檢查憑證主機名稱；僅在明確接受該風險時使用。"],
      ["TLS 加密，但不验证服务端证书；无法防止服务器冒充，不推荐用于不可信网络。", "TLS encryption without server-certificate verification; it cannot prevent impersonation and is not recommended on untrusted networks.", "TLS 加密，但不驗證伺服器憑證；無法防止伺服器冒充，不建議用於不可信網路。"],
      ["不使用 TLS；仅在明确信任网络路径时选择。", "No TLS; choose this only when the network path is explicitly trusted.", "不使用 TLS；僅在明確信任網路路徑時選擇。"],
      ["加密并验证 CA 证书链与服务器主机名（推荐）。", "Encrypt and verify the CA chain and the server host name (recommended).", "加密並驗證 CA 憑證鏈與伺服器主機名稱（建議）。"],
      ["加密连接，但不验证服务器证书；无法防止服务器冒充，不推荐用于不可信网络。", "Encrypted connection without server-certificate verification; it cannot prevent impersonation and is not recommended on untrusted networks.", "加密連線，但不驗證伺服器憑證；無法防止伺服器冒充，不建議用於不可信網路。"],
      ["不加密会话；仅用于明确信任的隔离测试环境。", "Unencrypted session; only for an isolated test environment that is explicitly trusted.", "不加密工作階段；僅用於明確信任的隔離測試環境。"],
      ["CA 证书路径", "CA certificate path", "CA 憑證路徑"],
      ["客户端证书路径", "Client certificate path", "用戶端憑證路徑"],
      ["客户端私钥路径", "Client private key path", "用戶端私鑰路徑"],
      ["私钥口令", "Private key passphrase", "私鑰密碼"],
      ["私钥口令凭据引用", "Private-key passphrase credential reference", "私鑰密碼憑證參照"],
      ["可选；留空使用系统信任根。仅读取文件，不记录证书内容。", "Optional; leave empty to use the system trust store. The file is read only; its contents are never logged.", "選填；留空使用系統信任根。僅讀取檔案，不記錄憑證內容。"],
      ["可选；与私钥成对提供", "Optional; provide it together with the private key", "選填；與私鑰成對提供"],
      ["可选；与客户端证书成对提供；私钥内容不会写入日志", "Optional; provide it together with the client certificate; the key contents are never logged", "選填；與用戶端憑證成對提供；私鑰內容不會寫入日誌"],
      ["仅用于本次「测试连接」，不会写入连接配置；长期使用请填写「私钥口令凭据引用」。", "Used only for this connection test and never written to the configuration; for long-term use, fill in the passphrase credential reference.", "僅用於本次「測試連線」，不會寫入連線設定；長期使用請填寫「私鑰密碼憑證參照」。"],
      ["可选；私钥口令已保存时为 DSH 凭据引用；与私钥路径成对使用。", "Optional; the DSH credential reference when the key passphrase is stored; used together with the private key path.", "選填；私鑰密碼已儲存時為 DSH 憑證參照；與私鑰路徑成對使用。"],
      ["本机 CA 证书绝对路径", "Absolute path to the local CA certificate", "本機 CA 憑證絕對路徑"],
      ["本机客户端证书绝对路径", "Absolute path to the local client certificate", "本機用戶端憑證絕對路徑"],
      ["本机客户端私钥绝对路径", "Absolute path to the local client private key", "本機用戶端私鑰絕對路徑"],
      ["本机私钥口令凭据引用（字母、数字、下划线）", "Local private-key passphrase credential reference (letters, digits, underscores)", "本機私鑰密碼憑證參照（字母、數字、底線）"],
      ["TLS 服务器名称", "TLS server name", "TLS 伺服器名稱"],
      ["可选；证书与连接主机不一致时使用（例如经 SSH 隧道或负载均衡）。", "Optional; use it when the certificate name differs from the connection host (for example through an SSH tunnel or load balancer).", "選填；憑證與連線主機不一致時使用（例如經 SSH 通道或負載平衡）。"],
      ["SQL Server 服务器名称（serverName）", "SQL Server server name (serverName)", "SQL Server 伺服器名稱（serverName）"],
      ["Oracle Wallet 目录", "Oracle Wallet directory", "Oracle Wallet 目錄"],
      ["Oracle 服务端证书 DN", "Oracle server certificate DN", "Oracle 伺服器憑證 DN"],
      ["服务端 DN 必须与服务器证书完全一致；不会记录证书内容。", "The server DN must exactly match the server certificate; certificate contents are never logged.", "伺服器 DN 必須與伺服器憑證完全一致；不會記錄憑證內容。"],
      ["本机 Wallet 目录绝对路径", "Absolute path to the local Wallet directory", "本機 Wallet 目錄絕對路徑"],
      ["CN=..., O=..., C=...", "CN=..., O=..., C=...", "CN=..., O=..., C=..."],
      ["已启用", "Enabled", "已啟用"],
      ["已加密", "Encrypted", "已加密"],
      ["验证服务器证书", "Server certificate verified", "驗證伺服器憑證"],
      ["未验证服务器身份", "Server identity not verified", "未驗證伺服器身分"],
      ["明文连接", "Plaintext connection", "明文連線"],
      ["不接管（CLI）", "Not managed (CLI)", "交由 CLI 自行管理"],
      ["不适用", "Not applicable", "不適用"],
      ["未启用", "Disabled", "未啟用"],
      ["TLS 严格验证", "TLS strict verification", "TLS 嚴格驗證"],
      ["TLS 验证 CA", "TLS CA verification", "TLS 驗證 CA"],
      ["TLS 加密", "TLS encrypted", "TLS 加密"],
      ["TLS 未启用", "TLS disabled", "TLS 未啟用"],
      ["TLS 不接管（CLI）", "TLS not managed (CLI)", "TLS 交由 CLI 自行管理"],
      ["命令行兼容模式不接管证书；TLS 配置会保留，切回内置驱动后继续生效。", "CLI compatibility mode does not manage certificates; the TLS configuration is kept and applies again after switching back to the built-in driver.", "命令列相容模式不接管憑證；TLS 設定會保留，切回內建驅動後繼續生效。"],
      ["使用 SSH 隧道（内置 ssh2；SSH 账号与数据库账号分开保存）", "Use an SSH tunnel (built-in ssh2; the SSH account is stored separately from the database account)", "使用 SSH 通道（內建 ssh2；SSH 帳號與資料庫帳號分開儲存）"],
      ["SSH 主机", "SSH host", "SSH 主機"],
      ["SSH 端口", "SSH port", "SSH 連接埠"],
      ["SSH 用户名", "SSH user name", "SSH 使用者名稱"],
      ["SSH 认证方式", "SSH authentication", "SSH 驗證方式"],
      ["密码认证", "Password authentication", "密碼驗證"],
      ["私钥认证", "Private key authentication", "私鑰驗證"],
      ["SSH 密码", "SSH password", "SSH 密碼"],
      ["SSH 私钥文件", "SSH private key file", "SSH 私鑰檔案"],
      ["SSH 主机指纹", "SSH host fingerprint", "SSH 主機指紋"],
      ["获取指纹", "Get fingerprint", "取得指紋"],
      ["远端数据库主机", "Remote database host", "遠端資料庫主機"],
      ["远端数据库端口", "Remote database port", "遠端資料庫連接埠"],
      ["SSH 连接超时（毫秒）", "SSH connect timeout (ms)", "SSH 連線逾時（毫秒）"],
      ["跳板机地址", "Jump host address", "跳板機位址"],
      ["保存到 DSH 凭据，不写入项目配置；与数据库密码无关", "Stored in DSH credentials, never in project settings; unrelated to the database password", "儲存於 DSH 憑證，不寫入專案設定；與資料庫密碼無關"],
      ["留空表示沿用已保存的 SSH 密码", "Leave empty to reuse the saved SSH password", "留空表示沿用已儲存的 SSH 密碼"],
      ["本机可读的绝对路径；私钥内容不会进入日志", "An absolute path readable on this machine; the key contents never enter the logs", "本機可讀的絕對路徑；私鑰內容不會進入日誌"],
      ["本机私钥绝对路径", "Absolute path to the local private key", "本機私鑰絕對路徑"],
      ["留空表示私钥无口令或沿用已保存口令", "Leave empty if the key has no passphrase or to reuse the saved one", "留空表示私鑰無密碼或沿用已儲存密碼"],
      ["未知主机密钥不会被自动信任；首次连接请点击「获取指纹」，核对后保存", "An unknown host key is never trusted automatically; on first use click “Get fingerprint”, verify it, then save", "未知主機金鑰不會自動信任；首次連線請點選「取得指紋」，核對後儲存"],
      ["可选；留空使用上方数据库主机名", "Optional; leave empty to use the database host above", "選填；留空使用上方資料庫主機名稱"],
      ["数据库内网地址", "Database private network address", "資料庫內網位址"],
      ["可选；留空使用上方数据库端口", "Optional; leave empty to use the database port above", "選填；留空使用上方資料庫連接埠"],
      ["留空沿用数据库端口", "Leave empty to reuse the database port", "留空沿用資料庫連接埠"],
      ["1000-120000；默认 15000", "1000-120000; defaults to 15000", "1000-120000；預設 15000"],
      ["SSH 已启用", "SSH enabled", "SSH 已啟用"],
      ["SSH 未启用", "SSH disabled", "SSH 未啟用"],
      ["连接超时（毫秒）", "Connect timeout (ms)", "連線逾時（毫秒）"],
      ["查询超时（毫秒）", "Query timeout (ms)", "查詢逾時（毫秒）"],
      ["1000-120000；留空使用宿主默认值", "1000-120000; leave empty to use the host default", "1000-120000；留空使用宿主預設值"],
      ["1000-600000；留空使用宿主默认值", "1000-600000; leave empty to use the host default", "1000-600000；留空使用宿主預設值"],
      ["默认 Schema", "Default schema", "預設 Schema"],
      ["可选；PostgreSQL / SQL Server / Oracle 的默认 schema", "Optional; default schema for PostgreSQL / SQL Server / Oracle", "選填；PostgreSQL / SQL Server / Oracle 的預設 schema"],
      ["默认连接参数（白名单）", "Default connection parameters (allow list)", "預設連線參數（白名單）"],
      ["自定义连接参数", "Custom connection parameters", "自訂連線參數"],
      ["仅支持：", "Only these are supported: ", "僅支援："],
      ["值会传给内置驱动；未知参数会被服务端拒绝。", "Values are passed to the built-in driver; the server rejects unknown parameters.", "值會傳給內建驅動；未知參數會被伺服器拒絕。"],
      ["与基础信息中的密码二选一；只能使用字母、数字、下划线，且以字母或下划线开头。", "Use either this or the password in the basic section; only letters, digits and underscores are allowed, starting with a letter or underscore.", "與基本資訊中的密碼二選一；只能使用字母、數字、底線，且以字母或底線開頭。"],
      ["命名实例", "Named instance", "具名執行個體"],
      ["填写实例名后不再使用固定端口；留空则使用端口。", "When an instance name is set, no fixed port is used; leave empty to use the port.", "填寫執行個體名稱後不再使用固定連接埠；留空則使用連接埠。"],
      ["认证方式", "Authentication", "驗證方式"],
      ["SQL Server 身份验证", "SQL Server authentication", "SQL Server 驗證"],
      ["Windows 集成认证（当前驱动不支持）", "Windows integrated authentication (not supported by this driver)", "Windows 整合驗證（目前驅動不支援）"],
      ["tedious 不提供 SSPI 集成认证，无法使用 Windows 集成认证。", "tedious does not provide SSPI integrated authentication, so Windows integrated authentication is unavailable.", "tedious 不提供 SSPI 整合驗證，無法使用 Windows 整合驗證。"],
      ["TNS 配置目录", "TNS configuration directory", "TNS 設定目錄"],
      ["可选；TNS Alias 需要 tnsnames.ora 所在目录。", "Optional; TNS alias mode needs the directory that contains tnsnames.ora.", "選填；TNS Alias 需要 tnsnames.ora 所在目錄。"],
      ["本机 TNS_ADMIN 目录绝对路径", "Absolute path to the local TNS_ADMIN directory", "本機 TNS_ADMIN 目錄絕對路徑"],
      ["TNS Alias 在「基础连接信息」中填写。", "The TNS alias is entered under Basic connection.", "TNS Alias 在「基本連線資訊」中填寫。"],
      ["连接描述符在「基础连接信息」中填写。", "The connect descriptor is entered under Basic connection.", "連線描述符在「基本連線資訊」中填寫。"],
      ["保存连接", "Save connection", "儲存連線"],
      ["尚未验证", "Not verified yet", "尚未驗證"],
      ["最近测试失败", "Last test failed", "最近測試失敗"],
      ["保存成功但连接尚不可用", "Saved, but the connection is not usable yet", "儲存成功但連線尚不可用"],
      ["连接已保存；尚未验证，请点击「测试连接」。", "Connection saved; it is not verified yet. Click “Test connection”.", "連線已儲存；尚未驗證，請點選「測試連線」。"],
      ["连接已更新；尚未验证，请点击「测试连接」。", "Connection updated; it is not verified yet. Click “Test connection”.", "連線已更新；尚未驗證，請點選「測試連線」。"],
      ["连接已保存，并已通过测试连接。", "Connection saved and the test passed.", "連線已儲存，並已通過測試連線。"],
      ["连接已更新，并已通过测试连接。", "Connection updated and the test passed.", "連線已更新，並已通過測試連線。"],
      ["请先修正标红的字段，再测试或保存。", "Fix the highlighted fields before testing or saving.", "請先修正標紅的欄位，再測試或儲存。"],
      ["测试通过", "Test passed", "測試通過"],
      ["测试未通过", "Test failed", "測試未通過"],
      ["测试结果", "Test result", "測試結果"],
      ["配置已变更，测试结果待重新验证", "Configuration changed; the test result is stale", "設定已變更，測試結果待重新驗證"],
      ["服务器版本", "Server version", "伺服器版本"],
      ["驱动", "Driver", "驅動"],
      ["传输", "Transport", "傳輸"],
      ["证书验证", "Certificate verification", "憑證驗證"],
      ["耗时", "Elapsed", "耗時"],
      ["未确认", "Unknown", "未確認"],
      ["已通过", "Passed", "已通過"],
      ["未通过", "Not passed", "未通過"],
      ["跳过", "Skipped", "略過"],
      ["失败", "Failed", "失敗"],
      ["通过", "Passed", "通過"],
      ["失败原因", "Failure reason", "失敗原因"],
      ["处理建议", "Suggested fix", "處理建議"],
      ["TLS", "TLS", "TLS"],
      ["TCP", "TCP", "TCP"],
      ["检查项", "Checks", "檢查項目"],
      ["阶段", "Stage", "階段"],
      ["DNS 解析", "DNS resolution", "DNS 解析"],
      ["TCP 连接", "TCP connection", "TCP 連線"],
      ["SSH 认证", "SSH authentication", "SSH 驗證"],
      ["TLS 证书", "TLS certificate", "TLS 憑證"],
      ["TLS 主机名", "TLS host name", "TLS 主機名稱"],
      ["数据库认证", "Database authentication", "資料庫驗證"],
      ["数据库不存在", "Database not found", "資料庫不存在"],
      ["权限", "Permission", "權限"],
      ["客户端未安装", "Client not installed", "用戶端未安裝"],
      ["驱动不兼容", "Driver incompatible", "驅動不相容"],
      ["版本不兼容", "Version incompatible", "版本不相容"],
      ["超时", "Timeout", "逾時"],
      ["其他", "Other", "其他"],
      ["请填写连接名称。", "Enter a connection name.", "請填寫連線名稱。"],
      ["请填写主机地址。", "Enter the host address.", "請填寫主機位址。"],
      ["请填写 Oracle 主机。", "Enter the Oracle host.", "請填寫 Oracle 主機。"],
      ["请填写 Oracle Service Name。", "Enter the Oracle Service Name.", "請填寫 Oracle Service Name。"],
      ["请填写 Oracle SID。", "Enter the Oracle SID.", "請填寫 Oracle SID。"],
      ["请填写 Oracle TNS Alias。", "Enter the Oracle TNS Alias.", "請填寫 Oracle TNS Alias。"],
      ["请填写 Oracle 连接描述符。", "Enter the Oracle connect descriptor.", "請填寫 Oracle 連線描述符。"],
      ["请填写 SQLite 数据库文件的绝对路径。", "Enter the absolute path of the SQLite database file.", "請填寫 SQLite 資料庫檔案的絕對路徑。"],
      ["内置驱动尚未在宿主配置中授权；请改用命令行兼容模式。", "The built-in driver is not enabled in the host configuration; use CLI compatibility mode.", "內建驅動尚未在宿主設定中授權；請改用命令列相容模式。"],
      ["内置驱动当前不可用；请改用命令行兼容模式。", "The built-in driver is currently unavailable; use CLI compatibility mode.", "內建驅動目前無法使用；請改用命令列相容模式。"],
      ["SQL Server 只支持 SQL Server 身份验证；Windows 集成认证未实现。", "SQL Server supports SQL Server authentication only; Windows integrated authentication is not implemented.", "SQL Server 僅支援 SQL Server 驗證；Windows 整合驗證未實作。"],
      ["SQL Server 驱动不支持仅验证 CA；请选择验证 CA 与服务器身份。", "The SQL Server driver cannot verify only the CA; choose CA and server identity verification.", "SQL Server 驅動不支援僅驗證 CA；請選擇驗證 CA 與伺服器身分。"],
      ["客户端证书与私钥必须同时提供，或同时留空。", "Provide both the client certificate and private key, or neither.", "用戶端憑證與私鑰必須同時提供，或同時留空。"],
      ["填写私钥口令时必须同时填写客户端私钥路径。", "A private-key passphrase requires a client private-key path.", "填寫私鑰密碼時必須同時填寫用戶端私鑰路徑。"],
      ["「TCPS + 验证服务端 DN」需要填写 Wallet 目录和服务端 DN。", "“TCPS + verify server DN” requires the Wallet directory and the server DN.", "「TCPS + 驗證伺服器 DN」需要填寫 Wallet 目錄和伺服器 DN。"],
      ["TLS 模式为普通 TCP 时不能配置 Wallet。", "The Wallet cannot be configured while Oracle uses plain TCP.", "TLS 模式為一般 TCP 時不能設定 Wallet。"],
      ["服务端 DN 只在「TCPS + 验证服务端 DN」模式下生效。", "The server DN applies only in “TCPS + verify server DN” mode.", "伺服器 DN 僅在「TCPS + 驗證伺服器 DN」模式下生效。"],
      ["TNS Alias 的传输协议由 tnsnames.ora 决定，无法验证 TCPS；请改用描述符或把 Oracle 网络协议设为普通 TCP。", "The transport for a TNS alias comes from tnsnames.ora and TCPS cannot be verified; use a descriptor or set the Oracle network protocol to plain TCP.", "TNS Alias 的傳輸協定由 tnsnames.ora 決定，無法驗證 TCPS；請改用描述符或把 Oracle 網路協定設為一般 TCP。"],
      ["Oracle TCPS 不能经 SSH 隧道建立；请改用普通 TCP 或直连。", "Oracle TCPS cannot run through an SSH tunnel; use plain TCP or connect directly.", "Oracle TCPS 不能經 SSH 通道建立；請改用一般 TCP 或直接連線。"],
      ["填写 Oracle TNS Alias 时必须填写 TNS 配置目录。", "TNS alias mode requires a TNS configuration directory.", "填寫 Oracle TNS Alias 時必須填寫 TNS 設定目錄。"],
      ["启用 SSH 隧道时必须填写 SSH 用户名。", "An SSH user name is required when the SSH tunnel is enabled.", "啟用 SSH 通道時必須填寫 SSH 使用者名稱。"],
      ["SSH 端口必须是 1-65535 之间的整数。", "The SSH port must be an integer from 1 to 65535.", "SSH 連接埠必須是 1-65535 之間的整數。"],
      ["密码认证必须填写 SSH 密码（保存到 DSH 凭据，不写入项目文件）。", "Password authentication requires an SSH password (stored in DSH credentials, never in project files).", "密碼驗證必須填寫 SSH 密碼（儲存於 DSH 憑證，不寫入專案檔案）。"],
      ["私钥认证必须填写 SSH 私钥文件路径。", "Private key authentication requires an SSH private key path.", "私鑰驗證必須填寫 SSH 私鑰檔案路徑。"],
      ["SSH 连接超时必须是 1000-120000 之间的整数。", "The SSH connect timeout must be an integer from 1000 to 120000.", "SSH 連線逾時必須是 1000-120000 之間的整數。"],
      ["远端数据库端口必须是 1-65535 之间的整数。", "The remote database port must be an integer from 1 to 65535.", "遠端資料庫連接埠必須是 1-65535 之間的整數。"],
      ["连接超时必须是 1000-120000 之间的整数。", "The connect timeout must be an integer from 1000 to 120000.", "連線逾時必須是 1000-120000 之間的整數。"],
      ["查询超时必须是 1000-600000 之间的整数。", "The query timeout must be an integer from 1000 to 600000.", "查詢逾時必須是 1000-600000 之間的整數。"],
      ["凭据引用只能包含字母、数字和下划线，且必须以字母或下划线开头。", "A credential reference may contain only letters, digits and underscores and must start with a letter or underscore.", "憑證參照只能包含字母、數字和底線，且必須以字母或底線開頭。"],
      ["命名实例只能包含字母、数字、下划线、点、美元符号和连字符。", "An instance name may contain only letters, digits, underscores, dots, dollar signs and hyphens.", "具名執行個體只能包含字母、數字、底線、點、美元符號和連字號。"],
      ["自定义连接参数必须是键值对象；当前数据库不支持自定义连接参数。", "Custom connection parameters must be a key/value object; this database does not support them.", "自訂連線參數必須是鍵值物件；目前資料庫不支援自訂連線參數。"],
      ["自定义连接参数最多 8 项。", "At most 8 custom connection parameters are allowed.", "自訂連線參數最多 8 項。"],
      ["自定义连接参数的值不能超过 200 个字符。", "A custom connection parameter value cannot exceed 200 characters.", "自訂連線參數的值不能超過 200 個字元。"],
      ["SSH 服务器未返回主机密钥指纹。", "The SSH server did not return a host key fingerprint.", "SSH 伺服器未傳回主機金鑰指紋。"],
      ["已记录 SSH 主机指纹；请点击「保存连接」完成最终验证。", "SSH host fingerprint recorded; click “Save connection” to finish.", "已記錄 SSH 主機指紋；請點選「儲存連線」完成最終驗證。"],
      ["获取 SSH 主机指纹失败。", "Failed to get the SSH host fingerprint.", "取得 SSH 主機指紋失敗。"],
      ["正在测试连接…", "Testing the connection…", "正在測試連線…"],
      ["正在保存连接…", "Saving the connection…", "正在儲存連線…"],
      ["数据库连接已保存；尚未验证，请点击「测试连接」。", "Connection saved; it is not verified yet. Click “Test connection”.", "資料庫連線已儲存；尚未驗證，請點選「測試連線」。"],
      ["数据库连接已更新；尚未验证，请点击「测试连接」。", "Connection updated; it is not verified yet. Click “Test connection”.", "資料庫連線已更新；尚未驗證，請點選「測試連線」。"],
      ["数据库连接已保存，但测试连接未通过：", "Connection saved, but the test failed: ", "資料庫連線已儲存，但測試連線未通過："],
      ["数据库连接已更新，但测试连接未通过：", "Connection updated, but the test failed: ", "資料庫連線已更新，但測試連線未通過："],
      ["保存成功但连接尚不可用：", "Saved, but the connection is not usable yet: ", "儲存成功但連線尚不可用："],
      ["测试连接失败：", "Connection test failed: ", "測試連線失敗："],
      ["无需安装 SQL*Plus 或 Oracle Instant Client，适用于兼容的 Oracle 版本；Oracle 11g/11.2 不兼容。", "No SQL*Plus or Oracle Instant Client needed; works with compatible Oracle versions (Oracle 11g/11.2 are not compatible).", "無需安裝 SQL*Plus 或 Oracle Instant Client，適用於相容的 Oracle 版本；Oracle 11g/11.2 不相容。"],
      ["适用于 Oracle 11g 等旧版数据库，需要本机已安装 SQL*Plus。", "For older databases such as Oracle 11g; requires SQL*Plus installed on this machine.", "適用於 Oracle 11g 等舊版資料庫，需要本機已安裝 SQL*Plus。"],
      ["已被禁用", "Disabled", "已停用"],
      ["驱动加载失败", "Driver failed to load", "驅動載入失敗"],
      ["服务器版本不兼容内置 Thin 驱动（NJS-138）。连接信息已保留；可主动改为 SQL*Plus 命令行兼容模式；不会自动切换。", "The server version is not compatible with the built-in Thin driver (NJS-138). Your connection details are kept; you can switch to the SQL*Plus compatibility mode yourself - nothing switches automatically.", "伺服器版本與內建 Thin 驅動不相容（NJS-138）。連線資訊已保留；可自行改為 SQL*Plus 命令列相容模式；不會自動切換。"],
      ["改为 SQL*Plus 命令行兼容", "Switch to SQL*Plus compatibility", "改為 SQL*Plus 命令列相容"],
    ];

    /** Regex rules for the dynamic strings that cannot be exact table keys. */
    const UI_RULES = {
      en: [
        [/^(\d+) 条结果$/, (m) => `${m[1]} results`],
        [/^(\d+) 个数据源 · 结果 (\d+) 个$/, (m) => `${m[1]} sources · ${m[2]} results`],
        [/^第 (\d+) \/ (\d+) 页 · 共 (\d+) 条$/, (m) => `Page ${m[1]} / ${m[2]} · ${m[3]} total`],
        [/^保存目录：(.+)$/, (m) => `Save directory: ${m[1]}`],
        [/^已复制数据库连接：(.+)$/, (m) => `Copied connection: ${m[1]}`],
        [/^已删除连接：(.+)$/, (m) => `Deleted connection: ${m[1]}`],
        [/^已发送到会话 (.+)，正在切换过去；后续可在该会话继续追问。$/, (m) => `Sent to session ${m[1]}; switching over. Continue there if needed.`],
        [/^已清理 (\d+) 个历史快照，保留 (\d+) 个；导出的文件未受影响。$/, (m) => `Cleared ${m[1]} snapshots, kept ${m[2]}; exported files are untouched.`],
        [/^数据库连接已保存，但测试连接未通过：(.+)$/, (m) => `Connection saved, but the test failed: ${m[1]}`],
        [/^数据库连接已更新，但测试连接未通过：(.+)$/, (m) => `Connection updated, but the test failed: ${m[1]}`],
        [/^已导出到 (.+?)(?:：(.+))?$/, (m) => (m[2] ? `Exported to ${m[1]}: ${m[2]}` : `Exported to ${m[1]}`)],
        [/^(\d+) 行 · 完整性：(.+) · (\d+) ms(.*)$/, (m) => `${m[1]} rows · ${m[2] === '完整' ? 'complete' : 'incomplete'} · ${m[3]} ms${m[4] ?? ''}`],
        [/^保存目录必须是绝对路径.*$/, () => 'The save directory must be an absolute path.'],
        [/^保存目录不能为空。$/, () => 'The save directory cannot be empty.'],
        [/^指定路径不是文件夹。$/, () => 'The specified path is not a folder.'],
        [/^尚未设置保存目录。.*$/, () => 'No save directory is set. Choose one at the top of the project first.'],
        [/^数据库「(.+)」尚未连接成功。请先测试连接。$/, (m) => `Database “${m[1]}” is not connected. Test the connection first.`],
        [/^导出只能写入项目设置里授权的保存目录。$/, () => 'Exports can only be written to the directory authorized in the project settings.'],
        [/^结果不完整.*不能导出.*$/, () => 'The result is incomplete and cannot be exported. Narrow the query or aggregate first.'],
        [/^该结果属于其他会话.*$/, () => 'This result belongs to another session.'],
        [/^分析项目不存在：(.+)$/, (m) => `Project not found: ${m[1]}`],
        [/^项目名称已存在：(.+)$/, (m) => `A project with this name already exists: ${m[1]}`],
        [/^未知数据库类型：(.+)$/, (m) => `Unknown database type: ${m[1]}`],
      ],
      'zh-TW': [
        [/^(\d+) 条结果$/, (m) => `${m[1]} 筆結果`],
        [/^(\d+) 个数据源 · 结果 (\d+) 个$/, (m) => `${m[1]} 個資料來源 · 結果 ${m[2]} 個`],
        [/^第 (\d+) \/ (\d+) 页 · 共 (\d+) 条$/, (m) => `第 ${m[1]} / ${m[2]} 頁 · 共 ${m[3]} 筆`],
        [/^保存目录：(.+)$/, (m) => `儲存目錄：${m[1]}`],
        [/^已复制数据库连接：(.+)$/, (m) => `已複製資料庫連線：${m[1]}`],
        [/^已删除连接：(.+)$/, (m) => `已刪除連線：${m[1]}`],
        [/^已发送到会话 (.+)，正在切换过去；后续可在该会话继续追问。$/, (m) => `已傳送至工作階段 ${m[1]}，正在切換過去；後續可在該工作階段繼續追問。`],
        [/^已清理 (\d+) 个历史快照，保留 (\d+) 个；导出的文件未受影响。$/, (m) => `已清除 ${m[1]} 個歷史快照，保留 ${m[2]} 個；匯出的檔案未受影響。`],
        [/^数据库连接已保存，但测试连接未通过：(.+)$/, (m) => `資料庫連線已儲存，但測試連線未通過：${m[1]}`],
        [/^数据库连接已更新，但测试连接未通过：(.+)$/, (m) => `資料庫連線已更新，但測試連線未通過：${m[1]}`],
        [/^已导出到 (.+?)(?:：(.+))?$/, (m) => (m[2] ? `已匯出至 ${m[1]}：${m[2]}` : `已匯出至 ${m[1]}`)],
        [/^(\d+) 行 · 完整性：(.+) · (\d+) ms(.*)$/, (m) => `${m[1]} 列 · 完整性：${m[2]} · ${m[3]} ms${m[4] ?? ''}`],
        [/^保存目录必须是绝对路径.*$/, () => '儲存目錄必須是絕對路徑。'],
        [/^保存目录不能为空。$/, () => '儲存目錄不能為空。'],
        [/^指定路径不是文件夹。$/, () => '指定路徑不是資料夾。'],
        [/^尚未设置保存目录。.*$/, () => '尚未設定儲存目錄。請先在專案頂端選擇儲存資料夾。'],
        [/^数据库「(.+)」尚未连接成功。请先测试连接。$/, (m) => `資料庫「${m[1]}」尚未連線成功。請先測試連線。`],
        [/^导出只能写入项目设置里授权的保存目录。$/, () => '匯出只能寫入專案設定中授權的儲存目錄。'],
        [/^结果不完整.*不能导出.*$/, () => '結果不完整，無法匯出。請縮小查詢範圍或先彙總。'],
        [/^该结果属于其他会话.*$/, () => '此結果屬於其他工作階段。'],
        [/^分析项目不存在：(.+)$/, (m) => `分析專案不存在：${m[1]}`],
        [/^项目名称已存在：(.+)$/, (m) => `專案名稱已存在：${m[1]}`],
        [/^未知数据库类型：(.+)$/, (m) => `未知的資料庫類型：${m[1]}`],
      ],
    };

    const UI_TEXT = { en: Object.create(null), 'zh-TW': Object.create(null) };
    for (const [zh, en, tw] of UI_TRANSLATIONS) {
      UI_TEXT.en[zh] = en;
      UI_TEXT['zh-TW'][zh] = tw;
    }
    // Legacy keyed labels (panel label, refresh, …) get a Traditional dictionary
    // as well; DSH falls back to zh for any key left out.
    DICT['zh-TW'] = Object.fromEntries(Object.entries(DICT.zh).map(([key, value]) => [key, UI_TEXT['zh-TW'][value] ?? value]));

    // Additional DSH languages. static labels are exact matches; keyed labels
    // fall back to tr() when no per-language DICT is registered.
    const UI_EXTRA = {"ja":{"AI 数据库助手":"AIデータベースアシスタント","用自然语言查询与分析数据":"自然言語でデータを照会・分析","只读连接 MySQL / PostgreSQL / SQL Server / Oracle / SQLite；AI 自己查表、写 SQL、执行并解释结果。需要导出时生成 Excel、CSV 和最终 SQL。":"MySQL / PostgreSQL / SQL Server / Oracle / SQLite への読み取り専用接続。 AI はテーブルを検索し、SQL を書き、実行して結果を解釈します。エクスポートが必要な場合は、Excel、CSV、および最終 SQL を生成します。","正在切换项目…":"プロジェクトを切り替えています…","正在切换项目":"プロジェクトの切り替え","未选择项目":"項目が選択されていません","工作台加载失败":"ワークベンチのロードに失敗しました","重试":"再試行","本地插件服务暂时没有返回数据。已有项目不会丢失；可直接重试，仍失败时请查看宿主日志。":"ローカル プラグイン サービスはまだデータを返しません。既存のプロジェクトは失われません。直接再試行できます。それでも失敗する場合は、ホストのログを確認してください。","正在加载新项目的数据…":"新しいプロジェクトのデータをロードしています...","先建一个项目":"最初にプロジェクトをビルドする","项目保存数据库连接、保存目录和会话历史。点上方「新建项目」开始。":"プロジェクトはデータベース接続、ディレクトリ、およびセッション履歴を保存します。上の「新しいプロジェクト」をクリックして開始します。","数据库连接":"データベース接続","收起设置":"設定を折りたたむ","添加连接":"接続の追加","复制其他项目连接":"他のプロジェクト接続をコピーする","刷新":"リフレッシュ","还没有数据库连接。点「添加连接」选择数据库类型（MySQL / PostgreSQL / SQL Server / Oracle / SQLite）。":"まだデータベース接続がありません。 「接続の追加」をクリックしてデータベースの種類 (MySQL / PostgreSQL / SQL Server / Oracle / SQLite) を選択します。","测试连接":"接続テスト","编辑":"編集","删除连接":"接続の削除","可用":"利用可能","不可用":"利用できません","未测试":"テストされていません","新建数据库连接":"新しいデータベース接続を作成する","编辑数据库连接":"データベース接続の編集","使用只读账号；密码保存在 DSH 凭据中，这里只填引用名。SQLite 以只读方式打开文件。":"読み取り専用アカウントを使用します。パスワードは DSH 認証情報に保存され、ここには参照名のみが入力されます。 SQLite はファイルを読み取り専用で開きます。","数据库类型":"データベースの種類","连接名称":"接続名","数据库文件路径":"データベースファイルのパス","绝对路径；只会以只读方式打开，不会创建或修改文件":"絶対パス。読み取り専用でのみ開かれ、ファイルは作成または変更されません","本机绝对路径（按当前操作系统填写）":"ローカル マシンの絶対パス (現在のオペレーティング システムに従って入力)","主机":"ホスト","端口":"ポート","只读账号":"読み取り専用アカウント","数据库":"データベース","可选；Oracle/SQL Server/PostgreSQL 的默认 schema":"オプション。 Oracle/SQL Server/PostgreSQL のデフォルトのスキーマ","信任服务器证书（仅用于自签名测试环境；默认关闭）":"サーバー証明書を信頼する (自己署名テスト環境のみ、デフォルトでオフ)","密码":"パスワード","仅用于本次保存，不会写入配置或日志":"この保存にのみ使用され、構成やログは書き込まれません。","可选；留空则使用凭据引用":"オプション。資格情報参照を使用するには空白のままにします","凭据引用":"資格情報の参照","只能使用字母、数字、下划线，且必须以字母或下划线开头；与上方密码二选一":"文字、数字、アンダースコアのみを使用でき、文字またはアンダースコアで始める必要があります。上のパスワードから 1 つを選択してください","记住密码（保存到 DSH 凭据）":"パスワードを記憶する (DSH 認証情報に保存)","客户端可执行文件":"クライアント実行ファイル","可选；留空则自动从系统 PATH 查找。填写本机 MySQL 客户端可执行文件的绝对路径。":"オプション。システム PATH から自動的に検索するには、空白のままにします。ネイティブ MySQL クライアント実行可能ファイルへの絶対パスを入力します。","本机 MySQL 客户端可执行文件的绝对路径":"ネイティブ MySQL クライアント実行可能ファイルへの絶対パス","保存并测试":"保存してテストする","取消编辑":"編集をキャンセルする","更新并测试":"アップデートとテスト","交付设置":"配信設定","已授权目录":"許可されたディレクトリ","结果保存目录":"結果保存ディレクトリ","Excel、CSV、SQL 只会写入这里":"Excel、CSV、SQLはここのみに記述します","选择目录":"ディレクトリの選択","保存目录":"保存ディレクトリ","问 AI":"AIに聞く","直接用自然语言描述你要的数据。AI 会自己查表、写并执行只读 SQL；不清楚时会反问你，可继续补充或修改。":"必要なデータを自然言語で直接記述します。 AI はテーブルを検索し、読み取り専用 SQL を記述して実行します。不明な点があるかどうかを尋ねられますが、追加または変更を続けることができます。","例如：统计 2026 年各数据库备份失败的次数，按失败次数从高到低排序":"たとえば、2026 年の各データベースのバックアップ失敗数をカウントし、失敗数の多い順に並べ替えます。","发送":"送信","查询结果":"クエリ結果","清理历史结果":"履歴結果を整理","清理插件内部历史快照，仅保留最近 10 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"プラグイン内部の履歴スナップショットをクリーンアップし、最後の 10 個のみを保持します。エクスポートされた Excel/CSV/SQL ファイルには影響しません。","还没有结果。向 AI 提问并执行查询后，这里会列出可查看与导出的结果。":"まだ結果はありません。 AI に質問してクエリを実行すると、結果がここにリストされ、表示およびエクスポートできます。","查看":"表示","导出":"エクスポート","导出 Excel、CSV、SQL 三个文件":"Excel、CSV、SQLの3つのファイルをエクスポート","已导出":"輸出済み","完整":"完了","不完整":"不完全な","数据快照已清理；不能导出，但仍可查看当时执行的 SQL。":"データ スナップショットはクリーンアップされました。エクスポートすることはできませんが、その時点で実行された SQL を表示することはできます。","该结果的数据快照已清理，不能再查看预览或导出；SQL 仍保留在下方。":"この結果のデータ スナップショットはクリーンアップされたため、プレビューまたはエクスポートで表示できなくなりました。 SQL は以下に残ります。","本次结果不完整（达到行数或字节上限），不能导出；请缩小范围或先聚合再重试。":"今回の結果は不完全 (行数またはバイト数の上限に達している) であるため、エクスポートできません。範囲を狭めるか集約してから再試行してください。","仅预览前 20 行；导出使用完整结果。":"最初の 20 行のみがプレビューされます。エクスポートでは完全な結果が使用されます。","上一页":"前のページへ","下一页":"次のページ","复制其他项目的数据库连接":"他のプロジェクトからデータベース接続をコピーする","只复制连接配置（主机、端口、账号、库名、凭据引用），不复制查询结果、会话和保存目录。":"接続構成 (ホスト、ポート、アカウント、ライブラリ名、資格情報参照) のみがコピーされ、クエリ結果、セッション、および保存ディレクトリはコピーされません。","正在读取其他项目的连接…":"他のプロジェクトからの接続を読み取り中...","没有其他项目可复制的数据库连接。":"他のプロジェクト用に複製するデータベース接続はありません。","读取失败，请重试。":"読み取りに失敗しました。もう一度お試しください。","复制":"コピー","已复制":"コピーされました","项目":"プロジェクト","还没有项目":"まだプロジェクトはありません","选择项目":"項目を選択","删除项目":"プロジェクトの削除","用于区分不同的数据库分析项目":"さまざまなデータベース分析プロジェクトを区別するために使用されます","例如：2026 年备份分析":"例: 2026 年のバックアップ分析","可选，写一句项目说明":"オプション、プロジェクトの説明を記入します","例如：只读连接 app_db，分析备份失败":"例: 読み取り専用接続 app_db、分析バックアップ失敗","新建项目":"新しいプロジェクト","重命名":"名前の変更","项目名称":"プロジェクト名","项目说明":"プロジェクトの説明","删除只移除项目记录，已生成的成果文件与证据包会保留在磁盘。":"削除するとプロジェクト レコードのみが削除され、生成された結果ファイルと証拠パッケージはディスク上に残ります。","保存":"保存","取消":"キャンセル","删除":"削除","连接未通过测试":"接続テストに失敗しました","询问 AI":"AIに聞く","已发送到 AI 会话，正在切换过去…":"AI セッションに送信され、そこで切り替えられます...","密码与凭据引用只能二选一：要记住密码就清空引用名，要用已有引用就不填密码。":"パスワード参照と認証情報参照のどちらかのみを選択できます。パスワードを覚えておきたい場合は、参照名をクリアします。既存の参照を使用する場合は、パスワードを空白のままにしてください。","端口必须是 1-65535 之间的整数。":"ポートは 1 ～ 65535 の整数である必要があります。","当前环境不支持目录选择，请手动输入本机绝对路径。":"現在の環境ではディレクトリの選択はサポートされていません。ローカル マシンの絶対パスを手動で入力してください。","数据库连接已保存":"データベース接続が保存されました","数据库连接已更新":"データベース接続が更新されました","例如 生产库 / 本地 SQLite":"例: 本番ライブラリ/ローカル SQLite","只能使用字母、数字、下划线，且以字母或下划线开头；与上方密码二选一":"文字、数字、アンダースコアのみを使用でき、文字またはアンダースコアで始まります。上記のパスワードのいずれかを選択してください","未设置凭据引用":"資格情報参照が設定されていません","凭据引用已配置":"資格情報参照が構成されました","左侧":"左側"," 发送":"送信する"," 正在加载新项目的数据…":"新しいプロジェクトのデータをロードしています..."," 正在读取其他项目的连接…":"他のプロジェクトからの接続を読み取り中...","会话服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"セッション サービスは利用できません。ページを更新して再試行してください。それでも失敗する場合は、DSH を再起動してください。","会话发送服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"セッション送信サービスは利用できません。ページを更新して再試行してください。それでも失敗する場合は、DSH を再起動してください。","会话拒绝接收本次请求。":"セッションはこのリクエストの受け入れを拒否します。","文件":"ファイル","服务名 / SID":"サービス名/SID","连接已保存，但本次密码未记住；后续查询需要改用 DSH 凭据引用。":"接続は保存されましたが、今回のパスワードは記憶されていません。後続のクエリでは、代わりに DSH 資格情報参照を使用する必要があります。","数据库连接已保存，并已通过测试连接。":"データベース接続が保存され、テスト接続が渡されます。","数据库连接已更新，并已通过测试连接。":"データベース接続が更新され、テスト接続に合格しました。","已复制数据库连接":"データベース接続がコピーされました","已删除连接":"接続が削除されました","已导出到":"輸出先","已清理":"掃除済み","个历史快照，保留":"履歴スナップショット、保持","个；导出的文件未受影响。":";エクスポートされたファイルは影響を受けません。","个数据源":"データソース","条结果":"結果","第":"いいえ。","页 · 共":"ページ数 · 合計","保存目录：":"保存ディレクトリ:","询问 AI 时出错":"AI への問い合わせ中にエラーが発生しました","确认删除项目「{name}」？项目配置会删除，历史结果文件保留在磁盘上。":"アイテム「{name}」を削除してもよろしいですか?プロジェクト構成は削除され、履歴結果ファイルはディスク上に残ります。","确认删除项目「{name}」？{hint}":"アイテム「{name}」を削除してもよろしいですか? {ヒント}","删除连接「{name}」（{dialect}）？只会删除 DSH 中保存的连接配置，不会删除真实数据库、SQLite 文件或历史导出文件。":"接続「{名前}」（{方言}）を削除しますか？ DSH に保存された接続構成のみが削除され、実際のデータベース、SQLite ファイル、履歴エクスポート ファイルは削除されません。","清理插件内部历史快照，仅保留最近 {keep} 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"プラグイン内部の履歴スナップショットをクリーンアップし、最新の {keep} のみを保持します。エクスポートされた Excel/CSV/SQL ファイルには影響しません。","页面渲染出错":"ページの描画エラー","插件界面遇到一个错误，数据不会被修改。可以先点重试；若重复出现，请把下面的错误信息发给 AI 排查。":"プラグイン インターフェイスでエラーが発生したため、データは変更されません。最初に「再試行」をクリックしても構いません。繰り返し発生する場合は、トラブルシューティングのために以下のエラー メッセージを AI に送信してください。","错误详情":"エラーの詳細","我在使用 DSH AI 数据库助手时遇到错误，请帮我定位并给出修复步骤。\n\n项目：{project}（{id}）\n错误：{message}\n\n请先判断原因（配置、客户端、权限、网络或插件缺陷），给出可执行排查步骤；如判断是插件缺陷，请指出文件与最小修复方案。不要修改生产数据，也不要向我索取密码。":"DSH AI データベース アシスタントの使用中にエラーが発生しました。場所を特定し、修復手順を教えてください。\n\nプロジェクト: {プロジェクト} ({id})\nエラー: {メッセージ}\n\nまず原因 (構成、クライアント、権限、ネットワークまたはプラグインの欠陥) を特定し、実行可能なトラブルシューティング手順を提供してください。プラグインの欠陥であると判断された場合は、ファイルと最小限の修復計画を示してください。本番データを変更したり、パスワードを要求したりしないでください。"},"ko":{"AI 数据库助手":"AI 데이터베이스 도우미","用自然语言查询与分析数据":"자연어로 데이터를 조회하고 분석하세요","只读连接 MySQL / PostgreSQL / SQL Server / Oracle / SQLite；AI 自己查表、写 SQL、执行并解释结果。需要导出时生成 Excel、CSV 和最终 SQL。":"MySQL / PostgreSQL / SQL Server / Oracle / SQLite에 대한 읽기 전용 연결; AI가 스스로 테이블을 조회하고, SQL을 작성하고, 결과를 실행하고 해석합니다. 내보내기가 필요한 경우 Excel, CSV 및 최종 SQL을 생성합니다.","正在切换项目…":"프로젝트 전환 중…","正在切换项目":"프로젝트 전환","未选择项目":"선택한 항목이 없습니다.","工作台加载失败":"워크벤치 로딩 실패","重试":"다시 시도","本地插件服务暂时没有返回数据。已有项目不会丢失；可直接重试，仍失败时请查看宿主日志。":"로컬 플러그인 서비스는 아직 데이터를 반환하지 않습니다. 기존 프로젝트는 손실되지 않습니다. 직접 다시 시도할 수 있습니다. 그래도 실패할 경우 호스트 로그를 확인하세요.","正在加载新项目的数据…":"새 프로젝트에 대한 데이터 로드 중...","先建一个项目":"먼저 프로젝트를 빌드하세요","项目保存数据库连接、保存目录和会话历史。点上方「新建项目」开始。":"프로젝트는 데이터베이스 연결, 디렉터리 및 세션 기록을 저장합니다. 시작하려면 위의 \"새 프로젝트\"를 클릭하세요.","数据库连接":"데이터베이스 연결","收起设置":"설정 접기","添加连接":"연결 추가","复制其他项目连接":"다른 프로젝트 연결 복사","刷新":"새로고침","还没有数据库连接。点「添加连接」选择数据库类型（MySQL / PostgreSQL / SQL Server / Oracle / SQLite）。":"아직 데이터베이스 연결이 없습니다. 데이터베이스 유형(MySQL / PostgreSQL / SQL Server / Oracle / SQLite)을 선택하려면 \"연결 추가\"를 클릭하세요.","测试连接":"연결 테스트","编辑":"편집","删除连接":"연결 삭제","可用":"가능","不可用":"사용할 수 없음","未测试":"테스트되지 않음","新建数据库连接":"새 데이터베이스 연결 만들기","编辑数据库连接":"데이터베이스 연결 편집","使用只读账号；密码保存在 DSH 凭据中，这里只填引用名。SQLite 以只读方式打开文件。":"읽기 전용 계정을 사용하십시오. 비밀번호는 DSH 자격 증명에 저장되며 여기에는 참조 이름만 입력됩니다. SQLite는 파일을 읽기 전용으로 엽니다.","数据库类型":"데이터베이스 유형","连接名称":"연결 이름","数据库文件路径":"데이터베이스 파일 경로","绝对路径；只会以只读方式打开，不会创建或修改文件":"절대 경로; 읽기 전용으로만 열리며 파일이 생성되거나 수정되지 않습니다.","本机绝对路径（按当前操作系统填写）":"로컬 머신의 절대 경로(현재 운영 체제에 따라 입력)","主机":"호스트","端口":"항구","只读账号":"읽기 전용 계정","数据库":"데이터베이스","可选；Oracle/SQL Server/PostgreSQL 的默认 schema":"선택 과목; Oracle/SQL Server/PostgreSQL의 기본 스키마","信任服务器证书（仅用于自签名测试环境；默认关闭）":"신뢰 서버 인증서(자체 서명된 테스트 환경에만 해당, 기본적으로 꺼져 있음)","密码":"비밀번호","仅用于本次保存，不会写入配置或日志":"이 저장에만 사용되며 구성이나 로그가 기록되지 않습니다.","可选；留空则使用凭据引用":"선택사항; 자격 증명 참조를 사용하려면 비워 두세요.","凭据引用":"자격 증명 참조","只能使用字母、数字、下划线，且必须以字母或下划线开头；与上方密码二选一":"문자, 숫자, 밑줄만 사용할 수 있으며 문자나 밑줄로 시작해야 합니다. 위의 비밀번호 중 하나를 선택하세요","记住密码（保存到 DSH 凭据）":"비밀번호 기억(DSH 자격 증명에 저장)","客户端可执行文件":"클라이언트 실행 파일","可选；留空则自动从系统 PATH 查找。填写本机 MySQL 客户端可执行文件的绝对路径。":"선택사항; 시스템 PATH에서 자동으로 검색하려면 공백으로 두십시오. 기본 MySQL 클라이언트 실행 파일의 절대 경로를 입력합니다.","本机 MySQL 客户端可执行文件的绝对路径":"기본 MySQL 클라이언트 실행 파일의 절대 경로","保存并测试":"저장 및 테스트","取消编辑":"편집 취소","更新并测试":"업데이트 및 테스트","交付设置":"배송 설정","已授权目录":"승인된 디렉토리","结果保存目录":"결과 저장 디렉터리","Excel、CSV、SQL 只会写入这里":"Excel, CSV, SQL은 여기에만 작성됩니다.","选择目录":"디렉토리 선택","保存目录":"저장 디렉터리","问 AI":"AI에게 물어보세요","直接用自然语言描述你要的数据。AI 会自己查表、写并执行只读 SQL；不清楚时会反问你，可继续补充或修改。":"원하는 데이터를 자연어로 직접 기술해보세요. AI는 스스로 테이블을 조회하고 읽기 전용 SQL을 작성 및 실행합니다. 불분명한지 묻는 메시지가 표시되며 계속 추가하거나 수정할 수 있습니다.","例如：统计 2026 年各数据库备份失败的次数，按失败次数从高到低排序":"예를 들어 2026년 각 데이터베이스의 백업 실패 횟수를 계산하고 실패 횟수를 기준으로 높은 순으로 정렬합니다.","发送":"보내기","查询结果":"쿼리 결과","清理历史结果":"과거 결과 정리","清理插件内部历史快照，仅保留最近 10 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"플러그인 내부 기록 스냅샷을 정리하고 마지막 10개만 유지합니다. 내보낸 Excel/CSV/SQL 파일은 영향을 받지 않습니다.","还没有结果。向 AI 提问并执行查询后，这里会列出可查看与导出的结果。":"아직 결과가 없습니다. AI에게 질문하고 쿼리를 실행하면 결과가 여기에 나열되며 확인하고 내보낼 수 있습니다.","查看":"보기","导出":"내보내기","导出 Excel、CSV、SQL 三个文件":"Excel, CSV, SQL 3개 파일 내보내기","已导出":"수출됨","完整":"완료","不完整":"불완전한","数据快照已清理；不能导出，但仍可查看当时执行的 SQL。":"데이터 스냅샷이 정리되었습니다. 내보낼 수는 없지만 그 당시 실행된 SQL은 계속 볼 수 있습니다.","该结果的数据快照已清理，不能再查看预览或导出；SQL 仍保留在下方。":"이 결과의 데이터 스냅샷은 정리되었으며 더 이상 미리보기나 내보내기에서 볼 수 없습니다. SQL은 아래에 남아 있습니다.","本次结果不完整（达到行数或字节上限），不能导出；请缩小范围或先聚合再重试。":"이번 결과는 불완전하며(행 또는 바이트의 상한에 도달함) 내보낼 수 없습니다. 먼저 범위를 좁히거나 집계한 후 다시 시도하세요.","仅预览前 20 行；导出使用完整结果。":"처음 20개 행만 미리 볼 수 있습니다. 내보내기에서는 전체 결과를 사용합니다.","上一页":"이전 페이지","下一页":"다음 페이지","复制其他项目的数据库连接":"다른 프로젝트의 데이터베이스 연결 복사","只复制连接配置（主机、端口、账号、库名、凭据引用），不复制查询结果、会话和保存目录。":"연결 구성(호스트, 포트, 계정, 라이브러리 이름, 자격 증명 참조)만 복사되고 쿼리 결과, 세션 및 저장 디렉터리는 복사되지 않습니다.","正在读取其他项目的连接…":"다른 프로젝트의 연결을 읽는 중...","没有其他项目可复制的数据库连接。":"다른 프로젝트에 대해 복제할 데이터베이스 연결이 없습니다.","读取失败，请重试。":"읽지 못했습니다. 다시 시도해 주세요.","复制":"복사","已复制":"복사됨","项目":"프로젝트","还没有项目":"아직 프로젝트가 없습니다.","选择项目":"항목 선택","删除项目":"프로젝트 삭제","用于区分不同的数据库分析项目":"다양한 데이터베이스 분석 프로젝트를 구별하는 데 사용됩니다.","例如：2026 年备份分析":"예: 2026년 백업 분석","可选，写一句项目说明":"선택사항, 프로젝트 설명 작성","例如：只读连接 app_db，分析备份失败":"예: 읽기 전용 연결 app_db, 분석 백업 실패","新建项目":"새 프로젝트","重命名":"이름 바꾸기","项目名称":"프로젝트 이름","项目说明":"프로젝트 설명","删除只移除项目记录，已生成的成果文件与证据包会保留在磁盘。":"삭제하면 프로젝트 기록만 제거되며, 생성된 결과 파일과 증거 패키지는 디스크에 남습니다.","保存":"저장","取消":"취소","删除":"삭제","连接未通过测试":"연결 실패 테스트","询问 AI":"AI에게 물어보세요","已发送到 AI 会话，正在切换过去…":"AI 세션으로 전송되었습니다. 거기서 전환 중입니다...","密码与凭据引用只能二选一：要记住密码就清空引用名，要用已有引用就不填密码。":"비밀번호와 자격 증명 참조 중에서만 선택할 수 있습니다. 비밀번호를 기억하려면 참조 이름을 지우세요. 기존 참조를 사용하려면 비밀번호를 비워 두세요.","端口必须是 1-65535 之间的整数。":"포트는 1~65535 사이의 정수여야 합니다.","当前环境不支持目录选择，请手动输入本机绝对路径。":"현재 환경은 디렉터리 선택을 지원하지 않습니다. 로컬 컴퓨터의 절대 경로를 수동으로 입력하세요.","数据库连接已保存":"데이터베이스 연결이 저장되었습니다.","数据库连接已更新":"데이터베이스 연결이 업데이트되었습니다.","例如 生产库 / 本地 SQLite":"예를 들어 프로덕션 라이브러리/로컬 SQLite","只能使用字母、数字、下划线，且以字母或下划线开头；与上方密码二选一":"문자, 숫자, 밑줄만 사용할 수 있으며, 문자나 밑줄로 시작합니다. 위의 비밀번호 중 하나를 선택하세요","未设置凭据引用":"자격증명 참조가 설정되지 않았습니다.","凭据引用已配置":"자격 증명 참조가 구성되었습니다.","左侧":"왼쪽"," 发送":"보내다"," 正在加载新项目的数据…":"새 프로젝트에 대한 데이터 로드 중..."," 正在读取其他项目的连接…":"다른 프로젝트의 연결을 읽는 중...","会话服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"세션 서비스를 사용할 수 없습니다. 페이지를 새로 고친 후 다시 시도하세요. 그래도 실패하면 DSH를 다시 ​​시작하십시오.","会话发送服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"세션 전송 서비스를 사용할 수 없습니다. 페이지를 새로 고친 후 다시 시도하세요. 그래도 실패하면 DSH를 다시 ​​시작하십시오.","会话拒绝接收本次请求。":"세션은 이 요청의 수락을 거부합니다.","文件":"파일","服务名 / SID":"서비스 이름/SID","连接已保存，但本次密码未记住；后续查询需要改用 DSH 凭据引用。":"연결이 저장되었지만 이번에는 비밀번호가 기억되지 않습니다. 후속 쿼리에서는 대신 DSH 자격 증명 참조를 사용해야 합니다.","数据库连接已保存，并已通过测试连接。":"데이터베이스 연결이 저장되고 테스트 연결이 통과됩니다.","数据库连接已更新，并已通过测试连接。":"데이터베이스 연결이 업데이트되었으며 테스트 연결이 통과되었습니다.","已复制数据库连接":"데이터베이스 연결이 복사되었습니다.","已删除连接":"연결이 삭제되었습니다.","已导出到":"다음으로 내보냈습니다.","已清理":"청소됨","个历史快照，保留":"기록 스냅샷, 보관됨","个；导出的文件未受影响。":"; 내보낸 파일은 영향을 받지 않습니다.","个数据源":"데이터 소스","条结果":"결과","第":"아니요.","页 · 共":"페이지 · 전체","保存目录：":"저장 디렉토리:","询问 AI 时出错":"AI를 심문하는 중 오류가 발생했습니다.","确认删除项目「{name}」？项目配置会删除，历史结果文件保留在磁盘上。":"\"{name}\" 항목을 삭제하시겠습니까? 프로젝트 구성이 삭제되고 기록 결과 파일이 디스크에 남아 있습니다.","确认删除项目「{name}」？{hint}":"\"{name}\" 항목을 삭제하시겠습니까? {힌트}","删除连接「{name}」（{dialect}）？只会删除 DSH 中保存的连接配置，不会删除真实数据库、SQLite 文件或历史导出文件。":"\"{name}\"({dialect}) 연결을 삭제하시겠습니까? DSH에 저장된 연결 구성만 삭제되며 실제 데이터베이스, SQLite 파일 또는 기록 내보내기 파일은 삭제되지 않습니다.","清理插件内部历史快照，仅保留最近 {keep} 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"플러그인 내부 기록 스냅샷을 정리하고 가장 최근의 {keep}만 유지합니다. 내보낸 Excel/CSV/SQL 파일은 영향을 받지 않습니다.","页面渲染出错":"페이지 렌더링 오류","插件界面遇到一个错误，数据不会被修改。可以先点重试；若重复出现，请把下面的错误信息发给 AI 排查。":"플러그인 인터페이스에 오류가 발생하여 데이터가 수정되지 않습니다. 먼저 재시도를 클릭할 수 있습니다. 반복적으로 발생하는 경우, 문제 해결을 위해 아래 오류 메시지를 AI에 보내주세요.","错误详情":"오류 세부정보","我在使用 DSH AI 数据库助手时遇到错误，请帮我定位并给出修复步骤。\n\n项目：{project}（{id}）\n错误：{message}\n\n请先判断原因（配置、客户端、权限、网络或插件缺陷），给出可执行排查步骤；如判断是插件缺陷，请指出文件与最小修复方案。不要修改生产数据，也不要向我索取密码。":"DSH AI 데이터베이스 도우미를 사용할 때 오류가 발생했습니다. 제가 찾을 수 있도록 도와주시고 수리 단계를 알려주세요.\n\n프로젝트: {project} ({id})\n오류: {메시지}\n\n먼저 원인(구성, 클라이언트, 권한, 네트워크 또는 플러그인 결함)을 파악하고 실행 가능한 문제 해결 단계를 제공하십시오. 플러그인 불량으로 판단되면 파일과 최소한의 수리 계획을 알려주세요. 생산 데이터를 수정하지 마시고 비밀번호를 묻지 마세요."},"es":{"AI 数据库助手":"Asistente de base de datos de IA","用自然语言查询与分析数据":"Consulta y analiza datos con lenguaje natural","只读连接 MySQL / PostgreSQL / SQL Server / Oracle / SQLite；AI 自己查表、写 SQL、执行并解释结果。需要导出时生成 Excel、CSV 和最终 SQL。":"Conexión de solo lectura a MySQL/PostgreSQL/SQL Server/Oracle/SQLite; La IA busca tablas, escribe SQL, ejecuta e interpreta los resultados por sí misma. Genere Excel, CSV y SQL final cuando sea necesario exportar.","正在切换项目…":"Cambiando de proyecto...","正在切换项目":"Cambiando de proyecto","未选择项目":"No hay elementos seleccionados","工作台加载失败":"Error al cargar el banco de trabajo","重试":"Reintentar","本地插件服务暂时没有返回数据。已有项目不会丢失；可直接重试，仍失败时请查看宿主日志。":"El servicio de complemento local aún no devuelve datos. Los proyectos existentes no se perderán; puedes volver a intentarlo directamente. Si aún falla, verifique el registro del host.","正在加载新项目的数据…":"Cargando datos para nuevo proyecto...","先建一个项目":"Construya un proyecto primero","项目保存数据库连接、保存目录和会话历史。点上方「新建项目」开始。":"Los proyectos guardan conexiones de bases de datos, guardan directorios e historial de sesiones. Haga clic en \"Nuevo proyecto\" arriba para comenzar.","数据库连接":"Conexión de base de datos","收起设置":"Contraer configuración","添加连接":"Agregar conexión","复制其他项目连接":"Copiar otras conexiones del proyecto","刷新":"Actualizar","还没有数据库连接。点「添加连接」选择数据库类型（MySQL / PostgreSQL / SQL Server / Oracle / SQLite）。":"Aún no hay conexión a la base de datos. Haga clic en \"Agregar conexión\" para seleccionar el tipo de base de datos (MySQL / PostgreSQL / SQL Server / Oracle / SQLite).","测试连接":"Probar conexión","编辑":"Editar","删除连接":"Eliminar conexión","可用":"Disponible","不可用":"No disponible","未测试":"No probado","新建数据库连接":"Crear una nueva conexión de base de datos","编辑数据库连接":"Editar conexión de base de datos","使用只读账号；密码保存在 DSH 凭据中，这里只填引用名。SQLite 以只读方式打开文件。":"Utilice una cuenta de sólo lectura; la contraseña se guarda en las credenciales de DSH y aquí solo se completa el nombre de referencia. SQLite abre el archivo como de solo lectura.","数据库类型":"Tipo de base de datos","连接名称":"nombre de conexión","数据库文件路径":"Ruta del archivo de base de datos","绝对路径；只会以只读方式打开，不会创建或修改文件":"Camino absoluto; solo se abrirá en modo de solo lectura, el archivo no se creará ni modificará","本机绝对路径（按当前操作系统填写）":"Ruta absoluta de la máquina local (completar según el sistema operativo actual)","主机":"Anfitrión","端口":"puerto","只读账号":"Cuenta de solo lectura","数据库":"base de datos","可选；Oracle/SQL Server/PostgreSQL 的默认 schema":"Opcional; esquema predeterminado para Oracle/SQL Server/PostgreSQL","信任服务器证书（仅用于自签名测试环境；默认关闭）":"Certificado de servidor de confianza (solo para entornos de prueba autofirmados; desactivado de forma predeterminada)","密码":"Contraseña","仅用于本次保存，不会写入配置或日志":"Solo se utiliza para este guardado, no se escribirán configuraciones ni registros.","可选；留空则使用凭据引用":"Opcional; déjelo en blanco para usar la referencia de credencial","凭据引用":"Referencia de credencial","只能使用字母、数字、下划线，且必须以字母或下划线开头；与上方密码二选一":"Sólo se pueden utilizar letras, números y guiones bajos, y deben comenzar con una letra o un guión bajo; elija una de la contraseña de arriba","记住密码（保存到 DSH 凭据）":"Recordar contraseña (guardar en credenciales DSH)","客户端可执行文件":"Ejecutable del cliente","可选；留空则自动从系统 PATH 查找。填写本机 MySQL 客户端可执行文件的绝对路径。":"Opcional; déjelo en blanco para buscar automáticamente desde la RUTA del sistema. Complete la ruta absoluta al ejecutable del cliente MySQL nativo.","本机 MySQL 客户端可执行文件的绝对路径":"Ruta absoluta al ejecutable del cliente MySQL nativo","保存并测试":"Guardar y probar","取消编辑":"Cancelar edición","更新并测试":"Actualizar y probar","交付设置":"Configuración de entrega","已授权目录":"Directorio autorizado","结果保存目录":"Directorio para guardar resultados","Excel、CSV、SQL 只会写入这里":"Excel, CSV, SQL solo se escribirán aquí","选择目录":"Seleccionar directorio","保存目录":"Guardar directorio","问 AI":"Pregúntale a la IA","直接用自然语言描述你要的数据。AI 会自己查表、写并执行只读 SQL；不清楚时会反问你，可继续补充或修改。":"Describe directamente los datos que deseas en lenguaje natural. La IA buscará tablas, escribirá y ejecutará SQL de solo lectura por sí misma; Le preguntará si no está claro y podrá continuar agregándolo o modificándolo.","例如：统计 2026 年各数据库备份失败的次数，按失败次数从高到低排序":"Por ejemplo: cuente la cantidad de fallas de copia de seguridad para cada base de datos en 2026 y ordénelas de mayor a menor según la cantidad de fallas.","发送":"Enviar","查询结果":"Resultados de la consulta","清理历史结果":"Limpiar resultados históricos","清理插件内部历史快照，仅保留最近 10 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"Limpiar las instantáneas históricas internas del complemento y conservar solo las últimas 10; Los archivos Excel/CSV/SQL exportados no se verán afectados.","还没有结果。向 AI 提问并执行查询后，这里会列出可查看与导出的结果。":"Aún no hay resultados. Después de hacerle una pregunta a la IA y ejecutar una consulta, los resultados se enumeran aquí y se pueden ver y exportar.","查看":"Ver","导出":"Exportar","导出 Excel、CSV、SQL 三个文件":"Exportar tres archivos Excel, CSV, SQL","已导出":"Exportado","完整":"completo","不完整":"incompleto","数据快照已清理；不能导出，但仍可查看当时执行的 SQL。":"La instantánea de datos se ha limpiado; no se puede exportar, pero aún se puede ver el SQL ejecutado en ese momento.","该结果的数据快照已清理，不能再查看预览或导出；SQL 仍保留在下方。":"La instantánea de datos de este resultado se limpió y ya no se puede ver en la vista previa ni en la exportación; el SQL permanece debajo.","本次结果不完整（达到行数或字节上限），不能导出；请缩小范围或先聚合再重试。":"Esta vez el resultado está incompleto (se ha alcanzado el límite superior de filas o bytes) y no se puede exportar; reduzca el rango o agréguelo primero y vuelva a intentarlo.","仅预览前 20 行；导出使用完整结果。":"Sólo se obtienen una vista previa de las primeras 20 filas; la exportación utiliza los resultados completos.","上一页":"Página anterior","下一页":"Página siguiente","复制其他项目的数据库连接":"Copiar conexiones de bases de datos de otros proyectos","只复制连接配置（主机、端口、账号、库名、凭据引用），不复制查询结果、会话和保存目录。":"Solo se copia la configuración de la conexión (host, puerto, cuenta, nombre de la biblioteca, referencia de credenciales) y no se copian los resultados de las consultas, las sesiones ni los directorios de guardado.","正在读取其他项目的连接…":"Leyendo conexiones de otros proyectos...","没有其他项目可复制的数据库连接。":"No hay conexiones de bases de datos para replicar para otros proyectos.","读取失败，请重试。":"No se pudo leer, inténtalo de nuevo.","复制":"Copiar","已复制":"Copiado","项目":"Proyecto","还没有项目":"Aún no hay proyectos","选择项目":"Seleccionar elemento","删除项目":"Eliminar proyecto","用于区分不同的数据库分析项目":"Se utiliza para distinguir diferentes proyectos de análisis de bases de datos.","例如：2026 年备份分析":"Por ejemplo: Análisis de copia de seguridad de 2026","可选，写一句项目说明":"Opcional, escriba una descripción del proyecto.","例如：只读连接 app_db，分析备份失败":"Por ejemplo: conexión de solo lectura app_db, error en la copia de seguridad del análisis","新建项目":"Nuevo proyecto","重命名":"Cambiar nombre","项目名称":"Nombre del proyecto","项目说明":"Descripción del proyecto","删除只移除项目记录，已生成的成果文件与证据包会保留在磁盘。":"La eliminación solo elimina el registro del proyecto y los archivos de resultados generados y los paquetes de evidencia permanecerán en el disco.","保存":"Guardar","取消":"Cancelar","删除":"Eliminar","连接未通过测试":"Prueba de conexión fallida","询问 AI":"Pregúntale a la IA","已发送到 AI 会话，正在切换过去…":"Enviado a una sesión de IA, cambiando allí...","密码与凭据引用只能二选一：要记住密码就清空引用名，要用已有引用就不填密码。":"Sólo puede elegir entre contraseña y referencias de credenciales: si desea recordar la contraseña, borre el nombre de la referencia; Si desea utilizar una referencia existente, deje la contraseña en blanco.","端口必须是 1-65535 之间的整数。":"El puerto debe ser un número entero entre 1-65535.","当前环境不支持目录选择，请手动输入本机绝对路径。":"El entorno actual no admite la selección de directorios. Ingrese manualmente la ruta absoluta de la máquina local.","数据库连接已保存":"Conexión de base de datos guardada","数据库连接已更新":"Conexión de base de datos actualizada","例如 生产库 / 本地 SQLite":"Por ejemplo biblioteca de producción/SQLite local","只能使用字母、数字、下划线，且以字母或下划线开头；与上方密码二选一":"Sólo se pueden utilizar letras, números y guiones bajos, y comienza con una letra o un guión bajo; elija una de las contraseñas anteriores","未设置凭据引用":"Referencia de credencial no establecida","凭据引用已配置":"Referencia de credenciales configurada","左侧":"lado izquierdo"," 发送":"enviar"," 正在加载新项目的数据…":"Cargando datos para nuevo proyecto..."," 正在读取其他项目的连接…":"Leyendo conexiones de otros proyectos...","会话服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"El servicio de sesión no está disponible, actualice la página e inténtelo nuevamente; Si aún falla, reinicie DSH.","会话发送服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"El servicio de envío de sesiones no está disponible, actualice la página e inténtelo nuevamente; Si aún falla, reinicie DSH.","会话拒绝接收本次请求。":"El consistorio se niega a aceptar esta petición.","文件":"Archivo","服务名 / SID":"Nombre del servicio/SID","连接已保存，但本次密码未记住；后续查询需要改用 DSH 凭据引用。":"La conexión se ha guardado, pero esta vez no se recuerda la contraseña; Las consultas posteriores deben utilizar la referencia de credencial DSH.","数据库连接已保存，并已通过测试连接。":"La conexión de la base de datos se guarda y se pasa la conexión de prueba.","数据库连接已更新，并已通过测试连接。":"La conexión de la base de datos se actualizó y la conexión de prueba pasó.","已复制数据库连接":"Conexión de base de datos copiada","已删除连接":"Conexión eliminada","已导出到":"Exportado a","已清理":"limpiado","个历史快照，保留":"instantáneas históricas, conservadas","个；导出的文件未受影响。":"; Los archivos exportados no se ven afectados.","个数据源":"fuentes de datos","条结果":"resultados","第":"No.","页 · 共":"Páginas · Total","保存目录：":"Guardar directorio:","询问 AI 时出错":"Error al interrogar a la IA","确认删除项目「{name}」？项目配置会删除，历史结果文件保留在磁盘上。":"¿Está seguro de que desea eliminar el elemento \"{name}\"? La configuración del proyecto se elimina y los archivos de resultados históricos permanecen en el disco.","确认删除项目「{name}」？{hint}":"¿Está seguro de que desea eliminar el elemento \"{name}\"? {pista}","删除连接「{name}」（{dialect}）？只会删除 DSH 中保存的连接配置，不会删除真实数据库、SQLite 文件或历史导出文件。":"¿Eliminar la conexión \"{nombre}\" ({dialecto})? Solo se eliminará la configuración de conexión guardada en DSH, no la base de datos real, los archivos SQLite ni los archivos de exportación históricos.","清理插件内部历史快照，仅保留最近 {keep} 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"Limpiar las instantáneas históricas internas del complemento y conservar solo las más recientes {conservar}; Los archivos Excel/CSV/SQL exportados no se verán afectados.","页面渲染出错":"Error al representar la página","插件界面遇到一个错误，数据不会被修改。可以先点重试；若重复出现，请把下面的错误信息发给 AI 排查。":"La interfaz del complemento encontró un error y los datos no se modificarán. Puede hacer clic en Reintentar primero; Si ocurre repetidamente, envíe el siguiente mensaje de error a AI para solucionar el problema.","错误详情":"Detalles del error","我在使用 DSH AI 数据库助手时遇到错误，请帮我定位并给出修复步骤。\n\n项目：{project}（{id}）\n错误：{message}\n\n请先判断原因（配置、客户端、权限、网络或插件缺陷），给出可执行排查步骤；如判断是插件缺陷，请指出文件与最小修复方案。不要修改生产数据，也不要向我索取密码。":"Encontré un error al utilizar el asistente de base de datos DSH AI. Por favor ayúdame a localizarlo y dame los pasos de reparación.\n\nProyecto: {proyecto} ({id})\nError: {mensaje}\n\nPrimero determine la causa (configuración, cliente, permisos, defectos de red o complementos) y proporcione pasos ejecutables para la solución de problemas; Si se considera que se trata de un defecto del complemento, indique el archivo y el plan mínimo de reparación. No modifiques datos de producción y no me pidas tu contraseña."},"fr":{"AI 数据库助手":"Assistant de base de données IA","用自然语言查询与分析数据":"Interrogez et analysez les données en langage naturel","只读连接 MySQL / PostgreSQL / SQL Server / Oracle / SQLite；AI 自己查表、写 SQL、执行并解释结果。需要导出时生成 Excel、CSV 和最终 SQL。":"Connexion en lecture seule à MySQL / PostgreSQL / SQL Server / Oracle / SQLite ; L'IA recherche des tables, écrit du SQL, exécute et interprète elle-même les résultats. Générez Excel, CSV et SQL final lorsque l'exportation est requise.","正在切换项目…":"Changer de projet…","正在切换项目":"Changer de projet","未选择项目":"Aucun élément sélectionné","工作台加载失败":"Échec du chargement du Workbench","重试":"Réessayer","本地插件服务暂时没有返回数据。已有项目不会丢失；可直接重试，仍失败时请查看宿主日志。":"Le service de plug-in local ne renvoie pas encore de données. Les projets existants ne seront pas perdus ; vous pouvez réessayer directement. Si l'échec persiste, veuillez vérifier le journal de l'hôte.","正在加载新项目的数据…":"Chargement des données pour un nouveau projet...","先建一个项目":"Construisez d’abord un projet","项目保存数据库连接、保存目录和会话历史。点上方「新建项目」开始。":"Les projets enregistrent les connexions à la base de données, enregistrent les répertoires et l'historique des sessions. Cliquez sur \"Nouveau projet\" ci-dessus pour commencer.","数据库连接":"Connexion à la base de données","收起设置":"Réduire les paramètres","添加连接":"Ajouter une connexion","复制其他项目连接":"Copier d'autres connexions de projet","刷新":"Actualiser","还没有数据库连接。点「添加连接」选择数据库类型（MySQL / PostgreSQL / SQL Server / Oracle / SQLite）。":"Il n'y a pas encore de connexion à la base de données. Cliquez sur \"Ajouter une connexion\" pour sélectionner le type de base de données (MySQL / PostgreSQL / SQL Server / Oracle / SQLite).","测试连接":"Tester la connexion","编辑":"Modifier","删除连接":"Supprimer la connexion","可用":"Disponible","不可用":"Non disponible","未测试":"Non testé","新建数据库连接":"Créer une nouvelle connexion à la base de données","编辑数据库连接":"Modifier la connexion à la base de données","使用只读账号；密码保存在 DSH 凭据中，这里只填引用名。SQLite 以只读方式打开文件。":"Utilisez un compte en lecture seule ; le mot de passe est enregistré dans les informations d'identification DSH et seul le nom de référence est renseigné ici. SQLite ouvre le fichier en lecture seule.","数据库类型":"Type de base de données","连接名称":"nom de connexion","数据库文件路径":"Chemin du fichier de base de données","绝对路径；只会以只读方式打开，不会创建或修改文件":"Chemin absolu ; ne sera ouvert qu'en lecture seule, le fichier ne sera ni créé ni modifié","本机绝对路径（按当前操作系统填写）":"Chemin absolu de la machine locale (à renseigner selon le système d'exploitation actuel)","主机":"Hôte","端口":"port","只读账号":"Compte en lecture seule","数据库":"base de données","可选；Oracle/SQL Server/PostgreSQL 的默认 schema":"Facultatif; schéma par défaut pour Oracle/SQL Server/PostgreSQL","信任服务器证书（仅用于自签名测试环境；默认关闭）":"Certificat de serveur de confiance (uniquement pour les environnements de test auto-signés ; désactivé par défaut)","密码":"Mot de passe","仅用于本次保存，不会写入配置或日志":"Utilisé uniquement pour cette sauvegarde, aucune configuration ni journal ne sera écrit.","可选；留空则使用凭据引用":"Facultatif ; laisser vide pour utiliser la référence des informations d'identification","凭据引用":"Référence des informations d'identification","只能使用字母、数字、下划线，且必须以字母或下划线开头；与上方密码二选一":"Seuls des lettres, des chiffres et des traits de soulignement peuvent être utilisés et doivent commencer par une lettre ou un trait de soulignement ; choisissez-en un parmi le mot de passe ci-dessus","记住密码（保存到 DSH 凭据）":"Mémoriser le mot de passe (enregistrer dans les informations d'identification DSH)","客户端可执行文件":"Exécutable client","可选；留空则自动从系统 PATH 查找。填写本机 MySQL 客户端可执行文件的绝对路径。":"Facultatif ; laissez-le vide pour effectuer une recherche automatique à partir du PATH du système. Remplissez le chemin absolu vers l’exécutable du client MySQL natif.","本机 MySQL 客户端可执行文件的绝对路径":"Chemin absolu vers l'exécutable du client MySQL natif","保存并测试":"Enregistrer et tester","取消编辑":"Annuler la modification","更新并测试":"Mise à jour et test","交付设置":"Paramètres de livraison","已授权目录":"Annuaire autorisé","结果保存目录":"Répertoire de sauvegarde des résultats","Excel、CSV、SQL 只会写入这里":"Excel, CSV, SQL ne seront écrits qu'ici","选择目录":"Sélectionner le répertoire","保存目录":"Enregistrer le répertoire","问 AI":"Demandez à l'IA","直接用自然语言描述你要的数据。AI 会自己查表、写并执行只读 SQL；不清楚时会反问你，可继续补充或修改。":"Décrivez directement les données souhaitées en langage naturel. L'IA recherchera des tables, écrira et exécutera elle-même du SQL en lecture seule ; il vous demandera si ce n'est pas clair et vous pourrez continuer à l'ajouter ou à le modifier.","例如：统计 2026 年各数据库备份失败的次数，按失败次数从高到低排序":"Par exemple : comptez le nombre d'échecs de sauvegarde pour chaque base de données en 2026 et triez-les de haut en bas en fonction du nombre d'échecs.","发送":"Envoyer","查询结果":"Résultats de la requête","清理历史结果":"Nettoyer les résultats historiques","清理插件内部历史快照，仅保留最近 10 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"Nettoyez les instantanés historiques internes du plug-in, en ne conservant que les 10 derniers ; les fichiers Excel/CSV/SQL exportés ne seront pas affectés.","还没有结果。向 AI 提问并执行查询后，这里会列出可查看与导出的结果。":"Aucun résultat pour l'instant. Après avoir posé une question à l'IA et exécuté une requête, les résultats sont répertoriés ici et peuvent être visualisés et exportés.","查看":"Voir","导出":"Exporter","导出 Excel、CSV、SQL 三个文件":"Exporter trois fichiers Excel, CSV, SQL","已导出":"Exporté","完整":"complet","不完整":"incomplet","数据快照已清理；不能导出，但仍可查看当时执行的 SQL。":"L'instantané de données a été nettoyé ; il ne peut pas être exporté, mais le SQL exécuté à ce moment-là peut toujours être visualisé.","该结果的数据快照已清理，不能再查看预览或导出；SQL 仍保留在下方。":"L'instantané des données de ce résultat a été nettoyé et ne peut plus être visualisé en aperçu ou en exportation ; le SQL reste en dessous.","本次结果不完整（达到行数或字节上限），不能导出；请缩小范围或先聚合再重试。":"Le résultat cette fois est incomplet (la limite supérieure de lignes ou d'octets a été atteinte) et ne peut pas être exporté ; veuillez d'abord réduire la plage ou la regrouper, puis réessayer.","仅预览前 20 行；导出使用完整结果。":"Seules les 20 premières lignes sont prévisualisées ; l'export utilise les résultats complets.","上一页":"Page précédente","下一页":"Page suivante","复制其他项目的数据库连接":"Copier les connexions à la base de données d'autres projets","只复制连接配置（主机、端口、账号、库名、凭据引用），不复制查询结果、会话和保存目录。":"Seule la configuration de la connexion (hôte, port, compte, nom de bibliothèque, référence des informations d'identification) est copiée et les résultats des requêtes, les sessions et les répertoires de sauvegarde ne sont pas copiés.","正在读取其他项目的连接…":"Lecture des connexions d'autres projets...","没有其他项目可复制的数据库连接。":"Il n'existe aucune connexion à la base de données à répliquer pour d'autres projets.","读取失败，请重试。":"Échec de la lecture, veuillez réessayer.","复制":"Copier","已复制":"Copié","项目":"Projet","还没有项目":"Aucun projet pour l'instant","选择项目":"Sélectionner un article","删除项目":"Supprimer le projet","用于区分不同的数据库分析项目":"Utilisé pour distinguer différents projets d'analyse de bases de données","例如：2026 年备份分析":"Par exemple : Analyse des sauvegardes 2026","可选，写一句项目说明":"Facultatif, rédigez une description du projet","例如：只读连接 app_db，分析备份失败":"Par exemple : connexion en lecture seule app_db, échec de sauvegarde d'analyse","新建项目":"Nouveau projet","重命名":"Renommer","项目名称":"Nom du projet","项目说明":"Description du projet","删除只移除项目记录，已生成的成果文件与证据包会保留在磁盘。":"La suppression supprime uniquement l'enregistrement du projet, et les fichiers de résultats et les ensembles de preuves générés resteront sur le disque.","保存":"Enregistrer","取消":"Annuler","删除":"Supprimer","连接未通过测试":"Test de connexion échoué","询问 AI":"Demandez à l'IA","已发送到 AI 会话，正在切换过去…":"Envoyé à la session IA, j'y change...","密码与凭据引用只能二选一：要记住密码就清空引用名，要用已有引用就不填密码。":"Vous ne pouvez choisir qu'entre les références de mot de passe et d'identifiant : si vous souhaitez mémoriser le mot de passe, effacez le nom de référence ; si vous souhaitez utiliser une référence existante, laissez le mot de passe vide.","端口必须是 1-65535 之间的整数。":"Le port doit être un entier compris entre 1 et 65535.","当前环境不支持目录选择，请手动输入本机绝对路径。":"L'environnement actuel ne prend pas en charge la sélection de répertoire. Veuillez saisir manuellement le chemin absolu de la machine locale.","数据库连接已保存":"Connexion à la base de données enregistrée","数据库连接已更新":"Connexion à la base de données mise à jour","例如 生产库 / 本地 SQLite":"Par exemple bibliothèque de production / SQLite local","只能使用字母、数字、下划线，且以字母或下划线开头；与上方密码二选一":"Seuls des lettres, des chiffres et des traits de soulignement peuvent être utilisés, et cela commence par une lettre ou un trait de soulignement ; choisissez l'un des mots de passe ci-dessus","未设置凭据引用":"Référence des informations d'identification non définie","凭据引用已配置":"Référence des identifiants configurée","左侧":"côté gauche"," 发送":"envoyer"," 正在加载新项目的数据…":"Chargement des données pour un nouveau projet..."," 正在读取其他项目的连接…":"Lecture des connexions d'autres projets...","会话服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"Le service de session n'est pas disponible, veuillez actualiser la page et réessayer ; si l'échec persiste, veuillez redémarrer DSH.","会话发送服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"Le service d'envoi de session n'est pas disponible, veuillez actualiser la page et réessayer ; si l'échec persiste, veuillez redémarrer DSH.","会话拒绝接收本次请求。":"La session refuse d'accepter cette demande.","文件":"Fichier","服务名 / SID":"Nom/SID du service","连接已保存，但本次密码未记住；后续查询需要改用 DSH 凭据引用。":"La connexion a été enregistrée, mais le mot de passe cette fois n'est pas mémorisé ; les requêtes ultérieures doivent plutôt utiliser la référence d’informations d’identification DSH.","数据库连接已保存，并已通过测试连接。":"La connexion à la base de données est enregistrée et la connexion test est réussie.","数据库连接已更新，并已通过测试连接。":"La connexion à la base de données a été mise à jour et la connexion test a réussi.","已复制数据库连接":"Connexion à la base de données copiée","已删除连接":"Connexion supprimée","已导出到":"Exporté vers","已清理":"Nettoyé","个历史快照，保留":"instantanés historiques, conservés","个；导出的文件未受影响。":"; les fichiers exportés ne sont pas affectés.","个数据源":"sources de données","条结果":"résultats","第":"Non.","页 · 共":"Pages · Total","保存目录：":"Enregistrer le répertoire :","询问 AI 时出错":"Erreur lors de l'interrogation de l'IA","确认删除项目「{name}」？项目配置会删除，历史结果文件保留在磁盘上。":"Êtes-vous sûr de vouloir supprimer l'élément « {name} » ? La configuration du projet est supprimée et les fichiers de résultats historiques restent sur le disque.","确认删除项目「{name}」？{hint}":"Êtes-vous sûr de vouloir supprimer l'élément « {name} » ? {indice}","删除连接「{name}」（{dialect}）？只会删除 DSH 中保存的连接配置，不会删除真实数据库、SQLite 文件或历史导出文件。":"Supprimer la connexion \"{name}\" ({dialecte}) ? Seule la configuration de connexion enregistrée dans DSH sera supprimée, pas la base de données réelle, les fichiers SQLite ou les fichiers d'exportation historiques.","清理插件内部历史快照，仅保留最近 {keep} 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"Nettoyez les instantanés historiques internes du plug-in, en ne conservant que les {keep} les plus récents ; les fichiers Excel/CSV/SQL exportés ne seront pas affectés.","页面渲染出错":"Erreur de rendu de la page","插件界面遇到一个错误，数据不会被修改。可以先点重试；若重复出现，请把下面的错误信息发给 AI 排查。":"L'interface du plug-in a rencontré une erreur et les données ne seront pas modifiées. Vous pouvez d'abord cliquer sur Réessayer ; si cela se produit à plusieurs reprises, veuillez envoyer le message d'erreur ci-dessous à AI pour le dépannage.","错误详情":"Détails de l'erreur","我在使用 DSH AI 数据库助手时遇到错误，请帮我定位并给出修复步骤。\n\n项目：{project}（{id}）\n错误：{message}\n\n请先判断原因（配置、客户端、权限、网络或插件缺陷），给出可执行排查步骤；如判断是插件缺陷，请指出文件与最小修复方案。不要修改生产数据，也不要向我索取密码。":"J'ai rencontré une erreur lors de l'utilisation de l'assistant de base de données DSH AI. S'il vous plaît, aidez-moi à le localiser et donnez-moi les étapes de réparation.\n\nProjet : {projet} ({id})\nErreur : {message}\n\nVeuillez d'abord déterminer la cause (défauts de configuration, de client, d'autorisations, de réseau ou de plug-in) et fournir des étapes de dépannage exécutables ; s'il s'agit d'un défaut du plug-in, veuillez indiquer le dossier et le plan de réparation minimum. Ne modifiez pas les données de production et ne me demandez pas votre mot de passe."},"de":{"AI 数据库助手":"KI-Datenbankassistent","用自然语言查询与分析数据":"Daten mit natürlicher Sprache abfragen und analysieren","只读连接 MySQL / PostgreSQL / SQL Server / Oracle / SQLite；AI 自己查表、写 SQL、执行并解释结果。需要导出时生成 Excel、CSV 和最终 SQL。":"Schreibgeschützte Verbindung zu MySQL / PostgreSQL / SQL Server / Oracle / SQLite; KI sucht nach Tabellen, schreibt SQL, führt die Ergebnisse selbst aus und interpretiert sie. Generieren Sie Excel, CSV und endgültiges SQL, wenn ein Export erforderlich ist.","正在切换项目…":"Projekte wechseln…","正在切换项目":"Projekte wechseln","未选择项目":"Keine Elemente ausgewählt","工作台加载失败":"Das Laden der Workbench ist fehlgeschlagen","重试":"Erneut versuchen","本地插件服务暂时没有返回数据。已有项目不会丢失；可直接重试，仍失败时请查看宿主日志。":"Der lokale Plug-in-Dienst gibt noch keine Daten zurück. Bestehende Projekte gehen nicht verloren; Sie können es direkt erneut versuchen. Wenn es immer noch fehlschlägt, überprüfen Sie bitte das Hostprotokoll.","正在加载新项目的数据…":"Daten für neues Projekt werden geladen...","先建一个项目":"Erstellen Sie zuerst ein Projekt","项目保存数据库连接、保存目录和会话历史。点上方「新建项目」开始。":"Projekte speichern Datenbankverbindungen, speichern Verzeichnisse und den Sitzungsverlauf. Klicken Sie oben auf „Neues Projekt“, um zu beginnen.","数据库连接":"Datenbankverbindung","收起设置":"Einstellungen reduzieren","添加连接":"Verbindung hinzufügen","复制其他项目连接":"Andere Projektverbindungen kopieren","刷新":"Aktualisieren","还没有数据库连接。点「添加连接」选择数据库类型（MySQL / PostgreSQL / SQL Server / Oracle / SQLite）。":"Es besteht noch keine Datenbankverbindung. Klicken Sie auf „Verbindung hinzufügen“, um den Datenbanktyp auszuwählen (MySQL / PostgreSQL / SQL Server / Oracle / SQLite).","测试连接":"Verbindung testen","编辑":"Bearbeiten","删除连接":"Verbindung löschen","可用":"Verfügbar","不可用":"Nicht verfügbar","未测试":"Nicht getestet","新建数据库连接":"Erstellen Sie eine neue Datenbankverbindung","编辑数据库连接":"Datenbankverbindung bearbeiten","使用只读账号；密码保存在 DSH 凭据中，这里只填引用名。SQLite 以只读方式打开文件。":"Verwenden Sie ein schreibgeschütztes Konto. Das Passwort wird in den DSH-Zugangsdaten gespeichert und hier wird nur der Referenzname eingetragen. SQLite öffnet die Datei schreibgeschützt.","数据库类型":"Datenbanktyp","连接名称":"Verbindungsname","数据库文件路径":"Pfad der Datenbankdatei","绝对路径；只会以只读方式打开，不会创建或修改文件":"Absoluter Pfad; wird nur schreibgeschützt geöffnet, die Datei wird nicht erstellt oder geändert","本机绝对路径（按当前操作系统填写）":"Absoluter Pfad der lokalen Maschine (entsprechend dem aktuellen Betriebssystem ausfüllen)","主机":"Gastgeber","端口":"Hafen","只读账号":"Schreibgeschütztes Konto","数据库":"Datenbank","可选；Oracle/SQL Server/PostgreSQL 的默认 schema":"Optional; Standardschema für Oracle/SQL Server/PostgreSQL","信任服务器证书（仅用于自签名测试环境；默认关闭）":"Serverzertifikat vertrauen (nur für selbstsignierte Testumgebungen; standardmäßig deaktiviert)","密码":"Passwort","仅用于本次保存，不会写入配置或日志":"Wird nur für diese Speicherung verwendet, es werden keine Konfigurationen oder Protokolle geschrieben.","可选；留空则使用凭据引用":"Optional; Lassen Sie das Feld leer, um die Anmeldeinformationsreferenz zu verwenden","凭据引用":"Referenz zur Referenz","只能使用字母、数字、下划线，且必须以字母或下划线开头；与上方密码二选一":"Es dürfen nur Buchstaben, Zahlen und Unterstriche verwendet werden und müssen mit einem Buchstaben oder Unterstrich beginnen. Wählen Sie eines aus dem obigen Passwort","记住密码（保存到 DSH 凭据）":"Passwort merken (in den DSH-Zugangsdaten speichern)","客户端可执行文件":"Client-Programmdatei","可选；留空则自动从系统 PATH 查找。填写本机 MySQL 客户端可执行文件的绝对路径。":"Optional; Lassen Sie es leer, um automatisch vom Systempfad aus zu suchen. Geben Sie den absoluten Pfad zur ausführbaren Datei des nativen MySQL-Clients ein.","本机 MySQL 客户端可执行文件的绝对路径":"Absoluter Pfad zur ausführbaren Datei des nativen MySQL-Clients","保存并测试":"Speichern und testen","取消编辑":"Bearbeitung abbrechen","更新并测试":"Aktualisieren und testen","交付设置":"Liefereinstellungen","已授权目录":"Autorisiertes Verzeichnis","结果保存目录":"Ergebnisspeicherverzeichnis","Excel、CSV、SQL 只会写入这里":"Excel, CSV, SQL werden hier nur geschrieben","选择目录":"Verzeichnis auswählen","保存目录":"Verzeichnis speichern","问 AI":"Fragen Sie die KI","直接用自然语言描述你要的数据。AI 会自己查表、写并执行只读 SQL；不清楚时会反问你，可继续补充或修改。":"Beschreiben Sie die gewünschten Daten direkt in natürlicher Sprache. KI sucht selbst nach Tabellen, schreibt und führt schreibgeschütztes SQL aus. Sie werden gefragt, ob etwas unklar ist, und Sie können es weiter hinzufügen oder ändern.","例如：统计 2026 年各数据库备份失败的次数，按失败次数从高到低排序":"Beispiel: Zählen Sie die Anzahl der Sicherungsfehler für jede Datenbank im Jahr 2026 und sortieren Sie sie von hoch nach niedrig nach der Anzahl der Fehler.","发送":"Senden","查询结果":"Abfrageergebnisse","清理历史结果":"Verlauf bereinigen","清理插件内部历史快照，仅保留最近 10 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"Bereinigen Sie die internen historischen Snapshots des Plug-Ins und behalten Sie nur die letzten 10 bei. Exportierte Excel-/CSV-/SQL-Dateien sind davon nicht betroffen.","还没有结果。向 AI 提问并执行查询后，这里会列出可查看与导出的结果。":"Noch keine Ergebnisse. Nachdem Sie der KI eine Frage gestellt und eine Abfrage ausgeführt haben, werden die Ergebnisse hier aufgelistet und können angezeigt und exportiert werden.","查看":"Anzeigen","导出":"Exportieren","导出 Excel、CSV、SQL 三个文件":"Exportieren Sie drei Excel-, CSV- und SQL-Dateien","已导出":"Exportiert","完整":"abgeschlossen","不完整":"unvollständig","数据快照已清理；不能导出，但仍可查看当时执行的 SQL。":"Der Daten-Snapshot wurde bereinigt; Es kann nicht exportiert werden, aber die zu diesem Zeitpunkt ausgeführte SQL kann weiterhin angezeigt werden.","该结果的数据快照已清理，不能再查看预览或导出；SQL 仍保留在下方。":"Der Daten-Snapshot für dieses Ergebnis wurde bereinigt und kann nicht mehr in der Vorschau oder im Export angezeigt werden; das SQL bleibt unten.","本次结果不完整（达到行数或字节上限），不能导出；请缩小范围或先聚合再重试。":"Das Ergebnis ist dieses Mal unvollständig (die Obergrenze der Zeilen oder Bytes wurde erreicht) und kann nicht exportiert werden; Bitte grenzen Sie den Bereich ein oder aggregieren Sie ihn zuerst und versuchen Sie es erneut.","仅预览前 20 行；导出使用完整结果。":"Nur die ersten 20 Zeilen werden in der Vorschau angezeigt. Beim Export werden die vollständigen Ergebnisse verwendet.","上一页":"Vorherige Seite","下一页":"Nächste Seite","复制其他项目的数据库连接":"Datenbankverbindungen aus anderen Projekten kopieren","只复制连接配置（主机、端口、账号、库名、凭据引用），不复制查询结果、会话和保存目录。":"Nur die Verbindungskonfiguration (Host, Port, Konto, Bibliotheksname, Anmeldeinformationsreferenz) wird kopiert, Abfrageergebnisse, Sitzungen und Speicherverzeichnisse werden nicht kopiert.","正在读取其他项目的连接…":"Zusammenhänge aus anderen Projekten lesen...","没有其他项目可复制的数据库连接。":"Es gibt keine Datenbankverbindungen, die für andere Projekte repliziert werden könnten.","读取失败，请重试。":"Fehler beim Lesen, bitte versuchen Sie es erneut.","复制":"Kopieren","已复制":"Kopiert","项目":"Projekt","还没有项目":"Noch keine Projekte","选择项目":"Element auswählen","删除项目":"Projekt löschen","用于区分不同的数据库分析项目":"Wird zur Unterscheidung verschiedener Datenbankanalyseprojekte verwendet","例如：2026 年备份分析":"Beispiel: Backup-Analyse 2026","可选，写一句项目说明":"Optional können Sie eine Projektbeschreibung verfassen","例如：只读连接 app_db，分析备份失败":"Beispiel: schreibgeschützte Verbindung app_db, Analysesicherungsfehler","新建项目":"Neues Projekt","重命名":"Umbenennen","项目名称":"Projektname","项目说明":"Projektbeschreibung","删除只移除项目记录，已生成的成果文件与证据包会保留在磁盘。":"Durch das Löschen wird nur der Projektdatensatz entfernt und die generierten Ergebnisdateien und Beweispakete bleiben auf der Festplatte.","保存":"Speichern","取消":"Abbrechen","删除":"Löschen","连接未通过测试":"Der Verbindungstest ist fehlgeschlagen","询问 AI":"Fragen Sie die KI","已发送到 AI 会话，正在切换过去…":"An AI-Sitzung gesendet, dort wechseln...","密码与凭据引用只能二选一：要记住密码就清空引用名，要用已有引用就不填密码。":"Sie können nur zwischen Passwort- und Anmeldeinformationsreferenzen wählen: Wenn Sie sich das Passwort merken möchten, löschen Sie den Referenznamen; Wenn Sie eine vorhandene Referenz verwenden möchten, lassen Sie das Passwort leer.","端口必须是 1-65535 之间的整数。":"Der Port muss eine Ganzzahl zwischen 1 und 65535 sein.","当前环境不支持目录选择，请手动输入本机绝对路径。":"Die aktuelle Umgebung unterstützt keine Verzeichnisauswahl. Bitte geben Sie den absoluten Pfad des lokalen Rechners manuell ein.","数据库连接已保存":"Datenbankverbindung gespeichert","数据库连接已更新":"Datenbankverbindung aktualisiert","例如 生产库 / 本地 SQLite":"Zum Beispiel Produktionsbibliothek/lokales SQLite","只能使用字母、数字、下划线，且以字母或下划线开头；与上方密码二选一":"Es können nur Buchstaben, Zahlen und Unterstriche verwendet werden, und es beginnt mit einem Buchstaben oder Unterstrich; Wählen Sie eines der oben genannten Passwörter","未设置凭据引用":"Anmeldeinformationsreferenz nicht festgelegt","凭据引用已配置":"Anmeldeinformationsreferenz konfiguriert","左侧":"linke Seite"," 发送":"senden"," 正在加载新项目的数据…":"Daten für neues Projekt werden geladen..."," 正在读取其他项目的连接…":"Zusammenhänge aus anderen Projekten lesen...","会话服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"Der Sitzungsdienst ist nicht verfügbar. Bitte aktualisieren Sie die Seite und versuchen Sie es erneut. Wenn es immer noch fehlschlägt, starten Sie DSH bitte neu.","会话发送服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"Der Dienst zum Senden von Sitzungen ist nicht verfügbar. Bitte aktualisieren Sie die Seite und versuchen Sie es erneut. Wenn es immer noch fehlschlägt, starten Sie DSH bitte neu.","会话拒绝接收本次请求。":"Die Sitzung weigert sich, diese Anfrage anzunehmen.","文件":"Datei","服务名 / SID":"Dienstname/SID","连接已保存，但本次密码未记住；后续查询需要改用 DSH 凭据引用。":"Die Verbindung wurde gespeichert, aber das Passwort wird dieses Mal nicht gespeichert; Nachfolgende Abfragen müssen stattdessen die DSH-Anmeldeinformationsreferenz verwenden.","数据库连接已保存，并已通过测试连接。":"Die Datenbankverbindung wird gespeichert und die Testverbindung wird bestanden.","数据库连接已更新，并已通过测试连接。":"Die Datenbankverbindung wurde aktualisiert und die Testverbindung bestanden.","已复制数据库连接":"Datenbankverbindung kopiert","已删除连接":"Verbindung gelöscht","已导出到":"Exportiert nach","已清理":"Gereinigt","个历史快照，保留":"historische Momentaufnahmen, beibehalten","个；导出的文件未受影响。":"; exportierte Dateien sind nicht betroffen.","个数据源":"Datenquellen","条结果":"Ergebnisse","第":"Nein.","页 · 共":"Seiten · Gesamt","保存目录：":"Verzeichnis speichern:","询问 AI 时出错":"Fehler beim Abfragen der KI","确认删除项目「{name}」？项目配置会删除，历史结果文件保留在磁盘上。":"Sind Sie sicher, dass Sie das Element „{name}“ löschen möchten? Die Projektkonfiguration wird gelöscht und die historischen Ergebnisdateien verbleiben auf der Festplatte.","确认删除项目「{name}」？{hint}":"Sind Sie sicher, dass Sie das Element „{name}“ löschen möchten? {Hinweis}","删除连接「{name}」（{dialect}）？只会删除 DSH 中保存的连接配置，不会删除真实数据库、SQLite 文件或历史导出文件。":"Verbindung „{name}“ ({dialect}) löschen? Es wird nur die in DSH gespeicherte Verbindungskonfiguration gelöscht, nicht die echte Datenbank, SQLite-Dateien oder historischen Exportdateien.","清理插件内部历史快照，仅保留最近 {keep} 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"Bereinigen Sie die internen historischen Snapshots des Plug-Ins und behalten Sie nur die neuesten {keep}; Exportierte Excel-/CSV-/SQL-Dateien sind davon nicht betroffen.","页面渲染出错":"Fehler beim Rendern der Seite","插件界面遇到一个错误，数据不会被修改。可以先点重试；若重复出现，请把下面的错误信息发给 AI 排查。":"In der Plug-in-Schnittstelle ist ein Fehler aufgetreten und die Daten werden nicht geändert. Sie können zuerst auf „Wiederholen“ klicken. Wenn es wiederholt auftritt, senden Sie bitte die folgende Fehlermeldung zur Fehlerbehebung an AI.","错误详情":"Fehlerdetails","我在使用 DSH AI 数据库助手时遇到错误，请帮我定位并给出修复步骤。\n\n项目：{project}（{id}）\n错误：{message}\n\n请先判断原因（配置、客户端、权限、网络或插件缺陷），给出可执行排查步骤；如判断是插件缺陷，请指出文件与最小修复方案。不要修改生产数据，也不要向我索取密码。":"Bei der Verwendung des DSH AI-Datenbankassistenten ist ein Fehler aufgetreten. Bitte helfen Sie mir, es zu finden und geben Sie mir die Reparaturschritte.\n\nProjekt: {project} ({id})\nFehler: {Nachricht}\n\nBitte ermitteln Sie zunächst die Ursache (Konfigurations-, Client-, Berechtigungs-, Netzwerk- oder Plug-in-Defekte) und stellen Sie ausführbare Schritte zur Fehlerbehebung bereit; Wenn festgestellt wird, dass es sich um einen Plug-In-Defekt handelt, geben Sie bitte die Datei und den Mindestreparaturplan an. Ändern Sie keine Produktionsdaten und fragen Sie mich nicht nach Ihrem Passwort."},"ru":{"AI 数据库助手":"Помощник по базам данных AI","用自然语言查询与分析数据":"Запрашивайте и анализируйте данные на естественном языке","只读连接 MySQL / PostgreSQL / SQL Server / Oracle / SQLite；AI 自己查表、写 SQL、执行并解释结果。需要导出时生成 Excel、CSV 和最终 SQL。":"Подключение только для чтения к MySQL/PostgreSQL/SQL Server/Oracle/SQLite; ИИ ищет таблицы, пишет SQL, самостоятельно выполняет и интерпретирует результаты. Сгенерируйте Excel, CSV и окончательный SQL, если требуется экспорт.","正在切换项目…":"Переключение проектов…","正在切换项目":"Переключение проектов","未选择项目":"Элементы не выбраны","工作台加载失败":"Не удалось загрузить рабочую среду","重试":"Повторить","本地插件服务暂时没有返回数据。已有项目不会丢失；可直接重试，仍失败时请查看宿主日志。":"Локальный сервис плагина пока не возвращает данные. Существующие проекты не будут потеряны; вы можете повторить попытку напрямую. Если это по-прежнему не удается, проверьте журнал хоста.","正在加载新项目的数据…":"Загрузка данных для нового проекта...","先建一个项目":"Сначала создайте проект","项目保存数据库连接、保存目录和会话历史。点上方「新建项目」开始。":"Проекты сохраняют подключения к базе данных, сохраняют каталоги и историю сеансов. Нажмите «Новый проект» выше, чтобы начать.","数据库连接":"Подключение к базе данных","收起设置":"Свернуть настройки","添加连接":"Добавить соединение","复制其他项目连接":"Копирование других подключений проекта","刷新":"Обновить","还没有数据库连接。点「添加连接」选择数据库类型（MySQL / PostgreSQL / SQL Server / Oracle / SQLite）。":"Подключения к базе данных пока нет. Нажмите «Добавить соединение», чтобы выбрать тип базы данных (MySQL/PostgreSQL/SQL Server/Oracle/SQLite).","测试连接":"Проверить подключение","编辑":"Изменить","删除连接":"Удалить соединение","可用":"Доступный","不可用":"Нет в наличии","未测试":"Не проверено","新建数据库连接":"Создать новое подключение к базе данных","编辑数据库连接":"Изменить подключение к базе данных","使用只读账号；密码保存在 DSH 凭据中，这里只填引用名。SQLite 以只读方式打开文件。":"Используйте учетную запись только для чтения; пароль сохраняется в учетных данных DSH, и здесь заполняется только ссылочное имя. SQLite открывает файл только для чтения.","数据库类型":"Тип базы данных","连接名称":"имя соединения","数据库文件路径":"Путь к файлу базы данных","绝对路径；只会以只读方式打开，不会创建或修改文件":"Абсолютный путь; будет открыт только для чтения, файл не будет создан или изменен","本机绝对路径（按当前操作系统填写）":"Абсолютный путь к локальной машине (заполняется в соответствии с текущей операционной системой)","主机":"Хозяин","端口":"порт","只读账号":"Аккаунт только для чтения","数据库":"база данных","可选；Oracle/SQL Server/PostgreSQL 的默认 schema":"Необязательный; схема по умолчанию для Oracle/SQL Server/PostgreSQL","信任服务器证书（仅用于自签名测试环境；默认关闭）":"Сертификат доверенного сервера (только для самозаверяющих тестовых сред; по умолчанию отключен)","密码":"пароль","仅用于本次保存，不会写入配置或日志":"Используется только для этого сохранения, никакая конфигурация или журналы не записываются.","可选；留空则使用凭据引用":"Необязательный; оставьте поле пустым, чтобы использовать ссылку на учетные данные","凭据引用":"Ссылка на учетные данные","只能使用字母、数字、下划线，且必须以字母或下划线开头；与上方密码二选一":"Можно использовать только буквы, цифры и символы подчеркивания; они должны начинаться с буквы или подчеркивания; выберите один из пароля выше","记住密码（保存到 DSH 凭据）":"Запомнить пароль (сохранить в учетных данных DSH)","客户端可执行文件":"Исполняемый файл клиента","可选；留空则自动从系统 PATH 查找。填写本机 MySQL 客户端可执行文件的绝对路径。":"Необязательный; оставьте это поле пустым для автоматического поиска по системной PATH. Укажите абсолютный путь к исполняемому файлу собственного клиента MySQL.","本机 MySQL 客户端可执行文件的绝对路径":"Абсолютный путь к собственному исполняемому файлу клиента MySQL.","保存并测试":"Сохраните и протестируйте","取消编辑":"Отменить редактирование","更新并测试":"Обновите и протестируйте","交付设置":"Настройки доставки","已授权目录":"Авторизованный каталог","结果保存目录":"Каталог сохранения результатов","Excel、CSV、SQL 只会写入这里":"Здесь будет писаться только Excel, CSV, SQL","选择目录":"Выберите каталог","保存目录":"Сохранить каталог","问 AI":"Спросите ИИ","直接用自然语言描述你要的数据。AI 会自己查表、写并执行只读 SQL；不清楚时会反问你，可继续补充或修改。":"Непосредственно опишите нужные данные на естественном языке. ИИ будет искать таблицы, писать и выполнять SQL только для чтения; он спросит вас, неясно ли что-то, и вы сможете продолжить добавлять или изменять его.","例如：统计 2026 年各数据库备份失败的次数，按失败次数从高到低排序":"Например: подсчитайте количество сбоев резервного копирования для каждой базы данных в 2026 году и отсортируйте их от большего к меньшему по количеству сбоев.","发送":"Отправить","查询结果":"Результаты запроса","清理历史结果":"Очистить исторические результаты","清理插件内部历史快照，仅保留最近 10 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"Очистите внутренние исторические снимки плагина, оставив только последние 10; экспортированные файлы Excel/CSV/SQL не будут затронуты.","还没有结果。向 AI 提问并执行查询后，这里会列出可查看与导出的结果。":"Пока результатов нет. После того, как вы зададите ИИ вопрос и выполните запрос, результаты будут перечислены здесь, и их можно будет просмотреть и экспортировать.","查看":"Просмотр","导出":"Экспорт","导出 Excel、CSV、SQL 三个文件":"Экспортировать три файла Excel, CSV, SQL.","已导出":"Экспортировано","完整":"весь","不完整":"неполный","数据快照已清理；不能导出，但仍可查看当时执行的 SQL。":"Снимок данных очищен; его нельзя экспортировать, но SQL-код, выполненный в этот момент, все еще можно просмотреть.","该结果的数据快照已清理，不能再查看预览或导出；SQL 仍保留在下方。":"Снимок данных для этого результата был очищен, и его больше нельзя просмотреть в режиме предварительного просмотра или экспорта; SQL остается ниже.","本次结果不完整（达到行数或字节上限），不能导出；请缩小范围或先聚合再重试。":"Результат на этот раз неполный (достигнут верхний предел строк или байтов) и не может быть экспортирован; пожалуйста, сузьте диапазон или сначала агрегируйте его и повторите попытку.","仅预览前 20 行；导出使用完整结果。":"Предварительно просматриваются только первые 20 строк; при экспорте используются полные результаты.","上一页":"Предыдущая страница","下一页":"Следующая страница","复制其他项目的数据库连接":"Копирование подключений к базе данных из других проектов","只复制连接配置（主机、端口、账号、库名、凭据引用），不复制查询结果、会话和保存目录。":"Копируется только конфигурация подключения (хост, порт, учетная запись, имя библиотеки, ссылка на учетные данные), а результаты запросов, сеансы и каталоги сохранения не копируются.","正在读取其他项目的连接…":"Чтение связей из других проектов...","没有其他项目可复制的数据库连接。":"Нет подключений к базе данных, которые можно было бы реплицировать для других проектов.","读取失败，请重试。":"Не удалось прочитать, попробуйте еще раз.","复制":"копировать","已复制":"Скопировано","项目":"проект","还没有项目":"Пока нет проектов","选择项目":"Выберите элемент","删除项目":"Удалить проект","用于区分不同的数据库分析项目":"Используется для различения различных проектов анализа базы данных.","例如：2026 年备份分析":"Например: Анализ резервных копий за 2026 год.","可选，写一句项目说明":"Необязательно, напишите описание проекта","例如：只读连接 app_db，分析备份失败":"Например: соединение только для чтения app_db, ошибка резервного копирования анализа.","新建项目":"Новый проект","重命名":"Переименовать","项目名称":"Название проекта","项目说明":"Описание проекта","删除只移除项目记录，已生成的成果文件与证据包会保留在磁盘。":"При удалении удаляется только запись проекта, а сгенерированные файлы результатов и пакеты доказательств останутся на диске.","保存":"Сохранить","取消":"Отмена","删除":"Удалить","连接未通过测试":"Проверка соединения не удалась","询问 AI":"Спросите ИИ","已发送到 AI 会话，正在切换过去…":"Отправлено в сеанс AI, переключение туда...","密码与凭据引用只能二选一：要记住密码就清空引用名，要用已有引用就不填密码。":"Вы можете выбирать только между паролем и ссылками на учетные данные: если вы хотите запомнить пароль, очистите имя ссылки; если вы хотите использовать существующую ссылку, оставьте пароль пустым.","端口必须是 1-65535 之间的整数。":"Порт должен быть целым числом от 1 до 65535.","当前环境不支持目录选择，请手动输入本机绝对路径。":"Текущая среда не поддерживает выбор каталога. Пожалуйста, вручную введите абсолютный путь к локальному компьютеру.","数据库连接已保存":"Соединение с базой данных сохранено.","数据库连接已更新":"Соединение с базой данных обновлено.","例如 生产库 / 本地 SQLite":"Например, производственная библиотека/локальный SQLite.","只能使用字母、数字、下划线，且以字母或下划线开头；与上方密码二选一":"Можно использовать только буквы, цифры и символы подчеркивания, и они начинаются с буквы или подчеркивания; выберите один из паролей выше","未设置凭据引用":"Ссылка на учетные данные не установлена.","凭据引用已配置":"Ссылка на учетные данные настроена","左侧":"левая сторона"," 发送":"отправлять"," 正在加载新项目的数据…":"Загрузка данных для нового проекта..."," 正在读取其他项目的连接…":"Чтение связей из других проектов...","会话服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"Служба сеанса недоступна, обновите страницу и повторите попытку; если это по-прежнему не удается, перезапустите DSH.","会话发送服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"Служба отправки сеанса недоступна, обновите страницу и повторите попытку; если это по-прежнему не удается, перезапустите DSH.","会话拒绝接收本次请求。":"Сеанс отказывается принять этот запрос.","文件":"документ","服务名 / SID":"Имя службы/SID","连接已保存，但本次密码未记住；后续查询需要改用 DSH 凭据引用。":"Соединение сохранилось, но пароль на этот раз не запоминается; последующие запросы должны использовать вместо этого ссылку на учетные данные DSH.","数据库连接已保存，并已通过测试连接。":"Соединение с базой данных сохраняется, и тестовое соединение пройдено.","数据库连接已更新，并已通过测试连接。":"Соединение с базой данных было обновлено, и тестовое соединение пройдено.","已复制数据库连接":"Соединение с базой данных скопировано.","已删除连接":"Соединение удалено","已导出到":"Экспортировано в","已清理":"Очищенный","个历史快照，保留":"исторические снимки, сохранившиеся","个；导出的文件未受影响。":"; экспортированные файлы не затрагиваются.","个数据源":"источники данных","条结果":"результаты","第":"Нет.","页 · 共":"Страницы · Всего","保存目录：":"Сохранить каталог:","询问 AI 时出错":"Ошибка при опросе ИИ","确认删除项目「{name}」？项目配置会删除，历史结果文件保留在磁盘上。":"Вы уверены, что хотите удалить элемент «{name}»? Конфигурация проекта удаляется, а файлы исторических результатов остаются на диске.","确认删除项目「{name}」？{hint}":"Вы уверены, что хотите удалить элемент «{name}»? {намекать}","删除连接「{name}」（{dialect}）？只会删除 DSH 中保存的连接配置，不会删除真实数据库、SQLite 文件或历史导出文件。":"Удалить соединение \"{name}\" ({диалект})? Будет удалена только конфигурация подключения, сохраненная в DSH, а не реальная база данных, файлы SQLite или исторические файлы экспорта.","清理插件内部历史快照，仅保留最近 {keep} 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"Очистите внутренние исторические снимки плагина, оставив только самые последние {keep}; экспортированные файлы Excel/CSV/SQL не будут затронуты.","页面渲染出错":"Ошибка отрисовки страницы","插件界面遇到一个错误，数据不会被修改。可以先点重试；若重复出现，请把下面的错误信息发给 AI 排查。":"В интерфейсе плагина произошла ошибка, и данные не будут изменены. Сначала вы можете нажать «Повторить»; Если это происходит неоднократно, отправьте приведенное ниже сообщение об ошибке в компанию AI для устранения неполадок.","错误详情":"Подробности ошибки","我在使用 DSH AI 数据库助手时遇到错误，请帮我定位并给出修复步骤。\n\n项目：{project}（{id}）\n错误：{message}\n\n请先判断原因（配置、客户端、权限、网络或插件缺陷），给出可执行排查步骤；如判断是插件缺陷，请指出文件与最小修复方案。不要修改生产数据，也不要向我索取密码。":"Я столкнулся с ошибкой при использовании помощника по работе с базами данных DSH AI. Пожалуйста, помогите мне найти его и дайте мне инструкции по ремонту.\n\nПроект: {project} ({id})\nОшибка: {сообщение}\n\nСначала определите причину (конфигурация, клиент, разрешения, дефекты сети или подключаемого модуля) и предоставьте выполнимые действия по устранению неполадок; Если будет установлено, что это дефект подключаемого модуля, укажите файл и минимальный план ремонта. Не изменяйте производственные данные и не спрашивайте у меня свой пароль."},"pt":{"AI 数据库助手":"Assistente de banco de dados de IA","用自然语言查询与分析数据":"Consulte e analise dados com linguagem natural","只读连接 MySQL / PostgreSQL / SQL Server / Oracle / SQLite；AI 自己查表、写 SQL、执行并解释结果。需要导出时生成 Excel、CSV 和最终 SQL。":"Conexão somente leitura com MySQL/PostgreSQL/SQL Server/Oracle/SQLite; A IA consulta tabelas, escreve SQL, executa e interpreta os resultados por si só. Gere Excel, CSV e SQL final quando a exportação for necessária.","正在切换项目…":"Mudando de projeto…","正在切换项目":"Trocando projetos","未选择项目":"Nenhum item selecionado","工作台加载失败":"Falha no carregamento do ambiente de trabalho","重试":"Tentar novamente","本地插件服务暂时没有返回数据。已有项目不会丢失；可直接重试，仍失败时请查看宿主日志。":"O serviço de plug-in local ainda não retorna dados. Os projetos existentes não serão perdidos; você pode tentar novamente diretamente. Se ainda falhar, verifique o log do host.","正在加载新项目的数据…":"Carregando dados para novo projeto...","先建一个项目":"Crie um projeto primeiro","项目保存数据库连接、保存目录和会话历史。点上方「新建项目」开始。":"Os projetos salvam conexões de banco de dados, salvam diretórios e histórico de sessões. Clique em \"Novo Projeto\" acima para começar.","数据库连接":"Conexão de banco de dados","收起设置":"Recolher configurações","添加连接":"Adicionar conexão","复制其他项目连接":"Copiar outras conexões do projeto","刷新":"Atualizar","还没有数据库连接。点「添加连接」选择数据库类型（MySQL / PostgreSQL / SQL Server / Oracle / SQLite）。":"Ainda não há conexão com o banco de dados. Clique em “Adicionar Conexão” para selecionar o tipo de banco de dados (MySQL/PostgreSQL/SQL Server/Oracle/SQLite).","测试连接":"Testar conexão","编辑":"Editar","删除连接":"Excluir conexão","可用":"Disponível","不可用":"Não disponível","未测试":"Não testado","新建数据库连接":"Crie uma nova conexão de banco de dados","编辑数据库连接":"Editar conexão com o banco de dados","使用只读账号；密码保存在 DSH 凭据中，这里只填引用名。SQLite 以只读方式打开文件。":"Use uma conta somente leitura; a senha é salva nas credenciais do DSH, e apenas o nome de referência é preenchido aqui. SQLite abre o arquivo somente leitura.","数据库类型":"Tipo de banco de dados","连接名称":"nome da conexão","数据库文件路径":"Caminho do arquivo do banco de dados","绝对路径；只会以只读方式打开，不会创建或修改文件":"Caminho absoluto; só será aberto como somente leitura, o arquivo não será criado ou modificado","本机绝对路径（按当前操作系统填写）":"Caminho absoluto da máquina local (preencher de acordo com o sistema operacional atual)","主机":"Anfitrião","端口":"porto","只读账号":"Conta somente leitura","数据库":"banco de dados","可选；Oracle/SQL Server/PostgreSQL 的默认 schema":"Opcional; esquema padrão para Oracle/SQL Server/PostgreSQL","信任服务器证书（仅用于自签名测试环境；默认关闭）":"Certificado de servidor confiável (somente para ambientes de teste autoassinados; desativado por padrão)","密码":"Senha","仅用于本次保存，不会写入配置或日志":"Usado apenas para este salvamento, nenhuma configuração ou logs serão gravados.","可选；留空则使用凭据引用":"Opcional; deixe em branco para usar referência de credencial","凭据引用":"Referência de credencial","只能使用字母、数字、下划线，且必须以字母或下划线开头；与上方密码二选一":"Somente letras, números e sublinhados podem ser usados e devem começar com uma letra ou sublinhado; escolha uma da senha acima","记住密码（保存到 DSH 凭据）":"Lembrar senha (salvar nas credenciais DSH)","客户端可执行文件":"Executável do cliente","可选；留空则自动从系统 PATH 查找。填写本机 MySQL 客户端可执行文件的绝对路径。":"Opcional; deixe em branco para pesquisar automaticamente no PATH do sistema. Preencha o caminho absoluto para o executável do cliente MySQL nativo.","本机 MySQL 客户端可执行文件的绝对路径":"Caminho absoluto para o executável do cliente MySQL nativo","保存并测试":"Salve e teste","取消编辑":"Cancelar edição","更新并测试":"Atualizar e testar","交付设置":"Configurações de entrega","已授权目录":"Diretório autorizado","结果保存目录":"Diretório de salvamento de resultados","Excel、CSV、SQL 只会写入这里":"Excel, CSV, SQL só serão escritos aqui","选择目录":"Selecionar diretório","保存目录":"Salvar diretório","问 AI":"Pergunte à IA","直接用自然语言描述你要的数据。AI 会自己查表、写并执行只读 SQL；不清楚时会反问你，可继续补充或修改。":"Descreva diretamente os dados que você deseja em linguagem natural. A IA procurará tabelas, escreverá e executará SQL somente leitura por si só; ele perguntará se não está claro e você poderá continuar a adicioná-lo ou modificá-lo.","例如：统计 2026 年各数据库备份失败的次数，按失败次数从高到低排序":"Por exemplo: conte o número de falhas de backup para cada banco de dados em 2026 e classifique-as de maior para menor de acordo com o número de falhas.","发送":"Enviar","查询结果":"Resultados da consulta","清理历史结果":"Limpar resultados históricos","清理插件内部历史快照，仅保留最近 10 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"Limpe os snapshots históricos internos do plug-in, mantendo apenas os últimos 10; arquivos Excel/CSV/SQL exportados não serão afetados.","还没有结果。向 AI 提问并执行查询后，这里会列出可查看与导出的结果。":"Nenhum resultado ainda. Depois de fazer uma pergunta à IA e executar uma consulta, os resultados são listados aqui e podem ser visualizados e exportados.","查看":"Ver","导出":"Exportar","导出 Excel、CSV、SQL 三个文件":"Exporte três arquivos Excel, CSV, SQL","已导出":"Exportado","完整":"completo","不完整":"incompleto","数据快照已清理；不能导出，但仍可查看当时执行的 SQL。":"O instantâneo de dados foi limpo; ele não pode ser exportado, mas o SQL executado naquele momento ainda pode ser visualizado.","该结果的数据快照已清理，不能再查看预览或导出；SQL 仍保留在下方。":"O instantâneo de dados deste resultado foi limpo e não pode mais ser visualizado na visualização ou exportação; o SQL permanece abaixo.","本次结果不完整（达到行数或字节上限），不能导出；请缩小范围或先聚合再重试。":"O resultado desta vez está incompleto (o limite superior de linhas ou bytes foi atingido) e não pode ser exportado; restrinja o intervalo ou agregue-o primeiro e tente novamente.","仅预览前 20 行；导出使用完整结果。":"Somente as primeiras 20 linhas são visualizadas; a exportação usa os resultados completos.","上一页":"Página anterior","下一页":"Próxima página","复制其他项目的数据库连接":"Copiar conexões de banco de dados de outros projetos","只复制连接配置（主机、端口、账号、库名、凭据引用），不复制查询结果、会话和保存目录。":"Somente a configuração da conexão (host, porta, conta, nome da biblioteca, referência de credencial) é copiada e os resultados da consulta, sessões e diretórios de salvamento não são copiados.","正在读取其他项目的连接…":"Lendo conexões de outros projetos...","没有其他项目可复制的数据库连接。":"Não há conexões de banco de dados para replicar para outros projetos.","读取失败，请重试。":"Falha ao ler, tente novamente.","复制":"Copiar","已复制":"Copiado","项目":"Projeto","还没有项目":"Ainda não há projetos","选择项目":"Selecione o item","删除项目":"Excluir projeto","用于区分不同的数据库分析项目":"Usado para distinguir diferentes projetos de análise de banco de dados","例如：2026 年备份分析":"Por exemplo: Análise de Backup 2026","可选，写一句项目说明":"Opcional, escreva uma descrição do projeto","例如：只读连接 app_db，分析备份失败":"Por exemplo: conexão somente leitura app_db, falha de backup de análise","新建项目":"Novo projeto","重命名":"Renomear","项目名称":"Nome do projeto","项目说明":"Descrição do projeto","删除只移除项目记录，已生成的成果文件与证据包会保留在磁盘。":"A exclusão apenas remove o registro do projeto, e os arquivos de resultados e pacotes de evidências gerados permanecerão no disco.","保存":"Salvar","取消":"Cancelar","删除":"Excluir","连接未通过测试":"Falha no teste de conexão","询问 AI":"Pergunte à IA","已发送到 AI 会话，正在切换过去…":"Enviado para sessão AI, mudando para lá...","密码与凭据引用只能二选一：要记住密码就清空引用名，要用已有引用就不填密码。":"Você só pode escolher entre referências de senha e credencial: se quiser lembrar a senha, limpe o nome de referência; se quiser usar uma referência existente, deixe a senha em branco.","端口必须是 1-65535 之间的整数。":"A porta deve ser um número inteiro entre 1-65535.","当前环境不支持目录选择，请手动输入本机绝对路径。":"O ambiente atual não suporta seleção de diretório. Insira manualmente o caminho absoluto da máquina local.","数据库连接已保存":"Conexão de banco de dados salva","数据库连接已更新":"Conexão com o banco de dados atualizada","例如 生产库 / 本地 SQLite":"Por exemplo biblioteca de produção/SQLite local","只能使用字母、数字、下划线，且以字母或下划线开头；与上方密码二选一":"Apenas letras, números e sublinhados podem ser usados, e começa com uma letra ou sublinhado; escolha uma das senhas acima","未设置凭据引用":"Referência de credencial não definida","凭据引用已配置":"Referência de credenciais configurada","左侧":"lado esquerdo"," 发送":"enviar"," 正在加载新项目的数据…":"Carregando dados para novo projeto..."," 正在读取其他项目的连接…":"Lendo conexões de outros projetos...","会话服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"O serviço de sessão não está disponível, atualize a página e tente novamente; se ainda falhar, reinicie o DSH.","会话发送服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。":"O serviço de envio de sessões não está disponível, atualize a página e tente novamente; se ainda falhar, reinicie o DSH.","会话拒绝接收本次请求。":"A sessão se recusa a aceitar esta solicitação.","文件":"Arquivo","服务名 / SID":"Nome/SID do serviço","连接已保存，但本次密码未记住；后续查询需要改用 DSH 凭据引用。":"A conexão foi salva, mas a senha desta vez não foi lembrada; consultas subsequentes precisam usar referência de credencial DSH.","数据库连接已保存，并已通过测试连接。":"A conexão com o banco de dados é salva e a conexão de teste é aprovada.","数据库连接已更新，并已通过测试连接。":"A conexão com o banco de dados foi atualizada e a conexão de teste foi aprovada.","已复制数据库连接":"Conexão de banco de dados copiada","已删除连接":"Conexão excluída","已导出到":"Exportado para","已清理":"Limpo","个历史快照，保留":"instantâneos históricos, retidos","个；导出的文件未受影响。":"; os arquivos exportados não são afetados.","个数据源":"fontes de dados","条结果":"resultados","第":"Não.","页 · 共":"Páginas · Total","保存目录：":"Salvar diretório:","询问 AI 时出错":"Erro ao interrogar a IA","确认删除项目「{name}」？项目配置会删除，历史结果文件保留在磁盘上。":"Tem certeza de que deseja excluir o item \"{name}\"? A configuração do projeto é excluída e os arquivos de resultados históricos permanecem no disco.","确认删除项目「{name}」？{hint}":"Tem certeza de que deseja excluir o item \"{name}\"? {dica}","删除连接「{name}」（{dialect}）？只会删除 DSH 中保存的连接配置，不会删除真实数据库、SQLite 文件或历史导出文件。":"Excluir conexão \"{name}\" ({dialect})? Somente a configuração de conexão salva no DSH será excluída, não o banco de dados real, arquivos SQLite ou arquivos históricos de exportação.","清理插件内部历史快照，仅保留最近 {keep} 个；已导出的 Excel/CSV/SQL 文件不会受影响。":"Limpe os snapshots históricos internos do plug-in, mantendo apenas os mais recentes {keep}; arquivos Excel/CSV/SQL exportados não serão afetados.","页面渲染出错":"Erro ao renderizar a página","插件界面遇到一个错误，数据不会被修改。可以先点重试；若重复出现，请把下面的错误信息发给 AI 排查。":"A interface do plug-in encontrou um erro e os dados não serão modificados. Você pode clicar em Tentar novamente primeiro; se ocorrer repetidamente, envie a mensagem de erro abaixo para AI para solução de problemas.","错误详情":"Detalhes do erro","我在使用 DSH AI 数据库助手时遇到错误，请帮我定位并给出修复步骤。\n\n项目：{project}（{id}）\n错误：{message}\n\n请先判断原因（配置、客户端、权限、网络或插件缺陷），给出可执行排查步骤；如判断是插件缺陷，请指出文件与最小修复方案。不要修改生产数据，也不要向我索取密码。":"Encontrei um erro ao usar o assistente de banco de dados DSH AI. Por favor, ajude-me a localizá-lo e me dê as etapas de reparo.\n\nProjeto: {projeto} ({id})\nErro: {mensagem}\n\nPrimeiro determine a causa (defeitos de configuração, cliente, permissões, rede ou plug-in) e forneça etapas executáveis de solução de problemas; se for considerado um defeito de plug-in, indique o arquivo e o plano mínimo de reparo. Não modifique os dados de produção e não me peça sua senha."}};
    for (const [locale, table] of Object.entries(UI_EXTRA)) {
      UI_TEXT[locale] = Object.assign(Object.create(null), table);
    }

    /**
     * Phase-10 connection form labels for the seven additional DSH languages.
     * New hint strings that are not translated here fall back to the English
     * UI_TRANSLATIONS entry below, so no new field ever renders Chinese in a
     * non-Chinese locale.
     */
    const UI_PHASE10_KEYS = [
      '基础连接信息', '驱动与连接协议', 'SSL/TLS 连接安全', 'SSH 隧道', '更多高级设置',
      '当前连接方式', '数据库类型', '连接名称', '主机', '端口', '数据库', '只读账号', '密码',
      '驱动方式', 'TLS 模式', 'CA 证书路径', '客户端私钥路径',
      '测试连接', '保存连接', '取消编辑', '显示', '隐藏', '选择文件', '选择目录', '获取指纹',
      '连接成功', '连接失败', '未启用', '已启用', '必填', '推荐', '未确认',
    ];
    const UI_PHASE10_VALUES = {
      ja: ['基本接続情報', 'ドライバーと接続プロトコル', 'SSL/TLS 接続セキュリティ', 'SSH トンネル', '詳細設定',
        '現在の接続方式', 'データベースの種類', '接続名', 'ホスト', 'ポート', 'データベース', '読み取り専用アカウント', 'パスワード',
        'ドライバー', 'TLS モード', 'CA 証明書パス', 'クライアント秘密鍵パス',
        '接続テスト', '接続を保存', '編集をキャンセル', '表示', '非表示', 'ファイルを選択', 'ディレクトリを選択', '指紋を取得',
        '接続成功', '接続失敗', '無効', '有効', '必須', '推奨', '未確認'],
      ko: ['기본 연결 정보', '드라이버 및 연결 프로토콜', 'SSL/TLS 연결 보안', 'SSH 터널', '고급 설정',
        '현재 연결 방식', '데이터베이스 유형', '연결 이름', '호스트', '포트', '데이터베이스', '읽기 전용 계정', '비밀번호',
        '드라이버', 'TLS 모드', 'CA 인증서 경로', '클라이언트 개인 키 경로',
        '연결 테스트', '연결 저장', '편집 취소', '표시', '숨기기', '파일 선택', '디렉터리 선택', '지문 가져오기',
        '연결 성공', '연결 실패', '사용 안 함', '사용', '필수', '권장', '미확인'],
      es: ['Información básica', 'Controlador y protocolo', 'Seguridad SSL/TLS', 'Túnel SSH', 'Configuración avanzada',
        'Modo de conexión actual', 'Tipo de base de datos', 'Nombre de conexión', 'Host', 'Puerto', 'Base de datos', 'Cuenta de solo lectura', 'Contraseña',
        'Controlador', 'Modo TLS', 'Ruta del certificado CA', 'Ruta de la clave privada del cliente',
        'Probar conexión', 'Guardar conexión', 'Cancelar edición', 'Mostrar', 'Ocultar', 'Seleccionar archivo', 'Seleccionar carpeta', 'Obtener huella',
        'Conexión correcta', 'Conexión fallida', 'Desactivado', 'Activado', 'Obligatorio', 'Recomendado', 'Sin confirmar'],
      fr: ['Informations de connexion', 'Pilote et protocole', 'Sécurité SSL/TLS', 'Tunnel SSH', 'Paramètres avancés',
        'Mode de connexion actuel', 'Type de base de données', 'Nom de la connexion', 'Hôte', 'Port', 'Base de données', 'Compte en lecture seule', 'Mot de passe',
        'Pilote', 'Mode TLS', 'Chemin du certificat CA', 'Chemin de la clé privée client',
        'Tester la connexion', 'Enregistrer la connexion', 'Annuler la modification', 'Afficher', 'Masquer', 'Choisir un fichier', 'Choisir un dossier', "Obtenir l'empreinte",
        'Connexion réussie', 'Échec de la connexion', 'Désactivé', 'Activé', 'Obligatoire', 'Recommandé', 'Non confirmé'],
      de: ['Basisverbindung', 'Treiber und Protokoll', 'SSL/TLS-Sicherheit', 'SSH-Tunnel', 'Erweiterte Einstellungen',
        'Aktueller Verbindungsmodus', 'Datenbanktyp', 'Verbindungsname', 'Host', 'Port', 'Datenbank', 'Schreibgeschütztes Konto', 'Passwort',
        'Treiber', 'TLS-Modus', 'CA-Zertifikatspfad', 'Pfad zum privaten Clientschlüssel',
        'Verbindung testen', 'Verbindung speichern', 'Bearbeitung abbrechen', 'Anzeigen', 'Ausblenden', 'Datei auswählen', 'Verzeichnis auswählen', 'Fingerabdruck abrufen',
        'Verbindung erfolgreich', 'Verbindung fehlgeschlagen', 'Deaktiviert', 'Aktiviert', 'Erforderlich', 'Empfohlen', 'Unbestätigt'],
      ru: ['Основные данные', 'Драйвер и протокол', 'Безопасность SSL/TLS', 'SSH-туннель', 'Дополнительные параметры',
        'Текущий режим подключения', 'Тип базы данных', 'Имя подключения', 'Хост', 'Порт', 'База данных', 'Учётная запись только для чтения', 'Пароль',
        'Драйвер', 'Режим TLS', 'Путь к сертификату CA', 'Путь к закрытому ключу клиента',
        'Проверить подключение', 'Сохранить подключение', 'Отменить редактирование', 'Показать', 'Скрыть', 'Выбрать файл', 'Выбрать каталог', 'Получить отпечаток',
        'Подключение успешно', 'Ошибка подключения', 'Отключено', 'Включено', 'Обязательно', 'Рекомендуется', 'Не подтверждено'],
      pt: ['Conexão básica', 'Driver e protocolo', 'Segurança SSL/TLS', 'Túnel SSH', 'Configurações avançadas',
        'Modo de conexão atual', 'Tipo de banco de dados', 'Nome da conexão', 'Host', 'Porta', 'Banco de dados', 'Conta somente leitura', 'Senha',
        'Driver', 'Modo TLS', 'Caminho do certificado CA', 'Caminho da chave privada do cliente',
        'Testar conexão', 'Salvar conexão', 'Cancelar edição', 'Mostrar', 'Ocultar', 'Selecionar arquivo', 'Selecionar pasta', 'Obter impressão digital',
        'Conexão bem-sucedida', 'Falha na conexão', 'Desativado', 'Ativado', 'Obrigatório', 'Recomendado', 'Não confirmado'],
    };
    for (const [locale, values] of Object.entries(UI_PHASE10_VALUES)) {
      const table = UI_TEXT[locale] ?? (UI_TEXT[locale] = Object.create(null));
      UI_PHASE10_KEYS.forEach((key, index) => { table[key] = values[index] ?? key; });
      // No new field may regress to Chinese: untranslated hint strings use the
      // English entry from UI_TRANSLATIONS instead.
      for (const [zh, en] of UI_TRANSLATIONS) {
        if (table[zh] === undefined) table[zh] = en;
      }
    }

    /**
     * Phase-11 TLS/SSH translations for the seven additional DSH languages.
     * Every key is a Simplified-Chinese source string that tr() looks up.
     */
    const UI_PHASE11_TLS_SSH = {
      'Oracle 网络协议': {
        ja: 'Oracle ネットワークプロトコル', ko: 'Oracle 네트워크 프로토콜', es: 'Protocolo de red de Oracle', fr: 'Protocole réseau Oracle', de: 'Oracle-Netzwerkprotokoll', ru: 'Сетевой протокол Oracle', pt: 'Protocolo de rede Oracle',
      },
      'TCP / TCPS 选择只对内置驱动生效；命令行兼容模式由 SQL*Plus 自己的配置决定。': {
        ja: 'TCP / TCPS の選択は内蔵ドライバーにのみ適用されます。コマンドライン互換モードでは SQL*Plus 自身の設定に従います。', ko: 'TCP / TCPS 선택은 내장 드라이버에만 적용됩니다. 명령줄 호환 모드에서는 SQL*Plus 자체 구성이 적용됩니다.', es: 'La selección TCP/TCPS solo se aplica al controlador integrado; en el modo de compatibilidad de línea de comandos se usa la configuración de SQL*Plus.', fr: 'Le choix TCP/TCPS ne s\'applique qu\'au pilote intégré ; en mode de compatibilité ligne de commande, c\'est la configuration de SQL*Plus qui s\'applique.', de: 'Die Auswahl TCP/TCPS gilt nur für den integrierten Treiber; im CLI-Kompatibilitätsmodus gilt die eigene Konfiguration von SQL*Plus.', ru: 'Выбор TCP/TCPS действует только для встроенного драйвера; в режиме совместимости командной строки используется собственная конфигурация SQL*Plus.', pt: 'A escolha TCP/TCPS aplica-se apenas ao driver integrado; no modo de compatibilidade de linha de comando, vale a configuração do próprio SQL*Plus.',
      },
      'TCPS 常用端口为 2484；当前端口仍为 1521。': {
        ja: 'TCPS の一般的なポートは 2484 です。現在のポートは 1521 のままです。', ko: 'TCPS의 일반적인 포트는 2484입니다. 현재 포트는 여전히 1521입니다.', es: 'El puerto habitual para TCPS es 2484; el puerto actual sigue siendo 1521.', fr: 'Le port habituel pour TCPS est 2484 ; le port actuel reste 1521.', de: 'TCPS verwendet üblicherweise Port 2484; der aktuelle Port ist weiterhin 1521.', ru: 'Для TCPS обычно используется порт 2484; текущий порт по-прежнему 1521.', pt: 'A porta usual para TCPS é 2484; a porta atual continua 1521.',
      },
      '切换到 2484': {
        ja: '2484 に切り替え', ko: '2484로 전환', es: 'Cambiar a 2484', fr: 'Passer à 2484', de: 'Zu 2484 wechseln', ru: 'Переключиться на 2484', pt: 'Mudar para 2484',
      },
      '普通 TCP（不加密）': {
        ja: '通常の TCP（暗号化なし）', ko: '일반 TCP(암호화 없음)', es: 'TCP simple (sin cifrado)', fr: 'TCP simple (sans chiffrement)', de: 'Einfaches TCP (unverschlüsselt)', ru: 'Обычный TCP (без шифрования)', pt: 'TCP simples (sem criptografia)',
      },
      'TCPS 仅加密（不验证服务端 DN）': {
        ja: 'TCPS のみ暗号化（サーバー DN を検証しない）', ko: 'TCPS 암호화만(서버 DN 미검증)', es: 'Solo cifrado TCPS (sin verificar el DN del servidor)', fr: 'Chiffrement TCPS uniquement (sans vérification du DN serveur)', de: 'Nur TCPS-Verschlüsselung (ohne Server-DN-Prüfung)', ru: 'Только шифрование TCPS (без проверки DN сервера)', pt: 'Apenas criptografia TCPS (sem verificação do DN do servidor)',
      },
      'TCPS + 验证服务端 DN（推荐）': {
        ja: 'TCPS + サーバー DN 検証（推奨）', ko: 'TCPS + 서버 DN 검증(권장)', es: 'TCPS + verificación del DN del servidor (recomendado)', fr: 'TCPS + vérification du DN serveur (recommandé)', de: 'TCPS + Server-DN-Prüfung (empfohlen)', ru: 'TCPS + проверка DN сервера (рекомендуется)', pt: 'TCPS + verificação do DN do servidor (recomendado)',
      },
      '传输协议：': {
        ja: '転送プロトコル：', ko: '전송 프로토콜: ', es: 'Protocolo de transporte: ', fr: 'Protocole de transport : ', de: 'Transportprotokoll: ', ru: 'Протокол транспорта: ', pt: 'Protocolo de transporte: ',
      },
      '命令行兼容模式不接管证书；TLS 配置会保留，切回内置驱动后继续生效。': {
        ja: 'コマンドライン互換モードでは証明書を管理しません。TLS 設定は保持され、内蔵ドライバーに戻すと再び有効になります。', ko: '명령줄 호환 모드에서는 인증서를 관리하지 않습니다. TLS 설정은 유지되며 내장 드라이버로 전환하면 다시 적용됩니다.', es: 'El modo de compatibilidad de línea de comandos no gestiona certificados; la configuración TLS se conserva y vuelve a aplicarse al cambiar al controlador integrado.', fr: 'Le mode de compatibilité ligne de commande ne gère pas les certificats ; la configuration TLS est conservée et s\'applique de nouveau après le retour au pilote intégré.', de: 'Der CLI-Kompatibilitätsmodus verwaltet keine Zertifikate; die TLS-Konfiguration bleibt erhalten und gilt wieder, sobald Sie zum integrierten Treiber zurückkehren.', ru: 'Режим совместимости командной строки не управляет сертификатами; конфигурация TLS сохраняется и снова применяется после возврата к встроенному драйверу.', pt: 'O modo de compatibilidade de linha de comando não gerencia certificados; a configuração TLS é mantida e volta a valer ao retornar ao driver integrado.',
      },
      'Oracle Wallet 目录': {
        ja: 'Oracle Wallet ディレクトリ', ko: 'Oracle Wallet 디렉터리', es: 'Directorio de Oracle Wallet', fr: 'Répertoire Oracle Wallet', de: 'Oracle-Wallet-Verzeichnis', ru: 'Каталог Oracle Wallet', pt: 'Diretório do Oracle Wallet',
      },
      '本机 Wallet 目录绝对路径或 SYSTEM': {
        ja: 'ローカル Wallet ディレクトリの絶対パスまたは SYSTEM', ko: '로컬 Wallet 디렉터리의 절대 경로 또는 SYSTEM', es: 'Ruta absoluta del directorio Wallet local o SYSTEM', fr: 'Chemin absolu du répertoire Wallet local ou SYSTEM', de: 'Absoluter Pfad zum lokalen Wallet-Verzeichnis oder SYSTEM', ru: 'Абсолютный путь к локальному каталогу Wallet или SYSTEM', pt: 'Caminho absoluto do diretório Wallet local ou SYSTEM',
      },
      '使用系统信任根（SYSTEM）': {
        ja: 'システムの信頼ストアを使用（SYSTEM）', ko: '시스템 신뢰 저장소 사용(SYSTEM)', es: 'Usar el almacén de confianza del sistema (SYSTEM)', fr: 'Utiliser le magasin de confiance du système (SYSTEM)', de: 'Systemvertrauensspeicher verwenden (SYSTEM)', ru: 'Использовать системное хранилище доверия (SYSTEM)', pt: 'Usar o repositório de confiança do sistema (SYSTEM)',
      },
      '可选；Thin PEM Wallet 目录，或填 SYSTEM 使用操作系统信任根。SYSTEM 适合公共 CA；私有 CA 请填 Wallet 目录。不会读取/记录 Wallet 内容。': {
        ja: '任意。Thin PEM Wallet ディレクトリ、または OS の信頼ストアを使う場合は SYSTEM と入力します。SYSTEM は公共 CA 向けです。プライベート CA の場合は Wallet ディレクトリを指定してください。Wallet の内容は読み取りも記録もされません。', ko: '선택 사항입니다. Thin PEM Wallet 디렉터리를 입력하거나, 운영 체제 신뢰 저장소를 사용하려면 SYSTEM을 입력합니다. SYSTEM은 공용 CA에 적합하며, 사설 CA는 Wallet 디렉터리를 입력해야 합니다. Wallet 내용은 읽거나 기록하지 않습니다.', es: 'Opcional; directorio Thin PEM Wallet, o SYSTEM para usar el almacén de confianza del sistema operativo. SYSTEM es adecuado para CA públicas; para CA privadas, indique el directorio Wallet. Nunca se lee ni se registra el contenido del Wallet.', fr: 'Facultatif ; répertoire Thin PEM Wallet, ou SYSTEM pour utiliser le magasin de confiance du système d\'exploitation. SYSTEM convient aux CA publiques ; pour une CA privée, indiquez le répertoire Wallet. Le contenu du Wallet n\'est jamais lu ni journalisé.', de: 'Optional; Thin-PEM-Wallet-Verzeichnis oder SYSTEM, um den Vertrauensspeicher des Betriebssystems zu verwenden. SYSTEM eignet sich für öffentliche CAs; für private CAs das Wallet-Verzeichnis angeben. Wallet-Inhalte werden weder gelesen noch protokolliert.', ru: 'Необязательно; каталог Thin PEM Wallet или SYSTEM для использования системного хранилища доверия. SYSTEM подходит для публичных CA; для частных CA укажите каталог Wallet. Содержимое Wallet не читается и не записывается в журнал.', pt: 'Opcional; diretório Thin PEM Wallet, ou SYSTEM para usar o repositório de confiança do sistema operacional. SYSTEM é adequado para CAs públicas; para CAs privadas, informe o diretório Wallet. O conteúdo do Wallet nunca é lido nem registrado.',
      },
      'Oracle 服务端证书 DN': {
        ja: 'Oracle サーバー証明書 DN', ko: 'Oracle 서버 인증서 DN', es: 'DN del certificado del servidor Oracle', fr: 'DN du certificat serveur Oracle', de: 'DN des Oracle-Serverzertifikats', ru: 'DN сертификата сервера Oracle', pt: 'DN do certificado do servidor Oracle',
      },
      '服务端 DN 必须与服务器证书完全一致；不会记录证书内容。': {
        ja: 'サーバーの DN はサーバー証明書と完全に一致する必要があります。証明書の内容は記録されません。', ko: '서버 DN은 서버 인증서와 정확히 일치해야 합니다. 인증서 내용은 기록되지 않습니다.', es: 'El DN del servidor debe coincidir exactamente con el certificado del servidor; el contenido del certificado nunca se registra.', fr: 'Le DN serveur doit correspondre exactement au certificat du serveur ; le contenu du certificat n\'est jamais journalisé.', de: 'Der Server-DN muss genau dem Serverzertifikat entsprechen; Zertifikatsinhalte werden nicht protokolliert.', ru: 'DN сервера должен точно совпадать с сертификатом сервера; содержимое сертификата не записывается в журнал.', pt: 'O DN do servidor deve coincidir exatamente com o certificado do servidor; o conteúdo do certificado nunca é registrado.',
      },
      '加密并验证 CA 证书链与服务器主机名（推荐）。自签名服务器请提供 CA 证书。': {
        ja: '暗号化して CA 証明書チェーンとサーバーのホスト名を検証します（推奨）。自己署名サーバーの場合は CA 証明書を指定してください。', ko: '암호화하고 CA 인증서 체인과 서버 호스트 이름을 검증합니다(권장). 자체 서명 서버는 CA 인증서를 제공해야 합니다.', es: 'Cifra y verifica la cadena de CA y el nombre de host del servidor (recomendado). Para servidores con certificado autofirmado, proporcione el certificado CA.', fr: 'Chiffre et vérifie la chaîne de CA ainsi que le nom d\'hôte du serveur (recommandé). Pour un serveur auto-signé, fournissez le certificat CA.', de: 'Verschlüsselt und prüft CA-Zertifikatskette sowie Server-Hostname (empfohlen). Bei selbstsignierten Servern bitte das CA-Zertifikat angeben.', ru: 'Шифрование с проверкой цепочки CA и имени хоста сервера (рекомендуется). Для самоподписанного сервера укажите сертификат CA.', pt: 'Criptografa e verifica a cadeia de CA e o nome do host do servidor (recomendado). Para servidores com certificado autoassinado, forneça o certificado CA.',
      },
      'TLS 加密，并验证证书链与主机名（推荐）。请使用与证书主机名一致的主机地址。': {
        ja: 'TLS で暗号化し、証明書チェーンとホスト名を検証します（推奨）。証明書のホスト名と一致するホストアドレスを使用してください。', ko: 'TLS로 암호화하고 인증서 체인과 호스트 이름을 검증합니다(권장). 인증서 호스트 이름과 일치하는 호스트 주소를 사용하세요.', es: 'Cifrado TLS con verificación de la cadena de certificados y del nombre de host (recomendado). Use una dirección de host que coincida con el nombre del certificado.', fr: 'Chiffrement TLS avec vérification de la chaîne de certificats et du nom d\'hôte (recommandé). Utilisez une adresse d\'hôte correspondant au nom du certificat.', de: 'TLS-Verschlüsselung mit Prüfung der Zertifikatskette und des Hostnamens (empfohlen). Verwenden Sie eine Hostadresse, die zum Zertifikatsnamen passt.', ru: 'Шифрование TLS с проверкой цепочки сертификатов и имени хоста (рекомендуется). Используйте адрес хоста, совпадающий с именем в сертификате.', pt: 'Criptografia TLS com verificação da cadeia de certificados e do nome do host (recomendado). Use um endereço de host compatível com o nome do certificado.',
      },
      'TLS 加密并验证证书链，但不校验证书主机名；仅在明确接受该风险时使用。': {
        ja: 'TLS で暗号化して証明書チェーンを検証しますが、証明書のホスト名は検証しません。このリスクを明確に受け入れる場合にのみ使用してください。', ko: 'TLS로 암호화하고 인증서 체인을 검증하지만 인증서 호스트 이름은 확인하지 않습니다. 이 위험을 명확히 수용할 때만 사용하세요.', es: 'Cifrado TLS con verificación de la cadena de certificados, pero sin comprobar el nombre del certificado; úselo solo si acepta ese riesgo.', fr: 'Chiffrement TLS avec vérification de la chaîne de certificats, mais sans contrôle du nom d\'hôte du certificat ; à utiliser uniquement si vous acceptez ce risque.', de: 'TLS-Verschlüsselung mit Prüfung der Zertifikatskette, aber ohne Hostnamenprüfung; nur verwenden, wenn Sie dieses Risiko bewusst akzeptieren.', ru: 'Шифрование TLS с проверкой цепочки сертификатов, но без проверки имени хоста; используйте только при явном принятии этого риска.', pt: 'Criptografia TLS com verificação da cadeia de certificados, mas sem validar o nome do host do certificado; use apenas se aceitar esse risco.',
      },
      'TLS 加密，但不验证服务端证书；无法防止服务器冒充，不推荐用于不可信网络。': {
        ja: 'TLS で暗号化しますが、サーバー証明書を検証しません。サーバーなりすましを防げないため、信頼できないネットワークでは推奨しません。', ko: 'TLS로 암호화하지만 서버 인증서를 검증하지 않습니다. 서버 위장을 막을 수 없으므로 신뢰할 수 없는 네트워크에서는 권장하지 않습니다.', es: 'Cifrado TLS sin verificar el certificado del servidor; no impide la suplantación del servidor y no se recomienda en redes no confiables.', fr: 'Chiffrement TLS sans vérification du certificat serveur ; cela n\'empêche pas l\'usurpation du serveur et n\'est pas recommandé sur les réseaux non fiables.', de: 'TLS-Verschlüsselung ohne Prüfung des Serverzertifikats; sie verhindert keine Server-Imitation und ist in nicht vertrauenswürdigen Netzen nicht zu empfehlen.', ru: 'Шифрование TLS без проверки сертификата сервера; это не защищает от подмены сервера и не рекомендуется в недоверенных сетях.', pt: 'Criptografia TLS sem verificar o certificado do servidor; não impede a falsificação do servidor e não é recomendado em redes não confiáveis.',
      },
      '不使用 TLS；仅在明确信任网络路径时选择。': {
        ja: 'TLS を使用しません。ネットワーク経路を明確に信頼できる場合にのみ選択してください。', ko: 'TLS를 사용하지 않습니다. 네트워크 경로를 명확히 신뢰할 때만 선택하세요.', es: 'Sin TLS; elíjalo solo cuando confíe explícitamente en la ruta de red.', fr: 'Pas de TLS ; ne choisissez cette option que si vous faites explicitement confiance au chemin réseau.', de: 'Kein TLS; nur wählen, wenn der Netzwerkpfad ausdrücklich vertrauenswürdig ist.', ru: 'Без TLS; выбирайте только при явном доверии к сетевому пути.', pt: 'Sem TLS; escolha apenas quando confiar explicitamente no caminho de rede.',
      },
      '禁用 TLS': {
        ja: 'TLS を無効にする', ko: 'TLS 비활성화', es: 'Desactivar TLS', fr: 'Désactiver TLS', de: 'TLS deaktivieren', ru: 'Отключить TLS', pt: 'Desativar TLS',
      },
      '仅加密（不验证服务端证书）': {
        ja: '暗号化のみ（サーバー証明書を検証しない）', ko: '암호화만(서버 인증서 미검증)', es: 'Solo cifrado (sin verificar el certificado del servidor)', fr: 'Chiffrement uniquement (certificat serveur non vérifié)', de: 'Nur verschlüsselt (Serverzertifikat nicht geprüft)', ru: 'Только шифрование (сертификат сервера не проверяется)', pt: 'Apenas criptografia (certificado do servidor não verificado)',
      },
      '验证 CA 证书链（不校验主机名）': {
        ja: 'CA 証明書チェーンを検証（ホスト名は検証しない）', ko: 'CA 인증서 체인 검증(호스트 이름 미확인)', es: 'Verificar la cadena de CA (sin comprobar el nombre de host)', fr: 'Vérifier la chaîne de CA (nom d\'hôte non contrôlé)', de: 'CA-Zertifikatskette prüfen (Hostname nicht geprüft)', ru: 'Проверять цепочку CA (без проверки имени хоста)', pt: 'Verificar a cadeia de CA (sem verificar o nome do host)',
      },
      '验证 CA 证书链（不验证主机名）': {
        ja: 'CA 証明書チェーンを検証（ホスト名を検証しない）', ko: 'CA 인증서 체인 검증(호스트 이름 미검증)', es: 'Verificar la cadena de CA (nombre de host no verificado)', fr: 'Vérifier la chaîne de CA (nom d\'hôte non vérifié)', de: 'CA-Zertifikatskette prüfen (Hostname nicht verifiziert)', ru: 'Проверять цепочку CA (имя хоста не проверяется)', pt: 'Verificar a cadeia de CA (nome do host não verificado)',
      },
      '验证 CA 与主机名（推荐）': {
        ja: 'CA とホスト名を検証（推奨）', ko: 'CA 및 호스트 이름 검증(권장)', es: 'Verificar CA y nombre de host (recomendado)', fr: 'Vérifier la CA et le nom d\'hôte (recommandé)', de: 'CA und Hostname prüfen (empfohlen)', ru: 'Проверять CA и имя хоста (рекомендуется)', pt: 'Verificar CA e nome do host (recomendado)',
      },
      '验证 CA 与服务器身份（推荐）': {
        ja: 'CA とサーバー身元を検証（推奨）', ko: 'CA 및 서버 ID 검증(권장)', es: 'Verificar CA e identidad del servidor (recomendado)', fr: 'Vérifier la CA et l\'identité du serveur (recommandé)', de: 'CA und Serveridentität prüfen (empfohlen)', ru: 'Проверять CA и подлинность сервера (рекомендуется)', pt: 'Verificar CA e identidade do servidor (recomendado)',
      },
      '禁用 TLS（不加密会话）': {
        ja: 'TLS を無効化（セッションを暗号化しない）', ko: 'TLS 비활성화(세션 암호화 안 함)', es: 'Desactivar TLS (sesión sin cifrado)', fr: 'Désactiver TLS (session non chiffrée)', de: 'TLS deaktivieren (unverschlüsselte Sitzung)', ru: 'Отключить TLS (сеанс без шифрования)', pt: 'Desativar TLS (sessão sem criptografia)',
      },
      '当前驱动不支持': {
        ja: '現在のドライバーでは未対応', ko: '현재 드라이버에서 지원하지 않음', es: 'No compatible con el controlador actual', fr: 'Non pris en charge par le pilote actuel', de: 'Vom aktuellen Treiber nicht unterstützt', ru: 'Не поддерживается текущим драйвером', pt: 'Não suportado pelo driver atual',
      },
      'TLS 服务器名称': {
        ja: 'TLS サーバー名', ko: 'TLS 서버 이름', es: 'Nombre del servidor TLS', fr: 'Nom du serveur TLS', de: 'TLS-Servername', ru: 'Имя сервера TLS', pt: 'Nome do servidor TLS',
      },
      'SQL Server 服务器名称（serverName）': {
        ja: 'SQL Server サーバー名（serverName）', ko: 'SQL Server 서버 이름(serverName)', es: 'Nombre del servidor SQL Server (serverName)', fr: 'Nom du serveur SQL Server (serverName)', de: 'SQL Server-Servername (serverName)', ru: 'Имя сервера SQL Server (serverName)', pt: 'Nome do servidor SQL Server (serverName)',
      },
      '可选；证书与连接主机不一致时使用（例如经 SSH 隧道或负载均衡）。': {
        ja: '任意。証明書と接続先ホストが一致しない場合に使用します（SSH トンネルやロードバランサー経由など）。', ko: '선택 사항입니다. 인증서와 연결 호스트가 다를 때 사용합니다(SSH 터널 또는 로드 밸런서 경유 등).', es: 'Opcional; úselo cuando el certificado no coincida con el host de conexión (por ejemplo, a través de un túnel SSH o un balanceador de carga).', fr: 'Facultatif ; à utiliser lorsque le certificat ne correspond pas à l\'hôte de connexion (par exemple via un tunnel SSH ou un répartiteur de charge).', de: 'Optional; verwenden, wenn das Zertifikat nicht zum Verbindungshost passt (z. B. über einen SSH-Tunnel oder Load Balancer).', ru: 'Необязательно; используется, если сертификат не совпадает с хостом подключения (например, через SSH-туннель или балансировщик нагрузки).', pt: 'Opcional; use quando o certificado não corresponder ao host de conexão (por exemplo, via túnel SSH ou balanceador de carga).',
      },
      '可选；留空使用系统信任根。仅读取文件，不记录证书内容。': {
        ja: '任意。空欄の場合はシステムの信頼ストアを使用します。ファイルは読み取るだけで、証明書の内容は記録されません。', ko: '선택 사항입니다. 비워 두면 시스템 신뢰 저장소를 사용합니다. 파일만 읽으며 인증서 내용은 기록하지 않습니다.', es: 'Opcional; si se deja vacío, se usa el almacén de confianza del sistema. El archivo solo se lee; su contenido nunca se registra.', fr: 'Facultatif ; laissez vide pour utiliser le magasin de confiance du système. Le fichier est seulement lu et son contenu n\'est jamais journalisé.', de: 'Optional; leer lassen, um den Systemvertrauensspeicher zu verwenden. Die Datei wird nur gelesen; ihr Inhalt wird nicht protokolliert.', ru: 'Необязательно; если оставить пустым, используется системное хранилище доверия. Файл только читается, содержимое не записывается в журнал.', pt: 'Opcional; deixe vazio para usar o repositório de confiança do sistema. O arquivo é apenas lido e seu conteúdo nunca é registrado.',
      },
      '本机 CA 证书绝对路径': {
        ja: 'ローカル CA 証明書の絶対パス', ko: '로컬 CA 인증서의 절대 경로', es: 'Ruta absoluta del certificado CA local', fr: 'Chemin absolu du certificat CA local', de: 'Absoluter Pfad zum lokalen CA-Zertifikat', ru: 'Абсолютный путь к локальному сертификату CA', pt: 'Caminho absoluto do certificado CA local',
      },
      '客户端证书路径': {
        ja: 'クライアント証明書パス', ko: '클라이언트 인증서 경로', es: 'Ruta del certificado de cliente', fr: 'Chemin du certificat client', de: 'Client-Zertifikatspfad', ru: 'Путь к сертификату клиента', pt: 'Caminho do certificado do cliente',
      },
      '可选；与私钥成对提供': {
        ja: '任意。秘密鍵とペアで指定してください', ko: '선택 사항입니다. 개인 키와 함께 제공하세요', es: 'Opcional; proporciónelo junto con la clave privada', fr: 'Facultatif ; à fournir avec la clé privée', de: 'Optional; zusammen mit dem privaten Schlüssel angeben', ru: 'Необязательно; указывайте вместе с закрытым ключом', pt: 'Opcional; informe junto com a chave privada',
      },
      '本机客户端证书绝对路径': {
        ja: 'ローカルクライアント証明書の絶対パス', ko: '로컬 클라이언트 인증서의 절대 경로', es: 'Ruta absoluta del certificado de cliente local', fr: 'Chemin absolu du certificat client local', de: 'Absoluter Pfad zum lokalen Client-Zertifikat', ru: 'Абсолютный путь к локальному сертификату клиента', pt: 'Caminho absoluto do certificado do cliente local',
      },
      '可选；与客户端证书成对提供；私钥内容不会写入日志': {
        ja: '任意。クライアント証明書とペアで指定してください。秘密鍵の内容はログに書き込まれません', ko: '선택 사항입니다. 클라이언트 인증서와 함께 제공하세요. 개인 키 내용은 로그에 기록되지 않습니다', es: 'Opcional; proporciónelo junto con el certificado de cliente; el contenido de la clave privada nunca se escribe en los registros', fr: 'Facultatif ; à fournir avec le certificat client ; le contenu de la clé privée n\'est jamais écrit dans les journaux', de: 'Optional; zusammen mit dem Client-Zertifikat angeben; der Inhalt des privaten Schlüssels wird nie protokolliert', ru: 'Необязательно; указывайте вместе с сертификатом клиента; содержимое закрытого ключа не попадает в журнал', pt: 'Opcional; informe junto com o certificado do cliente; o conteúdo da chave privada nunca é gravado nos logs',
      },
      '本机客户端私钥绝对路径': {
        ja: 'ローカルクライアント秘密鍵の絶対パス', ko: '로컬 클라이언트 개인 키의 절대 경로', es: 'Ruta absoluta de la clave privada del cliente local', fr: 'Chemin absolu de la clé privée client locale', de: 'Absoluter Pfad zum lokalen privaten Clientschlüssel', ru: 'Абсолютный путь к локальному закрытому ключу клиента', pt: 'Caminho absoluto da chave privada do cliente local',
      },
      '私钥口令': {
        ja: '秘密鍵のパスフレーズ', ko: '개인 키 암호', es: 'Frase de contraseña de la clave privada', fr: 'Phrase secrète de la clé privée', de: 'Passphrase des privaten Schlüssels', ru: 'Парольная фраза закрытого ключа', pt: 'Frase secreta da chave privada',
      },
      '留空表示私钥无口令': {
        ja: '空欄の場合は秘密鍵にパスフレーズなし', ko: '비워 두면 개인 키에 암호가 없음을 의미합니다', es: 'Déjelo vacío si la clave no tiene frase de contraseña', fr: 'Laissez vide si la clé n\'a pas de phrase secrète', de: 'Leer lassen, wenn der Schlüssel keine Passphrase hat', ru: 'Оставьте пустым, если у ключа нет парольной фразы', pt: 'Deixe vazio se a chave não tiver frase secreta',
      },
      '仅用于本次「测试连接」，不会写入连接配置；长期使用请填写「私钥口令凭据引用」。': {
        ja: '今回の「接続テスト」にのみ使用され、接続設定には書き込まれません。継続して使用する場合は「秘密鍵パスフレーズの資格情報参照」を入力してください。', ko: '이번 「연결 테스트」에만 사용되며 연결 구성에 기록되지 않습니다. 계속 사용하려면 「개인 키 암호 자격 증명 참조」를 입력하세요.', es: 'Solo se usa para «Probar conexión» y no se guarda en la configuración; para uso permanente, rellene «Referencia de credencial de la frase de contraseña».', fr: 'Utilisée uniquement pour « Tester la connexion » et jamais enregistrée dans la configuration ; pour un usage durable, renseignez « Référence d\'identifiant de la phrase secrète ».', de: 'Wird nur für „Verbindung testen“ verwendet und nicht in der Verbindung gespeichert; für die dauerhafte Nutzung bitte „Anmeldedaten-Referenz für die Schlüssel-Passphrase“ ausfüllen.', ru: 'Используется только для «Проверить подключение» и не сохраняется в конфигурации; для постоянного использования укажите «Ссылку на учётные данные парольной фразы».', pt: 'Usada apenas em «Testar conexão» e não gravada na configuração; para uso permanente, preencha «Referência de credencial da frase secreta».',
      },
      '私钥口令凭据引用': {
        ja: '秘密鍵パスフレーズの資格情報参照', ko: '개인 키 암호 자격 증명 참조', es: 'Referencia de credencial de la frase de contraseña', fr: 'Référence d\'identifiant de la phrase secrète', de: 'Anmeldedaten-Referenz für die Schlüssel-Passphrase', ru: 'Ссылка на учётные данные парольной фразы', pt: 'Referência de credencial da frase secreta',
      },
      '本机私钥口令凭据引用（字母、数字、下划线）': {
        ja: 'ローカル秘密鍵パスフレーズの資格情報参照（英字、数字、アンダースコア）', ko: '로컬 개인 키 암호 자격 증명 참조(영문, 숫자, 밑줄)', es: 'Referencia de credencial de la frase de contraseña local (letras, dígitos, guiones bajos)', fr: 'Référence d\'identifiant de la phrase secrète locale (lettres, chiffres, tirets bas)', de: 'Lokale Anmeldedaten-Referenz für die Schlüssel-Passphrase (Buchstaben, Ziffern, Unterstriche)', ru: 'Ссылка на локальные учётные данные парольной фразы (буквы, цифры, подчёркивания)', pt: 'Referência de credencial local da frase secreta (letras, dígitos, sublinhados)',
      },
      '可选；私钥口令已保存时为 DSH 凭据引用；与私钥路径成对使用。': {
        ja: '任意。秘密鍵のパスフレーズを保存済みの場合は DSH の資格情報参照を指定します。秘密鍵パスとペアで使用します。', ko: '선택 사항입니다. 개인 키 암호가 저장된 경우 DSH 자격 증명 참조를 지정합니다. 개인 키 경로와 함께 사용합니다.', es: 'Opcional; si la frase de contraseña de la clave ya está guardada, es la referencia de credencial de DSH; se usa junto con la ruta de la clave privada.', fr: 'Facultatif ; si la phrase secrète de la clé est déjà enregistrée, il s\'agit de la référence d\'identifiant DSH ; à utiliser avec le chemin de la clé privée.', de: 'Optional; wenn die Schlüssel-Passphrase gespeichert ist, die DSH-Anmeldedaten-Referenz; zusammen mit dem Pfad zum privaten Schlüssel verwenden.', ru: 'Необязательно; если парольная фраза ключа уже сохранена, это ссылка на учётные данные DSH; используется вместе с путём к закрытому ключу.', pt: 'Opcional; se a frase secreta da chave já estiver salva, é a referência de credencial do DSH; use junto com o caminho da chave privada.',
      },
      '信任服务器证书（仅命令行兼容模式；用于自签名测试环境）': {
        ja: 'サーバー証明書を信頼する（コマンドライン互換モードのみ。自己署名テスト環境向け）', ko: '서버 인증서 신뢰(명령줄 호환 모드 전용, 자체 서명 테스트 환경용)', es: 'Confiar en el certificado del servidor (solo modo de compatibilidad de línea de comandos; para entornos de prueba con certificado autofirmado)', fr: 'Faire confiance au certificat du serveur (mode de compatibilité ligne de commande uniquement ; pour les environnements de test auto-signés)', de: 'Serverzertifikat vertrauen (nur CLI-Kompatibilitätsmodus; für selbstsignierte Testumgebungen)', ru: 'Доверять сертификату сервера (только режим совместимости командной строки; для самоподписанных тестовых сред)', pt: 'Confiar no certificado do servidor (somente modo de compatibilidade de linha de comando; para ambientes de teste autoassinados)',
      },
      '未启用 · 明文连接': {
        ja: '無効 · 平文接続', ko: '사용 안 함 · 평문 연결', es: 'Desactivado · conexión sin cifrar', fr: 'Désactivé · connexion en clair', de: 'Deaktiviert · unverschlüsselte Verbindung', ru: 'Отключено · подключение без шифрования', pt: 'Desativado · conexão sem criptografia',
      },
      '已启用 · 验证服务器证书': {
        ja: '有効 · サーバー証明書を検証', ko: '사용 · 서버 인증서 검증', es: 'Activado · certificado del servidor verificado', fr: 'Activé · certificat serveur vérifié', de: 'Aktiviert · Serverzertifikat geprüft', ru: 'Включено · сертификат сервера проверен', pt: 'Ativado · certificado do servidor verificado',
      },
      '已启用 · 验证 CA 证书': {
        ja: '有効 · CA 証明書を検証', ko: '사용 · CA 인증서 검증', es: 'Activado · certificado CA verificado', fr: 'Activé · certificat CA vérifié', de: 'Aktiviert · CA-Zertifikat geprüft', ru: 'Включено · сертификат CA проверен', pt: 'Ativado · certificado CA verificado',
      },
      '已加密 · 未验证服务器身份': {
        ja: '暗号化済み · サーバー身元は未検証', ko: '암호화됨 · 서버 ID 미검증', es: 'Cifrado · identidad del servidor sin verificar', fr: 'Chiffré · identité du serveur non vérifiée', de: 'Verschlüsselt · Serveridentität nicht geprüft', ru: 'Зашифровано · подлинность сервера не проверена', pt: 'Criptografado · identidade do servidor não verificada',
      },
      '不接管（CLI）': {
        ja: '管理対象外（CLI）', ko: '관리 안 함(CLI)', es: 'No gestionado (CLI)', fr: 'Non géré (CLI)', de: 'Nicht verwaltet (CLI)', ru: 'Не управляется (CLI)', pt: 'Não gerenciado (CLI)',
      },
      '使用 SSH 隧道（内置 ssh2；SSH 账号与数据库账号分开保存）': {
        ja: 'SSH トンネルを使用（内蔵 ssh2。SSH アカウントとデータベースアカウントは別々に保存）', ko: 'SSH 터널 사용(내장 ssh2, SSH 계정과 데이터베이스 계정은 별도로 저장)', es: 'Usar túnel SSH (ssh2 integrado; la cuenta SSH se guarda por separado de la cuenta de base de datos)', fr: 'Utiliser un tunnel SSH (ssh2 intégré ; le compte SSH est enregistré séparément du compte de base de données)', de: 'SSH-Tunnel verwenden (integriertes ssh2; das SSH-Konto wird getrennt vom Datenbankkonto gespeichert)', ru: 'Использовать SSH-туннель (встроенный ssh2; учётная запись SSH хранится отдельно от учётной записи базы данных)', pt: 'Usar túnel SSH (ssh2 integrado; a conta SSH é armazenada separadamente da conta do banco de dados)',
      },
      'SSH 主机': {
        ja: 'SSH ホスト', ko: 'SSH 호스트', es: 'Host SSH', fr: 'Hôte SSH', de: 'SSH-Host', ru: 'Хост SSH', pt: 'Host SSH',
      },
      '跳板机地址': {
        ja: '踏み台ホストのアドレス', ko: '점프 호스트 주소', es: 'Dirección del host de salto', fr: 'Adresse de l\'hôte intermédiaire', de: 'Adresse des Jump-Hosts', ru: 'Адрес промежуточного хоста', pt: 'Endereço do host de salto',
      },
      'SSH 端口': {
        ja: 'SSH ポート', ko: 'SSH 포트', es: 'Puerto SSH', fr: 'Port SSH', de: 'SSH-Port', ru: 'Порт SSH', pt: 'Porta SSH',
      },
      'SSH 用户名': {
        ja: 'SSH ユーザー名', ko: 'SSH 사용자 이름', es: 'Nombre de usuario SSH', fr: 'Nom d\'utilisateur SSH', de: 'SSH-Benutzername', ru: 'Имя пользователя SSH', pt: 'Nome de usuário SSH',
      },
      'SSH 认证方式': {
        ja: 'SSH 認証方式', ko: 'SSH 인증 방식', es: 'Autenticación SSH', fr: 'Authentification SSH', de: 'SSH-Authentifizierung', ru: 'Аутентификация SSH', pt: 'Autenticação SSH',
      },
      '密码认证': {
        ja: 'パスワード認証', ko: '비밀번호 인증', es: 'Autenticación por contraseña', fr: 'Authentification par mot de passe', de: 'Passwortauthentifizierung', ru: 'Аутентификация по паролю', pt: 'Autenticação por senha',
      },
      '私钥认证': {
        ja: '秘密鍵認証', ko: '개인 키 인증', es: 'Autenticación por clave privada', fr: 'Authentification par clé privée', de: 'Authentifizierung per privatem Schlüssel', ru: 'Аутентификация по закрытому ключу', pt: 'Autenticação por chave privada',
      },
      'SSH 私钥文件': {
        ja: 'SSH 秘密鍵ファイル', ko: 'SSH 개인 키 파일', es: 'Archivo de clave privada SSH', fr: 'Fichier de clé privée SSH', de: 'SSH-Schlüsseldatei', ru: 'Файл закрытого ключа SSH', pt: 'Arquivo de chave privada SSH',
      },
      '本机私钥绝对路径': {
        ja: 'ローカル秘密鍵の絶対パス', ko: '로컬 개인 키의 절대 경로', es: 'Ruta absoluta de la clave privada local', fr: 'Chemin absolu de la clé privée locale', de: 'Absoluter Pfad zum lokalen privaten Schlüssel', ru: 'Абсолютный путь к локальному закрытому ключу', pt: 'Caminho absoluto da chave privada local',
      },
      '本机可读的绝对路径；私钥内容不会进入日志': {
        ja: 'ローカルで読み取り可能な絶対パス。秘密鍵の内容はログに記録されません', ko: '로컬에서 읽을 수 있는 절대 경로입니다. 개인 키 내용은 로그에 기록되지 않습니다', es: 'Ruta absoluta legible en este equipo; el contenido de la clave privada nunca se registra', fr: 'Chemin absolu lisible sur cette machine ; le contenu de la clé privée n\'est jamais journalisé', de: 'Auf diesem Rechner lesbarer absoluter Pfad; der Inhalt des privaten Schlüssels wird nie protokolliert', ru: 'Абсолютный путь, доступный для чтения на этом компьютере; содержимое закрытого ключа не попадает в журнал', pt: 'Caminho absoluto legível nesta máquina; o conteúdo da chave privada nunca é registrado',
      },
      'SSH 密码': {
        ja: 'SSH パスワード', ko: 'SSH 비밀번호', es: 'Contraseña SSH', fr: 'Mot de passe SSH', de: 'SSH-Passwort', ru: 'Пароль SSH', pt: 'Senha SSH',
      },
      '留空表示沿用已保存的 SSH 密码': {
        ja: '空欄の場合は保存済みの SSH パスワードを使用します', ko: '비워 두면 저장된 SSH 비밀번호를 사용합니다', es: 'Déjelo vacío para reutilizar la contraseña SSH guardada', fr: 'Laissez vide pour réutiliser le mot de passe SSH enregistré', de: 'Leer lassen, um das gespeicherte SSH-Passwort wiederzuverwenden', ru: 'Оставьте пустым, чтобы использовать сохранённый пароль SSH', pt: 'Deixe vazio para reutilizar a senha SSH salva',
      },
      '保存到 DSH 凭据，不写入项目配置；与数据库密码无关': {
        ja: 'DSH の資格情報に保存され、プロジェクト設定には書き込まれません。データベースのパスワードとは無関係です', ko: 'DSH 자격 증명에 저장되며 프로젝트 구성에는 기록되지 않습니다. 데이터베이스 비밀번호와는 무관합니다', es: 'Se guarda en las credenciales de DSH y no en la configuración del proyecto; no tiene relación con la contraseña de la base de datos', fr: 'Enregistré dans les identifiants DSH, jamais dans la configuration du projet ; sans rapport avec le mot de passe de la base de données', de: 'Wird in den DSH-Anmeldedaten gespeichert, nicht in der Projektkonfiguration; unabhängig vom Datenbankpasswort', ru: 'Сохраняется в учётных данных DSH, а не в конфигурации проекта; не связано с паролем базы данных', pt: 'Salvo nas credenciais do DSH, não na configuração do projeto; não tem relação com a senha do banco de dados',
      },
      '留空表示私钥无口令或沿用已保存口令': {
        ja: '空欄の場合は秘密鍵にパスフレーズがないか、保存済みのパスフレーズを使用します', ko: '비워 두면 개인 키에 암호가 없거나 저장된 암호를 사용합니다', es: 'Déjelo vacío si la clave no tiene frase de contraseña o para reutilizar la guardada', fr: 'Laissez vide si la clé n\'a pas de phrase secrète ou pour réutiliser celle enregistrée', de: 'Leer lassen, wenn der Schlüssel keine Passphrase hat oder die gespeicherte verwendet werden soll', ru: 'Оставьте пустым, если у ключа нет парольной фразы или нужно использовать сохранённую', pt: 'Deixe vazio se a chave não tiver frase secreta ou para reutilizar a salva',
      },
      '可选；加密私钥必填；保存到 DSH 凭据，不写入项目配置': {
        ja: '任意。暗号化された秘密鍵では必須です。DSH の資格情報に保存され、プロジェクト設定には書き込まれません', ko: '선택 사항입니다. 암호화된 개인 키에는 필수입니다. DSH 자격 증명에 저장되며 프로젝트 구성에는 기록되지 않습니다', es: 'Opcional; obligatorio para claves privadas cifradas; se guarda en las credenciales de DSH y no en la configuración del proyecto', fr: 'Facultatif ; obligatoire pour les clés privées chiffrées ; enregistré dans les identifiants DSH, jamais dans la configuration du projet', de: 'Optional; bei verschlüsselten privaten Schlüsseln erforderlich; wird in den DSH-Anmeldedaten gespeichert, nicht in der Projektkonfiguration', ru: 'Необязательно; обязательно для зашифрованных закрытых ключей; сохраняется в учётных данных DSH, а не в конфигурации проекта', pt: 'Opcional; obrigatório para chaves privadas criptografadas; salvo nas credenciais do DSH, não na configuração do projeto',
      },
      'SSH 主机指纹': {
        ja: 'SSH ホストのフィンガープリント', ko: 'SSH 호스트 지문', es: 'Huella del host SSH', fr: 'Empreinte de l\'hôte SSH', de: 'SSH-Host-Fingerabdruck', ru: 'Отпечаток хоста SSH', pt: 'Impressão digital do host SSH',
      },
      '未知主机密钥不会被自动信任；首次连接请点击「获取指纹」，核对后保存': {
        ja: '未知のホスト鍵は自動的に信頼されません。初回接続時は「指紋を取得」をクリックし、確認してから保存してください', ko: '알 수 없는 호스트 키는 자동으로 신뢰되지 않습니다. 첫 연결 시 「지문 가져오기」를 클릭해 확인한 뒤 저장하세요', es: 'Las claves de host desconocidas no se aceptan automáticamente; en la primera conexión, haga clic en «Obtener huella», verifíquela y guarde', fr: 'Les clés d\'hôte inconnues ne sont jamais approuvées automatiquement ; lors de la première connexion, cliquez sur « Obtenir l\'empreinte », vérifiez-la puis enregistrez', de: 'Unbekannte Hostschlüssel werden nicht automatisch vertraut; klicken Sie beim ersten Verbinden auf „Fingerabdruck abrufen“, prüfen Sie ihn und speichern Sie dann', ru: 'Неизвестные ключи хоста не принимаются автоматически; при первом подключении нажмите «Получить отпечаток», сверьте его и сохраните', pt: 'Chaves de host desconhecidas não são aceitas automaticamente; na primeira conexão, clique em «Obter impressão digital», confira e salve',
      },
      '远端数据库主机': {
        ja: 'リモートデータベースホスト', ko: '원격 데이터베이스 호스트', es: 'Host remoto de la base de datos', fr: 'Hôte distant de la base de données', de: 'Remote-Datenbankhost', ru: 'Хост удалённой базы данных', pt: 'Host remoto do banco de dados',
      },
      '数据库内网地址': {
        ja: 'データベースの内部ネットワークアドレス', ko: '데이터베이스 내부 네트워크 주소', es: 'Dirección de red interna de la base de datos', fr: 'Adresse réseau interne de la base de données', de: 'Interne Netzwerkadresse der Datenbank', ru: 'Внутренний сетевой адрес базы данных', pt: 'Endereço de rede interna do banco de dados',
      },
      '可选；留空使用上方数据库主机名': {
        ja: '任意。空欄の場合は上記のデータベースホスト名を使用します', ko: '선택 사항입니다. 비워 두면 위의 데이터베이스 호스트 이름을 사용합니다', es: 'Opcional; déjelo vacío para usar el host de base de datos indicado arriba', fr: 'Facultatif ; laissez vide pour utiliser l\'hôte de base de données ci-dessus', de: 'Optional; leer lassen, um den oben angegebenen Datenbankhost zu verwenden', ru: 'Необязательно; оставьте пустым, чтобы использовать указанный выше хост базы данных', pt: 'Opcional; deixe vazio para usar o host do banco de dados acima',
      },
      '远端数据库端口': {
        ja: 'リモートデータベースポート', ko: '원격 데이터베이스 포트', es: 'Puerto remoto de la base de datos', fr: 'Port distant de la base de données', de: 'Remote-Datenbankport', ru: 'Порт удалённой базы данных', pt: 'Porta remota do banco de dados',
      },
      '留空沿用数据库端口': {
        ja: '空欄の場合はデータベースポートを使用', ko: '비워 두면 데이터베이스 포트 사용', es: 'Déjelo vacío para reutilizar el puerto de la base de datos', fr: 'Laissez vide pour réutiliser le port de la base de données', de: 'Leer lassen, um den Datenbankport zu übernehmen', ru: 'Оставьте пустым, чтобы использовать порт базы данных', pt: 'Deixe vazio para reutilizar a porta do banco de dados',
      },
      '可选；留空使用上方数据库端口': {
        ja: '任意。空欄の場合は上記のデータベースポートを使用します', ko: '선택 사항입니다. 비워 두면 위의 데이터베이스 포트를 사용합니다', es: 'Opcional; déjelo vacío para usar el puerto de base de datos indicado arriba', fr: 'Facultatif ; laissez vide pour utiliser le port de base de données ci-dessus', de: 'Optional; leer lassen, um den oben angegebenen Datenbankport zu verwenden', ru: 'Необязательно; оставьте пустым, чтобы использовать указанный выше порт базы данных', pt: 'Opcional; deixe vazio para usar a porta do banco de dados acima',
      },
      'SSH 连接超时（毫秒）': {
        ja: 'SSH 接続タイムアウト（ミリ秒）', ko: 'SSH 연결 제한 시간(밀리초)', es: 'Tiempo de espera de conexión SSH (ms)', fr: 'Délai de connexion SSH (ms)', de: 'SSH-Verbindungs-Timeout (ms)', ru: 'Тайм-аут подключения SSH (мс)', pt: 'Tempo limite de conexão SSH (ms)',
      },
      '1000-120000；默认 15000': {
        ja: '1000〜120000。既定値は 15000', ko: '1000~120000, 기본값 15000', es: '1000-120000; predeterminado 15000', fr: '1000-120000 ; valeur par défaut 15000', de: '1000-120000; Standardwert 15000', ru: '1000–120000; по умолчанию 15000', pt: '1000-120000; padrão 15000',
      },
    };
    for (const [zh, values] of Object.entries(UI_PHASE11_TLS_SSH)) {
      for (const [locale, value] of Object.entries(values)) {
        const table = UI_TEXT[locale] ?? (UI_TEXT[locale] = Object.create(null));
        table[zh] = value;
      }
    }

    /**
     * Phase-13 connection-form labels and help texts (ten languages).
     *
     * The redesign moved most explanatory copy into the field help tooltip, so
     * these strings are new UI text rather than reworded Phase-10 strings. One
     * table keeps every locale aligned and lets `tr()` resolve the exact
     * Chinese source string that the form renders.
     */
    const UI_PHASE13 = {
      "展开": {"en": "Expand", "zh-TW": "展開", "ja": "展開", "ko": "펼치기", "es": "Expandir", "fr": "Développer", "de": "Erweitern", "ru": "Развернуть", "pt": "Expandir"},
      "收起": {"en": "Collapse", "zh-TW": "收合", "ja": "折りたたむ", "ko": "접기", "es": "Contraer", "fr": "Réduire", "de": "Einklappen", "ru": "Свернуть", "pt": "Recolher"},
      "字段": {"en": "Field", "zh-TW": "欄位", "ja": "フィールド", "ko": "필드", "es": "Campo", "fr": "Champ", "de": "Feld", "ru": "Поле", "pt": "Campo"},
      "浏览": {"en": "Browse", "zh-TW": "瀏覽", "ja": "参照", "ko": "찾아보기", "es": "Examinar", "fr": "Parcourir", "de": "Durchsuchen", "ru": "Обзор", "pt": "Procurar"},
      "浏览目录": {"en": "Browse folder", "zh-TW": "瀏覽資料夾", "ja": "フォルダーを参照", "ko": "폴더 찾아보기", "es": "Examinar carpeta", "fr": "Parcourir le dossier", "de": "Ordner durchsuchen", "ru": "Обзор папки", "pt": "Procurar pasta"},
      "浏览文件": {"en": "Browse file", "zh-TW": "瀏覽檔案", "ja": "ファイルを参照", "ko": "파일 찾아보기", "es": "Examinar archivo", "fr": "Parcourir le fichier", "de": "Datei durchsuchen", "ru": "Обзор файла", "pt": "Procurar arquivo"},
      "隐藏密码": {"en": "Hide password", "zh-TW": "隱藏密碼", "ja": "パスワードを非表示", "ko": "비밀번호 숨기기", "es": "Ocultar contraseña", "fr": "Masquer le mot de passe", "de": "Passwort verbergen", "ru": "Скрыть пароль", "pt": "Ocultar senha"},
      "显示密码": {"en": "Show password", "zh-TW": "顯示密碼", "ja": "パスワードを表示", "ko": "비밀번호 표시", "es": "Mostrar contraseña", "fr": "Afficher le mot de passe", "de": "Passwort anzeigen", "ru": "Показать пароль", "pt": "Mostrar senha"},
      "数据库类型创建后不可更改；切换类型会重置本表单的专用字段。": {"en": "The database type cannot be changed after creation; switching types resets the type-specific fields on this form.", "zh-TW": "資料庫類型建立後無法變更；切換類型會重設本表單的專用欄位。", "ja": "データベースの種類は作成後に変更できません。種類を切り替えると、このフォーム固有のフィールドがリセットされます。", "ko": "데이터베이스 유형은 생성 후 변경할 수 없습니다. 유형을 전환하면 이 폼의 전용 필드가 초기화됩니다.", "es": "El tipo de base de datos no se puede cambiar después de crearlo; al cambiar de tipo se restablecen los campos específicos de este formulario.", "fr": "Le type de base de données ne peut pas être modifié après la création ; changer de type réinitialise les champs spécifiques de ce formulaire.", "de": "Der Datenbanktyp kann nach dem Erstellen nicht geändert werden; ein Typwechsel setzt die typspezifischen Felder dieses Formulars zurück.", "ru": "Тип базы данных нельзя изменить после создания; при смене типа сбрасываются специфичные поля этой формы.", "pt": "O tipo de banco de dados não pode ser alterado após a criação; trocar de tipo redefine os campos específicos deste formulário."},
      "名称只用于区分当前项目内的连接；同名连接会被拒绝。": {"en": "The name only distinguishes connections within the current project; a connection with the same name will be rejected.", "zh-TW": "名稱僅用於區分目前專案內的連線；同名連線會被拒絕。", "ja": "名前は現在のプロジェクト内で接続を区別するためにのみ使用されます。同名の接続は拒否されます。", "ko": "이름은 현재 프로젝트 내에서 연결을 구분하는 데만 사용됩니다. 같은 이름의 연결은 거부됩니다.", "es": "El nombre solo sirve para distinguir conexiones dentro del proyecto actual; se rechazan las conexiones con el mismo nombre.", "fr": "Le nom sert uniquement à distinguer les connexions au sein du projet en cours ; une connexion portant le même nom est refusée.", "de": "Der Name dient nur zur Unterscheidung der Verbindungen im aktuellen Projekt; Verbindungen mit gleichem Namen werden abgelehnt.", "ru": "Имя служит только для различения подключений в текущем проекте; подключения с одинаковым именем отклоняются.", "pt": "O nome serve apenas para distinguir as conexões do projeto atual; conexões com o mesmo nome são recusadas."},
      "只读打开，不会创建或修改文件；请使用本机绝对路径。": {"en": "Opened read-only; no files are created or modified. Use an absolute path on this machine.", "zh-TW": "以唯讀方式開啟，不會建立或修改檔案；請使用本機絕對路徑。", "ja": "読み取り専用で開くため、ファイルの作成や変更は行いません。ローカルの絶対パスを指定してください。", "ko": "읽기 전용으로 열리며 파일을 생성하거나 수정하지 않습니다. 로컬 절대 경로를 사용하십시오.", "es": "Se abre en modo de solo lectura y no crea ni modifica archivos; use una ruta absoluta local.", "fr": "Ouverture en lecture seule, sans création ni modification de fichier ; utilisez un chemin absolu local.", "de": "Wird schreibgeschützt geöffnet, es werden keine Dateien erstellt oder geändert; verwenden Sie einen absoluten lokalen Pfad.", "ru": "Открывается только для чтения, файлы не создаются и не изменяются; используйте абсолютный локальный путь.", "pt": "Abre somente para leitura, sem criar ou modificar arquivos; use um caminho absoluto local."},
      "Service Name 与 SID 二选一；TNS Alias 由 tnsnames.ora 解析，需要 TNS 目录；自定义描述符可写 Easy Connect 或完整 DESCRIPTION。": {"en": "Choose either Service Name or SID. TNS Alias is resolved by tnsnames.ora and requires a TNS directory. A custom descriptor accepts an Easy Connect string or a full DESCRIPTION.", "zh-TW": "Service Name 與 SID 擇一；TNS Alias 由 tnsnames.ora 解析，需要 TNS 目錄；自訂描述元可填寫 Easy Connect 或完整 DESCRIPTION。", "ja": "Service Name と SID はいずれか一方を指定します。TNS Alias は tnsnames.ora で解決されるため TNS ディレクトリが必要です。カスタム記述子には Easy Connect または完全な DESCRIPTION を記述できます。", "ko": "Service Name과 SID 중 하나를 선택합니다. TNS Alias는 tnsnames.ora에서 확인하므로 TNS 디렉터리가 필요합니다. 사용자 지정 설명자에는 Easy Connect 또는 전체 DESCRIPTION을 작성할 수 있습니다.", "es": "Elija Service Name o SID; TNS Alias se resuelve mediante tnsnames.ora, por lo que requiere un directorio TNS; en el descriptor personalizado puede escribir una cadena Easy Connect o un DESCRIPTION completo.", "fr": "Service Name ou SID, au choix ; TNS Alias est résolu par tnsnames.ora et nécessite un répertoire TNS ; le descripteur personnalisé accepte un Easy Connect ou un DESCRIPTION complet.", "de": "Entweder Service Name oder SID; TNS Alias wird über tnsnames.ora aufgelöst und benötigt ein TNS-Verzeichnis; im benutzerdefinierten Deskriptor kann Easy Connect oder eine vollständige DESCRIPTION angegeben werden.", "ru": "Выберите Service Name или SID; TNS Alias разрешается через tnsnames.ora и требует каталога TNS; в пользовательском дескрипторе можно указать Easy Connect или полный DESCRIPTION.", "pt": "Escolha entre Service Name e SID; o TNS Alias é resolvido pelo tnsnames.ora e exige um diretório TNS; no descritor personalizado é possível informar um Easy Connect ou um DESCRIPTION completo."},
      "留空使用默认端口 1521；TCPS 常用 2484。": {"en": "Leave empty to use the default port 1521; TCPS commonly uses 2484.", "zh-TW": "留空則使用預設連接埠 1521；TCPS 常用 2484。", "ja": "空欄の場合はデフォルトポート 1521 を使用します。TCPS では通常 2484 を使用します。", "ko": "비워 두면 기본 포트 1521을 사용합니다. TCPS는 일반적으로 2484를 사용합니다.", "es": "Si se deja vacío, se usa el puerto predeterminado 1521; con TCPS se suele usar 2484.", "fr": "Laisser vide pour utiliser le port par défaut 1521 ; TCPS utilise couramment 2484.", "de": "Leer lassen, um den Standardport 1521 zu verwenden; TCPS nutzt üblicherweise 2484.", "ru": "Оставьте пустым, чтобы использовать порт по умолчанию 1521; для TCPS обычно используется 2484.", "pt": "Deixe em branco para usar a porta padrão 1521; o TCPS costuma usar 2484."},
      "Oracle 服务名（Service Name），例如 ORCLPDB1。": {"en": "Oracle service name (Service Name), for example ORCLPDB1.", "zh-TW": "Oracle 服務名稱（Service Name），例如 ORCLPDB1。", "ja": "Oracle のサービス名（Service Name）です。例: ORCLPDB1。", "ko": "Oracle 서비스 이름(Service Name)입니다. 예: ORCLPDB1.", "es": "Nombre de servicio de Oracle (Service Name), por ejemplo ORCLPDB1.", "fr": "Nom de service Oracle (Service Name), par exemple ORCLPDB1.", "de": "Oracle-Servicename (Service Name), zum Beispiel ORCLPDB1.", "ru": "Имя службы Oracle (Service Name), например ORCLPDB1.", "pt": "Nome de serviço Oracle (Service Name), por exemplo ORCLPDB1."},
      "按 SID 描述符连接；与 Service Name 二选一。": {"en": "Connect using an SID descriptor; choose either this or Service Name.", "zh-TW": "以 SID 描述元連線；與 Service Name 擇一。", "ja": "SID 記述子で接続します。Service Name とはいずれか一方を指定します。", "ko": "SID 설명자로 연결합니다. Service Name과는 하나만 선택합니다.", "es": "Se conecta mediante el descriptor SID; elija entre esto y Service Name.", "fr": "Connexion par un descripteur SID ; à utiliser à la place de Service Name.", "de": "Verbindung über einen SID-Deskriptor; Alternative zu Service Name.", "ru": "Подключение по дескриптору SID; альтернатива Service Name.", "pt": "Conexão por descritor SID; alternativa ao Service Name."},
      "需要 tnsnames.ora；目录在「更多高级设置」中填写。": {"en": "Requires tnsnames.ora; enter the directory under \"More advanced settings\".", "zh-TW": "需要 tnsnames.ora；目錄請在「更多進階設定」中填寫。", "ja": "tnsnames.ora が必要です。ディレクトリは「その他の詳細設定」で指定します。", "ko": "tnsnames.ora가 필요합니다. 디렉터리는 “그 밖의 고급 설정”에서 입력합니다.", "es": "Se requiere tnsnames.ora; indique el directorio en “Más ajustes avanzados”.", "fr": "Nécessite tnsnames.ora ; le répertoire se renseigne dans « Plus de paramètres avancés ».", "de": "Erfordert tnsnames.ora; das Verzeichnis wird unter „Weitere erweiterte Einstellungen“ angegeben.", "ru": "Требуется tnsnames.ora; каталог указывается в разделе «Другие расширенные настройки».", "pt": "Exige tnsnames.ora; o diretório é informado em «Mais configurações avançadas»."},
      "TNS Alias 的协议由 tnsnames.ora 决定，因此不能与 TCPS 组合。": {"en": "The protocol for TNS Alias is determined by tnsnames.ora, so it cannot be combined with TCPS.", "zh-TW": "TNS Alias 的通訊協定由 tnsnames.ora 決定，因此不能與 TCPS 搭配使用。", "ja": "TNS Alias のプロトコルは tnsnames.ora で決まるため、TCPS と組み合わせることはできません。", "ko": "TNS Alias의 프로토콜은 tnsnames.ora에서 결정되므로 TCPS와 함께 사용할 수 없습니다.", "es": "El protocolo de TNS Alias lo determina tnsnames.ora, por lo que no se puede combinar con TCPS.", "fr": "Le protocole d'un TNS Alias est déterminé par tnsnames.ora et ne peut donc pas être combiné avec TCPS.", "de": "Das Protokoll eines TNS Alias wird durch tnsnames.ora bestimmt und kann daher nicht mit TCPS kombiniert werden.", "ru": "Протокол TNS Alias определяется в tnsnames.ora, поэтому его нельзя сочетать с TCPS.", "pt": "O protocolo de um TNS Alias é definido pelo tnsnames.ora e, por isso, não pode ser combinado com TCPS."},
      "自定义连接描述符": {"en": "Custom connection descriptor", "zh-TW": "自訂連線描述元", "ja": "カスタム接続記述子", "ko": "사용자 지정 연결 설명자", "es": "Descriptor de conexión personalizado", "fr": "Descripteur de connexion personnalisé", "de": "Benutzerdefinierter Verbindungsdeskriptor", "ru": "Пользовательский дескриптор подключения", "pt": "Descritor de conexão personalizado"},
      "Easy Connect 字符串或完整 DESCRIPTION；不要写入密码。": {"en": "Easy Connect string or full DESCRIPTION; do not include a password.", "zh-TW": "Easy Connect 字串或完整 DESCRIPTION；請勿寫入密碼。", "ja": "Easy Connect 文字列または完全な DESCRIPTION を指定します。パスワードは記述しないでください。", "ko": "Easy Connect 문자열 또는 전체 DESCRIPTION을 입력합니다. 비밀번호는 작성하지 마십시오.", "es": "Cadena Easy Connect o DESCRIPTION completo; no escriba la contraseña.", "fr": "Chaîne Easy Connect ou DESCRIPTION complète ; n'indiquez pas de mot de passe.", "de": "Zeichenfolge Easy Connect oder vollständige DESCRIPTION; kein Passwort eintragen.", "ru": "Строка Easy Connect или полный DESCRIPTION; не указывайте пароль.", "pt": "String Easy Connect ou DESCRIPTION completa; não inclua a senha."},
      "建议使用只读账号；插件同时执行只读安全检查。": {"en": "A read-only account is recommended; the plugin also performs read-only safety checks.", "zh-TW": "建議使用唯讀帳號；此外，外掛也會執行唯讀安全檢查。", "ja": "読み取り専用アカウントの使用を推奨します。プラグインも読み取り専用の安全チェックを実行します。", "ko": "읽기 전용 계정 사용을 권장합니다. 플러그인도 읽기 전용 안전 검사를 수행합니다.", "es": "Se recomienda usar una cuenta de solo lectura; el plugin también realiza comprobaciones de seguridad de solo lectura.", "fr": "Un compte en lecture seule est recommandé ; le plugin effectue aussi des contrôles de sécurité en lecture seule.", "de": "Ein schreibgeschütztes Konto wird empfohlen; das Plugin führt zusätzlich schreibgeschützte Sicherheitsprüfungen durch.", "ru": "Рекомендуется учётная запись только для чтения; плагин дополнительно выполняет проверки безопасности в режиме только для чтения.", "pt": "Recomenda-se uma conta somente leitura; o plugin também executa verificações de segurança somente leitura."},
      "仅用于本次保存；勾选「记住密码」后写入 DSH 凭据，不写入项目配置或日志。": {"en": "Used for this save only; if \"Remember password\" is checked, the password is stored in DSH credentials, not in the project configuration or logs.", "zh-TW": "僅用於本次儲存；勾選「記住密碼」後會寫入 DSH 認證資料，不會寫入專案設定或日誌。", "ja": "今回の保存にのみ使用します。「パスワードを記憶」をオンにすると DSH 認証情報に書き込まれ、プロジェクト設定やログには書き込まれません。", "ko": "이번 저장에만 사용됩니다. “비밀번호 기억”을 선택하면 DSH 자격 증명에 기록되며 프로젝트 설정이나 로그에는 기록되지 않습니다.", "es": "Solo se usa para este guardado; si marca “Recordar contraseña”, se guarda en las credenciales de DSH y no en la configuración del proyecto ni en los registros.", "fr": "Utilisé uniquement pour cet enregistrement ; si « Mémoriser le mot de passe » est coché, il est écrit dans les identifiants DSH, et non dans la configuration du projet ni dans les journaux.", "de": "Gilt nur für dieses Speichern; bei aktiviertem „Passwort merken“ wird es in den DSH-Anmeldedaten gespeichert, nicht in der Projektkonfiguration und nicht in Protokollen.", "ru": "Используется только для текущего сохранения; при включённом «Запомнить пароль» сохраняется в учётные данные DSH, но не в конфигурацию проекта и не в журналы.", "pt": "Usado apenas para este salvamento; com «Lembrar senha» marcado, é gravado nas credenciais DSH, não na configuração do projeto nem nos logs."},
      "数据库主机名或 IP；TLS 身份验证会校验证书与该名称是否一致。": {"en": "Database host name or IP; TLS identity verification checks that the certificate matches this name.", "zh-TW": "資料庫主機名稱或 IP；TLS 身分驗證會檢查憑證與此名稱是否一致。", "ja": "データベースのホスト名または IP です。TLS の身元検証では、証明書がこの名前と一致するかが確認されます。", "ko": "데이터베이스 호스트 이름 또는 IP입니다. TLS 신원 확인은 인증서가 이 이름과 일치하는지 검사합니다.", "es": "Nombre de host o IP de la base de datos; la verificación de identidad TLS comprueba que el certificado coincida con este nombre.", "fr": "Nom d'hôte ou IP de la base de données ; la vérification d'identité TLS contrôle que le certificat correspond à ce nom.", "de": "Hostname oder IP der Datenbank; die TLS-Identitätsprüfung stellt sicher, dass das Zertifikat zu diesem Namen passt.", "ru": "Имя хоста или IP базы данных; при проверке удостоверения TLS сертификат сверяется с этим именем.", "pt": "Nome do host ou IP do banco de dados; a verificação de identidade TLS confere se o certificado corresponde a esse nome."},
      "命名实例模式下不使用固定端口。": {"en": "Named instance mode does not use a fixed port.", "zh-TW": "具名執行個體模式不使用固定連接埠。", "ja": "名前付きインスタンス モードでは固定ポートを使用しません。", "ko": "명명된 인스턴스 모드에서는 고정 포트를 사용하지 않습니다.", "es": "En el modo de instancia con nombre no se usa un puerto fijo.", "fr": "Aucun port fixe n'est utilisé en mode instance nommée.", "de": "Im Modus für benannte Instanzen wird kein fester Port verwendet.", "ru": "В режиме именованного экземпляра фиксированный порт не используется.", "pt": "No modo instância nomeada não se usa porta fixa."},
      "命名实例由 SQL Server Browser 解析端口，因此固定端口不可用；清空命名实例可恢复端口连接。": {"en": "A named instance is resolved by SQL Server Browser, so a fixed port cannot be used; clear the instance name to connect by port again.", "zh-TW": "具名執行個體由 SQL Server Browser 解析連接埠，因此無法使用固定連接埠；清除具名執行個體即可改用連接埠連線。", "ja": "名前付きインスタンスでは SQL Server Browser がポートを解決するため、固定ポートは使用できません。インスタンス名を消去するとポート接続に戻ります。", "ko": "명명된 인스턴스는 SQL Server Browser가 포트를 확인하므로 고정 포트를 사용할 수 없습니다. 인스턴스 이름을 지우면 포트 연결로 돌아갑니다.", "es": "SQL Server Browser resuelve el puerto de una instancia con nombre, por lo que no se puede usar un puerto fijo; borre el nombre de la instancia para volver a la conexión por puerto.", "fr": "Le port d'une instance nommée est résolu par SQL Server Browser ; un port fixe n'est donc pas utilisable. Effacez le nom d'instance pour revenir à une connexion par port.", "de": "Der Port einer benannten Instanz wird vom SQL Server Browser aufgelöst; ein fester Port ist daher nicht nutzbar. Instanznamen leeren, um wieder über den Port zu verbinden.", "ru": "Порт именованного экземпляра определяется SQL Server Browser, поэтому фиксированный порт недоступен; очистите имя экземпляра, чтобы снова подключаться по порту.", "pt": "O SQL Server Browser resolve a porta de uma instância nomeada, então uma porta fixa não pode ser usada; limpe o nome da instância para voltar à conexão por porta."},
      "留空使用上方显示的默认端口。": {"en": "Leave empty to use the default port shown above.", "zh-TW": "留空則使用上方顯示的預設連接埠。", "ja": "空欄の場合は上に表示されているデフォルトポートを使用します。", "ko": "비워 두면 위에 표시된 기본 포트를 사용합니다.", "es": "Si se deja vacío, se usa el puerto predeterminado mostrado arriba.", "fr": "Laisser vide pour utiliser le port par défaut affiché ci-dessus.", "de": "Leer lassen, um den oben angezeigten Standardport zu verwenden.", "ru": "Оставьте пустым, чтобы использовать порт по умолчанию, указанный выше.", "pt": "Deixe em branco para usar a porta padrão exibida acima."},
      "服务名": {"en": "Service name", "zh-TW": "服務名稱", "ja": "サービス名", "ko": "서비스 이름", "es": "Nombre del servicio", "fr": "Nom du service", "de": "Servicename", "ru": "Имя службы", "pt": "Nome do serviço"},
      "要连接的数据库名；Oracle 使用 Service Name。": {"en": "Name of the database to connect to; for Oracle, use the Service Name.", "zh-TW": "要連線的資料庫名稱；Oracle 請使用 Service Name。", "ja": "接続するデータベース名です。Oracle では Service Name を使用します。", "ko": "연결할 데이터베이스 이름입니다. Oracle은 Service Name을 사용합니다.", "es": "Nombre de la base de datos a la que se conecta; Oracle usa Service Name.", "fr": "Nom de la base de données à laquelle se connecter ; Oracle utilise le Service Name.", "de": "Name der Datenbank, zu der die Verbindung aufgebaut wird; bei Oracle den Service Name verwenden.", "ru": "Имя базы данных для подключения; в Oracle используется Service Name.", "pt": "Nome do banco de dados a conectar; no Oracle, use o Service Name."},
      "记住密码": {"en": "Remember password", "zh-TW": "記住密碼", "ja": "パスワードを記憶", "ko": "비밀번호 기억", "es": "Recordar contraseña", "fr": "Mémoriser le mot de passe", "de": "Passwort merken", "ru": "Запомнить пароль", "pt": "Lembrar senha"},
      "保存到 DSH 凭据": {"en": "Save to DSH credentials", "zh-TW": "儲存至 DSH 認證資料", "ja": "DSH 認証情報に保存", "ko": "DSH 자격 증명에 저장", "es": "Guardar en las credenciales de DSH", "fr": "Enregistrer dans les identifiants DSH", "de": "In DSH-Anmeldedaten speichern", "ru": "Сохранить в учётные данные DSH", "pt": "Salvar nas credenciais DSH"},
      "勾选后密码写入 DSH 凭据并在后续查询中复用；不勾选则仅本次连接使用，不落盘。": {"en": "When checked, the password is stored in DSH credentials and reused for later queries; when unchecked, it is used for this connection only and is never written to disk.", "zh-TW": "勾選後密碼會寫入 DSH 認證資料，並在後續查詢中重複使用；取消勾選則僅供本次連線使用，不會寫入磁碟。", "ja": "オンにするとパスワードが DSH 認証情報に書き込まれ、以降のクエリで再利用されます。オンにしない場合は今回の接続にのみ使用され、ディスクには保存されません。", "ko": "선택하면 비밀번호가 DSH 자격 증명에 기록되어 이후 쿼리에서 재사용됩니다. 선택하지 않으면 이번 연결에만 사용되며 디스크에 저장되지 않습니다.", "es": "Si se marca, la contraseña se guarda en las credenciales de DSH y se reutiliza en consultas posteriores; si no se marca, solo se usa para esta conexión y no se guarda en disco.", "fr": "Si coché, le mot de passe est écrit dans les identifiants DSH et réutilisé pour les requêtes suivantes ; sinon, il n'est utilisé que pour cette connexion et n'est pas enregistré sur disque.", "de": "Wenn aktiviert, wird das Passwort in den DSH-Anmeldedaten gespeichert und bei späteren Abfragen wiederverwendet; andernfalls gilt es nur für diese Verbindung und wird nicht auf dem Datenträger gespeichert.", "ru": "Если включено, пароль сохраняется в учётных данных DSH и используется в последующих запросах; если выключено, действует только для текущего подключения и не сохраняется на диск.", "pt": "Se marcado, a senha é gravada nas credenciais DSH e reutilizada nas consultas seguintes; se não, vale apenas para esta conexão e não é gravada em disco."},
      "使用运行时内置驱动，无需本机客户端。": {"en": "Uses the built-in driver at runtime; no local client is required.", "zh-TW": "使用執行階段內建驅動程式，不需本機用戶端。", "ja": "ランタイム内蔵ドライバーを使用するため、ローカル クライアントは不要です。", "ko": "런타임 내장 드라이버를 사용하므로 로컬 클라이언트가 필요하지 않습니다.", "es": "Usa el controlador integrado del entorno de ejecución; no requiere un cliente local.", "fr": "Utilise le pilote intégré au runtime, sans client local.", "de": "Verwendet den in die Laufzeit integrierten Treiber, kein lokaler Client erforderlich.", "ru": "Используется встроенный драйвер среды выполнения, локальный клиент не нужен.", "pt": "Usa o driver integrado ao runtime, sem cliente local."},
      "调用本机命令行客户端，需要客户端已安装且在 PATH 中或填写完整路径。": {"en": "Calls the local command-line client; the client must be installed and on PATH, or provide a full path.", "zh-TW": "呼叫本機命令列用戶端；用戶端必須已安裝並在 PATH 中，或填寫完整路徑。", "ja": "ローカルのコマンドライン クライアントを呼び出します。クライアントがインストールされ PATH に含まれているか、完全なパスを入力する必要があります。", "ko": "로컬 명령줄 클라이언트를 호출합니다. 클라이언트가 설치되어 PATH에 있거나 전체 경로를 입력해야 합니다.", "es": "Invoca el cliente de línea de comandos local; el cliente debe estar instalado y en PATH, o indicar la ruta completa.", "fr": "Appelle le client en ligne de commande local ; le client doit être installé et présent dans PATH, ou indiquez le chemin complet.", "de": "Ruft den lokalen Kommandozeilen-Client auf; der Client muss installiert und in PATH vorhanden sein, oder geben Sie den vollständigen Pfad an.", "ru": "Вызывается локальный клиент командной строки; клиент должен быть установлен и доступен в PATH либо укажите полный путь.", "pt": "Chama o cliente de linha de comando local; o cliente precisa estar instalado e no PATH, ou informe o caminho completo."},
      "命令行兼容模式需要本机安装对应客户端。": {"en": "Command-line compatibility mode requires the matching client to be installed on this machine.", "zh-TW": "命令列相容模式需要本機安裝對應的用戶端。", "ja": "コマンドライン互換モードでは、ローカルに対応するクライアントのインストールが必要です。", "ko": "명령줄 호환 모드에서는 로컬에 해당 클라이언트가 설치되어 있어야 합니다.", "es": "El modo de compatibilidad de línea de comandos requiere el cliente correspondiente instalado en el equipo local.", "fr": "Le mode de compatibilité ligne de commande nécessite le client correspondant installé localement.", "de": "Der Kompatibilitätsmodus für die Kommandozeile erfordert den passenden lokal installierten Client.", "ru": "Режим совместимости с командной строкой требует установки соответствующего клиента на локальном компьютере.", "pt": "O modo de compatibilidade com linha de comando exige o cliente correspondente instalado na máquina."},
      "内置驱动直接使用 Node 运行时依赖，行为与字段最完整；命令行兼容模式调用本机 mysql/psql/sqlcmd/sqlplus/sqlite3，适合旧版数据库或内置驱动不可用时。两种模式都不改变已保存的安全配置。": {"en": "The built-in driver uses Node runtime dependencies directly, with the most complete behavior and fields; command-line compatibility mode calls the local mysql/psql/sqlcmd/sqlplus/sqlite3 and suits legacy databases or when the built-in driver is unavailable. Neither mode changes saved security settings.", "zh-TW": "內建驅動程式直接使用 Node 執行階段相依套件，行為與欄位最完整；命令列相容模式會呼叫本機的 mysql/psql/sqlcmd/sqlplus/sqlite3，適合舊版資料庫或內建驅動程式無法使用時。兩種模式都不會變更已儲存的安全設定。", "ja": "内蔵ドライバーは Node ランタイムの依存関係を直接使用するため、動作とフィールドが最も完全です。コマンドライン互換モードはローカルの mysql/psql/sqlcmd/sqlplus/sqlite3 を呼び出し、旧バージョンのデータベースや内蔵ドライバーが使用できない場合に適しています。どちらのモードも、保存済みのセキュリティ設定は変更しません。", "ko": "내장 드라이버는 Node 런타임 종속성을 직접 사용하므로 동작과 필드가 가장 완전합니다. 명령줄 호환 모드는 로컬의 mysql/psql/sqlcmd/sqlplus/sqlite3을 호출하며, 구버전 데이터베이스나 내장 드라이버를 사용할 수 없을 때 적합합니다. 두 모드 모두 저장된 보안 설정을 변경하지 않습니다.", "es": "El controlador integrado usa directamente las dependencias del entorno de ejecución de Node, con el comportamiento y los campos más completos; el modo de compatibilidad de línea de comandos invoca mysql/psql/sqlcmd/sqlplus/sqlite3 del equipo local y es adecuado para bases de datos antiguas o cuando el controlador integrado no está disponible. Ninguno de los dos modos modifica la configuración de seguridad guardada.", "fr": "Le pilote intégré utilise directement les dépendances du runtime Node et offre le comportement et les champs les plus complets ; le mode de compatibilité ligne de commande appelle les mysql/psql/sqlcmd/sqlplus/sqlite3 locaux et convient aux bases de données anciennes ou lorsque le pilote intégré n'est pas disponible. Aucun des deux modes ne modifie la configuration de sécurité enregistrée.", "de": "Der integrierte Treiber nutzt direkt die Abhängigkeiten der Node-Laufzeit und bietet das vollständigste Verhalten und die meisten Felder; der Kompatibilitätsmodus für die Kommandozeile ruft das lokale mysql/psql/sqlcmd/sqlplus/sqlite3 auf und eignet sich für ältere Datenbanken oder wenn der integrierte Treiber nicht verfügbar ist. Beide Modi ändern die gespeicherte Sicherheitskonfiguration nicht.", "ru": "Встроенный драйвер напрямую использует зависимости среды выполнения Node и обеспечивает наиболее полное поведение и набор полей; режим совместимости с командной строкой вызывает локальные mysql/psql/sqlcmd/sqlplus/sqlite3 и подходит для старых баз данных или когда встроенный драйвер недоступен. Ни один из режимов не изменяет сохранённую конфигурацию безопасности.", "pt": "O driver integrado usa diretamente as dependências do runtime Node e oferece o comportamento e os campos mais completos; o modo de compatibilidade com linha de comando chama os mysql/psql/sqlcmd/sqlplus/sqlite3 locais e é indicado para bancos de dados antigos ou quando o driver integrado não está disponível. Nenhum dos modos altera a configuração de segurança salva."},
      "留空则从系统 PATH 查找；仅命令行兼容模式使用，切换回内置驱动时该值会保留。": {"en": "Leave empty to search the system PATH; used only in command-line compatibility mode, and the value is kept when switching back to the built-in driver.", "zh-TW": "留空則從系統 PATH 尋找；僅命令列相容模式使用，切換回內建驅動程式時此值會保留。", "ja": "空欄の場合はシステム PATH から検索します。コマンドライン互換モードでのみ使用され、内蔵ドライバーに戻してもこの値は保持されます。", "ko": "비워 두면 시스템 PATH에서 찾습니다. 명령줄 호환 모드에서만 사용되며, 내장 드라이버로 다시 전환해도 이 값은 유지됩니다.", "es": "Si se deja vacío, se busca en PATH del sistema; solo se usa en el modo de compatibilidad de línea de comandos y el valor se conserva al volver al controlador integrado.", "fr": "Laisser vide pour rechercher dans le PATH système ; utilisé uniquement en mode de compatibilité ligne de commande, la valeur est conservée lors d'un retour au pilote intégré.", "de": "Leer lassen, um im System-PATH zu suchen; wird nur im Kompatibilitätsmodus für die Kommandozeile verwendet, der Wert bleibt beim Zurückwechseln zum integrierten Treiber erhalten.", "ru": "Оставьте пустым для поиска в системном PATH; используется только в режиме совместимости с командной строкой, при возврате к встроенному драйверу значение сохраняется.", "pt": "Deixe em branco para buscar no PATH do sistema; usado apenas no modo de compatibilidade com linha de comando, o valor é mantido ao voltar ao driver integrado."},
      "普通 TCP 不加密；TCPS 仅加密；TCPS + 服务端 DN 会校验证书身份。仅对内置驱动生效，命令行兼容模式由 SQL*Plus 自身配置决定。": {"en": "Plain TCP is unencrypted; TCPS only encrypts; TCPS + server DN verifies the certificate identity. Applies to the built-in driver only; in command-line compatibility mode, SQL*Plus configuration decides.", "zh-TW": "一般 TCP 不加密；TCPS 僅加密；TCPS + 伺服器 DN 會驗證憑證身分。僅對內建驅動程式生效，命令列相容模式由 SQL*Plus 本身的設定決定。", "ja": "通常の TCP は暗号化されません。TCPS は暗号化のみを行います。TCPS + サーバー DN では証明書の身元を検証します。内蔵ドライバーにのみ有効で、コマンドライン互換モードでは SQL*Plus 側の設定に従います。", "ko": "일반 TCP는 암호화하지 않습니다. TCPS는 암호화만 수행합니다. TCPS + 서버 DN은 인증서 신원을 검사합니다. 내장 드라이버에만 적용되며, 명령줄 호환 모드에서는 SQL*Plus 자체 설정을 따릅니다.", "es": "TCP normal no cifra; TCPS solo cifra; TCPS + DN del servidor verifica la identidad del certificado. Solo se aplica al controlador integrado; en el modo de compatibilidad de línea de comandos lo determina la configuración de SQL*Plus.", "fr": "TCP simple ne chiffre pas ; TCPS chiffre uniquement ; TCPS + DN du serveur vérifie l'identité du certificat. Ne s'applique qu'au pilote intégré ; en mode de compatibilité ligne de commande, la configuration de SQL*Plus s'applique.", "de": "Einfaches TCP verschlüsselt nicht; TCPS verschlüsselt nur; TCPS + Server-DN prüft die Zertifikatsidentität. Gilt nur für den integrierten Treiber; im Kompatibilitätsmodus für die Kommandozeile entscheidet die Konfiguration von SQL*Plus.", "ru": "Обычный TCP не шифрует; TCPS только шифрует; TCPS + DN сервера проверяет удостоверение сертификата. Действует только для встроенного драйвера; в режиме совместимости с командной строкой используется конфигурация SQL*Plus.", "pt": "TCP simples não criptografa; TCPS apenas criptografa; TCPS + DN do servidor valida a identidade do certificado. Vale apenas para o driver integrado; no modo de compatibilidade com linha de comando, vale a configuração do próprio SQL*Plus."},
      "TCPS 仅加密，不验证服务端 DN；需要身份验证时请选择「TCPS + 验证服务端 DN」。": {"en": "TCPS only encrypts and does not verify the server DN; for identity verification, choose \"TCPS + verify server DN\".", "zh-TW": "TCPS 僅加密，不驗證伺服器 DN；需要驗證身分時請選擇「TCPS + 驗證伺服器 DN」。", "ja": "TCPS は暗号化のみで、サーバー DN を検証しません。身元検証が必要な場合は「TCPS + サーバー DN を検証」を選択してください。", "ko": "TCPS는 암호화만 수행하며 서버 DN을 검증하지 않습니다. 신원 확인이 필요하면 “TCPS + 서버 DN 검증”을 선택하십시오.", "es": "TCPS solo cifra y no verifica el DN del servidor; si necesita verificación de identidad, elija “TCPS + verificar DN del servidor”.", "fr": "TCPS chiffre uniquement et ne vérifie pas le DN du serveur ; pour vérifier l'identité, choisissez « TCPS + Vérifier le DN du serveur ».", "de": "TCPS verschlüsselt nur und prüft den Server-DN nicht; für eine Identitätsprüfung „TCPS + Server-DN prüfen“ wählen.", "ru": "TCPS только шифрует и не проверяет DN сервера; если нужна проверка удостоверения, выберите «TCPS + Проверка DN сервера».", "pt": "TCPS apenas criptografa e não valida o DN do servidor; se precisar de verificação de identidade, escolha «TCPS + Validar DN do servidor»."},
      "CLI（由客户端决定）": {"en": "CLI (decided by the client)", "zh-TW": "CLI（由用戶端決定）", "ja": "CLI（クライアントが決定）", "ko": "CLI(클라이언트가 결정)", "es": "CLI (lo determina el cliente)", "fr": "CLI (déterminé par le client)", "de": "CLI (vom Client festgelegt)", "ru": "CLI (определяется клиентом)", "pt": "CLI (definido pelo cliente)"},
      "传输协议": {"en": "Transport protocol", "zh-TW": "傳輸通訊協定", "ja": "転送プロトコル", "ko": "전송 프로토콜", "es": "Protocolo de transporte", "fr": "Protocole de transport", "de": "Transportprotokoll", "ru": "Протокол передачи", "pt": "Protocolo de transporte"},
      "浏览 Wallet 目录": {"en": "Browse Wallet folder", "zh-TW": "瀏覽 Wallet 資料夾", "ja": "Wallet ディレクトリを参照", "ko": "Wallet 디렉터리 찾아보기", "es": "Examinar directorio de Wallet", "fr": "Parcourir le dossier Wallet", "de": "Wallet-Verzeichnis durchsuchen", "ru": "Обзор папки Wallet", "pt": "Procurar pasta Wallet"},
      "Wallet 目录用于私有 CA；填 SYSTEM 使用操作系统信任根。只读取路径，不读取或记录 Wallet 内容。": {"en": "The Wallet directory is used for a private CA; enter SYSTEM to use the operating system trust roots. Only the path is read; Wallet contents are not read or logged.", "zh-TW": "Wallet 目錄用於私有 CA；填寫 SYSTEM 會使用作業系統信任根。僅讀取路徑，不會讀取或記錄 Wallet 內容。", "ja": "Wallet ディレクトリはプライベート CA に使用します。SYSTEM を指定すると OS の信頼ストアを使用します。読み取るのはパスのみで、Wallet の内容は読み取らず記録もしません。", "ko": "Wallet 디렉터리는 프라이빗 CA에 사용합니다. SYSTEM을 입력하면 운영 체제 신뢰 루트를 사용합니다. 경로만 읽으며 Wallet 내용은 읽거나 기록하지 않습니다.", "es": "El directorio de Wallet se usa para una CA privada; si escribe SYSTEM, se usa el almacén de confianza del sistema operativo. Solo se lee la ruta, no el contenido de Wallet, que no se registra.", "fr": "Le répertoire Wallet sert aux CA privées ; indiquez SYSTEM pour utiliser les racines de confiance du système d'exploitation. Seul le chemin est lu ; le contenu du Wallet n'est ni lu ni journalisé.", "de": "Das Wallet-Verzeichnis dient privaten CA; SYSTEM verwenden, um die Vertrauenswurzeln des Betriebssystems zu nutzen. Es wird nur der Pfad gelesen, der Inhalt des Wallet wird nicht gelesen oder protokolliert.", "ru": "Каталог Wallet используется для частных CA; укажите SYSTEM, чтобы использовать доверенные корневые сертификаты операционной системы. Считывается только путь, содержимое Wallet не читается и не журналируется.", "pt": "O diretório Wallet serve para CAs privadas; informe SYSTEM para usar as raízes de confiança do sistema operacional. Apenas o caminho é lido; o conteúdo do Wallet não é lido nem registrado em log."},
      "必须与服务器证书的 DN 完全一致；不会记录证书内容。": {"en": "Must exactly match the DN of the server certificate; certificate contents are not logged.", "zh-TW": "必須與伺服器憑證的 DN 完全一致；不會記錄憑證內容。", "ja": "サーバー証明書の DN と完全に一致している必要があります。証明書の内容は記録されません。", "ko": "서버 인증서의 DN과 정확히 일치해야 합니다. 인증서 내용은 기록되지 않습니다.", "es": "Debe coincidir exactamente con el DN del certificado del servidor; el contenido del certificado no se registra.", "fr": "Doit correspondre exactement au DN du certificat du serveur ; le contenu du certificat n'est pas journalisé.", "de": "Muss genau dem DN des Serverzertifikats entsprechen; der Zertifikatsinhalt wird nicht protokolliert.", "ru": "Должен точно совпадать с DN сертификата сервера; содержимое сертификата не журналируется.", "pt": "Deve corresponder exatamente ao DN do certificado do servidor; o conteúdo do certificado não é registrado em log."},
      "禁用不加密；仅加密不验证证书；验证身份会校验 CA 证书链与服务器主机名。当前驱动不支持「只验证 CA、不验证主机名」。": {"en": "Disabled: no encryption; Encrypt only: no certificate verification; Verify identity: checks the CA certificate chain and the server host name. The current driver does not support \"verify CA only, without host name verification\".", "zh-TW": "停用即不加密；僅加密不驗證憑證；驗證身分會檢查 CA 憑證鏈與伺服器主機名稱。目前驅動程式不支援「僅驗證 CA、不驗證主機名稱」。", "ja": "「無効」は暗号化なし、「暗号化のみ」は証明書を検証しません。「身元を検証」では CA 証明書チェーンとサーバーのホスト名を検証します。現在のドライバーは「CA のみを検証し、ホスト名を検証しない」モードに対応していません。", "ko": "사용 안 함은 암호화하지 않으며, 암호화만은 인증서를 검증하지 않습니다. 신원 확인은 CA 인증서 체인과 서버 호스트 이름을 검사합니다. 현재 드라이버는 “CA만 검증하고 호스트 이름은 검증하지 않는” 모드를 지원하지 않습니다.", "es": "Deshabilitado no cifra; solo cifrado no verifica el certificado; la verificación de identidad valida la cadena de CA y el nombre de host del servidor. El controlador actual no admite el modo “verificar solo la CA sin verificar el nombre de host”.", "fr": "Désactivé : aucun chiffrement ; Chiffrement seul : le certificat n'est pas vérifié ; Vérifier l'identité : contrôle la chaîne de CA et le nom d'hôte du serveur. Le pilote actuel ne prend pas en charge « vérifier seulement la CA, sans le nom d'hôte ».", "de": "Deaktiviert: keine Verschlüsselung; Nur verschlüsseln: Zertifikat wird nicht geprüft; Identität prüfen: prüft CA-Kette und Server-Hostname. Der aktuelle Treiber unterstützt „nur CA prüfen, ohne Hostname“ nicht.", "ru": "Отключено: без шифрования; Только шифрование: сертификат не проверяется; Проверка удостоверения: проверяются цепочка CA и имя хоста сервера. Текущий драйвер не поддерживает «проверять только CA без имени хоста».", "pt": "Desativado: sem criptografia; Apenas criptografia: o certificado não é validado; Validar identidade: valida a cadeia de CA e o nome do host do servidor. O driver atual não oferece «validar apenas a CA, sem o nome do host»."},
      "禁用不加密；仅加密不验证证书；验证 CA 只校验证书链；验证身份同时校验证书链与主机名（推荐）。": {"en": "Disabled: no encryption; Encrypt only: no certificate verification; Verify CA: checks only the certificate chain; Verify identity: checks both the chain and the host name (recommended).", "zh-TW": "停用即不加密；僅加密不驗證憑證；驗證 CA 僅檢查憑證鏈；驗證身分同時檢查憑證鏈與主機名稱（建議）。", "ja": "「無効」は暗号化なし、「暗号化のみ」は証明書を検証しません。「CA を検証」は証明書チェーンのみを検証します。「身元を検証」は証明書チェーンとホスト名の両方を検証します（推奨）。", "ko": "사용 안 함은 암호화하지 않으며, 암호화만은 인증서를 검증하지 않습니다. CA 검증은 인증서 체인만 검사합니다. 신원 확인은 인증서 체인과 호스트 이름을 모두 검사합니다(권장).", "es": "Deshabilitado no cifra; solo cifrado no verifica el certificado; verificar CA valida solo la cadena de certificados; verificar identidad valida la cadena y el nombre de host (recomendado).", "fr": "Désactivé : aucun chiffrement ; Chiffrement seul : le certificat n'est pas vérifié ; Vérifier la CA : contrôle uniquement la chaîne de certificats ; Vérifier l'identité : contrôle la chaîne et le nom d'hôte (recommandé).", "de": "Deaktiviert: keine Verschlüsselung; Nur verschlüsseln: Zertifikat wird nicht geprüft; CA prüfen: prüft nur die Zertifikatskette; Identität prüfen: prüft Zertifikatskette und Hostname (empfohlen).", "ru": "Отключено: без шифрования; Только шифрование: сертификат не проверяется; Проверка CA: проверяется только цепочка сертификатов; Проверка удостоверения: проверяются цепочка и имя хоста (рекомендуется).", "pt": "Desativado: sem criptografia; Apenas criptografia: o certificado não é validado; Validar CA: valida apenas a cadeia de certificados; Validar identidade: valida a cadeia e o nome do host (recomendado)."},
      "仅加密：不验证服务端证书，无法防止服务器冒充。": {"en": "Encrypt only: the server certificate is not verified, so server impersonation cannot be prevented.", "zh-TW": "僅加密：不驗證伺服器憑證，無法防止伺服器冒充。", "ja": "暗号化のみ: サーバー証明書を検証しないため、サーバーのなりすましを防げません。", "ko": "암호화만: 서버 인증서를 검증하지 않으므로 서버 위장을 막을 수 없습니다.", "es": "Solo cifrado: no verifica el certificado del servidor, por lo que no evita la suplantación del servidor.", "fr": "Chiffrement seul : le certificat du serveur n'est pas vérifié, une usurpation du serveur reste possible.", "de": "Nur verschlüsseln: Das Serverzertifikat wird nicht geprüft, eine Server-Imitation lässt sich nicht verhindern.", "ru": "Только шифрование: сертификат сервера не проверяется, подмена сервера не исключена.", "pt": "Apenas criptografia: o certificado do servidor não é validado, não há proteção contra personificação do servidor."},
      "未启用 TLS：凭据与查询结果可能以明文传输。": {"en": "TLS not enabled: credentials and query results may be transmitted in plain text.", "zh-TW": "未啟用 TLS：認證資料與查詢結果可能以明文傳輸。", "ja": "TLS が無効です。認証情報とクエリ結果が平文で送信される可能性があります。", "ko": "TLS가 활성화되지 않았습니다. 자격 증명과 쿼리 결과가 평문으로 전송될 수 있습니다.", "es": "TLS no está habilitado: las credenciales y los resultados de las consultas pueden transmitirse en texto plano.", "fr": "TLS non activé : les identifiants et les résultats de requête peuvent être transmis en clair.", "de": "TLS nicht aktiviert: Anmeldedaten und Abfrageergebnisse können im Klartext übertragen werden.", "ru": "TLS не включён: учётные данные и результаты запросов могут передаваться в открытом виде.", "pt": "TLS não habilitado: as credenciais e os resultados de consulta podem ser transmitidos em texto claro."},
      "验证证书链，但不校验主机名。": {"en": "Verifies the certificate chain but not the host name.", "zh-TW": "驗證憑證鏈，但不檢查主機名稱。", "ja": "証明書チェーンを検証しますが、ホスト名は検証しません。", "ko": "인증서 체인을 검증하지만 호스트 이름은 검사하지 않습니다.", "es": "Verifica la cadena de certificados, pero no el nombre de host.", "fr": "Contrôle la chaîne de certificats, mais pas le nom d'hôte.", "de": "Prüft die Zertifikatskette, aber nicht den Hostnamen.", "ru": "Проверяет цепочку сертификатов, но не имя хоста.", "pt": "Valida a cadeia de certificados, mas não o nome do host."},
      "证书主机名与连接地址不一致时使用，例如经 SSH 隧道或负载均衡。": {"en": "Use when the certificate host name differs from the connection address, for example behind an SSH tunnel or a load balancer.", "zh-TW": "當憑證主機名稱與連線位址不一致時使用，例如經由 SSH 通道或負載平衡。", "ja": "証明書のホスト名が接続先と一致しない場合に使用します。たとえば SSH トンネルやロードバランサー経由の接続です。", "ko": "인증서의 호스트 이름이 연결 주소와 일치하지 않을 때 사용합니다. 예: SSH 터널 또는 로드 밸런서 경유.", "es": "Se usa cuando el nombre de host del certificado no coincide con la dirección de conexión, por ejemplo a través de un túnel SSH o un balanceador de carga.", "fr": "À utiliser lorsque le nom d'hôte du certificat diffère de l'adresse de connexion, par exemple via un tunnel SSH ou un répartiteur de charge.", "de": "Verwenden, wenn der Zertifikats-Hostname von der Verbindungsadresse abweicht, etwa über einen SSH-Tunnel oder einen Load Balancer.", "ru": "Используйте, если имя хоста в сертификате не совпадает с адресом подключения, например при туннеле SSH или балансировщике нагрузки.", "pt": "Use quando o nome do host do certificado não coincidir com o endereço de conexão, por exemplo via túnel SSH ou balanceador de carga."},
      "留空使用系统信任根；只读取文件，不记录证书内容。": {"en": "Leave empty to use the system trust roots; only the file is read, and certificate contents are not logged.", "zh-TW": "留空則使用系統信任根；僅讀取檔案，不會記錄憑證內容。", "ja": "空欄の場合はシステムの信頼ストアを使用します。ファイルを読み取るのみで、証明書の内容は記録しません。", "ko": "비워 두면 시스템 신뢰 루트를 사용합니다. 파일만 읽으며 인증서 내용은 기록하지 않습니다.", "es": "Si se deja vacío, se usa el almacén de confianza del sistema; solo se lee el archivo y no se registra el contenido del certificado.", "fr": "Laisser vide pour utiliser les racines de confiance du système ; seul le fichier est lu, le contenu du certificat n'est pas journalisé.", "de": "Leer lassen, um die Vertrauenswurzeln des Systems zu verwenden; die Datei wird nur gelesen, der Zertifikatsinhalt nicht protokolliert.", "ru": "Оставьте пустым, чтобы использовать доверенные корневые сертификаты системы; файл только читается, содержимое сертификата не журналируется.", "pt": "Deixe em branco para usar as raízes de confiança do sistema; apenas o arquivo é lido, o conteúdo do certificado não é registrado em log."},
      "双向 TLS 使用；与客户端私钥成对提供。": {"en": "Used for mutual TLS; provide it together with the client private key.", "zh-TW": "用於雙向 TLS；需與用戶端私密金鑰成對提供。", "ja": "相互 TLS で使用します。クライアント秘密鍵とペアで指定します。", "ko": "상호 TLS에 사용합니다. 클라이언트 개인 키와 쌍으로 제공합니다.", "es": "Se usa en TLS mutuo; se proporciona junto con la clave privada del cliente.", "fr": "Utilisé pour le TLS mutuel ; à fournir avec la clé privée du client.", "de": "Für gegenseitiges TLS; zusammen mit dem privaten Clientschlüssel angeben.", "ru": "Используется для взаимного TLS; указывается вместе с закрытым ключом клиента.", "pt": "Usado para TLS mútuo; informe junto com a chave privada do cliente."},
      "双向 TLS 使用；与客户端证书成对提供，私钥内容不会写入日志。": {"en": "Used for mutual TLS; provide it together with the client certificate. Private key contents are never written to logs.", "zh-TW": "用於雙向 TLS；需與用戶端憑證成對提供，私密金鑰內容不會寫入日誌。", "ja": "相互 TLS で使用します。クライアント証明書とペアで指定し、秘密鍵の内容はログに書き込まれません。", "ko": "상호 TLS에 사용합니다. 클라이언트 인증서와 쌍으로 제공하며 개인 키 내용은 로그에 기록되지 않습니다.", "es": "Se usa en TLS mutuo; se proporciona junto con el certificado del cliente y el contenido de la clave privada no se escribe en los registros.", "fr": "Utilisé pour le TLS mutuel ; à fournir avec le certificat client, le contenu de la clé privée n'est jamais journalisé.", "de": "Für gegenseitiges TLS; zusammen mit dem Clientzertifikat angeben, der Inhalt des privaten Schlüssels wird nicht protokolliert.", "ru": "Используется для взаимного TLS; указывается вместе с сертификатом клиента, содержимое закрытого ключа не журналируется.", "pt": "Usado para TLS mútuo; informe junto com o certificado do cliente, o conteúdo da chave privada não é registrado em log."},
      "仅用于本次「测试连接」，不会写入连接配置；长期使用请填写私钥口令凭据引用。": {"en": "Used only for this \"Test connection\" and not written to the connection configuration; for ongoing use, enter a private key passphrase credential reference.", "zh-TW": "僅用於本次「測試連線」，不會寫入連線設定；長期使用請填寫私密金鑰口令認證資料參照。", "ja": "今回の「接続テスト」にのみ使用され、接続設定には書き込まれません。継続的に使用する場合は、秘密鍵パスフレーズの認証情報参照を入力してください。", "ko": "이번 “연결 테스트”에만 사용되며 연결 설정에 기록되지 않습니다. 계속 사용하려면 개인 키 암호 자격 증명 참조를 입력하십시오.", "es": "Solo se usa para esta “Prueba de conexión” y no se guarda en la configuración de la conexión; para un uso continuado, indique la referencia de credencial de la frase de contraseña de la clave privada.", "fr": "Utilisé uniquement pour ce « Test de connexion » et non écrit dans la configuration de connexion ; pour un usage durable, indiquez une référence d'identifiant pour le mot de passe de la clé privée.", "de": "Gilt nur für diesen „Verbindung testen“-Vorgang und wird nicht in die Verbindungskonfiguration geschrieben; für dauerhafte Nutzung eine Anmeldedaten-Referenz für die Passphrase des privaten Schlüssels angeben.", "ru": "Используется только для текущей «Проверки подключения» и не записывается в конфигурацию подключения; для постоянного использования укажите ссылку на учётные данные пароля закрытого ключа.", "pt": "Usado apenas neste «Testar conexão» e não é gravado na configuração de conexão; para uso contínuo, informe uma referência de credencial para a senha da chave privada."},
      "可选；私钥口令已保存时为 DSH 凭据引用，与私钥路径成对使用。": {"en": "Optional; when the private key passphrase is already saved, this is a DSH credential reference, used together with the private key path.", "zh-TW": "選填；私密金鑰口令已儲存時為 DSH 認證資料參照，需與私密金鑰路徑搭配使用。", "ja": "任意です。秘密鍵のパスフレーズが保存済みの場合は DSH 認証情報の参照となり、秘密鍵のパスとペアで使用します。", "ko": "선택 사항입니다. 개인 키 암호가 이미 저장된 경우 DSH 자격 증명 참조이며 개인 키 경로와 쌍으로 사용합니다.", "es": "Opcional; si la frase de contraseña de la clave privada ya está guardada, es una referencia de credencial de DSH que se usa junto con la ruta de la clave privada.", "fr": "Facultatif ; si le mot de passe de la clé privée est enregistré, il s'agit d'une référence d'identifiant DSH, utilisée avec le chemin de la clé privée.", "de": "Optional; wenn die Passphrase des privaten Schlüssels gespeichert ist, ist dies eine DSH-Anmeldedaten-Referenz, die zusammen mit dem Pfad des privaten Schlüssels verwendet wird.", "ru": "Необязательно; если пароль закрытого ключа сохранён, это ссылка на учётные данные DSH, используемая вместе с путём закрытого ключа.", "pt": "Opcional; se a senha da chave privada estiver salva, trata-se de uma referência de credencial DSH, usada junto com o caminho da chave privada."},
      "启用后配置跳板机、凭据与主机指纹；SSH 账号与数据库账号分开保存。": {"en": "When enabled, configure the jump host, credentials and host fingerprint; the SSH account and the database account are stored separately.", "zh-TW": "啟用後請設定跳板主機、認證資料與主機指紋；SSH 帳號與資料庫帳號分開儲存。", "ja": "有効にすると、踏み台ホスト、認証情報、ホスト指紋を設定します。SSH アカウントとデータベース アカウントは別々に保存されます。", "ko": "활성화하면 점프 호스트, 자격 증명, 호스트 지문을 설정합니다. SSH 계정과 데이터베이스 계정은 별도로 저장됩니다.", "es": "Si se habilita, configure el host de salto, las credenciales y la huella del host; la cuenta SSH y la cuenta de base de datos se guardan por separado.", "fr": "Une fois activé, configure le bastion, les identifiants et l'empreinte de l'hôte ; le compte SSH est enregistré séparément du compte de base de données.", "de": "Wenn aktiviert, werden Sprungserver, Anmeldedaten und Host-Fingerabdruck konfiguriert; das SSH-Konto wird getrennt vom Datenbankkonto gespeichert.", "ru": "При включении настраиваются промежуточный сервер, учётные данные и отпечаток хоста; учётная запись SSH хранится отдельно от учётной записи базы данных.", "pt": "Quando ativado, configura o servidor de salto, as credenciais e a impressão digital do host; a conta SSH é salva separadamente da conta do banco de dados."},
      "跳板机的主机名或 IP。": {"en": "Host name or IP of the jump host.", "zh-TW": "跳板主機的主機名稱或 IP。", "ja": "踏み台ホストのホスト名または IP です。", "ko": "점프 호스트의 호스트 이름 또는 IP입니다.", "es": "Nombre de host o IP del host de salto.", "fr": "Nom d'hôte ou IP du bastion.", "de": "Hostname oder IP des Sprungservers.", "ru": "Имя хоста или IP промежуточного сервера.", "pt": "Nome do host ou IP do servidor de salto."},
      "默认 22。": {"en": "Default 22.", "zh-TW": "預設 22。", "ja": "デフォルトは 22 です。", "ko": "기본값은 22입니다.", "es": "Predeterminado: 22.", "fr": "22 par défaut.", "de": "Standard: 22.", "ru": "По умолчанию 22.", "pt": "Padrão: 22."},
      "密码认证把 SSH 密码保存为 DSH 凭据；私钥认证需要本机可读的私钥文件。": {"en": "Password authentication stores the SSH password as a DSH credential; key authentication requires a private key file readable on this machine.", "zh-TW": "密碼驗證會把 SSH 密碼儲存為 DSH 認證資料；私密金鑰驗證需要本機可讀取的私密金鑰檔案。", "ja": "パスワード認証では SSH パスワードを DSH 認証情報として保存します。秘密鍵認証ではローカルから読み取り可能な秘密鍵ファイルが必要です。", "ko": "비밀번호 인증은 SSH 비밀번호를 DSH 자격 증명으로 저장합니다. 개인 키 인증은 로컬에서 읽을 수 있는 개인 키 파일이 필요합니다.", "es": "La autenticación por contraseña guarda la contraseña SSH como credencial de DSH; la autenticación con clave privada requiere un archivo de clave privada legible localmente.", "fr": "L'authentification par mot de passe enregistre le mot de passe SSH comme identifiant DSH ; l'authentification par clé nécessite un fichier de clé privée lisible localement.", "de": "Bei der Passwortauthentifizierung wird das SSH-Passwort als DSH-Anmeldedaten gespeichert; die Schlüsselauthentifizierung erfordert eine lokal lesbare Datei mit dem privaten Schlüssel.", "ru": "При аутентификации по паролю пароль SSH сохраняется как учётные данные DSH; аутентификация по ключу требует локально доступного файла закрытого ключа.", "pt": "A autenticação por senha salva a senha SSH como credencial DSH; a autenticação por chave exige um arquivo de chave privada legível localmente."},
      "本机可读的绝对路径；私钥内容不会进入日志。": {"en": "An absolute path readable on this machine; private key contents are never written to logs.", "zh-TW": "本機可讀取的絕對路徑；私密金鑰內容不會寫入日誌。", "ja": "ローカルから読み取り可能な絶対パスです。秘密鍵の内容はログに出力されません。", "ko": "로컬에서 읽을 수 있는 절대 경로입니다. 개인 키 내용은 로그에 남지 않습니다.", "es": "Ruta absoluta legible localmente; el contenido de la clave privada no se incluye en los registros.", "fr": "Chemin absolu lisible localement ; le contenu de la clé privée n'apparaît pas dans les journaux.", "de": "Lokal lesbarer absoluter Pfad; der Inhalt des privaten Schlüssels erscheint nicht in Protokollen.", "ru": "Абсолютный путь, доступный для чтения локально; содержимое закрытого ключа не попадает в журналы.", "pt": "Caminho absoluto legível localmente; o conteúdo da chave privada não vai para os logs."},
      "保存到 DSH 凭据，不写入项目配置。": {"en": "Saved to DSH credentials, not written to the project configuration.", "zh-TW": "儲存至 DSH 認證資料，不寫入專案設定。", "ja": "DSH 認証情報に保存し、プロジェクト設定には書き込みません。", "ko": "DSH 자격 증명에 저장하며 프로젝트 설정에는 기록하지 않습니다.", "es": "Se guarda en las credenciales de DSH, no en la configuración del proyecto.", "fr": "Enregistré dans les identifiants DSH, pas dans la configuration du projet.", "de": "Wird in den DSH-Anmeldedaten gespeichert, nicht in der Projektkonfiguration.", "ru": "Сохраняется в учётных данных DSH, не записывается в конфигурацию проекта.", "pt": "Salvo nas credenciais DSH, não na configuração do projeto."},
      "与数据库密码无关；保存后可在后续连接中复用。": {"en": "Unrelated to the database password; once saved, it can be reused in later connections.", "zh-TW": "與資料庫密碼無關；儲存後可在後續連線中重複使用。", "ja": "データベースのパスワードとは関係ありません。保存後は以降の接続で再利用できます。", "ko": "데이터베이스 비밀번호와는 무관합니다. 저장 후 이후 연결에서 재사용할 수 있습니다.", "es": "No tiene relación con la contraseña de la base de datos; una vez guardada, se puede reutilizar en conexiones posteriores.", "fr": "Indépendant du mot de passe de la base de données ; une fois enregistré, il peut être réutilisé lors des connexions suivantes.", "de": "Unabhängig vom Datenbankpasswort; nach dem Speichern für spätere Verbindungen wiederverwendbar.", "ru": "Не связан с паролем базы данных; после сохранения используется повторно в последующих подключениях.", "pt": "Independente da senha do banco de dados; após salvo, pode ser reutilizado nas conexões seguintes."},
      "加密私钥必填；保存为 DSH 凭据，不写入项目配置。": {"en": "Required for encrypted private keys; saved as a DSH credential, not written to the project configuration.", "zh-TW": "加密私密金鑰必填；儲存為 DSH 認證資料，不寫入專案設定。", "ja": "暗号化された秘密鍵では必須です。DSH 認証情報として保存し、プロジェクト設定には書き込みません。", "ko": "암호화된 개인 키에는 필수입니다. DSH 자격 증명으로 저장하며 프로젝트 설정에는 기록하지 않습니다.", "es": "Obligatorio para claves privadas cifradas; se guarda como credencial de DSH y no en la configuración del proyecto.", "fr": "Obligatoire pour une clé privée chiffrée ; enregistré comme identifiant DSH, pas dans la configuration du projet.", "de": "Bei verschlüsseltem privatem Schlüssel erforderlich; wird als DSH-Anmeldedaten gespeichert, nicht in der Projektkonfiguration.", "ru": "Обязательно для зашифрованного закрытого ключа; сохраняется как учётные данные DSH, не записывается в конфигурацию проекта.", "pt": "Obrigatório para chave privada criptografada; salvo como credencial DSH, não na configuração do projeto."},
      "未知主机密钥不会被自动信任；首次连接请先获取指纹。": {"en": "Unknown host keys are not trusted automatically; fetch the fingerprint before the first connection.", "zh-TW": "未知主機金鑰不會自動信任；首次連線請先取得指紋。", "ja": "未知のホスト鍵は自動的に信頼されません。初回接続時は先に指紋を取得してください。", "ko": "알 수 없는 호스트 키는 자동으로 신뢰되지 않습니다. 처음 연결할 때는 먼저 지문을 가져오십시오.", "es": "Las claves de host desconocidas no se confían automáticamente; en la primera conexión, obtenga primero la huella.", "fr": "Une clé d'hôte inconnue n'est jamais approuvée automatiquement ; pour la première connexion, récupérez d'abord l'empreinte.", "de": "Unbekannte Hostschlüssel werden nicht automatisch vertraut; bei der ersten Verbindung zuerst den Fingerabdruck abrufen.", "ru": "Неизвестные ключи хоста не принимаются автоматически; при первом подключении сначала получите отпечаток.", "pt": "Chaves de host desconhecidas não são confiadas automaticamente; na primeira conexão, obtenha a impressão digital primeiro."},
      "指纹用于确认跳板机身份，防止中间人；点击「获取指纹」后核对再保存。": {"en": "The fingerprint confirms the jump host identity and prevents man-in-the-middle attacks; click \"Get fingerprint\", verify it, then save.", "zh-TW": "指紋用於確認跳板主機身分，防止中間人攻擊；點選「取得指紋」後核對再儲存。", "ja": "指紋は踏み台ホストの身元を確認し、中間者攻撃を防ぐために使用します。「指紋を取得」をクリックして確認してから保存してください。", "ko": "지문은 점프 호스트의 신원을 확인하고 중간자 공격을 방지하는 데 사용합니다. “지문 가져오기”를 클릭해 확인한 후 저장하십시오.", "es": "La huella confirma la identidad del host de salto y evita ataques de intermediario; haga clic en “Obtener huella”, verifíquela y luego guarde.", "fr": "L'empreinte confirme l'identité du bastion et prévient les attaques de l'intermédiaire ; cliquez sur « Obtenir l'empreinte », vérifiez, puis enregistrez.", "de": "Der Fingerabdruck bestätigt die Identität des Sprungservers und schützt vor Man-in-the-Middle-Angriffen; auf „Fingerabdruck abrufen“ klicken, prüfen und dann speichern.", "ru": "Отпечаток подтверждает подлинность промежуточного сервера и защищает от атаки «человек посередине»; нажмите «Получить отпечаток», сверьте и сохраните.", "pt": "A impressão digital confirma a identidade do servidor de salto e evita ataques de intermediário; clique em «Obter impressão digital», confira e salve."},
      "可选；留空使用上方数据库主机名。": {"en": "Optional; leave empty to use the database host name above.", "zh-TW": "選填；留空則使用上方的資料庫主機名稱。", "ja": "任意です。空欄の場合は上記のデータベース ホスト名を使用します。", "ko": "선택 사항입니다. 비워 두면 위의 데이터베이스 호스트 이름을 사용합니다.", "es": "Opcional; si se deja vacío, se usa el nombre de host de la base de datos indicado arriba.", "fr": "Facultatif ; laisser vide pour utiliser le nom d'hôte de base de données indiqué ci-dessus.", "de": "Optional; leer lassen, um den oben angegebenen Datenbank-Hostnamen zu verwenden.", "ru": "Необязательно; оставьте пустым, чтобы использовать указанное выше имя хоста базы данных.", "pt": "Opcional; deixe em branco para usar o nome do host do banco de dados informado acima."},
      "可选；留空使用上方数据库端口。": {"en": "Optional; leave empty to use the database port above.", "zh-TW": "選填；留空則使用上方的資料庫連接埠。", "ja": "任意です。空欄の場合は上記のデータベース ポートを使用します。", "ko": "선택 사항입니다. 비워 두면 위의 데이터베이스 포트를 사용합니다.", "es": "Opcional; si se deja vacío, se usa el puerto de la base de datos indicado arriba.", "fr": "Facultatif ; laisser vide pour utiliser le port de base de données indiqué ci-dessus.", "de": "Optional; leer lassen, um den oben angegebenen Datenbankport zu verwenden.", "ru": "Необязательно; оставьте пустым, чтобы использовать указанный выше порт базы данных.", "pt": "Opcional; deixe em branco para usar a porta do banco de dados informada acima."},
      "1000-120000；默认 15000。": {"en": "1000-120000; default 15000.", "zh-TW": "1000-120000；預設 15000。", "ja": "1000-120000。デフォルトは 15000 です。", "ko": "1000-120000. 기본값은 15000입니다.", "es": "1000-120000; predeterminado 15000.", "fr": "1000-120000 ; 15000 par défaut.", "de": "1000-120000; Standard 15000.", "ru": "1000-120000; по умолчанию 15000.", "pt": "1000-120000; padrão 15000."},
      "1000-120000；留空使用宿主默认值。": {"en": "1000-120000; leave empty to use the host default.", "zh-TW": "1000-120000；留空則使用宿主預設值。", "ja": "1000-120000。空欄の場合はホストのデフォルト値を使用します。", "ko": "1000-120000. 비워 두면 호스트 기본값을 사용합니다.", "es": "1000-120000; si se deja vacío, se usa el valor predeterminado del host.", "fr": "1000-120000 ; laisser vide pour utiliser la valeur par défaut de l'hôte.", "de": "1000-120000; leer lassen, um den Standardwert des Hosts zu verwenden.", "ru": "1000-120000; оставьте пустым, чтобы использовать значение по умолчанию хоста.", "pt": "1000-120000; deixe em branco para usar o valor padrão do host."},
      "1000-600000；留空使用宿主默认值。": {"en": "1000-600000; leave empty to use the host default.", "zh-TW": "1000-600000；留空則使用宿主預設值。", "ja": "1000-600000。空欄の場合はホストのデフォルト値を使用します。", "ko": "1000-600000. 비워 두면 호스트 기본값을 사용합니다.", "es": "1000-600000; si se deja vacío, se usa el valor predeterminado del host.", "fr": "1000-600000 ; laisser vide pour utiliser la valeur par défaut de l'hôte.", "de": "1000-600000; leer lassen, um den Standardwert des Hosts zu verwenden.", "ru": "1000-600000; оставьте пустым, чтобы использовать значение по умолчанию хоста.", "pt": "1000-600000; deixe em branco para usar o valor padrão do host."},
      "PostgreSQL / SQL Server / Oracle 的默认 schema；MySQL 不支持该字段。": {"en": "Default schema for PostgreSQL / SQL Server / Oracle; MySQL does not support this field.", "zh-TW": "PostgreSQL / SQL Server / Oracle 的預設 schema；MySQL 不支援此欄位。", "ja": "PostgreSQL / SQL Server / Oracle のデフォルト schema です。MySQL はこのフィールドに対応していません。", "ko": "PostgreSQL / SQL Server / Oracle의 기본 schema입니다. MySQL은 이 필드를 지원하지 않습니다.", "es": "schema predeterminado de PostgreSQL / SQL Server / Oracle; MySQL no admite este campo.", "fr": "schema par défaut pour PostgreSQL / SQL Server / Oracle ; MySQL ne prend pas en charge ce champ.", "de": "Standard-schema für PostgreSQL / SQL Server / Oracle; MySQL unterstützt dieses Feld nicht.", "ru": "schema по умолчанию для PostgreSQL / SQL Server / Oracle; MySQL не поддерживает это поле.", "pt": "schema padrão para PostgreSQL / SQL Server / Oracle; o MySQL não oferece suporte a este campo."},
      "。值会传给内置驱动；未知参数会被服务端拒绝。": {"en": ". Values are passed to the built-in driver; unknown parameters are rejected by the server.", "zh-TW": "。值會傳給內建驅動程式；未知參數會被伺服器拒絕。", "ja": "。値は内蔵ドライバーに渡されます。不明なパラメーターはサーバー側で拒否されます。", "ko": ". 값은 내장 드라이버에 전달됩니다. 알 수 없는 매개 변수는 서버에서 거부됩니다.", "es": ". El valor se pasa al controlador integrado; el servidor rechaza los parámetros desconocidos.", "fr": ". La valeur est transmise au pilote intégré ; les paramètres inconnus sont refusés par le serveur.", "de": ". Der Wert wird an den integrierten Treiber übergeben; unbekannte Parameter werden vom Server abgelehnt.", "ru": ". Значение передаётся встроенному драйверу; неизвестные параметры отклоняются сервером.", "pt": ". O valor é passado ao driver integrado; parâmetros desconhecidos são recusados pelo servidor."},
      "TNS Alias 需要 tnsnames.ora 所在目录。": {"en": "TNS Alias requires the directory containing tnsnames.ora.", "zh-TW": "TNS Alias 需要 tnsnames.ora 所在目錄。", "ja": "TNS Alias には tnsnames.ora のあるディレクトリが必要です。", "ko": "TNS Alias에는 tnsnames.ora가 있는 디렉터리가 필요합니다.", "es": "TNS Alias requiere el directorio donde se encuentra tnsnames.ora.", "fr": "TNS Alias nécessite le répertoire contenant tnsnames.ora.", "de": "TNS Alias erfordert das Verzeichnis mit tnsnames.ora.", "ru": "TNS Alias требует каталога с tnsnames.ora.", "pt": "TNS Alias exige o diretório onde está o tnsnames.ora."},
      "tedious 不提供 SSPI 集成认证，当前只支持 SQL 登录。": {"en": "tedious does not provide SSPI integrated authentication; only SQL login is currently supported.", "zh-TW": "tedious 不提供 SSPI 整合驗證，目前僅支援 SQL 登入。", "ja": "tedious は SSPI 統合認証を提供しないため、現在は SQL ログインのみに対応しています。", "ko": "tedious는 SSPI 통합 인증을 제공하지 않으므로 현재 SQL 로그인만 지원합니다.", "es": "tedious no ofrece autenticación integrada SSPI, por lo que actualmente solo se admite el inicio de sesión SQL.", "fr": "tedious ne fournit pas l'authentification intégrée SSPI ; seule l'authentification SQL est prise en charge pour l'instant.", "de": "tedious bietet keine integrierte SSPI-Authentifizierung; derzeit wird nur die SQL-Anmeldung unterstützt.", "ru": "tedious не поддерживает встроенную аутентификацию SSPI; сейчас поддерживается только вход через SQL.", "pt": "tedious não oferece autenticação integrada SSPI; no momento, apenas o logon SQL é suportado."},
      "仅支持：": {"en": "Only supported: ", "zh-TW": "僅支援：", "ja": "サポート対象：", "ko": "지원 대상:", "es": "Solo se admite:", "fr": "Pris en charge uniquement :", "de": "Nur unterstützt:", "ru": "Поддерживается только:", "pt": "Somente suportado:"},
      "字段说明": {"en": "Field description", "zh-TW": "欄位說明", "ja": "フィールドの説明", "ko": "필드 설명", "es": "Descripción del campo", "fr": "Description du champ", "de": "Feldbeschreibung", "ru": "Описание поля", "pt": "Descrição do campo"},
      "启用": {"en": "Enable", "zh-TW": "啟用", "ja": "有効にする", "ko": "활성화", "es": "Habilitar", "fr": "Activer", "de": "Aktivieren", "ru": "Включить", "pt": "Ativar"},
      "内置驱动 mysql2": {"en": "Built-in driver mysql2", "zh-TW": "內建驅動 mysql2", "ja": "組み込みドライバー mysql2", "ko": "내장 드라이버 mysql2", "es": "Controlador integrado mysql2", "fr": "Pilote intégré mysql2", "de": "Integrierter Treiber mysql2", "ru": "Встроенный драйвер mysql2", "pt": "Driver integrado mysql2"},
      "内置驱动 pg": {"en": "Built-in driver pg", "zh-TW": "內建驅動 pg", "ja": "組み込みドライバー pg", "ko": "내장 드라이버 pg", "es": "Controlador integrado pg", "fr": "Pilote intégré pg", "de": "Integrierter Treiber pg", "ru": "Встроенный драйвер pg", "pt": "Driver integrado pg"},
      "内置驱动 SQL Server（tedious）": {"en": "Built-in driver SQL Server (tedious)", "zh-TW": "內建驅動 SQL Server（tedious）", "ja": "組み込みドライバー SQL Server（tedious）", "ko": "내장 드라이버 SQL Server(tedious)", "es": "Controlador integrado SQL Server (tedious)", "fr": "Pilote intégré SQL Server (tedious)", "de": "Integrierter Treiber SQL Server (tedious)", "ru": "Встроенный драйвер SQL Server (tedious)", "pt": "Driver integrado SQL Server (tedious)"},
      "内置驱动 Oracle Thin": {"en": "Built-in driver Oracle Thin", "zh-TW": "內建驅動 Oracle Thin", "ja": "組み込みドライバー Oracle Thin", "ko": "내장 드라이버 Oracle Thin", "es": "Controlador integrado Oracle Thin", "fr": "Pilote intégré Oracle Thin", "de": "Integrierter Treiber Oracle Thin", "ru": "Встроенный драйвер Oracle Thin", "pt": "Driver integrado Oracle Thin"},
      "内置驱动 node:sqlite": {"en": "Built-in driver node:sqlite", "zh-TW": "內建驅動 node:sqlite", "ja": "組み込みドライバー node:sqlite", "ko": "내장 드라이버 node:sqlite", "es": "Controlador integrado node:sqlite", "fr": "Pilote intégré node:sqlite", "de": "Integrierter Treiber node:sqlite", "ru": "Встроенный драйвер node:sqlite", "pt": "Driver integrado node:sqlite"},
      "命令行兼容模式": {"en": "Command-line compatibility mode", "zh-TW": "命令列相容模式", "ja": "コマンドライン互換モード", "ko": "명령줄 호환 모드", "es": "Modo de compatibilidad de línea de comandos", "fr": "Mode de compatibilité ligne de commande", "de": "Kommandozeilen-Kompatibilitätsmodus", "ru": "Режим совместимости с командной строкой", "pt": "Modo de compatibilidade de linha de comando"},
      "验证服务器证书": {"en": "Server certificate verified", "zh-TW": "已驗證伺服器憑證", "ja": "サーバー証明書検証済み", "ko": "서버 인증서 확인됨", "es": "Certificado del servidor verificado", "fr": "Certificat du serveur vérifié", "de": "Serverzertifikat verifiziert", "ru": "Сертификат сервера проверен", "pt": "Certificado do servidor verificado"},
      "验证 CA 证书": {"en": "CA certificate verified", "zh-TW": "已驗證 CA 憑證", "ja": "CA 証明書検証済み", "ko": "CA 인증서 확인됨", "es": "Certificado de CA verificado", "fr": "Certificat CA vérifié", "de": "CA-Zertifikat verifiziert", "ru": "Сертификат CA проверен", "pt": "Certificado CA verificado"},
      "未验证服务器身份": {"en": "Server identity not verified", "zh-TW": "未驗證伺服器身分", "ja": "サーバー識別情報が未検証", "ko": "서버 신원 미확인", "es": "Identidad del servidor no verificada", "fr": "Identité du serveur non vérifiée", "de": "Serveridentität nicht verifiziert", "ru": "Идентичность сервера не проверена", "pt": "Identidade do servidor não verificada"},
      "明文连接": {"en": "Plaintext connection", "zh-TW": "明文連線", "ja": "平文接続", "ko": "평문 연결", "es": "Conexión en texto claro", "fr": "Connexion en clair", "de": "Unverschlüsselte Verbindung", "ru": "Незашифрованное соединение", "pt": "Conexão em texto simples"},
      "不接管（CLI）": {"en": "Not managed (CLI)", "zh-TW": "交由 CLI 自行管理", "ja": "管理対象外（CLI）", "ko": "관리되지 않음(CLI)", "es": "No gestionado (CLI)", "fr": "Non géré (CLI)", "de": "Nicht verwaltet (CLI)", "ru": "Не управляется (CLI)", "pt": "Não gerenciado (CLI)"},
      "已加密": {"en": "Encrypted", "zh-TW": "已加密", "ja": "暗号化済み", "ko": "암호화됨", "es": "Cifrado", "fr": "Chiffré", "de": "Verschlüsselt", "ru": "Зашифровано", "pt": "Criptografado"},
      "默认": {"en": "Default", "zh-TW": "預設", "ja": "既定", "ko": "기본값", "es": "Predeterminado", "fr": "Par défaut", "de": "Standard", "ru": "По умолчанию", "pt": "Padrão"},
      "已自定义": {"en": "Customized", "zh-TW": "已自訂", "ja": "カスタマイズ済み", "ko": "사용자 지정됨", "es": "Personalizado", "fr": "Personnalisé", "de": "Angepasst", "ru": "Настроено вручную", "pt": "Personalizado"},
      "不适用": {"en": "Not applicable", "zh-TW": "不適用", "ja": "該当なし", "ko": "해당 없음", "es": "No aplicable", "fr": "Non applicable", "de": "Nicht zutreffend", "ru": "Не применимо", "pt": "Não aplicável"},
      "未填写": {"en": "Not set", "zh-TW": "未填寫", "ja": "未入力", "ko": "설정되지 않음", "es": "Sin definir", "fr": "Non renseigné", "de": "Nicht festgelegt", "ru": "Не задано", "pt": "Não definido"},
      "已被禁用": {"en": "Disabled by administrator", "zh-TW": "已被停用", "ja": "管理者により無効", "ko": "관리자에 의해 비활성화됨", "es": "Deshabilitado por el administrador", "fr": "Désactivé par l'administrateur", "de": "Vom Administrator deaktiviert", "ru": "Отключено администратором", "pt": "Desativado pelo administrador"},
      "未安装客户端": {"en": "Client not installed", "zh-TW": "未安裝用戶端", "ja": "クライアント未インストール", "ko": "클라이언트 미설치", "es": "Cliente no instalado", "fr": "Client non installé", "de": "Client nicht installiert", "ru": "Клиент не установлен", "pt": "Cliente não instalado"},
      "驱动加载失败": {"en": "Driver failed to load", "zh-TW": "驅動程式載入失敗", "ja": "ドライバーの読み込みに失敗", "ko": "드라이버 로드 실패", "es": "Error al cargar el controlador", "fr": "Échec du chargement du pilote", "de": "Treiber konnte nicht geladen werden", "ru": "Не удалось загрузить драйвер", "pt": "Falha ao carregar o driver"},
      "当前运行时不支持": {"en": "Unsupported by this runtime", "zh-TW": "目前執行環境不支援", "ja": "このランタイムでは非対応", "ko": "이 런타임에서 지원되지 않음", "es": "No compatible con este entorno de ejecución", "fr": "Non pris en charge par cet environnement d'exécution", "de": "Von dieser Laufzeitumgebung nicht unterstützt", "ru": "Не поддерживается текущей средой выполнения", "pt": "Não suportado por este ambiente de execução"},
      "数据库版本不兼容": {"en": "Incompatible database version", "zh-TW": "資料庫版本不相容", "ja": "データベースのバージョン非互換", "ko": "데이터베이스 버전 비호환", "es": "Versión de base de datos incompatible", "fr": "Version de base de données incompatible", "de": "Datenbankversion nicht kompatibel", "ru": "Несовместимая версия базы данных", "pt": "Versão do banco de dados incompatível"},
      "连接超时（毫秒）": {"en": "Connect timeout (ms)", "zh-TW": "連線逾時（毫秒）", "ja": "接続タイムアウト（ミリ秒）", "ko": "연결 제한 시간(밀리초)", "es": "Tiempo de espera de conexión (ms)", "fr": "Délai de connexion (ms)", "de": "Verbindungstimeout (ms)", "ru": "Тайм-аут подключения (мс)", "pt": "Tempo limite de conexão (ms)"},
      "查询超时（毫秒）": {"en": "Query timeout (ms)", "zh-TW": "查詢逾時（毫秒）", "ja": "クエリタイムアウト（ミリ秒）", "ko": "쿼리 제한 시간(밀리초)", "es": "Tiempo de espera de consulta (ms)", "fr": "Délai d'interrogation (ms)", "de": "Abfrage-Timeout (ms)", "ru": "Тайм-аут запроса (мс)", "pt": "Tempo limite de consulta (ms)"},
      "自定义连接参数": {"en": "Custom connection parameters", "zh-TW": "自訂連線參數", "ja": "カスタム接続パラメーター", "ko": "사용자 지정 연결 매개변수", "es": "Parámetros de conexión personalizados", "fr": "Paramètres de connexion personnalisés", "de": "Benutzerdefinierte Verbindungsparameter", "ru": "Пользовательские параметры подключения", "pt": "Parâmetros de conexão personalizados"},
      "新连接建议使用只读数据库账号；插件同时执行只读安全检查。": {"en": "Use a read-only database account for new connections; the plugin also enforces read-only safety checks.", "zh-TW": "新連線建議使用唯讀資料庫帳號；外掛程式同時執行唯讀安全檢查。", "ja": "新しい接続には読み取り専用のデータベースアカウントを使用することをお勧めします。プラグインも読み取り専用の安全性チェックを実行します。", "ko": "새 연결에는 읽기 전용 데이터베이스 계정을 사용하는 것이 좋습니다. 플러그인도 읽기 전용 안전 검사를 수행합니다.", "es": "Para las conexiones nuevas se recomienda usar una cuenta de base de datos de solo lectura; el complemento también aplica comprobaciones de seguridad de solo lectura.", "fr": "Pour les nouvelles connexions, il est recommandé d’utiliser un compte de base de données en lecture seule ; le plug-in effectue également des contrôles de sécurité en lecture seule.", "de": "Für neue Verbindungen wird ein schreibgeschütztes Datenbankkonto empfohlen; das Plugin führt zusätzlich Schreibschutz-Sicherheitsprüfungen durch.", "ru": "Для новых подключений рекомендуется использовать учётную запись базы данных только для чтения; плагин также выполняет проверки безопасности режима только для чтения.", "pt": "Para novas conexões, recomendamos usar uma conta de banco de dados somente leitura; o plugin também executa verificações de segurança de somente leitura."},
      "测试连接不会保存配置或凭据；保存连接不会自动验证连接。": {"en": "Testing does not save the configuration or credentials; saving does not verify the connection automatically.", "zh-TW": "測試連線不會儲存設定或憑證；儲存連線不會自動驗證連線。", "ja": "接続テストでは構成や認証情報は保存されません。接続を保存しても自動的には検証されません。", "ko": "연결 테스트는 구성이나 자격 증명을 저장하지 않으며, 연결을 저장해도 자동으로 연결이 검증되지 않습니다.", "es": "Probar la conexión no guarda la configuración ni las credenciales; guardar la conexión no verifica la conexión automáticamente.", "fr": "Le test de connexion n'enregistre ni la configuration ni les identifiants ; l'enregistrement de la connexion ne vérifie pas la connexion automatiquement.", "de": "Beim Testen der Verbindung werden weder Konfiguration noch Anmeldeinformationen gespeichert; beim Speichern der Verbindung wird die Verbindung nicht automatisch überprüft.", "ru": "Проверка подключения не сохраняет конфигурацию и учётные данные; сохранение подключения не проверяет подключение автоматически.", "pt": "Testar a conexão não salva a configuração nem as credenciais; salvar a conexão não verifica a conexão automaticamente."},
      "当前连接方式": {"en": "Current connection mode", "zh-TW": "目前連線方式", "ja": "現在の接続方式", "ko": "현재 연결 방식", "es": "Modo de conexión actual", "fr": "Mode de connexion actuel", "de": "Aktueller Verbindungsmodus", "ru": "Текущий способ подключения", "pt": "Modo de conexão atual"},
      "新建数据库连接": {"en": "New database connection", "zh-TW": "新增資料庫連線", "ja": "データベース接続の新規作成", "ko": "새 데이터베이스 연결", "es": "Nueva conexión de base de datos", "fr": "Nouvelle connexion à la base de données", "de": "Neue Datenbankverbindung", "ru": "Новое подключение к базе данных", "pt": "Nova conexão de banco de dados"},
      "编辑数据库连接": {"en": "Edit database connection", "zh-TW": "編輯資料庫連線", "ja": "データベース接続を編集", "ko": "데이터베이스 연결 편집", "es": "Editar conexión de base de datos", "fr": "Modifier la connexion à la base de données", "de": "Datenbankverbindung bearbeiten", "ru": "Изменить подключение к базе данных", "pt": "Editar conexão de banco de dados"},
      "内置驱动 mysql2 · 推荐": {"en": "Built-in driver mysql2 · Recommended", "zh-TW": "內建驅動 mysql2 · 建議", "ja": "組み込みドライバー mysql2 · 推奨", "ko": "내장 드라이버 mysql2 · 권장", "es": "Controlador integrado mysql2 · Recomendado", "fr": "Pilote intégré mysql2 · Recommandé", "de": "Integrierter Treiber mysql2 · Empfohlen", "ru": "Встроенный драйвер mysql2 · Рекомендуется", "pt": "Driver integrado mysql2 · Recomendado"},
    };
    for (const [zh, values] of Object.entries(UI_PHASE13)) {
      for (const [locale, value] of Object.entries(values)) {
        const table = UI_TEXT[locale] ?? (UI_TEXT[locale] = Object.create(null));
        table[zh] = value;
      }
    }

    /**
     * Phase-14 workbench strings (ten languages).
     *
     * These are labels and status messages rendered by the project workbench
     * (connection list, result page, file browser) that were still hardcoded
     * Simplified Chinese and therefore leaked into every other locale. They are
     * exact-match entries consumed by `tr()` at render time, like UI_PHASE13.
     */
    const UI_PHASE14 = {
      "宿主尚未返回 SQLite 内置驱动能力信息。": {"en": "The host has not returned SQLite built-in driver capability information yet.", "zh-TW": "宿主尚未回傳 SQLite 內建驅動能力資訊。", "ja": "ホストはまだ SQLite 内蔵ドライバーの機能情報を返していません。", "ko": "호스트가 아직 SQLite 내장 드라이버 기능 정보를 반환하지 않았습니다.", "es": "El host aún no ha devuelto la información de capacidades del controlador integrado SQLite.", "fr": "L’hôte n’a pas encore renvoyé les informations de capacité du pilote intégré SQLite.", "de": "Der Host hat noch keine Funktionsinformationen zum integrierten SQLite-Treiber zurückgegeben.", "ru": "Хост ещё не вернул сведения о возможностях встроенного драйвера SQLite.", "pt": "O host ainda não retornou as informações de capacidade do driver SQLite integrado."},
      "宿主尚未返回 MySQL 内置驱动能力信息。": {"en": "The host has not returned MySQL built-in driver capability information yet.", "zh-TW": "宿主尚未回傳 MySQL 內建驅動能力資訊。", "ja": "ホストはまだ MySQL 内蔵ドライバーの機能情報を返していません。", "ko": "호스트가 아직 MySQL 내장 드라이버 기능 정보를 반환하지 않았습니다.", "es": "El host aún no ha devuelto la información de capacidades del controlador integrado MySQL.", "fr": "L’hôte n’a pas encore renvoyé les informations de capacité du pilote intégré MySQL.", "de": "Der Host hat noch keine Funktionsinformationen zum integrierten MySQL-Treiber zurückgegeben.", "ru": "Хост ещё не вернул сведения о возможностях встроенного драйвера MySQL.", "pt": "O host ainda não retornou as informações de capacidade do driver MySQL integrado."},
      "宿主尚未返回 PostgreSQL 内置驱动能力信息。": {"en": "The host has not returned PostgreSQL built-in driver capability information yet.", "zh-TW": "宿主尚未回傳 PostgreSQL 內建驅動能力資訊。", "ja": "ホストはまだ PostgreSQL 内蔵ドライバーの機能情報を返していません。", "ko": "호스트가 아직 PostgreSQL 내장 드라이버 기능 정보를 반환하지 않았습니다.", "es": "El host aún no ha devuelto la información de capacidades del controlador integrado PostgreSQL.", "fr": "L’hôte n’a pas encore renvoyé les informations de capacité du pilote intégré PostgreSQL.", "de": "Der Host hat noch keine Funktionsinformationen zum integrierten PostgreSQL-Treiber zurückgegeben.", "ru": "Хост ещё не вернул сведения о возможностях встроенного драйвера PostgreSQL.", "pt": "O host ainda não retornou as informações de capacidade do driver PostgreSQL integrado."},
      "宿主尚未返回 Oracle 内置驱动能力信息。": {"en": "The host has not returned Oracle built-in driver capability information yet.", "zh-TW": "宿主尚未回傳 Oracle 內建驅動能力資訊。", "ja": "ホストはまだ Oracle 内蔵ドライバーの機能情報を返していません。", "ko": "호스트가 아직 Oracle 내장 드라이버 기능 정보를 반환하지 않았습니다.", "es": "El host aún no ha devuelto la información de capacidades del controlador integrado Oracle.", "fr": "L’hôte n’a pas encore renvoyé les informations de capacité du pilote intégré Oracle.", "de": "Der Host hat noch keine Funktionsinformationen zum integrierten Oracle-Treiber zurückgegeben.", "ru": "Хост ещё не вернул сведения о возможностях встроенного драйвера Oracle.", "pt": "O host ainda não retornou as informações de capacidade do driver Oracle integrado."},
      "已记录 SSH 主机指纹；请点击「保存连接」保存该指纹。": {"en": "SSH host fingerprint recorded; click “Save connection” to store it.", "zh-TW": "已記錄 SSH 主機指紋；請點選「儲存連線」保存該指紋。", "ja": "SSH ホスト鍵の指紋を記録しました。「接続を保存」をクリックしてこの指紋を保存してください。", "ko": "SSH 호스트 지문이 기록되었습니다. “연결 저장”을 클릭하여 이 지문을 저장하세요.", "es": "Huella del host SSH registrada; haga clic en «Guardar conexión» para guardarla.", "fr": "Empreinte de l’hôte SSH enregistrée ; cliquez sur « Enregistrer la connexion » pour la conserver.", "de": "SSH-Host-Fingerabdruck erfasst; klicken Sie auf „Verbindung speichern“, um ihn zu speichern.", "ru": "Отпечаток хоста SSH записан; нажмите «Сохранить подключение», чтобы сохранить его.", "pt": "Impressão digital do host SSH registrada; clique em «Salvar conexão» para salvá-la."},
      "当前环境不支持文件浏览；请手动输入本机绝对路径。": {"en": "This environment does not support file browsing; type an absolute path on this machine manually.", "zh-TW": "目前環境不支援檔案瀏覽；請手動輸入本機絕對路徑。", "ja": "この環境ではファイル参照に対応していません。ローカルの絶対パスを手動で入力してください。", "ko": "이 환경은 파일 찾아보기를 지원하지 않습니다. 로컬 절대 경로를 직접 입력하십시오.", "es": "Este entorno no admite la exploración de archivos; escriba manualmente una ruta absoluta local.", "fr": "Cet environnement ne prend pas en charge la navigation de fichiers ; saisissez manuellement un chemin absolu local.", "de": "Diese Umgebung unterstützt keine Dateinavigation; geben Sie manuell einen absoluten lokalen Pfad ein.", "ru": "Эта среда не поддерживает просмотр файлов; введите абсолютный локальный путь вручную.", "pt": "Este ambiente não oferece navegação de arquivos; informe manualmente um caminho absoluto local."},
      "处理建议：": {"en": "Suggested fix: ", "zh-TW": "處理建議：", "ja": "対処の提案: ", "ko": "권장 조치: ", "es": "Sugerencia: ", "fr": "Suggestion : ", "de": "Lösungsvorschlag: ", "ru": "Рекомендация: ", "pt": "Sugestão: "},
      "连接成功": {"en": "Connected", "zh-TW": "連線成功", "ja": "接続成功", "ko": "연결 성공", "es": "Conexión correcta", "fr": "Connexion réussie", "de": "Verbindung erfolgreich", "ru": "Подключение успешно", "pt": "Conexão bem-sucedida"},
      "连接失败": {"en": "Connection failed", "zh-TW": "連線失敗", "ja": "接続失敗", "ko": "연결 실패", "es": "Conexión fallida", "fr": "Échec de la connexion", "de": "Verbindung fehlgeschlagen", "ru": "Ошибка подключения", "pt": "Falha na conexão"},
      "连接测试失败": {"en": "Connection test failed", "zh-TW": "連線測試失敗", "ja": "接続テスト失敗", "ko": "연결 테스트 실패", "es": "La prueba de conexión falló", "fr": "Échec du test de connexion", "de": "Verbindungstest fehlgeschlagen", "ru": "Проверка подключения не удалась", "pt": "Falha no teste de conexão"},
      "连接测试未通过。": {"en": "The connection test did not pass.", "zh-TW": "連線測試未通過。", "ja": "接続テストに合格しませんでした。", "ko": "연결 테스트를 통과하지 못했습니다.", "es": "La prueba de conexión no se superó.", "fr": "Le test de connexion n’a pas réussi.", "de": "Der Verbindungstest wurde nicht bestanden.", "ru": "Проверка подключения не пройдена.", "pt": "O teste de conexão não foi aprovado."},
      "结果列表加载失败。": {"en": "Failed to load the results list.", "zh-TW": "結果列表載入失敗。", "ja": "結果リストの読み込みに失敗しました。", "ko": "결과 목록을 불러오지 못했습니다.", "es": "Error al cargar la lista de resultados.", "fr": "Échec du chargement de la liste des résultats.", "de": "Die Ergebnisliste konnte nicht geladen werden.", "ru": "Не удалось загрузить список результатов.", "pt": "Falha ao carregar a lista de resultados."},
      "未生成导出文件": {"en": "No export files were generated", "zh-TW": "未產生匯出檔案", "ja": "エクスポートファイルは生成されませんでした", "ko": "내보낸 파일이 없습니다", "es": "No se generaron archivos exportados", "fr": "Aucun fichier exporté n’a été généré", "de": "Es wurden keine Exportdateien erzeugt", "ru": "Файлы экспорта не созданы", "pt": "Nenhum arquivo de exportação foi gerado"},
      "前往": {"en": "Go", "zh-TW": "前往", "ja": "移動", "ko": "이동", "es": "Ir", "fr": "Aller", "de": "Gehe zu", "ru": "Перейти", "pt": "Ir"},
      "本机绝对路径": {"en": "Absolute path on this machine", "zh-TW": "本機絕對路徑", "ja": "ローカルの絶対パス", "ko": "로컬 절대 경로", "es": "Ruta absoluta local", "fr": "Chemin absolu local", "de": "Absoluter lokaler Pfad", "ru": "Абсолютный локальный путь", "pt": "Caminho absoluto local"},
      "当前目录：": {"en": "Current directory: ", "zh-TW": "目前目錄：", "ja": "現在のディレクトリ: ", "ko": "현재 디렉터리: ", "es": "Directorio actual: ", "fr": "Dossier actuel : ", "de": "Aktuelles Verzeichnis: ", "ru": "Текущий каталог: ", "pt": "Diretório atual: "},
      "该目录没有可显示的文件。": {"en": "This directory has no files to show.", "zh-TW": "該目錄沒有可顯示的檔案。", "ja": "このディレクトリに表示できるファイルはありません。", "ko": "이 디렉터리에 표시할 파일이 없습니다.", "es": "Este directorio no tiene archivos que mostrar.", "fr": "Ce dossier ne contient aucun fichier à afficher.", "de": "Dieses Verzeichnis enthält keine anzeigbaren Dateien.", "ru": "В этом каталоге нет файлов для отображения.", "pt": "Este diretório não tem arquivos para mostrar."},
      "可以手工输入本机绝对路径，或从当前目录选择文件。": {"en": "Type an absolute path on this machine, or choose a file from the current directory.", "zh-TW": "可以手動輸入本機絕對路徑，或從目前目錄選擇檔案。", "ja": "ローカルの絶対パスを手動で入力するか、現在のディレクトリからファイルを選択してください。", "ko": "로컬 절대 경로를 직접 입력하거나 현재 디렉터리에서 파일을 선택하십시오.", "es": "Escriba una ruta absoluta local o elija un archivo del directorio actual.", "fr": "Saisissez un chemin absolu local ou choisissez un fichier dans le dossier actuel.", "de": "Geben Sie einen absoluten lokalen Pfad ein oder wählen Sie eine Datei aus dem aktuellen Verzeichnis.", "ru": "Введите абсолютный локальный путь или выберите файл в текущем каталоге.", "pt": "Informe um caminho absoluto local ou escolha um arquivo no diretório atual."},
      "目录": {"en": "Folder", "zh-TW": "目錄", "ja": "ディレクトリ", "ko": "디렉터리", "es": "Carpeta", "fr": "Dossier", "de": "Ordner", "ru": "Каталог", "pt": "Pasta"},
      "内置驱动": {"en": "Built-in driver", "zh-TW": "內建驅動", "ja": "組み込みドライバー", "ko": "내장 드라이버", "es": "Controlador integrado", "fr": "Pilote intégré", "de": "Integrierter Treiber", "ru": "Встроенный драйвер", "pt": "Driver integrado"},
      "命令行兼容": {"en": "CLI compatibility", "zh-TW": "命令列相容", "ja": "コマンドライン互換", "ko": "명령줄 호환", "es": "Compatibilidad CLI", "fr": "Compatibilité CLI", "de": "Kommandozeilen-Kompatibilität", "ru": "Совместимость с CLI", "pt": "Compatibilidade CLI"},
      "只读文件": {"en": "Read-only file", "zh-TW": "唯讀檔案", "ja": "読み取り専用ファイル", "ko": "읽기 전용 파일", "es": "Archivo de solo lectura", "fr": "Fichier en lecture seule", "de": "Schreibgeschützte Datei", "ru": "Файл только для чтения", "pt": "Arquivo somente leitura"},
      "可用": {"en": "Available", "zh-TW": "可用", "ja": "利用可能", "ko": "사용 가능", "es": "Disponible", "fr": "Disponible", "de": "Verfügbar", "ru": "Доступно", "pt": "Disponível"},
      "不可用": {"en": "Unavailable", "zh-TW": "不可用", "ja": "利用不可", "ko": "사용 불가", "es": "No disponible", "fr": "Indisponible", "de": "Nicht verfügbar", "ru": "Недоступно", "pt": "Indisponível"},
      "完整": {"en": "Complete", "zh-TW": "完整", "ja": "完全", "ko": "완전", "es": "Completo", "fr": "Complet", "de": "Vollständig", "ru": "Полный", "pt": "Completo"},
      "不完整": {"en": "Incomplete", "zh-TW": "不完整", "ja": "不完全", "ko": "불완전", "es": "Incompleto", "fr": "Incomplet", "de": "Unvollständig", "ru": "Неполный", "pt": "Incompleto"},
      "导出失败：": {"en": "Export failed: ", "zh-TW": "匯出失敗：", "ja": "エクスポート失敗: ", "ko": "내보내기 실패: ", "es": "Error de exportación: ", "fr": "Échec de l’exportation : ", "de": "Export fehlgeschlagen: ", "ru": "Ошибка экспорта: ", "pt": "Falha na exportação: "},
      "行": {"en": "rows", "zh-TW": "列", "ja": "行", "ko": "행", "es": "filas", "fr": "lignes", "de": "Zeilen", "ru": "строк", "pt": "linhas"},
      "已复制数据库连接：": {"en": "Copied database connection: ", "zh-TW": "已複製資料庫連線：", "ja": "データベース接続をコピーしました: ", "ko": "데이터베이스 연결을 복사했습니다: ", "es": "Conexión de base de datos copiada: ", "fr": "Connexion de base de données copiée : ", "de": "Datenbankverbindung kopiert: ", "ru": "Подключение к базе данных скопировано: ", "pt": "Conexão de banco de dados copiada: "},
      "已删除连接：": {"en": "Deleted connection: ", "zh-TW": "已刪除連線：", "ja": "接続を削除しました: ", "ko": "연결을 삭제했습니다: ", "es": "Conexión eliminada: ", "fr": "Connexion supprimée : ", "de": "Verbindung gelöscht: ", "ru": "Подключение удалено: ", "pt": "Conexão excluída: "},
      "数据库连接已保存": {"en": "Database connection saved", "zh-TW": "資料庫連線已儲存", "ja": "データベース接続を保存しました", "ko": "데이터베이스 연결이 저장되었습니다", "es": "Conexión de base de datos guardada", "fr": "Connexion de base de données enregistrée", "de": "Datenbankverbindung gespeichert", "ru": "Подключение к базе данных сохранено", "pt": "Conexão de banco de dados salva"},
      "数据库连接已更新": {"en": "Database connection updated", "zh-TW": "資料庫連線已更新", "ja": "データベース接続を更新しました", "ko": "데이터베이스 연결이 업데이트되었습니다", "es": "Conexión de base de datos actualizada", "fr": "Connexion de base de données mise à jour", "de": "Datenbankverbindung aktualisiert", "ru": "Подключение к базе данных обновлено", "pt": "Conexão de banco de dados atualizada"},
      "密码未能写入 DSH 凭据": {"en": "the password could not be written to DSH credentials", "zh-TW": "密碼未能寫入 DSH 認證資料", "ja": "パスワードを DSH 認証情報に書き込めませんでした", "ko": "비밀번호를 DSH 자격 증명에 기록하지 못했습니다", "es": "la contraseña no se pudo escribir en las credenciales de DSH", "fr": "le mot de passe n’a pas pu être écrit dans les identifiants DSH", "de": "das Passwort konnte nicht in den DSH-Anmeldedaten gespeichert werden", "ru": "пароль не удалось записать в учётные данные DSH", "pt": "a senha não pôde ser gravada nas credenciais DSH"},
      "TLS 私钥口令未能写入 DSH 凭据": {"en": "the TLS key passphrase could not be written to DSH credentials", "zh-TW": "TLS 私鑰口令未能寫入 DSH 認證資料", "ja": "TLS 秘密鍵のパスフレーズを DSH 認証情報に書き込めませんでした", "ko": "TLS 개인 키 암호를 DSH 자격 증명에 기록하지 못했습니다", "es": "la frase de contraseña de la clave TLS no se pudo escribir en las credenciales de DSH", "fr": "la phrase secrète de la clé TLS n’a pas pu être écrite dans les identifiants DSH", "de": "die Passphrase des TLS-Schlüssels konnte nicht in den DSH-Anmeldedaten gespeichert werden", "ru": "парольную фразу ключа TLS не удалось записать в учётные данные DSH", "pt": "a frase secreta da chave TLS não pôde ser gravada nas credenciais DSH"},
      "自定义描述符": {"en": "Custom descriptor", "zh-TW": "自訂描述符", "ja": "カスタム記述子", "ko": "사용자 지정 설명자", "es": "Descriptor personalizado", "fr": "Descripteur personnalisé", "de": "Benutzerdefinierter Deskriptor", "ru": "Пользовательский дескриптор", "pt": "Descritor personalizado"},
      "页面渲染出错": {"en": "Page rendering failed", "zh-TW": "頁面轉譯出錯", "ja": "画面のレンダリングでエラーが発生しました", "ko": "페이지 렌더링 오류", "es": "Error al representar la página", "fr": "Échec du rendu de la page", "de": "Seiten-Rendering fehlgeschlagen", "ru": "Ошибка отрисовки страницы", "pt": "Falha ao renderizar a página"},
      "插件界面遇到一个错误，数据不会被修改。可以先点重试；若重复出现，请把下面的错误信息发给 AI 排查。": {"en": "The plugin UI hit an error. Your data was not modified. Try Retry first; if it keeps happening, send the error details below to the AI for diagnosis.", "zh-TW": "外掛介面發生錯誤，資料不會被修改。可先點重試；若重複出現，請把下方的錯誤資訊傳給 AI 排查。", "ja": "プラグインの画面でエラーが発生しました。データは変更されません。まず「再試行」をクリックしてください。繰り返し発生する場合は、以下のエラー情報を AI に送って調査してください。", "ko": "플러그인 화면에서 오류가 발생했습니다. 데이터는 변경되지 않습니다. 먼저 “재시도”를 클릭하십시오. 반복되면 아래 오류 정보를 AI에게 보내 확인하십시오.", "es": "La interfaz del complemento encontró un error. Sus datos no se modificaron. Pulse «Reintentar»; si se repite, envíe la información de error de abajo a la IA para diagnosticarla.", "fr": "L’interface du plug-in a rencontré une erreur. Vos données n’ont pas été modifiées. Essayez « Réessayer » ; si cela se reproduit, envoyez les détails de l’erreur ci-dessous à l’IA pour analyse.", "de": "Die Plugin-Oberfläche ist auf einen Fehler gestoßen. Ihre Daten wurden nicht verändert. Klicken Sie zuerst auf „Erneut versuchen“; tritt der Fehler wieder auf, senden Sie die Fehlerdetails unten an die KI.", "ru": "В интерфейсе плагина произошла ошибка. Данные не изменены. Сначала нажмите «Повторить»; если ошибка повторится, отправьте сведения об ошибке ниже ИИ для анализа.", "pt": "A interface do plug-in encontrou um erro. Seus dados não foram alterados. Tente «Tentar novamente»; se continuar, envie os detalhes do erro abaixo para a IA analisar."},
      "错误详情": {"en": "Error details", "zh-TW": "錯誤詳情", "ja": "エラー詳細", "ko": "오류 세부 정보", "es": "Detalles del error", "fr": "Détails de l’erreur", "de": "Fehlerdetails", "ru": "Подробности ошибки", "pt": "Detalhes do erro"},
    };
    for (const [zh, values] of Object.entries(UI_PHASE14)) {
      for (const [locale, value] of Object.entries(values)) {
        const table = UI_TEXT[locale] ?? (UI_TEXT[locale] = Object.create(null));
        table[zh] = value;
      }
    }

    /**
     * Phase-12 Oracle Thin release strings for the seven additional languages.
     *
     * These are the driver descriptions and the NJS-138 guidance that replaced
     * the old "Oracle Thin not enabled yet" state. Keeping them in one table
     * means a new Oracle driver string can never ship as Chinese-only.
     */
    const UI_PHASE12_ORACLE = {
      '无需安装 SQL*Plus 或 Oracle Instant Client，适用于兼容的 Oracle 版本；Oracle 11g/11.2 不兼容。': {
        ja: 'SQL*Plus や Oracle Instant Client のインストールは不要です。対応する Oracle バージョンで利用できます（Oracle 11g/11.2 は非対応）。',
        ko: 'SQL*Plus 또는 Oracle Instant Client를 설치할 필요가 없으며 호환되는 Oracle 버전에서 사용할 수 있습니다(Oracle 11g/11.2는 호환되지 않음).',
        es: 'No requiere SQL*Plus ni Oracle Instant Client; funciona con versiones de Oracle compatibles (Oracle 11g/11.2 no son compatibles).',
        fr: 'Aucun SQL*Plus ni Oracle Instant Client requis ; fonctionne avec les versions d’Oracle compatibles (Oracle 11g/11.2 ne sont pas compatibles).',
        de: 'Kein SQL*Plus oder Oracle Instant Client erforderlich; funktioniert mit kompatiblen Oracle-Versionen (Oracle 11g/11.2 sind nicht kompatibel).',
        ru: 'SQL*Plus или Oracle Instant Client не требуются; работает с совместимыми версиями Oracle (Oracle 11g/11.2 несовместимы).',
        pt: 'Não requer SQL*Plus nem Oracle Instant Client; funciona com versões de Oracle compatíveis (Oracle 11g/11.2 não são compatíveis).',
      },
      '适用于 Oracle 11g 等旧版数据库，需要本机已安装 SQL*Plus。': {
        ja: 'Oracle 11g などの旧バージョン向けです。このマシンに SQL*Plus のインストールが必要です。',
        ko: 'Oracle 11g 등 구버전 데이터베이스용이며, 이 컴퓨터에 SQL*Plus가 설치되어 있어야 합니다.',
        es: 'Para bases de datos antiguas como Oracle 11g; requiere SQL*Plus instalado en este equipo.',
        fr: 'Pour les bases anciennes comme Oracle 11g ; nécessite SQL*Plus installé sur cette machine.',
        de: 'Für ältere Datenbanken wie Oracle 11g; erfordert ein installiertes SQL*Plus auf diesem Rechner.',
        ru: 'Для старых баз, таких как Oracle 11g; требуется установленный SQL*Plus на этом компьютере.',
        pt: 'Para bancos antigos como Oracle 11g; requer SQL*Plus instalado nesta máquina.',
      },
      '已被禁用': {
        ja: '無効化済み', ko: '사용 안 함', es: 'Deshabilitado', fr: 'Désactivé', de: 'Deaktiviert', ru: 'Отключено', pt: 'Desativado',
      },
      '驱动加载失败': {
        ja: 'ドライバーの読み込みに失敗', ko: '드라이버 로드 실패', es: 'Error al cargar el controlador', fr: 'Échec du chargement du pilote', de: 'Treiber konnte nicht geladen werden', ru: 'Не удалось загрузить драйвер', pt: 'Falha ao carregar o driver',
      },
      '服务器版本不兼容内置 Thin 驱动（NJS-138）。连接信息已保留；可主动改为 SQL*Plus 命令行兼容模式；不会自动切换。': {
        ja: 'サーバーのバージョンは内蔵 Thin ドライバーに対応していません（NJS-138）。接続情報は保持されています。ご自身で SQL*Plus コマンドライン互換モードに切り替えられます。自動では切り替わりません。',
        ko: '서버 버전이 내장 Thin 드라이버와 호환되지 않습니다(NJS-138). 연결 정보는 유지됩니다. 직접 SQL*Plus 명령줄 호환 모드로 전환할 수 있으며 자동으로 전환되지 않습니다.',
        es: 'La versión del servidor no es compatible con el controlador Thin integrado (NJS-138). Se conservan los datos de conexión; puedes cambiar al modo de compatibilidad SQL*Plus; no se cambia automáticamente.',
        fr: 'La version du serveur n’est pas compatible avec le pilote Thin intégré (NJS-138). Les informations de connexion sont conservées ; vous pouvez passer au mode de compatibilité SQL*Plus ; aucun basculement automatique.',
        de: 'Die Serverversion ist mit dem integrierten Thin-Treiber nicht kompatibel (NJS-138). Die Verbindungsdaten bleiben erhalten; Sie können selbst in den SQL*Plus-Kompatibilitätsmodus wechseln. Es wird nichts automatisch umgestellt.',
        ru: 'Версия сервера несовместима со встроенным драйвером Thin (NJS-138). Параметры подключения сохранены; вы можете сами переключиться в режим совместимости SQL*Plus. Автоматического переключения нет.',
        pt: 'A versão do servidor não é compatível com o driver Thin integrado (NJS-138). Os dados de conexão foram mantidos; você pode mudar para o modo de compatibilidade SQL*Plus; nada muda automaticamente.',
      },
      '改为 SQL*Plus 命令行兼容': {
        ja: 'SQL*Plus コマンドライン互換に変更', ko: 'SQL*Plus 명령줄 호환으로 변경', es: 'Cambiar a compatibilidad SQL*Plus', fr: 'Passer à la compatibilité SQL*Plus', de: 'Zu SQL*Plus-Kompatibilität wechseln', ru: 'Переключиться на совместимость SQL*Plus', pt: 'Mudar para compatibilidade SQL*Plus',
      },
    };
    for (const [zh, values] of Object.entries(UI_PHASE12_ORACLE)) {
      for (const [locale, value] of Object.entries(values)) {
        const table = UI_TEXT[locale] ?? (UI_TEXT[locale] = Object.create(null));
        table[zh] = value;
      }
    }

    /** Dynamic strings (counts, paths, notices) for the added languages. */
    const UI_DYNAMIC = {
      ja: {
        page: (a, b, c) => `${a} / ${b} ページ · 全${c}件`,
        results: (n) => `${n} 件の結果`,
        sources: (n, r) => `${n} 個のデータソース · 結果 ${r} 件`,
        dir: (p) => `保存先：${p}`,
        exported: (p, f) => `${p} にエクスポートしました：${f}`,
        testFail: (m) => `データベース接続は保存されましたが、接続テストに失敗しました：${m}`,
      },
      ko: {
        page: (a, b, c) => `${a} / ${b} 페이지 · 총 ${c}건`,
        results: (n) => `${n}개 결과`,
        sources: (n, r) => `${n}개 데이터 소스 · 결과 ${r}개`,
        dir: (p) => `저장 경로: ${p}`,
        exported: (p, f) => `${p}에 내보냈습니다: ${f}`,
        testFail: (m) => `데이터베이스 연결은 저장되었지만 연결 테스트에 실패했습니다: ${m}`,
      },
      es: {
        page: (a, b, c) => `Página ${a} / ${b} · ${c} en total`,
        results: (n) => `${n} resultados`,
        sources: (n, r) => `${n} fuentes de datos · ${r} resultados`,
        dir: (p) => `Directorio de guardado: ${p}`,
        exported: (p, f) => `Exportado a ${p}: ${f}`,
        testFail: (m) => `Conexión guardada, pero la prueba de conexión falló: ${m}`,
      },
      fr: {
        page: (a, b, c) => `Page ${a} / ${b} · ${c} au total`,
        results: (n) => `${n} résultats`,
        sources: (n, r) => `${n} sources · ${r} résultats`,
        dir: (p) => `Dossier d’enregistrement : ${p}`,
        exported: (p, f) => `Exporté vers ${p} : ${f}`,
        testFail: (m) => `Connexion enregistrée, mais le test a échoué : ${m}`,
      },
      de: {
        page: (a, b, c) => `Seite ${a} / ${b} · ${c} insgesamt`,
        results: (n) => `${n} Ergebnisse`,
        sources: (n, r) => `${n} Datenquellen · ${r} Ergebnisse`,
        dir: (p) => `Speicherordner: ${p}`,
        exported: (p, f) => `Nach ${p} exportiert: ${f}`,
        testFail: (m) => `Verbindung gespeichert, aber der Verbindungstest ist fehlgeschlagen: ${m}`,
      },
      ru: {
        page: (a, b, c) => `Страница ${a} / ${b} · всего ${c}`,
        results: (n) => `${n} результатов`,
        sources: (n, r) => `${n} источников · ${r} результатов`,
        dir: (p) => `Каталог сохранения: ${p}`,
        exported: (p, f) => `Экспортировано в ${p}: ${f}`,
        testFail: (m) => `Подключение сохранено, но проверка не удалась: ${m}`,
      },
      pt: {
        page: (a, b, c) => `Página ${a} / ${b} · ${c} no total`,
        results: (n) => `${n} resultados`,
        sources: (n, r) => `${n} fontes de dados · ${r} resultados`,
        dir: (p) => `Diretório de salvamento: ${p}`,
        exported: (p, f) => `Exportado para ${p}: ${f}`,
        testFail: (m) => `Conexão salva, mas o teste de conexão falhou: ${m}`,
      },
    };

    /** Locale templates for imperative strings (confirm dialogs, prompts). */
    const UI_TEMPLATES = {
      en: {
        deleteProject: 'Delete project “{name}”? Project settings are removed; result files stay on disk.',
        deleteProjectWithHint: 'Delete project “{name}”? {hint}',
        deleteConnection: 'Delete connection “{name}” ({dialect})? Only the saved DSH settings are removed; the database, SQLite file and exported files are untouched.',
        clearResults: 'Clear internal result snapshots, keeping the latest {keep}. Exported files are untouched.',
        askAiPrompt: 'I hit an error in the DSH AI Database Assistant. Please diagnose it and propose a fix.\n\nProject: {project} ({id})\nError: {message}\n\nFirst classify the cause (configuration, client, permission, network, or a plugin defect). Give concrete steps; if it is a plugin defect, name the file and the minimal fix. Do not modify production data and do not ask me for passwords.',
      },
      'zh-TW': {
        deleteProject: '確認刪除專案「{name}」？專案設定會刪除，歷史結果檔案保留在磁碟上。',
        deleteProjectWithHint: '確認刪除專案「{name}」？{hint}',
        deleteConnection: '刪除連線「{name}」（{dialect}）？只會刪除 DSH 中儲存的連線設定，不會刪除真實資料庫、SQLite 檔案或歷史匯出檔案。',
        clearResults: '清除外掛內部歷史快照，僅保留最近 {keep} 個；已匯出的檔案不受影響。',
        askAiPrompt: '我在使用 DSH AI 資料庫助手時遇到錯誤，請幫我定位並提出修正方式。\n\n專案：{project}（{id}）\n錯誤：{message}\n\n請先判斷原因（設定、用戶端、權限、網路或外掛缺陷），给出可執行的排查步驟；若是外掛缺陷，請指出檔案與最小修正。不要修改正式資料，也不要向我索取密碼。',
      },
      "ja": {"deleteProject":"プロジェクト「{name}」を削除しますか？プロジェクト設定は削除され、履歴結果ファイルはディスク上に残ります。","deleteProjectWithHint":"プロジェクト「{name}」を削除しますか？{hint}","deleteConnection":"接続「{name}」({dialect}) を削除しますか? DSH に保存された接続設定のみが削除され、実際のデータベース、SQLite ファイル、履歴エクスポート ファイルは削除されません。","clearResults":"プラグインの内部履歴スナップショットをクリーンアップし、最新の {keep} のみを保持します。エクスポートされたファイルは影響を受けません。","askAiPrompt":"DSH AI データベース アシスタントの使用中にエラーが発生しました。場所を特定し、修復手順を教えてください。\n\nプロジェクト: {project} ({id})\nエラー: {message}\n\nまず原因 (構成、クライアント、権限、ネットワークまたはプラグインの欠陥) を特定し、実行可能なトラブルシューティング手順を提供してください。プラグインの欠陥であると判断された場合は、ファイルと最小限の修復を指定してください。本番データを変更したり、パスワードを要求したりしないでください。"},
      "ko": {"deleteProject":"'{name}' 프로젝트를 삭제하시겠습니까? 프로젝트 설정이 삭제되고 기록 결과 파일은 디스크에 남습니다.","deleteProjectWithHint":"'{name}' 프로젝트를 삭제하시겠습니까? {hint}","deleteConnection":"연결 \"{name}\"({dialect})을 삭제하시겠습니까? DSH에 저장된 연결 설정만 삭제되며 실제 데이터베이스, SQLite 파일 또는 기록 내보내기 파일은 삭제되지 않습니다.","clearResults":"가장 최근의 {keep}만 유지하면서 플러그인의 내부 기록 스냅샷을 정리합니다. 내보낸 파일은 영향을 받지 않습니다.","askAiPrompt":"DSH AI 데이터베이스 도우미를 사용할 때 오류가 발생했습니다. 제가 찾을 수 있도록 도와주시고 수리 단계를 알려주세요.\n\n프로젝트: {project} ({id})\n오류: {message}\n\n먼저 원인(구성, 클라이언트, 권한, 네트워크 또는 플러그인 결함)을 파악하고 실행 가능한 문제 해결 단계를 제공하십시오. 플러그인 결함으로 판단되는 경우 파일과 최소한의 수리를 명시해 주십시오. 생산 데이터를 수정하지 마시고 비밀번호를 묻지 마세요."},
      "es": {"deleteProject":"¿Eliminar el proyecto \"{name}\"? La configuración del proyecto se elimina y los archivos de resultados históricos permanecen en el disco.","deleteProjectWithHint":"¿Eliminar el proyecto \"{name}\"? {hint}","deleteConnection":"¿Eliminar la conexión \"{name}\" ({dialect})? Solo se eliminan las configuraciones de conexión guardadas en DSH, no la base de datos real, los archivos SQLite o los archivos de exportación históricos.","clearResults":"Limpia las instantáneas históricas internas del complemento y conserva solo las {keep} más recientes; Los archivos exportados no se ven afectados.","askAiPrompt":"Encontré un error al utilizar el asistente de base de datos DSH AI. Por favor ayúdame a localizarlo y dame los pasos de reparación.\n\nProyecto: {project} ({id})\nError: {message}\n\nPrimero determine la causa (configuración, cliente, permisos, defectos de red o complementos) y proporcione pasos ejecutables para la solución de problemas; Si se considera que es un defecto del complemento, indique el archivo y la reparación mínima. No modifiques datos de producción y no me pidas tu contraseña."},
      "fr": {"deleteProject":"Supprimer le projet « {name} » ? Les paramètres du projet sont supprimés et les fichiers de résultats historiques restent sur le disque.","deleteProjectWithHint":"Supprimer le projet « {name} » ? {hint}","deleteConnection":"Supprimer la connexion \"{name}\" ({dialect}) ? Seuls les paramètres de connexion enregistrés dans DSH sont supprimés, pas la base de données réelle, les fichiers SQLite ou les fichiers d'exportation historiques.","clearResults":"Nettoyez les instantanés historiques internes du plug-in, en ne conservant que les {keep} les plus récents ; les fichiers exportés ne sont pas affectés.","askAiPrompt":"J'ai rencontré une erreur lors de l'utilisation de l'assistant de base de données DSH AI. S'il vous plaît, aidez-moi à le localiser et donnez-moi les étapes de réparation.\n\nProjet : {project} ({id})\nErreur : {message}\n\nVeuillez d'abord déterminer la cause (défauts de configuration, de client, d'autorisations, de réseau ou de plug-in) et fournir des étapes de dépannage exécutables ; s'il s'agit d'un défaut du plug-in, veuillez indiquer le fichier et la réparation minimale. Ne modifiez pas les données de production et ne me demandez pas votre mot de passe."},
      "de": {"deleteProject":"Projekt „{name}“ löschen? Die Projekteinstellungen werden gelöscht und historische Ergebnisdateien bleiben auf der Festplatte.","deleteProjectWithHint":"Projekt „{name}“ löschen? {hint}","deleteConnection":"Verbindung „{name}“ ({dialect}) löschen? Es werden nur die in DSH gespeicherten Verbindungseinstellungen gelöscht, nicht die echte Datenbank, SQLite-Dateien oder historischen Exportdateien.","clearResults":"Bereinigen Sie die internen historischen Snapshots des Plug-Ins und behalten Sie nur die neuesten {keep}; exportierte Dateien sind nicht betroffen.","askAiPrompt":"Bei der Verwendung des DSH AI-Datenbankassistenten ist ein Fehler aufgetreten. Bitte helfen Sie mir, es zu finden und geben Sie mir die Reparaturschritte.\n\nProjekt: {project} ({id})\nFehler: {message}\n\nBitte ermitteln Sie zunächst die Ursache (Konfigurations-, Client-, Berechtigungs-, Netzwerk- oder Plug-in-Defekte) und stellen Sie ausführbare Schritte zur Fehlerbehebung bereit; Wenn festgestellt wird, dass es sich um einen Plug-In-Defekt handelt, geben Sie bitte die Datei und die Mindestreparatur an. Ändern Sie keine Produktionsdaten und fragen Sie mich nicht nach Ihrem Passwort."},
      "ru": {"deleteProject":"Удалить проект \"{name}\"? Настройки проекта удаляются, а файлы исторических результатов остаются на диске.","deleteProjectWithHint":"Удалить проект \"{name}\"? {hint}","deleteConnection":"Удалить соединение «{name}» ({dialect})? Удалены только настройки подключения, сохраненные в DSH, а не реальная база данных, файлы SQLite или исторические файлы экспорта.","clearResults":"Очистите внутренние исторические снимки плагина, оставив только самые последние {keep}; экспортированные файлы не затрагиваются.","askAiPrompt":"Я столкнулся с ошибкой при использовании помощника по работе с базами данных DSH AI. Пожалуйста, помогите мне найти его и дайте мне инструкции по ремонту.\n\nПроект: {project} ({id})\nОшибка: {message}\n\nСначала определите причину (конфигурация, клиент, разрешения, дефекты сети или подключаемого модуля) и предоставьте выполнимые действия по устранению неполадок; если это будет признано дефектом плагина, укажите файл и минимальный ремонт. Не изменяйте производственные данные и не спрашивайте у меня свой пароль."},
      "pt": {"deleteProject":"Excluir o projeto \"{name}\"? As configurações do projeto são excluídas e os arquivos de resultados históricos permanecem no disco.","deleteProjectWithHint":"Excluir o projeto \"{name}\"? {hint}","deleteConnection":"Excluir conexão \"{name}\" ({dialect})? Somente as configurações de conexão salvas no DSH são excluídas, não o banco de dados real, os arquivos SQLite ou os arquivos históricos de exportação.","clearResults":"Limpe os snapshots históricos internos do plug-in, mantendo apenas os {keep} mais recentes; os arquivos exportados não são afetados.","askAiPrompt":"Encontrei um erro ao usar o assistente de banco de dados DSH AI. Por favor, ajude-me a localizá-lo e me dê as etapas de reparo.\n\nProjeto: {project} ({id})\nErro: {message}\n\nPrimeiro determine a causa (defeitos de configuração, cliente, permissões, rede ou plug-in) e forneça etapas executáveis de solução de problemas; se for considerado um defeito de plug-in, indique o arquivo e o reparo mínimo. Não modifique os dados de produção e não me peça sua senha."},
    };
    UI_TEMPLATES.zh = {
      deleteProject: '确认删除项目「{name}」？项目配置会删除，历史结果文件保留在磁盘上。',
      deleteProjectWithHint: '确认删除项目「{name}」？{hint}',
      deleteConnection: '删除连接「{name}」（{dialect}）？只会删除 DSH 中保存的连接配置，不会删除真实数据库、SQLite 文件或历史导出文件。',
      clearResults: '清理插件内部历史快照，仅保留最近 {keep} 个；已导出的 Excel/CSV/SQL 文件不会受影响。',
      askAiPrompt: '我在使用 DSH AI 数据库助手时遇到错误，请帮我定位并给出修复步骤。\n\n项目：{project}（{id}）\n错误：{message}\n\n请先判断原因（配置、客户端、权限、网络或插件缺陷），给出可执行排查步骤；如判断是插件缺陷，请指出文件与最小修复方案。不要修改生产数据，也不要向我索取密码。',
    };

    /**
     * Phase-14 workbench templates (ten languages).
     *
     * Composed workbench notices ("saved, but…", counts, copied/deleted
     * connections) cannot be exact-match entries, so they use the same named
     * template mechanism as the confirm dialogs above. Merged into
     * UI_TEMPLATES so `tf()` resolves them for every locale.
     */
    const UI_PHASE14_TEMPLATES = {
      zh: {
        sshFingerprintConfirm: 'SSH 服务器主机指纹：\n{fingerprint}\n\n请核对这是目标服务器，且不是中间人。确认后保存到当前表单。',
        savedWithSshFingerprintPending: '{base}；SSH 配置已保存。请重新点「编辑」，再点「获取指纹」核对后保存。',
        savedTestPassed: '{base}；当前表单已通过测试连接。',
        savedTestStale: '{base}；最近一次测试未通过或已过期，当前连接尚不可用。',
        savedUntested: '{base}；尚未验证连接，请点击「测试连接」。',
        savedPasswordNotStored: '{base}；本次密码未保存，后续查询需要改用 DSH 凭据引用。',
        savedCredentialWarning: '{base}；但{details}。请稍后重新编辑该连接并再次保存相应的凭据。',
        credentialDetail: '{label}（{message}）',
        sentToSession: '已发送到会话 {session}，正在切换过去；后续可在该会话继续追问。',
        clearedHistory: '已清理 {removed} 个历史快照，保留 {kept} 个；导出的文件未受影响。',
        copiedConnection: '已复制数据库连接：{name}',
        deletedConnection: '已删除连接：{name}',
        resultRowSummary: '{rows} 行 · 完整性：{integrity} · {ms} ms · {consistency}',
        testFailedWithCategory: '连接失败 · {category}',
        resultModalTitle: '查询结果 {resultId}',
      },
      en: {
        sshFingerprintConfirm: 'SSH server host fingerprint:\n{fingerprint}\n\nCheck that this is the target server and not a man-in-the-middle. Confirm to save it to the current form.',
        savedWithSshFingerprintPending: '{base}; the SSH configuration is saved. Click “Edit” again, then “Get fingerprint”, verify it and save.',
        savedTestPassed: '{base}; the current form passed the connection test.',
        savedTestStale: '{base}; the last test failed or is outdated, so the connection is not usable yet.',
        savedUntested: '{base}; the connection has not been verified yet — click “Test connection”.',
        savedPasswordNotStored: '{base}; this password was not saved, so later queries must use a DSH credential reference instead.',
        savedCredentialWarning: '{base}; however, {details}. Reopen this connection later and save the missing credential again.',
        credentialDetail: '{label} ({message})',
        sentToSession: 'Sent to session {session}; switching over. Continue asking there if needed.',
        clearedHistory: 'Cleared {removed} history snapshots, kept {kept}; exported files are untouched.',
        copiedConnection: 'Copied database connection: {name}',
        deletedConnection: 'Deleted connection: {name}',
        resultRowSummary: '{rows} rows · completeness: {integrity} · {ms} ms · {consistency}',
        testFailedWithCategory: 'Connection failed · {category}',
        resultModalTitle: 'Query result {resultId}',
      },
      'zh-TW': {
        sshFingerprintConfirm: 'SSH 伺服器主機指紋：\n{fingerprint}\n\n請核對這是目標伺服器，且不是中間人。確認後儲存到目前表單。',
        savedWithSshFingerprintPending: '{base}；SSH 設定已儲存。請重新點「編輯」，再點「取得指紋」核對後儲存。',
        savedTestPassed: '{base}；目前表單已通過連線測試。',
        savedTestStale: '{base}；最近一次測試未通過或已過期，目前連線尚不可用。',
        savedUntested: '{base}；尚未驗證連線，請點選「測試連線」。',
        savedPasswordNotStored: '{base}；本次密碼未儲存，後續查詢需要改用 DSH 認證資料參照。',
        savedCredentialWarning: '{base}；但{details}。請稍後重新編輯該連線並再次儲存相應的認證資料。',
        credentialDetail: '{label}（{message}）',
        sentToSession: '已傳送到工作階段 {session}，正在切換過去；後續可在該工作階段繼續追問。',
        clearedHistory: '已清理 {removed} 個歷史快照，保留 {kept} 個；匯出的檔案未受影響。',
        copiedConnection: '已複製資料庫連線：{name}',
        deletedConnection: '已刪除連線：{name}',
        resultRowSummary: '{rows} 列 · 完整性：{integrity} · {ms} ms · {consistency}',
        testFailedWithCategory: '連線失敗 · {category}',
        resultModalTitle: '查詢結果 {resultId}',
      },
      ja: {
        sshFingerprintConfirm: 'SSH サーバーのホスト鍵指紋:\n{fingerprint}\n\nこれが対象サーバーであり、中間者攻撃でないことを確認してください。確認すると現在のフォームに保存されます。',
        savedWithSshFingerprintPending: '{base}；SSH 設定は保存されました。もう一度「編集」をクリックし、「指紋を取得」で確認してから保存してください。',
        savedTestPassed: '{base}；現在のフォームは接続テストに合格しています。',
        savedTestStale: '{base}；直近のテストに合格していないか古いため、現在の接続はまだ使用できません。',
        savedUntested: '{base}；接続はまだ検証されていません。「接続テスト」をクリックしてください。',
        savedPasswordNotStored: '{base}；今回のパスワードは保存されていません。以降のクエリでは DSH 認証情報の参照を使用してください。',
        savedCredentialWarning: '{base}；ただし、{details}。後でこの接続を再度編集し、該当する認証情報を保存し直してください。',
        credentialDetail: '{label}（{message}）',
        sentToSession: 'セッション {session} に送信しました。切り替え中です。以降はそのセッションで続けて質問できます。',
        clearedHistory: '{removed} 件の履歴スナップショットを削除し、{kept} 件を保持しました。エクスポートされたファイルは影響を受けません。',
        copiedConnection: 'データベース接続をコピーしました: {name}',
        deletedConnection: '接続を削除しました: {name}',
        resultRowSummary: '{rows} 行 · 整合性: {integrity} · {ms} ms · {consistency}',
        testFailedWithCategory: '接続失敗 · {category}',
        resultModalTitle: 'クエリ結果 {resultId}',
      },
      ko: {
        sshFingerprintConfirm: 'SSH 서버 호스트 지문:\n{fingerprint}\n\n대상 서버가 맞고 중간자 공격이 아닌지 확인하십시오. 확인하면 현재 양식에 저장됩니다.',
        savedWithSshFingerprintPending: '{base}; SSH 설정이 저장되었습니다. 다시 “편집”을 누른 뒤 “지문 가져오기”로 확인하고 저장하십시오.',
        savedTestPassed: '{base}; 현재 양식이 연결 테스트를 통과했습니다.',
        savedTestStale: '{base}; 최근 테스트가 실패했거나 오래되어 현재 연결을 아직 사용할 수 없습니다.',
        savedUntested: '{base}; 연결이 아직 확인되지 않았습니다. “연결 테스트”를 클릭하십시오.',
        savedPasswordNotStored: '{base}; 이번 비밀번호는 저장되지 않았습니다. 이후 쿼리에서는 DSH 자격 증명 참조를 사용해야 합니다.',
        savedCredentialWarning: '{base}; 그러나 {details}. 나중에 이 연결을 다시 편집하여 해당 자격 증명을 다시 저장하십시오.',
        credentialDetail: '{label}({message})',
        sentToSession: '세션 {session}(으)로 보냈습니다. 전환 중입니다. 이후 해당 세션에서 계속 질문할 수 있습니다.',
        clearedHistory: '기록 스냅샷 {removed}개를 정리하고 {kept}개를 유지했습니다. 내보낸 파일은 영향을 받지 않습니다.',
        copiedConnection: '데이터베이스 연결을 복사했습니다: {name}',
        deletedConnection: '연결을 삭제했습니다: {name}',
        resultRowSummary: '{rows}행 · 무결성: {integrity} · {ms} ms · {consistency}',
        testFailedWithCategory: '연결 실패 · {category}',
        resultModalTitle: '쿼리 결과 {resultId}',
      },
      es: {
        sshFingerprintConfirm: 'Huella del host del servidor SSH:\n{fingerprint}\n\nCompruebe que sea el servidor de destino y no un intermediario. Al confirmar se guarda en este formulario.',
        savedWithSshFingerprintPending: '{base}; la configuración SSH está guardada. Vuelva a pulsar «Editar», luego «Obtener huella», verifíquela y guarde.',
        savedTestPassed: '{base}; el formulario actual superó la prueba de conexión.',
        savedTestStale: '{base}; la última prueba falló o está desactualizada, así que la conexión aún no es utilizable.',
        savedUntested: '{base}; la conexión aún no se ha verificado; pulse «Probar conexión».',
        savedPasswordNotStored: '{base}; esta contraseña no se guardó, así que las consultas posteriores deben usar una referencia de credencial de DSH.',
        savedCredentialWarning: '{base}; sin embargo, {details}. Vuelva a editar esta conexión más tarde y guarde de nuevo la credencial correspondiente.',
        credentialDetail: '{label} ({message})',
        sentToSession: 'Enviado a la sesión {session}; cambiando a ella. Puede seguir preguntando allí.',
        clearedHistory: 'Se limpiaron {removed} instantáneas del historial y se conservaron {kept}; los archivos exportados no se modifican.',
        copiedConnection: 'Conexión de base de datos copiada: {name}',
        deletedConnection: 'Conexión eliminada: {name}',
        resultRowSummary: '{rows} filas · integridad: {integrity} · {ms} ms · {consistency}',
        testFailedWithCategory: 'Conexión fallida · {category}',
        resultModalTitle: 'Resultado de la consulta {resultId}',
      },
      fr: {
        sshFingerprintConfirm: 'Empreinte de l’hôte du serveur SSH :\n{fingerprint}\n\nVérifiez qu’il s’agit bien du serveur cible et non d’un intermédiaire. Confirmez pour l’enregistrer dans ce formulaire.',
        savedWithSshFingerprintPending: '{base} ; la configuration SSH est enregistrée. Cliquez de nouveau sur « Modifier », puis « Obtenir l’empreinte », vérifiez-la et enregistrez.',
        savedTestPassed: '{base} ; le formulaire actuel a réussi le test de connexion.',
        savedTestStale: '{base} ; le dernier test a échoué ou est obsolète, la connexion n’est donc pas encore utilisable.',
        savedUntested: '{base} ; la connexion n’a pas encore été vérifiée — cliquez sur « Tester la connexion ».',
        savedPasswordNotStored: '{base} ; ce mot de passe n’a pas été enregistré ; les requêtes suivantes doivent utiliser une référence d’identifiant DSH.',
        savedCredentialWarning: '{base} ; toutefois, {details}. Rouvrez cette connexion plus tard et enregistrez à nouveau l’identifiant concerné.',
        credentialDetail: '{label} ({message})',
        sentToSession: 'Envoyé à la session {session} ; bascule en cours. Vous pouvez continuer à y poser des questions.',
        clearedHistory: '{removed} instantanés d’historique ont été nettoyés, {kept} conservés ; les fichiers exportés ne sont pas affectés.',
        copiedConnection: 'Connexion de base de données copiée : {name}',
        deletedConnection: 'Connexion supprimée : {name}',
        resultRowSummary: '{rows} lignes · intégrité : {integrity} · {ms} ms · {consistency}',
        testFailedWithCategory: 'Échec de la connexion · {category}',
        resultModalTitle: 'Résultat de la requête {resultId}',
      },
      de: {
        sshFingerprintConfirm: 'SSH-Server-Host-Fingerabdruck:\n{fingerprint}\n\nPrüfen Sie, dass dies der Zielserver und kein Man-in-the-Middle ist. Nach Bestätigung wird er im aktuellen Formular gespeichert.',
        savedWithSshFingerprintPending: '{base}; die SSH-Konfiguration ist gespeichert. Klicken Sie erneut auf „Bearbeiten“, dann auf „Fingerabdruck abrufen“, prüfen Sie ihn und speichern Sie.',
        savedTestPassed: '{base}; das aktuelle Formular hat den Verbindungstest bestanden.',
        savedTestStale: '{base}; der letzte Test ist fehlgeschlagen oder veraltet, die Verbindung ist daher noch nicht nutzbar.',
        savedUntested: '{base}; die Verbindung wurde noch nicht geprüft – klicken Sie auf „Verbindung testen“.',
        savedPasswordNotStored: '{base}; dieses Passwort wurde nicht gespeichert, spätere Abfragen müssen daher eine DSH-Anmeldedatenreferenz verwenden.',
        savedCredentialWarning: '{base}; jedoch {details}. Bearbeiten Sie diese Verbindung später erneut und speichern Sie die fehlenden Anmeldedaten noch einmal.',
        credentialDetail: '{label} ({message})',
        sentToSession: 'An Sitzung {session} gesendet; Wechsel läuft. Dort können Sie weiter fragen.',
        clearedHistory: '{removed} Verlaufs-Snapshots bereinigt, {kept} behalten; exportierte Dateien sind unverändert.',
        copiedConnection: 'Datenbankverbindung kopiert: {name}',
        deletedConnection: 'Verbindung gelöscht: {name}',
        resultRowSummary: '{rows} Zeilen · Integrität: {integrity} · {ms} ms · {consistency}',
        testFailedWithCategory: 'Verbindung fehlgeschlagen · {category}',
        resultModalTitle: 'Abfrageergebnis {resultId}',
      },
      ru: {
        sshFingerprintConfirm: 'Отпечаток хоста SSH-сервера:\n{fingerprint}\n\nУбедитесь, что это целевой сервер, а не посредник. После подтверждения он будет сохранён в текущей форме.',
        savedWithSshFingerprintPending: '{base}; конфигурация SSH сохранена. Снова нажмите «Изменить», затем «Получить отпечаток», сверьте его и сохраните.',
        savedTestPassed: '{base}; текущая форма прошла проверку подключения.',
        savedTestStale: '{base}; последняя проверка не удалась или устарела, поэтому подключение пока недоступно.',
        savedUntested: '{base}; подключение ещё не проверено — нажмите «Проверить подключение».',
        savedPasswordNotStored: '{base}; этот пароль не сохранён, поэтому последующие запросы должны использовать ссылку на учётные данные DSH.',
        savedCredentialWarning: '{base}; однако {details}. Позже снова откройте это подключение и сохраните нужные учётные данные.',
        credentialDetail: '{label} ({message})',
        sentToSession: 'Отправлено в сеанс {session}; выполняется переключение. Продолжайте задавать вопросы там.',
        clearedHistory: 'Очищено {removed} снимков истории, сохранено {kept}; экспортированные файлы не затронуты.',
        copiedConnection: 'Подключение к базе данных скопировано: {name}',
        deletedConnection: 'Подключение удалено: {name}',
        resultRowSummary: '{rows} строк · целостность: {integrity} · {ms} ms · {consistency}',
        testFailedWithCategory: 'Ошибка подключения · {category}',
        resultModalTitle: 'Результат запроса {resultId}',
      },
      pt: {
        sshFingerprintConfirm: 'Impressão digital do host do servidor SSH:\n{fingerprint}\n\nConfirme que este é o servidor de destino e não um intermediário. Ao confirmar, ela é salva neste formulário.',
        savedWithSshFingerprintPending: '{base}; a configuração SSH foi salva. Clique novamente em «Editar», depois em «Obter impressão digital», confira e salve.',
        savedTestPassed: '{base}; o formulário atual passou no teste de conexão.',
        savedTestStale: '{base}; o último teste falhou ou está desatualizado, então a conexão ainda não é utilizável.',
        savedUntested: '{base}; a conexão ainda não foi verificada — clique em «Testar conexão».',
        savedPasswordNotStored: '{base}; esta senha não foi salva, então as consultas seguintes devem usar uma referência de credencial DSH.',
        savedCredentialWarning: '{base}; no entanto, {details}. Reabra esta conexão mais tarde e salve novamente a credencial correspondente.',
        credentialDetail: '{label} ({message})',
        sentToSession: 'Enviado para a sessão {session}; alternando. Continue perguntando por lá.',
        clearedHistory: '{removed} instantâneos do histórico foram limpos e {kept} mantidos; os arquivos exportados não foram afetados.',
        copiedConnection: 'Conexão de banco de dados copiada: {name}',
        deletedConnection: 'Conexão excluída: {name}',
        resultRowSummary: '{rows} linhas · integridade: {integrity} · {ms} ms · {consistency}',
        testFailedWithCategory: 'Falha na conexão · {category}',
        resultModalTitle: 'Resultado da consulta {resultId}',
      },
    };
    for (const [locale, entries] of Object.entries(UI_PHASE14_TEMPLATES)) {
      UI_TEMPLATES[locale] = Object.assign(UI_TEMPLATES[locale] ?? {}, entries);
    }

    /** Fill a locale template with named parameters. */
    function tf(key, params) {
      const table = UI_TEMPLATES[activeLocale] ?? UI_TEMPLATES.zh;
      const template = table?.[key] ?? UI_TEMPLATES.zh[key];
      if (typeof template !== 'string') return '';
      return template.replace(/\{(\w+)\}/g, (match, name) => (params && name in params ? String(params[name]) : match));
    }

    /** Normalise a DSH locale id to the three supported UI languages. */
    function normalizeLocale(value) {
      const tag = String(value ?? '').trim().toLowerCase().replace(/_/g, '-');
      if (tag.startsWith('zh')) {
        return tag.includes('hant') || /^zh-(tw|hk|mo)(-|$)/.test(tag) ? 'zh-TW' : 'zh';
      }
      if (tag.startsWith('en')) return 'en';
      for (const id of ['ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt']) {
        if (tag === id || tag.startsWith(`${id}-`)) return id;
      }
      return 'zh';
    }

    const TRANSLATE_PROP_NAMES = new Set(['title', 'placeholder', 'label', 'hint', 'aria-label', 'alt', 'description']);

    /** Translate display-only props; never touch values, keys or handlers. */
    function translateDisplayProps(props) {
      if (props === null || typeof props !== 'object' || activeLocale === 'zh') return props;
      let out = null;
      for (const name of Object.keys(props)) {
        if (name !== 'children' && !TRANSLATE_PROP_NAMES.has(name)) continue;
        const value = props[name];
        if (typeof value !== 'string') continue;
        const next = tr(value);
        if (next === value) continue;
        if (out === null) out = {...props};
        out[name] = next;
      }
      return out ?? props;
    }

    /** Translate one rendered string through exact matches and regex rules. */
    function tr(text) {
      if (typeof text !== 'string' || text === '' || activeLocale === 'zh') return text;
      const exact = UI_TEXT[activeLocale]?.[text];
      if (typeof exact === 'string') return exact;
      const dynamic = UI_DYNAMIC[activeLocale];
      if (dynamic !== undefined) {
        let match = /^第 (\d+) \/ (\d+) 页 · 共 (\d+) 条$/.exec(text);
        if (match !== null) return dynamic.page(match[1], match[2], match[3]);
        match = /^(\d+) 条结果$/.exec(text);
        if (match !== null) return dynamic.results(match[1]);
        match = /^(\d+) 个数据源 · 结果 (\d+) 个$/.exec(text);
        if (match !== null) return dynamic.sources(match[1], match[2]);
        match = /^保存目录：(.+)$/.exec(text);
        if (match !== null) return dynamic.dir(match[1]);
        match = /^已导出到 (.+)：(.+)$/.exec(text);
        if (match !== null) return dynamic.exported(match[1], match[2]);
        match = /^数据库连接已保存，但测试连接未通过：(.+)$/.exec(text);
        if (match !== null) return dynamic.testFail(match[1]);
      }
      for (const [pattern, replace] of (UI_RULES[activeLocale] ?? [])) {
        if (pattern.test(text)) return text.replace(pattern, (...args) => replace(args));
      }
      return text;
    }

    let activeLocale = 'zh';
    function t(key) {
      const base = DICT.zh[key] ?? key;
      if (activeLocale === 'zh') return base;
      const table = DICT[activeLocale];
      if (table !== undefined && typeof table[key] === 'string') return table[key];
      return tr(base);
    }

    /* ------------------------------------------------------------------ */
    /* Styles                                                              */
    /* ------------------------------------------------------------------ */

    const CSS = `
      .ita-page {
        box-sizing: border-box; flex: 1 1 auto; min-height: 0; height: 100%; overflow: auto;
        padding: var(--ita-page-pad-top) var(--ita-page-pad-x) var(--ita-page-pad-bottom);
        color: var(--ita-text-primary); font-size: var(--ita-font-body); line-height: var(--ita-lh-body);
        background: radial-gradient(1200px 420px at 12% -8%, color-mix(in srgb, var(--ita-color-focus) 8%, transparent), transparent 70%);
      }
      .ita-wrap { width: 100%; max-width: var(--ita-page-max); margin: 0 auto; display: flex; flex-direction: column; gap: var(--ita-stack-gap); padding-bottom: var(--ita-space-3); }

      /* Hero */
      .ita-hero { position: relative; display: flex; align-items: flex-start; justify-content: space-between; gap: var(--ita-space-5); flex-wrap: wrap;
        padding: var(--ita-hero-pad); border-radius: var(--ita-radius-3xl); border: var(--ita-border-hairline) solid var(--ita-border-default);
        background: linear-gradient(135deg, color-mix(in srgb, var(--ita-color-focus) 7%, transparent) 0%, transparent 52%),
          var(--ita-surface-card); overflow: hidden; }
      .ita-hero::after { content: ""; position: absolute; right: -70px; top: -90px; width: var(--ita-hero-orb); height: var(--ita-hero-orb); border-radius: 50%;
        background: radial-gradient(circle, color-mix(in srgb, var(--ita-color-focus) 16%, transparent), transparent 70%);
        pointer-events: none; }
      .ita-hero-main { position: relative; z-index: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--ita-space-2); }
      .ita-eyebrow { color: var(--ita-text-tertiary); font-size: var(--ita-font-micro); line-height: var(--ita-lh-micro);
        font-weight: var(--ita-weight-semibold); letter-spacing: 0.14em; text-transform: uppercase; }
      .ita-title { margin: 0; font-size: var(--ita-font-display); line-height: var(--ita-lh-display); font-weight: var(--ita-weight-bold); letter-spacing: 0.01em; }
      .ita-sub { margin: 0; max-width: var(--ita-sub-max); color: var(--ita-text-secondary); font-size: var(--ita-font-body); line-height: var(--ita-lh-body); }
      .ita-stage-pill { position: relative; z-index: 1; flex: none; display: inline-flex; align-items: center; gap: var(--ita-space-3); max-width: var(--ita-pill-max);
        height: var(--ita-pill-h); padding: 0 var(--ita-space-4); border-radius: var(--ita-radius-pill); font-size: var(--ita-font-small); font-weight: var(--ita-weight-semibold);
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        color: var(--ita-color-focus);
        border: var(--ita-border-hairline) solid color-mix(in srgb, var(--ita-color-focus) 34%, var(--ita-border-default));
        background: color-mix(in srgb, var(--ita-color-focus) 9%, transparent); }
      .ita-stage-dot { width: var(--ita-dot); height: var(--ita-dot); border-radius: 50%;
        background: var(--ita-color-focus); }
      .ita-hero-side { position: relative; z-index: 1; display: flex; align-items: center; gap: var(--ita-space-3); flex-wrap: wrap; justify-content: flex-end; }
      .ita-hero-note { flex: none; font-size: var(--ita-font-caption); color: var(--ita-text-tertiary);
        padding: 0 var(--ita-space-4); height: var(--ita-pill-h); display: inline-flex; align-items: center; border-radius: var(--ita-radius-pill);
        border: var(--ita-border-hairline) solid var(--ita-border-default); background: var(--ita-surface-muted); }
      .ita-db-icon { flex: none; width: var(--ita-tile-md); height: var(--ita-tile-md); border-radius: var(--ita-radius-lg); display: grid; place-items: center;
        color: var(--ita-color-focus);
        background: color-mix(in srgb, var(--ita-color-focus) 10%, transparent); }

      /* Project row + segmented tabs */
      .ita-navcard { display: flex; flex-direction: column; gap: var(--ita-space-4); padding: var(--ita-navcard-pad);
        border: var(--ita-border-hairline) solid var(--ita-border-default); border-radius: var(--ita-radius-2xl);
        background: var(--ita-surface-card); }
      .ita-tabs { display: flex; gap: var(--ita-space-1); padding: var(--ita-space-1); border-radius: var(--ita-radius-xl); border: var(--ita-border-hairline) solid var(--ita-border-subtle);
        background: var(--ita-surface-muted); overflow-x: auto; }
      .ita-tab { appearance: none; border: 0; background: transparent; color: var(--ita-text-secondary);
        font: inherit; font-size: var(--ita-font-body); font-weight: var(--ita-weight-medium); line-height: var(--ita-lh-body); white-space: nowrap; cursor: pointer;
        padding: var(--ita-space-2) var(--ita-space-5); border-radius: var(--ita-radius-md); transition: background 0.15s, color 0.15s, box-shadow 0.15s; }
      .ita-tab:hover { color: var(--ita-text-primary);
        background: var(--ita-surface-hover); }
      .ita-tab:focus-visible { outline: 2px solid var(--ita-color-focus); outline-offset: 1px; }

      /* Cards */
      .ita-phase { display: flex; flex-direction: column; gap: var(--ita-space-4); }
      .ita-card { position: relative; display: flex; flex-direction: column; gap: var(--ita-card-gap); padding: var(--ita-card-pad); margin: 0;
        scroll-margin-top: var(--ita-space-4);
        border: var(--ita-border-hairline) solid var(--ita-border-default); border-radius: var(--ita-radius-2xl);
        background: var(--ita-surface-card);
        box-shadow: var(--ita-shadow-soft); }
      .ita-card-head { display: flex; align-items: center; justify-content: space-between; gap: var(--ita-space-4); flex-wrap: wrap; }
      .ita-card-title { margin: 0; font-size: var(--ita-font-title); font-weight: var(--ita-weight-semibold); line-height: var(--ita-lh-body); letter-spacing: 0.01em;
        display: flex; align-items: center; gap: var(--ita-space-3); }
      .ita-card-heading { min-width: 0; display: flex; align-items: center; gap: var(--ita-space-3); flex: 1 1 auto; }
      .ita-card-toggle { flex: none; width: var(--ita-card-toggle-size); height: var(--ita-card-toggle-size); padding: 0; border: 0; border-radius: var(--ita-radius-sm);
        background: transparent; color: var(--ita-text-tertiary); display: inline-flex; align-items: center; justify-content: center;
        cursor: pointer; }
      @media (hover: hover) { .ita-card-toggle:hover { background: var(--ita-surface-hover); color: var(--ita-text-primary); } }
      .ita-card-toggle:focus-visible { outline: 2px solid var(--ita-color-focus); outline-offset: 1px; }
      .ita-card-toggle svg { width: var(--ita-icon-xs); height: var(--ita-icon-xs); transition: transform 0.15s; }
      .ita-card[data-open="true"] .ita-card-toggle svg { transform: rotate(180deg); }
      .ita-card-title { min-width: 0; }
      .ita-card-count { flex: none; display: inline-flex; align-items: center; justify-content: center; min-width: var(--ita-icon-xl);
        height: var(--ita-icon-lg); padding: 0 var(--ita-space-2); border-radius: var(--ita-radius-pill); background: var(--ita-surface-muted);
        border: var(--ita-border-hairline) solid var(--ita-border-subtle); color: var(--ita-text-secondary);
        font-size: var(--ita-font-caption); font-weight: var(--ita-weight-semibold); line-height: var(--ita-lh-caption); }
      .ita-card-summary { min-width: 0; flex: 0 1 auto; color: var(--ita-text-tertiary); font-size: var(--ita-font-caption);
        font-weight: var(--ita-weight-regular); line-height: var(--ita-lh-caption); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .ita-card-body { display: flex; flex-direction: column; gap: var(--ita-card-gap); min-width: 0; }
      .ita-card-body[hidden] { display: none; }

      /* Delivery directory */
      .ita-dir { display: flex; align-items: flex-start; gap: var(--ita-dir-gap); padding: var(--ita-dir-pad);
        border: var(--ita-border-hairline) solid color-mix(in srgb, var(--ita-color-focus) 18%, var(--ita-border-default));
        border-radius: var(--ita-radius-panel);
        background: linear-gradient(135deg, color-mix(in srgb, var(--ita-color-focus) 5%, transparent), transparent 55%),
          var(--ita-surface-layer); }
      .ita-dir-icon { flex: none; width: var(--ita-tile-lg); height: var(--ita-tile-lg); border-radius: var(--ita-radius-xl); display: grid; place-items: center;
        color: var(--ita-color-focus);
        background: color-mix(in srgb, var(--ita-color-focus) 11%, transparent);
        border: var(--ita-border-hairline) solid color-mix(in srgb, var(--ita-color-focus) 18%, transparent); }
      .ita-dir-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: var(--ita-space-3); }
      .ita-dir-head { display: flex; align-items: center; gap: var(--ita-space-3); flex-wrap: wrap; }
      .ita-dir-title { font-size: var(--ita-font-body); font-weight: var(--ita-weight-semibold); color: var(--ita-text-primary); }
      .ita-dir-row { display: flex; align-items: center; gap: var(--ita-space-3); flex-wrap: wrap; }
      .ita-dir-row .ita-input { flex: 1 1 var(--ita-path-basis, 340px); min-width: var(--ita-path-min); height: var(--ita-ctl-h-md); font-family: var(--ds-font-family-code, ui-monospace, Menlo, monospace);
        font-size: var(--ita-font-body); letter-spacing: -0.01em; }
      .ita-dir-actions { display: flex; align-items: center; gap: var(--ita-space-3); flex: none; }
      @media (width <= 720px) { .ita-dir { padding: var(--ita-space-4); } .ita-dir-icon { display: none; } .ita-dir-actions { width: 100%; } .ita-dir-actions .ita-btn { flex: 1; } }

      /* Ask panel */
      .ita-ask { display: flex; flex-direction: column; gap: var(--ita-space-4); }
      .ita-ask .ita-textarea { min-height: var(--ita-ask-textarea-min); font-size: var(--ita-font-body); line-height: var(--ita-lh-body); padding: var(--ita-space-4); }
      .ita-ask-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--ita-space-4); flex-wrap: wrap; }
      .ita-kbd { display: inline-flex; align-items: center; gap: var(--ita-space-1); color: var(--ita-text-tertiary); font-size: var(--ita-font-caption); }
      .ita-kbd kbd { font-family: var(--ds-font-family-code, ui-monospace, Menlo, monospace); font-size: var(--ita-font-micro); line-height: var(--ita-lh-micro);
        padding: 0 var(--ita-space-2); border-radius: var(--ita-radius-sm); border: var(--ita-border-hairline) solid var(--ita-border-default);
        background: var(--ita-surface-muted); }

      .ita-pager { display: flex; align-items: center; justify-content: space-between; gap: var(--ita-space-4); flex-wrap: wrap;
        padding-top: var(--ita-space-4); border-top: var(--ita-border-hairline) solid var(--ita-border-subtle); }

      /* Result row */
      .ita-result { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--ita-space-4) var(--ita-space-6); align-items: start;
        padding: var(--ita-space-5); border-radius: var(--ita-radius-panel); border: var(--ita-border-hairline) solid var(--ita-border-default);
        background: var(--ita-surface-layer); transition: border-color 0.15s, background 0.15s; }
      @media (hover: hover) { .ita-result:hover { border-color: var(--ita-border-strong); background: color-mix(in srgb, var(--ita-text-primary) 2%, var(--ita-surface-layer)); } }
      .ita-result-main { min-width: 0; display: flex; flex-direction: column; gap: var(--ita-space-3); }
      .ita-result-head { display: flex; align-items: center; gap: var(--ita-space-3); flex-wrap: wrap; min-width: 0; }
      .ita-result-title { font-size: var(--ita-font-body); font-weight: var(--ita-weight-semibold); line-height: var(--ita-lh-body); overflow-wrap: anywhere; }
      .ita-result-meta { display: flex; align-items: center; gap: var(--ita-space-3); flex-wrap: wrap; color: var(--ita-text-tertiary);
        font-size: var(--ita-font-caption); line-height: var(--ita-lh-caption); }
      .ita-result-meta .ita-mono { font-family: var(--ds-font-family-code, ui-monospace, Menlo, monospace); font-size: var(--ita-font-micro); letter-spacing: -0.01em; }
      .ita-result-meta .ita-sep { opacity: 0.45; }
      .ita-result-exported { color: var(--ita-state-success); font-size: var(--ita-font-micro); }
      .ita-result-export { color: var(--ita-state-success); font-size: var(--ita-font-micro); line-height: var(--ita-lh-micro); overflow-wrap: anywhere; }
      .ita-result-actions { display: flex; flex-direction: column; align-items: flex-end; gap: var(--ita-space-2); flex: none; }
      .ita-result-actions .ita-btn { min-height: var(--ita-tile-md); height: auto; }
      .ita-result-formats { color: var(--ita-text-tertiary); font-size: var(--ita-font-micro); line-height: var(--ita-lh-micro); white-space: nowrap; }
      @media (width <= 720px) {
        .ita-result { grid-template-columns: minmax(0, 1fr); gap: var(--ita-space-4); padding: var(--ita-space-4); }
        .ita-result-actions { flex-direction: row; align-items: center; justify-content: flex-end; width: 100%; }
        .ita-result-formats { display: none; }
      }

      /* Database form — single token layer for all five dialects.
         Every control in the connection form derives its height, radius,
         typography, border and spacing from these variables so MySQL,
         PostgreSQL, SQL Server, Oracle and SQLite cannot drift apart. */
      .ita-db-form {
        --ita-ctl-h: var(--ita-ctl-h-lg);
        --ita-ctl-radius: var(--ita-radius-md);
        --ita-ctl-font: var(--ita-font-ctl);
        --ita-label-font: var(--ita-font-body);
        --ita-btn-font: var(--ita-font-body);
        --ita-label-gap: var(--ita-space-2);
        --ita-row-gap: var(--ita-space-4);
        --ita-col-gap: var(--ita-space-5);
        --ita-sec-gap: var(--ita-space-4);
        --ita-sec-pad-x: var(--ita-space-5);
        --ita-sec-pad-y: var(--ita-space-5);
        --ita-border: var(--ita-border-control);
        --ita-border-hover: var(--ita-border-control-hover);
        --ita-fill: var(--ita-surface-input);
        --ita-fill-soft: var(--ita-surface-muted);
        --ita-focus: var(--ita-color-focus);
        display: flex; flex-direction: column; gap: var(--ita-sec-gap);
        padding: var(--ita-space-5); margin-top: var(--ita-space-1);
        border: var(--ita-border-hairline) solid var(--ita-border-default); border-radius: var(--ita-radius-xl);
        background: var(--ita-surface-muted); }
      .ita-db-form-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--ita-space-4); }
      .ita-db-form-title { margin: 0; font-size: var(--ita-font-title); font-weight: var(--ita-weight-semibold); line-height: var(--ita-lh-body); }
      .ita-db-form-foot { display: flex; justify-content: flex-end; gap: var(--ita-space-3); padding-top: var(--ita-space-4);
        border-top: var(--ita-border-hairline) solid var(--ita-border-subtle); }

      /* Collapsible sections */
      .ita-db-conn-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--ita-space-4); flex-wrap: wrap; }
      .ita-db-conn-main { min-width: 0; display: flex; flex-direction: column; gap: var(--ita-space-1); }
      .ita-db-conn-summary { display: flex; flex-direction: column; align-items: flex-end; gap: var(--ita-space-1); min-width: 0; max-width: 100%; }
      .ita-db-summary { color: var(--ita-text-secondary); font-size: var(--ita-font-caption); line-height: var(--ita-lh-caption); text-align: right; overflow-wrap: anywhere; }
      @media (width <= 900px) {
        .ita-db-conn-summary { align-items: flex-start; }
        .ita-db-summary { text-align: left; }
      }
      .ita-db-sec { border: var(--ita-border-hairline) solid var(--ita-border-default); border-radius: var(--ita-radius-lg);
        background: var(--ita-fill); overflow: hidden; }
      .ita-db-sec-head { box-sizing: border-box; display: flex; align-items: center; gap: var(--ita-space-4);
        padding: var(--ita-space-2) var(--ita-space-4) var(--ita-space-2) var(--ita-space-5); min-height: var(--ita-ctl-h-lg); }
      .ita-db-sec-toggle { flex: 1 1 auto; min-width: 0; display: grid; grid-template-columns: auto minmax(0, 1fr) auto;
        align-items: center; gap: var(--ita-space-4); padding: var(--ita-space-1) 0; border: 0; border-radius: var(--ita-radius-md); background: transparent;
        color: inherit; font: inherit; text-align: left; cursor: pointer; }
      .ita-db-sec-toggle[data-static="true"] { cursor: default; grid-template-columns: auto minmax(0, 1fr); }
      @media (hover: hover) { button.ita-db-sec-toggle:hover { background: color-mix(in srgb, var(--ita-text-primary) 4%, transparent); } }
      .ita-db-sec-toggle:focus-visible { outline: 2px solid var(--ita-focus); outline-offset: 2px; }
      .ita-db-sec-title { font-size: var(--ita-font-body); font-weight: var(--ita-weight-semibold); line-height: var(--ita-lh-body); white-space: nowrap; }
      .ita-db-sec-sum { min-width: 0; color: var(--ita-text-tertiary);
        font-size: var(--ita-font-caption); line-height: var(--ita-lh-small); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ita-db-sec-badge { display: inline-flex; align-items: center; gap: var(--ita-space-2); flex: none; }
      .ita-db-sec-dot { flex: none; width: var(--ita-dot-lg); height: var(--ita-dot-lg); border-radius: 50%; background: var(--ita-state-error); }
      .ita-db-sec-switch { flex: none; display: inline-flex; align-items: center; gap: var(--ita-space-2); padding: var(--ita-space-half) 0; cursor: pointer; }
      .ita-db-sec-switch .ita-check-text { font-size: var(--ita-font-body); }
      .ita-db-sec-arrow { flex: none; width: var(--ita-icon-xs); height: var(--ita-icon-xs); color: var(--ita-text-tertiary);
        transition: transform 0.15s; }
      .ita-db-sec[data-open="true"] .ita-db-sec-arrow { transform: rotate(180deg); }
      .ita-db-sec-body { padding: var(--ita-sec-pad-y) var(--ita-sec-pad-x) var(--ita-sec-pad-x);
        border-top: var(--ita-border-hairline) solid var(--ita-border-subtle); box-sizing: border-box; }
      .ita-db-sec-body[hidden] { display: none; }

      /* Field grid and field anatomy */
      .ita-db-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: var(--ita-row-gap) var(--ita-col-gap); min-width: 0; }
      @media (width <= 900px) { .ita-db-grid { grid-template-columns: minmax(0, 1fr); } }
      .ita-db-grid > .ita-field--wide, .ita-db-grid > .ita-db-span { grid-column: 1 / -1; }
      .ita-field { display: flex; flex-direction: column; gap: var(--ita-label-gap); min-width: 0; }
      .ita-field-main { min-width: 0; display: flex; flex-direction: column; gap: var(--ita-label-gap); }
      .ita-field-head { display: flex; align-items: center; gap: var(--ita-space-2); min-height: var(--ita-icon-lg); min-width: 0; }
      /* The form labels use the shared 13px token, not the 12px base label. */
      .ita-db-form .ita-label { font-size: var(--ita-label-font); line-height: var(--ita-lh-small); }
      .ita-label-text { display: inline-flex; align-items: center; gap: var(--ita-space-2); min-width: 0; }
      .ita-req { flex: none; color: var(--ita-state-error); font-size: var(--ita-font-micro); font-weight: var(--ita-weight-semibold); line-height: var(--ita-lh-micro);
        padding: 0 var(--ita-space-2); border-radius: var(--ita-radius-xs); background: color-mix(in srgb, var(--ita-state-error) 10%, transparent); }
      .ita-hint { color: var(--ita-text-tertiary); font-size: var(--ita-font-caption); line-height: var(--ita-lh-caption); }
      .ita-err { color: var(--ita-state-error); font-size: var(--ita-font-small); line-height: var(--ita-lh-caption); font-weight: var(--ita-weight-medium); }
      .ita-db-note { margin: 0; color: var(--ita-text-secondary); font-size: var(--ita-font-small); line-height: var(--ita-lh-small); overflow-wrap: anywhere; }
      .ita-db-note--warn { display: flex; align-items: flex-start; gap: var(--ita-space-2); color: var(--ita-state-warn); }
      .ita-db-note--warn::before { content: ""; flex: none; width: var(--ita-dot); height: var(--ita-dot); margin-top: var(--ita-space-2); border-radius: 50%;
        background: currentColor; }

      /* Controls — one height / radius / font for text, select, password and path */
      .ita-db-form .ita-input, .ita-db-form .ita-select, .ita-db-form .ita-textarea {
        box-sizing: border-box; width: 100%; min-width: 0; font: inherit; font-size: var(--ita-ctl-font);
        color: var(--ita-text-primary); background: var(--ita-fill);
        border: var(--ita-border-width) solid var(--ita-border); border-radius: var(--ita-ctl-radius); outline: none;
        /* The base .ita-input/.ita-select rule sets flex: 1 1 0% for legacy row
           layouts. Inside the vertical .ita-field flex column that makes the
           flex-basis 0% win over the 40px height and compresses text inputs to
           their 18px intrinsic height. Reset the basis here; row contexts below
           opt back into flex-grow. */
        flex: 0 0 auto;
        -webkit-appearance: none; appearance: none;
        transition: border-color 0.15s, box-shadow 0.15s, background 0.15s; }
      .ita-db-form .ita-input, .ita-db-form .ita-select { height: var(--ita-ctl-h); padding: 0 var(--ita-ctl-pad-x); line-height: var(--ita-lh-body); }
      .ita-db-form .ita-select { cursor: pointer; padding-right: var(--ita-select-arrow-space);
        /* Two token-coloured triangles form the closed-state chevron, so the
           arrow follows the active theme instead of a hard-coded grey. */
        background-image:
          linear-gradient(45deg, transparent 50%, var(--ita-text-tertiary) 50%),
          linear-gradient(135deg, var(--ita-text-tertiary) 50%, transparent 50%);
        background-position: right 17px center, right 12px center;
        background-size: 5px 5px, 5px 5px;
        background-repeat: no-repeat; }
      .ita-db-form .ita-textarea { height: auto; min-height: var(--ita-textarea-min-form); padding: var(--ita-space-3) var(--ita-ctl-pad-x); line-height: var(--ita-lh-body); resize: vertical; }
      .ita-db-form .ita-input::placeholder, .ita-db-form .ita-textarea::placeholder { color: var(--ita-text-tertiary); }
      @media (hover: hover) {
        .ita-db-form .ita-input:hover:not(:disabled), .ita-db-form .ita-select:hover:not(:disabled),
        .ita-db-form .ita-textarea:hover:not(:disabled) { border-color: var(--ita-border-hover); }
      }
      .ita-db-form .ita-input:focus, .ita-db-form .ita-select:focus, .ita-db-form .ita-textarea:focus {
        border-color: var(--ita-focus);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--ita-focus) 16%, transparent); }
      .ita-db-form .ita-input:disabled, .ita-db-form .ita-select:disabled, .ita-db-form .ita-textarea:disabled {
        background: var(--ita-fill-soft); color: var(--ita-text-tertiary); cursor: not-allowed; }
      .ita-db-form .ita-input[type="checkbox"] { width: auto; height: auto; }

      /* Inline control rows: path + browse, fingerprint + probe, wallet + SYSTEM */
      .ita-db-inline { display: flex; align-items: stretch; gap: var(--ita-space-3); min-width: 0; width: 100%; }
      .ita-db-inline .ita-input { flex: 1 1 auto; min-width: 0; width: auto; }
      .ita-db-inline > .ita-btn { flex: none; }

      /* Password with an in-field eye button */
      .ita-input-wrap { position: relative; display: flex; align-items: center; width: 100%; min-width: 0; }
      .ita-input-wrap > .ita-input { flex: 1 1 auto; min-width: 0; padding-right: var(--ita-eye-space); }
      .ita-input-icon { position: absolute; right: 3px; top: 50%; transform: translateY(-50%);
        display: inline-flex; align-items: center; justify-content: center; width: var(--ita-tile-md); height: var(--ita-tile-md); padding: 0;
        border: 0; border-radius: var(--ita-radius-sm); background: transparent; color: var(--ita-text-secondary); cursor: pointer; }
      .ita-input-icon:hover { background: color-mix(in srgb, var(--ita-text-primary) 8%, transparent);
        color: var(--ita-text-primary); }
      .ita-input-icon:focus-visible { outline: 2px solid var(--ita-focus); outline-offset: 0; }
      .ita-input-icon svg { width: var(--ita-icon-md); height: var(--ita-icon-md); }

      /* Checkboxes — 18px box, label is the click target */
      .ita-check-grid { display: flex; flex-wrap: wrap; gap: var(--ita-space-3) var(--ita-space-5); }
      .ita-check-row { display: inline-flex; align-items: center; gap: var(--ita-space-3); min-height: var(--ita-tap-min); padding: var(--ita-space-half) 0;
        cursor: pointer; min-width: 0; }
      .ita-db-form .ita-checkbox { width: var(--ita-checkbox-size); height: var(--ita-checkbox-size); flex: none; margin: 0; cursor: pointer;
        -webkit-appearance: none; appearance: none; position: relative;
        border: var(--ita-border-width) solid var(--ita-border-strong); border-radius: var(--ita-radius-xs); background: var(--ita-fill);
        transition: background 0.15s, border-color 0.15s; }
      .ita-db-form .ita-checkbox:checked { background: var(--ita-focus); border-color: var(--ita-focus); }
      .ita-db-form .ita-checkbox:checked::after { content: ""; position: absolute; left: 5px; top: 1px;
        width: var(--ita-check-mark-w); height: var(--ita-check-mark-h); border: solid var(--ita-text-inverse); border-width: 0 2px 2px 0; transform: rotate(42deg); }
      .ita-db-form .ita-checkbox:focus-visible { outline: 2px solid var(--ita-focus); outline-offset: 2px; }
      .ita-db-form .ita-checkbox:disabled { cursor: not-allowed; opacity: 0.6; }
      .ita-check-text { color: var(--ita-text-secondary); font-size: var(--ita-font-body); line-height: var(--ita-lh-small); }
      .ita-field--check { justify-content: flex-start; }

      /* Help icon + tooltip (hover, click, keyboard, Esc, outside click) */
      .ita-help { position: relative; display: inline-flex; flex: none; vertical-align: middle; }
      .ita-help-btn { position: relative; display: inline-flex; align-items: center; justify-content: center; width: var(--ita-icon-md); height: var(--ita-icon-md); padding: 0;
        border: var(--ita-border-hairline) solid color-mix(in srgb, var(--ita-text-primary) 22%, transparent); border-radius: 50%;
        cursor: pointer; font-size: var(--ita-font-micro); font-weight: var(--ita-weight-heavy); line-height: 1;
        color: var(--ita-text-tertiary);
        background: transparent; }
      .ita-help-btn:hover { color: var(--ita-text-primary);
        background: color-mix(in srgb, var(--ita-text-primary) 14%, transparent); }
      .ita-help-btn::after { content: ""; position: absolute; inset: calc(-1 * var(--ita-space-1)); border-radius: 50%; }
      .ita-help-btn:focus-visible { outline: 2px solid var(--ita-focus); outline-offset: 1px; }
      .ita-help[data-open="true"] .ita-help-btn { color: var(--ita-focus);
        background: color-mix(in srgb, var(--ita-focus) 14%, transparent); }
      .ita-help-tip { position: fixed; z-index: 2147483000; display: none; box-sizing: border-box;
        max-width: var(--ita-tooltip-max); padding: var(--ita-space-3) var(--ita-space-4); border-radius: var(--ita-radius-md);
        border: var(--ita-border-hairline) solid var(--ita-border-strong); background: var(--ita-surface-overlay);
        color: var(--ita-text-primary); box-shadow: var(--ita-shadow-popover);
        font-size: var(--ita-font-small); font-weight: var(--ita-weight-regular); line-height: var(--ita-lh-small); text-align: left; white-space: normal; }
      /* The tooltip sits 8px below the icon; extend its hit area upward so the
         pointer can travel from the icon into the text without the 250ms close
         timer firing in the gap. */
      .ita-help-tip::before { content: ""; position: absolute; left: 0; right: 0; top: calc(-1 * var(--ita-tooltip-bridge)); height: var(--ita-tooltip-bridge); }
      .ita-help[data-open="true"] .ita-help-tip { display: block; }
      @media (width <= 480px) { .ita-help-tip { max-width: calc(100vw - 2 * var(--ita-space-4)); } }

      /* Actions and status */
      .ita-db-actions { display: flex; align-items: center; gap: var(--ita-space-3); flex-wrap: wrap; padding-top: var(--ita-space-4);
        border-top: var(--ita-border-hairline) solid var(--ita-border-subtle); }
      .ita-db-actions .ita-hint { margin-left: auto; max-width: var(--ita-note-max); text-align: right; font-size: var(--ita-font-caption); }
      @media (width <= 900px) { .ita-db-actions .ita-hint { margin-left: 0; text-align: left; width: 100%; } }
      .ita-db-driver-status { display: flex; align-items: center; gap: var(--ita-space-3); flex-wrap: wrap; min-width: 0; }
      .ita-db-status-list { display: flex; flex-direction: column; gap: var(--ita-space-1); padding-top: var(--ita-space-half); }
      .ita-db-status-line { display: flex; align-items: center; gap: var(--ita-space-3); flex-wrap: wrap; min-width: 0; }
      .ita-db-status-line .ita-hint { min-width: 0; overflow-wrap: anywhere; }
      .ita-db-status-name { flex: none; font-size: var(--ita-font-small); line-height: var(--ita-lh-small); }
      .ita-db-params { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ita-space-4) var(--ita-space-5); }
      @media (width <= 900px) { .ita-db-params { grid-template-columns: minmax(0, 1fr); } }
      .ita-db-param { display: flex; flex-direction: column; gap: var(--ita-space-1); min-width: 0; }
      .ita-db-param-key { font-family: var(--ds-font-family-code, ui-monospace, Menlo, monospace); font-size: var(--ita-font-caption); line-height: var(--ita-lh-micro);
        color: var(--ita-text-tertiary); }
      .ita-field--invalid .ita-input, .ita-field--invalid .ita-select, .ita-field--invalid .ita-textarea {
        border-color: var(--ita-state-error);
        box-shadow: var(--ita-ring-error); }
      .ita-db-form .ita-btn { flex: none; height: var(--ita-ctl-h); border-radius: var(--ita-ctl-radius); font-size: var(--ita-btn-font); }
      @media (width <= 560px) {
        .ita-db-form { padding: var(--ita-space-3); }
        .ita-db-actions .ita-btn { flex: 1 1 100%; }
        .ita-db-inline { flex-wrap: wrap; }
        .ita-db-inline > .ita-btn { flex: 1 1 100%; }
      }

      /* Draft connection test result */
      .ita-test-result { display: flex; flex-direction: column; gap: var(--ita-space-4); padding: var(--ita-space-4) var(--ita-space-5); border-radius: var(--ita-radius-panel);
        border: var(--ita-border-hairline) solid var(--ita-border-default); background: var(--ita-surface-layer); min-width: 0; }
      .ita-test-result[data-ok="true"] { border-color: color-mix(in srgb, var(--ita-state-success) 40%, var(--ita-border-default)); }
      .ita-test-result[data-ok="false"] { border-color: color-mix(in srgb, var(--ita-state-error) 40%, var(--ita-border-default)); }
      .ita-test-head { display: flex; align-items: center; gap: var(--ita-space-3); flex-wrap: wrap; min-width: 0; }
      .ita-test-title { font-size: var(--ita-font-body); font-weight: var(--ita-weight-semibold); line-height: var(--ita-lh-small); overflow-wrap: anywhere; }
      .ita-test-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--ita-space-3) var(--ita-space-4); margin: 0; min-width: 0; }
      @media (width <= 900px) { .ita-test-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      @media (width <= 560px) { .ita-test-grid { grid-template-columns: minmax(0, 1fr); } }
      .ita-test-item { min-width: 0; display: flex; flex-direction: column; gap: var(--ita-space-1); }
      .ita-test-item dt { margin: 0; color: var(--ita-text-tertiary); font-size: var(--ita-font-micro); line-height: var(--ita-lh-micro); }
      .ita-test-item dd { margin: 0; font-size: var(--ita-font-small); line-height: var(--ita-lh-small); overflow-wrap: anywhere; }
      .ita-test-checks { display: flex; flex-direction: column; gap: var(--ita-space-2); margin: 0; padding: 0; list-style: none; }
      .ita-test-check { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--ita-space-3); align-items: start; font-size: var(--ita-font-caption); line-height: var(--ita-lh-small); }
      .ita-test-check-main { min-width: 0; display: flex; flex-direction: column; gap: var(--ita-space-1); }
      .ita-test-check-detail { color: var(--ita-text-secondary); overflow-wrap: anywhere; }
      .ita-test-error { display: flex; flex-direction: column; gap: var(--ita-space-1); padding-top: var(--ita-space-3); border-top: var(--ita-border-hairline) solid var(--ita-border-subtle); }
      .ita-test-error .ita-err { overflow-wrap: anywhere; }
      .ita-test-hint { color: var(--ita-text-tertiary); font-size: var(--ita-font-caption); line-height: var(--ita-lh-caption); }

      /* In-app file browser */
      .ita-file-toolbar { display: flex; align-items: center; gap: var(--ita-space-3); flex-wrap: wrap; min-width: 0; }
      .ita-file-toolbar .ita-input { flex: 1 1 280px; min-width: var(--ita-file-input-min); }
      .ita-file-list { display: flex; flex-direction: column; gap: var(--ita-space-1); max-height: var(--ita-scroll-max); overflow: auto;
        border: var(--ita-border-hairline) solid var(--ita-border-subtle); border-radius: var(--ita-radius-xl); padding: var(--ita-space-1); min-width: 0; }
      .ita-file-row { box-sizing: border-box; width: 100%; display: flex; align-items: center; gap: var(--ita-space-3); padding: var(--ita-space-2) var(--ita-space-3);
        border: 0; border-radius: var(--ita-radius-md); background: transparent; color: inherit; font: inherit; font-size: var(--ita-font-body); line-height: var(--ita-lh-small);
        text-align: left; cursor: pointer; min-width: 0; }
      @media (hover: hover) { .ita-file-row:hover { background: var(--ita-surface-hover); } }
      .ita-file-row:focus-visible { outline: 2px solid var(--ita-color-focus); outline-offset: -2px; }
      .ita-file-icon { flex: none; width: var(--ita-icon-sm); color: var(--ita-text-tertiary); text-align: center; }
      .ita-file-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ita-file-path { font-family: var(--ds-font-family-code, ui-monospace, Menlo, monospace); font-size: var(--ita-font-caption); line-height: var(--ita-lh-caption);
        color: var(--ita-text-tertiary); overflow-wrap: anywhere; }
      .ita-file-empty { padding: var(--ita-space-5) var(--ita-space-4); text-align: center; color: var(--ita-text-tertiary); font-size: var(--ita-font-small); }

      .ita-copy-project { margin: var(--ita-space-1) 0 var(--ita-space-half); font-size: var(--ita-font-caption); font-weight: var(--ita-weight-semibold); letter-spacing: 0.04em;
        color: var(--ita-text-tertiary); text-transform: uppercase; }
      .ita-copy-item { display: flex; align-items: center; justify-content: space-between; gap: var(--ita-space-4); }
      .ita-copy-main { min-width: 0; display: flex; flex-direction: column; gap: var(--ita-space-1); }
      .ita-copy-name { font-size: var(--ita-font-body); font-weight: var(--ita-weight-semibold); }
      @media (width <= 720px) { .ita-copy-item { align-items: flex-start; flex-direction: column; } }

      /* Connection tile */
      .ita-item { transition: border-color 0.15s, background 0.15s; }
      @media (hover: hover) { .ita-item:hover { border-color: color-mix(in srgb, var(--ita-color-focus) 26%, var(--ita-border-default)); } }
      .ita-item .ita-row[style*="justify-content: space-between"] { flex-wrap: nowrap; }
      @media (width <= 720px) { .ita-item .ita-row[style*="justify-content: space-between"] { flex-wrap: wrap; } }

      /* Project row + grouped form */
      .ita-projects { display: flex; align-items: center; gap: var(--ita-space-4); flex-wrap: wrap; }
      .ita-projects-label { flex: none; color: var(--ita-text-tertiary); font-size: var(--ita-font-small); }
      .ita-projects .ita-select { height: var(--ita-ctl-h-md); }
      .ita-projects-select { flex: 1 1 320px; min-width: var(--ita-select-min); max-width: var(--ita-note-max); }
      .ita-projects-meta { margin-left: auto; color: var(--ita-text-tertiary);
        font-size: var(--ita-font-caption); white-space: nowrap; }
      .ita-projects-actions { display: flex; align-items: center; gap: var(--ita-space-2); flex-wrap: wrap; }
      .ita-group { display: flex; flex-direction: column; gap: var(--ita-space-4); padding: var(--ita-space-5);
        border: var(--ita-border-hairline) solid var(--ita-border-default); border-radius: var(--ita-radius-2xl);
        background: var(--ita-surface-card); }
      .ita-group-head { display: flex; align-items: center; gap: var(--ita-space-4); }
      .ita-group-index { flex: none; display: inline-flex; align-items: center; justify-content: center; width: var(--ita-icon-2xl); height: var(--ita-icon-2xl);
        border-radius: var(--ita-radius-md); font-family: var(--ds-font-family-code, ui-monospace, Menlo, monospace); font-size: var(--ita-font-micro); font-weight: var(--ita-weight-heavy);
        color: var(--ita-color-focus);
        background: color-mix(in srgb, var(--ita-color-focus) 12%, transparent); }
      .ita-group-title { margin: 0; font-size: var(--ita-font-title); font-weight: var(--ita-weight-semibold); line-height: var(--ita-lh-body); letter-spacing: 0.01em; }
      .ita-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ita-space-4) var(--ita-space-5); }
      @media (width <= 900px) { .ita-grid { grid-template-columns: minmax(0, 1fr); } }
      .ita-field--wide { grid-column: 1 / -1; }
      .ita-req { flex: none; color: var(--ita-state-error); font-size: var(--ita-font-micro); font-weight: var(--ita-weight-semibold); line-height: var(--ita-lh-micro);
        padding: 0 var(--ita-space-2); border-radius: var(--ita-radius-pill); background: color-mix(in srgb, var(--ita-state-error) 12%, transparent); }
      .ita-check-grid { display: flex; flex-wrap: wrap; gap: var(--ita-space-3) var(--ita-space-5); }
      .ita-check-row { display: inline-flex; align-items: center; gap: var(--ita-space-3); cursor: pointer; }
      .ita-checkbox { width: var(--ita-checkbox-size); height: var(--ita-checkbox-size); flex: none; cursor: pointer; border-radius: var(--ita-radius-xs);
        accent-color: var(--ita-color-focus); }
      .ita-check-text { color: var(--ita-text-secondary); font-size: var(--ita-font-body); }
      .ita-actionbar { display: flex; align-items: center; gap: var(--ita-space-4); flex-wrap: wrap; padding-top: var(--ita-space-4);
        border-top: var(--ita-border-hairline) solid var(--ita-border-subtle); }
      .ita-actionbar-group { display: flex; align-items: center; gap: var(--ita-space-3); flex-wrap: wrap; }
      .ita-status { margin-left: auto; display: inline-flex; align-items: center; gap: var(--ita-space-2); max-width: 100%; min-height: var(--ita-pill-h); padding: 0 var(--ita-space-4);
        border-radius: var(--ita-radius-pill); border: var(--ita-border-hairline) solid var(--ita-border-default); background: var(--ita-surface-muted);
        color: var(--ita-text-secondary); font-size: var(--ita-font-small); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .ita-status::before { content: ""; flex: none; width: var(--ita-dot); height: var(--ita-dot); border-radius: 50%;
        background: var(--ita-color-focus); }

      /* Layout helpers */
      .ita-row { display: flex; gap: var(--ita-space-3); align-items: flex-end; flex-wrap: wrap; min-width: 0; }
      .ita-field { display: flex; flex-direction: column; gap: var(--ita-space-2); min-width: var(--ita-field-min); flex: 1 1 180px; }
      .ita-label { display: flex; align-items: center; gap: var(--ita-space-3); color: var(--ita-text-secondary); font-size: var(--ita-font-body); line-height: var(--ita-lh-small); font-weight: var(--ita-weight-medium); }
      .ita-grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ita-space-4) var(--ita-space-5); }
      @media (width <= 900px) { .ita-grid2 { grid-template-columns: minmax(0, 1fr); } }

      /* Inputs */
      .ita-input, .ita-select, .ita-textarea { box-sizing: border-box; flex: 1; min-width: 0; padding: 0 var(--ita-ctl-pad-x); font: inherit; font-size: var(--ita-font-body); height: var(--ita-ctl-h-md);
        color: var(--ita-text-primary); background: var(--ita-surface-input);
        border: var(--ita-border-width) solid var(--ita-border-control); border-radius: var(--ita-radius-md); outline: none;
        -webkit-appearance: none; appearance: none;
        box-shadow: var(--ita-shadow-inset);
        transition: border-color 0.15s, box-shadow 0.15s, background 0.15s; }
      .ita-input::placeholder, .ita-textarea::placeholder { color: var(--ita-text-tertiary); }
      @media (hover: hover) { .ita-input:hover:not(:disabled), .ita-select:hover:not(:disabled), .ita-textarea:hover:not(:disabled) { border-color: var(--ita-border-strongest); } }
      .ita-input:focus, .ita-select:focus, .ita-textarea:focus {
        border-color: var(--ita-color-focus);
        box-shadow: var(--ita-ring-focus);
        background: var(--ita-surface-layer); }
      .ita-select { appearance: auto; cursor: pointer; padding-inline: var(--ita-ctl-pad-x); }
      .ita-textarea { height: auto; min-height: var(--ita-textarea-min); padding: var(--ita-space-3) var(--ita-ctl-pad-x); line-height: var(--ita-lh-small); resize: vertical; font-family: inherit; }

      /* Buttons */
      .ita-btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: var(--ita-space-2); min-height: var(--ita-btn-h-md); height: auto; padding: var(--ita-btn-pad-y) var(--ita-btn-pad-x);
        max-width: 100%; line-height: var(--ita-lh-button); text-align: center; font: inherit; font-size: var(--ita-font-body); font-weight: var(--ita-weight-medium); white-space: normal; overflow-wrap: anywhere; cursor: pointer; color: var(--ita-text-primary);
        background: var(--ita-surface-muted); border: var(--ita-border-hairline) solid var(--ita-border-strong);
        border-radius: var(--ita-radius-md); transition: background 0.15s, border-color 0.15s, opacity 0.15s, transform 0.06s; }
      @media (hover: hover) { .ita-btn:hover:not(:disabled) { background: var(--ita-surface-hover); border-color: var(--ita-border-strongest); } }
      .ita-btn:active:not(:disabled) { transform: translateY(0.5px); }
      .ita-btn:disabled { opacity: 0.55; cursor: default; }
      .ita-btn:focus-visible { outline: 2px solid var(--ita-color-focus); outline-offset: 1px; }
      .ita-btn--primary { color: var(--ita-text-inverse); border-color: transparent;
        background: var(--ita-color-focus);
        box-shadow: 0 1px 2px color-mix(in srgb, var(--ita-color-focus) 30%, transparent); }
      @media (hover: hover) { .ita-btn--primary:hover:not(:disabled) { filter: brightness(1.07); background: var(--ita-color-focus); } }
      .ita-btn--danger { color: var(--ita-state-error); background: transparent;
        border-color: color-mix(in srgb, var(--ita-state-error) 42%, var(--ita-border-strong)); }
      @media (hover: hover) { .ita-btn--danger:hover:not(:disabled) {
        background: color-mix(in srgb, var(--ita-state-error) 8%, transparent); } }
      .ita-btn--ghost { background: transparent; border-color: var(--ita-border-strong); color: var(--ita-text-primary); }
      @media (hover: hover) { .ita-btn--ghost:hover:not(:disabled) { background: var(--ita-surface-hover); border-color: var(--ita-border-strongest); } }
      .ita-modal-close { border-color: transparent; background: transparent; }
      .ita-err-block { display: flex; align-items: center; gap: var(--ita-space-4); flex-wrap: wrap; }
      .ita-warn-row { display: flex; align-items: center; gap: var(--ita-space-3); flex-wrap: wrap; }
      .ita-warn-row .ita-err { margin: 0; }
      .ita-warn-row .ita-err-ask { flex: none; }
      .ita-err-block .ita-err { margin: 0; }
      .ita-err-ask { height: var(--ita-btn-h-sm); padding: 0 var(--ita-space-4); font-size: var(--ita-font-small); border-radius: var(--ita-radius-md); }

      /* Badges, chips, tables */
      .ita-badge { display: inline-flex; align-items: center; gap: var(--ita-space-1); font-size: var(--ita-font-caption); line-height: var(--ita-lh-caption); padding: 0 var(--ita-space-3); border-radius: var(--ita-radius-pill);
        border: var(--ita-border-hairline) solid var(--ita-border-strong); color: var(--ita-text-secondary); white-space: nowrap; }
      .ita-badge--ok { color: var(--ita-state-success); border-color: color-mix(in srgb, currentColor 36%, transparent);
        background: color-mix(in srgb, currentColor 9%, transparent); }
      .ita-badge--warn { color: var(--ita-state-warn); border-color: color-mix(in srgb, currentColor 36%, transparent);
        background: color-mix(in srgb, currentColor 9%, transparent); }
      .ita-badge--bad { color: var(--ita-state-error); border-color: color-mix(in srgb, currentColor 36%, transparent);
        background: color-mix(in srgb, currentColor 9%, transparent); }
      .ita-chip { display: inline-flex; align-items: center; gap: var(--ita-space-2); padding: var(--ita-space-1) var(--ita-space-3); border-radius: var(--ita-radius-pill);
        border: var(--ita-border-hairline) solid var(--ita-border-default); background: var(--ita-surface-muted);
        color: var(--ita-text-secondary); font-size: var(--ita-font-caption); line-height: var(--ita-lh-caption); }
      .ita-tag { font-size: var(--ita-font-caption); padding: 0 var(--ita-space-3); border-radius: var(--ita-radius-sm); color: var(--ita-text-secondary);
        background: color-mix(in srgb, var(--ita-text-primary) 6%, transparent); }
      .ita-table { width: 100%; border-collapse: collapse; font-size: var(--ita-font-small); }
      .ita-table th, .ita-table td { text-align: left; padding: var(--ita-table-cell-pad-y) var(--ita-table-cell-pad-x); border-bottom: var(--ita-border-hairline) solid var(--ita-border-subtle); vertical-align: middle; }
      .ita-table th { font-weight: var(--ita-weight-semibold); color: var(--ita-text-tertiary);
        font-size: var(--ita-font-caption); letter-spacing: 0.04em; text-transform: uppercase; background: color-mix(in srgb, var(--ita-text-primary) 3%, transparent); }
      .ita-table tbody tr:hover { background: color-mix(in srgb, var(--ita-text-primary) 4%, transparent); }
      .ita-table .ita-btn { height: var(--ita-btn-h-sm); padding: 0 var(--ita-space-4); font-size: var(--ita-font-small); border-radius: var(--ita-radius-md); }
      .ita-scroll { overflow: auto; border: var(--ita-border-hairline) solid var(--ita-border-subtle); border-radius: var(--ita-radius-xl); }
      .ita-scroll .ita-table { margin: 0; }
      .ita-scroll .ita-table th { position: sticky; top: 0; z-index: 1; background: var(--ita-surface-layer); }

      /* Text blocks */
      .ita-hint { margin: 0; color: var(--ita-text-tertiary); font-size: var(--ita-font-caption); line-height: var(--ita-lh-small); }
      .ita-warn { margin: 0; color: var(--ita-state-warn); font-size: var(--ita-font-small); line-height: var(--ita-lh-small); }
      .ita-err { margin: 0; color: var(--ita-state-error); font-size: var(--ita-font-small); line-height: var(--ita-lh-small); }
      .ita-kv { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--ita-space-2) var(--ita-space-5); font-size: var(--ita-font-small); margin: 0; }
      .ita-kv dt { color: var(--ita-text-secondary); }
      .ita-kv dd { margin: 0; word-break: break-word; }
      .ita-pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-family: var(--ds-font-family-code, ui-monospace, Menlo, monospace);
        font-size: var(--ita-font-caption); line-height: var(--ita-lh-small); background: var(--ita-surface-muted);
        border: var(--ita-border-hairline) solid var(--ita-border-subtle); border-radius: var(--ita-radius-lg); padding: var(--ita-space-4); max-height: var(--ita-pre-max); overflow: auto; }
      .ita-empty { display: flex; align-items: center; justify-content: center; min-height: var(--ita-empty-min); padding: var(--ita-space-7); text-align: center;
        color: var(--ita-text-tertiary); font-size: var(--ita-font-small);
        border: 0.5px dashed var(--ita-border-default); border-radius: var(--ita-radius-xl); }
      .ita-list { display: flex; flex-direction: column; gap: var(--ita-list-gap); }
      .ita-item { display: flex; flex-direction: column; gap: var(--ita-item-gap); padding: var(--ita-item-pad); border-radius: var(--ita-radius-xl);
        border: var(--ita-border-hairline) solid var(--ita-border-default); background: var(--ita-surface-layer); }
      .ita-item-head { display: flex; align-items: center; justify-content: space-between; gap: var(--ita-space-3); flex-wrap: wrap; }

      /* Modal */
      .ita-modal-mask { position: fixed; inset: 0; background: var(--ita-scrim); display: flex; align-items: center;
        justify-content: center; z-index: 2147000000; padding: var(--ita-space-7); backdrop-filter: blur(2px); }
      .ita-modal { box-sizing: border-box; background: var(--ita-surface-layer); border: var(--ita-border-hairline) solid var(--ita-border-default);
        border-radius: var(--ita-radius-3xl); width: 100%; max-width: var(--ita-modal-max); max-height: 86vh; overflow: auto; padding: var(--ita-modal-pad);
        box-shadow: var(--ita-shadow-strong); display: flex; flex-direction: column; gap: var(--ita-space-5); }
      .ita-modal--sm { max-width: var(--ita-modal-sm); }
      .ita-modal--md { max-width: var(--ita-modal-md); }
      .ita-modal-head { display: flex; align-items: center; justify-content: space-between; gap: var(--ita-space-4); }
      .ita-modal-title { margin: 0; font-size: var(--ita-font-title); font-weight: var(--ita-weight-bold); line-height: var(--ita-lh-body); text-align: left; align-self: flex-start; }
      .ita-modal-body { display: flex; flex-direction: column; gap: var(--ita-space-4); min-width: 0; }
      .ita-form { display: flex; flex-direction: column; gap: var(--ita-space-4); align-items: stretch; }
      .ita-form .ita-field { flex: 0 0 auto; min-width: 0; }
      .ita-form .ita-input { flex: 0 0 auto; width: 100%; height: var(--ita-ctl-h-md); }
      .ita-form .ita-label, .ita-form .ita-hint { text-align: left; }
      .ita-modal-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--ita-space-4); flex-wrap: wrap;
        padding-top: var(--ita-space-5); border-top: var(--ita-border-hairline) solid var(--ita-border-subtle); }
      .ita-modal-foot .ita-row { margin-left: auto; }
      .ita-modal-close { width: var(--ita-tile-md); height: var(--ita-tile-md); padding: 0; border-radius: var(--ita-radius-md); font-size: var(--ita-font-icon); line-height: 1; }
      .ita-spin { display: inline-block; width: var(--ita-icon-xs); height: var(--ita-icon-xs); border: var(--ita-spin-border) solid currentColor;
        border-right-color: transparent; border-radius: 50%; animation: ita-spin 0.7s linear infinite; }
      @keyframes ita-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) { .ita-spin { animation: none; } .ita-tab, .ita-btn, .ita-input { transition: none; } }


      /* ------------------------------------------------------------------ */
      /* Design tokens — one source of truth for every plugin surface.       */
      /* Light/dark come from the DSH alias variables on the themed tree, so */
      /* no component needs its own light-only values.                       */
      /* ------------------------------------------------------------------ */
      .ita-page, .ita-db-form, .ita-modal {
        /* Type scale */
        --ita-font-display: 23px;
        --ita-font-title: 14px;
        --ita-font-ctl: 13px;
        --ita-font-body: 13px;
        --ita-font-small: 12px;
        --ita-font-caption: 11.5px;
        --ita-font-micro: 10.5px;
        --ita-font-icon: 16px;
        --ita-ctl-h-sm: 36px;
        --ita-ctl-h-md: 38px;
        --ita-ctl-h-lg: 40px;
        --ita-checkbox-size: 18px;
        --ita-lh-display: 31px;
        --ita-lh-title: 20px;
        --ita-lh-body: 20px;
        --ita-lh-small: 18px;
        --ita-lh-caption: 17px;
        --ita-lh-micro: 16px;
        --ita-weight-regular: 400;
        --ita-weight-medium: 500;
        --ita-weight-semibold: 600;
        --ita-weight-bold: 650;
        --ita-weight-heavy: 700;
        --ita-lh-button: 1.25;

        /* Text */
        --ita-text-primary: var(--dsw-alias-label-primary);
        --ita-text-secondary: var(--dsw-alias-label-secondary);
        --ita-text-tertiary: color-mix(in srgb, var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)) 80%, var(--dsw-alias-label-secondary));
        --ita-text-inverse: var(--dsw-alias-label-primary-foreground, #fff);

        /* Surfaces */
        --ita-surface-base: var(--dsw-alias-bg-base);
        --ita-surface-layer: var(--dsw-alias-bg-layer-1);
        --ita-surface-muted: var(--dsw-alias-bg-layer-2, transparent);
        --ita-surface-overlay: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1));
        --ita-surface-card: var(--dsw-alias-settings-card-fill, var(--ita-surface-layer));
        --ita-surface-input: color-mix(in srgb, var(--ita-text-primary) 4%, var(--ita-surface-layer));
        --ita-surface-hover: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, var(--ita-text-primary) 5%, transparent));
        --ita-surface-hover-strong: color-mix(in srgb, var(--ita-text-primary) 8%, transparent);
        --ita-surface-active: color-mix(in srgb, var(--ita-text-primary) 14%, transparent);

        /* Borders */
        --ita-border-subtle: var(--dsw-alias-border-l1);
        --ita-border-default: var(--dsw-alias-border-l2);
        --ita-border-strong: var(--dsw-alias-border-l3);
        --ita-border-strongest: var(--dsw-alias-border-l4);
        --ita-border-control: color-mix(in srgb, var(--ita-text-primary) 12%, transparent);
        --ita-border-control-hover: color-mix(in srgb, var(--ita-text-primary) 24%, transparent);

        /* States and focus */
        --ita-color-focus: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary));
        --ita-state-success: var(--dsw-alias-state-success-primary);
        --ita-state-warn: var(--dsw-alias-state-warn-primary, #8a5a00);
        --ita-state-error: var(--dsw-alias-state-error-primary);
        --ita-state-info: var(--ita-color-focus);
        --ita-ring-focus: 0 0 0 3px color-mix(in srgb, var(--ita-color-focus) 16%, transparent);
        --ita-ring-error: 0 0 0 3px color-mix(in srgb, var(--ita-state-error) 13%, transparent);

        /* Elevation */
        --ita-shadow-soft: 0 1px 2px color-mix(in srgb, #000 3%, transparent);
        --ita-shadow-popover: 0 8px 24px color-mix(in srgb, #000 18%, transparent);
        --ita-shadow-strong: 0 18px 50px color-mix(in srgb, #000 28%, transparent);
        --ita-shadow-inset: inset 0 1px 1px color-mix(in srgb, #000 4%, transparent);
        --ita-scrim: color-mix(in srgb, #000 38%, transparent);

        /* Spacing */
        --ita-space-1: 4px;
        --ita-space-2: 6px;
        --ita-space-3: 8px;
        --ita-space-4: 12px;
        --ita-space-5: 16px;
        --ita-space-6: 20px;
        --ita-space-7: 24px;
        --ita-space-8: 32px;

        /* Radius */
        --ita-radius-xs: 4px;
        --ita-radius-sm: 6px;
        --ita-radius-md: 8px;
        --ita-radius-lg: 10px;
        --ita-radius-xl: 12px;
        --ita-radius-panel: 14px;
        --ita-radius-2xl: 16px;
        --ita-radius-3xl: 20px;
        --ita-radius-pill: 999px;

        /* Layout: page shell, containers, grids, controls */
        --ita-page-max: 1120px;
        --ita-page-pad-x: clamp(20px, 3.2vw, 44px);
        --ita-page-pad-top: calc(20px + var(--dsh-frame-top-clearance, 0px));
        --ita-page-pad-bottom: 64px;
        --ita-stack-gap: var(--ita-space-5);
        --ita-card-stack-gap: var(--ita-space-4);
        --ita-card-pad: var(--ita-space-6);
        --ita-card-gap: var(--ita-space-4);
        --ita-hero-pad: var(--ita-space-6);
        --ita-navcard-pad: var(--ita-space-4) var(--ita-space-5);
        --ita-dir-pad: var(--ita-space-5);
        --ita-dir-gap: var(--ita-space-5);
        --ita-list-gap: var(--ita-space-3);
        --ita-item-pad: var(--ita-space-4);
        --ita-item-gap: var(--ita-space-3);
        --ita-modal-pad: var(--ita-space-6);
        --ita-grid-gap-x: var(--ita-space-5);
        --ita-grid-gap-y: var(--ita-space-4);
        --ita-btn-pad-x: var(--ita-space-5);
        --ita-btn-pad-y: var(--ita-space-2);
        --ita-btn-h-sm: 28px;
        --ita-btn-h-md: 36px;
        --ita-btn-h-lg: 40px;
        --ita-ctl-h-sm: 32px;
        --ita-ctl-h-md: 36px;
        --ita-ctl-h-lg: 40px;
        --ita-ctl-pad-x: var(--ita-space-4);
        --ita-table-cell-pad-y: var(--ita-space-3);
        --ita-table-cell-pad-x: var(--ita-space-4);
        --ita-textarea-min: 96px;
        --ita-textarea-min-form: 88px;
        --ita-space-half: 2px;
        --ita-icon-xs: 12px;
        --ita-icon-sm: 14px;
        --ita-icon-md: 16px;
        --ita-icon-lg: 18px;
        --ita-icon-xl: 20px;
        --ita-icon-2xl: 24px;
        --ita-icon-3xl: 32px;
        --ita-tile: 40px;
        --ita-tooltip-max: 320px;
        --ita-modal-max: 920px;
        --ita-sub-max: 780px;
        --ita-pill-max: 340px;
        --ita-select-arrow-space: 32px;
        --ita-eye-space: 40px;
        --ita-scroll-max: 320px;
        --ita-ask-textarea-min: 112px;
        --ita-pre-max: 280px;
        --ita-console-max: 260px;
        --ita-preview-min: 78px;
        --ita-error-log-max: 240px;
        --ita-error-stack-max: 260px;
        --ita-hero-orb: 230px;
        --ita-pill-h: 28px;
        --ita-dot: 6px;
        --ita-dot-lg: 7px;
        --ita-tile-md: 32px;
        --ita-tile-lg: 40px;
        --ita-card-toggle-size: 24px;
        --ita-tap-min: 24px;
        --ita-field-min: 150px;
        --ita-path-min: 200px;
        --ita-path-basis: 340px;
        --ita-file-input-min: 160px;
        --ita-select-min: 220px;
        --ita-modal-sm: 560px;
        --ita-modal-md: 720px;
        --ita-note-max: 560px;
        --ita-empty-min: 96px;
        --ita-check-mark-w: 5px;
        --ita-check-mark-h: 10px;
        --ita-tooltip-bridge: 10px;
        --ita-border-hairline: 0.5px;
        --ita-border-width: 1px;
        --ita-spin-border: 1.5px;
      }
`;

    /* ------------------------------------------------------------------ */
    /* API                                                                 */
    /* ------------------------------------------------------------------ */

    /**
     * POST one action to the local Host API.
     * @param {string} action action name.
     * @param {object} payload JSON body.
     * @returns {Promise<any>} unwrapped payload.
     */
    async function post(action, payload = {}) {
      let response;
      try {
        response = await fetch(`${ROUTE}/${action}`, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify(payload),
        });
      } catch (error) {
        throw new Error(`本地服务不可用：${error instanceof Error ? error.message : String(error)}`);
      }
      const raw = await response.text();
      let parsed = null;
      try {
        parsed = raw === '' ? {} : JSON.parse(raw);
      } catch {
        throw new Error(`本地服务返回了无法解析的响应（HTTP ${response.status}）。`);
      }
      if (parsed?.ok === false) {
        const error = new Error(parsed.message || `请求失败（HTTP ${response.status}）`);
        error.code = parsed.code;
        error.details = parsed.details;
        throw error;
      }
      if (!response.ok) throw new Error(`请求失败（HTTP ${response.status}）`);
      return parsed?.result;
    }

    /* ------------------------------------------------------------------ */
    /* Primitives                                                          */
    /* ------------------------------------------------------------------ */

    function Btn({children, onClick, kind, disabled, title, className, 'aria-label': ariaLabel}) {
      const tone = kind === 'primary' ? ' ita-btn--primary' : kind === 'danger' ? ' ita-btn--danger' : kind === 'ghost' ? ' ita-btn--ghost' : '';
      return e('button', {
        className: `ita-btn${tone}${typeof className === 'string' && className !== '' ? ` ${className}` : ''}`,
        onClick,
        disabled: disabled === true,
        title,
        'aria-label': ariaLabel,
        type: 'button',
      }, children);
    }

    /** Stable DOM id for label/control association. */
    function ctrlId(id) {
      return `ita-ctrl-${String(id ?? '').replace(/[^A-Za-z0-9_-]/gu, '-')}`;
    }

    let itaHelpSeq = 0;

    /**
     * Field help: a small circled question mark beside the field label.
     *
     * Interaction covers mouse, keyboard and touch: hover opens a preview, a
     * click pins it, Enter/Space toggles (native button), Escape and an outside
     * click close it. The tooltip is positioned with `position: fixed` and
     * clamped to the viewport so a collapsed section or a narrow window cannot
     * clip it. The tip is rendered in place so the pointer can move into it.
     *
     * @param {{label?: string, text: unknown, previewOpen?: boolean, previewStyle?: object}} props props.
     * @returns {object} virtual node.
     */
    function FieldHelp({label, text, previewOpen, previewStyle}) {
      const [open, setOpen] = React.useState(previewOpen === true);
      const pinned = React.useRef(false);
      // Set while Esc restores focus: the focus event must not count as a new
      // open intent, or a hover-only preview re-opens immediately on Escape.
      const suppressFocusOpen = React.useRef(false);
      const timer = React.useRef(null);
      const root = React.useRef(null);
      const button = React.useRef(null);
      const tip = React.useRef(null);
      const idRef = React.useRef(null);
      if (idRef.current === null) {
        itaHelpSeq += 1;
        idRef.current = `ita-help-${itaHelpSeq}`;
      }
      const tipId = `${idRef.current}-tip`;
      const clearTimer = () => {
        if (timer.current !== null) {
          clearTimeout(timer.current);
          timer.current = null;
        }
      };
      const place = () => {
        const btn = button.current;
        const box = tip.current;
        if (btn === null || box === null || typeof window === 'undefined') return;
        const anchor = btn.getBoundingClientRect();
        const width = box.offsetWidth;
        const height = box.offsetHeight;
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        const left = Math.max(12, Math.min(anchor.left - 10, viewportWidth - width - 12));
        let top = anchor.bottom + 8;
        if (top + height > viewportHeight - 12) {
          const above = anchor.top - height - 8;
          top = above >= 12 ? above : Math.max(12, viewportHeight - height - 12);
        }
        box.style.left = `${Math.round(left)}px`;
        box.style.top = `${Math.round(top)}px`;
      };
      const closeNow = () => {
        clearTimer();
        pinned.current = false;
        setOpen(false);
      };
      const openNow = (pin) => {
        clearTimer();
        if (pin === true) pinned.current = true;
        setOpen(true);
      };
      const closeSoon = () => {
        clearTimer();
        if (pinned.current === true) return;
        timer.current = setTimeout(() => {
          timer.current = null;
          setOpen(false);
        }, 250);
      };
      const openSoon = () => {
        // Hover only previews: docs/CONNECTION-UI-SPEC.md requires the tooltip
        // after 250ms, and leaving the icon before then cancels it. A pinned
        // tooltip needs no timer.
        clearTimer();
        if (pinned.current === true) return;
        timer.current = setTimeout(() => {
          timer.current = null;
          setOpen(true);
        }, 250);
      };
      const closeForEscape = () => {
        closeNow();
        // Focus returns to the trigger after Esc; that focus event is part of
        // the close, not a new open intent. onFocus consumes this flag.
        suppressFocusOpen.current = true;
        const trigger = button.current;
        if (trigger !== null && typeof document !== 'undefined' && document.activeElement === trigger) {
          // Already focused (keyboard Esc): focus() would not fire a new event.
          suppressFocusOpen.current = false;
          return;
        }
        trigger?.focus?.();
      };
      React.useEffect(() => {
        if (open !== true) return undefined;
        place();
        const onPointerDown = (event) => {
          const element = root.current;
          if (element !== null && event.target !== null && !element.contains(event.target)) closeNow();
        };
        const onKeyDown = (event) => {
          if (event.key === 'Escape') closeForEscape();
        };
        const onViewportChange = () => closeNow();
        document.addEventListener('mousedown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('resize', onViewportChange);
        window.addEventListener('scroll', onViewportChange, true);
        return () => {
          document.removeEventListener('mousedown', onPointerDown, true);
          document.removeEventListener('keydown', onKeyDown, true);
          window.removeEventListener('resize', onViewportChange);
          window.removeEventListener('scroll', onViewportChange, true);
        };
      }, [open]);
      React.useEffect(() => () => clearTimer(), []);
      return e('span', {
        className: 'ita-help',
        'data-open': open === true ? 'true' : 'false',
        'data-help': idRef.current,
        ref: root,
        onMouseEnter: openSoon,
        onMouseLeave: closeSoon,
      },
        e('button', {
          type: 'button',
          ref: button,
          className: 'ita-help-btn',
          'aria-label': `${typeof label === 'string' && label !== '' ? label : tr('字段')} — ${tr('字段说明')}`,
          'aria-expanded': open === true ? 'true' : 'false',
          'aria-controls': tipId,
          ...(open === true ? {'aria-describedby': tipId} : {}),
          onClick: (event) => {
            event.preventDefault();
            event.stopPropagation();
            // A mouse click always follows mouseenter, which already opened the
            // hover preview, so `open` cannot tell whether the tooltip is
            // pinned. Toggle on the pin state instead: first click pins it,
            // second click closes it. Enter/Space on a focused button follow
            // the same rule.
            if (pinned.current === true) closeNow();
            else openNow(true);
          },
          onMouseEnter: openSoon,
          onMouseLeave: closeSoon,
          onKeyDown: (event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            closeForEscape();
          },
          onFocus: () => {
            if (suppressFocusOpen.current === true) {
              suppressFocusOpen.current = false;
              return;
            }
            openNow(false);
          },
          onBlur: () => closeSoon(),
        },
          e('span', {'aria-hidden': 'true'}, '?'),
        ),
        e('span', {
          className: 'ita-help-tip',
          role: 'tooltip',
          id: tipId,
          ref: tip,
          'aria-hidden': open === true ? 'false' : 'true',
          ...(previewOpen === true && previewStyle !== null && typeof previewStyle === 'object' ? {style: previewStyle} : {}),
          onMouseEnter: clearTimer,
          onMouseLeave: closeSoon,
        }, text),
      );
    }

    /**
     * One labelled field. A real <label for> (instead of a wrapper label) keeps
     * the control name clean now that the row also carries a help button.
     *
     * @param {object} props props.
     * @returns {object} virtual node.
     */
    function Field({label, htmlFor, children, hint, help, wide, required, error, previewOpen, previewStyle}) {
      const name = e('span', {className: 'ita-label-text'}, label,
        required === true ? e('span', {className: 'ita-req', 'aria-label': '必填'}, '必填') : null);
      return e('div', {className: `ita-field${wide === true ? ' ita-field--wide' : ''}${error === undefined ? '' : ' ita-field--invalid'}`},
        e('div', {className: 'ita-field-head'},
          htmlFor === undefined
            ? e('span', {className: 'ita-label'}, name)
            : e('label', {className: 'ita-label', htmlFor}, name),
          help === undefined || help === null || help === ''
            ? null
            : e(FieldHelp, {
                label: typeof label === 'string' ? label : '',
                text: help,
                previewOpen: previewOpen === true,
                previewStyle,
              }),
        ),
        children,
        hint === undefined ? null : e('span', {className: 'ita-hint'}, hint),
        error === undefined ? null : e('span', {className: 'ita-err', role: 'alert'}, error),
      );
    }

    function Input({value, onChange, placeholder, type, disabled, ...rest}) {
      return e('input', {
        className: 'ita-input',
        value: value ?? '',
        placeholder,
        type: type ?? 'text',
        disabled: disabled === true,
        onChange: (event) => onChange(event.target.value),
        ...rest,
      });
    }

    function Select({value, onChange, options, placeholder, disabled, ...rest}) {
      return e('select', {
        className: 'ita-select',
        value: value ?? '',
        disabled: disabled === true,
        onChange: (event) => onChange(event.target.value),
        ...rest,
      },
        placeholder === undefined ? null : e('option', {value: ''}, placeholder),
        options.map((option) => e('option', {key: option.value, value: option.value, disabled: option.disabled === true}, option.label)),
      );
    }

    function Badge({children, tone}) {
      return e('span', {className: `ita-badge${tone === 'ok' ? ' ita-badge--ok' : tone === 'warn' ? ' ita-badge--warn' : tone === 'bad' ? ' ita-badge--bad' : ''}`}, children);
    }

    function Card({title, actions, children, collapsible, open, onToggle, summary, count, bodyId, cardRef}) {
      const isCollapsible = collapsible === true;
      const isOpen = open !== false;
      const body = isCollapsible
        ? e('div', {className: 'ita-card-body', id: bodyId, hidden: isOpen !== true}, children)
        : children;
      return e('section', {
        className: 'ita-card',
        ref: cardRef,
        ...(isCollapsible ? {'data-open': isOpen === true ? 'true' : 'false'} : {}),
      },
        e('div', {className: 'ita-card-head'},
          e('div', {className: 'ita-card-heading'},
            isCollapsible
              ? e('button', {
                  type: 'button',
                  className: 'ita-card-toggle',
                  'aria-expanded': isOpen === true ? 'true' : 'false',
                  'aria-controls': bodyId,
                  'aria-label': `${tr(isOpen === true ? '收起' : '展开')} ${tr(title)}`,
                  onClick: onToggle,
                },
                  e('svg', {viewBox: '0 0 12 12', width: 12, height: 12, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true},
                    e('path', {d: 'm2.5 4.5 3.5 3.5 3.5-3.5'}),
                  ),
                )
              : null,
            e('h3', {className: 'ita-card-title'}, title,
              typeof count === 'number' ? e('span', {className: 'ita-card-count'}, String(count)) : null,
              summary === undefined || summary === null || summary === '' ? null : e('span', {className: 'ita-card-summary'}, summary),
            ),
          ),
          actions === undefined ? null : e('div', {className: 'ita-row'}, actions),
        ),
        body,
      );
    }

    function deliverySettingsCardProps(open, outputDir, onToggle) {
      return {
        title: '交付设置',
        collapsible: true,
        open,
        onToggle,
        summary: outputDir === '' ? t('common.none') : outputDir,
        bodyId: 'ita-delivery-settings-body',
        actions: outputDir === '' ? null : e(Badge, {tone: 'ok'}, '已授权目录'),
      };
    }

    function Empty({children}) {
      return e('div', {className: 'ita-empty'}, children ?? t('common.none'));
    }

    function ErrorLine({error}) {
      return error === null || error === undefined ? null : e('p', {className: 'ita-err'}, String(error.message ?? error));
    }

    /**
     * Error line with a one-click "ask the AI" action.
     *
     * The button sends the project, the error text and a diagnosis instruction
     * to a session bound to the project, so the user does not have to copy the
     * message by hand. It is only shown when a project session can be addressed.
     *
     * @param {{error: Error|null, project?: object|null, bridge?: object}} props props.
     * @returns {object|null} rendered error block.
     */
    function AskAiButton({error, project, bridge, className}) {
      const [busy, setBusy] = useState(false);
      const [askError, setAskError] = useState(null);
      const message = String(error?.message ?? error ?? '');
      const canAsk = project !== null && project !== undefined && bridge !== undefined && bridge !== null;
      const ask = async () => {
        if (!canAsk || busy) return;
        setBusy(true);
        setAskError(null);
        try {
          await sendToAssistantSession({bridge, project, text: tf('askAiPrompt', {project: project.name, id: project.id, message})});
        } catch (failure) {
          setAskError(failure);
        } finally {
          setBusy(false);
        }
      };
      if (!canAsk) return null;
      return e(React.Fragment, null,
        e(Btn, {kind: 'ghost', className: `ita-err-ask${className ? ` ${className}` : ''}`, disabled: busy, onClick: ask}, busy ? e(Spinner) : tr('询问 AI')),
        askError === null ? null : e('p', {className: 'ita-err'}, String(askError.message ?? askError)),
      );
    }

    function ErrorWithAsk({error, project, bridge}) {
      if (error === null || error === undefined) return null;
      return e('div', {className: 'ita-err-block'},
        e('p', {className: 'ita-err'}, String(error.message ?? error)),
        e(AskAiButton, {error, project, bridge}),
      );
    }

    function Spinner() {
      return e('span', {className: 'ita-spin', 'aria-hidden': true});
    }

    function Modal({title, onClose, children, actions, size}) {
      useEffect(() => {
        if (typeof document === 'undefined') return undefined;
        const onKey = (event) => { if (event.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [onClose]);
      return e('div', {className: 'ita-modal-mask', onClick: (event) => { if (event.target === event.currentTarget) onClose(); }},
        e('div', {className: `ita-modal${size === 'sm' ? ' ita-modal--sm' : size === 'md' ? ' ita-modal--md' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabIndex: -1},
          e('div', {className: 'ita-modal-head'},
            e('h3', {className: 'ita-modal-title'}, title),
            e('div', {className: 'ita-row'},
              actions,
              Btn({children: '×', kind: 'ghost', className: 'ita-modal-close', 'aria-label': t('common.close'), title: t('common.close'), onClick: onClose}),
            ),
          ),
          e('div', {className: 'ita-modal-body'}, children),
        ),
      );
    }

    function statusTone(status) {
      if (status === 'passed' || status === 'confirmed') return 'ok';
      if (status === 'exceptions') return 'warn';
      if (status === 'incomplete' || status === 'undetermined') return 'warn';
      if (status === 'failed' || status === 'cancelled') return 'bad';
      return undefined;
    }

    function statusLabel(labels, status) {
      return labels?.[status] ?? status ?? '';
    }

    function useApiState(loader, deps) {
      const [state, setState] = useState({loading: true, payload: null, error: null});
      const reload = useCallback(() => {
        let cancelled = false;
        setState((previous) => ({...previous, loading: true, error: null}));
        Promise.resolve()
          .then(loader)
          .then((payload) => { if (!cancelled) setState({loading: false, payload, error: null}); })
          .catch((error) => { if (!cancelled) setState({loading: false, payload: null, error}); });
        return () => { cancelled = true; };
      }, deps ?? []);
      useEffect(() => reload(), [reload]);
      return [state, reload, setState];
    }

    function readStore(key, fallback) {
      try {
        const raw = window.localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    }

    function writeStore(key, value) {
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
      } catch {
        /* storage may be unavailable; the page still works per session */
      }
    }

    /**
     * Read one Client service by its dotted name.
     * @param {object} ctx client context.
     * @param {string} key service key.
     * @returns {any} the service or undefined.
     */
    function getService(ctx, key) {
      try {
        const direct = ctx.get(key);
        if (direct !== undefined && direct !== null) return direct;
      } catch {
        /* fall through to the dotted walk */
      }
      if (key.includes('.')) {
        try {
          const [head, ...rest] = key.split('.');
          let value = ctx.get(head);
          for (const part of rest) value = value?.[part];
          return value ?? undefined;
        } catch {
          return undefined;
        }
      }
      return undefined;
    }

    /** @returns {string|undefined} the browser time zone. */
    function timeZone() {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone;
      } catch {
        return undefined;
      }
    }

    /**
     * Persist the active project and tell session-scoped binders about the project.
     * @param {string|null} projectId project id, or null to clear.
     */
    function setStoredProject(projectId) {
      writeStore(STORE_KEY, projectId);
      try {
        if (typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
          window.dispatchEvent(new window.CustomEvent(PROJECT_EVENT, {detail: projectId}));
        }
      } catch {
        /* the event is an optimization; stored state remains the source of truth */
      }
    }

    /**
     * Draft prompt shown before the user writes their own request.
     * @param {object} overview workbench overview.
     * @returns {string} template text.
     */
    function buildAskTemplate(overview) {
      const project = overview.project;
      const sources = overview.sources ?? [];
      const lines = [
        `【分析项目】${project === null ? '' : project.name}`,
        '',
        '【本次核对需求】',
        '（在这里写清楚：核对哪两批数据、按什么主键关联、关注哪些异常。例如：核对人事系统的离职名单与 AD 账号，找出离职后仍然启用的账号。）',
        '',
        '【可用数据源】',
      ];
      if (sources.length === 0) lines.push('- （还没有数据源，请先添加数据库连接或导入文件）');
      for (const source of sources) {
        const status = source.status?.available === true ? '可用' : source.status?.available === false ? `不可用：${source.status.reason ?? ''}` : '未测试';
        const rows = typeof source.rowCount === 'number' ? `${source.rowCount} 行` : '';
        lines.push(`- ${source.name}（${source.kind === 'file' ? '文件' : source.dialect ?? '数据库'}${rows === '' ? '' : ` · ${rows}`} · ${status}）`);
      }
      lines.push('', '我会先用 db-info / db-schema-inspect 确认数据源与字段，再给你规则和 SQL 预览；执行核对前需要你确认规则。');
      return lines.join('\n');
    }

    /* ------------------------------------------------------------------ */
    /* Column helpers                                                      */
    /* ------------------------------------------------------------------ */

    function columnsOf(source) {
      if (source === null || source === undefined) return [];
      if (Array.isArray(source.columns)) return source.columns.map((column) => (typeof column === 'string' ? {name: column, kind: 'text'} : column));
      return [];
    }

    function suggestPairs(leftColumns, rightColumns) {
      const normalize = (name) => String(name).toLowerCase().replace(/[\s_-]/g, '');
      const pairs = [];
      const used = new Set();
      for (const left of leftColumns) {
        const match = rightColumns.find((right) => !used.has(right.name) && normalize(right.name) === normalize(left.name))
          ?? rightColumns.find((right) => !used.has(right.name) && (normalize(right.name).includes(normalize(left.name)) || normalize(left.name).includes(normalize(right.name))));
        if (match === undefined) continue;
        used.add(match.name);
        pairs.push({left: left.name, right: match.name, confidence: normalize(match.name) === normalize(left.name) ? 'strong' : 'weak'});
      }
      return pairs;
    }

    function extractSessions(snapshot) {
      if (snapshot === null || snapshot === undefined) return [];
      const list = Array.isArray(snapshot)
        ? snapshot
        : Array.isArray(snapshot.list) ? snapshot.list
          : Array.isArray(snapshot.sessions) ? snapshot.sessions
            : Array.isArray(snapshot.items) ? snapshot.items : [];
      return list.map((item) => {
        const id = item?.id ?? item?.sessionId ?? item?.session?.id;
        const title = item?.title ?? item?.name ?? item?.session?.title ?? '';
        return typeof id === 'string' ? {id, title} : null;
      }).filter(Boolean);
    }

    /* ------------------------------------------------------------------ */
    /* Tab: sources                                                        */
    /* ------------------------------------------------------------------ */

    function SourcesTab({overview, reload, refresh}) {
      const [busy, setBusy] = useState('');
      const [error, setError] = useState(null);
      const [dbForm, setDbForm] = useState({name: '', dialect: 'sqlite', host: '', port: '', user: '', database: '', serviceName: '', schema: '', file: '', passwordRef: '', command: ''});
      const [showDb, setShowDb] = useState(false);
      const [importForm, setImportForm] = useState({path: '', name: '', sheet: ''});
      const [showImport, setShowImport] = useState(false);
      const project = overview.project;
      const dialects = overview.dialects ?? [];

      const run = async (label, action) => {
        setBusy(label);
        setError(null);
        try {
          await action();
          await reload();
        } catch (failure) {
          setError(failure);
        } finally {
          setBusy('');
        }
      };

      if (project === null) {
        return e(Card, {title: t('project.title')},
          e(Empty, null, '请先新建一个分析项目，再添加数据源。'),
          e('div', {className: 'ita-row'},
            e('div', {style: {flex: '1 1 100%'}},
              e(ProjectCreator, {onCreated: async (created) => { refresh(created.id); await reload(); }}),
            ),
          ),
        );
      }

      return e('div', null,
        e(ErrorLine, {error}),
        e(Card, {
          title: t('source.addDb') + ' / ' + t('source.import'),
          actions: [
            Btn({children: t('source.addDb'), onClick: () => setShowDb(!showDb), kind: showDb ? 'ghost' : 'primary'}),
            Btn({children: t('source.import'), onClick: () => setShowImport(!showImport)}),
            Btn({children: t('common.refresh'), onClick: () => reload(), kind: 'ghost'}),
          ],
        },
          (overview.sources ?? []).length === 0
            ? e(Empty, null, '还没有数据源。可以添加数据库连接，或导入 Excel / CSV / JSON / 日志文件（导入为只读副本）。')
            : e('div', {className: 'ita-list'},
                overview.sources.map((source) => e('div', {className: 'ita-item', key: source.id},
                  e('div', {className: 'ita-item-head'},
                    e('div', {className: 'ita-row', style: {alignItems: 'center', gap: 'var(--ita-space-3)'}},
                      e('strong', {raw: true}, source.name),
                      e('span', {className: 'ita-tag'}, source.kind === 'file' ? `文件 · ${source.originalName ?? ''}` : (source.dialect ?? 'db')),
                      source.status?.available === true ? e(Badge, {tone: 'ok'}, t('source.available'))
                        : source.status?.available === false ? e(Badge, {tone: 'bad'}, t('source.unavailable'))
                          : e(Badge, null, t('source.untested')),
                    ),
                    e('div', {className: 'ita-row'},
                      source.kind === 'database' ? Btn({children: busy === `test:${source.id}` ? e(Spinner) : t('source.test'), onClick: () => run(`test:${source.id}`, () => post('source.test', {projectId: project.id, sourceId: source.id})), disabled: busy !== ''}) : null,
                      source.kind === 'database' ? Btn({children: t('source.inspect'), onClick: () => run(`inspect:${source.id}`, () => post('source.inspect', {projectId: project.id, sourceId: source.id, refresh: true}))}) : null,
                      Btn({children: t('source.delete'), kind: 'danger', onClick: () => {
                        if (!window.confirm(`确认移除数据源「${source.name}」？`)) return;
                        return run(`delete:${source.id}`, () => post('source.delete', {projectId: project.id, sourceId: source.id}));
                      }}),
                    ),
                  ),
                  source.status?.available === false ? e('p', {className: 'ita-warn'}, source.status.reason) : null,
                  e('div', {className: 'ita-hint'},
                    [
                      source.kind === 'file' ? `行数 ${source.rowCount ?? '?'} · 字段 ${(source.columns ?? []).length} · 编码 ${source.encoding ?? '?'} · ${source.status?.enforcement ?? ''}` : null,
                      source.kind === 'database' ? `${source.host ?? ''}${source.port ? ':' + source.port : ''} · ${source.user ?? ''} · ${source.status?.enforcement ?? ''}` : null,
                      source.kind === 'file' ? `SHA-256 ${String(source.hash ?? '').slice(0, 16)}…` : null,
                    ].filter(Boolean).join('　'),
                  ),
                  source.catalog !== null && source.catalog !== undefined
                    ? e('div', {style: {marginTop: 'var(--ita-space-2)'}},
                        e('div', {className: 'ita-hint'}, `库表扫描：${(source.catalog.tables ?? []).length} 张表 · ${source.catalog.scannedAt ?? ''}`),
                        (source.catalog.tables ?? []).length === 0
                          ? e('p', {className: 'ita-warn'}, '没有扫描到表。请检查数据库权限或库名是否正确。')
                          : e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-1)', flexWrap: 'wrap'}},
                              (source.catalog.tables ?? []).slice(0, 24).map((entry) => e('span', {className: 'ita-chip', key: `${entry.schema}.${entry.table}`},
                                entry.schema !== undefined && entry.schema !== source.database ? `${entry.schema}.${entry.table}` : entry.table)),
                              (source.catalog.tables ?? []).length > 24 ? e('span', {className: 'ita-hint'}, `… 共 ${source.catalog.tables.length} 张表`) : null,
                            ))
                    : null,
                  (source.columns ?? []).length > 0 ? e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-2)'}},
                    source.columns.slice(0, 14).map((column) => e('span', {className: 'ita-chip', key: column.name}, `${column.name}`, e('span', {className: 'ita-hint'}, column.kind ?? ''))),
                    source.columns.length > 14 ? e('span', {className: 'ita-hint'}, `… 共 ${source.columns.length} 个字段`) : null,
                  ) : null,
                )),
              ),
          showDb ? e('div', {style: {marginTop: 'var(--ita-space-5)', borderTop: 'var(--ita-border-hairline) solid var(--ita-border-default)', paddingTop: 'var(--ita-space-5)'}},
            e('div', {className: 'ita-row'},
              e(Field, {label: t('source.name')}, e(Input, {value: dbForm.name, onChange: (value) => setDbForm({...dbForm, name: value})})),
              e(Field, {label: t('source.dialect')}, e(Select, {
                value: dbForm.dialect,
                onChange: (value) => setDbForm({...dbForm, dialect: value}),
                options: dialects.map((dialect) => ({value: dialect.type, label: dialect.supported ? dialect.label : `${dialect.label}（不可用）`})),
              })),
              dbForm.dialect === 'sqlite'
                ? e(Field, {label: t('source.filePath')}, e(Input, {value: dbForm.file, onChange: (value) => setDbForm({...dbForm, file: value})}))
                : e(Field, {label: t('source.host')}, e(Input, {value: dbForm.host, onChange: (value) => setDbForm({...dbForm, host: value})})),
              dbForm.dialect === 'sqlite' ? null : e(Field, {label: t('source.port')}, e(Input, {value: dbForm.port, onChange: (value) => setDbForm({...dbForm, port: value})})),
              dbForm.dialect === 'sqlite' ? null : e(Field, {label: t('source.user')}, e(Input, {value: dbForm.user, onChange: (value) => setDbForm({...dbForm, user: value})})),
              dbForm.dialect === 'sqlite' ? null : e(Field, {label: t('source.database')}, e(Input, {value: dbForm.database, onChange: (value) => setDbForm({...dbForm, database: value})})),
              dbForm.dialect === 'sqlite' ? null : e(Field, {label: t('source.passwordRef'), hint: t('source.passwordRefHint')}, e(Input, {value: dbForm.passwordRef, onChange: (value) => setDbForm({...dbForm, passwordRef: value})})),
            ),
            e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-4)'}},
              Btn({children: busy === 'create-db' ? e(Spinner) : t('common.save'), kind: 'primary', disabled: busy !== '', onClick: () => run('create-db', async () => {
                const source = {...dbForm};
                if (source.port !== '') source.port = Number(source.port); else delete source.port;
                await post('source.create', {projectId: project.id, source});
                setDbForm({name: '', dialect: 'sqlite', host: '', port: '', user: '', database: '', serviceName: '', schema: '', file: '', passwordRef: '', command: ''});
                setShowDb(false);
              })}),
              Btn({children: t('common.cancel'), onClick: () => setShowDb(false)}),
            ),
            e('p', {className: 'ita-hint'}, '添加后请点「测试连接」：只有测试通过才会显示为可用。仅保存配置不等于已连接。'),
          ) : null,
          showImport ? e('div', {style: {marginTop: 'var(--ita-space-5)', borderTop: 'var(--ita-border-hairline) solid var(--ita-border-default)', paddingTop: 'var(--ita-space-5)'}},
            e('div', {className: 'ita-row'},
              e(Field, {label: t('source.importPath')}, e(Input, {value: importForm.path, onChange: (value) => setImportForm({...importForm, path: value})})),
              e(Field, {label: t('source.name')}, e(Input, {value: importForm.name, onChange: (value) => setImportForm({...importForm, name: value})})),
              e(Field, {label: t('source.sheet')}, e(Input, {value: importForm.sheet, onChange: (value) => setImportForm({...importForm, sheet: value})})),
            ),
            e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-4)'}},
              Btn({children: busy === 'import' ? e(Spinner) : t('common.save'), kind: 'primary', disabled: busy !== '', onClick: () => run('import', async () => {
                await post('source.import', {projectId: project.id, path: importForm.path, name: importForm.name || undefined, sheet: importForm.sheet || undefined});
                setImportForm({path: '', name: '', sheet: ''});
                setShowImport(false);
              })}),
              Btn({children: t('common.cancel'), onClick: () => setShowImport(false)}),
            ),
            e('p', {className: 'ita-hint'}, '导入会保存一份字节完全一致的只读副本，并记录文件名、工作表、行号与 SHA-256。公式单元格若无缓存值会标记为不可计算。'),
          ) : null,
        ),
      );
    }

    function ProjectCreator({onCreated}) {
      const [name, setName] = useState('');
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState(null);
      return e('div', null,
        e(ErrorLine, {error}),
        e('div', {className: 'ita-row'},
          e(Field, {label: t('project.name')}, e(Input, {value: name, onChange: setName})),
          Btn({children: busy ? e(Spinner) : t('project.new'), kind: 'primary', disabled: busy || name.trim() === '', onClick: async () => {
            setBusy(true);
            setError(null);
            try {
              const created = await post('project.create', {name});
              setName('');
              await onCreated(created);
            } catch (failure) {
              setError(failure);
            } finally {
              setBusy(false);
            }
          }}),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* Tab: mapping                                                        */
    /* ------------------------------------------------------------------ */

    function MappingTab({overview, onUseMapping}) {
      const sources = overview.sources ?? [];
      const projectId = overview.project?.id;
      const [leftId, setLeftId] = useState('');
      const [rightId, setRightId] = useState('');
      const [leftTable, setLeftTable] = useState('');
      const [rightTable, setRightTable] = useState('');
      const [leftCols, setLeftCols] = useState([]);
      const [rightCols, setRightCols] = useState([]);
      const [loading, setLoading] = useState('');
      const [error, setError] = useState(null);
      const left = sources.find((source) => source.id === leftId) ?? null;
      const right = sources.find((source) => source.id === rightId) ?? null;
      const tablesOf = (source) => (source?.kind === 'file' ? [] : (source?.catalog?.tables ?? []).map((entry) => ({
        value: entry.table,
        label: entry.schema !== undefined && entry.schema !== source.database ? `${entry.schema}.${entry.table}` : entry.table,
      })));

      const loadColumns = useCallback(async (side, sourceId, table) => {
        if (projectId === undefined || table === '') return;
        setLoading(side);
        setError(null);
        try {
          const described = await post('source.describe', {projectId, sourceId, table});
          const list = Array.isArray(described) ? described : (described.columns ?? []);
          if (side === 'left') setLeftCols(list); else setRightCols(list);
        } catch (failure) {
          setError(failure);
          if (side === 'left') setLeftCols([]); else setRightCols([]);
        } finally {
          setLoading('');
        }
      }, [projectId]);

      useEffect(() => {
        if (left?.kind !== 'database' || leftId === '' || leftTable === '') { setLeftCols([]); return; }
        loadColumns('left', leftId, leftTable);
      }, [leftId, leftTable, left?.kind, loadColumns]);
      useEffect(() => {
        if (right?.kind !== 'database' || rightId === '' || rightTable === '') { setRightCols([]); return; }
        loadColumns('right', rightId, rightTable);
      }, [rightId, rightTable, right?.kind, loadColumns]);

      const leftColumns = left?.kind === 'file' ? columnsOf(left) : leftCols;
      const rightColumns = right?.kind === 'file' ? columnsOf(right) : rightCols;
      const suggestions = useMemo(() => suggestPairs(leftColumns, rightColumns), [leftColumns, rightColumns]);
      const [keyLeft, setKeyLeft] = useState('');
      const [keyRight, setKeyRight] = useState('');
      const [fieldLeft, setFieldLeft] = useState('');
      const [fieldRight, setFieldRight] = useState('');
      const keyOptions = suggestions.filter((pair) => pair.confidence === 'strong');
      const ready = left !== null && right !== null
        && (left.kind === 'file' || leftTable !== '')
        && (right.kind === 'file' || rightTable !== '');

      return e('div', null,
        e(Card, {title: t('mapping.title')},
          e('p', {className: 'ita-hint'}, t('mapping.hint')),
          e('div', {className: 'ita-grid'},
            e(Field, {label: t('mapping.left')}, e(Select, {
              value: leftId, onChange: (value) => { setLeftId(value); setLeftTable(''); setKeyLeft(''); setFieldLeft(''); }, placeholder: '选择左侧数据源',
              options: sources.map((source) => ({value: source.id, label: source.name})),
            })),
            e(Field, {label: t('mapping.right')}, e(Select, {
              value: rightId, onChange: (value) => { setRightId(value); setRightTable(''); setKeyRight(''); setFieldRight(''); }, placeholder: '选择右侧数据源',
              options: sources.map((source) => ({value: source.id, label: source.name})),
            })),
          ),
          left === null || right === null
            ? e('div', {className: 'ita-empty'}, '选择左右两个数据源后，这里会显示字段对照、主键建议与规则入口。')
            : e('div', null,
            e('div', {className: 'ita-grid', style: {marginTop: 'var(--ita-space-1)'}},
              left.kind === 'database'
                ? e(Field, {label: '左侧表'}, e(Select, {value: leftTable, onChange: setLeftTable, placeholder: '选择表', options: tablesOf(left)}))
                : null,
              right.kind === 'database'
                ? e(Field, {label: '右侧表'}, e(Select, {value: rightTable, onChange: setRightTable, placeholder: '选择表', options: tablesOf(right)}))
                : null,
            ),
            e(ErrorLine, {error}),
            loading === '' ? null : e('p', {className: 'ita-hint'}, `正在读取${loading === 'left' ? '左侧' : '右侧'}字段…`),
            !ready
              ? e('div', {className: 'ita-empty'}, '先为数据库数据源选择要核对的表，字段和主键建议随后出现。')
              : e('div', null,
                e('div', {className: 'ita-grid', style: {marginTop: 'var(--ita-space-1)'}},
                  e(Field, {label: t('mapping.keyLeft')}, e(Select, {value: keyLeft, onChange: setKeyLeft, placeholder: '选择列', options: leftColumns.map((column) => ({value: column.name, label: column.name}))})),
                  e(Field, {label: t('mapping.keyRight')}, e(Select, {value: keyRight, onChange: setKeyRight, placeholder: '选择列', options: rightColumns.map((column) => ({value: column.name, label: column.name}))})),
                  e(Field, {label: t('mapping.fieldLeft')}, e(Select, {value: fieldLeft, onChange: setFieldLeft, placeholder: t('common.optional'), options: leftColumns.map((column) => ({value: column.name, label: column.name}))})),
                  e(Field, {label: t('mapping.fieldRight')}, e(Select, {value: fieldRight, onChange: setFieldRight, placeholder: t('common.optional'), options: rightColumns.map((column) => ({value: column.name, label: column.name}))})),
                ),
                e('div', {className: 'ita-actionbar'},
                  e('div', {className: 'ita-actionbar-group'},
                    Btn({children: t('mapping.createRule'), kind: 'primary', disabled: keyLeft === '' || keyRight === '', onClick: () => onUseMapping({
                      leftSourceId: leftId, rightSourceId: rightId, leftTable, rightTable, keyLeft, keyRight, fieldLeft, fieldRight,
                    })}),
                  ),
                  e('span', {className: 'ita-status'}, keyLeft === '' || keyRight === '' ? '先选择左右主键列' : '生成的是待确认规则草稿'),
                ),
              ),
          ),
        ),
        left === null || right === null ? null : e(Card, {title: t('mapping.preview')},
          e('div', {className: 'ita-grid2'},
            e('div', null,
              e('div', {className: 'ita-label'}, `${left.name}${leftTable === '' ? '' : ` · ${leftTable}`}`),
              e('div', {className: 'ita-row', style: {gap: 'var(--ita-space-2)', maxHeight: 'var(--ita-console-max)', overflow: 'auto'}},
                leftColumns.map((column) => e('span', {className: 'ita-chip', key: column.name}, column.name, e('span', {className: 'ita-hint'}, column.kind ?? ''))),
              ),
            ),
            e('div', null,
              e('div', {className: 'ita-label'}, `${right.name}${rightTable === '' ? '' : ` · ${rightTable}`}`),
              e('div', {className: 'ita-row', style: {gap: 'var(--ita-space-2)', maxHeight: 'var(--ita-console-max)', overflow: 'auto'}},
                rightColumns.map((column) => e('span', {className: 'ita-chip', key: column.name}, column.name, e('span', {className: 'ita-hint'}, column.kind ?? ''))),
              ),
            ),
          ),
          e('p', {className: 'ita-hint', style: {marginTop: 'var(--ita-space-4)'}},
            suggestions.length === 0 ? '没有找到名称相近的字段，请手工选择主键列。'
              : `程序按名称相近给出了 ${suggestions.length} 组候选（${keyOptions.length} 组同名候选）。这些只是待确认建议，不会自动用于核对。`,
          ),
          suggestions.length === 0 ? null : e('table', {className: 'ita-table'},
            e('thead', null, e('tr', null, e('th', null, '左侧字段'), e('th', null, '右侧候选'), e('th', null, '置信度'))),
            e('tbody', null, suggestions.slice(0, 30).map((pair) => e('tr', {key: pair.left + pair.right},
              e('td', null, pair.left),
              e('td', null, pair.right),
              e('td', null, pair.confidence === 'strong' ? '同名（仍待确认）' : '名称相近（需确认）'),
            ))),
          ),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* Rule editor                                                         */
    /* ------------------------------------------------------------------ */

    const RULE_KINDS = [
      ['total', '总量核对'],
      ['match', '明细匹配'],
      ['missing', '缺失检查'],
      ['duplicate', '重复检查'],
      ['field', '字段一致性'],
      ['required', '完整性检查'],
      ['referential', '关联完整性'],
      ['time', '时间范围检查'],
      ['threshold', '阈值检查'],
      ['history', '历史变化检查'],
    ];
    const SINGLE_SIDED = ['required', 'time', 'threshold'];

    function blankRule() {
      return {
        name: '', kind: 'match', description: '',
        left: {sourceId: '', dataset: {kind: 'table'}},
        right: {sourceId: '', dataset: {kind: 'table'}},
        key: {pairs: [{left: '', right: ''}]},
        fields: [{left: '', right: '', type: 'text', label: ''}],
        options: {caseInsensitive: true, trim: true, nullEquals: 'equal'},
      };
    }

    function SideEditor({label, side, sources, value, onChange}) {
      const [columns, setColumns] = useState(side === 'left' ? [] : []);
      const [error, setError] = useState(null);
      const [busy, setBusy] = useState(false);
      const source = sources.find((entry) => entry.id === value.sourceId) ?? null;
      useEffect(() => {
        if (source === null) { setColumns([]); return; }
        if (source.kind === 'file') setColumns(columnsOf(source));
      }, [value.sourceId]);
      const loadColumns = async () => {
        if (source === null || source.kind !== 'database' || value.dataset.table === undefined) return;
        setBusy(true); setError(null);
        try {
          const described = await post('source.describe', {projectId: source.projectId, sourceId: source.id, table: value.dataset.table, schema: value.dataset.schema});
          setColumns(described.map((column) => ({name: column.name, kind: column.type ?? 'text'})));
        } catch (failure) { setError(failure); } finally { setBusy(false); }
      };
      return e('div', {className: 'ita-item'},
        e('div', {className: 'ita-label'}, label),
        e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-2)'}},
          e(Field, {label: '数据源'}, e(Select, {
            value: value.sourceId, placeholder: '选择数据源',
            options: sources.map((entry) => ({value: entry.id, label: entry.name})),
            onChange: (sourceId) => {
              const next = sources.find((entry) => entry.id === sourceId);
              onChange({sourceId, dataset: next?.kind === 'file' ? {kind: 'file', fileId: next.fileId} : {kind: 'table'}});
            },
          })),
          source?.kind === 'database' ? e(Field, {label: '表名'}, e(Input, {value: value.dataset.table ?? '', onChange: (table) => onChange({...value, dataset: {...value.dataset, table}}) })) : null,
          source?.kind === 'database' ? Btn({children: busy ? e(Spinner) : '加载字段', onClick: loadColumns}) : null,
        ),
        e(ErrorLine, {error}),
        columns.length === 0 ? null : e('div', {className: 'ita-row', style: {gap: 'var(--ita-space-2)', marginTop: 'var(--ita-space-2)'}},
          columns.slice(0, 60).map((column) => e('span', {className: 'ita-chip', key: column.name}, column.name)),
        ),
      );
    }

    function RuleEditor({overview, initial, onClose, onSaved}) {
      const sources = overview.sources ?? [];
      const [rule, setRule] = useState(() => initial ?? blankRule());
      const [preview, setPreview] = useState(null);
      const [error, setError] = useState(null);
      const [busy, setBusy] = useState('');
      const singleSided = SINGLE_SIDED.includes(rule.kind);
      const keyed = !singleSided;
      const needsFields = ['match', 'field', 'history', 'total'].includes(rule.kind);

      const buildRule = () => {
        const next = {...rule, projectId: overview.project.id};
        if (singleSided) delete next.right;
        if (rule.kind === 'required') next.fields = (rule.fields ?? []).filter((field) => field.left !== '');
        if (rule.kind === 'time' && next.time === undefined) next.time = {column: next.fields?.[0]?.left ?? '', op: 'after', referenceValue: '', label: '时间条件'};
        return next;
      };

      const save = async (confirmAfter) => {
        setBusy(confirmAfter ? 'confirm' : 'save');
        setError(null);
        try {
          const payload = buildRule();
          let saved;
          if (rule.ruleId !== undefined && rule.version !== undefined) {
            saved = await post('rule.update', {projectId: overview.project.id, ruleId: rule.ruleId, patch: payload, expectedVersion: rule.version, author: 'workbench'});
          } else {
            saved = await post('rule.create', {projectId: overview.project.id, rule: payload, author: 'workbench'});
          }
          if (confirmAfter) {
            saved = await post('rule.status', {projectId: overview.project.id, ruleId: saved.id, status: 'confirmed', expectedVersion: saved.version, author: 'workbench'});
          }
          await onSaved(saved);
          onClose();
        } catch (failure) {
          setError(failure);
        } finally {
          setBusy('');
        }
      };

      const runPreview = async () => {
        setBusy('preview');
        setError(null);
        try {
          setPreview(await post('rule.preview', {projectId: overview.project.id, rule: buildRule()}));
        } catch (failure) {
          setError(failure);
          setPreview(null);
        } finally {
          setBusy('');
        }
      };

      return e(Modal, {title: rule.ruleId === undefined ? '新建核对规则' : `编辑规则 ${rule.name}`, onClose},
        e(ErrorLine, {error}),
        e('div', {className: 'ita-row'},
          e(Field, {label: t('rule.name')}, e(Input, {value: rule.name, onChange: (name) => setRule({...rule, name})})),
          e(Field, {label: t('rule.kind')}, e(Select, {
            value: rule.kind, options: RULE_KINDS.map(([value, label]) => ({value, label})),
            onChange: (kind) => setRule({...rule, kind}),
          })),
        ),
        e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-4)'}},
          e(Field, {label: '规则说明'}, e(Input, {value: rule.description ?? '', onChange: (description) => setRule({...rule, description})})),
        ),
        e('div', {className: 'ita-grid2', style: {marginTop: 'var(--ita-space-4)'}},
          e(SideEditor, {label: '左侧数据集', side: 'left', sources, value: rule.left, onChange: (left) => setRule({...rule, left})}),
          singleSided ? e('div', {className: 'ita-item'}, e('p', {className: 'ita-hint'}, '本规则类型只读取左侧数据源。')) : e(SideEditor, {label: '右侧数据集', side: 'right', sources, value: rule.right, onChange: (right) => setRule({...rule, right})}),
        ),
        keyed ? e('div', {style: {marginTop: 'var(--ita-space-4)'}},
          e('div', {className: 'ita-label'}, '主键映射（复合主键可增加多行）'),
          (rule.key?.pairs ?? []).map((pair, index) => e('div', {className: 'ita-row', key: index, style: {marginTop: 'var(--ita-space-2)'}},
            e(Field, {label: `左侧主键 ${index + 1}`}, e(Input, {value: pair.left, onChange: (value) => {
              const pairs = [...rule.key.pairs];
              pairs[index] = {...pair, left: value};
              setRule({...rule, key: {pairs}});
            }})),
            e(Field, {label: `右侧主键 ${index + 1}`}, e(Input, {value: pair.right, onChange: (value) => {
              const pairs = [...rule.key.pairs];
              pairs[index] = {...pair, right: value};
              setRule({...rule, key: {pairs}});
            }})),
            (rule.key.pairs.length > 1 ? Btn({children: t('common.delete'), kind: 'ghost', onClick: () => setRule({...rule, key: {pairs: rule.key.pairs.filter((_, position) => position !== index)}})}) : null),
          )),
          Btn({children: '+ 增加主键列', kind: 'ghost', onClick: () => setRule({...rule, key: {pairs: [...(rule.key?.pairs ?? []), {left: '', right: ''}]}})}),
        ) : null,
        needsFields ? e('div', {style: {marginTop: 'var(--ita-space-4)'}},
          e('div', {className: 'ita-label'}, rule.kind === 'required' ? '需要检查非空的字段（左侧）' : '需要比较的字段'),
          (rule.fields ?? []).map((field, index) => e('div', {className: 'ita-row', key: index, style: {marginTop: 'var(--ita-space-2)'}},
            e(Field, {label: `字段 ${index + 1}（左）`}, e(Input, {value: field.left, onChange: (value) => {
              const fields = [...rule.fields];
              fields[index] = {...field, left: value};
              setRule({...rule, fields});
            }})),
            rule.kind === 'required' ? null : e(Field, {label: `字段 ${index + 1}（右）`}, e(Input, {value: field.right ?? '', onChange: (value) => {
              const fields = [...rule.fields];
              fields[index] = {...field, right: value};
              setRule({...rule, fields});
            }})),
            rule.kind === 'required' ? null : e(Field, {label: '类型'}, e(Select, {
              value: field.type ?? 'text',
              options: [['text', '文本'], ['integer', '整数'], ['decimal', '金额/小数'], ['date', '日期'], ['datetime', '日期时间']].map(([value, label]) => ({value, label})),
              onChange: (value) => {
                const fields = [...rule.fields];
                fields[index] = {...field, type: value};
                setRule({...rule, fields});
              },
            })),
            (rule.fields.length > 1 ? Btn({children: t('common.delete'), kind: 'ghost', onClick: () => setRule({...rule, fields: rule.fields.filter((_, position) => position !== index)})}) : null),
          )),
          Btn({children: '+ 增加字段', kind: 'ghost', onClick: () => setRule({...rule, fields: [...(rule.fields ?? []), {left: '', right: '', type: 'text'}]})}),
        ) : null,
        rule.kind === 'time' ? e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-4)'}},
          e(Field, {label: '时间列'}, e(Input, {value: rule.time?.column ?? '', onChange: (column) => setRule({...rule, time: {...(rule.time ?? {op: 'after'}), column}})})),
          e(Field, {label: '判定条件'}, e(Select, {
            value: rule.time?.op ?? 'after',
            options: [['after', '晚于参考时间'], ['before', '早于参考时间'], ['within-days', '与参考时间相差超过 N 天'], ['order', '晚于另一列（顺序异常）']].map(([value, label]) => ({value, label})),
            onChange: (op) => setRule({...rule, time: {...(rule.time ?? {column: ''}), op}}),
          })),
          e(Field, {label: '参考时间（常量）'}, e(Input, {value: rule.time?.referenceValue ?? '', onChange: (referenceValue) => setRule({...rule, time: {...(rule.time ?? {column: ''}), referenceValue}})})),
          e(Field, {label: '参考列（顺序异常时）'}, e(Input, {value: rule.time?.referenceColumn ?? '', onChange: (referenceColumn) => setRule({...rule, time: {...(rule.time ?? {column: ''}), referenceColumn}})})),
          e(Field, {label: '天数'}, e(Input, {value: rule.time?.days ?? '', onChange: (days) => setRule({...rule, time: {...(rule.time ?? {column: ''}), days: Number(days) || 0}})})),
        ) : null,
        e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-4)'}},
          e(Field, {label: '数字容差（金额核对）'}, e(Input, {value: rule.options?.numericTolerance ?? '', onChange: (numericTolerance) => setRule({...rule, options: {...rule.options, numericTolerance: numericTolerance || undefined}})})),
          e(Field, {label: '大小写不敏感'}, e(Select, {
            value: rule.options?.caseInsensitive === false ? 'false' : 'true',
            options: [{value: 'true', label: '是'}, {value: 'false', label: '否'}],
            onChange: (value) => setRule({...rule, options: {...rule.options, caseInsensitive: value === 'true'}}),
          })),
          e(Field, {label: '去除首尾空格'}, e(Select, {
            value: rule.options?.trim === false ? 'false' : 'true',
            options: [{value: 'true', label: '是'}, {value: 'false', label: '否'}],
            onChange: (value) => setRule({...rule, options: {...rule.options, trim: value === 'true'}}),
          })),
        ),
        e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-5)'}},
          Btn({children: busy === 'preview' ? e(Spinner) : t('rule.preview'), onClick: runPreview, disabled: busy !== ''}),
          Btn({children: busy === 'save' ? e(Spinner) : '保存草稿', onClick: () => save(false), disabled: busy !== ''}),
          Btn({children: busy === 'confirm' ? e(Spinner) : '保存并确认', kind: 'primary', onClick: () => save(true), disabled: busy !== ''}),
        ),
        preview === null ? null : e('div', {style: {marginTop: 'var(--ita-space-4)'}},
          e('p', {className: 'ita-hint'}, t('rule.previewOk') + '：以下为受控 SQL 预览（未执行）。'),
          (preview.warnings ?? []).map((warning, index) => e('p', {className: 'ita-warn', key: index}, warning)),
          (preview.sqlBlocks ?? []).map((block) => e('div', {key: block.side},
            e('div', {className: 'ita-label'}, `${block.side === 'left' ? '左侧' : '右侧'} · ${block.sourceName}`),
            block.sql === null ? e('p', {className: 'ita-hint'}, block.note) : e('pre', {className: 'ita-pre'}, block.sql),
          )),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* Tab: rules                                                          */
    /* ------------------------------------------------------------------ */

    function RulesTab({overview, reload, onRun}) {
      const [editing, setEditing] = useState(null);
      const [error, setError] = useState(null);
      const [busy, setBusy] = useState('');
      const [importNotes, setImportNotes] = useState([]);
      const [selectedRules, setSelectedRules] = useState([]);
      const [groupName, setGroupName] = useState('');
      const project = overview.project;
      const rules = overview.rules ?? [];
      const drafts = overview.drafts ?? [];
      const groups = overview.groups ?? [];
      const templates = overview.templates ?? [];
      const [templateId, setTemplateId] = useState('');
      const [templateValues, setTemplateValues] = useState({});
      const [templateSources, setTemplateSources] = useState({left: '', right: ''});
      const [planId, setPlanId] = useState('');
      const [planName, setPlanName] = useState('');
      const selectedPlan = (overview.plans ?? []).find((plan) => plan.id === planId) ?? null;
      const template = templates.find((entry) => entry.id === templateId) ?? null;
      const sources = overview.sources ?? [];

      const act = async (label, action) => {
        setBusy(label); setError(null);
        try { await action(); await reload(); return true; } catch (failure) { setError(failure); return false; } finally { setBusy(''); }
      };

      const toggleRule = (ruleId) => setSelectedRules((current) => current.includes(ruleId) ? current.filter((id) => id !== ruleId) : [...current, ruleId]);
      const importDraft = (draftId) => act(`draft:${draftId}`, async () => {
        const imported = await post('draft.import', {projectId: project.id, draftId, sessionId: overview.binding?.sessionId});
        setImportNotes([...(imported.warnings ?? []), ...(imported.confirmations ?? []).map((entry) => `${entry.side === 'left' ? '左' : '右'}侧：${entry.note}`)]);
        setEditing({...imported.rule, id: undefined, version: undefined, status: 'draft'});
      });

      return e('div', null,
        e(ErrorLine, {error}),
        drafts.length === 0 ? null : e(Card, {title: 'Agent 规则草稿（导入后仍需人工确认）'},
          e('p', {className: 'ita-hint'}, '这些是 Agent 通过 db-query 校验后留下的候选规则。导入只表示进入编辑流程，不会替你确认。'),
          e('div', {className: 'ita-list'},
            drafts.map((draft) => e('div', {className: 'ita-item', key: draft.id},
              e('div', {className: 'ita-item-head'},
                e('div', {className: 'ita-row', style: {alignItems: 'center', gap: 'var(--ita-space-3)'}},
                  e('strong', null, draft.ruleName),
                  e('span', {className: 'ita-tag'}, draft.ruleKind),
                  e(Badge, {tone: draft.status === 'imported' ? 'ok' : 'warn'}, draft.status === 'imported' ? '已导入' : '待导入'),
                ),
                e('div', {className: 'ita-row'},
                  Btn({children: busy === `draft:${draft.id}` ? e(Spinner) : '导入', kind: 'primary', disabled: busy !== '', onClick: () => importDraft(draft.id)}),
                  Btn({children: '忽略', kind: 'ghost', disabled: busy !== '', onClick: () => act(`discard:${draft.id}`, () => post('draft.discard', {projectId: project.id, draftId: draft.id}))}),
                ),
              ),
              e('div', {className: 'ita-hint'}, `${draft.id} · ${draft.createdAt}${draft.importCount > 0 ? ` · 已导入 ${draft.importCount} 次` : ''}`),
              (draft.assumptions ?? []).length === 0 ? null : e('div', {className: 'ita-warn'}, `待确认假设：${draft.assumptions.join('；')}`),
              (draft.warnings ?? []).length === 0 ? null : e('div', {className: 'ita-hint'}, draft.warnings.join('；')),
            )),
          ),
        ),
        importNotes.length === 0 ? null : e('div', {className: 'ita-warn'}, `导入提示：${importNotes.join('；')}`),
        e(Card, {
          title: t('rule.title'),
          actions: [
            Btn({children: t('rule.new'), kind: 'primary', onClick: () => setEditing({...blankRule(), left: {sourceId: sources[0]?.id ?? '', dataset: {kind: 'table'}}, right: {sourceId: sources[1]?.id ?? '', dataset: {kind: 'table'}}})}),
            Btn({children: t('common.refresh'), kind: 'ghost', onClick: () => reload()}),
          ],
        },
          rules.length === 0 ? e(Empty, null, '还没有规则。可以用下面的模板快速生成草稿，或点「新建规则」。') : e('div', {className: 'ita-scroll'},
            e('table', {className: 'ita-table'},
              e('thead', null, e('tr', null,
                e('th', null, '选择'), e('th', null, t('rule.name')), e('th', null, t('rule.kind')), e('th', null, t('rule.version')),
                e('th', null, t('rule.status')), e('th', null, '操作'),
              )),
              e('tbody', null, rules.map((rule) => e('tr', {key: rule.ruleId},
                e('td', null, e('input', {
                  type: 'checkbox', checked: selectedRules.includes(rule.ruleId),
                  disabled: rule.status !== 'confirmed' || rule.kind === 'threshold' && false,
                  onChange: () => toggleRule(rule.ruleId),
                  'aria-label': `选择规则 ${rule.name}`,
                })),
                e('td', null, rule.name, e('div', {className: 'ita-hint'}, `${rule.ruleId} · ${rule.versions} 个版本`)),
                e('td', null, (RULE_KINDS.find(([value]) => value === rule.kind) ?? [rule.kind, rule.kind])[1]),
                e('td', null, `v${rule.version}`),
                e('td', null, e(Badge, {tone: rule.status === 'confirmed' ? 'ok' : rule.status === 'disabled' ? 'bad' : 'warn'}, rule.status)),
                e('td', null, e('div', {className: 'ita-row'},
                  Btn({children: '编辑', onClick: async () => {
                    try { setEditing(await post('rule.get', {projectId: project.id, ruleId: rule.ruleId})); } catch (failure) { setError(failure); }
                  }}),
                  Btn({children: '确认', disabled: rule.status === 'confirmed' || busy !== '', onClick: () => act(`confirm:${rule.ruleId}`, () => post('rule.status', {projectId: project.id, ruleId: rule.ruleId, status: 'confirmed', expectedVersion: rule.version, author: 'workbench'}))}),
                  Btn({children: t('rule.run'), kind: 'primary', disabled: rule.status !== 'confirmed' || busy !== '', title: rule.status !== 'confirmed' ? t('rule.needConfirm') : undefined, onClick: () => onRun(rule.ruleId)}),
                  rule.status === 'confirmed' ? Btn({children: t('rule.disable'), kind: 'ghost', onClick: () => act(`disable:${rule.ruleId}`, () => post('rule.status', {projectId: project.id, ruleId: rule.ruleId, status: 'disabled', expectedVersion: rule.version, author: 'workbench'}))}) : null,
                )),
              ))),
            ),
          ),
        ),
        e(Card, {title: '组合核对（多规则一次执行）'},
          e('p', {className: 'ita-hint'}, '勾选已确认的规则，按顺序执行。每条规则仍各自持有语句级快照；组合任务不承诺跨规则统一快照。'),
          selectedRules.length === 0
            ? e('div', {className: 'ita-empty'}, '尚未选择规则。勾选上方「已确认」的规则后可组合执行。')
            : e('div', null,
                e('div', {className: 'ita-row', style: {alignItems: 'center', gap: 'var(--ita-space-3)'}},
                  e('span', null, `已选 ${selectedRules.length} 条规则`),
                  e(Input, {value: groupName, placeholder: '组合任务名称（可选）', onChange: setGroupName}),
                  Btn({children: busy === 'group' ? e(Spinner) : '执行组合核对', kind: 'primary', disabled: busy !== '', onClick: () => act('group', async () => {
                    await post('run.start-group', {projectId: project.id, ruleIds: selectedRules, name: groupName || undefined});
                    setSelectedRules([]); setGroupName('');
                  })}),
                ),
              ),
          groups.length === 0 ? null : e('div', {className: 'ita-list'},
            groups.slice(0, 5).map((group) => e('div', {className: 'ita-item', key: group.groupId},
              e('div', {className: 'ita-row', style: {justifyContent: 'space-between'}},
                e('strong', null, group.name),
                e(Badge, {tone: group.status === 'completed' ? 'ok' : group.status === 'failed' ? 'bad' : 'warn'}, group.status),
              ),
              e('div', {className: 'ita-hint'}, `${group.groupId} · 规则 ${group.stats?.rules ?? 0} · 异常事件 ${group.stats?.exceptionEvents ?? 0} · 已复核 ${group.stats?.reviewed ?? 0} / 待复核 ${group.stats?.pending ?? 0}`),
              group.stats?.uniqueRecords === null ? e('div', {className: 'ita-hint'}, group.stats?.uniqueNote) : null,
            )),
          ),
        ),
        e(Card, {title: '数据分析核对方案库'},
          e('p', {className: 'ita-hint'}, '方案是“模板 + 参数”的可复用配方，应用后生成待确认规则草稿；跨项目复用只搬核对逻辑，不搬数据、凭据或确认状态。'),
          e('div', {className: 'ita-row'},
            e(Field, {label: '方案'}, e(Select, {
              value: planId, placeholder: '选择方案',
              options: (overview.plans ?? []).map((plan) => ({value: plan.id, label: `${plan.name} · v${plan.version}${plan.protected ? '（预置）' : ''}`})),
              onChange: setPlanId,
            })),
            selectedPlan === null ? null : Btn({children: '载入参数', onClick: () => {
              setTemplateId(selectedPlan.templateId);
              setTemplateValues({...(selectedPlan.values ?? {})});
            }}),
            selectedPlan === null ? null : Btn({children: '从模板复制为自定义方案', onClick: () => act('plan-copy', async () => {
              await post('plan.copy', {planId: selectedPlan.id, name: `${selectedPlan.name}（副本）`});
            })}),
          ),
          selectedPlan === null ? null : e('div', {className: 'ita-hint'}, `${selectedPlan.category} · ${selectedPlan.description}`),
          (overview.plans ?? []).length === 0 ? e('div', {className: 'ita-empty'}, '暂无方案。') : null,
        ),
        e(Card, {title: '从专项模板生成规则草稿'},
          e('p', {className: 'ita-hint'}, '模板不写死客户字段：请填写本项目中实际使用的列名。生成的是「待确认」草稿，确认后才能正式执行。'),
          e('div', {className: 'ita-row'},
            e(Field, {label: '模板'}, e(Select, {
              value: templateId, placeholder: '选择模板',
              options: templates.map((entry) => ({value: entry.id, label: `${entry.name}（${entry.scenario}）`})),
              onChange: (value) => { setTemplateId(value); setTemplateValues({}); },
            })),
            template === null ? null : e(Field, {label: '左侧数据源'}, e(Select, {value: templateSources.left, placeholder: '选择', options: sources.map((source) => ({value: source.id, label: source.name})), onChange: (left) => setTemplateSources({...templateSources, left})})),
            template === null ? null : e(Field, {label: '右侧数据源'}, e(Select, {value: templateSources.right, placeholder: '选择', options: sources.map((source) => ({value: source.id, label: source.name})), onChange: (right) => setTemplateSources({...templateSources, right})})),
          ),
          template === null ? null : e('div', null,
            e('p', {className: 'ita-hint'}, template.description),
            e('div', {className: 'ita-grid', style: {marginTop: 'var(--ita-space-1)'}},
              template.inputs.map((input) => e(Field, {key: input.key, label: input.label + (input.optional ? '（可选）' : '')},
                e(Input, {value: templateValues[input.key] ?? '', onChange: (value) => setTemplateValues({...templateValues, [input.key]: value})}),
              )),
            ),
            e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-4)'}},
              Btn({children: busy === 'template' ? e(Spinner) : '生成规则草稿', kind: 'primary', disabled: busy !== '' || templateSources.left === '', onClick: () => act('template', () => post('template.apply', {
                projectId: project.id, templateId, values: templateValues,
                leftSourceId: templateSources.left,
                rightSourceId: templateSources.right === '' ? undefined : templateSources.right,
                author: 'workbench',
              }))}),
            ),
            e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-3)'}},
              e(Input, {value: planName, placeholder: '方案名称', onChange: setPlanName}),
              Btn({children: '保存当前参数为方案', disabled: busy !== '' || planName.trim() === '', onClick: () => act('plan-save', async () => {
                await post('plan.save', {name: planName, templateId, values: templateValues});
                setPlanName('');
              })}),
            ),
          ),
        ),
        editing === null ? null : e(RuleEditor, {
          overview,
          initial: editing,
          onClose: () => setEditing(null),
          onSaved: async () => { await reload(); },
        }),
      );
    }

    /* ------------------------------------------------------------------ */
    /* Tab: tasks                                                          */
    /* ------------------------------------------------------------------ */

    function TasksTab({overview, reload, onOpenResults}) {
      const [busy, setBusy] = useState('');
      const [error, setError] = useState(null);
      const [packPath, setPackPath] = useState('');
      const project = overview.project;
      const runs = overview.runs ?? [];

      // Every action must clear the busy flag and surface failures; without this
      // helper the buttons below would throw on click and silently do nothing.
      const act = async (label, action) => {
        setBusy(label); setError(null);
        try { await action(); await reload(); return true; } catch (failure) { setError(failure); return false; } finally { setBusy(''); }
      };
      const running = runs.some((run) => run.status === 'running');

      useEffect(() => {
        if (!running) return undefined;
        const timer = window.setInterval(() => { reload(); }, 2500);
        return () => window.clearInterval(timer);
      }, [running, reload]);

      const groups = overview.groups ?? [];
      return e('div', null,
        e(ErrorLine, {error}),
        packPath === '' ? null : e('div', {className: 'ita-warn'}, `组合证据包：${packPath}`),
        groups.length === 0 ? null : e(Card, {title: '组合核对任务'},
          e('p', {className: 'ita-hint'}, '每条子规则独立执行并保留自己的状态与一致性记录；组合任务不承诺跨规则统一快照。'),
          e('div', {className: 'ita-list'},
            groups.slice(0, 10).map((group) => e('div', {className: 'ita-item', key: group.groupId},
              e('div', {className: 'ita-row', style: {justifyContent: 'space-between'}},
                e('strong', null, group.name),
                e('div', {className: 'ita-row'},
                  e(Badge, {tone: group.status === 'completed' ? 'ok' : group.status === 'failed' ? 'bad' : 'warn'}, group.status),
                  Btn({children: busy === `pack:${group.groupId}` ? e(Spinner) : '导出组合证据', disabled: busy !== '' || group.status === 'running', onClick: () => act(`pack:${group.groupId}`, async () => {
                    const pack = await post('evidence.export-group', {projectId: project.id, groupId: group.groupId});
                    setPackPath(pack.directory);
                  })}),
                  group.status === 'running' ? Btn({children: '取消', kind: 'danger', onClick: () => act(`cancel-group:${group.groupId}`, () => post('run.group-cancel', {projectId: project.id, groupId: group.groupId}))}) : null,
                ),
              ),
              e('div', {className: 'ita-hint'}, `${group.groupId} · ${group.finishedAt ?? group.createdAt}`),
              e('div', {className: 'ita-hint'}, `规则 ${group.stats?.rules ?? 0} · 异常事件 ${group.stats?.exceptionEvents ?? 0} · 已复核 ${group.stats?.reviewed ?? 0} / 待复核 ${group.stats?.pending ?? 0}`),
              group.stats?.uniqueRecords === null ? e('div', {className: 'ita-hint'}, group.stats?.uniqueNote) : null,
              e('div', {className: 'ita-scroll'},
                e('table', {className: 'ita-table'},
                  e('thead', null, e('tr', null, e('th', null, '子规则'), e('th', null, '状态'), e('th', null, '异常'), e('th', null, '一致性'), e('th', null, '操作'))),
                  e('tbody', null, (group.rules ?? []).map((child, index) => e('tr', {key: `${group.groupId}-${child.ruleId}-${index}`},
                    e('td', null, child.ruleId, child.ruleVersion === undefined ? null : e('span', {className: 'ita-hint'}, ` v${child.ruleVersion}`), child.reason === undefined ? null : e('div', {className: 'ita-warn'}, child.reason)),
                    e('td', null, statusLabel(overview.runLabels, child.status)),
                    e('td', null, String(child.exceptionCount ?? 0)),
                    e('td', null, child.readConsistency?.level ?? '—'),
                    e('td', null, child.runId === null || child.runId === undefined ? null : Btn({children: '查看结果', onClick: () => onOpenResults(child.runId)})),
                  ))),
                ),
              ),
            )),
          ),
        ),
        e(Card, {
          title: t('run.title'),
          actions: [Btn({children: t('common.refresh'), kind: 'ghost', onClick: () => reload()})],
        },
          runs.length === 0 ? e(Empty, null, t('run.empty')) : e('div', {className: 'ita-scroll'},
            e('table', {className: 'ita-table'},
              e('thead', null, e('tr', null,
                e('th', null, '任务'), e('th', null, t('run.rule')), e('th', null, t('run.status')),
                e('th', null, t('run.exceptions')), e('th', null, t('run.complete')), e('th', null, '操作'),
              )),
              e('tbody', null, runs.map((run) => e('tr', {key: run.runId},
                e('td', null, run.name, e('div', {className: 'ita-hint'}, `${run.runId} · ${run.startedAt}`)),
                e('td', null, `${run.ruleName} v${run.ruleVersion}`),
                e('td', null, e(Badge, {tone: statusTone(run.status)}, statusLabel(overview.runLabels, run.status))),
                e('td', null, String(run.exceptionCount ?? 0)),
                e('td', null, run.complete === true ? '完整' : run.complete === false ? '不完整' : '—'),
                e('td', null, e('div', {className: 'ita-row'},
                  Btn({children: '查看结果', onClick: () => onOpenResults(run.runId)}),
                  run.status === 'running' ? Btn({children: t('run.cancel'), kind: 'danger', disabled: busy !== '', onClick: async () => {
                    setBusy(run.runId); setError(null);
                    try { await post('run.cancel', {projectId: project.id, runId: run.runId}); await reload(); } catch (failure) { setError(failure); } finally { setBusy(''); }
                  }}) : null,
                )),
              ))),
            ),
          ),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* Tab: results                                                        */
    /* ------------------------------------------------------------------ */

    function ResultsTab({overview, initialRunId}) {
      const project = overview.project;
      const runs = (overview.runs ?? []).filter((run) => run.status !== 'running');
      const [runId, setRunId] = useState(initialRunId ?? runs[0]?.runId ?? '');
      const [run, setRun] = useState(null);
      const [error, setError] = useState(null);
      const [filters, setFilters] = useState({reviewStatus: '', kind: '', query: ''});
      const [page, setPage] = useState(null);
      const [cursor, setCursor] = useState(0);
      const [detail, setDetail] = useState(null);
      const [reviewer, setReviewer] = useState(() => readStore(REVIEWER_KEY, ''));
      const [reviewForm, setReviewForm] = useState({status: 'confirmed', note: ''});
      const [busy, setBusy] = useState('');

      useEffect(() => {
        if (runId === '') return undefined;
        let cancelled = false;
        setError(null);
        post('run.get', {projectId: project.id, runId})
          .then((value) => { if (!cancelled) setRun(value); })
          .catch((failure) => { if (!cancelled) setError(failure); });
        return () => { cancelled = true; };
      }, [runId]);

      const loadPage = useCallback(async (nextCursor) => {
        if (runId === '') return;
        setError(null);
        try {
          const result = await post('run.exceptions', {
            projectId: project.id, runId, cursor: nextCursor,
            pageSize: 50,
            reviewStatus: filters.reviewStatus || undefined,
            kind: filters.kind || undefined,
            query: filters.query || undefined,
          });
          setPage(result);
          setCursor(nextCursor);
        } catch (failure) {
          setError(failure);
        }
      }, [runId, filters]);

      useEffect(() => { loadPage(0); }, [loadPage]);

      const submitReview = async () => {
        if (detail === null) return;
        if (String(reviewer).trim() === '') { setError(new Error('复核人不能为空。')); return; }
        setBusy('review'); setError(null);
        try {
          writeStore(REVIEWER_KEY, reviewer);
          await post('run.review', {projectId: project.id, runId, exceptionId: detail.exceptionId, status: reviewForm.status, note: reviewForm.note, by: reviewer});
          setDetail(null);
          await loadPage(cursor);
          const refreshed = await post('run.get', {projectId: project.id, runId});
          setRun(refreshed);
        } catch (failure) { setError(failure); } finally { setBusy(''); }
      };

      if (runs.length === 0) return e(Empty, null, '还没有可查看的核对任务。');

      return e('div', null,
        e(ErrorLine, {error}),
        e(Card, {title: t('result.title'), actions: [
          e(Field, {label: t('result.pickRun')}, e(Select, {value: runId, onChange: (value) => { setRunId(value); setCursor(0); }, options: runs.map((entry) => ({value: entry.runId, label: `${entry.name} · ${entry.runId}`}))})),
        ]},
          run === null ? e(Empty, null, t('common.loading')) : e('div', null,
            run.complete === false ? e('p', {className: 'ita-warn'}, t('result.incomplete')) : null,
            run.status === 'failed' ? e('p', {className: 'ita-err'}, `${t('run.error')}：${run.failure?.message ?? ''}`) : null,
            e('dl', {className: 'ita-kv'},
              e('dt', null, t('run.status')), e('dd', null, e(Badge, {tone: statusTone(run.status)}, statusLabel(overview.runLabels, run.status))),
              e('dt', null, t('run.rule')), e('dd', null, `${run.ruleName}（${run.ruleId} v${run.ruleVersion}）`),
              e('dt', null, '开始 / 结束'), e('dd', null, `${run.startedAt} → ${run.finishedAt ?? '—'}（${run.durationMs ?? '—'} ms）`),
              e('dt', null, t('run.exceptions')), e('dd', null, String(run.exceptionCount ?? 0)),
              e('dt', null, '复核状态'), e('dd', null, Object.entries(run.reviewed ?? {}).map(([key, value]) => `${overview.reviewLabels?.[key] ?? key} ${value}`).join('　')),
              e('dt', null, '内容哈希'), e('dd', null, e('code', null, run.contentHash ?? '—')),
              (run.warnings ?? []).length === 0 ? null : e('dt', null, '提示'),
              (run.warnings ?? []).length === 0 ? null : e('dd', null, (run.warnings ?? []).map((warning, index) => e('div', {className: 'ita-warn', key: index}, warning))),
            ),
            e('div', {style: {marginTop: 'var(--ita-space-4)'}},
              e('div', {className: 'ita-label'}, t('result.coverage')),
              e('div', {className: 'ita-grid2'},
                ['left', 'right'].map((side) => {
                  const coverage = run.coverage?.[side];
                  if (coverage === undefined || coverage === null) return null;
                  return e('div', {className: 'ita-item', key: side},
                    e('div', {className: 'ita-row', style: {justifyContent: 'space-between'}},
                      e('strong', null, `${side === 'left' ? '左侧' : '右侧'} · ${coverage.sourceName}`),
                      coverage.truncated ? e(Badge, {tone: 'bad'}, '已截断') : e(Badge, {tone: 'ok'}, '完整'),
                    ),
                    e('div', {className: 'ita-hint'}, `行数 ${coverage.rows} · 列数 ${coverage.columns} · 观测时间 ${coverage.observedAt} · 解析异常 ${coverage.parseIssues}`),
                    (coverage.statements ?? []).length === 0 ? null : e('details', null,
                      e('summary', {className: 'ita-hint'}, t('result.sql')),
                      e('pre', {className: 'ita-pre'}, coverage.statements.join(';\n\n')),
                    ),
                  );
                }),
              ),
            ),
          ),
        ),
        e(Card, {title: t('result.exceptions')},
          e('div', {className: 'ita-grid'},
            e(Field, {label: '复核状态'}, e(Select, {
              value: filters.reviewStatus, placeholder: '全部',
              options: [['pending', '待复核'], ['confirmed', '已确认'], ['excluded', '已排除'], ['insufficient', '证据不足']].map(([value, label]) => ({value, label})),
              onChange: (reviewStatus) => setFilters({...filters, reviewStatus}),
            })),
            e(Field, {label: '类型'}, e(Input, {value: filters.kind, onChange: (kind) => setFilters({...filters, kind})})),
            e(Field, {label: '搜索'}, e(Input, {value: filters.query, onChange: (query) => setFilters({...filters, query})})),
          ),
          e('div', {className: 'ita-actionbar'},
            e('div', {className: 'ita-actionbar-group'}, Btn({children: '查询', kind: 'primary', onClick: () => loadPage(0)})),
            e('span', {className: 'ita-status'}, page === null ? '尚未查询' : `共 ${page.total} 条`),
          ),
          page === null ? e(Empty, null, t('common.loading')) : e('div', null,
            e('p', {className: 'ita-hint'}, `共 ${page.total} 条，当前第 ${Math.floor(cursor / 50) + 1} 页。`),
            page.total === 0 ? e(Empty, null, t('result.noException')) : e('div', {className: 'ita-scroll'},
              e('table', {className: 'ita-table'},
                e('thead', null, e('tr', null,
                  e('th', null, '#'), e('th', null, '类型'), e('th', null, '说明'), e('th', null, '主键'),
                  e('th', null, '行号'), e('th', null, '复核'), e('th', null, ''),
                )),
                e('tbody', null, page.items.map((exception) => e('tr', {key: exception.exceptionId},
                  e('td', null, String(exception.sequence)),
                  e('td', null, exception.kind),
                  e('td', null, exception.message),
                  e('td', null, Object.entries(exception.keys ?? {}).map(([key, value]) => `${key}=${value ?? '∅'}`).join('; ')),
                  e('td', null, `L${(exception.leftRowNumbers ?? []).join(',') || '—'} / R${(exception.rightRowNumbers ?? []).join(',') || '—'}`),
                  e('td', null, e(Badge, {tone: exception.review?.status === 'confirmed' ? 'ok' : exception.review?.status === 'excluded' ? 'bad' : 'warn'}, overview.reviewLabels?.[exception.review?.status ?? 'pending'] ?? exception.review?.status)),
                  e('td', null, Btn({children: t('result.detail'), kind: 'ghost', onClick: () => { setDetail(exception); setReviewForm({status: exception.review?.status ?? 'confirmed', note: exception.review?.note ?? ''}); }})),
                ))),
              ),
            ),
            e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-3)'}},
              Btn({children: '上一页', disabled: cursor === 0, onClick: () => loadPage(Math.max(0, cursor - 50))}),
              Btn({children: '下一页', disabled: page.nextCursor === null, onClick: () => loadPage(page.nextCursor)}),
            ),
          ),
        ),
        detail === null ? null : e(Modal, {title: `异常 ${detail.exceptionId}`, onClose: () => setDetail(null)},
          e('dl', {className: 'ita-kv'},
            e('dt', null, '类型'), e('dd', null, detail.kind),
            e('dt', null, '说明'), e('dd', null, detail.message),
            e('dt', null, '主键'), e('dd', null, Object.entries(detail.keys ?? {}).map(([key, value]) => `${key}=${value ?? '∅'}`).join('; ') || '—'),
            e('dt', null, '左侧行号'), e('dd', null, (detail.leftRowNumbers ?? []).join(',') || '—'),
            e('dt', null, '右侧行号'), e('dd', null, (detail.rightRowNumbers ?? []).join(',') || '—'),
            e('dt', null, '值对比'), e('dd', null, Object.entries(detail.values ?? {}).map(([key, pair]) => `${key}：左 ${pair.left ?? '∅'} / 右 ${pair.right ?? '∅'}`).join('；') || '—'),
            e('dt', null, '复核历史'), e('dd', null, (detail.review?.history ?? []).map((entry) => `${entry.at} ${entry.by} → ${entry.status}${entry.note ? `（${entry.note}）` : ''}`).join('；') || '—'),
          ),
          e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-4)'}},
            e(Field, {label: t('result.reviewer')}, e(Input, {value: reviewer, onChange: setReviewer})),
            e(Field, {label: t('result.review')}, e(Select, {
              value: reviewForm.status,
              options: [['confirmed', '已确认'], ['excluded', '已排除'], ['insufficient', '证据不足'], ['pending', '退回待复核']].map(([value, label]) => ({value, label})),
              onChange: (status) => setReviewForm({...reviewForm, status}),
            })),
            e(Field, {label: t('result.note'), wide: true}, e(Input, {value: reviewForm.note, onChange: (note) => setReviewForm({...reviewForm, note})})),
          ),
          e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-4)'}},
            Btn({children: busy === 'review' ? e(Spinner) : t('result.mark'), kind: 'primary', disabled: busy !== '', onClick: submitReview}),
          ),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* Tab: evidence                                                       */
    /* ------------------------------------------------------------------ */

    function EvidenceTab({overview}) {
      const project = overview.project;
      const runs = (overview.runs ?? []).filter((run) => run.status !== 'running');
      const [runId, setRunId] = useState(runs[0]?.runId ?? '');
      const [result, setResult] = useState(null);
      const [error, setError] = useState(null);
      const [busy, setBusy] = useState('');

      const act = async (label, action) => {
        setBusy(label); setError(null);
        try { setResult({kind: label, payload: await action()}); } catch (failure) { setError(failure); } finally { setBusy(''); }
      };

      if (runs.length === 0) return e(Empty, null, '还没有可导出的核对任务。');

      return e('div', null,
        e(ErrorLine, {error}),
        e(Card, {title: t('evidence.title'), actions: [
          e(Field, {label: '任务'}, e(Select, {value: runId, onChange: setRunId, options: runs.map((run) => ({value: run.runId, label: `${run.name} · ${run.runId}`}))})),
        ]},
          e('p', {className: 'ita-hint'}, t('evidence.note')),
          e('div', {className: 'ita-row', style: {marginTop: 'var(--ita-space-4)'}},
            Btn({children: busy === 'evidence' ? e(Spinner) : t('evidence.export'), kind: 'primary', disabled: busy !== '' || runId === '', onClick: () => act('evidence', () => post('evidence.export', {projectId: project.id, runId}))}),
            Btn({children: busy === 'xlsx' ? e(Spinner) : '导出 XLSX', disabled: busy !== '' || runId === '', onClick: () => act('xlsx', () => post('report.export', {projectId: project.id, runId, format: 'xlsx'}))}),
            Btn({children: busy === 'csv' ? e(Spinner) : '导出 CSV', disabled: busy !== '' || runId === '', onClick: () => act('csv', () => post('report.export', {projectId: project.id, runId, format: 'csv'}))}),
            Btn({children: busy === 'html' ? e(Spinner) : '导出 HTML', disabled: busy !== '' || runId === '', onClick: () => act('html', () => post('report.export', {projectId: project.id, runId, format: 'html'}))}),
            Btn({children: busy === 'markdown' ? e(Spinner) : '导出 Markdown', disabled: busy !== '' || runId === '', onClick: () => act('markdown', () => post('report.export', {projectId: project.id, runId, format: 'markdown'}))}),
          ),
        ),
        result === null ? null : e(Card, {title: t('evidence.lastExport')},
          result.kind === 'evidence'
            ? e('div', null,
                e('p', null, `证据包目录：${result.payload.directory}`),
                e('p', {className: 'ita-hint'}, result.payload.verified ? t('evidence.verified') : '哈希校验未通过！'),
                e('ul', null, (result.payload.files ?? []).map((file) => e('li', {key: file.path}, `${file.path}（${file.bytes} 字节）`))),
              )
            : e('div', null,
                e('p', null, `输出文件：${result.payload.path}`),
                e('p', {className: 'ita-hint'}, `${result.payload.bytes} 字节`),
              ),
        ),
      );
    }

    /* ------------------------------------------------------------------ */
    /* Page                                                                */
    /* ------------------------------------------------------------------ */

    function ProjectBar({overview, projectId, onProjectChange, reload, refresh, notice, resultTotal, bridge}) {
      const project = overview.project;
      const [editing, setEditing] = useState(null);
      const [busy, setBusy] = useState('');
      const [error, setError] = useState(null);
      useEffect(() => { setError(null); }, [projectId]);
      const openEditor = (next) => { setError(null); setEditing(next); };
      const closeEditor = () => { setError(null); setEditing(null); };
      const act = async (label, action) => {
        setBusy(label); setError(null);
        try { await action(); await reload(); return true; } catch (failure) { setError(failure); return false; } finally { setBusy(''); }
      };
      const counts = project === null
        ? ''
        : `${(overview.sources ?? []).length} 个数据源 · 结果 ${resultTotal ?? (overview.assistant?.results ?? []).length} 个`;
      return e('div', null,
        editing === null ? e(ErrorWithAsk, {error, project, bridge}) : null,
        e('div', {className: 'ita-projects'},
          e('span', {className: 'ita-projects-label'}, '项目'),
          e('div', {className: 'ita-projects-select'},
            e(Select, {
              value: projectId ?? '', placeholder: (overview.projects ?? []).length === 0 ? '还没有项目' : '选择项目',
              options: (overview.projects ?? []).map((entry) => ({value: entry.id, label: entry.name})),
              onChange: (value) => onProjectChange(value),
            }),
          ),
          notice === null ? null : e('span', {className: 'ita-chip'}, notice),
          counts === '' ? null : e('span', {className: 'ita-projects-meta'}, counts),
          e('div', {className: 'ita-projects-actions'},
            Btn({children: t('project.new'), kind: 'primary', onClick: () => openEditor({mode: 'create', name: '', description: ''})}),
            project === null ? null : Btn({children: t('project.rename'), onClick: () => openEditor({mode: 'rename', name: project.name, description: project.description ?? ''})}),
            project === null ? null : Btn({children: '删除项目', kind: 'danger', onClick: async () => {
              if (!window.confirm(tf('deleteProject', {name: project.name}))) return;
              // The route requires confirm:true; only leave the project after
              // the delete actually succeeded.
              const deleted = await act('delete', () => post('project.delete', {projectId: project.id, confirm: true}));
              if (deleted) onProjectChange(null);
            }}),
            project === null ? null : Btn({children: t('common.refresh'), kind: 'ghost', onClick: () => reload()}),
          ),
        ),
        editing === null ? null : e(Modal, {title: editing.mode === 'create' ? t('project.new') : t('project.rename'), size: 'sm', onClose: closeEditor},
          e(ErrorWithAsk, {error, project, bridge}),
          e('div', {className: 'ita-form'},
            e(Field, {label: t('project.name'), required: true, hint: '用于区分不同的数据库分析项目'}, e(Input, {value: editing.name, placeholder: '例如：2026 年备份分析', onChange: (name) => setEditing({...editing, name})})),
            e(Field, {label: t('project.desc'), hint: '可选，写一句项目说明'}, e(Input, {value: editing.description, placeholder: '例如：只读连接 app_db，分析备份失败', onChange: (description) => setEditing({...editing, description})})),
          ),
          e('div', {className: 'ita-modal-foot'},
            editing.mode === 'create' || project === null ? e('span') : Btn({children: t('common.delete'), kind: 'danger', disabled: busy !== '', onClick: async () => {
              if (!window.confirm(tf('deleteProjectWithHint', {name: project.name, hint: t('project.deleteHint')}))) return;
              const deleted = await act('delete', () => post('project.delete', {projectId: project.id, confirm: true}));
              if (deleted) { onProjectChange(null); closeEditor(); }
            }}),
            e('div', {className: 'ita-row'},
              Btn({children: t('common.cancel'), onClick: closeEditor}),
              Btn({children: busy === 'save' ? e(Spinner) : t('common.save'), kind: 'primary', disabled: busy !== '', onClick: async () => {
                if (editing.mode === 'create') {
                  setBusy('save'); setError(null);
                  try {
                    const created = await post('project.create', {name: editing.name, description: editing.description});
                    closeEditor();
                    // Switch immediately; the Page loader reacts to projectId and
                    // fetches the new project. Do not reload the old project here.
                    onProjectChange(created.id);
                  } catch (failure) {
                    setError(failure);
                  } finally {
                    setBusy('');
                  }
                  return;
                }
                await act('save', async () => {
                  await post('project.update', {projectId: project.id, name: editing.name, description: editing.description});
                  closeEditor();
                });
              }}),
            ),
          ),
        ),
      );
    }

    /**
     * Invisible binder for session-scoped slots: whenever the user picks a
     * project in the workbench, the session that hosts this component is bound
     * to the event. Binding is a no-op for sessions without analysis tools, so keeping
     * the binder automatic is safe instead of asking the user to click a button.
     *
     * @param {{sessionId?: string}} props session-scoped slot props.
     * @returns {null} renders nothing.
     */
    function AutoBinder(props) {
      const sessionId = typeof props?.sessionId === 'string' ? props.sessionId : '';
      const [projectId, setProjectId] = useState(() => readStore(STORE_KEY, ''));
      useEffect(() => {
        if (typeof window.addEventListener !== 'function') return undefined;
        const onProject = (event) => setProjectId(typeof event?.detail === 'string' ? event.detail : '');
        window.addEventListener(PROJECT_EVENT, onProject);
        return () => window.removeEventListener(PROJECT_EVENT, onProject);
      }, []);
      const bound = useRef('');
      useEffect(() => {
        if (sessionId === '' || typeof projectId !== 'string' || projectId === '') return;
        const key = `${sessionId}::${projectId}`;
        if (bound.current === key) return;
        bound.current = key;
        post('project.bind', {projectId, sessionId}).catch(() => {
          // A failed auto-bind is recoverable: the workbench still shows the
          // session id and the tool error explains how to bind manually.
          bound.current = '';
        });
      }, [sessionId, projectId]);
      return null;
    }

    /** Structured request fields persisted per project. */
    const EMPTY_REQUEST = Object.freeze({goal: '', leftSourceId: '', rightSourceId: '', keyMapping: '', concerns: [], note: ''});

    /** Anomaly classes offered as one-tap choices when describing the request. */
    const CONCERN_OPTIONS = Object.freeze([
      ['missing', '缺失记录'],
      ['duplicate', '重复记录'],
      ['field', '字段不一致'],
      ['required', '关键字段为空'],
      ['total', '总量/金额'],
      ['time', '时间/超期'],
      ['referential', '关联完整性'],
    ]);

    /**
     * Compose the message an user's filled form turns into.
     *
     * Only non-empty sections are written, so the session receives exactly what
     * the user stated instead of a wall of placeholders.
     *
     * @param {object} overview workbench overview.
     * @param {object} request form values.
     * @returns {string} prompt text.
     */
    function composeRequest(overview, request) {
      const project = overview.project;
      const sources = overview.sources ?? [];
      const describe = (id) => {
        const source = sources.find((entry) => entry.id === id);
        if (source === undefined) return '';
        const kind = source.kind === 'file' ? '文件' : (source.dialect ?? '数据库');
        const rows = typeof source.rowCount === 'number' ? `，${source.rowCount} 行` : '';
        return `${source.name}（${kind}${rows}）`;
      };
      const concerns = (request.concerns ?? [])
        .map((key) => (CONCERN_OPTIONS.find(([value]) => value === key) ?? [key, key])[1]);
      const lines = [
        '【分析项目】' + (project === null ? '' : project.name),
        '',
        '【核对需求】',
        String(request.goal ?? '').trim(),
      ];
      const left = describe(request.leftSourceId);
      const right = describe(request.rightSourceId);
      if (left !== '' || right !== '') {
        lines.push('', '【涉及数据源】');
        if (left !== '') lines.push(`- 左侧：${left}`);
        if (right !== '') lines.push(`- 右侧：${right}`);
      }
      if (String(request.keyMapping ?? '').trim() !== '') {
        lines.push('', '【关联主键】' + String(request.keyMapping).trim());
      }
      if (concerns.length > 0) lines.push('', '【关注异常】' + concerns.join('、'));
      if (String(request.note ?? '').trim() !== '') {
        lines.push('', '【补充说明】' + String(request.note).trim());
      }
      lines.push(
        '',
        '请先用 db-info / db-schema-inspect 确认数据源与字段，再给出核对规则与受控 SQL 预览；我确认规则之后再执行核对。',
      );
      return lines.join('\n');
    }

    /**
     * Create (or reuse) this project's analysis session, bind the session, send the text,
     * and navigate to the conversation.
     *
     * @param {{bridge: object, project: object, text: string}} request send request.
     * @returns {Promise<string>} the session id.
     */
    async function sendToAssistantSession({bridge, project, text}) {
      const sessionsService = bridge?.sessions;
      const remoteSession = bridge?.remoteSession;
      if (sessionsService === undefined || sessionsService === null || typeof sessionsService.create !== 'function') {
        throw new Error('会话服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。');
      }
      if (remoteSession === undefined || remoteSession === null || typeof remoteSession.prompt !== 'function') {
        throw new Error('会话发送服务不可用，请刷新页面后重试；若仍失败，请重启 DSH。');
      }
      const previous = readStore(SESSION_KEY(project.id), '');
      const sessionId = await sessionsService.create({
        agentPreset: 'ai-database-assistant',
        ...(typeof previous === 'string' && previous !== '' ? {sessionId: previous} : {}),
      });
      writeStore(SESSION_KEY(project.id), sessionId);
      await post('project.bind', {projectId: project.id, sessionId});
      const requestId = `ai-database-assistant-${typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;
      const outcome = await remoteSession.prompt({
        requestId,
        sessionId,
        mode: 'queue',
        content: [{type: 'text', text}],
        clientTimeZone: timeZone(),
      });
      if (outcome?.ok !== true) throw new Error(outcome?.error?.message ?? '会话拒绝接收本次请求。');
      try {
        bridge?.uiWorkspace?.openSession?.(sessionId);
      } catch {
        bridge?.layout?.selectPanel?.('conversation');
      }
      return sessionId;
    }

    /**
     * Guided request form: several fields instead of one free-form box.
     *
     * @param {{overview: object, bridge?: object, reload?: Function}} props component props.
     * @returns {object} rendered card.
     */
    function AskForm({overview, bridge, reload}) {
      const project = overview.project;
      const storageKey = DRAFT_KEY(project.id);
      const [form, setForm] = useState(() => ({...EMPTY_REQUEST, ...readStore(storageKey, {})}));
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState(null);
      const [info, setInfo] = useState(null);
      const sources = overview.sources ?? [];

      const update = (patch) => setForm((current) => ({...current, ...patch}));
      const toggleConcern = (key) => setForm((current) => {
        const concerns = current.concerns ?? [];
        return {...current, concerns: concerns.includes(key) ? concerns.filter((entry) => entry !== key) : [...concerns, key]};
      });

      const send = async () => {
        if (busy) return;
        if (String(form.goal ?? '').trim() === '') {
          setError(new Error('请先填写「本次核对需求」。'));
          return;
        }
        setBusy(true);
        setError(null);
        setInfo(null);
        writeStore(storageKey, form);
        try {
          const text = composeRequest(overview, form);
          const sessionId = await sendToAssistantSession({bridge, project, text});
          setInfo(`已发送到会话 ${sessionId}，正在切换过去。`);
          await reload?.();
        } catch (failure) {
          setError(failure);
        } finally {
          setBusy(false);
        }
      };

      return e('section', {className: 'ita-group'},
        e('div', {className: 'ita-group-head'},
          e('span', {className: 'ita-group-index', 'aria-hidden': true}, '01'),
          e('h2', {className: 'ita-group-title'}, '向分析会话提问'),
        ),
        e('p', {className: 'ita-hint'}, '填好下面几项后点「发送到分析会话」：插件会自动用「AI 数据库助手」建会话、绑定当前项目，并把你的需求发过去。'),
        e(ErrorLine, {error}),
        e('div', {className: 'ita-grid'},
          e(Field, {label: '本次核对需求', required: true, wide: true},
            e('textarea', {
              className: 'ita-textarea',
              value: form.goal,
              placeholder: '例如：核对人事系统离职名单与 AD 账号，找出离职后仍然启用的账号',
              style: {minHeight: 'var(--ita-preview-min)'},
              onChange: (event) => update({goal: event.target.value}),
            }),
          ),
          e(Field, {label: '左侧数据源', hint: '可留空'},
            e(Select, {
              value: form.leftSourceId, placeholder: '不指定',
              options: sources.map((source) => ({value: source.id, label: source.name})),
              onChange: (leftSourceId) => update({leftSourceId}),
            }),
          ),
          e(Field, {label: '右侧数据源', hint: '可留空'},
            e(Select, {
              value: form.rightSourceId, placeholder: '不指定',
              options: sources.map((source) => ({value: source.id, label: source.name})),
              onChange: (rightSourceId) => update({rightSourceId}),
            }),
          ),
          e(Field, {label: '关联主键', hint: '例如 工号 ↔ user_id；多个用逗号分隔'},
            e(Input, {value: form.keyMapping, placeholder: '工号 ↔ user_id', onChange: (keyMapping) => update({keyMapping})}),
          ),
          e(Field, {label: '补充说明', hint: '例如 只看 2026 年数据；金额允许 0.01 误差'},
            e(Input, {value: form.note, placeholder: '可留空', onChange: (note) => update({note})}),
          ),
        ),
        e('div', {className: 'ita-field ita-field--wide'},
          e('span', {className: 'ita-label'}, '关注异常'),
          e('div', {className: 'ita-check-grid'},
            CONCERN_OPTIONS.map(([key, label]) => e('label', {key, className: 'ita-check-row'},
              e('input', {
                type: 'checkbox',
                className: 'ita-checkbox',
                checked: (form.concerns ?? []).includes(key),
                onChange: () => toggleConcern(key),
              }),
              e('span', {className: 'ita-check-text'}, label),
            )),
          ),
        ),
        e('div', {className: 'ita-actionbar'},
          e('div', {className: 'ita-actionbar-group'},
            Btn({children: busy ? e(Spinner) : '发送到分析会话', kind: 'primary', disabled: busy, onClick: send}),
            Btn({children: '清空', kind: 'ghost', disabled: busy, onClick: () => { setForm({...EMPTY_REQUEST}); writeStore(storageKey, EMPTY_REQUEST); setInfo(null); setError(null); }}),
          ),
          e('span', {className: 'ita-status'}, info === null ? '发送后会自动切换到该会话；核对结果仍由确定性引擎产生' : info),
        ),
      );
    }

    const DB_DIALECT_OPTIONS = Object.freeze([
      {value: 'mysql', label: 'MySQL'},
      {value: 'postgres', label: 'PostgreSQL'},
      {value: 'sqlserver', label: 'SQL Server'},
      {value: 'oracle', label: 'Oracle'},
      {value: 'sqlite', label: 'SQLite'},
    ]);

    const DB_DIALECT_IDS = Object.freeze(['mysql', 'postgres', 'sqlserver', 'oracle', 'sqlite']);
    const DB_SECTION_ORDER = Object.freeze(['basic', 'driver', 'tls', 'ssh', 'advanced']);
    const DB_DEFAULT_OPEN_SECTIONS = Object.freeze({basic: true, driver: false, tls: false, ssh: false, advanced: false});
    const DB_ORACLE_CONNECT_TYPES = Object.freeze(['service', 'sid', 'tns', 'descriptor']);
    const DB_CUSTOM_PARAM_KEYS = Object.freeze({
      mysql: Object.freeze(['timezone', 'appName']),
      postgres: Object.freeze(['application_name']),
      sqlserver: Object.freeze(['appName']),
    });
    const DB_SECTION_TITLES = Object.freeze({
      basic: '基础连接信息',
      driver: '驱动与连接协议',
      tls: 'SSL/TLS 连接安全',
      ssh: 'SSH 隧道',
      advanced: '更多高级设置',
    });
    const DB_FAILURE_CATEGORY_LABELS = Object.freeze({
      'dns': 'DNS 解析',
      'tcp': 'TCP 连接',
      'ssh-auth': 'SSH 认证',
      'ssh-host-key': 'SSH 主机指纹',
      'tls-cert': 'TLS 证书',
      'tls-hostname': 'TLS 主机名',
      'tls-timeout': '超时',
      'auth': '数据库认证',
      'database': '数据库不存在',
      'permission': '权限',
      'client': '客户端未安装',
      'driver': '驱动不兼容',
      'version': '版本不兼容',
      'timeout': '超时',
      'query-timeout': '超时',
      'other': '其他',
    });
    const DB_CHECK_STATUS_LABELS = Object.freeze({pass: '通过', fail: '失败', skip: '跳过', unknown: '未确认'});
    const DB_ALL_FIELD_IDS = Object.freeze([
      'dialect', 'name', 'file', 'host', 'port', 'database', 'user', 'password', 'rememberPassword',
      'oracleConnectType', 'oracleService', 'oracleSid', 'oracleTnsAlias', 'oracleDescriptor',
      'driverMode', 'driverStatus', 'command', 'oracleTlsMode', 'oracleTcpsPort',
      'tlsMode', 'tlsServerName', 'tlsCaPath', 'tlsCertPath', 'tlsKeyPath', 'tlsKeyPassphrase', 'tlsKeyPassphraseRef', 'trustServerCertificate',
      'oracleWalletPath', 'oracleServerDn',
      'sshTunnel', 'sshHost', 'sshPort', 'sshUser', 'sshAuthMode', 'sshPassword', 'sshPrivateKeyPath', 'sshPassphrase',
      'sshHostFingerprint', 'sshRemoteHost', 'sshRemotePort', 'sshConnectTimeoutMs',
      'connectTimeoutMs', 'queryTimeoutMs', 'schema', 'customParams', 'passwordRef', 'oracleConfigDir',
      'sqlserverInstance', 'sqlserverAuthMode',
    ]);

    const DB_FORM_DEFAULTS = Object.freeze({
      mysql: {
        port: '3306', label: 'MySQL', database: '数据库',
        cli: 'mysql', cliLabel: 'MySQL 客户端路径（mysql）', cliPlaceholder: '本机 mysql 客户端可执行文件的绝对路径',
        nativeLabel: '内置驱动 mysql2',
      },
      postgres: {
        port: '5432', label: 'PostgreSQL', database: '数据库',
        cli: 'psql', cliLabel: 'PostgreSQL 客户端路径（psql）', cliPlaceholder: '本机 psql 可执行文件的绝对路径',
        nativeLabel: '内置驱动 pg',
      },
      sqlserver: {
        port: '1433', label: 'SQL Server', database: '数据库',
        cli: 'sqlcmd', cliLabel: 'SQL Server 客户端路径（sqlcmd）', cliPlaceholder: '本机 sqlcmd 可执行文件的绝对路径',
        nativeLabel: '内置驱动 SQL Server（tedious）',
      },
      oracle: {
        port: '1521', label: 'Oracle', database: '服务名',
        cli: 'sqlplus', cliLabel: 'SQL*Plus 路径（sqlplus）', cliPlaceholder: '本机 sqlplus 可执行文件的绝对路径',
        nativeLabel: '内置驱动 Oracle Thin',
        // Phase 12: Thin is the default for new Oracle connections when the
        // runtime really provides it; the CLI path stays a first-class choice.
        nativeHint: '无需安装 SQL*Plus 或 Oracle Instant Client，适用于兼容的 Oracle 版本；Oracle 11g/11.2 不兼容。',
        cliHint: '适用于 Oracle 11g 等旧版数据库，需要本机已安装 SQL*Plus。',
      },
      sqlite: {
        port: '', label: 'SQLite', database: '数据库文件路径',
        cli: 'sqlite3', cliLabel: 'SQLite 客户端路径（sqlite3）', cliPlaceholder: '本机 sqlite3 可执行文件的绝对路径',
        nativeLabel: '内置驱动 node:sqlite',
      },
    });

    /** Normalise a stored/user dialect to a supported id. */
    function normalizeDbDialect(dialect) {
      return DB_DIALECT_IDS.includes(dialect) ? dialect : 'mysql';
    }

    /** Trim any value into a string; never returns undefined. */
    function dbText(value) {
      if (value === undefined || value === null) return '';
      return String(value).trim();
    }

    /** Absolute-path heuristic used for local file/directory fields. */
    function dbIsAbsolutePath(value) {
      const text = dbText(value);
      if (text === '') return false;
      return text.startsWith('/') || /^[A-Za-z]:[\\/]/.test(text) || text.startsWith('\\\\');
    }

    /** Parse a port-ish value; '' means "not specified". */
    function dbPortNumber(value) {
      const text = dbText(value);
      if (text === '') return undefined;
      if (!/^\d+$/.test(text)) return Number.NaN;
      const number = Number(text);
      return Number.isInteger(number) ? number : Number.NaN;
    }

    /** Parse a bounded integer field; '' means "use the default". */
    function dbIntegerField(value, min, max) {
      const text = dbText(value);
      if (text === '') return {empty: true, valid: true};
      if (!/^\d+$/.test(text)) return {empty: false, valid: false};
      const number = Number(text);
      return {empty: false, valid: Number.isInteger(number) && number >= min && number <= max, value: number};
    }

    /** Value for a persisted integer option; '' clears the stored value. */
    function dbIntegerPayload(value) {
      const text = dbText(value);
      return text === '' ? '' : Number(text);
    }

    /**
     * Product default for a new connection. Oracle stays CLI until real-database
     * release acceptance; historic sources never use this helper.
     *
     * @param {string} dialect dialect.
     * @param {object} capabilities driverCapabilities from the Host.
     * @returns {'cli'|'native'} default.
     */
    function newConnectionDriverMode(dialect, capabilities) {
      if (dialect === 'sqlserver') return 'native';
      if (dialect === 'sqlite') return capabilities?.sqlite?.native?.available === true ? 'native' : 'cli';
      if (dialect === 'mysql') return capabilities?.mysql?.native?.authorized === true && capabilities.mysql.native.available === true ? 'native' : 'cli';
      if (dialect === 'postgres') return capabilities?.postgres?.native?.authorized === true && capabilities.postgres.native.available === true ? 'native' : 'cli';
      if (dialect === 'oracle') return capabilities?.oracle?.native?.authorized === true && capabilities.oracle.native.available === true ? 'native' : 'cli';
      return 'cli';
    }

    /** Convert validation entries into a field-id → first message map. */
    function dbErrorMap(errors) {
      const map = {};
      for (const entry of errors) {
        if (entry !== null && typeof entry === 'object' && typeof entry.field === 'string' && map[entry.field] === undefined) {
          map[entry.field] = typeof entry.message === 'string' ? entry.message : '请检查该字段。';
        }
      }
      return map;
    }

    /** Section ids that must open because they own a validation error. */
    function dbOpenSectionsFor(errors) {
      const open = {};
      for (const entry of errors) {
        if (entry !== null && typeof entry === 'object' && typeof entry.section === 'string') open[entry.section] = true;
      }
      return open;
    }

    /** Join one directory listing entry onto its parent path. */
    function joinDbPath(base, name) {
      const parent = typeof base === 'string' ? base : '';
      const child = typeof name === 'string' ? name : '';
      if (parent === '') return child;
      if (child === '') return parent;
      const separator = parent.includes('\\') && !parent.includes('/') ? '\\' : '/';
      return /[\\/]$/.test(parent) ? `${parent}${child}` : `${parent}${separator}${child}`;
    }

    /**
     * Normalise the Host directory listing into `{path, entries:[{name,path,type}]}`.
     *
     * The client service has used more than one entry shape across DSH
     * releases (plain `{name,path,type}`, `{name,isDirectory,isFile}`, and a
     * Node Dirent). Accept all of them without trusting any field as a path
     * unless it is a string.
     */
    function normaliseDbListing(result, requested) {
      const entries = Array.isArray(result)
        ? result
        : (result !== null && typeof result === 'object' && Array.isArray(result.entries) ? result.entries : []);
      const path = result !== null && typeof result === 'object' && typeof result.path === 'string'
        ? result.path
        : (typeof requested === 'string' ? requested : '');
      const normalised = [];
      for (const entry of entries) {
        if (entry === null || typeof entry !== 'object') continue;
        const name = typeof entry.name === 'string' ? entry.name : '';
        if (name === '' || name === '.' || name === '..') continue;
        const directory = entry.type === 'dir' || entry.type === 'directory'
          || entry.isDirectory === true
          || (typeof entry.isDirectory === 'function' && entry.isDirectory() === true);
        const entryPath = typeof entry.path === 'string' && entry.path !== '' ? entry.path : joinDbPath(path, name);
        normalised.push({name, path: entryPath, type: directory ? 'dir' : 'file'});
      }
      normalised.sort((left, right) => (left.type === right.type ? left.name.localeCompare(right.name) : left.type === 'dir' ? -1 : 1));
      return {path, entries: normalised};
    }

    function blankDatabaseForm(dialect = 'mysql', capabilities = undefined) {
      const normalised = normalizeDbDialect(dialect);
      const info = DB_FORM_DEFAULTS[normalised];
      const driverMode = newConnectionDriverMode(normalised, capabilities);
      const nativeTls = normalised === 'sqlserver'
        ? 'verify-identity'
        : (normalised === 'mysql' || normalised === 'postgres') && driverMode === 'native'
          ? 'verify-identity'
          : 'disabled';
      return {
        dialect: normalised,
        name: info.label,
        host: normalised === 'sqlite' ? '' : 'localhost',
        port: info.port,
        user: '',
        database: '',
        schema: '',
        file: '',
        passwordRef: '',
        password: '',
        rememberPassword: true,
        trustServerCertificate: false,
        command: '',
        driverMode,
        tlsMode: nativeTls,
        tlsCaPath: '',
        tlsCertPath: '',
        tlsKeyPath: '',
        tlsServerName: '',
        tlsKeyPassphrase: '',
        tlsKeyPassphraseRef: '',
        tlsModeTouched: false,
        oracleConnectType: 'service',
        oracleConnectTypeTouched: false,
        oracleTnsAlias: '',
        oracleConnectString: '',
        oracleTlsMode: 'required',
        oracleTlsModeTouched: false,
        oracleWalletPath: '',
        oracleServerDn: '',
        oracleConfigDir: '',
        oracleLegacyInherited: false,
        sid: '',
        connectTimeoutMs: '',
        queryTimeoutMs: '',
        customParams: {},
        sqlserverInstance: '',
        sqlserverAuthMode: 'sql',
        sshTunnel: false,
        sshHost: '',
        sshPort: '22',
        sshUser: '',
        sshAuthMode: 'password',
        sshPrivateKeyPath: '',
        sshHostFingerprint: '',
        sshConnectTimeoutMs: '15000',
        sshRemoteHost: '',
        sshRemotePort: '',
        sshPassword: '',
        sshPassphrase: '',
        editingSourceId: null,
      };
    }

    /** Derive the Oracle identifier mode exactly like the Host does. */
    function oracleConnectTypeOfForm(form) {
      const explicit = form?.oracleConnectType;
      if (DB_ORACLE_CONNECT_TYPES.includes(explicit)) return explicit;
      if (dbText(form?.oracleTnsAlias) !== '') return 'tns';
      const custom = dbText(form?.oracleConnectString);
      if (custom !== '') return /^[A-Za-z0-9_.$-]+$/.test(custom) ? 'tns' : 'descriptor';
      if (dbText(form?.sid) !== '') return 'sid';
      return 'service';
    }

    function oracleConnectTypeOptions() {
      return [
        {value: 'service', label: 'Service Name', hint: '使用 Service Name 连接数据库服务。'},
        {value: 'sid', label: 'SID', hint: '填写 SID 时按 SID 描述符连接；Service Name 与 SID 二选一。'},
        {value: 'tns', label: 'TNS Alias', hint: 'TNS Alias 由 tnsnames.ora 解析；请在「更多高级设置」中填写 TNS 配置目录。'},
        {value: 'descriptor', label: '自定义描述符', hint: '自定义连接描述符（Easy Connect 或完整 DESCRIPTOR）；不要写入密码。'},
      ];
    }

    function nativeCapabilityOf(dialect, capabilities) {
      const capability = capabilities?.[dialect]?.native;
      return capability !== null && typeof capability === 'object' ? capability : undefined;
    }

    /** Map an unavailability reason to the fixed status vocabulary. */
    function classifyDriverUnavailable(reason) {
      const text = String(reason ?? '');
      if (/未安装|Cannot find package|MODULE_NOT_FOUND|npm ci/i.test(text)) return '未安装客户端';
      if (/加载失败|load fail/i.test(text)) return '驱动加载失败';
      if (/Node\.js|node:sqlite|运行时|不提供|缺少 .* API|Thin 模式/i.test(text)) return '当前运行时不支持';
      if (/版本|version/i.test(text)) return '数据库版本不兼容';
      return '当前运行时不支持';
    }

    /** Capability status for one driver mode. */
    function driverStatus(dialect, mode, capabilities) {
      if (mode === 'cli') {
        const preferred = newConnectionDriverMode(dialect, capabilities) === 'cli';
        return {label: preferred ? '推荐' : '可用', tone: preferred ? 'ok' : undefined};
      }
      const capability = nativeCapabilityOf(dialect, capabilities);
      if (capability === undefined) return {label: '可用'};
      // Phase 12 removed the product-level "not open yet" state: a native driver
      // is now only unavailable when an administrator disabled it, when the
      // runtime lacks it, when it fails to load, or when its version is wrong.
      if (capability.authorized === false) return {label: '已被禁用', tone: 'warn', reason: capability.reason};
      if (capability.available !== true) {
        return {label: classifyDriverUnavailable(capability.reason), tone: 'warn', reason: capability.reason};
      }
      const recommended = newConnectionDriverMode(dialect, capabilities) === 'native';
      return {label: recommended ? '推荐' : '可用', tone: recommended ? 'ok' : undefined};
    }

    /** Driver select options with real capability labels and reasons. */
    function driverOptions(dialect, capabilities) {
      const normalised = normalizeDbDialect(dialect);
      const nativeStatus = driverStatus(normalised, 'native', capabilities);
      const cliStatus = driverStatus(normalised, 'cli', capabilities);
      const capability = nativeCapabilityOf(normalised, capabilities);
      const nativeDisabled = capability !== undefined && (capability.authorized === false || capability.available !== true);
      const defaults = DB_FORM_DEFAULTS[normalised];
      const nativeOption = {
        value: 'native',
        label: `${tr(defaults.nativeLabel)} · ${tr(nativeStatus.label)}`,
        status: nativeStatus,
        disabled: nativeDisabled,
        reason: nativeStatus.reason,
        description: typeof defaults.nativeHint === 'string' ? tr(defaults.nativeHint) : undefined,
      };
      const cliOption = {
        value: 'cli',
        label: `${tr('命令行兼容模式')} · ${tr(cliStatus.label)}`,
        status: cliStatus,
        disabled: false,
        reason: cliStatus.reason,
        description: typeof defaults.cliHint === 'string' ? tr(defaults.cliHint) : undefined,
      };
      return newConnectionDriverMode(normalised, capabilities) === 'native'
        ? [nativeOption, cliOption]
        : [cliOption, nativeOption];
    }

    /** TLS mode options for the generic MySQL/PostgreSQL/SQL Server field. */
    function tlsModeOptions(dialect) {
      const normalised = normalizeDbDialect(dialect);
      if (normalised === 'sqlite') return [];
      if (normalised === 'oracle') {
        return [
          {value: 'disabled', label: tr('普通 TCP（不加密）')},
          {value: 'required', label: tr('TCPS 仅加密（不验证服务端 DN）')},
          {value: 'verify-dn', label: tr('TCPS + 验证服务端 DN（推荐）'), recommended: true},
        ];
      }
      if (normalised === 'sqlserver') {
        return [
          {value: 'disabled', label: tr('禁用 TLS（不加密会话）')},
          {value: 'required', label: tr('仅加密（不验证服务端证书）')},
          {
            value: 'verify-ca',
            label: `${tr('验证 CA 证书链（不验证主机名）')} · ${tr('当前驱动不支持')}`,
            disabled: true,
            reason: 'SQL Server 内置驱动没有「只验证 CA、不验证主机名」的开关。',
          },
          {value: 'verify-identity', label: tr('验证 CA 与服务器身份（推荐）'), recommended: true},
        ];
      }
      return [
        {value: 'disabled', label: tr('禁用 TLS')},
        {value: 'required', label: tr('仅加密（不验证服务端证书）')},
        {value: 'verify-ca', label: tr('验证 CA 证书链（不校验主机名）')},
        {value: 'verify-identity', label: tr('验证 CA 与主机名（推荐）'), recommended: true},
      ];
    }

    /** Human summary of the TLS/transport decision for one form. */
    function tlsState(form) {
      const dialect = normalizeDbDialect(form?.dialect);
      if (dialect === 'sqlite') return '不适用';
      if (dialect === 'oracle') {
        if (form?.driverMode !== 'native') return '不接管（CLI）';
        const mode = form?.oracleTlsMode ?? 'required';
        if (mode === 'verify-dn') return '已启用 · 验证服务器证书';
        if (mode === 'required') return '已加密 · 未验证服务器身份';
        return '未启用 · 明文连接';
      }
      if (form?.driverMode !== 'native') return '不接管（CLI）';
      const mode = form?.tlsMode ?? 'disabled';
      if (mode === 'verify-identity') return '已启用 · 验证服务器证书';
      if (mode === 'verify-ca') return '已启用 · 验证 CA 证书';
      if (mode === 'required') return '已加密 · 未验证服务器身份';
      return '未启用 · 明文连接';
    }

    function driverModeLabel(form) {
      const dialect = normalizeDbDialect(form?.dialect);
      if (form?.driverMode === 'native') return DB_FORM_DEFAULTS[dialect].nativeLabel;
      return '命令行兼容模式';
    }

    function connectionSummary(form) {
      const tls = tlsState(form);
      const ssh = form?.sshTunnel === true ? 'SSH 已启用' : 'SSH 未启用';
      return `${driverModeLabel(form)} · ${tls} · ${ssh}`;
    }

    function basicSectionSummary(form) {
      const dialect = normalizeDbDialect(form?.dialect);
      if (dialect === 'sqlite') return dbText(form?.file) === '' ? '未填写' : dbText(form.file);
      const type = oracleConnectTypeOfForm(form);
      if (dialect === 'oracle' && type === 'tns') {
        return dbText(form?.oracleTnsAlias) === '' ? '未填写' : `TNS Alias: ${dbText(form.oracleTnsAlias)}`;
      }
      if (dialect === 'oracle' && type === 'descriptor') {
        return dbText(form?.oracleConnectString) === '' ? '未填写' : '自定义描述符';
      }
      const host = dbText(form?.host);
      const port = dbText(form?.port);
      const address = host === '' ? '未填写' : `${host}${port === '' ? '' : `:${port}`}`;
      const user = dbText(form?.user);
      return user === '' ? address : `${address} · ${user}`;
    }

    function advancedIsCustom(form) {
      const dialect = normalizeDbDialect(form?.dialect);
      if (dbText(form?.connectTimeoutMs) !== '' || dbText(form?.queryTimeoutMs) !== '') return true;
      if (dialect !== 'mysql' && dbText(form?.schema) !== '') return true;
      const params = form?.customParams ?? {};
      if (Object.values(params).some((value) => dbText(value) !== '')) return true;
      if (dbText(form?.passwordRef) !== '') return true;
      if (dialect === 'oracle' && dbText(form?.oracleConfigDir) !== '') return true;
      if (dialect === 'sqlserver') {
        if (dbText(form?.sqlserverInstance) !== '') return true;
        if ((form?.sqlserverAuthMode ?? 'sql') !== 'sql') return true;
        if (dbText(form?.command) !== '') return true;
      }
      return false;
    }

    function sectionSummaries(form, capabilities = undefined) {
      const dialect = normalizeDbDialect(form?.dialect);
      const driverLabel = driverModeLabel(form);
      const status = driverStatus(dialect, form?.driverMode === 'native' ? 'native' : (dialect === 'sqlserver' ? 'native' : 'cli'), capabilities);
      return {
        basic: basicSectionSummary(form),
        driver: `${driverLabel} · ${status.label}`,
        tls: tlsState(form),
        ssh: dialect === 'sqlite' ? '不适用' : (form?.sshTunnel === true ? '已启用' : '未启用'),
        advanced: dialect === 'sqlite' ? '不适用' : (advancedIsCustom(form) ? '已自定义' : '默认'),
      };
    }

    /** Per-section field plan used by the view and by headless tests. */
    function connectionFieldPlan(form, capabilities) {
      const dialect = normalizeDbDialect(form?.dialect);
      const driverMode = form?.driverMode === 'cli' ? 'cli' : 'native';
      const oracleType = oracleConnectTypeOfForm(form);
      const network = dialect !== 'sqlite';
      const tlsMode = dialect === 'oracle'
        ? (form?.oracleTlsMode ?? 'required')
        : (form?.tlsMode ?? (dialect === 'sqlserver' ? 'verify-identity' : 'disabled'));
      const sshOn = network && form?.sshTunnel === true;
      const instance = dbText(form?.sqlserverInstance);
      const cli = network && driverMode !== 'native';
      const section = {basic: [], driver: [], tls: [], ssh: [], advanced: []};
      const visible = {};
      const disabled = {};
      const reasons = {};
      for (const id of DB_ALL_FIELD_IDS) {
        visible[id] = false;
        disabled[id] = false;
      }
      const add = (group, id, options) => {
        if (!section[group].includes(id)) section[group].push(id);
        visible[id] = true;
        disabled[id] = options?.disabled === true;
        if (options?.disabled === true && options.reason !== undefined) reasons[id] = options.reason;
      };

      add('basic', 'dialect');
      add('basic', 'name');
      if (!network) {
        add('basic', 'file');
      } else if (dialect === 'oracle') {
        add('basic', 'oracleConnectType');
        if (oracleType === 'service') {
          add('basic', 'host');
          add('basic', 'port');
          add('basic', 'oracleService');
        } else if (oracleType === 'sid') {
          add('basic', 'host');
          add('basic', 'port');
          add('basic', 'oracleSid');
        } else if (oracleType === 'tns') {
          add('basic', 'oracleTnsAlias');
        } else {
          add('basic', 'oracleDescriptor');
        }
        add('basic', 'user');
        add('basic', 'password');
        add('basic', 'rememberPassword');
      } else {
        add('basic', 'host');
        add('basic', 'port', dialect === 'sqlserver' && instance !== ''
          ? {disabled: true, reason: '命名实例模式下不使用固定端口。'}
          : undefined);
        add('basic', 'database');
        add('basic', 'user');
        add('basic', 'password');
        add('basic', 'rememberPassword');
      }

      add('driver', 'driverMode');
      add('driver', 'driverStatus');
      if (cli) add('driver', 'command');
      if (dialect === 'oracle') {
        add('driver', 'oracleTlsMode');
        if (dbText(form?.port) === '1521' && tlsMode !== 'disabled') {
          add('driver', 'oracleTcpsPort');
        }
      }

      if (network) {
        if (dialect === 'oracle') {
          if (tlsMode !== 'disabled') {
            add('tls', 'oracleWalletPath', cli ? {disabled: true, reason: '命令行兼容模式不接管证书。'} : undefined);
          }
          if (tlsMode === 'verify-dn') {
            add('tls', 'oracleServerDn', cli ? {disabled: true, reason: '命令行兼容模式不接管证书。'} : undefined);
          }
        } else {
          add('tls', 'tlsMode', cli ? {disabled: true, reason: '命令行兼容模式不接管证书。'} : undefined);
          // Certificate fields only exist while TLS is on: the real render hides
          // them when the mode is disabled. CLI mode keeps them visible (disabled)
          // so the dormant native TLS configuration stays reviewable.
          if (cli || tlsMode !== 'disabled') {
            add('tls', 'tlsServerName', cli ? {disabled: true, reason: '命令行兼容模式不接管证书。'} : undefined);
            add('tls', 'tlsCaPath', cli ? {disabled: true, reason: '命令行兼容模式不接管证书。'} : undefined);
            if (dialect !== 'sqlserver') {
              add('tls', 'tlsCertPath', cli ? {disabled: true, reason: '命令行兼容模式不接管证书。'} : undefined);
              add('tls', 'tlsKeyPath', cli ? {disabled: true, reason: '命令行兼容模式不接管证书。'} : undefined);
              add('tls', 'tlsKeyPassphrase', cli ? {disabled: true, reason: '命令行兼容模式不接管证书。'} : undefined);
              add('tls', 'tlsKeyPassphraseRef', cli ? {disabled: true, reason: '命令行兼容模式不接管证书。'} : undefined);
            }
          }
        }
      }

      if (network) {
        add('ssh', 'sshTunnel');
        if (sshOn) {
          add('ssh', 'sshHost');
          add('ssh', 'sshPort');
          add('ssh', 'sshUser');
          add('ssh', 'sshAuthMode');
          if (form?.sshAuthMode === 'privateKey') {
            add('ssh', 'sshPrivateKeyPath');
            add('ssh', 'sshPassphrase');
          } else {
            add('ssh', 'sshPassword');
          }
          add('ssh', 'sshHostFingerprint');
          add('ssh', 'sshRemoteHost');
          add('ssh', 'sshRemotePort');
          add('ssh', 'sshConnectTimeoutMs');
        }
      }

      if (network) {
        add('advanced', 'connectTimeoutMs');
        add('advanced', 'queryTimeoutMs');
        if (dialect !== 'mysql') add('advanced', 'schema');
        if (DB_CUSTOM_PARAM_KEYS[dialect] !== undefined) add('advanced', 'customParams');
        add('advanced', 'passwordRef');
        if (dialect === 'oracle') {
          add('advanced', 'oracleConfigDir');
        }
        if (dialect === 'sqlserver') {
          add('advanced', 'sqlserverInstance');
          add('advanced', 'sqlserverAuthMode');
          if (cli) add('tls', 'trustServerCertificate');
        }
      }

      return {
        sections: [...DB_SECTION_ORDER],
        sectionsVisible: {
          basic: true,
          driver: true,
          tls: network,
          ssh: network,
          advanced: network,
        },
        section,
        fields: DB_ALL_FIELD_IDS.filter((id) => visible[id] === true),
        visible,
        disabled,
        reasons,
        driverMode,
        oracleConnectType: oracleType,
      };
    }

    /** Validate the form and attach each error to the section that owns it. */
    function validateConnectionForm(form) {
      const errors = [];
      const dialect = normalizeDbDialect(form?.dialect);
      const network = dialect !== 'sqlite';
      const oracleType = oracleConnectTypeOfForm(form);
      const push = (field, section, message) => {
        if (!errors.some((entry) => entry.field === field && entry.message === message)) {
          errors.push({field, section, message});
        }
      };
      if (dbText(form?.name) === '') push('name', 'basic', '请填写连接名称。');
      if (!network) {
        if (!dbIsAbsolutePath(form?.file)) push('file', 'basic', '请填写 SQLite 数据库文件的绝对路径。');
        return errors;
      }
      const port = dbPortNumber(form?.port);
      const portValid = port === undefined || (Number.isInteger(port) && port >= 1 && port <= 65535);
      if (!portValid) push('port', 'basic', '端口必须是 1-65535 之间的整数。');
      if (dialect === 'oracle') {
        if (oracleType === 'service') {
          if (dbText(form?.host) === '') push('host', 'basic', '请填写 Oracle 主机。');
          if (dbText(form?.database) === '') push('oracleService', 'basic', '请填写 Oracle Service Name。');
        } else if (oracleType === 'sid') {
          if (dbText(form?.host) === '') push('host', 'basic', '请填写 Oracle 主机。');
          if (dbText(form?.sid) === '') push('oracleSid', 'basic', '请填写 Oracle SID。');
        } else if (oracleType === 'tns') {
          if (dbText(form?.oracleTnsAlias) === '') push('oracleTnsAlias', 'basic', '请填写 Oracle TNS Alias。');
        } else if (dbText(form?.oracleConnectString) === '') {
          push('oracleDescriptor', 'basic', '请填写 Oracle 连接描述符。');
        }
      } else if (dbText(form?.host) === '') {
        push('host', 'basic', '请填写主机地址。');
      }

      if (dialect === 'sqlserver') {
        const instance = dbText(form?.sqlserverInstance);
        if (instance !== '' && !/^[A-Za-z0-9_.$-]+$/.test(instance)) {
          push('sqlserverInstance', 'advanced', '命名实例只能包含字母、数字、下划线、点、美元符号和连字符。');
        }
        if ((form?.sqlserverAuthMode ?? 'sql') !== 'sql') {
          push('sqlserverAuthMode', 'advanced', 'SQL Server 只支持 SQL Server 身份验证；Windows 集成认证未实现。');
        }
      }

      if (dialect === 'sqlserver' && form?.tlsMode === 'verify-ca') {
        push('tlsMode', 'tls', 'SQL Server 驱动不支持仅验证 CA；请选择验证 CA 与服务器身份。');
      }
      if (dialect === 'mysql' || dialect === 'postgres') {
        const hasCert = dbText(form?.tlsCertPath) !== '';
        const hasKey = dbText(form?.tlsKeyPath) !== '';
        if (hasCert !== hasKey) push('tlsCertPath', 'tls', '客户端证书与私钥必须同时提供，或同时留空。');
        if (dbText(form?.tlsKeyPassphrase) !== '' && !hasKey) {
          push('tlsKeyPassphrase', 'tls', '填写私钥口令时必须同时填写客户端私钥路径。');
        }
      }
      if (dialect === 'oracle') {
        const tlsMode = form?.oracleTlsMode ?? 'required';
        if (tlsMode !== 'disabled' && oracleType === 'tns') {
          push('oracleTlsMode', 'driver', 'TNS Alias 的传输协议由 tnsnames.ora 决定，无法验证 TCPS；请改用描述符或把 Oracle 网络协议设为普通 TCP。');
        }
        if (tlsMode !== 'disabled' && form?.sshTunnel === true) {
          push('oracleTlsMode', 'driver', 'Oracle TCPS 不能经 SSH 隧道建立；请改用普通 TCP 或直连。');
        }
        if (tlsMode === 'verify-dn') {
          const wallet = dbText(form?.oracleWalletPath);
          if (wallet === '' || dbText(form?.oracleServerDn) === '') {
            push('oracleWalletPath', 'tls', '「TCPS + 验证服务端 DN」需要填写 Wallet 目录和服务端 DN。');
          } else if (wallet !== 'SYSTEM' && !dbIsAbsolutePath(wallet)) {
            push('oracleWalletPath', 'tls', 'Wallet 目录必须是绝对路径或 SYSTEM。');
          }
        }
        if (tlsMode === 'disabled' && dbText(form?.oracleWalletPath) !== '') {
          push('oracleWalletPath', 'tls', 'TLS 模式为普通 TCP 时不能配置 Wallet。');
        }
        if (tlsMode !== 'verify-dn' && dbText(form?.oracleServerDn) !== '') {
          push('oracleServerDn', 'tls', '服务端 DN 只在「TCPS + 验证服务端 DN」模式下生效。');
        }
        if (oracleType === 'tns' && dbText(form?.oracleConfigDir) === '') {
          push('oracleConfigDir', 'advanced', '填写 Oracle TNS Alias 时必须填写 TNS 配置目录。');
        }
      }

      if (form?.sshTunnel === true) {
        if (dbText(form?.sshHost) === '') push('sshHost', 'ssh', '启用 SSH 隧道时必须填写 SSH 主机。');
        if (dbText(form?.sshUser) === '') push('sshUser', 'ssh', '启用 SSH 隧道时必须填写 SSH 用户名。');
        const sshPort = dbPortNumber(form?.sshPort);
        if (sshPort !== undefined && (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535)) {
          push('sshPort', 'ssh', 'SSH 端口必须是 1-65535 之间的整数。');
        }
        if (form?.sshAuthMode === 'privateKey') {
          if (dbText(form?.sshPrivateKeyPath) === '') push('sshPrivateKeyPath', 'ssh', '私钥认证必须填写 SSH 私钥文件路径。');
        } else if (!form?.editingSourceId && dbText(form?.sshPassword) === '') {
          push('sshPassword', 'ssh', '密码认证必须填写 SSH 密码（保存到 DSH 凭据，不写入项目文件）。');
        }
        const sshTimeout = dbIntegerField(form?.sshConnectTimeoutMs, 1000, 120000);
        if (!sshTimeout.valid) push('sshConnectTimeoutMs', 'ssh', 'SSH 连接超时必须是 1000-120000 之间的整数。');
        const remotePort = dbPortNumber(form?.sshRemotePort);
        if (remotePort !== undefined && (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535)) {
          push('sshRemotePort', 'ssh', '远端数据库端口必须是 1-65535 之间的整数。');
        }
      }

      const connectTimeout = dbIntegerField(form?.connectTimeoutMs, 1000, 120000);
      if (!connectTimeout.valid) push('connectTimeoutMs', 'advanced', '连接超时必须是 1000-120000 之间的整数。');
      const queryTimeout = dbIntegerField(form?.queryTimeoutMs, 1000, 600000);
      if (!queryTimeout.valid) push('queryTimeoutMs', 'advanced', '查询超时必须是 1000-600000 之间的整数。');
      const passwordRef = dbText(form?.passwordRef);
      if (passwordRef !== '') {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(passwordRef)) {
          push('passwordRef', 'advanced', '凭据引用只能包含字母、数字和下划线，且必须以字母或下划线开头。');
        }
        if (dbText(form?.password) !== '') {
          push('passwordRef', 'advanced', '密码与凭据引用只能二选一：要记住密码就清空引用名，要用已有引用就不填密码。');
        }
      }
      const allowed = DB_CUSTOM_PARAM_KEYS[dialect];
      if (allowed !== undefined) {
        const entries = Object.entries(form?.customParams ?? {}).filter(([, value]) => dbText(value) !== '');
        if (entries.length > 8) push('customParams', 'advanced', '自定义连接参数最多 8 项。');
        for (const [key, value] of entries) {
          if (!allowed.includes(key)) {
            push(`customParams.${key}`, 'advanced', '自定义连接参数必须是键值对象；当前数据库不支持自定义连接参数。');
          }
          if (String(value).length > 200 || /[\r\n\u0000-\u001f]/.test(String(value))) {
            push(`customParams.${key}`, 'advanced', '自定义连接参数的值不能超过 200 个字符。');
          }
        }
      }
      return errors;
    }

    /** Build the persisted source payload. Secrets never appear here. */
    function buildConnectionPayload(form) {
      const dialect = normalizeDbDialect(form?.dialect);
      const info = DB_FORM_DEFAULTS[dialect];
      const name = dbText(form?.name) || info.label || '数据库';
      const network = dialect !== 'sqlite';
      const driverMode = form?.driverMode === 'cli' ? 'cli' : 'native';
      const payload = {name, dialect};
      if (!network) {
        payload.file = dbText(form?.file);
        payload.driverMode = form?.driverMode === 'native' ? 'native' : 'cli';
        payload.command = dbText(form?.command);
        return payload;
      }
      payload.host = dbText(form?.host);
      payload.user = dbText(form?.user);
      payload.database = dbText(form?.database);
      payload.schema = dbText(form?.schema);
      payload.passwordRef = dbText(form?.passwordRef);
      payload.command = dbText(form?.command);
      payload.connectTimeoutMs = dbIntegerPayload(form?.connectTimeoutMs);
      payload.queryTimeoutMs = dbIntegerPayload(form?.queryTimeoutMs);
      const port = dbPortNumber(form?.port);
      payload.port = port === undefined || Number.isNaN(port) ? '' : port;
      payload.driverMode = driverMode;

      if (dialect === 'mysql' || dialect === 'postgres') {
        // CLI keeps its native TLS settings dormant: every TLS key is omitted so
        // an update cannot silently destroy a saved certificate configuration.
        if (driverMode === 'native') {
          const tlsMode = form?.tlsMode ?? 'disabled';
          payload.tlsMode = tlsMode;
          payload.tlsCaPath = dbText(form?.tlsCaPath);
          payload.tlsCertPath = dbText(form?.tlsCertPath);
          payload.tlsKeyPath = dbText(form?.tlsKeyPath);
          payload.tlsServerName = dbText(form?.tlsServerName);
          payload.tlsKeyPassphraseRef = dbText(form?.tlsKeyPassphraseRef);
        }
      } else if (dialect === 'sqlserver') {
        if (driverMode === 'native') {
          payload.tlsMode = form?.tlsMode ?? 'verify-identity';
          payload.tlsCaPath = dbText(form?.tlsCaPath);
          payload.tlsServerName = dbText(form?.tlsServerName);
        }
        // sqlcmd encrypts only when asked; `-C` trusts a self-signed test
        // certificate. The native transport uses tlsMode/CA instead.
        payload.trustServerCertificate = driverMode === 'cli' && form?.trustServerCertificate === true;
        const instance = dbText(form?.sqlserverInstance);
        payload.sqlserverInstance = instance;
        payload.sqlserverAuthMode = 'sql';
        if (instance !== '') payload.port = null;
      } else if (dialect === 'oracle') {
        const type = oracleConnectTypeOfForm(form);
        const inherited = form?.oracleLegacyInherited === true && form?.oracleConnectTypeTouched !== true;
        if (!inherited) {
          payload.oracleConnectType = type;
          payload.oracleTnsAlias = type === 'tns' ? dbText(form?.oracleTnsAlias) : '';
        }
        payload.oracleConnectString = inherited ? dbText(form?.oracleConnectString) : (type === 'descriptor' ? dbText(form?.oracleConnectString) : '');
        payload.sid = type === 'sid' ? dbText(form?.sid) : '';
        if (type === 'service') {
          payload.host = dbText(form?.host);
          payload.database = dbText(form?.database);
        } else if (type === 'sid') {
          payload.host = dbText(form?.host);
          payload.database = '';
        } else {
          payload.host = '';
          payload.database = '';
        }
        if (type === 'tns' || type === 'descriptor') payload.port = null;
        payload.oracleTlsMode = form?.oracleTlsMode ?? 'required';
        payload.oracleWalletPath = dbText(form?.oracleWalletPath);
        payload.oracleServerDn = dbText(form?.oracleServerDn);
        payload.oracleConfigDir = dbText(form?.oracleConfigDir);
      }

      if (DB_CUSTOM_PARAM_KEYS[dialect] !== undefined) {
        const params = {};
        for (const key of DB_CUSTOM_PARAM_KEYS[dialect]) {
          const value = dbText(form?.customParams?.[key]);
          if (value !== '') params[key] = value;
        }
        payload.customParams = params;
      }

      payload.sshTunnel = form?.sshTunnel === true;
      payload.sshHost = dbText(form?.sshHost);
      payload.sshPort = dbText(form?.sshPort) === '' ? '' : Number(dbText(form?.sshPort));
      payload.sshUser = dbText(form?.sshUser);
      payload.sshAuthMode = form?.sshAuthMode === 'privateKey' ? 'privateKey' : 'password';
      payload.sshPrivateKeyPath = dbText(form?.sshPrivateKeyPath);
      payload.sshHostFingerprint = dbText(form?.sshHostFingerprint);
      payload.sshConnectTimeoutMs = dbIntegerPayload(form?.sshConnectTimeoutMs);
      payload.sshRemoteHost = dbText(form?.sshRemoteHost);
      payload.sshRemotePort = dbText(form?.sshRemotePort) === '' ? '' : Number(dbText(form?.sshRemotePort));
      return payload;
    }

    /** Build the transient draft-test payload, including typed secrets. */
    function buildDraftTestPayload(form) {
      const payload = {source: buildConnectionPayload(form)};
      const password = typeof form?.password === 'string' ? form.password : '';
      if (password !== '') payload.password = password;
      if (form?.sshTunnel === true) {
        if (form?.sshAuthMode === 'privateKey') {
          const passphrase = typeof form?.sshPassphrase === 'string' ? form.sshPassphrase : '';
          if (passphrase !== '') payload.sshPrivateKeyPassphrase = passphrase;
        } else {
          const sshPassword = typeof form?.sshPassword === 'string' ? form.sshPassword : '';
          if (sshPassword !== '') payload.sshPassword = sshPassword;
        }
      }
      const tlsKeyPassphrase = typeof form?.tlsKeyPassphrase === 'string' ? form.tlsKeyPassphrase : '';
      if (tlsKeyPassphrase !== '') payload.tlsKeyPassphrase = tlsKeyPassphrase;
      return payload;
    }

    /** Stable fingerprint of the form for stale test-result detection. */
    function connectionFingerprint(form) {
      const payload = buildConnectionPayload(form);
      const secrets = [
        typeof form?.password === 'string' && form.password !== '' ? 'p' : '',
        typeof form?.sshPassword === 'string' && form.sshPassword !== '' ? 's' : '',
        typeof form?.sshPassphrase === 'string' && form.sshPassphrase !== '' ? 'k' : '',
        typeof form?.tlsKeyPassphrase === 'string' && form.tlsKeyPassphrase !== '' ? 't' : '',
      ].join('');
      return JSON.stringify(payload) + `|${secrets}`;
    }

    /* ------------------------------------------------------------------ */
    /* Connection form view (pure: no hooks, directly renderable headless) */
    /* ------------------------------------------------------------------ */

    /** Split a summary into translatable parts around the ` · ` separator. */
    function dbSummaryChildren(text) {
      const parts = String(text ?? '').split(' · ');
      const children = [];
      parts.forEach((part, index) => {
        if (index > 0) children.push(' · ');
        children.push(part);
      });
      return children;
    }

    function dbSectionHeader(id, title, summary, badge, options) {
      const error = options?.error === true;
      const dot = error ? e('span', {className: 'ita-db-sec-dot', 'aria-hidden': true}) : null;
      const extra = options?.headerExtra === undefined || options?.headerExtra === null ? null : options.headerExtra;
      if (options?.static === true) {
        // A static section carries no arrow: the title/summary pair is not a
        // control, so it must not look like a collapsed panel.
        return e('div', {className: 'ita-db-sec-head', 'data-static': 'true'},
          e('div', {className: 'ita-db-sec-toggle', 'data-static': 'true'},
            e('span', {className: 'ita-db-sec-title'}, title),
            e('span', {className: 'ita-db-sec-sum'}, ...dbSummaryChildren(summary)),
          ),
          extra,
        );
      }
      const open = options?.open === true;
      return e('div', {className: 'ita-db-sec-head'},
        e('button', {
          type: 'button',
          className: 'ita-db-sec-toggle',
          'aria-expanded': open ? 'true' : 'false',
          'data-section-toggle': id,
          onClick: options?.onToggle,
        },
          e('span', {className: 'ita-db-sec-title'}, title),
          e('span', {className: 'ita-db-sec-sum'}, ...dbSummaryChildren(summary)),
          e('span', {className: 'ita-db-sec-badge'},
            dot,
            badge === undefined || badge === null ? null : badge,
            e('svg', {className: 'ita-db-sec-arrow', viewBox: '0 0 12 12', width: 12, height: 12, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true},
              e('path', {d: 'm2.5 4.5 3.5 3.5 3.5-3.5'}),
            ),
          ),
        ),
        extra,
      );
    }

    function dbSection(id, title, summary, badge, body, options) {
      const open = options?.open === true;
      return e('section', {className: 'ita-db-sec', 'data-section': id, 'data-open': open ? 'true' : 'false'},
        dbSectionHeader(id, title, summary, badge, options),
        e('div', {className: 'ita-db-sec-body', hidden: !open}, body),
      );
    }

    function dbBadge(label, tone) {
      return e(Badge, {tone}, label);
    }

    function dbTestStatusLabel(status) {
      return DB_CHECK_STATUS_LABELS[status] ?? '未确认';
    }

    function dbTestStatusTone(status) {
      if (status === 'pass') return 'ok';
      if (status === 'fail') return 'bad';
      if (status === 'skip') return 'warn';
      return undefined;
    }

    /**
     * Collapse one error string into a short one-line summary.
     * The full message is kept only in the dedicated error block.
     */
    function shortReason(value, max = 120) {
      const text = typeof value === 'string' ? value : String(value ?? '');
      const firstLine = text.split(/\r?\n/, 1)[0].trim();
      if (firstLine.length <= max) return firstLine;
      return `${firstLine.slice(0, Math.max(0, max - 1))}…`;
    }

    /** Compare error strings ignoring line wrapping / whitespace differences. */
    function sameErrorText(left, right) {
      const normalise = (value) => String(value ?? '').replace(/\s+/gu, ' ').trim();
      return normalise(left) !== '' && normalise(left) === normalise(right);
    }

    function dbTestResultView(result, stale, onSwitchDriver, ask, dialectHint) {
      if (result === null || result === undefined) return null;
      const response = result.response ?? result;
      const status = response.status !== null && typeof response.status === 'object' ? response.status : {};
      const details = status.details !== null && typeof status.details === 'object'
        ? status.details
        : (response.details !== null && typeof response.details === 'object' ? response.details : {});
      const checks = Array.isArray(response.checks) ? response.checks : [];
      const error = response.error !== null && typeof response.error === 'object' ? response.error : null;
      const ok = response.ok === true;
      // A driver suggestion is advisory: it never changes the form by itself.
      const switchRaw = details.driverSwitchSuggestion !== null && typeof details.driverSwitchSuggestion === 'object'
        ? details.driverSwitchSuggestion
        : (error !== null && error.driverSwitch !== null && typeof error.driverSwitch === 'object' ? error.driverSwitch : null);
      const driverSwitchSuggestion = switchRaw !== null && switchRaw.to === 'cli' ? switchRaw : null;
      const transport = details.transport === 'tls' ? 'TLS' : details.transport === 'tcp' ? 'TCP' : details.transport === 'file' ? '文件' : '未确认';
      const tlsVerified = details.tlsVerified === true
        ? '已通过'
        : details.tlsVerified === false
          ? '未通过'
          : (details.tlsMode === undefined || details.tlsMode === null || details.tlsMode === 'disabled' ? '未启用' : '未确认');
      const ssh = details.ssh !== null && typeof details.ssh === 'object' ? details.ssh : {};
      const sshText = ssh.enabled === true
        ? (ssh.verified === true ? '已通过' : (typeof ssh.fingerprint === 'string' && ssh.fingerprint !== '' ? ssh.fingerprint : '未确认'))
        : '未启用';
      const elapsed = typeof details.elapsedMs === 'number' ? `${details.elapsedMs} ms` : '未确认';
      const category = error?.category !== undefined ? (DB_FAILURE_CATEGORY_LABELS[error.category] ?? '其他') : '';
      // The engine is known from the form that produced this result; the
      // diagnostic payload omits it on some failure paths. Never fall back to
      // MySQL (the historical default): a failed SQLite test used to be labelled
      // "MySQL" in the panel.
      const dialectId = details.dialect ?? response.dialect ?? dialectHint;
      const dialectLabel = typeof dialectId === 'string' && dialectId !== ''
        ? (DB_FORM_DEFAULTS[normalizeDbDialect(dialectId)]?.label ?? dialectId)
        : '未确认';
      // One authoritative full message per test result. The header and check
      // rows only carry a short status/category or a distinct short reason, so
      // a single TLS failure is not repeated five times in the same panel.
      const fullMessage = error === null
        ? (typeof status.reason === 'string' ? status.reason : '')
        : (typeof error.message === 'string' && error.message !== ''
          ? error.message
          : (typeof status.reason === 'string' ? status.reason : '测试连接失败：'));
      const headerText = ok ? tr('连接成功') : (category === '' ? tr('连接失败') : tf('testFailedWithCategory', {category: tr(category)}));
      return e('section', {className: 'ita-test-result', 'data-ok': ok ? 'true' : 'false', 'data-test-result': 'draft'},
        e('div', {className: 'ita-test-head'},
          dbBadge(ok ? '连接成功' : '连接失败', ok ? 'ok' : 'bad'),
          e('strong', {className: 'ita-test-title'}, headerText),
          stale === true ? e('span', {className: 'ita-test-hint'}, '配置已变更，测试结果待重新验证') : null,
        ),
        e('dl', {className: 'ita-test-grid'},
          e('div', {className: 'ita-test-item'}, e('dt', null, '数据库'), e('dd', null, dialectLabel)),
          e('div', {className: 'ita-test-item'}, e('dt', null, '服务器版本'), e('dd', null, typeof details.serverVersion === 'string' && details.serverVersion !== '' ? details.serverVersion : '未确认')),
          e('div', {className: 'ita-test-item'}, e('dt', null, '驱动'), e('dd', null, typeof details.driver === 'string' && details.driver !== '' ? details.driver : '未确认')),
          e('div', {className: 'ita-test-item'}, e('dt', null, '传输'), e('dd', null, transport)),
          e('div', {className: 'ita-test-item'}, e('dt', null, '证书验证'), e('dd', null, tlsVerified)),
          e('div', {className: 'ita-test-item'}, e('dt', null, 'SSH'), e('dd', null, sshText)),
          e('div', {className: 'ita-test-item'}, e('dt', null, '耗时'), e('dd', null, elapsed)),
        ),
        checks.length === 0 ? null : e('ul', {className: 'ita-test-checks', 'aria-label': '检查项'},
          checks.map((check, index) => {
            const detail = typeof check?.detail === 'string' ? check.detail.trim() : '';
            const duplicate = detail !== '' && (sameErrorText(detail, fullMessage) || sameErrorText(detail, status.reason));
            const shownDetail = detail !== '' && !duplicate ? shortReason(detail, 160) : '';
            return e('li', {className: 'ita-test-check', key: `${check?.id ?? 'check'}-${index}`},
              dbBadge(dbTestStatusLabel(check?.status), dbTestStatusTone(check?.status)),
              e('div', {className: 'ita-test-check-main'},
                e('span', {className: 'ita-test-title'}, typeof check?.label === 'string' && check.label !== '' ? check.label : (typeof check?.id === 'string' ? check.id : '检查项')),
                shownDetail === '' ? null : e('span', {className: 'ita-test-check-detail', title: detail}, shownDetail),
              ),
            );
          }),
        ),
        ok === true || fullMessage === '' ? null : e('div', {className: 'ita-test-error'},
          category === '' ? null : e('span', {className: 'ita-test-hint'}, tr(category)),
          e('p', {className: 'ita-err'}, fullMessage),
          typeof error?.hint === 'string' && error.hint !== '' ? e('span', {className: 'ita-test-hint'}, e(React.Fragment, null, '处理建议：', error.hint)) : null,
          e(AskAiButton, {error: new Error(fullMessage), project: ask?.project, bridge: ask?.bridge}),
          driverSwitchSuggestion === null ? null : e('div', {className: 'ita-test-hint', 'data-field': 'driverSwitchSuggestion'},
            e('span', null, tr('服务器版本不兼容内置 Thin 驱动（NJS-138）。连接信息已保留；可主动改为 SQL*Plus 命令行兼容模式；不会自动切换。')),
            typeof onSwitchDriver === 'function'
              ? Btn({children: tr('改为 SQL*Plus 命令行兼容'), kind: 'ghost', onClick: () => onSwitchDriver('cli')})
              : null,
          ),
        ),
      );
    }

    /**
     * Pure connection form view.
     *
     * Props: {form, setForm, ctx}. `ctx` carries busy flags, capabilities,
     * section state, field errors and callbacks. No React hooks are used so a
     * headless test can traverse the returned element tree directly.
     *
     * @param {{form?: object, setForm?: Function, ctx?: object}} props props.
     * @returns {object} virtual node tree.
     */
    function connectionFormView(props) {
      const form = props?.form ?? blankDatabaseForm('mysql');
      const setForm = typeof props?.setForm === 'function' ? props.setForm : () => {};
      const ctx = props?.ctx !== null && typeof props?.ctx === 'object' ? props.ctx : {};
      const dialect = normalizeDbDialect(form.dialect);
      const info = DB_FORM_DEFAULTS[dialect];
      const network = dialect !== 'sqlite';
      const driverMode = form.driverMode === 'cli' ? 'cli' : 'native';
      const oracleType = oracleConnectTypeOfForm(form);
      const plan = connectionFieldPlan(form, ctx.capabilities);
      const errors = ctx.fieldErrors !== null && typeof ctx.fieldErrors === 'object' ? ctx.fieldErrors : {};
      const openSections = ctx.openSections !== null && typeof ctx.openSections === 'object' ? ctx.openSections : DB_DEFAULT_OPEN_SECTIONS;
      const busy = typeof ctx.busy === 'string' ? ctx.busy : '';
      const editing = ctx.editing === true || form.editingSourceId !== null && form.editingSourceId !== undefined;
      const patch = (changes) => setForm({...form, ...changes});
      const fieldError = (id) => (typeof errors[id] === 'string' ? errors[id] : undefined);
      const sectionHasError = (id) => (plan.section[id] ?? []).some((field) => fieldError(field) !== undefined);
      const toggle = (id) => { if (typeof ctx.toggleSection === 'function') ctx.toggleSection(id); };
      const sectionOpen = (id) => (id === 'basic' ? true : (sectionHasError(id) || openSections[id] === true));
      const field = (label, id, control, options) => e(Field, {
        label,
        htmlFor: options?.htmlFor === false ? undefined : ctrlId(id),
        wide: options?.wide === true,
        required: options?.required === true,
        hint: options?.hint,
        help: options?.help,
        error: fieldError(id),
        previewOpen: ctx.helpPreview === id,
        previewStyle: ctx.helpPreviewStyle,
      }, control);
      const input = (id, value, onChange, options) => e(Input, {
        id: ctrlId(id),
        value: value ?? '',
        placeholder: options?.placeholder,
        type: options?.type,
        disabled: options?.disabled === true,
        'data-field': id,
        'aria-label': options?.ariaLabel,
        onChange,
      });
      const pathInput = (id, value, placeholder, mode, disabled) => e('div', {className: 'ita-db-inline ita-input-file'},
        e(Input, {
          id: ctrlId(id),
          value: value ?? '',
          placeholder,
          disabled: disabled === true,
          'data-field': id,
          onChange: (next) => patch({[id]: next}),
        }),
        Btn({
          children: '浏览',
          kind: 'ghost',
          className: 'ita-input-file-btn',
          disabled: disabled === true,
          'aria-label': mode === 'directory' ? '浏览目录' : '浏览文件',
          onClick: () => {
            if (mode === 'directory') {
              if (typeof ctx.pickDirectory === 'function') ctx.pickDirectory(id);
            } else if (typeof ctx.browseFile === 'function') {
              ctx.browseFile(id);
            }
          },
        }),
      );
      const checkRow = (label, checked, onChange, disabled, fieldId) => e('label', {
        className: 'ita-check-row',
        ...(typeof fieldId === 'string' && fieldId !== '' ? {'data-field': fieldId} : {}),
      },
        e('input', {
          type: 'checkbox',
          className: 'ita-checkbox',
          ...(typeof fieldId === 'string' && fieldId !== '' ? {id: ctrlId(fieldId)} : {}),
          checked: checked === true,
          disabled: disabled === true,
          onChange: (event) => onChange(event.target.checked),
        }),
        e('span', {className: 'ita-check-text'}, label),
      );
      const passwordShown = (id) => ctx.revealed?.[id] === true || ctx.revealField === id || (id === 'password' && ctx.showPassword === true);
      const togglePassword = (id) => {
        if (typeof ctx.toggleReveal === 'function') ctx.toggleReveal(id);
        else if (typeof ctx.togglePassword === 'function') ctx.togglePassword();
      };
      const eyeIcon = (off) => e('svg', {
        viewBox: '0 0 20 20', width: 16, height: 16, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      },
        e('path', {d: 'M1.8 10S4.9 4.6 10 4.6 18.2 10 18.2 10 15.1 15.4 10 15.4 1.8 10 1.8 10Z'}),
        e('circle', {cx: 10, cy: 10, r: 2.6}),
        off ? e('path', {d: 'm3.2 3.2 13.6 13.6'}) : null,
      );
      const passwordInput = (id, value, placeholder, disabled) => {
        const shown = passwordShown(id);
        return e('div', {className: 'ita-input-wrap'},
          e(Input, {
            id: ctrlId(id),
            value: value ?? '',
            placeholder,
            type: shown ? 'text' : 'password',
            disabled: disabled === true,
            'data-field': id,
            onChange: (next) => patch({[id]: next}),
          }),
          e('button', {
            type: 'button',
            className: 'ita-input-icon',
            'aria-label': shown ? '隐藏密码' : '显示密码',
            'aria-pressed': shown ? 'true' : 'false',
            title: shown ? '隐藏密码' : '显示密码',
            disabled: disabled === true,
            onClick: () => togglePassword(id),
          }, eyeIcon(shown)),
        );
      };

      /* ------------------------------ basic ------------------------------ */
      const basicFields = [
        field('数据库类型', 'dialect',
          editing
            ? e('div', {className: 'ita-hint', 'data-field': 'dialect'}, info.label)
            : e(Select, {
                id: ctrlId('dialect'),
                value: dialect,
                options: DB_DIALECT_OPTIONS.map((option) => ({...option, label: tr(option.label)})),
                'data-field': 'dialect',
                onChange: (next) => {
                  if (typeof ctx.onDialectChange === 'function') ctx.onDialectChange(next);
                  else patch({dialect: next});
                },
              }),
          {htmlFor: !editing, help: '数据库类型创建后不可更改；切换类型会重置本表单的专用字段。'},
        ),
        field('连接名称', 'name',
          input('name', form.name, (next) => patch({name: next}), {placeholder: '例如 生产库 / 本地 SQLite'}),
          {required: true, help: '名称只用于区分当前项目内的连接；同名连接会被拒绝。'},
        ),
      ];
      if (!network) {
        basicFields.push(field('数据库文件路径', 'file',
          pathInput('file', form.file, '本机绝对路径（按当前操作系统填写）', 'file', false),
          {wide: true, required: true, help: '只读打开，不会创建或修改文件；请使用本机绝对路径。'},
        ));
      } else if (dialect === 'oracle') {
        basicFields.push(field('连接标识类型', 'oracleConnectType', e(Select, {
          id: ctrlId('oracleConnectType'),
          value: oracleType,
          options: oracleConnectTypeOptions().map((option) => ({...option, label: tr(option.label)})),
          'data-field': 'oracleConnectType',
          onChange: (next) => {
            if (typeof ctx.onOracleConnectTypeChange === 'function') ctx.onOracleConnectTypeChange(next);
            else patch({oracleConnectType: next, oracleConnectTypeTouched: true});
          },
        }), {help: 'Service Name 与 SID 二选一；TNS Alias 由 tnsnames.ora 解析，需要 TNS 目录；自定义描述符可写 Easy Connect 或完整 DESCRIPTION。'}));
        if (oracleType === 'service') {
          basicFields.push(
            field('主机', 'host', input('host', form.host, (next) => patch({host: next}), {placeholder: 'localhost'}), {required: true}),
            field('端口', 'port', input('port', form.port, (next) => patch({port: next}), {placeholder: info.port}), {help: '留空使用默认端口 1521；TCPS 常用 2484。'}),
            field('Service Name', 'oracleService', input('oracleService', form.database, (next) => patch({database: next}), {placeholder: 'ORCLPDB1'}), {required: true, help: 'Oracle 服务名（Service Name），例如 ORCLPDB1。'}),
          );
        } else if (oracleType === 'sid') {
          basicFields.push(
            field('主机', 'host', input('host', form.host, (next) => patch({host: next}), {placeholder: 'localhost'}), {required: true}),
            field('端口', 'port', input('port', form.port, (next) => patch({port: next}), {placeholder: info.port}), {help: '留空使用默认端口 1521；TCPS 常用 2484。'}),
            field('SID', 'oracleSid', input('oracleSid', form.sid, (next) => patch({sid: next}), {placeholder: 'ORCL'}), {required: true, help: '按 SID 描述符连接；与 Service Name 二选一。'}),
          );
        } else if (oracleType === 'tns') {
          basicFields.push(field('TNS Alias', 'oracleTnsAlias',
            input('oracleTnsAlias', form.oracleTnsAlias, (next) => patch({oracleTnsAlias: next, oracleConnectTypeTouched: true}), {placeholder: 'ORCLPDB1'}),
            {wide: true, required: true, hint: '需要 tnsnames.ora；目录在「更多高级设置」中填写。', help: 'TNS Alias 的协议由 tnsnames.ora 决定，因此不能与 TCPS 组合。'},
          ));
        } else {
          basicFields.push(field('自定义连接描述符', 'oracleDescriptor', e('textarea', {
            id: ctrlId('oracleDescriptor'),
            className: 'ita-textarea',
            value: form.oracleConnectString ?? '',
            placeholder: 'tcps://host:2484/svc  (DESCRIPTION=...)',
            'data-field': 'oracleDescriptor',
            onChange: (event) => patch({oracleConnectString: event.target.value, oracleConnectTypeTouched: true}),
          }), {wide: true, required: true, help: 'Easy Connect 字符串或完整 DESCRIPTION；不要写入密码。'}));
        }
        basicFields.push(
          field('只读账号', 'user', input('user', form.user, (next) => patch({user: next}), {placeholder: 'readonly_user'}), {help: '建议使用只读账号；插件同时执行只读安全检查。'}),
          field('密码', 'password', passwordInput('password', form.password, '可选；留空则使用凭据引用', false), {help: '仅用于本次保存；勾选「记住密码」后写入 DSH 凭据，不写入项目配置或日志。'}),
        );
      } else {
        basicFields.push(
          field('主机', 'host', input('host', form.host, (next) => patch({host: next}), {placeholder: 'localhost'}), {required: true, help: '数据库主机名或 IP；TLS 身份验证会校验证书与该名称是否一致。'}),
          field('端口', 'port', input('port', form.port, (next) => patch({port: next}), {
            placeholder: info.port,
            disabled: dialect === 'sqlserver' && dbText(form.sqlserverInstance) !== '',
          }), {
            help: dialect === 'sqlserver' ? '命名实例由 SQL Server Browser 解析端口，因此固定端口不可用；清空命名实例可恢复端口连接。' : '留空使用上方显示的默认端口。',
            hint: dialect === 'sqlserver' && dbText(form.sqlserverInstance) !== '' ? '命名实例模式下不使用固定端口。' : undefined,
          }),
          field(dialect === 'oracle' ? '服务名' : '数据库', 'database', input('database', form.database, (next) => patch({database: next}), {placeholder: dialect === 'oracle' ? 'ORCLPDB1' : 'database'}), {help: '要连接的数据库名；Oracle 使用 Service Name。'}),
          field('只读账号', 'user', input('user', form.user, (next) => patch({user: next}), {placeholder: 'readonly_user'}), {help: '建议使用只读账号；插件同时执行只读安全检查。'}),
          field('密码', 'password', passwordInput('password', form.password, '可选；留空则使用凭据引用', false), {help: '仅用于本次保存；勾选「记住密码」后写入 DSH 凭据，不写入项目配置或日志。'}),
        );
      }
      if (network) {
        basicFields.push(field('记住密码', 'rememberPassword',
          checkRow('保存到 DSH 凭据', form.rememberPassword !== false, (checked) => patch({rememberPassword: checked}), false, 'rememberPassword'),
          {help: '勾选后密码写入 DSH 凭据并在后续查询中复用；不勾选则仅本次连接使用，不落盘。'},
        ));
      }

      /* ------------------------------ driver ----------------------------- */
      const options = driverOptions(dialect, ctx.capabilities);
      const activeDriver = options.find((option) => option.value === driverMode) ?? options[0];
      const driverStatusText = driverMode === 'native'
        ? '使用运行时内置驱动，无需本机客户端。'
        : '调用本机命令行客户端，需要客户端已安装且在 PATH 中或填写完整路径。';
      const driverFields = [
        field('驱动方式', 'driverMode', e(Select, {
          id: ctrlId('driverMode'),
          value: driverMode,
          options: options.map((option) => ({
            value: option.value,
            label: option.label,
            disabled: option.disabled === true,
          })),
          'data-field': 'driverMode',
          onChange: (next) => {
            if (typeof ctx.onDriverModeChange === 'function') ctx.onDriverModeChange(next);
            else patch({driverMode: next});
          },
        }), {
          wide: true,
          hint: driverMode === 'cli' ? '命令行兼容模式需要本机安装对应客户端。' : undefined,
          help: '内置驱动直接使用 Node 运行时依赖，行为与字段最完整；命令行兼容模式调用本机 mysql/psql/sqlcmd/sqlplus/sqlite3，适合旧版数据库或内置驱动不可用时。两种模式都不改变已保存的安全配置。',
        }),
        e('div', {className: 'ita-db-driver-status', 'data-field': 'driverStatus'},
          e('span', {className: 'ita-hint'}, driverStatusText),
          activeDriver?.reason === undefined || activeDriver.reason === '' ? null : e('span', {className: 'ita-hint'}, activeDriver.reason),
        ),
      ];
      if (network && driverMode === 'cli') {
        driverFields.push(field(info.cliLabel, 'command',
          input('command', form.command, (next) => patch({command: next}), {placeholder: info.cliPlaceholder}),
          {wide: true, help: '留空则从系统 PATH 查找；仅命令行兼容模式使用，切换回内置驱动时该值会保留。'},
        ));
      }
      if (dialect === 'oracle') {
        driverFields.push(field('Oracle 网络协议', 'oracleTlsMode', e(Select, {
          id: ctrlId('oracleTlsMode'),
          value: form.oracleTlsMode ?? 'required',
          options: tlsModeOptions('oracle').map((option) => ({...option, label: tr(option.label)})),
          'data-field': 'oracleTlsMode',
          onChange: (next) => {
            patch({oracleTlsMode: next, oracleTlsModeTouched: true});
          },
        }), {
          wide: true,
          help: '普通 TCP 不加密；TCPS 仅加密；TCPS + 服务端 DN 会校验证书身份。仅对内置驱动生效，命令行兼容模式由 SQL*Plus 自身配置决定。',
        }));
        if ((form.oracleTlsMode ?? 'required') === 'required') {
          driverFields.push(e('p', {className: 'ita-db-note ita-db-note--warn ita-db-span'}, 'TCPS 仅加密，不验证服务端 DN；需要身份验证时请选择「TCPS + 验证服务端 DN」。'));
        }
        if (dbText(form.port) === '1521' && (form.oracleTlsMode ?? 'required') !== 'disabled') {
          driverFields.push(e('div', {className: 'ita-db-status-line ita-db-span', 'data-field': 'oracleTcpsPort'},
            e('span', {className: 'ita-hint'}, 'TCPS 常用端口为 2484；当前端口仍为 1521。'),
            Btn({children: '切换到 2484', kind: 'ghost', onClick: () => patch({port: '2484'})}),
          ));
        }
      }

      /* -------------------------------- tls ------------------------------ */
      let tlsFields = null;
      if (network && dialect === 'oracle') {
        const oracleTlsMode = form.oracleTlsMode ?? 'required';
        const cli = driverMode !== 'native';
        const transportLabel = cli ? 'CLI（由客户端决定）' : (oracleTlsMode === 'verify-dn' ? 'TCPS + DN' : oracleTlsMode === 'required' ? 'TCPS' : 'TCP');
        tlsFields = [
          e('div', {className: 'ita-db-driver-status ita-db-span'},
            e('span', {className: 'ita-hint'}, '传输协议'),
            dbBadge(transportLabel, oracleTlsMode === 'verify-dn' && !cli ? 'ok' : (oracleTlsMode === 'disabled' && !cli ? 'warn' : undefined)),
          ),
          cli ? e('p', {className: 'ita-db-note ita-db-span'}, '命令行兼容模式不接管证书；TLS 配置会保留，切回内置驱动后继续生效。') : null,
          oracleTlsMode !== 'disabled' ? field('Oracle Wallet 目录', 'oracleWalletPath',
            e('div', {className: 'ita-db-inline'},
              e(Input, {
                id: ctrlId('oracleWalletPath'),
                value: form.oracleWalletPath ?? '',
                placeholder: '本机 Wallet 目录绝对路径或 SYSTEM',
                disabled: cli,
                'data-field': 'oracleWalletPath',
                onChange: (next) => patch({oracleWalletPath: next}),
              }),
              Btn({
                children: '浏览',
                kind: 'ghost',
                disabled: cli,
                'aria-label': '浏览 Wallet 目录',
                onClick: () => { if (typeof ctx.pickDirectory === 'function') ctx.pickDirectory('oracleWalletPath'); },
              }),
              Btn({
                children: 'SYSTEM',
                kind: 'ghost',
                disabled: cli,
                'aria-label': '使用系统信任根（SYSTEM）',
                onClick: () => patch({oracleWalletPath: 'SYSTEM'}),
              }),
            ),
            {wide: true, help: 'Wallet 目录用于私有 CA；填 SYSTEM 使用操作系统信任根。只读取路径，不读取或记录 Wallet 内容。'},
          ) : null,
          oracleTlsMode === 'verify-dn' ? field('Oracle 服务端证书 DN', 'oracleServerDn',
            input('oracleServerDn', form.oracleServerDn, (next) => patch({oracleServerDn: next}), {placeholder: 'CN=..., O=..., C=...', disabled: cli}),
            {wide: true, help: '必须与服务器证书的 DN 完全一致；不会记录证书内容。'},
          ) : null,
        ].filter(Boolean);
      } else if (network) {
        const cli = driverMode !== 'native';
        const effectiveTls = form.tlsMode ?? (dialect === 'sqlserver' ? 'verify-identity' : 'disabled');
        const hideCertificateFields = effectiveTls === 'disabled' && cli === false;
        tlsFields = [
          field('TLS 模式', 'tlsMode', e(Select, {
            id: ctrlId('tlsMode'),
            value: effectiveTls,
            options: tlsModeOptions(dialect).map((option) => ({...option, label: option.label})),
            disabled: cli,
            'data-field': 'tlsMode',
            onChange: (next) => patch({tlsMode: next, tlsModeTouched: true}),
          }), {
            wide: true,
            help: dialect === 'sqlserver'
              ? '禁用不加密；仅加密不验证证书；验证身份会校验 CA 证书链与服务器主机名。当前驱动不支持「只验证 CA、不验证主机名」。'
              : '禁用不加密；仅加密不验证证书；验证 CA 只校验证书链；验证身份同时校验证书链与主机名（推荐）。',
          }),
          effectiveTls === 'required' ? e('p', {className: 'ita-db-note ita-db-note--warn ita-db-span'}, '仅加密：不验证服务端证书，无法防止服务器冒充。') : null,
          effectiveTls === 'disabled' ? e('p', {className: 'ita-db-note ita-db-note--warn ita-db-span'}, '未启用 TLS：凭据与查询结果可能以明文传输。') : null,
          effectiveTls === 'verify-ca' ? e('p', {className: 'ita-db-note ita-db-span'}, '验证证书链，但不校验主机名。') : null,
          cli ? e('p', {className: 'ita-db-note ita-db-span'}, '命令行兼容模式不接管证书；TLS 配置会保留，切回内置驱动后继续生效。') : null,
          hideCertificateFields ? null : field(dialect === 'sqlserver' ? 'SQL Server 服务器名称（serverName）' : 'TLS 服务器名称', 'tlsServerName',
            input('tlsServerName', form.tlsServerName, (next) => patch({tlsServerName: next}), {placeholder: 'db.internal', disabled: cli}),
            {wide: true, help: '证书主机名与连接地址不一致时使用，例如经 SSH 隧道或负载均衡。'},
          ),
          hideCertificateFields ? null : field('CA 证书路径', 'tlsCaPath',
            pathInput('tlsCaPath', form.tlsCaPath, '本机 CA 证书绝对路径', 'file', cli),
            {wide: true, help: '留空使用系统信任根；只读取文件，不记录证书内容。'},
          ),
          hideCertificateFields || dialect === 'sqlserver' ? null : field('客户端证书路径', 'tlsCertPath',
            pathInput('tlsCertPath', form.tlsCertPath, '本机客户端证书绝对路径', 'file', cli),
            {help: '双向 TLS 使用；与客户端私钥成对提供。'},
          ),
          hideCertificateFields || dialect === 'sqlserver' ? null : field('客户端私钥路径', 'tlsKeyPath',
            pathInput('tlsKeyPath', form.tlsKeyPath, '本机客户端私钥绝对路径', 'file', cli),
            {help: '双向 TLS 使用；与客户端证书成对提供，私钥内容不会写入日志。'},
          ),
          hideCertificateFields || dialect === 'sqlserver' ? null : field('私钥口令', 'tlsKeyPassphrase',
            passwordInput('tlsKeyPassphrase', form.tlsKeyPassphrase ?? '', '留空表示私钥无口令', cli),
            {help: '仅用于本次「测试连接」，不会写入连接配置；长期使用请填写私钥口令凭据引用。'},
          ),
          hideCertificateFields || dialect === 'sqlserver' ? null : field('私钥口令凭据引用', 'tlsKeyPassphraseRef',
            input('tlsKeyPassphraseRef', form.tlsKeyPassphraseRef, (next) => patch({tlsKeyPassphraseRef: next}), {placeholder: '本机私钥口令凭据引用（字母、数字、下划线）', disabled: cli}),
            {help: '可选；私钥口令已保存时为 DSH 凭据引用，与私钥路径成对使用。'},
          ),
        ].filter(Boolean);
        if (dialect === 'sqlserver' && cli) {
          tlsFields.push(e('div', {className: 'ita-db-span'},
            checkRow(
              '信任服务器证书（仅命令行兼容模式；用于自签名测试环境）',
              form.trustServerCertificate === true,
              (checked) => patch({trustServerCertificate: checked}),
              false,
              'trustServerCertificate',
            ),
          ));
        }
      }

      /* -------------------------------- ssh ------------------------------ */
      let sshFields = null;
      if (network) {
        if (form.sshTunnel !== true) {
          sshFields = [e('p', {className: 'ita-db-note'}, '启用后配置跳板机、凭据与主机指纹；SSH 账号与数据库账号分开保存。')];
        } else {
          sshFields = [
            field('SSH 主机', 'sshHost', input('sshHost', form.sshHost, (next) => patch({sshHost: next}), {placeholder: '跳板机地址'}), {required: true, help: '跳板机的主机名或 IP。'}),
            field('SSH 端口', 'sshPort', input('sshPort', form.sshPort, (next) => patch({sshPort: next}), {placeholder: '22'}), {help: '默认 22。'}),
            field('SSH 用户名', 'sshUser', input('sshUser', form.sshUser, (next) => patch({sshUser: next}), {placeholder: 'jump_user'}), {required: true}),
            field('SSH 认证方式', 'sshAuthMode', e(Select, {
              id: ctrlId('sshAuthMode'),
              value: form.sshAuthMode === 'privateKey' ? 'privateKey' : 'password',
              options: [
                {value: 'password', label: tr('密码认证')},
                {value: 'privateKey', label: tr('私钥认证')},
              ],
              'data-field': 'sshAuthMode',
              onChange: (next) => patch({sshAuthMode: next}),
            }), {help: '密码认证把 SSH 密码保存为 DSH 凭据；私钥认证需要本机可读的私钥文件。'}),
            form.sshAuthMode === 'privateKey'
              ? field('SSH 私钥文件', 'sshPrivateKeyPath',
                  pathInput('sshPrivateKeyPath', form.sshPrivateKeyPath, '本机私钥绝对路径', 'file', false),
                  {wide: true, required: true, help: '本机可读的绝对路径；私钥内容不会进入日志。'},
                )
              : field('SSH 密码', 'sshPassword', passwordInput('sshPassword', form.sshPassword, '留空表示沿用已保存的 SSH 密码', false), {hint: '保存到 DSH 凭据，不写入项目配置。', help: '与数据库密码无关；保存后可在后续连接中复用。'}),
            form.sshAuthMode === 'privateKey'
              ? field('私钥口令', 'sshPassphrase', passwordInput('sshPassphrase', form.sshPassphrase ?? '', '留空表示私钥无口令或沿用已保存口令', false), {hint: '保存到 DSH 凭据，不写入项目配置。', help: '加密私钥必填；保存为 DSH 凭据，不写入项目配置。'})
              : null,
            field('SSH 主机指纹', 'sshHostFingerprint', e('div', {className: 'ita-db-inline'},
              e(Input, {
                id: ctrlId('sshHostFingerprint'),
                value: form.sshHostFingerprint ?? '',
                placeholder: 'SHA256:...',
                'data-field': 'sshHostFingerprint',
                onChange: (next) => patch({sshHostFingerprint: next}),
              }),
              Btn({
                children: busy === 'ssh-probe' ? e(Spinner) : '获取指纹',
                kind: 'ghost',
                disabled: busy !== '',
                'aria-busy': busy === 'ssh-probe',
                onClick: () => { if (typeof ctx.probeFingerprint === 'function') ctx.probeFingerprint(); },
              }),
            ), {wide: true, hint: '未知主机密钥不会被自动信任；首次连接请先获取指纹。', help: '指纹用于确认跳板机身份，防止中间人；点击「获取指纹」后核对再保存。'}),
            field('远端数据库主机', 'sshRemoteHost', input('sshRemoteHost', form.sshRemoteHost, (next) => patch({sshRemoteHost: next}), {placeholder: '数据库内网地址'}), {help: '可选；留空使用上方数据库主机名。'}),
            field('远端数据库端口', 'sshRemotePort', input('sshRemotePort', form.sshRemotePort, (next) => patch({sshRemotePort: next}), {placeholder: '留空沿用数据库端口'}), {help: '可选；留空使用上方数据库端口。'}),
            field('SSH 连接超时（毫秒）', 'sshConnectTimeoutMs', input('sshConnectTimeoutMs', form.sshConnectTimeoutMs, (next) => patch({sshConnectTimeoutMs: next}), {placeholder: '15000'}), {help: '1000-120000；默认 15000。'}),
          ].filter(Boolean);
        }
      }

      /* ----------------------------- advanced ---------------------------- */
      let advancedFields = null;
      if (network) {
        advancedFields = [
          field('连接超时（毫秒）', 'connectTimeoutMs', input('connectTimeoutMs', form.connectTimeoutMs, (next) => patch({connectTimeoutMs: next}), {placeholder: '10000'}), {help: '1000-120000；留空使用宿主默认值。'}),
          field('查询超时（毫秒）', 'queryTimeoutMs', input('queryTimeoutMs', form.queryTimeoutMs, (next) => patch({queryTimeoutMs: next}), {placeholder: '30000'}), {help: '1000-600000；留空使用宿主默认值。'}),
        ];
        if (dialect !== 'mysql') {
          advancedFields.push(field('默认 Schema', 'schema', input('schema', form.schema, (next) => patch({schema: next}), {placeholder: 'public / dbo'}), {help: 'PostgreSQL / SQL Server / Oracle 的默认 schema；MySQL 不支持该字段。'}));
        }
        const allowedParams = DB_CUSTOM_PARAM_KEYS[dialect];
        if (allowedParams !== undefined) {
          advancedFields.push(field('自定义连接参数', 'customParams',
            e('div', {className: 'ita-db-params', role: 'group', 'aria-label': '自定义连接参数'},
              allowedParams.map((key) => e('div', {className: 'ita-db-param', key},
                e('span', {className: 'ita-db-param-key', raw: true}, key),
                e(Input, {
                  id: ctrlId(`customParams.${key}`),
                  value: form.customParams?.[key] ?? '',
                  'data-field': `customParams.${key}`,
                  'aria-label': key,
                  onChange: (next) => patch({customParams: {...(form.customParams ?? {}), [key]: next}}),
                }),
              )),
            ),
            {
              wide: true,
              htmlFor: false,
              help: e(React.Fragment, null, '仅支持：', e('code', {raw: true}, allowedParams.join('、')), '。值会传给内置驱动；未知参数会被服务端拒绝。'),
            },
          ));
        }
        advancedFields.push(field('凭据引用', 'passwordRef',
          input('passwordRef', form.passwordRef, (next) => patch({passwordRef: next}), {placeholder: 'app_db'}),
          {help: '与基础信息中的密码二选一；只能使用字母、数字、下划线，且以字母或下划线开头。'},
        ));
        if (dialect === 'oracle') {
          advancedFields.push(field('TNS 配置目录', 'oracleConfigDir',
            pathInput('oracleConfigDir', form.oracleConfigDir, '本机 TNS_ADMIN 目录绝对路径', 'directory', false),
            {wide: true, help: 'TNS Alias 需要 tnsnames.ora 所在目录。'},
          ));
        }
        if (dialect === 'sqlserver') {
          advancedFields.push(
            field('命名实例', 'sqlserverInstance', input('sqlserverInstance', form.sqlserverInstance, (next) => patch({sqlserverInstance: next}), {placeholder: 'SQLEXPRESS'}), {help: '填写实例名后不再使用固定端口；留空则使用端口。'}),
            field('认证方式', 'sqlserverAuthMode', e(Select, {
              id: ctrlId('sqlserverAuthMode'),
              value: 'sql',
              options: [
                {value: 'sql', label: tr('SQL Server 身份验证')},
                {value: 'windows', label: tr('Windows 集成认证（当前驱动不支持）'), disabled: true},
              ],
              'data-field': 'sqlserverAuthMode',
              onChange: () => {},
            }), {help: 'tedious 不提供 SSPI 集成认证，当前只支持 SQL 登录。'}),
          );
        }
      }

      if (Array.isArray(sshFields) && ctx.sshError !== null && ctx.sshError !== undefined) {
        sshFields.push(e('div', {className: 'ita-db-span'}, e(ErrorWithAsk, {error: ctx.sshError, project: ctx.project, bridge: ctx.bridge})));
      }

      const summaries = sectionSummaries(form, ctx.capabilities);
      const sections = [];
      sections.push(dbSection('basic', DB_SECTION_TITLES.basic, summaries.basic, undefined,
        e('div', {className: 'ita-db-grid'}, ...basicFields),
        {static: true, open: true, error: sectionHasError('basic')},
      ));
      sections.push(dbSection('driver', DB_SECTION_TITLES.driver, summaries.driver, undefined,
        e('div', {className: 'ita-db-grid'}, ...driverFields),
        {open: sectionOpen('driver'), error: sectionHasError('driver'), onToggle: () => toggle('driver')},
      ));
      if (network) {
        sections.push(dbSection('tls', DB_SECTION_TITLES.tls, summaries.tls, undefined,
          e('div', {className: 'ita-db-grid'}, ...tlsFields),
          {open: sectionOpen('tls'), error: sectionHasError('tls'), onToggle: () => toggle('tls')},
        ));
        // The SSH switch lives in the section header so the section costs no
        // extra row when it is off, and its state is visible while collapsed.
        sections.push(dbSection('ssh', DB_SECTION_TITLES.ssh, summaries.ssh, undefined,
          e('div', {className: 'ita-db-grid'}, ...sshFields),
          {
            open: sectionOpen('ssh'),
            error: sectionHasError('ssh'),
            onToggle: () => toggle('ssh'),
            headerExtra: e('label', {className: 'ita-db-sec-switch', 'data-field': 'sshTunnel'},
              e('input', {
                type: 'checkbox',
                className: 'ita-checkbox',
                checked: form.sshTunnel === true,
                onChange: (event) => patch({sshTunnel: event.target.checked}),
              }),
              e('span', {className: 'ita-check-text'}, '启用'),
            ),
          },
        ));
        sections.push(dbSection('advanced', DB_SECTION_TITLES.advanced, summaries.advanced, undefined,
          e('div', {className: 'ita-db-grid'}, ...advancedFields),
          {open: sectionOpen('advanced'), error: sectionHasError('advanced'), onToggle: () => toggle('advanced')},
        ));
      }

      return e('div', {className: 'ita-db-form', 'data-view': 'connection-form'},
        e('div', {className: 'ita-db-conn-head'},
          e('div', {className: 'ita-db-conn-main'},
            e('strong', {className: 'ita-db-form-title'}, editing ? '编辑数据库连接' : '新建数据库连接'),
            editing ? null : e('p', {className: 'ita-hint'}, '新连接建议使用只读数据库账号；插件同时执行只读安全检查。'),
          ),
          e('div', {className: 'ita-db-conn-summary', 'data-field': 'connectionSummary'},
            e('span', {className: 'ita-hint'}, '当前连接方式'),
            e('span', {className: 'ita-db-summary'}, ...dbSummaryChildren(connectionSummary(form))),
          ),
        ),
        ...sections,
        ctx.pendingError === true ? e('p', {className: 'ita-err'}, '请先修正标红的字段，再测试或保存。') : null,
        ctx.saveError === null || ctx.saveError === undefined ? null : e('div', {className: 'ita-db-form-error'}, e(ErrorWithAsk, {error: ctx.saveError, project: ctx.project, bridge: ctx.bridge})),
        e('div', {className: 'ita-db-actions'},
          Btn({
            children: busy === 'db-test' ? e(Spinner) : '测试连接',
            disabled: busy !== '',
            'aria-busy': busy === 'db-test',
            onClick: () => { if (typeof ctx.onTest === 'function') ctx.onTest(); },
          }),
          Btn({
            children: busy === 'db-save' ? e(Spinner) : '保存连接',
            kind: 'primary',
            disabled: busy !== '',
            'aria-busy': busy === 'db-save',
            onClick: () => { if (typeof ctx.onSave === 'function') ctx.onSave(); },
          }),
          Btn({
            children: '取消编辑',
            kind: 'ghost',
            disabled: busy !== '',
            onClick: () => { if (typeof ctx.onCancel === 'function') ctx.onCancel(); },
          }),
          e('span', {className: 'ita-hint'}, '测试连接不会保存配置或凭据；保存连接不会自动验证连接。'),
        ),
        dbTestResultView(ctx.testResult, ctx.testStale === true, ctx.onSwitchDriver, {project: ctx.project, bridge: ctx.bridge}, ctx.dialect),
      );
    }

    function formatResultTime(value) {
      if (typeof value !== 'string' || value === '') return '';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return value;
      const pad = (number) => String(number).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    function Page(props) {
      const [projectId, setProjectId] = useState(() => readStore(STORE_KEY, ''));
      const [explicitNoProject, setExplicitNoProject] = useState(false);
      const [settingsOpen, setSettingsOpen] = useState(false);
      const [busy, setBusy] = useState('');
      const [error, setError] = useState(null);
      const [notice, setNotice] = useState(null);
      const [, setLocaleTick] = useState(0);
      const localeService = props?.bridge?.locale;
      useEffect(() => {
        if (localeService === undefined || localeService === null || typeof localeService.subscribe !== 'function') return undefined;
        const readActive = () => {
          const snapshot = typeof localeService.getSnapshot === 'function' ? localeService.getSnapshot() : null;
          if (snapshot !== null && snapshot !== undefined) return normalizeLocale(snapshot.active);
          const current = localeService.current;
          return normalizeLocale(typeof current === 'function' ? current() : current);
        };
        activeLocale = readActive();
        try {
          return localeService.subscribe(() => {
            activeLocale = readActive();
            setLocaleTick((value) => value + 1);
          });
        } catch {
          return undefined;
        }
      }, [localeService]);
      const [goal, setGoal] = useState('');
      const [detail, setDetail] = useState(null);
      const [exportInfo, setExportInfo] = useState({});
      const [dirDraft, setDirDraft] = useState('');
      const [dbForm, setDbForm] = useState(() => blankDatabaseForm('mysql'));
      const [editingSourceId, setEditingSourceId] = useState(null);
      const [connectionsOpen, setConnectionsOpen] = useState(false);
      const [deliveryOpen, setDeliveryOpen] = useState(false);
      const dbCardRef = useRef(null);
      const [dbSections, setDbSections] = useState(() => ({...DB_DEFAULT_OPEN_SECTIONS}));
      const [dbFieldErrors, setDbFieldErrors] = useState({});
      const [dbTestResult, setDbTestResult] = useState(null);
      const [dbTestFingerprint, setDbTestFingerprint] = useState(null);
      const [dbRevealed, setDbRevealed] = useState({});
      const [dbFileBrowser, setDbFileBrowser] = useState(null);
      const [dbSaveError, setDbSaveError] = useState(null);
      const [dbSshError, setDbSshError] = useState(null);
      const [connectionErrors, setConnectionErrors] = useState({});
      const [copyError, setCopyError] = useState(null);
      const [outputDirError, setOutputDirError] = useState(null);
      const [resultErrors, setResultErrors] = useState({});
      const [resultsCardError, setResultsCardError] = useState(null);
      const [askError, setAskError] = useState(null);
      const [copyOpen, setCopyOpen] = useState(false);
      const [copyGroups, setCopyGroups] = useState(null);
      const [copyBusy, setCopyBusy] = useState('');
      const [copyLoading, setCopyLoading] = useState(false);
      const [openingResultId, setOpeningResultId] = useState(null);

      // Never call a hook conditionally. DSH may provide props.useSessions on
      // some renders only; calling it here shifted every later hook slot and
      // produced React #311 (blank panel) on project switch / session switch.
      // The workbench writes the binding when it creates or reuses a session.
      const storedSessionId = projectId === '' ? '' : readStore(SESSION_KEY(projectId), '');
      const sessionId = typeof storedSessionId === 'string' ? storedSessionId : '';

      const loader = useCallback(() => post('overview', {
        projectId: projectId || undefined,
        sessionId: sessionId || undefined,
        noProject: explicitNoProject,
      }), [projectId, sessionId, explicitNoProject]);
      const [state, reload] = useApiState(loader, [loader]);
      const overview = state.payload === null ? undefined : state.payload;
      const project = explicitNoProject ? null : (overview?.project ?? null);
      const switching = projectId !== '' && project !== null && project.id !== projectId;
      const databases = (overview?.sources ?? []).filter((source) => source.kind === 'database');
      const connectionTypes = [...new Set(databases.map((source) => {
        const dialect = normalizeDbDialect(source.dialect);
        return DB_FORM_DEFAULTS[dialect]?.label ?? source.dialect;
      }).filter((label) => typeof label === 'string' && label !== ''))];
      const connectionsSummary = databases.length === 0
        ? t('common.none')
        : connectionTypes.slice(0, 4).join(' · ') + (connectionTypes.length > 4 ? ' …' : '');
      const sqliteNative = overview?.driverCapabilities?.sqlite?.native ?? {available: false, reason: tr('宿主尚未返回 SQLite 内置驱动能力信息。')};
      const mysqlNative = overview?.driverCapabilities?.mysql?.native ?? {available: false, authorized: false, reason: tr('宿主尚未返回 MySQL 内置驱动能力信息。')};
      const postgresNative = overview?.driverCapabilities?.postgres?.native ?? {available: false, authorized: false, reason: tr('宿主尚未返回 PostgreSQL 内置驱动能力信息。')};
      const oracleNative = overview?.driverCapabilities?.oracle?.native ?? {available: false, authorized: false, reason: tr('宿主尚未返回 Oracle 内置驱动能力信息。')};
      const mysqlDriverVisible = mysqlNative.authorized === true || dbForm.driverMode === 'native';
      const postgresDriverVisible = postgresNative.authorized === true || dbForm.driverMode === 'native';
      const oracleDriverVisible = oracleNative.authorized === true || dbForm.driverMode === 'native';
      const outputDir = overview?.assistant?.outputDir ?? '';
      // Host-computed hint (never auto-saved): the placeholder must describe the
      // machine that writes the files, not the browser's platform.
      const suggestedOutputDir = overview?.assistant?.suggestedOutputDir ?? '';
      const [resultPage, setResultPage] = useState(1);
      const [pageData, setPageData] = useState(null);
      const [resultsTick, setResultsTick] = useState(0);
      const [resultsError, setResultsError] = useState(null);
      const pageResults = pageData?.items ?? overview?.assistant?.results ?? [];
      // A deleted or not-yet-selected project must not keep the previous
      // project's result count: the header badge reads state that the overview
      // refresh does not necessarily clear, so it is derived from the project
      // identity instead of a stale page payload.
      const totalResults = project === null ? 0 : (pageData?.total ?? (overview?.assistant?.results ?? []).length);

      useEffect(() => {
        if (project?.id === undefined) return undefined;
        setResultPage(1);
        setPageData(null);
        setResultsError(null);
        // A different project must not inherit the previous project's draft
        // question, directory, connection form, dialogs or errors.
        setGoal('');
        setDirDraft('');
        setDbForm(blankDatabaseForm('mysql', overview?.driverCapabilities));
        setEditingSourceId(null);
        setSettingsOpen(false);
        setConnectionsOpen(false);
        setDeliveryOpen(false);
        setDetail(null);
        setError(null);
        setNotice(null);
        setDbSaveError(null);
        setDbSshError(null);
        setConnectionErrors({});
        setCopyError(null);
        setOutputDirError(null);
        setResultErrors({});
        setResultsCardError(null);
        setAskError(null);
        return undefined;
      }, [project?.id]);

      useEffect(() => {
        if (!settingsOpen) return undefined;
        // Opening add/edit can happen far down a long connection list. Bring the
        // card (and therefore the form) back into view instead of asking the
        // user to scroll up manually. Respect reduced-motion preferences.
        setConnectionsOpen(true);
        let second = 0;
        const first = requestAnimationFrame(() => {
          second = requestAnimationFrame(() => {
            const target = dbCardRef.current;
            if (target === null) return;
            const reduce = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
              && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            target.scrollIntoView({block: 'start', behavior: reduce ? 'auto' : 'smooth'});
          });
        });
        return () => {
          cancelAnimationFrame(first);
          if (second !== 0) cancelAnimationFrame(second);
        };
      }, [settingsOpen, editingSourceId]);

      useEffect(() => {
        setDirDraft(outputDir);
      }, [project?.id, outputDir]);

      useEffect(() => {
        if (project?.id === undefined) return undefined;
        let alive = true;
        post('assistant.results', {projectId: project.id, page: resultPage, pageSize: 10})
          .then((page) => { if (alive) { setPageData(page); setResultsError(null); } })
          .catch((failure) => { if (alive) setResultsError(failure); });
        return () => { alive = false; };
      }, [project?.id, resultPage, resultsTick]);

      useEffect(() => {
        if (project?.id !== undefined && project.id !== projectId) {
          setProjectId(project.id);
          setStoredProject(project.id);
        }
      }, [project?.id]);

      const act = async (label, action, onError) => {
        setBusy(label); setError(null);
        try {
          await action();
          await reload();
          setResultsTick((tick) => tick + 1);
        } catch (failure) {
          if (typeof onError === 'function') onError(failure);
          else setError(failure);
        } finally {
          setBusy('');
        }
      };

      const refresh = (nextProjectId) => {
        if (nextProjectId === null || nextProjectId === '') {
          setProjectId('');
          setStoredProject(null);
          setExplicitNoProject(true);
          return;
        }
        setExplicitNoProject(false);
        setProjectId(nextProjectId);
        setStoredProject(nextProjectId);
      };

      const openCopyConnections = async () => {
        if (project === null) return;
        setCopyOpen(true); setCopyGroups(null); setCopyLoading(true); setCopyError(null);
        try {
          setCopyGroups(await post('source.copy-candidates', {projectId: project.id}));
        } catch (failure) {
          // Keep null so the modal shows a retryable error, not a false
          // "no other projects" empty state.
          setCopyGroups(null);
          setCopyError(failure);
        } finally {
          setCopyLoading(false);
        }
      };

      const copyConnection = async (group, source) => {
        setCopyBusy(source.sourceId); setCopyError(null);
        try {
          const created = await post('source.copy', {
            projectId: project.id, fromProjectId: group.project.id, sourceId: source.sourceId,
          });
          await post('source.test', {projectId: project.id, sourceId: created.id}).catch(() => null);
          setCopyOpen(false);
          setNotice(tf('copiedConnection', {name: created.name}));
          await reload();
        } catch (failure) {
          setCopyError(failure);
        } finally {
          setCopyBusy('');
        }
      };

      const resetDbForm = () => {
        setDbForm(blankDatabaseForm('mysql', overview?.driverCapabilities));
        setEditingSourceId(null);
        setDbFieldErrors({});
        setDbTestResult(null);
        setDbTestFingerprint(null);
        setDbRevealed({});
        setDbSections({...DB_DEFAULT_OPEN_SECTIONS});
        setDbSaveError(null);
        setDbSshError(null);
      };

      const patchDbForm = (next) => {
        setDbForm(next);
        if (Object.keys(dbFieldErrors).length > 0) setDbFieldErrors({});
        setDbSaveError(null);
        setDbSshError(null);
      };

      const validateDbFormOrReport = () => {
        const errors = validateConnectionForm(dbForm);
        if (errors.length === 0) {
          setDbFieldErrors({});
          return true;
        }
        setDbFieldErrors(dbErrorMap(errors));
        setDbSections((current) => ({...current, ...dbOpenSectionsFor(errors)}));
        return false;
      };

      const changeDbDialect = (dialect) => {
        const nextDialect = normalizeDbDialect(dialect);
        const base = blankDatabaseForm(nextDialect, overview?.driverCapabilities);
        setDbForm((current) => {
          const currentDialect = normalizeDbDialect(current.dialect);
          const nameWasDefault = current.name === DB_FORM_DEFAULTS[currentDialect]?.label
            || current.name === DB_FORM_DEFAULTS[normalizeDbDialect(current.dialect)]?.label;
          return {
            ...base,
            name: nameWasDefault ? base.name : current.name,
            editingSourceId: current.editingSourceId ?? null,
          };
        });
        setDbFieldErrors({});
        setDbTestResult(null);
        setDbTestFingerprint(null);
        setDbSaveError(null);
        setDbSshError(null);
      };

      const changeDbDriverMode = (mode) => {
        setDbForm((current) => {
          const next = {...current, driverMode: mode === 'native' ? 'native' : 'cli'};
          if (next.driverMode === 'native' && next.dialect === 'postgres' && (next.tlsMode ?? 'disabled') === 'disabled') next.tlsMode = 'required';
          if (next.driverMode === 'native' && next.dialect === 'oracle' && (next.oracleTlsMode ?? 'disabled') === 'disabled') next.oracleTlsMode = 'required';
          return next;
        });
        setDbTestResult(null);
        setDbTestFingerprint(null);
        setDbSaveError(null);
        setDbSshError(null);
      };

      const changeOracleConnectType = (type) => {
        setDbForm((current) => ({...current, oracleConnectType: type, oracleConnectTypeTouched: true, oracleLegacyInherited: false}));
        setDbTestResult(null);
        setDbTestFingerprint(null);
        setDbSaveError(null);
        setDbSshError(null);
      };

      const pickDbDirectory = async (field) => {
        try {
          const picked = await props?.bridge?.pickDirectory?.();
          if (typeof picked === 'string' && picked !== '') {
            setDbForm((current) => ({...current, [field]: picked}));
            setDbFieldErrors((current) => {
              const next = {...current};
              delete next[field];
              return next;
            });
          }
        } catch (failure) {
          // A directory picker failure belongs to the field that opened it.
          setDbFieldErrors((current) => ({...current, [field]: failure instanceof Error ? failure.message : String(failure)}));
        }
      };

      const browseDbPath = async (path) => {
        setDbFileBrowser((current) => (current === null ? current : {...current, loading: true, error: null, manual: typeof path === 'string' ? path : current.manual}));
        try {
          const service = props?.bridge?.uiWorkspace;
          if (service === undefined || service === null || typeof service.listDirectory !== 'function') {
            throw new Error(tr('当前环境不支持文件浏览；请手动输入本机绝对路径。'));
          }
          const listing = await service.listDirectory(path === '' ? undefined : path);
          setDbFileBrowser((current) => (current === null
            ? current
            : {...current, ...normaliseDbListing(listing, path), loading: false, error: null}));
        } catch (failure) {
          const raw = failure instanceof Error ? failure.message : String(failure);
          // A DSH build whose workspace picker only serves the native directory
          // picker cannot list directories in-app. Show the localised manual-path
          // hint instead of the raw English capability error string, and stop
          // offering the in-app browser: a "Go" button that can never succeed is
          // worse than no button.
          const unavailable = /directory-picker\/unavailable|needs the browse capability|browse capability|not supported|unsupported|不支持/u.test(raw);
          setDbFileBrowser((current) => (current === null
            ? current
            : unavailable
              ? {...current, loading: false, entries: [], unavailable: true, error: tr('当前环境不支持文件浏览；请手动输入本机绝对路径。')}
              : {...current, loading: false, error: raw}));
        }
      };

      const openDbFileBrowser = (field) => {
        setDbFileBrowser({field, path: '', manual: '', entries: null, loading: true, error: null, unavailable: false});
        browseDbPath('');
      };

      const chooseDbBrowserEntry = (entry) => {
        if (dbFileBrowser === null) return;
        if (entry.type === 'dir') {
          browseDbPath(entry.path);
          return;
        }
        setDbForm((current) => ({...current, [dbFileBrowser.field]: entry.path}));
        setDbFieldErrors((current) => {
          const next = {...current};
          delete next[dbFileBrowser.field];
          return next;
        });
        setDbFileBrowser(null);
      };

      const testDraftConnection = async () => {
        if (busy !== '' || project === null) return;
        setError(null);
        setDbSaveError(null);
        setDbSshError(null);
        setNotice(null);
        if (!validateDbFormOrReport()) return;
        setBusy('db-test');
        try {
          const result = await post('source.test-draft', {
            projectId: project.id,
            ...(editingSourceId === null ? {} : {sourceId: editingSourceId}),
            ...buildDraftTestPayload(dbForm),
          });
          setDbTestResult(result);
          setDbTestFingerprint(connectionFingerprint(dbForm));
          // A failed test is a result, not a page error: it is rendered once
          // inside the test panel. Writing it to the page-level error would
          // duplicate it in the global banner and the query-results card.
        } catch (failure) {
          setDbTestResult({ok: false, error: {category: 'other', message: failure instanceof Error ? failure.message : String(failure), hint: ''}});
          setDbTestFingerprint(connectionFingerprint(dbForm));
        } finally {
          setBusy('');
        }
      };

      const probeDraftFingerprint = async () => {
        if (project === null || busy !== '') return;
        setDbSshError(null);
        if (!validateDbFormOrReport()) return;
        setBusy('ssh-probe');
        try {
          const result = await post('source.ssh-host-key-draft', {
            projectId: project.id,
            ...(editingSourceId === null ? {} : {sourceId: editingSourceId}),
            source: buildConnectionPayload(dbForm),
            ...(dbForm.sshAuthMode === 'privateKey'
              ? (dbForm.sshPassphrase !== '' ? {sshPrivateKeyPassphrase: dbForm.sshPassphrase} : {})
              : (dbForm.sshPassword !== '' ? {sshPassword: dbForm.sshPassword} : {})),
          });
          const fingerprint = typeof result?.fingerprint === 'string' ? result.fingerprint : '';
          if (fingerprint === '') throw new Error('SSH 服务器未返回主机密钥指纹。');
          if (!window.confirm(tf('sshFingerprintConfirm', {fingerprint}))) return;
          setDbForm((current) => ({...current, sshHostFingerprint: fingerprint}));
          setNotice(tr('已记录 SSH 主机指纹；请点击「保存连接」保存该指纹。'));
        } catch (failure) {
          // SSH probe failures stay in the SSH section that produced them.
          setDbSshError(failure);
        } finally {
          setBusy('');
        }
      };

      const handleSaveFailure = (failure) => {
        const message = String(failure?.message ?? failure ?? '');
        // A duplicate name is a field problem: show it under 连接名称 instead
        // of a page-level banner far away from the form.
        if (/名称已存在|数据源名称|duplicate/iu.test(message)) {
          setDbFieldErrors((current) => ({...current, name: message}));
          const target = typeof document === 'undefined' ? null : document.querySelector('[data-field="name"]');
          if (target !== null && typeof target.scrollIntoView === 'function') target.scrollIntoView({block: 'center', behavior: 'smooth'});
          return;
        }
        // Other save failures stay at the bottom of the open form.
        setDbSaveError(failure);
      };

      const saveConnection = () => {
        setDbSaveError(null);
        setDbSshError(null);
        return act('db-save', async () => {
        // Validation failures are field-level and already rendered under the
        // fields plus the pending-error line. Throwing here would also surface a
        // second global error banner for the same condition.
        if (!validateDbFormOrReport()) return;
        const payload = buildConnectionPayload(dbForm);
        const typedPassword = typeof dbForm.password === 'string' && dbForm.password !== '';
        const sshEnabled = dbForm.dialect !== 'sqlite' && dbForm.sshTunnel === true;
        const typedSshPassword = sshEnabled && dbForm.sshAuthMode !== 'privateKey'
          && typeof dbForm.sshPassword === 'string' ? dbForm.sshPassword : '';
        const typedSshPassphrase = sshEnabled && dbForm.sshAuthMode === 'privateKey'
          && typeof dbForm.sshPassphrase === 'string' ? dbForm.sshPassphrase : '';
        const sshNeedsSecret = typedSshPassword !== '' || typedSshPassphrase !== '';
        let sourceId = editingSourceId;
        let createdNow = false;
        let saved = null;
        // An SSH password/passphrase is a DSH credential, not a source field, so
        // the Host writes the secret and the source together through
        // source.save-ssh and rolls both back when either step fails: a failed
        // save can neither leave a plain record that looks like an SSH
        // connection nor overwrite the password of a working connection.
        if (sshNeedsSecret) {
          saved = await post('source.save-ssh', {
            projectId: project.id,
            ...(sourceId === null ? {} : {sourceId}),
            patch: payload,
            ...(typedSshPassword !== '' ? {sshPassword: typedSshPassword} : {}),
            ...(typedSshPassphrase !== '' ? {sshPrivateKeyPassphrase: typedSshPassphrase} : {}),
          });
          sourceId = saved.id;
          createdNow = saved.created === true;
          setEditingSourceId(sourceId);
        } else if (sourceId === null) {
          saved = await post('source.create', {projectId: project.id, source: payload});
          sourceId = saved.id;
          createdNow = true;
          setEditingSourceId(sourceId);
        } else {
          saved = await post('source.update', {projectId: project.id, sourceId, patch: payload});
        }
        // From here on the connection itself is already persisted. A failure in
        // one of the credential writes below must not be reported as a failed
        // save: the form would stay open and the retry would collide with the
        // name that is already stored. Keep the saved connection and surface a
        // clear notice about the part that did not reach the DSH credential
        // store instead.
        const base = createdNow ? tr('数据库连接已保存') : tr('数据库连接已更新');
        const describeSaveFailure = (failure) => String(failure?.message ?? failure ?? '');
        const secretWarnings = [];
        let remembered = false;
        if (dbForm.dialect !== 'sqlite' && typedPassword && dbForm.rememberPassword === true) {
          try {
            const stored = await post('source.password', {projectId: project.id, sourceId, password: dbForm.password});
            remembered = true;
            if (typeof stored?.passwordRef === 'string' && stored.passwordRef !== '') {
              setDbForm((current) => ({...current, passwordRef: stored.passwordRef, password: ''}));
            }
          } catch (failure) {
            secretWarnings.push(tf('credentialDetail', {
              label: tr('密码未能写入 DSH 凭据'),
              message: describeSaveFailure(failure),
            }));
          }
        } else if (typedPassword) {
          setDbForm((current) => ({...current, password: ''}));
        }
        if (sshNeedsSecret) {
          setDbForm((current) => ({...current, sshPassword: '', sshPassphrase: ''}));
        }
        if (dbForm.dialect !== 'sqlite'
          && (dbForm.dialect === 'mysql' || dbForm.dialect === 'postgres')
          && dbForm.driverMode === 'native'
          && typeof dbForm.tlsKeyPassphrase === 'string' && dbForm.tlsKeyPassphrase !== '') {
          try {
            const stored = await post('source.tls-secret', {projectId: project.id, sourceId, value: dbForm.tlsKeyPassphrase});
            if (typeof stored?.tlsKeyPassphraseRef === 'string' && stored.tlsKeyPassphraseRef !== '') {
              setDbForm((current) => ({...current, tlsKeyPassphraseRef: stored.tlsKeyPassphraseRef, tlsKeyPassphrase: ''}));
            }
          } catch (failure) {
            secretWarnings.push(tf('credentialDetail', {
              label: tr('TLS 私钥口令未能写入 DSH 凭据'),
              message: describeSaveFailure(failure),
            }));
          }
        }
        const testMatches = dbTestResult !== null && dbTestResult.ok === true && dbTestFingerprint === connectionFingerprint(dbForm);
        if (secretWarnings.length > 0) {
          setNotice(tf('savedCredentialWarning', {base, details: secretWarnings.join('; ')}));
        } else if (dbForm.dialect !== 'sqlite' && dbForm.sshTunnel === true && (dbForm.sshHostFingerprint ?? '').trim() === '') {
          setNotice(tf('savedWithSshFingerprintPending', {base}));
        } else if (testMatches) {
          setNotice(tf('savedTestPassed', {base}));
        } else if (dbTestResult !== null) {
          setNotice(tf('savedTestStale', {base}));
        } else {
          setNotice(tf('savedUntested', {base}));
        }
        if (typedPassword && remembered !== true && secretWarnings.length === 0) {
          setNotice(tf('savedPasswordNotStored', {base}));
        }
        // The saved configuration may differ from the last test, so force a
        // fresh verification instead of implying the saved connection works.
        setDbTestFingerprint(null);
        // Saving is a terminal action: close the form like “取消编辑” and return
        // to the list. A failed save throws before this point and keeps the
        // form open with its field/error state intact.
        setSettingsOpen(false);
        resetDbForm();
        }, handleSaveFailure);
      };

      const saveOutputDir = async (directory) => {
        if (busy !== '') return;
        setBusy('dir');
        setOutputDirError(null);
        try {
          const saved = await post('assistant.set-output', {projectId: project.id, directory: directory === '' ? outputDir : directory});
          setDirDraft(saved.outputDir);
          setNotice(`保存目录：${saved.outputDir}`);
          await reload();
        } catch (failure) {
          // Delivery-directory failures stay in the delivery card.
          setOutputDirError(failure);
        } finally {
          setBusy('');
        }
      };

      const startEditConnection = (source) => {
        const dialect = normalizeDbDialect(source.dialect);
        const base = blankDatabaseForm(dialect, overview?.driverCapabilities);
        const driverMode = source.driverMode === 'cli' ? 'cli' : 'native';
        const oracleType = source.oracleConnectType
          ?? (source.oracleTnsAlias ? 'tns' : (source.sid ? 'sid' : (source.oracleConnectString ? 'descriptor' : 'service')));
        const descriptorTarget = dialect === 'oracle' && (oracleType === 'tns' || oracleType === 'descriptor');
        const portValue = source.port === undefined || source.port === null
          ? ((descriptorTarget || source.sqlserverInstance !== undefined) ? '' : base.port)
          : String(source.port);
        setEditingSourceId(source.id);
        setDbForm({
          ...base,
          editingSourceId: source.id,
          name: source.name ?? '',
          host: source.host ?? base.host,
          port: portValue,
          user: source.user ?? '',
          database: source.database ?? '',
          schema: source.schema ?? '',
          file: source.file ?? '',
          passwordRef: source.passwordRef ?? '',
          password: '',
          rememberPassword: true,
          trustServerCertificate: source.trustServerCertificate === true,
          command: source.command ?? '',
          driverMode,
          tlsMode: source.tlsMode ?? base.tlsMode,
          tlsCaPath: source.tlsCaPath ?? '',
          tlsCertPath: source.tlsCertPath ?? '',
          tlsKeyPath: source.tlsKeyPath ?? '',
          tlsServerName: source.tlsServerName ?? '',
          tlsKeyPassphrase: '',
          tlsKeyPassphraseRef: source.tlsKeyPassphraseRef ?? '',
          oracleConnectType: oracleType,
          oracleConnectTypeTouched: true,
          oracleLegacyInherited: false,
          oracleTnsAlias: source.oracleTnsAlias ?? '',
          oracleConnectString: source.oracleConnectString ?? '',
          oracleTlsMode: source.oracleTlsMode ?? (driverMode === 'native' ? 'required' : 'disabled'),
          oracleWalletPath: source.oracleWalletPath ?? '',
          oracleServerDn: source.oracleServerDn ?? '',
          oracleConfigDir: source.oracleConfigDir ?? '',
          sid: source.sid ?? '',
          connectTimeoutMs: source.connectTimeoutMs === undefined ? '' : String(source.connectTimeoutMs),
          queryTimeoutMs: source.queryTimeoutMs === undefined ? '' : String(source.queryTimeoutMs),
          customParams: {...(source.customParams ?? {})},
          sqlserverInstance: source.sqlserverInstance ?? '',
          sqlserverAuthMode: 'sql',
          sshTunnel: source.sshTunnel === true,
          sshHost: source.sshHost ?? '',
          sshPort: source.sshPort === undefined || source.sshPort === null ? '22' : String(source.sshPort),
          sshUser: source.sshUser ?? '',
          sshAuthMode: source.sshAuthMode ?? 'password',
          sshPrivateKeyPath: source.sshPrivateKeyPath ?? '',
          sshHostFingerprint: source.sshHostFingerprint ?? '',
          sshConnectTimeoutMs: source.sshConnectTimeoutMs === undefined ? '15000' : String(source.sshConnectTimeoutMs),
          sshRemoteHost: source.sshRemoteHost ?? '',
          sshRemotePort: source.sshRemotePort === undefined || source.sshRemotePort === null ? '' : String(source.sshRemotePort),
          sshPassword: '',
          sshPassphrase: '',
        });
        setSettingsOpen(true);
        setError(null);
        setNotice(null);
        setDbFieldErrors({});
        setDbTestResult(null);
        setDbTestFingerprint(null);
        setDbRevealed({});
        setDbSaveError(null);
        setDbSshError(null);
        setDbSections({
          ...DB_DEFAULT_OPEN_SECTIONS,
          ...(source.sshTunnel === true ? {ssh: true} : {}),
          ...(source.tlsMode !== undefined && source.tlsMode !== 'disabled' ? {tls: true} : {}),
          ...(source.dialect === 'oracle' && source.oracleTlsMode !== undefined && source.oracleTlsMode !== 'disabled' ? {tls: true} : {}),
        });
      };

      const cancelDbEdit = () => {
        setSettingsOpen(false);
        resetDbForm();
      };

      const setConnectionError = (sourceId, failure) => {
        setConnectionErrors((current) => ({...current, [sourceId]: failure}));
      };

      const testSavedConnection = async (source) => {
        if (busy !== '') return;
        setBusy(`test:${source.id}`);
        setConnectionError(source.id, null);
        try {
          const result = await post('source.test', {projectId: project.id, sourceId: source.id});
          await reload();
          if (result?.available === false) {
            setConnectionError(source.id, new Error(result.reason ?? tr('连接测试未通过。')));
          }
        } catch (failure) {
          setConnectionError(source.id, failure);
        } finally {
          setBusy('');
        }
      };

      const deleteConnection = async (source) => {
        if (!window.confirm(tf('deleteConnection', {name: source.name, dialect: source.dialect}))) return;
        setBusy(`delete:${source.id}`);
        setConnectionError(source.id, null);
        try {
          await post('source.delete', {projectId: project.id, sourceId: source.id, confirm: true});
          setNotice(tf('deletedConnection', {name: source.name}));
          await reload();
        } catch (failure) {
          setConnectionError(source.id, failure);
        } finally {
          setBusy('');
        }
      };

      const send = async () => {
        if (busy !== '' || goal.trim() === '') return;
        setBusy('ask'); setAskError(null); setNotice(null);
        try {
          const text = `【项目】${project.name}\n【需求】${goal.trim()}\n\n请先用 db-info / db-schema 自行探索数据库，再编写并执行只读 SQL；口径不清时直接问我，不要猜。`;
          const created = await sendToAssistantSession({bridge: props?.bridge, project, text});
          setNotice(tf('sentToSession', {session: created}));
          setGoal('');
        } catch (failure) {
          // Session-send failures stay in the ask card.
          setAskError(failure);
        } finally {
          setBusy('');
        }
      };

      const setResultError = (resultId, failure) => {
        setResultErrors((current) => ({...current, [resultId]: failure}));
      };

      const openResult = async (resultId) => {
        if (openingResultId !== null) return;
        setOpeningResultId(resultId);
        setResultError(resultId, null);
        try {
          setDetail(await post('assistant.result', {projectId: project.id, resultId}));
        } catch (failure) {
          setResultError(resultId, failure);
        } finally {
          setOpeningResultId(null);
        }
      };

      const exportResult = async (resultId, baseName) => {
        if (busy !== '') return;
        setBusy(`export:${resultId}`);
        setResultError(resultId, null);
        try {
          const exported = await post('assistant.export', {projectId: project.id, resultId, baseName, formats: ['xlsx', 'csv', 'sql']});
          setExportInfo((previous) => ({...previous, [resultId]: exported}));
          setResultsTick((tick) => tick + 1);
          await reload();
        } catch (failure) {
          setResultError(resultId, failure);
        } finally {
          setBusy('');
        }
      };

      if (state.loading && overview === undefined) {
        return e('div', {className: 'ita-page'}, e('style', null, CSS),
          e('div', {className: 'ita-wrap'}, e('p', {className: 'ita-hint'}, e(Spinner), ' ', t('common.loading'))));
      }

      return e('div', {className: 'ita-page'},
        e('style', null, CSS),
        e('div', {className: 'ita-wrap'},
          e('header', {className: 'ita-hero'},
            e('div', {className: 'ita-hero-main'},
              e('span', {className: 'ita-eyebrow'}, 'AI 数据库助手'),
              e('h1', {className: 'ita-title'}, '用自然语言查询与分析数据'),
              e('p', {className: 'ita-sub'}, '只读连接 MySQL / PostgreSQL / SQL Server / Oracle / SQLite；AI 自己查表、写 SQL、执行并解释结果。需要导出时生成 Excel、CSV 和最终 SQL。'),
            ),
            e('div', {className: 'ita-hero-side'},
              e('span', {className: 'ita-stage-pill'}, switching ? '正在切换项目…' : (project?.name ?? '未选择项目')),
              e('span', {className: 'ita-hero-note'}, `${totalResults} 条结果`),
            ),
          ),
          e(ErrorWithAsk, {error: state.error, project, bridge: props.bridge}),
          overview === undefined ? null : e('div', {className: 'ita-navcard'}, e(ProjectBar, {overview, projectId, onProjectChange: refresh, reload, refresh, notice, resultTotal: totalResults, bridge: props.bridge})),
          e(ErrorWithAsk, {error, project, bridge: props.bridge}),
          overview === undefined && state.error !== null
            ? e(Card, {title: '工作台加载失败', actions: Btn({children: '重试', kind: 'primary', onClick: () => reload()})},
                e('p', {className: 'ita-hint'}, '本地插件服务暂时没有返回数据。已有项目不会丢失；可直接重试，仍失败时请查看宿主日志。'))
            : switching
            ? e(Card, {title: '正在切换项目'}, e('p', {className: 'ita-hint'}, e(Spinner), ' 正在加载新项目的数据…'))
            : project === null
            ? e(Card, {title: '先建一个项目'}, e('p', {className: 'ita-hint'}, '项目保存数据库连接、保存目录和会话历史。点上方「新建项目」开始。'))
            : e('div', {className: 'ita-phase'},
              e(Card, {
                title: '数据库连接',
                collapsible: true,
                open: connectionsOpen,
                onToggle: () => setConnectionsOpen((value) => !value),
                summary: connectionsSummary,
                count: databases.length,
                bodyId: 'ita-db-connections-body',
                cardRef: dbCardRef,
                actions: [
                  Btn({children: settingsOpen ? '收起设置' : '添加连接', kind: settingsOpen ? 'ghost' : 'primary', onClick: () => {
                    if (settingsOpen) {
                      cancelDbEdit();
                    } else {
                      resetDbForm();
                      setSettingsOpen(true);
                    }
                  }}),
                  Btn({children: '复制其他项目连接', kind: 'ghost', disabled: project === null, onClick: openCopyConnections}),
                  Btn({children: t('common.refresh'), kind: 'ghost', disabled: busy !== '', onClick: () => reload()}),
                ],
              },
                settingsOpen ? connectionFormView({
                  form: dbForm,
                  setForm: patchDbForm,
                  ctx: {
                    capabilities: overview?.driverCapabilities,
                    project,
                    bridge: props.bridge,
                    busy,
                    editing: editingSourceId !== null,
                    openSections: dbSections,
                    toggleSection: (id) => setDbSections((current) => ({...current, [id]: !current[id]})),
                    fieldErrors: dbFieldErrors,
                    pendingError: Object.keys(dbFieldErrors).length > 0,
                    showPassword: dbRevealed.password === true,
                    revealed: dbRevealed,
                    toggleReveal: (id) => setDbRevealed((current) => ({...current, [id]: current[id] !== true})),
                    togglePassword: () => setDbRevealed((current) => ({...current, password: current.password !== true})),
                    onTest: testDraftConnection,
                    onSave: saveConnection,
                    onCancel: cancelDbEdit,
                    onDriverModeChange: changeDbDriverMode,
                    onSwitchDriver: changeDbDriverMode,
                    onDialectChange: changeDbDialect,
                    onOracleConnectTypeChange: changeOracleConnectType,
                    pickDirectory: pickDbDirectory,
                    browseFile: openDbFileBrowser,
                    probeFingerprint: probeDraftFingerprint,
                    testResult: dbTestResult,
                    testStale: dbTestResult !== null && dbTestFingerprint !== connectionFingerprint(dbForm),
                    // The panel labels the engine from the form, so a failure
                    // payload without `details.dialect` cannot name another one.
                    dialect: dbForm.dialect,
                    saveError: dbSaveError,
                    sshError: dbSshError,
                  },
                }) : null,
                databases.length === 0
                  ? e('div', {className: 'ita-empty'}, '还没有数据库连接。点「添加连接」选择数据库类型（MySQL / PostgreSQL / SQL Server / Oracle / SQLite）。')
                  : e('div', {className: 'ita-list'}, databases.map((source) => e('div', {className: 'ita-item', key: source.id},
                      e('div', {className: 'ita-row', style: {justifyContent: 'space-between', alignItems: 'center'}},
                        e('div', {className: 'ita-row', style: {alignItems: 'center', gap: 'var(--ita-space-3)'}},
                          e('div', {className: 'ita-db-icon', 'aria-hidden': true},
                            e('svg', {viewBox: '0 0 24 24', width: 17, height: 17, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round'},
                              e('ellipse', {cx: 12, cy: 6, rx: 7, ry: 2.6}),
                              e('path', {d: 'M5 6v12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V6'}),
                              e('path', {d: 'M5 12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6'}),
                            ),
                          ),
                          e('strong', null, source.name),
                          e('span', {className: 'ita-tag'}, DB_FORM_DEFAULTS[source.dialect]?.label ?? source.dialect),
                          source.status?.available === true ? e(Badge, {tone: 'ok'}, '可用') : source.status?.available === false ? e(Badge, {tone: 'bad'}, '不可用') : e(Badge, null, '未测试'),
                        ),
                        e('div', {className: 'ita-row'},
                          Btn({children: busy === `test:${source.id}` ? e(Spinner) : '测试连接', disabled: busy !== '', onClick: () => testSavedConnection(source)}),
                          Btn({children: '编辑', kind: 'ghost', disabled: busy !== '', onClick: () => startEditConnection(source)}),
                          Btn({children: '删除连接', kind: 'danger', disabled: busy !== '', onClick: () => deleteConnection(source)}),
                        ),
                      ),
                      e('div', {className: 'ita-hint'}, source.dialect === 'sqlite'
                        ? `${source.file ?? ''} · ${tr('只读文件')} · ${source.driverMode === 'native' ? tr('内置驱动') : tr('命令行兼容')}`
                        : source.dialect === 'mysql'
                          ? `${source.host ?? ''}${source.port ? ':' + source.port : ''} · ${source.user ?? ''} · ${source.driverMode === 'native' ? tr('内置驱动 mysql2') : tr('命令行兼容')}${source.tlsMode && source.tlsMode !== 'disabled' ? ' · TLS' : ''}`
                          : source.dialect === 'postgres'
                            ? `${source.host ?? ''}${source.port ? ':' + source.port : ''} · ${source.user ?? ''} · ${source.driverMode === 'native' ? tr('内置驱动 pg') : tr('命令行兼容')}${source.tlsMode && source.tlsMode !== 'disabled' ? ' · TLS' : ''}`
                            : source.dialect === 'oracle'
                              ? `${source.host ?? ''}${source.port ? ':' + source.port : ''} · ${source.user ?? ''} · ${source.driverMode === 'native' ? tr('内置驱动 Oracle Thin') : tr('命令行兼容')}${source.oracleTlsMode && source.oracleTlsMode !== 'disabled' ? ' · TCPS' : ''}`
                              : `${source.host ?? ''}${source.port ? ':' + source.port : ''} · ${source.user ?? ''} · ${source.status?.enforcement ?? ''}`),
                      connectionErrors[source.id] !== null && connectionErrors[source.id] !== undefined
                        ? e('div', {className: 'ita-warn ita-warn-row'},
                            e('span', {title: String(connectionErrors[source.id].message ?? connectionErrors[source.id])}, shortReason(connectionErrors[source.id].message ?? connectionErrors[source.id], 140)),
                            e(AskAiButton, {error: connectionErrors[source.id], project, bridge: props.bridge}),
                          )
                        : source.status?.available === false ? e('div', {className: 'ita-warn ita-warn-row'},
                            e('span', {title: String(source.status.reason ?? tr('连接测试失败'))}, shortReason(source.status.reason ?? tr('连接测试失败'), 140)),
                            settingsOpen && editingSourceId === source.id
                              ? null
                              : e(AskAiButton, {error: new Error(source.status.reason ?? tr('连接测试失败')), project, bridge: props.bridge}),
                          ) : null,
                    ))),
              ),
              e(Card, deliverySettingsCardProps(deliveryOpen, outputDir, () => setDeliveryOpen((value) => !value)),
                e('div', {className: 'ita-dir'},
                  e('div', {className: 'ita-dir-icon', 'aria-hidden': true},
                    e('svg', {viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round'},
                      e('path', {d: 'M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z'}),
                      e('path', {d: 'M3.8 10.5h16.4'}),
                    ),
                  ),
                  e('div', {className: 'ita-dir-main'},
                    e('div', {className: 'ita-dir-head'},
                      e('span', {className: 'ita-dir-title'}, '结果保存目录'),
                      e('span', {className: 'ita-hint'}, 'Excel、CSV、SQL 只会写入这里'),
                    ),
                    e('div', {className: 'ita-dir-row'},
                      e(Input, {value: dirDraft, placeholder: outputDir || suggestedOutputDir || '本机绝对路径（按当前操作系统填写）', onChange: (value) => { setDirDraft(value); setOutputDirError(null); }, 'aria-label': '结果保存目录'}),
                      e('div', {className: 'ita-dir-actions'},
                        Btn({children: '选择目录', disabled: busy !== '', onClick: async () => {
                          if (busy !== '') return;
                          setOutputDirError(null);
                          try {
                            const picked = await props?.bridge?.pickDirectory?.();
                            if (typeof picked === 'string' && picked !== '') {
                              setDirDraft(picked);
                              await saveOutputDir(picked);
                            }
                          } catch (failure) {
                            setOutputDirError(failure);
                          }
                        }}),
                        Btn({children: busy === 'dir' ? e(Spinner) : '保存目录', kind: 'primary', disabled: busy !== '', onClick: () => saveOutputDir(dirDraft)}),
                      ),
                    ),
                    e(ErrorWithAsk, {error: outputDirError, project, bridge: props.bridge}),
                  ),
                ),
              ),
              e(Card, {title: '问 AI'},
                e('div', {className: 'ita-ask'},
                  e('p', {className: 'ita-hint'}, '直接用自然语言描述你要的数据。AI 会自己查表、写并执行只读 SQL；不清楚时会反问你，可继续补充或修改。'),
                  e('textarea', {
                    className: 'ita-textarea', value: goal,
                    placeholder: '例如：统计 2026 年各数据库备份失败的次数，按失败次数从高到低排序',
                    onChange: (event) => { setGoal(event.target.value); setAskError(null); },
                    onKeyDown: (event) => {
                      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && busy === '' && goal.trim() !== '') {
                        event.preventDefault();
                        send();
                      }
                    },
                  }),
                  e('div', {className: 'ita-ask-foot'},
                    e('span', {className: 'ita-kbd'},
                      e('kbd', null, '⌘'), ' / ', e('kbd', null, 'Ctrl'), ' + ', e('kbd', null, 'Enter'), ' 发送',
                    ),
                    Btn({children: busy === 'ask' ? e(Spinner) : '发送', kind: 'primary', disabled: busy !== '' || goal.trim() === '', onClick: send}),
                  ),
                  e(ErrorWithAsk, {error: askError, project, bridge: props.bridge}),
                ),
              ),
              e(Card, {title: '查询结果', actions: [
                Btn({children: busy === 'clear' ? e(Spinner) : '清理历史结果', kind: 'danger', disabled: busy !== '' || totalResults === 0, onClick: async () => {
                  if (!window.confirm(tf('clearResults', {keep: 10}))) return;
                  setBusy('clear'); setResultsCardError(null);
                  try {
                    const cleanup = await post('assistant.clear-results', {projectId: project.id, keep: 10, confirm: true});
                    setNotice(tf('clearedHistory', {removed: cleanup.removed, kept: cleanup.kept}));
                    setResultPage(1);
                    setResultsTick((tick) => tick + 1);
                    await reload();
                  } catch (failure) { setResultsCardError(failure); } finally { setBusy(''); }
                }}),
              ]},
                resultsError === null ? null : e('div', {className: 'ita-warn ita-warn-row'},
                  e('span', null, '结果列表加载失败。'),
                  Btn({children: '重试', kind: 'ghost', disabled: busy !== '', onClick: () => {
                    setResultsError(null);
                    setResultsTick((tick) => tick + 1);
                  }}),
                ),
                e(ErrorWithAsk, {error: resultsCardError, project, bridge: props.bridge}),
                pageResults.length === 0 ? e('div', {className: 'ita-empty'}, '还没有结果。向 AI 提问并执行查询后，这里会列出可查看与导出的结果。')
                  : e('div', {className: 'ita-list'}, pageResults.map((item) => e('div', {className: 'ita-result', key: item.resultId},
                    e('div', {className: 'ita-result-main'},
                      e('div', {className: 'ita-result-head'},
                        e('strong', {className: 'ita-result-title'}, item.baseName || item.purpose || item.resultId),
                        item.complete ? e(Badge, {tone: 'ok'}, '完整') : e(Badge, {tone: 'bad'}, '不完整'),
                        item.exported ? e('span', {className: 'ita-result-exported'}, '已导出') : null,
                      ),
                      e('div', {className: 'ita-result-meta'},
                        e('span', {className: 'ita-mono'}, item.resultId),
                        e('span', {className: 'ita-sep'}, '·'),
                        e('span', null, `${item.rowCount} ${tr('行')}`),
                        e('span', {className: 'ita-sep'}, '·'),
                        e('span', null, `${item.elapsedMs} ms`),
                        e('span', {className: 'ita-sep'}, '·'),
                        e('span', null, formatResultTime(item.createdAt)),
                      ),
                      (() => {
                        const record = exportInfo[item.resultId] ?? item.exported;
                        if (record === null || record === undefined) return null;
                        const names = (record.files ?? []).map((file) => (typeof file === 'string' ? file : file.name));
                        const errors = Array.isArray(record.errors) ? record.errors : [];
                        return e('div', {className: 'ita-result-export'},
                          names.length ? `已导出到 ${record.directory ?? ''}：${names.join('、')}` : '未生成导出文件',
                          errors.length ? e('div', {className: 'ita-warn'}, errors.map((entry) => `${String(entry.format ?? '').toUpperCase()} ${tr('导出失败：')}${entry.message ?? ''}`).join('；')) : null,
                        );
                      })(),
                      e(ErrorWithAsk, {error: resultErrors[item.resultId] ?? null, project, bridge: props.bridge}),
                    ),
                    e('div', {className: 'ita-result-actions'},
                      Btn({children: openingResultId === item.resultId ? e(Spinner) : '查看', kind: 'ghost', disabled: busy !== '' || openingResultId !== null, onClick: () => openResult(item.resultId)}),
                      Btn({children: busy === `export:${item.resultId}` ? e(Spinner) : '导出', kind: 'primary', title: '导出 Excel、CSV、SQL 三个文件', disabled: busy !== '' || item.complete !== true, onClick: () => exportResult(item.resultId, item.baseName)}),
                      e('span', {className: 'ita-result-formats'}, 'Excel · CSV · SQL'),
                    ),
                  ))),
                pageData === null || pageData.pageCount <= 1 ? null : e('div', {className: 'ita-pager'},
                  e('span', {className: 'ita-hint'}, `第 ${pageData.page} / ${pageData.pageCount} 页 · 共 ${pageData.total} 条`),
                  e('div', {className: 'ita-row'},
                    Btn({children: '上一页', kind: 'ghost', disabled: pageData.page <= 1, onClick: () => setResultPage((page) => Math.max(1, page - 1))}),
                    Btn({children: '下一页', kind: 'ghost', disabled: pageData.page >= pageData.pageCount, onClick: () => setResultPage((page) => page + 1)}),
                  ),
                ),
              ),
            ),
          copyOpen ? e(Modal, {title: '复制其他项目的数据库连接', size: 'md', onClose: () => { setCopyOpen(false); setCopyError(null); }},
            e('p', {className: 'ita-hint'}, '只复制连接配置（主机、端口、账号、库名、凭据引用），不复制查询结果、会话和保存目录。'),
            e(ErrorWithAsk, {error: copyError, project, bridge: props.bridge}),
            copyLoading
              ? e('p', {className: 'ita-hint'}, e(Spinner), ' 正在读取其他项目的连接…')
              : copyGroups === null
                ? e('div', {className: 'ita-empty'}, '读取失败，请重试。', Btn({children: '重试', kind: 'primary', onClick: openCopyConnections}))
              : copyGroups.length === 0
                ? e('div', {className: 'ita-empty'}, '没有其他项目可复制的数据库连接。')
                : e('div', {className: 'ita-list'}, copyGroups.map((group) => e('div', {key: group.project.id},
                    e('div', {className: 'ita-copy-project'}, group.project.name),
                    e('div', {className: 'ita-list'}, group.sources.map((source) => e('div', {className: 'ita-item', key: source.sourceId},
                      e('div', {className: 'ita-copy-item'},
                        e('div', {className: 'ita-copy-main'},
                          e('span', {className: 'ita-copy-name'}, source.name),
                          e('span', {className: 'ita-hint'}, source.file ? `${source.file} · 只读文件` : `${source.host}${source.port ? `:${source.port}` : ''} · ${source.user} · ${source.database}`),
                          e('span', {className: 'ita-hint'}, source.passwordRef === '' ? '未设置凭据引用' : '凭据引用已配置'),
                        ),
                        Btn({children: copyBusy === source.sourceId ? e(Spinner) : '复制', kind: 'primary', disabled: copyBusy !== '', onClick: () => copyConnection(group, source)}),
                      ),
                    ))),
                  ))),
          ) : null,
          dbFileBrowser === null ? null : e(Modal, {title: '选择文件', size: 'md', onClose: () => setDbFileBrowser(null)},
            dbFileBrowser.unavailable === true
              // Fail closed: this host cannot list files in-app, so the modal
              // explains the supported path (type the absolute path in the form)
              // and offers no control that cannot work.
              ? e('div', null,
                  // Reuse the already-translated capability message: it names the
                  // only supported path (type the absolute path in the form).
                  e('p', {className: 'ita-err'}, dbFileBrowser.error ?? tr('当前环境不支持文件浏览；请手动输入本机绝对路径。')),
                )
              : e('div', null,
                  e('p', {className: 'ita-hint'}, '可以手工输入本机绝对路径，或从当前目录选择文件。'),
                  e('div', {className: 'ita-file-toolbar'},
                    e(Input, {value: dbFileBrowser.manual ?? '', placeholder: '本机绝对路径', onChange: (manual) => setDbFileBrowser((current) => (current === null ? current : {...current, manual}))}),
                    Btn({children: '前往', kind: 'ghost', onClick: () => browseDbPath(dbFileBrowser.manual ?? '')}),
                  ),
                  dbFileBrowser.path === '' ? null : e('p', {className: 'ita-file-path'}, tr('当前目录：'), dbFileBrowser.path),
                  dbFileBrowser.error === null ? null : e('p', {className: 'ita-err'}, dbFileBrowser.error),
                  dbFileBrowser.loading === true
                    ? e('p', {className: 'ita-hint'}, e(Spinner), ' 正在读取目录…')
                    : e('div', {className: 'ita-file-list'},
                        (dbFileBrowser.entries ?? []).length === 0
                          ? e('div', {className: 'ita-file-empty'}, '该目录没有可显示的文件。')
                          : (dbFileBrowser.entries ?? []).map((entry) => e('button', {
                              type: 'button',
                              className: 'ita-file-row',
                              key: entry.path,
                              title: entry.path,
                              onClick: () => chooseDbBrowserEntry(entry),
                            },
                              e('span', {className: 'ita-file-icon', 'aria-hidden': true}, entry.type === 'dir' ? '▸' : '·'),
                              e('span', {className: 'ita-file-name', raw: true}, entry.name),
                              e('span', {className: 'ita-hint', raw: true}, entry.type === 'dir' ? '目录' : '文件'),
                            )),
                      ),
                ),
          ),
          detail === null ? null : e(Modal, {title: tf('resultModalTitle', {resultId: detail.resultId}), onClose: () => setDetail(null)},
            e('div', {className: 'ita-hint'}, tf('resultRowSummary', {rows: detail.rowCount, integrity: detail.complete ? tr('完整') : tr('不完整'), ms: detail.elapsedMs, consistency: detail.consistency?.level ?? ''})),
            e('div', {className: 'ita-row', style: {flexWrap: 'wrap', gap: 'var(--ita-space-2)', margin: 'var(--ita-space-3) 0'}}, (detail.columns ?? []).map((name, index) => e('span', {className: 'ita-chip', key: `${name}-${index}`, raw: true}, name))),
            detail.cleared === true
              ? e('div', {className: 'ita-empty'}, '该结果的数据快照已清理，不能再查看预览或导出；SQL 仍保留在下方。')
              : e('div', {className: 'ita-scroll', style: {maxHeight: 'var(--ita-scroll-max)'}},
                  e('table', {className: 'ita-table'},
                    e('thead', null, e('tr', null, (detail.columns ?? []).map((name, index) => e('th', {key: `${name}-${index}`, raw: true}, name)))),
                    e('tbody', null, (detail.preview ?? []).slice(0, 20).map((row, index) => e('tr', {key: index}, (detail.columns ?? []).map((name, columnIndex) => e('td', {key: `${name}-${columnIndex}`}, row[name] === null ? 'NULL' : String(row[name])))))),
                  ),
                ),
            e('p', {className: 'ita-hint'}, detail.cleared === true
              ? '数据快照已清理；不能导出，但仍可查看当时执行的 SQL。'
              : detail.complete === true
                ? '仅预览前 20 行；导出使用完整结果。'
                : '本次结果不完整（达到行数或字节上限），不能导出；请缩小范围或先聚合再重试。'),
            e('pre', {className: 'ita-pre'}, detail.sql),
          ),
        ),
      );
    }

    function buildRuleFromMapping(overview, mapping) {
      const sources = overview.sources ?? [];
      const left = sources.find((source) => source.id === mapping.leftSourceId);
      const right = sources.find((source) => source.id === mapping.rightSourceId);
      const datasetOf = (source, table) => source?.kind === 'file' ? {kind: 'file', fileId: source.fileId} : {kind: 'table', table};
      return {
        ...blankRule(),
        name: `${left?.name ?? '左侧'}${mapping.leftTable ? ` · ${mapping.leftTable}` : ''} 与 ${right?.name ?? '右侧'}${mapping.rightTable ? ` · ${mapping.rightTable}` : ''} 核对`,
        kind: mapping.fieldLeft === '' ? 'missing' : 'match',
        left: {sourceId: mapping.leftSourceId, dataset: datasetOf(left, mapping.leftTable)},
        right: {sourceId: mapping.rightSourceId, dataset: datasetOf(right, mapping.rightTable)},
        key: {pairs: [{left: mapping.keyLeft, right: mapping.keyRight}]},
        fields: mapping.fieldLeft === '' ? [] : [{left: mapping.fieldLeft, right: mapping.fieldRight || mapping.fieldLeft, type: 'text', label: `${mapping.fieldLeft} 与 ${mapping.fieldRight || mapping.fieldLeft}`}],
        options: {caseInsensitive: true, trim: true, nullEquals: 'equal'},
      };
    }

    function WorkbenchIcon(props) {
      const size = typeof props?.size === 'number' && props.size > 0 ? props.size : 16;
      return e('svg', {viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true, style: {display: 'block'}},
        e('ellipse', {cx: 8.6, cy: 6.2, rx: 4.8, ry: 2.1, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6}),
        e('path', {d: 'M3.8 6.2v11c0 1.16 2.15 2.1 4.8 2.1s4.8-.94 4.8-2.1V6.2', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round'}),
        e('path', {d: 'M3.8 11.2c0 1.16 2.15 2.1 4.8 2.1s4.8-.94 4.8-2.1', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round'}),
        e('path', {d: 'm14.6 14.4 1.9 1.9 3.5-4.2', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round'}),
      );
    }

    /* ------------------------------------------------------------------ */
    /* Cordis plugin                                                       */
    /* ------------------------------------------------------------------ */

    /**
     * Last-resort boundary: a plugin render error must not leave the host with a
     * blank white panel. DSH may not provide a boundary for plugin slots.
     */
    class PageBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = {error: null, nonce: 0};
        this.retry = this.retry.bind(this);
      }

      static getDerivedStateFromError(error) {
        return {error};
      }

      componentDidCatch(error, info) {
        try { console.error('[ai-database-assistant] render error', error, info); } catch { /* ignore */ }
      }

      retry() {
        this.setState((previous) => ({error: null, nonce: previous.nonce + 1}));
      }

      render() {
        if (this.state.error !== null) {
          const message = String(this.state.error?.message ?? this.state.error);
          const stack = String(this.state.error?.stack ?? '');
          return e('div', {className: 'ita-page'},
            e('style', null, CSS),
            e('div', {className: 'ita-wrap'},
              e(Card, {title: tr('页面渲染出错')},
                e('p', {className: 'ita-hint'}, tr('插件界面遇到一个错误，数据不会被修改。可以先点重试；若重复出现，请把下面的错误信息发给 AI 排查。')),
                e('pre', {style: {whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 'var(--ita-font-caption)', lineHeight: 'var(--ita-lh-caption)', maxHeight: 'var(--ita-error-log-max)', overflow: 'auto', margin: 0}}, message),
                stack === '' || stack === message ? null : e('details', null,
                  e('summary', {className: 'ita-hint'}, tr('错误详情')),
                  e('pre', {style: {whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 'var(--ita-font-micro)', lineHeight: 'var(--ita-lh-micro)', maxHeight: 'var(--ita-console-max)', overflow: 'auto', margin: 'var(--ita-space-3) 0 0'}}, stack),
                ),
                e('div', {className: 'ita-row'}, Btn({children: tr('重试'), kind: 'primary', onClick: this.retry})),
              ),
            ),
          );
        }
        return h(React.Fragment, {key: this.state.nonce}, this.props.children);
      }
    }

    function PageGuarded(props) {
      return e(PageBoundary, null, e(Page, props));
    }

    function detectLocale(ctx) {
      try {
        const service = ctx?.locale ?? (typeof ctx?.get === 'function' ? ctx.get('locale') : undefined);
        const snapshot = typeof service?.getSnapshot === 'function' ? service.getSnapshot() : null;
        if (snapshot !== null && snapshot !== undefined && typeof snapshot.active === 'string') {
          return normalizeLocale(snapshot.active);
        }
        const current = typeof service?.current === 'function' ? service.current() : service?.current;
        if (typeof current === 'string') return normalizeLocale(current);
        if (current !== null && typeof current === 'object' && typeof current.active === 'string') {
          return normalizeLocale(current.active);
        }
        const language = typeof service?.language === 'function' ? service.language() : service?.language;
        if (typeof language === 'string') return normalizeLocale(language);
      } catch { /* default to Simplified Chinese */ }
      return 'zh';
    }

    function apply(ctx) {
      activeLocale = detectLocale(ctx);
      try {
        ctx.effect(() => ctx.locale.register(NS, {zh: DICT.zh, en: DICT.en, 'zh-TW': DICT['zh-TW']}), 'ai-database-assistant: locale dictionaries');
      } catch { /* dictionaries are optional; t() falls back */ }
      try {
        ctx.effect(() => {
          // Expose Traditional Chinese in DSH's own language menu. DSH has no
          // zh-TW entry by default; addLanguage registers it natively with a
          // Simplified fallback so the rest of the host still renders.
          const locale = ctx.get('locale') ?? ctx.locale;
          if (locale === undefined || locale === null || typeof locale.addLanguage !== 'function') return undefined;
          const disposers = [];
          for (const language of [
            {id: 'zh-TW', label: '繁體中文', fallback: 'zh'},
            {id: 'ko', label: '한국어', fallback: 'en'},
          ]) {
            try {
              const dispose = locale.addLanguage(language);
              if (typeof dispose === 'function') disposers.push(dispose);
            } catch {
              // already registered by the host or a previous plugin load
            }
          }
          return () => { for (const dispose of disposers) { try { dispose(); } catch { /* ignore */ } } };
        }, 'ai-database-assistant: extra languages');
      } catch { /* language registration is optional */ }
      try {
        ctx.effect(() => {
          const locale = ctx.get('locale') ?? ctx.locale;
          if (locale === undefined || locale === null || typeof locale.subscribe !== 'function') return undefined;
          // DSH's locale listeners are notified without an argument; read the
          // current snapshot instead of relying on a callback parameter.
          const readActive = () => {
            const snapshot = typeof locale.getSnapshot === 'function' ? locale.getSnapshot() : null;
            if (snapshot !== null && snapshot !== undefined) return normalizeLocale(snapshot.active);
            const current = locale.current;
            return normalizeLocale(typeof current === 'function' ? current() : current);
          };
          activeLocale = readActive();
          return locale.subscribe(() => { activeLocale = readActive(); });
        }, 'ai-database-assistant: locale subscription');
      } catch { /* locale subscription is optional */ }

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 6.5,
        // Re-evaluate the label when the DSH locale changes; without this the
        // sidebar kept the previous language until a full page reload.
        locale: NS,
        label: () => { activeLocale = detectLocale(ctx); return t('panel.label'); },
      }, WorkbenchIcon));

      // Client services used by the in-workbench composer: create a session
      // with the analysis preset, prompt the session, and navigate to the session.
      const uiWorkspaceService = getService(ctx, 'uiWorkspace');
      const bridge = {
        sessions: getService(ctx, 'sessions'),
        remoteSession: getService(ctx, 'remote.session'),
        uiWorkspace: uiWorkspaceService,
        layout: getService(ctx, 'layout'),
        locale: getService(ctx, 'locale'),
        // Native Desktop chooser when present, otherwise the workspace's own
        // directory picker (browse dialog). Never a free-form write capability.
        pickDirectory: async () => {
          const desktop = globalThis.__DSH_DIRECTORY_PICKER__;
          if (desktop !== undefined && typeof desktop.pick === 'function') return desktop.pick();
          if (uiWorkspaceService !== undefined && typeof uiWorkspaceService.pickDirectory === 'function') return uiWorkspaceService.pickDirectory();
          throw new Error('当前环境不支持目录选择，请手动输入本机绝对路径。');
        },
      };

      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        inject: () => ({bridge}),
      }, PageGuarded));

      // Invisible: keeps the hosting session bound to the selected project.
      ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
        name: 'conversation.input.right',
        id: 'ai-database-assistant-bind',
        order: 30,
      }, AutoBinder));
    }

    return {
      // Declared so `ctx.get(...)` resolves the services the workbench composer
      // uses; all of them are shipped client services of this DSH version.
      inject: ['slots', 'locale', 'sessions', 'remote', 'remote.session', 'uiWorkspace', 'workspaces', 'layout'],
      apply,
      // Read-only test surface: the headless UI test renders the pure
      // connection view and checks field planning/payload/validation without
      // a browser. Nothing here is used by the production render path.
      __test: Object.freeze({
        blankDatabaseForm,
        Card,
        deliverySettingsCardProps,
        newConnectionDriverMode,
        connectionFieldPlan,
        buildConnectionPayload,
        buildDraftTestPayload,
        validateConnectionForm,
        connectionSummary,
        sectionSummaries,
        tlsModeOptions,
        driverOptions,
        oracleConnectTypeOptions,
        oracleConnectTypeOfForm,
        connectionFormView,
        dbTestResultView,
        normaliseDbListing,
        connectionFingerprint,
        dbErrorMap,
        dbOpenSectionsFor,
        DB_DEFAULT_OPEN_SECTIONS,
        DB_FORM_DEFAULTS,
        helpTranslationKeys: Object.freeze(Object.keys(UI_PHASE13)),
        translationsOf: (locale) => UI_TEXT[locale] ?? {},
        setUiLocale: (value) => { activeLocale = normalizeLocale(value); },
      }),
    };
  },
});
