/**
 * UI contract tests: locale tables, translation behaviour and the requested
 * UI changes (MySQL-only client field, unified button affordance, Ask-AI).
 *
 * The client bundle is a browser loader module, so the translation block is
 * extracted and executed in a tiny sandbox here instead of importing the whole
 * bundle. This keeps the real table/logic under test without a DOM.
 *
 * @module test/ui-locale.test
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {describe, it} from 'node:test';

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'client.js'), 'utf8');

/**
 * Evaluate the translation block in an isolated scope.
 *
 * @returns {object} translation helpers.
 */
function loadTranslator() {
  const start = source.indexOf('const UI_TRANSLATIONS');
  const end = source.indexOf("    let activeLocale = 'zh';");
  assert.ok(start !== -1 && end > start, 'translation block not found');
  const block = source.slice(start, end);
  const scope = [
    'let activeLocale = "zh";',
    'const DICT = {zh: {"panel.label": "AI 数据库助手", "common.refresh": "刷新", "project.new": "新建项目"}, en: {"panel.label": "AI Database Assistant", "common.refresh": "Refresh", "project.new": "New project"}};',
    block,
    'return {normalizeLocale, tr: (text) => tr(text), tf: (key, params) => tf(key, params), setLocale: (value) => { activeLocale = value; }, has: (zh, locale) => Boolean(UI_TEXT[locale] && UI_TEXT[locale][zh]), lookup: (zh, locale) => (UI_TEXT[locale] === undefined ? undefined : UI_TEXT[locale][zh]), tlsSsh: () => UI_PHASE11_TLS_SSH, phase13: () => Object.keys(UI_PHASE13), phase14: () => Object.keys(UI_PHASE14), phase14Templates: () => UI_PHASE14_TEMPLATES, templates: () => UI_TEMPLATES};',
  ].join('\n');
  return new Function(scope)();
}

/**
 * Collect the string literals of one client.js region.
 *
 * Backtick literals record whether they contain an interpolation, because a
 * dynamic template is localised by its own mechanism (exact tables or regex
 * rules) and cannot be an exact-match key. Comments are skipped.
 *
 * @param {string} startMarker first line of the region.
 * @param {string} endMarker first line after the region.
 * @returns {{kind: string, line: number, text: string, hasExpr: boolean}[]} literals.
 */
function literalsInRegion(startMarker, endMarker) {
  const startAt = source.indexOf(startMarker);
  const endAt = source.indexOf(endMarker, startAt);
  assert.ok(startAt !== -1 && endAt > startAt, `region not found: ${startMarker}`);
  const region = source.slice(startAt, endAt);
  let line = source.slice(0, startAt).split(/\n/u).length;
  const literals = [];
  const modes = ['code'];
  const templateStack = [];
  let current = null;
  let index = 0;
  const endLiteral = () => {
    if (current !== null) literals.push(current);
    current = null;
  };
  while (index < region.length) {
    const ch = region[index];
    if (ch === '\n') {
      line += 1;
      if (current !== null) current.buf += ch;
      index += 1;
      continue;
    }
    const mode = modes[modes.length - 1];
    if (mode === 'code' || mode === 'expr') {
      if (ch === '/' && region[index + 1] === '/') {
        while (index < region.length && region[index] !== '\n') index += 1;
        continue;
      }
      if (ch === '/' && region[index + 1] === '*') {
        index += 2;
        while (index < region.length && !(region[index] === '*' && region[index + 1] === '/')) {
          if (region[index] === '\n') line += 1;
          index += 1;
        }
        index += 2;
        continue;
      }
      if (ch === "'") { modes.push('sq'); current = {kind: "'", line, buf: '', hasExpr: false}; index += 1; continue; }
      if (ch === '"') { modes.push('dq'); current = {kind: '"', line, buf: '', hasExpr: false}; index += 1; continue; }
      if (ch === '`') { modes.push('template'); current = {kind: '`', line, buf: '', hasExpr: false}; index += 1; continue; }
      if (mode === 'expr' && ch === '}') { modes.pop(); current = templateStack.pop() ?? null; index += 1; continue; }
      index += 1;
      continue;
    }
    if (mode === 'sq' || mode === 'dq') {
      if (ch === '\\') { current.buf += region[index + 1] ?? ''; index += 2; continue; }
      if ((mode === 'sq' && ch === "'") || (mode === 'dq' && ch === '"')) {
        endLiteral();
        modes.pop();
        index += 1;
        continue;
      }
      current.buf += ch;
      index += 1;
      continue;
    }
    if (ch === '\\') { current.buf += region[index + 1] ?? ''; index += 2; continue; }
    if (ch === '`') { endLiteral(); modes.pop(); index += 1; continue; }
    if (ch === '$' && region[index + 1] === '{') {
      current.hasExpr = true;
      templateStack.push(current);
      current = null;
      modes.push('expr');
      index += 2;
      continue;
    }
    current.buf += ch;
    index += 1;
  }
  endLiteral();
  return literals.flatMap((literal) => literal.buf.split(/\n/u)
    .map((text) => ({kind: literal.kind, line: literal.line, text: text.trim(), hasExpr: literal.hasExpr}))
    .filter((entry) => entry.text !== ''));
}

