#!/usr/bin/env node
/**
 * Deterministic test entry point.
 *
 * `node --test <directory>` is not portable across the Node versions this
 * project supports (Node 20 accepts a directory argument, some later versions
 * treat it as a module to load). This runner lists the test files itself, so a
 * missing or renamed test file fails loudly instead of producing a green "0
 * tests" run.
 *
 * Usage: npm test
 */
import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const testDirectory = join(root, 'test');
const files = readdirSync(testDirectory)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => join('test', name));

if (files.length === 0) {
  console.error('未发现任何 test/*.test.mjs 测试文件；拒绝以空测试集通过。');
  process.exit(1);
}

console.log(`运行 ${files.length} 个测试文件（Host: ${process.platform} / Node ${process.version}）`);
const result = spawnSync(process.execPath, ['--test', ...files], {cwd: root, stdio: 'inherit'});
if (result.error !== undefined) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
