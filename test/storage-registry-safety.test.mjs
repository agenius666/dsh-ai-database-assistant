/**
 * PS-2 regression: a corrupt project registry must never be treated as a fresh
 * empty configuration.
 *
 * The old store quarantined `projects.json` on a JSON syntax error and returned
 * `{projects: []}`. The next create/update/delete wrote that empty state back,
 * so every existing project disappeared from the workbench (their data
 * directories stayed on disk, orphaned). These tests pin:
 *   * missing file  = first start (writable);
 *   * corrupt file  = refused read/write, original bytes preserved;
 *   * invalid shape = refused as well;
 *   * recovery      = restoring the file resumes exactly where it left off.
 *
 * @module test/storage-registry-safety.test
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, sep} from 'node:path';
import {describe, it} from 'node:test';

import {createAssistantService} from '../src/services/index.js';
import {JsonStore} from '../src/store.js';

const logger = Object.freeze({info() {}, warn() {}, error() {}, debug() {}});

async function removeFixture(target) {
  const resolved = resolve(target);
  const tempRoot = resolve(tmpdir());
  if (!(resolved === tempRoot || resolved.startsWith(`${tempRoot}${sep}`))) {
    throw new Error(`拒绝清理非测试目录：${resolved}`);
  }
  await rm(resolved, {recursive: true, force: true});
}

async function fixture(config = {}) {
  const root = await mkdtemp(join(tmpdir(), 'ps2-registry-'));
  const store = new JsonStore(root, {logger});
  const service = createAssistantService({store, logger, config});
  return {root, store, service, cleanup: () => removeFixture(root)};
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const registryPath = (root) => join(root, 'projects.json');

async function assertCorruptFailure(promise, pattern) {
  await assert.rejects(promise, (error) => error.code === 'storage-corrupt' && pattern.test(error.message));
}

describe('project registry corruption safety (PS-2)', () => {
  it('treats a missing registry as a legitimate first start', async () => {
    const {root, service, cleanup} = await fixture();
    try {
      assert.deepEqual(await service.projects.listProjects(), []);
      const project = await service.projects.createProject({name: '首个项目'});
      assert.equal(project.name, '首个项目');
      const registry = JSON.parse(await readFile(registryPath(root), 'utf8'));
      assert.equal(registry.projects.length, 1);
      assert.equal(registry.projects[0].id, project.id);
    } finally {
      await cleanup();
    }
  });

  it('keeps every project when a normal registry is updated and one is deleted', async () => {
    const {root, store, service, cleanup} = await fixture();
    try {
      const a = await service.projects.createProject({name: 'A'});
      const b = await service.projects.createProject({name: 'B'});
      await store.writeJson(`projects/${a.id}/sources.json`, {sources: [{id: 'S-a', kind: 'database', name: 'a', dialect: 'sqlite', file: '/tmp/a.db'}]});
      const sourcesA = sha256(await readFile(join(root, 'projects', a.id, 'sources.json')));
      await service.projects.updateProject(b.id, {description: '更新后的 B'});
      await service.projects.deleteProject(a.id);
      const rest = await service.projects.listProjects();
      assert.deepEqual(rest.map((project) => project.name), ['B']);
      assert.equal(rest[0].description, '更新后的 B');
      // Deleting a project retains its data directory by design.
      assert.equal((await stat(join(root, 'projects', a.id))).isDirectory(), true);
      assert.equal(sha256(await readFile(join(root, 'projects', a.id, 'sources.json'))), sourcesA);
    } finally {
      await cleanup();
    }
  });

  const corruptCases = [
    ['invalid JSON', '{"projects": ['],
    ['truncated JSON', '{"projects":[{"id":"P-1","name":"A"}'],
    ['empty file', ''],
    ['wrong projects type', '{"projects": {}}'],
    ['non-object entries', '{"projects": ["x", null, 1]}'],
    ['missing createdAt', '{"projects":[{"id":"P-1","name":"A"}]}'],
    ['duplicate project ids', '{"projects":[{"id":"P-1","name":"A","createdAt":"2026-01-01T00:00:00.000Z"},{"id":"P-1","name":"B","createdAt":"2026-01-02T00:00:00.000Z"}]}'],
  ];

  for (const [label, content] of corruptCases) {
    it(`refuses to read or overwrite a registry with ${label}`, async () => {
      const {root, store, service, cleanup} = await fixture();
      try {
        const a = await service.projects.createProject({name: 'A'});
        const b = await service.projects.createProject({name: 'B'});
        await store.writeJson(`projects/${a.id}/sources.json`, {sources: [{id: 'S-a'}]});
        const beforeDirs = (await readdir(join(root, 'projects'))).sort();
        await writeFile(registryPath(root), content, 'utf8');
        const corruptSha = sha256(await readFile(registryPath(root)));

        await assertCorruptFailure(service.projects.listProjects(), /projects\.json/);
        await assertCorruptFailure(service.projects.createProject({name: 'C'}), /projects\.json/);
        await assertCorruptFailure(service.projects.updateProject(b.id, {description: 'x'}), /projects\.json/);

        // Original bytes are untouched, not renamed away, and not replaced.
        assert.equal(sha256(await readFile(registryPath(root))), corruptSha);
        const rootEntries = await readdir(root);
        assert.equal(rootEntries.filter((entry) => entry === 'projects.json').length, 1);
        assert.equal(rootEntries.some((entry) => entry.startsWith('projects.json.corrupt-')), false);
        assert.deepEqual((await readdir(join(root, 'projects'))).sort(), beforeDirs);
        assert.equal((await stat(join(root, 'projects', a.id))).isDirectory(), true);
      } finally {
        await cleanup();
      }
    });
  }

  it('does not reopen the overwrite path when a quarantine file already exists', async () => {
    const {root, service, cleanup} = await fixture();
    try {
      await service.projects.createProject({name: 'A'});
      const good = await readFile(registryPath(root));
      await writeFile(join(root, 'projects.json.corrupt-1700000000000'), '{"projects":[', 'utf8');
      // Valid main registry still reads, with the leftover quarantine untouched.
      assert.deepEqual((await service.projects.listProjects()).map((project) => project.name), ['A']);
      // Corrupt main with a quarantine present must still refuse (no ENOENT hole).
      await writeFile(registryPath(root), '{"projects": [', 'utf8');
      await assertCorruptFailure(service.projects.listProjects(), /projects\.json/);
      await writeFile(registryPath(root), good);
      assert.deepEqual((await service.projects.listProjects()).map((project) => project.name), ['A']);
    } finally {
      await cleanup();
    }
  });

  it('resumes with the original data after the registry is repaired', async () => {
    const {root, store, service, cleanup} = await fixture();
    try {
      const a = await service.projects.createProject({name: 'A'});
      const b = await service.projects.createProject({name: 'B'});
      await store.writeJson(`projects/${a.id}/sources.json`, {sources: [{id: 'S-a', kind: 'database', name: 'a', dialect: 'mysql', host: 'h', port: 3306, user: 'u', database: 'd'}]});
      const sourcesA = sha256(await readFile(join(root, 'projects', a.id, 'sources.json')));
      const good = await readFile(registryPath(root));
      await writeFile(registryPath(root), 'not-json', 'utf8');
      await assertCorruptFailure(service.projects.listProjects(), /projects\.json/);

      // User repair: put the original registry back (exactly what a backup would do).
      await writeFile(registryPath(root), good);
      assert.deepEqual((await service.projects.listProjects()).map((project) => project.name), ['A', 'B']);
      const c = await service.projects.createProject({name: 'C'});
      assert.deepEqual((await service.projects.listProjects()).map((project) => project.name), ['A', 'B', 'C']);
      assert.equal(sha256(await readFile(join(root, 'projects', a.id, 'sources.json'))), sourcesA);
      assert.equal((await stat(join(root, 'projects', b.id))).isDirectory(), true);
      assert.equal(c.name, 'C');
    } finally {
      await cleanup();
    }
  });

  it('ignores leftover temp files and keeps the registry readable', async () => {
    const {root, service, cleanup} = await fixture();
    try {
      await service.projects.createProject({name: 'A'});
      const stale = join(root, 'projects.json.tmp-999-abcdef');
      await writeFile(stale, 'partial', 'utf8');
      assert.deepEqual((await service.projects.listProjects()).map((project) => project.name), ['A']);
      await service.projects.createProject({name: 'B'});
      assert.deepEqual((await service.projects.listProjects()).map((project) => project.name), ['A', 'B']);
      // The stale temp file is unrelated to the registry and is not consumed.
      assert.equal(await readFile(stale, 'utf8'), 'partial');
      assert.equal(JSON.parse(await readFile(registryPath(root), 'utf8')).projects.length, 2);
      await mkdir(join(root, 'unused'), {recursive: true});
    } finally {
      await cleanup();
    }
  });

  it('does not write the registry when a mutation rejects', async () => {
    const {root, service, cleanup} = await fixture();
    try {
      await service.projects.createProject({name: 'A'});
      const before = sha256(await readFile(registryPath(root)));
      await assert.rejects(service.projects.createProject({name: 'A'}), (error) => error.code === 'conflict');
      assert.equal(sha256(await readFile(registryPath(root))), before);
    } finally {
      await cleanup();
    }
  });
});

describe('per-project source registry corruption safety', () => {
  const sourceInput = {
    name: 'mysql-primary',
    dialect: 'mysql',
    driverMode: 'native',
    host: 'db.example.com',
    port: 3306,
    user: 'reader',
    database: 'app',
    tlsMode: 'disabled',
  };

  it('refuses every read and write of a corrupt sources.json and preserves its bytes', async () => {
    const {root, service, cleanup} = await fixture({nativeDrivers: {mysql: true}});
    try {
      const project = await service.projects.createProject({name: '项目A'});
      const source = await service.projects.createDatabaseSource(project.id, sourceInput);
      assert.equal((await service.projects.listSources(project.id)).length, 1);
      const sourcesPath = join(root, 'projects', project.id, 'sources.json');
      const good = await readFile(sourcesPath);
      // Corrupt the durable per-project connection registry exactly as a damaged
      // disk write would, then keep a digest of the bytes to prove they survive.
      await writeFile(sourcesPath, '{"sources": [', 'utf8');
      const corrupt = sha256(await readFile(sourcesPath));

      // Every entry point that used the store's destructive "quarantine and
      // return empty" default must now fail with the actionable storage error.
      await assertCorruptFailure(service.projects.listSources(project.id), /sources\.json/);
      await assertCorruptFailure(service.projects.requireSource(project.id, source.id), /sources\.json/);
      await assertCorruptFailure(service.projects.createDatabaseSource(project.id, {...sourceInput, name: 'mysql-second'}), /sources\.json/);
      await assertCorruptFailure(service.projects.updateSource(project.id, source.id, {host: 'other.example.com'}), /sources\.json/);
      await assertCorruptFailure(service.projects.deleteSource(project.id, source.id), /sources\.json/);
      await assertCorruptFailure(service.projects.inspectCatalog(project.id, source.id), /sources\.json/);
      // Cross-project maintenance tolerates one damaged project instead of
      // coupling every other project to it (the project record itself can still
      // be deleted; see "still deletes a project whose own sources.json...").
      assert.equal((await service.projects.credentialRefsInUse()) instanceof Set, true);

      // The file was neither renamed to a quarantine file nor reopened as empty.
      assert.equal(sha256(await readFile(sourcesPath)), corrupt);
      const projectEntries = await readdir(join(root, 'projects', project.id));
      assert.equal(projectEntries.filter((entry) => entry === 'sources.json').length, 1);
      assert.equal(projectEntries.some((entry) => entry.startsWith('sources.json.corrupt-')), false);
      assert.deepEqual((await service.projects.listProjects()).map((entry) => entry.name), ['项目A']);

      // User repair restores full read/write behavior on the same files.
      await writeFile(sourcesPath, good);
      assert.equal((await service.projects.listSources(project.id)).length, 1);
      const updated = await service.projects.updateSource(project.id, source.id, {host: 'repaired.example.com'});
      assert.equal(updated.host, 'repaired.example.com');
      assert.equal((await service.projects.createDatabaseSource(project.id, {...sourceInput, name: 'mysql-second'})).name, 'mysql-second');
      assert.equal((await service.projects.listSources(project.id)).length, 2);
    } finally {
      await cleanup();
    }
  });

  it('treats a missing sources.json as "no connections yet" and rejects an invalid shape', async () => {
    const {root, service, cleanup} = await fixture({nativeDrivers: {mysql: true}});
    try {
      const project = await service.projects.createProject({name: '项目B'});
      assert.deepEqual(await service.projects.listSources(project.id), []);
      const added = await service.projects.createDatabaseSource(project.id, sourceInput);
      assert.equal(added.name, sourceInput.name);
      const sourcesPath = join(root, 'projects', project.id, 'sources.json');
      // A structurally valid JSON file with the wrong shape is corruption too:
      // accepting it would make the next write persist that empty object.
      await writeFile(sourcesPath, '{"sources": {}}', 'utf8');
      const corrupt = sha256(await readFile(sourcesPath));
      await assertCorruptFailure(service.projects.listSources(project.id), /sources\.json/);
      // Writes go through the same shape check: no mutation may replace it.
      await assertCorruptFailure(service.projects.updateSource(project.id, added.id, {host: 'other.example.com'}), /sources\.json/);
      await assertCorruptFailure(service.projects.deleteSource(project.id, added.id), /sources\.json/);
      await assertCorruptFailure(service.projects.createDatabaseSource(project.id, {...sourceInput, name: 'mysql-second'}), /sources\.json/);
      assert.equal(sha256(await readFile(sourcesPath)), corrupt);
    } finally {
      await cleanup();
    }
  });

  it('does not let a corrupt project block connection edits or deletes in another project', async () => {
    const {root, service, cleanup} = await fixture({nativeDrivers: {mysql: true}});
    try {
      const corruptProject = await service.projects.createProject({name: '损坏项目'});
      const healthy = await service.projects.createProject({name: '健康项目'});
      const kept = await service.projects.createDatabaseSource(healthy.id, {...sourceInput, name: 'b-keep'});
      const doomed = await service.projects.createDatabaseSource(healthy.id, {...sourceInput, name: 'b-delete'});
      const corruptPath = join(root, 'projects', corruptProject.id, 'sources.json');
      await writeFile(corruptPath, '{"sources": [', 'utf8');
      const corruptBytes = sha256(await readFile(corruptPath));

      // The route-level credential cleanup runs credentialRefsInUse() after the
      // mutation, so an unrelated corrupt project must not fail the operation.
      const updated = await service.projects.updateSource(healthy.id, kept.id, {host: 'repaired.example.com'});
      assert.equal(updated.host, 'repaired.example.com');
      assert.deepEqual(await service.projects.deleteSource(healthy.id, doomed.id), {deleted: true});
      assert.deepEqual((await service.projects.listSources(healthy.id)).map((entry) => entry.name), ['b-keep']);
      const refsInUse = await service.projects.credentialRefsInUse();
      assert.equal(refsInUse instanceof Set, true, '占用检查必须跳过损坏项目而不是抛错');

      // The corrupt project is still registered and its bytes are untouched.
      assert.deepEqual((await service.projects.listProjects()).map((entry) => entry.name).sort(), ['健康项目', '损坏项目']);
      assert.equal(sha256(await readFile(corruptPath)), corruptBytes);
    } finally {
      await cleanup();
    }
  });

  it('still deletes a project whose own sources.json is corrupt', async () => {
    const {root, service, cleanup} = await fixture({nativeDrivers: {mysql: true}});
    try {
      const corruptProject = await service.projects.createProject({name: '待删除'});
      const healthy = await service.projects.createProject({name: '保留'});
      await service.projects.createDatabaseSource(healthy.id, sourceInput);
      const corruptPath = join(root, 'projects', corruptProject.id, 'sources.json');
      await writeFile(corruptPath, '{"sources": [', 'utf8');
      const corruptBytes = sha256(await readFile(corruptPath));

      const deleted = await service.projects.deleteProject(corruptProject.id);
      assert.equal(deleted.deleted, true);
      assert.deepEqual((await service.projects.listProjects()).map((entry) => entry.name), ['保留']);
      // The record is gone but the damaged bytes and data directory are retained.
      assert.equal(sha256(await readFile(corruptPath)), corruptBytes);
      assert.equal((await stat(join(root, 'projects', corruptProject.id))).isDirectory(), true);
    } finally {
      await cleanup();
    }
  });
});

describe('per-project result and session registry corruption safety', () => {
  it('refuses to read or overwrite a corrupt results.json index', async () => {
    const {root, store, service, cleanup} = await fixture();
    try {
      const project = await service.projects.createProject({name: '结果项目'});
      const resultsPath = join(root, 'projects', project.id, 'results.json');
      await store.writeJson(`projects/${project.id}/results.json`, {
        results: [{
          resultId: 'RES-1', purpose: '分析', baseName: 'query', columns: ['a'], rowCount: 1,
          complete: true, truncated: false, elapsedMs: 5, consistency: {level: 'single-statement'},
          createdAt: '2026-01-01T00:00:00.000Z', mode: 'final',
        }],
      });
      assert.equal((await service.assistant.listResults(project.id)).length, 1);
      const good = await readFile(resultsPath);
      await writeFile(resultsPath, '{"results": [', 'utf8');
      const corrupt = sha256(await readFile(resultsPath));

      await assertCorruptFailure(service.assistant.listResults(project.id), /results\.json/);
      await assertCorruptFailure(service.assistant.listResultsPage(project.id), /results\.json/);
      await assertCorruptFailure(service.assistant.clearResults(project.id), /results\.json/);

      assert.equal(sha256(await readFile(resultsPath)), corrupt);
      const projectEntries = await readdir(join(root, 'projects', project.id));
      assert.equal(projectEntries.some((entry) => entry.startsWith('results.json.corrupt-')), false);
      await writeFile(resultsPath, good);
      assert.equal((await service.assistant.listResults(project.id)).length, 1);
    } finally {
      await cleanup();
    }
  });

  it('refuses to overwrite a corrupt per-session final-query state', async () => {
    const {root, service, cleanup} = await fixture();
    try {
      const project = await service.projects.createProject({name: '会话项目'});
      const sessionId = 'session-corrupt-fixture';
      const sessionKey = createHash('sha256').update(sessionId).digest('hex').slice(0, 32);
      const sessionDir = join(root, 'projects', project.id, 'assistant-sessions');
      await mkdir(sessionDir, {recursive: true});
      const statePath = join(sessionDir, `${sessionKey}.json`);
      await writeFile(statePath, '{"sessionId":', 'utf8');
      const corrupt = sha256(await readFile(statePath));
      await assertCorruptFailure(service.assistant.latestFinalSummary(project.id, sessionId), /会话最终查询状态/);
      assert.equal(sha256(await readFile(statePath)), corrupt);
      const entries = await readdir(sessionDir);
      assert.equal(entries.filter((entry) => entry === `${sessionKey}.json`).length, 1);
      assert.equal(entries.some((entry) => entry.startsWith(`${sessionKey}.json.corrupt-`)), false);
    } finally {
      await cleanup();
    }
  });
});
