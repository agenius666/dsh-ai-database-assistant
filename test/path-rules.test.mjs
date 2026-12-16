/**
 * Path rule tests that run identically on every host.
 *
 * IMPORTANT: the Windows cases here use `path.win32` and an explicit
 * `{platform: 'win32'}` — that is a **simulation of the Windows path parser** on
 * whatever machine runs the suite. It proves the rule logic, not that a Windows
 * filesystem accepted a write. Real Windows filesystem coverage lives in
 * `host-filesystem.test.mjs`, which runs on `windows-latest` in CI.
 *
 * @module test/path-rules.test
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it} from 'node:test';

import {
  canonicalizeRealPath,
  describeFsError,
  hostPlatform,
  hostPlatformLabel,
  isPathInside,
  isUserAbsolutePath,
  pathApiFor,
  sameUserPath,
  sanitizeFileBaseName,
  validateUserPath,
} from '../src/core/user-path.js';
import {assertInside} from '../src/store.js';

/** Platform ids used to drive the module under test. */
const WIN = 'win32';
const POSIX = 'posix';

/**
 * Assert that a path is rejected with a specific error code and message part.
 *
 * @param {unknown} input path value.
 * @param {{platform: string, code: string, contains: string, label?: string}} expected expectation.
 * @returns {void}
 */
function expectRejected(input, expected) {
  assert.throws(
    () => validateUserPath(input, {platform: expected.platform, label: expected.label}),
    (error) => {
      assert.equal(error.code, expected.code, `unexpected code for ${JSON.stringify(input)}: ${error.message}`);
      assert.match(error.message, new RegExp(expected.contains), `unexpected message for ${JSON.stringify(input)}`);
      return true;
    },
  );
}

describe('host platform detection', () => {
  it('reports the process platform and a readable label', () => {
    // The platform id and the path API must agree with the running host.
    assert.equal(pathApiFor(hostPlatform()).sep, path.sep);
    assert.ok(['Windows', 'macOS', 'Linux'].includes(hostPlatformLabel()));
    assert.equal(pathApiFor(WIN).sep, '\\');
    assert.equal(pathApiFor(POSIX).sep, '/');
  });

  it('does not let the POSIX parser decide a Windows path', () => {
    const windowsPath = String.raw`C:\Users\example\Desktop`;
    assert.equal(path.posix.isAbsolute(windowsPath), false, 'POSIX parser must not call a drive path absolute');
    assert.equal(path.win32.isAbsolute(windowsPath), true, 'Windows parser does call it absolute');
    assert.equal(isUserAbsolutePath(windowsPath, {platform: WIN}), true);
    assert.equal(isUserAbsolutePath(windowsPath, {platform: POSIX}), false);
  });
});

describe('Windows absolute paths are accepted', () => {
  const accepted = [
    String.raw`C:\Users\example\Desktop`,
    String.raw`C:\Users\example\Documents`,
    String.raw`D:\Audit\Results`,
    String.raw`C:\Audit Projects\2026`,
    String.raw`C:\审计项目\核对结果`,
    String.raw`\\server\share\Results`,
    'C:/Users/example/Desktop',
    'C:\\',
  ];
  for (const input of accepted) {
    it(`accepts ${input}`, () => {
      const normalized = validateUserPath(input, {platform: WIN});
      assert.equal(isUserAbsolutePath(normalized, {platform: WIN}), true);
      if (!normalized.startsWith('\\\\')) {
        assert.equal(normalized.includes('/'), false, 'separators are normalized to the Windows separator');
      }
    });
  }

  it('normalizes forward slashes without changing the target', () => {
    assert.equal(validateUserPath('C:/Users/example/Desktop', {platform: WIN}), String.raw`C:\Users\example\Desktop`);
  });

  it('keeps the UNC server and share', () => {
    assert.equal(validateUserPath(String.raw`\\server\share\Results`, {platform: WIN}), String.raw`\\server\share\Results`);
  });
});

