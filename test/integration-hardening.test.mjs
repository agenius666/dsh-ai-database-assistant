/**
 * Integration hardening added during the Windows-audit merge review.
 *
 * These two escapes are **not** part of the Windows fix set; they were found
 * while independently reviewing it:
 *   1. `exportReport` checked only the lexical path inside the report root, so a
 *      symlink/junction placed inside the root could redirect the write outside.
 *   2. The store guard validated the parent's real path, but a symlink at the
 *      target file itself was still followed by read/append/copy.
 *
 * @module test/integration-hardening.test
 */
import assert from 'node:assert/strict';
import {lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {basename, join, resolve, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {describe, it} from 'node:test';

import {verifyPack} from '../src/export/evidence.js';
import {createAssistantService} from '../src/services/index.js';
import {JsonStore} from '../src/store.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});

/**
 * Remove one of our own temporary fixtures.
 *
 * @param {string} target directory.
 * @returns {Promise<void>} resolves after removal.
 */
async function removeFixture(target) {
  const resolved = resolve(target);
  const temporaryRoot = resolve(tmpdir());
  if (!(resolved === temporaryRoot || resolved.startsWith(`${temporaryRoot}${sep}`)) || !basename(resolved).startsWith('ita-integ-')) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

describe('integration hardening', () => {
  it('exportReport refuses a symlink inside the report root that points outside', async () => {
    const base = await mkdtemp(join(tmpdir(), 'ita-integ-report-'));
    try {
      const reportRoot = join(base, 'reports');
      const outside = join(base, 'outside');
      await mkdir(reportRoot, {recursive: true});
      await mkdir(outside, {recursive: true});
      const link = join(reportRoot, 'escape');
      // Junctions are the unprivileged Windows reparse-point equivalent; the
      // product's containment check treats them as symlinks (lstat).
      await symlink(await realpath(outside), link, process.platform === 'win32' ? 'junction' : 'dir');

      const service = createAssistantService({
        store: new JsonStore(join(base, 'store'), {logger}),
        logger,
        config: {reportRoot},
      });
      const project = await service.projects.createProject({name: '报告目录'});

      await assert.rejects(service.exportReport(project.id, 'RUN-1', 'csv', link), (error) => {
        assert.equal(error.code, 'forbidden');
        return true;
      });
      assert.deepEqual(await readFile(join(outside, 'x'), 'utf8').catch(() => null), null);

      // A real directory inside the root passes the containment check and only
      // fails later because the run does not exist.
      await assert.rejects(service.exportReport(project.id, 'RUN-1', 'csv', join(reportRoot, 'ok')), (error) => {
        assert.equal(error.code, 'not-found');
        return true;
      });
    } finally {
      await removeFixture(base);
    }
  });

  it('verifyPack reports a manifest path that escapes the pack instead of reading it', async () => {
    const base = await mkdtemp(join(tmpdir(), 'ita-integ-evidence-'));
    try {
      const pack = join(base, 'pack');
      await mkdir(pack, {recursive: true});
      const outside = join(base, 'outside.txt');
      await writeFile(outside, 'outside', 'utf8');
      await writeFile(join(pack, 'ok.txt'), 'inside', 'utf8');
      const manifest = {
        files: [
          {path: 'ok.txt', sha256: '0'.repeat(64)},
          {path: '../outside.txt', sha256: '0'.repeat(64)},
          {path: '/etc/hosts', sha256: '0'.repeat(64)},
        ],
      };
      await writeFile(join(pack, 'manifest.json'), JSON.stringify(manifest), 'utf8');
      const result = await verifyPack(pack);
      assert.equal(result.ok, false);
      assert.deepEqual(result.mismatches.sort(), ['../outside.txt', '/etc/hosts', 'ok.txt'].sort());
    } finally {
      await removeFixture(base);
    }
  });

  it('store refuses a symlinked target for read/append/write', async (t) => {
    const base = await mkdtemp(join(tmpdir(), 'ita-integ-store-'));
    try {
      const storeRoot = join(base, 'store');
      await mkdir(storeRoot, {recursive: true});
      const outside = join(base, 'outside.txt');
      await writeFile(outside, 'top secret', 'utf8');
      const link = join(storeRoot, 'member.json');
      try {
        await symlink(outside, link);
      } catch (error) {
        if (process.platform === 'win32' && (error.code === 'EPERM' || error.code === 'EACCES')) {
          t.skip('Windows 未启用开发者模式/符号链接提权，普通进程无法创建文件符号链接；目录 junction 防御另行验证');
          return;
        }
        throw error;
      }

      const store = new JsonStore(storeRoot, {logger});
      await assert.rejects(store.readJson('member.json', null), /符号链接/);
      await assert.rejects(store.readText('member.json'), /符号链接/);
      await assert.rejects(store.appendJsonl('member.json', {a: 1}), /符号链接/);
      await assert.rejects(store.writeText('member.json', 'x'), /符号链接/);
      assert.equal(await readFile(outside, 'utf8'), 'top secret', '外部文件不得被修改');

      // A normal member still works.
      await store.writeJson('ok.json', {value: 1});
      assert.deepEqual(await store.readJson('ok.json', null), {value: 1});
    } finally {
      await removeFixture(base);
    }
  });

  it('store refuses a junction mounted at a member path (Windows reparse point)', async (t) => {
    if (process.platform !== 'win32') {
      t.skip('仅在 Windows 上验证 junction/reparse point');
      return;
    }
    const base = await mkdtemp(join(tmpdir(), 'ita-integ-store-junc-'));
    try {
      const storeRoot = join(base, 'store');
      await mkdir(storeRoot, {recursive: true});
      const outsideDir = join(base, 'outside-dir');
      await mkdir(outsideDir, {recursive: true});
      await writeFile(join(outsideDir, 'member.json'), 'top secret', 'utf8');
      const link = join(storeRoot, 'member.json');
      await symlink(outsideDir, link, 'junction');
      assert.equal((await lstat(link)).isSymbolicLink(), true);

      const store = new JsonStore(storeRoot, {logger});
      await assert.rejects(store.readJson('member.json', null), /符号链接/);
      await assert.rejects(store.readText('member.json'), /符号链接/);
      await assert.rejects(store.appendJsonl('member.json', {a: 1}), /符号链接/);
      await assert.rejects(store.writeText('member.json', 'x'), /符号链接/);
      assert.equal(await readFile(join(outsideDir, 'member.json'), 'utf8'), 'top secret', '重解析点外部文件不得被修改');
    } finally {
      await removeFixture(base);
    }
  });
});
