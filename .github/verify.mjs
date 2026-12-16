/**
 * Public-source verification for the published snapshot.
 *
 * Checks install/entry/syntax/packaging prerequisites and the public regression
 * suite layout without performing an npm packaging operation.
 */
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const root = process.cwd();
// Local-only, gitignored trees are skipped so the same script runs unchanged
// in a developer checkout and in a clean CI checkout.
const skip = new Set(['node_modules', '.git', '.work', 'tmp', 'coverage']);
const EXPECTED_VERSION = '1.2.1';
const EXPECTED_ENGINES_NODE = '>=22.0.0';
const EXPECTED_DSH_ENGINE = '>=0.2.2-rc.1';
const EXPECTED_DEPENDENCIES = {
  mysql2: '3.24.6',
  oracledb: '26.0.0',
  pg: '8.23.1',
  ssh2: '1.17.0',
  tedious: '20.4.4',
};
const EXPECTED_DOCUMENTATION = [
  'README.md',
  'README.zh-CN.md',
  'CHANGELOG.md',
  'CHANGELOG.zh-CN.md',
  'SECURITY.md',
  'docs/DETAIL.md',
  'docs/DETAIL.zh-CN.md',
  'docs/INSTALL.md',
  'docs/INSTALL.zh-CN.md',
  'docs/USAGE.md',
  'docs/USAGE.zh-CN.md',
  'docs/DATABASES.md',
  'docs/DATABASES.zh-CN.md',
];
const EXPECTED_EXPORTS = [
  '.',
  './routes',
  './tools',
  './client',
  './locale/*.json',
  './icon',
  './cordis.patch.yml',
  './package.json',
];

function walk(directory) {
  return readdirSync(directory, {withFileTypes: true}).flatMap((entry) => {
    if (skip.has(entry.name)) return [];
    const target = join(directory, entry.name);
    return entry.isDirectory() ? walk(target) : [target];
  });
}

function fail(message) {
  throw new Error(message);
}

const files = walk(root);
const relative = new Set(files.map((file) => file.slice(root.length + 1).split('\\').join('/')));

// 1. Syntax of every shipped module.
const scriptFiles = files.filter((file) => file.endsWith('.js') || file.endsWith('.mjs'));
for (const file of scriptFiles) {
  const checked = spawnSync(process.execPath, ['--check', file], {encoding: 'utf8'});
  if (checked.status !== 0) {
    console.error(`syntax failure: ${file}`);
    console.error(checked.stderr);
    process.exit(1);
  }
}

// 2. Manifest invariants.
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
if (pkg.name !== '@agenius/dsh-ai-database-assistant') fail(`unexpected name: ${pkg.name}`);
if (pkg.version !== EXPECTED_VERSION) fail(`unexpected version: ${pkg.version}`);
if (pkg.license !== 'Apache-2.0') fail(`unexpected license: ${pkg.license}`);
if (pkg.engines?.node !== EXPECTED_ENGINES_NODE) fail('unexpected engines.node');
if (pkg.main !== './index.js') fail(`unexpected main: ${pkg.main}`);
if (pkg.dsh?.engines?.dsh !== EXPECTED_DSH_ENGINE) fail('unexpected dsh.engines.dsh');
if (pkg.dsh?.bundle?.patch !== './cordis.patch.yml') fail('unexpected dsh.bundle.patch');
if (pkg.dsh?.client?.platform !== 'web') fail('unexpected dsh.client.platform');
if (pkg.publishConfig?.access !== 'public') fail('unexpected publishConfig.access');

// 3. Exactly the five accepted runtime drivers, at the accepted versions.
const declaredDependencies = JSON.stringify(pkg.dependencies ?? {});
if (declaredDependencies !== JSON.stringify(EXPECTED_DEPENDENCIES)) {
  fail(`unexpected dependencies: ${declaredDependencies}`);
}
for (const [driver, version] of Object.entries(EXPECTED_DEPENDENCIES)) {
  const installed = JSON.parse(readFileSync(join(root, 'node_modules', driver, 'package.json'), 'utf8'));
  if (installed.version !== version) fail(`unexpected ${driver}: ${installed.version}`);
}