describe('Windows paths that must be rejected', () => {
  it('rejects a plain relative name', () => {
    expectRejected('Desktop', {platform: WIN, code: 'invalid-input', contains: '必须是绝对路径'});
  });

  it('rejects dot-relative and dot-dot-relative paths', () => {
    expectRejected(String.raw`.\Results`, {platform: WIN, code: 'invalid-input', contains: '必须是绝对路径'});
    expectRejected(String.raw`..\Results`, {platform: WIN, code: 'invalid-input', contains: '必须是绝对路径'});
  });

  it('rejects a drive-relative path instead of guessing C:\\Results', () => {
    assert.equal(path.win32.isAbsolute('C:Results'), false);
    expectRejected('C:Results', {platform: WIN, code: 'invalid-input', contains: '盘符相对路径'});
  });

  it('rejects a UNC path without a share', () => {
    expectRejected(String.raw`\\server`, {platform: WIN, code: 'invalid-input', contains: '共享名'});
  });

  it('rejects device and extended-length paths', () => {
    expectRejected(String.raw`\\?\C:\very\long`, {platform: WIN, code: 'invalid-input', contains: '设备路径'});
    expectRejected(String.raw`\\.\pipe\db`, {platform: WIN, code: 'invalid-input', contains: '设备路径'});
  });

  it('rejects a POSIX path pasted on Windows with a Windows-specific hint', () => {
    expectRejected('/Users/example/Desktop', {platform: WIN, code: 'invalid-input', contains: '当前运行环境是 Windows'});
    expectRejected(String.raw`\Users\example`, {platform: WIN, code: 'invalid-input', contains: '盘符或 UNC'});
  });

  it('rejects traversal segments', () => {
    expectRejected(String.raw`C:\Users\..\Windows`, {platform: WIN, code: 'forbidden', contains: '\\.\\.'});
    expectRejected('C:/Users/../Windows', {platform: WIN, code: 'forbidden', contains: '\\.\\.'});
  });

  it('rejects Windows reserved device names in a directory path', () => {
    expectRejected(String.raw`C:\CON`, {platform: WIN, code: 'invalid-input', contains: '保留名称'});
    expectRejected(String.raw`C:\tmp\NUL`, {platform: WIN, code: 'invalid-input', contains: '保留名称'});
  });

  it('rejects characters Windows cannot store in a segment', () => {
    expectRejected(String.raw`C:\tmp\a:b`, {platform: WIN, code: 'invalid-input', contains: '不支持的字符'});
    expectRejected(String.raw`C:\tmp\a*b`, {platform: WIN, code: 'invalid-input', contains: '不支持的字符'});
    expectRejected(String.raw`C:\tmp\a?b`, {platform: WIN, code: 'invalid-input', contains: '不支持的字符'});
    // `file:stream` is an NTFS alternate data stream, not a directory.
    expectRejected(String.raw`C:\tmp\db.sqlite:stream`, {platform: WIN, code: 'invalid-input', contains: '不支持的字符'});
  });

  it('rejects console device names', () => {
    expectRejected(String.raw`C:\tmp\CONIN$`, {platform: WIN, code: 'invalid-input', contains: '保留名称'});
    expectRejected(String.raw`C:\tmp\CONOUT$`, {platform: WIN, code: 'invalid-input', contains: '保留名称'});
  });

  it('accepts a forward-slash UNC spelling', () => {
    assert.equal(validateUserPath('//server/share/Results', {platform: WIN}), String.raw`\\server\share\Results`);
  });

  it('rejects segments ending in a dot or space', () => {
    expectRejected(String.raw`C:\结果.`, {platform: WIN, code: 'invalid-input', contains: '点或空格结尾'});
  });

  it('rejects empty and control-character input', () => {
    expectRejected('', {platform: WIN, code: 'invalid-input', contains: '不能为空'});
    expectRejected('   ', {platform: WIN, code: 'invalid-input', contains: '不能为空'});
    expectRejected('C:\\Users\\example\\Desk\ntop', {platform: WIN, code: 'invalid-input', contains: '控制字符'});
    expectRejected(undefined, {platform: WIN, code: 'invalid-input', contains: '缺少'});
  });
});