describe('locale support', () => {
  it('normalises DSH locale ids to zh / zh-TW / en', () => {
    const api = loadTranslator();
    assert.equal(api.normalizeLocale('zh-CN'), 'zh');
    assert.equal(api.normalizeLocale('zh'), 'zh');
    assert.equal(api.normalizeLocale('zh-TW'), 'zh-TW');
    assert.equal(api.normalizeLocale('zh-Hant'), 'zh-TW');
    assert.equal(api.normalizeLocale('zh-HK'), 'zh-TW');
    assert.equal(api.normalizeLocale('en-US'), 'en');
    for (const [id, expected] of [['ja', 'ja'], ['ja-JP', 'ja'], ['ko-KR', 'ko'], ['es-ES', 'es'], ['fr-FR', 'fr'], ['de-DE', 'de'], ['ru-RU', 'ru'], ['pt-BR', 'pt']]) {
      assert.equal(api.normalizeLocale(id), expected, id);
    }
    assert.equal(api.normalizeLocale(undefined), 'zh');
  });

  it('translates exact labels, dynamic notices and templates', () => {
    const api = loadTranslator();
    api.setLocale('en');
    assert.equal(api.tr('询问 AI'), 'Ask AI');
    assert.equal(api.tr('数据库连接'), 'Database connections');
    assert.equal(api.tr('第 1 / 4 页 · 共 35 条'), 'Page 1 / 4 · 35 total');
    assert.equal(api.tr('保存目录：/tmp/结果'), 'Save directory: /tmp/结果');
    assert.equal(api.tr('3 个数据源 · 结果 35 个'), '3 sources · 35 results');
    assert.equal(api.tr('数据库连接已保存，但测试连接未通过：boom'), 'Connection saved, but the test failed: boom');
    assert.equal(api.tr('完全未知的中文'), '完全未知的中文', 'unknown strings fall back to the source text');
    assert.equal(api.tf('deleteProject', {name: 'A'}), 'Delete project “A”? Project settings are removed; result files stay on disk.');
    assert.match(api.tf('askAiPrompt', {project: 'P', id: 'P-1', message: 'E'}), /P-1[\s\S]*E/);

    api.setLocale('zh-TW');
    assert.equal(api.tr('数据库连接'), '資料庫連線');
    assert.equal(api.tr('保存目录：/tmp/x'), '儲存目錄：/tmp/x');
    assert.equal(api.tr('数据库连接已保存，但测试连接未通过：x'), '資料庫連線已儲存，但測試連線未通過：x');
    assert.match(api.tf('deleteConnection', {name: 'A', dialect: 'mysql'}), /mysql/);

    api.setLocale('ja');
    assert.equal(api.tr('数据库连接'), 'データベース接続');
    assert.match(api.tr('第 1 / 2 页 · 共 3 条'), /1 \/ 2/);
    api.setLocale('ko');
    assert.equal(api.tr('新建项目'), '새 프로젝트');
    api.setLocale('de');
    assert.equal(api.tr('保存'), 'Speichern');
    assert.equal(api.tr('客户端可执行文件'), 'Client-Programmdatei');
    api.setLocale('es');
    assert.equal(api.tr('删除'), 'Eliminar');
    api.setLocale('zh');
    assert.equal(api.tr('数据库连接'), '数据库连接');
  });

  it('keeps the extra dictionaries complete for keyed labels', () => {
    const api = loadTranslator();
    assert.equal(api.has('刷新', 'zh-TW'), true);
    assert.equal(api.has('新建项目', 'zh-TW'), true);
    for (const locale of ['ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt']) {
      assert.equal(api.has('新建项目', locale), true, locale);
      for (const key of ['基础连接信息', '驱动与连接协议', 'SSL/TLS 连接安全', 'SSH 隧道', '更多高级设置',
        '测试连接', '保存连接', '取消编辑', '连接成功', '连接失败', 'TLS 模式', 'CA 证书路径', '客户端私钥路径']) {
        assert.equal(api.has(key, locale), true, `${locale}:${key}`);
      }
      api.setLocale(locale);
      assert.notEqual(api.tr('基础连接信息'), '基础连接信息', `${locale} must not fall back to Chinese`);
    }
    api.setLocale('ja');
    assert.equal(api.tr('SSL/TLS 连接安全'), 'SSL/TLS 接続セキュリティ');
    api.setLocale('de');
    assert.equal(api.tr('测试连接'), 'Verbindung testen');
    api.setLocale('fr');
    assert.equal(api.tr('保存连接'), 'Enregistrer la connexion');
  });
});