// 4. Every export target resolves.
if (Object.keys(pkg.exports ?? {}).join(',') !== EXPECTED_EXPORTS.join(',')) {
  fail(`unexpected exports: ${Object.keys(pkg.exports ?? {}).join(',')}`);
}
for (const [key, target] of Object.entries(pkg.exports)) {
  if (!target.includes('*') && !existsSync(join(root, target))) fail(`export ${key} does not resolve: ${target}`);
}
for (const locale of ['en', 'zh']) {
  if (!existsSync(join(root, 'locale', `${locale}.json`))) fail(`missing locale/${locale}.json`);
}

// 5. The packaging whitelist only names files that exist, and every shipped
// entry is reachable from the public tree.
for (const entry of pkg.files ?? []) {
  if (entry.includes('*')) {
    const prefix = entry.slice(0, entry.indexOf('*'));
    if (![...relative].some((file) => file.startsWith(prefix))) fail(`files entry matches nothing: ${entry}`);
    continue;
  }
  if (!relative.has(entry)) fail(`files entry missing from tree: ${entry}`);
}

// 6. The public tree contains exactly the published documentation set, the
// complete public regression suite, and its portable runner. Phase-specific
// scripts and internal acceptance documents are intentionally absent.
const markdown = [...relative].filter((file) => file.endsWith('.md')).sort();
const expectedMarkdown = [...EXPECTED_DOCUMENTATION].sort();
if (markdown.join(',') !== expectedMarkdown.join(',')) {
  fail(`unexpected documentation set:\n  found:    ${markdown.join(', ')}\n  expected: ${expectedMarkdown.join(', ')}`);
}
for (const forbidden of ['.work/', 'tmp/']) {
  if ([...relative].some((file) => file.startsWith(forbidden))) fail(`development directory present: ${forbidden}`);
}
const publicTests = [...relative].filter((file) => file.startsWith('test/') && file.endsWith('.test.mjs')).sort();
if (publicTests.length !== 35) fail(`unexpected public test count: ${publicTests.length}`);
if (!relative.has('test/routes-host.test.mjs')) fail('missing Host admission regression tests');
const publicScripts = [...relative].filter((file) => file.startsWith('scripts/')).sort();
if (publicScripts.join(',') !== 'scripts/run-tests.mjs') fail(`unexpected public scripts: ${publicScripts.join(', ')}`);
if (pkg.scripts?.test !== 'node scripts/run-tests.mjs') fail('unexpected npm test entry');

// 7. Entry points load and agree with the manifest.
const host = await import(pathToFileURL(join(root, 'index.js')).href);
if (host.PLUGIN_VERSION !== pkg.version) fail(`PLUGIN_VERSION ${host.PLUGIN_VERSION} != package.json ${pkg.version}`);
if (host.name !== 'ai-database-assistant') fail(`unexpected plugin name: ${host.name}`);
const routes = await import(pathToFileURL(join(root, 'routes.js')).href);
if (typeof routes.apply !== 'function' || typeof routes.ROUTE_PREFIX !== 'string') fail('routes.js contract changed');
const tools = await import(pathToFileURL(join(root, 'tools.js')).href);
if (typeof tools.apply !== 'function' || !Array.isArray(tools.inject)) fail('tools.js contract changed');
// client.js is a browser module-loader bundle, not an importable Node module:
// assert its loader identity instead of executing it.
const clientSource = readFileSync(join(root, 'client.js'), 'utf8');
if (!clientSource.startsWith('window.__ModuleLoader__.load({')) fail('client.js is not a DSH client bundle');
if (!clientSource.includes("id: '@agenius/dsh-ai-database-assistant'")) fail('client.js bundle id changed');

// 8. The plugin detail document referenced by locale/en.json must ship.
const locale = JSON.parse(readFileSync(join(root, 'locale', 'en.json'), 'utf8'));
const detail = locale.meta?.detail;
if (!detail || !relative.has(detail)) fail(`locale meta.detail is not shipped: ${detail}`);

console.log(
  `public source verification passed: ${scriptFiles.length} modules, ${markdown.length} documents, ` +
    `version ${pkg.version}, drivers ${Object.entries(EXPECTED_DEPENDENCIES).map(([k, v]) => `${k}@${v}`).join(' ')}`,
);