describe('macOS (POSIX) paths keep working', () => {
  const accepted = [
    '/Users/example/Desktop',
    '/Users/example/Documents',
    '/Users/example/Projects/Results',
    '/Users/example/审计项目/核对结果',
    '/Volumes/Audit 2026/Results',
    '/',
  ];
  for (const input of accepted) {
    it(`accepts ${input}`, () => {
      const normalized = validateUserPath(input, {platform: POSIX});
      assert.equal(isUserAbsolutePath(normalized, {platform: POSIX}), true);
    });
  }

  it('keeps a trailing separator without changing the target', () => {
    assert.equal(validateUserPath('/Users/example/审计项目/核对结果/', {platform: POSIX}), '/Users/example/审计项目/核对结果/');
  });

  it('rejects relative paths, ~ and traversal', () => {
    expectRejected('Results', {platform: POSIX, code: 'invalid-input', contains: '必须是绝对路径'});
    expectRejected('~/Desktop', {platform: POSIX, code: 'invalid-input', contains: '~'});
    expectRejected('/Users/../etc', {platform: POSIX, code: 'forbidden', contains: '\\.\\.'});
  });

  it('rejects Windows paths with a host-specific explanation, not "not absolute"', () => {
    expectRejected(String.raw`C:\Users\example\Desktop`, {platform: POSIX, code: 'invalid-input', contains: '无法访问 Windows 路径'});
    expectRejected(String.raw`\\server\share\Results`, {platform: POSIX, code: 'invalid-input', contains: '无法访问 Windows 路径'});
  });
});

describe('path identity and containment', () => {
  it('treats Windows paths case-insensitively and separator-insensitively', () => {
    assert.equal(sameUserPath(String.raw`C:\Users\example`, 'c:/users/EXAMPLE', {platform: WIN}), true);
    assert.equal(sameUserPath(String.raw`C:\Users\example`, String.raw`C:\Users\example2`, {platform: WIN}), false);
    assert.equal(sameUserPath('/Users/Example', '/Users/example', {platform: POSIX}), false);
  });

  it('keeps Windows drive roots and POSIX roots distinct from their children', () => {
    assert.equal(sameUserPath('C:\\', 'C:/', {platform: WIN}), true);
    assert.equal(sameUserPath('C:\\', 'C:\\Users', {platform: WIN}), false);
    assert.equal(sameUserPath('/', '/Users', {platform: POSIX}), false);
  });

  it('rejects a cross-drive target that a string prefix would accept', () => {
    // path.win32.relative('C:\\store', 'D:\\evil') === 'D:\\evil' (absolute).
    assert.equal(path.win32.relative(String.raw`C:\store`, String.raw`D:\evil`), String.raw`D:\evil`);
    assert.equal(isPathInside(String.raw`C:\store`, String.raw`D:\evil`, {platform: WIN}), false);
  });

  it('rejects a sibling whose name starts with the root prefix', () => {
    assert.equal(isPathInside(String.raw`C:\store`, String.raw`C:\store2\x`, {platform: WIN}), false);
    assert.equal(isPathInside('/tmp/store', '/tmp/store2/x', {platform: POSIX}), false);
    assert.equal(isPathInside(String.raw`C:\store`, String.raw`C:\store\x`, {platform: WIN}), true);
    assert.equal(isPathInside('/tmp/store', '/tmp/store/x', {platform: POSIX}), true);
  });

  it('fails closed for missing, empty and relative values', () => {
    assert.equal(sameUserPath(undefined, undefined, {platform: POSIX}), false);
    assert.equal(sameUserPath('', '', {platform: POSIX}), false);
    assert.equal(sameUserPath('.', '.', {platform: POSIX}), false);
    assert.equal(sameUserPath('C:Results', 'C:Results', {platform: WIN}), false);
    assert.equal(isPathInside(undefined, undefined, {platform: POSIX}), false);
    assert.equal(isPathInside('/a', '', {platform: POSIX}), false);
    assert.equal(isPathInside('a', 'a/b', {platform: POSIX}), false);
  });

  it('store guard keeps escaping paths out on the real host', () => {
    assert.throws(() => assertInside('/tmp/ita-root', '/etc/passwd'), /路径越出插件存储根目录/);
    assert.throws(() => assertInside('/tmp/ita-root', '/tmp/ita-root2/x'), /路径越出插件存储根目录/);
    assert.equal(assertInside('/tmp/ita-root', '/tmp/ita-root/projects'), '/tmp/ita-root/projects');
  });
});