describe('requested UI changes', () => {
  it('no longer exposes the experimental label', () => {
    assert.equal(source.includes('实验性'), false);
  });

  it('shows the CLI client path only in the driver group for CLI-capable dialects', () => {
    assert.match(source, /field\(info\.cliLabel, 'command'/);
    assert.match(source, /仅命令行兼容模式使用/);
  });

  it('shows a business button shape for ghost actions', () => {
    assert.match(source, /\.ita-btn--ghost \{ background: transparent; border-color: var\(--ita-border-strong/);
  });

  it('registers Traditional Chinese and Korean in the native DSH language menu', () => {
    assert.match(source, /\{id: 'zh-TW', label: '繁體中文', fallback: 'zh'\}/);
    assert.match(source, /\{id: 'ko', label: '한국어', fallback: 'en'\}/);
    assert.match(source, /locale: NS,\s*\n\s*label: \(\) => \{ activeLocale = detectLocale\(ctx\); return t\('panel\.label'\); \}/);
  });

  it('never calls the DSH session hook conditionally', () => {
    assert.equal(source.includes('props?.useSessions'), false);
    assert.equal(/hook\(\(snapshot\) => snapshot\)/.test(source), false);
    assert.match(source, /const storedSessionId/);
  });

  it('guards plugin rendering with a recoverable error boundary', () => {
    assert.match(source, /class PageBoundary extends React\.Component/);
    assert.match(source, /getDerivedStateFromError/);
    assert.match(source, /\}, PageGuarded\)\);/);
  });

  it('clears the project editor error on cancel and success', () => {
    assert.match(source, /const closeEditor = \(\) => \{ setError\(null\); setEditing\(null\); \}/);
    assert.match(source, /Btn\(\{children: t\('common\.cancel'\), onClick: closeEditor\}\)/);
    assert.match(source, /onClose: closeEditor/);
  });

  it('offers a one-click Ask-AI action on errors and inline connection failures', () => {
    assert.match(source, /function AskAiButton/);
    assert.match(source, /function ErrorWithAsk/);
    assert.match(source, /sendToAssistantSession\(\{bridge, project, text: tf\('askAiPrompt'/);
    assert.match(source, /ita-warn-row/);
    assert.match(source, /AskAiButton, \{error: new Error\(source\.status\.reason/);
  });

  it('uses neutral, multi-platform path wording in the workbench', () => {
    assert.equal(source.includes('/opt/homebrew'), false);
    assert.equal(source.includes('/Users/<你>'), false);
    assert.equal(source.includes('C:\\\\Users'), false);
    assert.match(source, /本机绝对路径（按当前操作系统填写）/);
  });
});

describe('multi-platform client failure message', () => {
  it('does not hardcode a macOS client path in the actionable error', async () => {
    const {explainClientFailure} = await import('../src/db/dialects.js');
    const message = explainClientFailure("ERROR 2059: Authentication plugin 'mysql_native_password' cannot be loaded: dlopen(...)");
    assert.match(message, /客户端可执行文件/);
    assert.equal(message.includes('/opt/homebrew'), false);
    assert.equal(explainClientFailure('plain error'), 'plain error');
  });
});

/** Locales covered by the Phase-11 TLS/SSH translation table. */
const PHASE11_LOCALES = ['ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt'];

/**
 * Representative Phase-11 TLS/SSH entries. The expected values are literals
 * rather than table lookups, so a broken or missing translation cannot make
 * the assertion pass by construction.
 */
const PHASE11_REPRESENTATIVE = {
  'TLS 服务器名称': {
    ja: 'TLS サーバー名',
    ko: 'TLS 서버 이름',
    es: 'Nombre del servidor TLS',
    fr: 'Nom du serveur TLS',
    de: 'TLS-Servername',
    ru: 'Имя сервера TLS',
    pt: 'Nome do servidor TLS',
  },
  'SSH 主机': {
    ja: 'SSH ホスト',
    ko: 'SSH 호스트',
    es: 'Host SSH',
    fr: 'Hôte SSH',
    de: 'SSH-Host',
    ru: 'Хост SSH',
    pt: 'Host SSH',
  },
  '验证 CA 与主机名（推荐）': {
    ja: 'CA とホスト名を検証（推奨）',
    ko: 'CA 및 호스트 이름 검증(권장)',
    es: 'Verificar CA y nombre de host (recomendado)',
    fr: 'Vérifier la CA et le nom d\'hôte (recommandé)',
    de: 'CA und Hostname prüfen (empfohlen)',
    ru: 'Проверять CA и имя хоста (рекомендуется)',
    pt: 'Verificar CA e nome do host (recomendado)',
  },
  '未知主机密钥不会被自动信任；首次连接请点击「获取指纹」，核对后保存': {
    ja: '未知のホスト鍵は自動的に信頼されません。初回接続時は「指紋を取得」をクリックし、確認してから保存してください',
    ko: '알 수 없는 호스트 키는 자동으로 신뢰되지 않습니다. 첫 연결 시 「지문 가져오기」를 클릭해 확인한 뒤 저장하세요',
    es: 'Las claves de host desconocidas no se aceptan automáticamente; en la primera conexión, haga clic en «Obtener huella», verifíquela y guarde',
    fr: 'Les clés d\'hôte inconnues ne sont jamais approuvées automatiquement ; lors de la première connexion, cliquez sur « Obtenir l\'empreinte », vérifiez-la puis enregistrez',
    de: 'Unbekannte Hostschlüssel werden nicht automatisch vertraut; klicken Sie beim ersten Verbinden auf „Fingerabdruck abrufen“, prüfen Sie ihn und speichern Sie dann',
    ru: 'Неизвестные ключи хоста не принимаются автоматически; при первом подключении нажмите «Получить отпечаток», сверьте его и сохраните',
    pt: 'Chaves de host desconhecidas não são aceitas automaticamente; na primeira conexão, clique em «Obter impressão digital», confira e salve',
  },
  '加密并验证 CA 证书链与服务器主机名（推荐）。自签名服务器请提供 CA 证书。': {
    ja: '暗号化して CA 証明書チェーンとサーバーのホスト名を検証します（推奨）。自己署名サーバーの場合は CA 証明書を指定してください。',
    ko: '암호화하고 CA 인증서 체인과 서버 호스트 이름을 검증합니다(권장). 자체 서명 서버는 CA 인증서를 제공해야 합니다.',
    es: 'Cifra y verifica la cadena de CA y el nombre de host del servidor (recomendado). Para servidores con certificado autofirmado, proporcione el certificado CA.',
    fr: 'Chiffre et vérifie la chaîne de CA ainsi que le nom d\'hôte du serveur (recommandé). Pour un serveur auto-signé, fournissez le certificat CA.',
    de: 'Verschlüsselt und prüft CA-Zertifikatskette sowie Server-Hostname (empfohlen). Bei selbstsignierten Servern bitte das CA-Zertifikat angeben.',
    ru: 'Шифрование с проверкой цепочки CA и имени хоста сервера (рекомендуется). Для самоподписанного сервера укажите сертификат CA.',
    pt: 'Criptografa e verifica a cadeia de CA e o nome do host do servidor (recomendado). Para servidores com certificado autoassinado, forneça o certificado CA.',
  },
  'TLS 加密，并验证证书链与主机名（推荐）。请使用与证书主机名一致的主机地址。': {
    ja: 'TLS で暗号化し、証明書チェーンとホスト名を検証します（推奨）。証明書のホスト名と一致するホストアドレスを使用してください。',
    ko: 'TLS로 암호화하고 인증서 체인과 호스트 이름을 검증합니다(권장). 인증서 호스트 이름과 일치하는 호스트 주소를 사용하세요.',
    es: 'Cifrado TLS con verificación de la cadena de certificados y del nombre de host (recomendado). Use una dirección de host que coincida con el nombre del certificado.',
    fr: 'Chiffrement TLS avec vérification de la chaîne de certificats et du nom d\'hôte (recommandé). Utilisez une adresse d\'hôte correspondant au nom du certificat.',
    de: 'TLS-Verschlüsselung mit Prüfung der Zertifikatskette und des Hostnamens (empfohlen). Verwenden Sie eine Hostadresse, die zum Zertifikatsnamen passt.',
    ru: 'Шифрование TLS с проверкой цепочки сертификатов и имени хоста (рекомендуется). Используйте адрес хоста, совпадающий с именем в сертификате.',
    pt: 'Criptografia TLS com verificação da cadeia de certificados e do nome do host (recomendado). Use um endereço de host compatível com o nome do certificado.',
  },
  'TLS 加密并验证证书链，但不校验证书主机名；仅在明确接受该风险时使用。': {
    ja: 'TLS で暗号化して証明書チェーンを検証しますが、証明書のホスト名は検証しません。このリスクを明確に受け入れる場合にのみ使用してください。',
    ko: 'TLS로 암호화하고 인증서 체인을 검증하지만 인증서 호스트 이름은 확인하지 않습니다. 이 위험을 명확히 수용할 때만 사용하세요.',
    es: 'Cifrado TLS con verificación de la cadena de certificados, pero sin comprobar el nombre del certificado; úselo solo si acepta ese riesgo.',
    fr: 'Chiffrement TLS avec vérification de la chaîne de certificats, mais sans contrôle du nom d\'hôte du certificat ; à utiliser uniquement si vous acceptez ce risque.',
    de: 'TLS-Verschlüsselung mit Prüfung der Zertifikatskette, aber ohne Hostnamenprüfung; nur verwenden, wenn Sie dieses Risiko bewusst akzeptieren.',
    ru: 'Шифрование TLS с проверкой цепочки сертификатов, но без проверки имени хоста; используйте только при явном принятии этого риска.',
    pt: 'Criptografia TLS com verificação da cadeia de certificados, mas sem validar o nome do host do certificado; use apenas se aceitar esse risco.',
  },
  'TLS 加密，但不验证服务端证书；无法防止服务器冒充，不推荐用于不可信网络。': {
    ja: 'TLS で暗号化しますが、サーバー証明書を検証しません。サーバーなりすましを防げないため、信頼できないネットワークでは推奨しません。',
    ko: 'TLS로 암호화하지만 서버 인증서를 검증하지 않습니다. 서버 위장을 막을 수 없으므로 신뢰할 수 없는 네트워크에서는 권장하지 않습니다.',
    es: 'Cifrado TLS sin verificar el certificado del servidor; no impide la suplantación del servidor y no se recomienda en redes no confiables.',
    fr: 'Chiffrement TLS sans vérification du certificat serveur ; cela n\'empêche pas l\'usurpation du serveur et n\'est pas recommandé sur les réseaux non fiables.',
    de: 'TLS-Verschlüsselung ohne Prüfung des Serverzertifikats; sie verhindert keine Server-Imitation und ist in nicht vertrauenswürdigen Netzen nicht zu empfehlen.',
    ru: 'Шифрование TLS без проверки сертификата сервера; это не защищает от подмены сервера и не рекомендуется в недоверенных сетях.',
    pt: 'Criptografia TLS sem verificar o certificado do servidor; não impede a falsificação do servidor e não é recomendado em redes não confiáveis.',
  },
  '不使用 TLS；仅在明确信任网络路径时选择。': {
    ja: 'TLS を使用しません。ネットワーク経路を明確に信頼できる場合にのみ選択してください。',
    ko: 'TLS를 사용하지 않습니다. 네트워크 경로를 명확히 신뢰할 때만 선택하세요.',
    es: 'Sin TLS; elíjalo solo cuando confíe explícitamente en la ruta de red.',
    fr: 'Pas de TLS ; ne choisissez cette option que si vous faites explicitement confiance au chemin réseau.',
    de: 'Kein TLS; nur wählen, wenn der Netzwerkpfad ausdrücklich vertrauenswürdig ist.',
    ru: 'Без TLS; выбирайте только при явном доверии к сетевому пути.',
    pt: 'Sem TLS; escolha apenas quando confiar explicitamente no caminho de rede.',
  },
};

describe('Phase-11 TLS/SSH translations for the seven additional languages', () => {
  it('translates TLS fields, hints and mode options instead of falling back to English', () => {
    const api = loadTranslator();
    for (const locale of PHASE11_LOCALES) {
      api.setLocale(locale);
      for (const [sourceText, expected] of Object.entries(PHASE11_REPRESENTATIVE)) {
        const translated = api.tr(sourceText);
        assert.equal(translated, expected[locale], `${locale}:${sourceText}`);
        const englishFallback = api.lookup(sourceText, 'en') ?? sourceText;
        assert.notEqual(translated, englishFallback, `${locale}:${sourceText} must not fall back to English`);
        assert.notEqual(translated, sourceText, `${locale}:${sourceText} must not stay Simplified Chinese`);
      }
    }
  });

  it('covers every Phase-11 key in all seven languages', () => {
    const api = loadTranslator();
    const table = api.tlsSsh();
    const keys = Object.keys(table);
    assert.ok(keys.length >= 60, `expected at least 60 TLS/SSH keys, found ${keys.length}`);
    const start = source.indexOf('const UI_PHASE11_TLS_SSH');
    const end = source.indexOf('for (const [zh, values] of Object.entries(UI_PHASE11_TLS_SSH))', start);
    assert.ok(start !== -1 && end > start, 'Phase-11 TLS/SSH table not found in client.js');
    const sourceKeys = [...source.slice(start, end).matchAll(/^\s{4,}'([^']+)':\s*\{/gm)].map((match) => match[1]);
    assert.equal(sourceKeys.length, keys.length, 'source and evaluated tables disagree on the key count');
    assert.deepEqual(new Set(sourceKeys), new Set(keys));
    for (const key of sourceKeys) {
      const values = table[key];
      assert.ok(values !== null && typeof values === 'object', `${key} has no translation object`);
      assert.deepEqual(Object.keys(values).sort(), [...PHASE11_LOCALES].sort(), `${key} must define exactly the seven languages`);
      for (const locale of PHASE11_LOCALES) {
        assert.equal(api.has(key, locale), true, `${locale}:${key} missing from UI_TEXT`);
        assert.equal(typeof values[locale], 'string', `${locale}:${key} must be a string`);
        assert.notEqual(values[locale].trim(), '', `${locale}:${key} is empty`);
        assert.notEqual(values[locale], api.lookup(key, 'en') ?? key, `${locale}:${key} equals the English fallback`);
      }
    }
  });

  it('keeps Simplified Chinese as the identity translation', () => {
    const api = loadTranslator();
    api.setLocale('zh');
    assert.ok(Object.keys(api.tlsSsh()).length >= 60);
    for (const key of Object.keys(api.tlsSsh())) {
      assert.equal(api.tr(key), key, key);
    }
  });
});

describe('connection-form help and label localisation (Phase 13)', () => {
  const LOCALES = ['en', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt'];

  it('translates every new help/label string into all nine non-Chinese languages', () => {
    const api = loadTranslator();
    const keys = api.phase13();
    assert.ok(keys.length >= 60, 'Phase-13 translation table must cover the redesign strings');
    for (const locale of LOCALES) {
      for (const zh of keys) {
        const value = api.lookup(zh, locale);
        assert.equal(typeof value, 'string', `${locale} is missing: ${zh}`);
        assert.ok(value.trim() !== '', `${locale} is empty: ${zh}`);
        // Some phrases (for example 不接管（CLI）) are written identically in
        // Traditional Chinese; only the other locales must differ from the
        // Simplified source. zh-TW is checked for Simplified-only characters
        // by the dedicated test below.
        if (locale !== 'zh-TW') assert.notEqual(value, zh, `${locale} still renders Chinese: ${zh}`);
      }
    }
  });

  it('serves the translated strings through tr() at render time', () => {
    const api = loadTranslator();
    api.setLocale('en');
    assert.equal(api.tr('浏览'), 'Browse');
    assert.equal(api.tr('显示密码'), 'Show password');
    api.setLocale('ja');
    assert.equal(api.tr('浏览'), '参照');
    api.setLocale('zh');
    assert.equal(api.tr('浏览'), '浏览');
  });

  it('keeps Traditional Chinese different from the Simplified source', () => {
    const api = loadTranslator();
    let differing = 0;
    for (const zh of api.phase13()) {
      const tw = api.lookup(zh, 'zh-TW');
      if (tw !== zh) differing += 1;
      if (/[\u7b80\u8bf7\u8bb0\u8f93\u8fde\u9a8c\u8bc1\u5e93\u9009\u62e9\u7c7b\u65f6]/.test(tw)) {
        assert.fail(`zh-TW contains a Simplified-only character: ${zh} -> ${tw}`);
      }
    }
    assert.ok(differing >= 60, 'zh-TW table must actually differ from Simplified Chinese');
  });
});

describe('Phase-14 workbench localisation', () => {
  /** Every non-Chinese UI locale. */
  const LOCALES = ['en', 'zh-TW', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt'];
  /** CJK ideographs (translated Japanese is allowed to contain kanji). */
  const CJK = /[\u4e00-\u9fff]/u;

  it('translates every workbench label and status message into all nine non-Chinese languages', () => {
    const api = loadTranslator();
    const keys = api.phase14();
    assert.ok(keys.length >= 30, `expected at least 30 workbench strings, found ${keys.length}`);
    // Japanese legitimately writes "行" (rows) exactly like the Simplified source;
    // Traditional Chinese shares some words too and is checked separately, so
    // only non-zh-TW locales must normally differ from the source text.
    const IDENTICAL_BY_DESIGN = new Set(['ja:行']);
    for (const locale of LOCALES) {
      for (const zh of keys) {
        const value = api.lookup(zh, locale);
        assert.equal(typeof value, 'string', `${locale} is missing: ${zh}`);
        assert.ok(value.trim() !== '', `${locale} is empty: ${zh}`);
        if (locale !== 'zh-TW' && !IDENTICAL_BY_DESIGN.has(`${locale}:${zh}`)) {
          assert.notEqual(value, zh, `${locale} still renders Chinese: ${zh}`);
        }
      }
    }
    api.setLocale('zh');
    for (const zh of keys) assert.equal(api.tr(zh), zh, `Simplified Chinese must stay the identity: ${zh}`);
    // Literal expectations keep the table from passing with placeholders.
    api.setLocale('en');
    assert.equal(api.tr('处理建议：'), 'Suggested fix: ');
    assert.equal(api.tr('前往'), 'Go');
    api.setLocale('ja');
    assert.equal(api.tr('前往'), '移動');
    api.setLocale('de');
    assert.equal(api.tr('连接测试失败'), 'Verbindungstest fehlgeschlagen');
    api.setLocale('fr');
    assert.equal(api.tr('该目录没有可显示的文件。'), 'Ce dossier ne contient aucun fichier à afficher.');
    // Follow-up review: composed strings and Phase-10-ish labels that were
    // still missing translations.
    api.setLocale('en');
    assert.equal(api.tr('自定义描述符'), 'Custom descriptor');
    assert.equal(api.tr('页面渲染出错'), 'Page rendering failed');
    assert.equal(api.tr('错误详情'), 'Error details');
    assert.equal(api.tf('testFailedWithCategory', {category: 'DNS'}), 'Connection failed · DNS');
    assert.equal(api.tf('resultModalTitle', {resultId: 'RES-1'}), 'Query result RES-1');
    api.setLocale('zh-TW');
    assert.equal(api.tr('不接管（CLI）'), '交由 CLI 自行管理');
    api.setLocale('zh');
    assert.equal(api.tf('testFailedWithCategory', {category: 'TCP'}), '连接失败 · TCP', 'Simplified Chinese output must stay unchanged');
    assert.equal(api.tf('resultModalTitle', {resultId: 'RES-2'}), '查询结果 RES-2');
  });

  it('defines every workbench notice template for all ten languages', () => {
    const api = loadTranslator();
    const tables = api.phase14Templates();
    const names = Object.keys(tables.zh ?? {});
    assert.ok(names.length >= 12, `expected at least 12 workbench templates, found ${names.length}`);
    for (const name of names) {
      for (const locale of ['zh', ...LOCALES]) {
        const table = tables[locale];
        assert.ok(table !== null && typeof table === 'object', `missing Phase-14 template table: ${locale}`);
        assert.equal(typeof table[name], 'string', `${locale} is missing template: ${name}`);
        assert.ok(table[name].trim() !== '', `${locale} template is empty: ${name}`);
      }
    }
    const params = {
      fingerprint: 'SHA256:test', base: 'BASE', details: 'DETAIL', label: 'LABEL', message: 'MESSAGE',
      session: 'SESSION', removed: '3', kept: '7', name: 'NAME', rows: '12', integrity: 'x', ms: '5', consistency: 'single',
    };
    api.setLocale('zh');
    assert.equal(api.tf('resultRowSummary', params), '12 行 · 完整性：x · 5 ms · single');
    api.setLocale('en');
    const warning = api.tf('savedCredentialWarning', params);
    assert.match(warning, /BASE[\s\S]*DETAIL/, warning);
    assert.equal(CJK.test(warning), false, `English notice still contains Chinese: ${warning}`);
    assert.match(api.tf('sshFingerprintConfirm', params), /SHA256:test/u);
  });

  it('has no untranslated Simplified-Chinese literal left in the workbench render region', () => {
    const api = loadTranslator();
    const literals = literalsInRegion('function Page(props)', 'function buildRuleFromMapping');
    // Dynamic templates are localised through their own table/rules entry, so
    // only static literals can be exact-match keys.
    const candidates = literals.filter((literal) => !(literal.kind === '`' && literal.hasExpr) && CJK.test(literal.text));
    assert.ok(candidates.length >= 10, `the scan found only ${candidates.length} workbench literals; the heuristic broke`);
    const missing = [];
    for (const literal of candidates) {
      for (const locale of LOCALES) {
        if (!api.has(literal.text, locale)) missing.push(`${locale}: ${literal.text} (client.js:${literal.line})`);
      }
    }
    assert.deepEqual(missing, [], `workbench strings missing translations:\n${missing.join('\n')}`);
  });
});