describe('realpath canonicalization', () => {
  it('strips the extended-length prefix a native Windows realpath can return', () => {
    assert.equal(canonicalizeRealPath(String.raw`\\?\C:\Users\example`, {platform: WIN}), String.raw`C:\Users\example`);
    assert.equal(
      canonicalizeRealPath(String.raw`\\?\UNC\server\share\Results`, {platform: WIN}),
      String.raw`\\server\share\Results`,
    );
    assert.equal(canonicalizeRealPath('/Users/example', {platform: POSIX}), '/Users/example');
  });
});

describe('JSON transport preserves backslashes', () => {
  it('round-trips a Windows path through JSON unchanged', () => {
    const payload = {projectId: 'P-1', directory: String.raw`C:\Users\example\Desktop`};
    const wire = JSON.stringify(payload);
    assert.match(wire, /\\\\Users\\\\example\\\\Desktop/);
    const decoded = JSON.parse(wire);
    assert.equal(decoded.directory, String.raw`C:\Users\example\Desktop`);
    assert.equal(validateUserPath(decoded.directory, {platform: WIN}), String.raw`C:\Users\example\Desktop`);
  });

  it('keeps a Chinese path with spaces intact', () => {
    const directory = String.raw`C:\审计项目\2026 年度\核对结果`;
    assert.equal(JSON.parse(JSON.stringify({directory})).directory, directory);
    assert.equal(validateUserPath(directory, {platform: WIN}), directory);
  });
});

describe('portable delivery file names', () => {
  it('sanitizes Windows-illegal characters and empty names', () => {
    assert.equal(sanitizeFileBaseName('a/b:c*d?"e'), 'a b c d e');
    assert.equal(sanitizeFileBaseName('   '), '查询结果');
    assert.equal(sanitizeFileBaseName('..'), '查询结果');
  });

  it('handles Windows reserved device names', () => {
    assert.equal(sanitizeFileBaseName('CON'), 'CON_');
    assert.equal(sanitizeFileBaseName('nul'), 'nul_');
    assert.equal(sanitizeFileBaseName('COM1'), 'COM1_');
    assert.equal(sanitizeFileBaseName('CON.txt'), 'CON_.txt');
    assert.equal(sanitizeFileBaseName('CONSOLE'), 'CONSOLE', 'only exact device names are reserved');
    assert.equal(sanitizeFileBaseName('COM10'), 'COM10');
  });

  it('removes trailing dots and spaces and caps the length', () => {
    assert.equal(sanitizeFileBaseName('结果.'), '结果');
    assert.equal(sanitizeFileBaseName('结果. . '), '结果');
    assert.equal(sanitizeFileBaseName('.hidden'), 'hidden');
    assert.equal(sanitizeFileBaseName('x'.repeat(120)).length, 80);
  });

  it('keeps Chinese and spaces', () => {
    assert.equal(sanitizeFileBaseName('2026 年 审计 结果'), '2026 年 审计 结果');
  });
});

describe('filesystem errors become accurate messages', () => {
  const cases = [
    ['ENOENT', 'invalid-input', '不存在'],
    ['ENOTDIR', 'invalid-input', '不是文件夹'],
    ['EACCES', 'forbidden', '权限'],
    ['EPERM', 'forbidden', '权限'],
    ['ENOSPC', 'conflict', '空间不足'],
    ['EROFS', 'forbidden', '只读'],
    ['EINVAL', 'invalid-input', '不支持的字符'],
    ['ENAMETOOLONG', 'invalid-input', '过长'],
    ['ELOOP', 'invalid-input', '符号链接'],
  ];
  for (const [code, expectedCode, contains] of cases) {
    it(`maps ${code}`, () => {
      const error = Object.assign(new Error('raw fs text'), {code});
      const mapped = describeFsError(error, {label: '保存目录'});
      assert.ok(mapped !== null);
      assert.equal(mapped.code, expectedCode);
      assert.match(mapped.message, new RegExp(contains));
      assert.equal(mapped.message.includes('raw fs text'), false);
    });
  }

  it('returns null for an unknown failure so the caller keeps context', () => {
    assert.equal(describeFsError(new Error('boom')), null);
    assert.equal(describeFsError(null), null);
  });
});
