import assert from 'node:assert/strict';
import test from 'node:test';
import { mergePatchCatalogs } from '../core/riotPatchCatalog.ts';
import { checkPatchLaunch, PATCH_LAUNCH_CACHE_KEY, readPatchLaunchCache, resolveLatestPatchSelection } from './patchLaunchUpdater.ts';

function memoryStorage(initialValue = null) {
  const values = new Map(initialValue ? [[PATCH_LAUNCH_CACHE_KEY, initialValue]] : []);
  return {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
  };
}

function response(payload, ok = true) {
  return { ok, status: ok ? 200 : 503, json: async () => payload };
}

test('launch detects and persists a newer patch while normalizing Data Dragon patch aliases', async () => {
  const storage = memoryStorage(JSON.stringify({ latestPatch: '26.23', patches: ['26.23'], checkedAt: '' }));
  const result = await checkPatchLaunch(async () => response(['16.24.1', '16.24.1', '16.23.1', '26.24.1']), storage);

  assert.equal(result.status, 'updated');
  assert.equal(result.latestPatch, '26.24');
  assert.equal(result.previousPatch, '26.23');
  assert.equal(result.ddragonVersion, '16.24.1');
  assert.deepEqual(result.patches.slice(0, 2), ['26.24', '26.23']);
  assert.deepEqual(readPatchLaunchCache(storage).patches.slice(0, 2), ['26.24', '26.23']);
  assert.equal(mergePatchCatalogs(result.patches, ['26.22']).includes(result.latestPatch), true, 'the detected patch is immediately selectable in the merged setup catalog');
});

test('offline and slow Data Dragon lookups return the cached patch catalog without blocking startup', async () => {
  const storage = memoryStorage(JSON.stringify({
    latestPatch: '26.24', ddragonVersion: '16.24.1', patches: ['26.24', '26.23'], checkedAt: '2026-01-01T00:00:00Z',
  }));
  const offline = await checkPatchLaunch(async () => { throw new Error('offline'); }, storage);
  assert.equal(offline.status, 'offline');
  assert.equal(offline.latestPatch, '26.24');
  assert.deepEqual(offline.patches, ['26.24', '26.23']);

  const startedAt = Date.now();
  const timedOut = await checkPatchLaunch(() => new Promise(() => {}), storage, 10);
  assert.equal(timedOut.status, 'offline');
  assert.ok(Date.now() - startedAt < 500, 'a lagging version endpoint is bounded by the short timeout');

  const slowJson = await checkPatchLaunch(async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }), storage, 10);
  assert.equal(slowJson.status, 'offline', 'a response body that stalls after headers is covered by the same timeout');
});

test('cached patch catalogs canonicalize aliases and discard labels invalid for their era', () => {
  const storage = memoryStorage(JSON.stringify({
    latestPatch: '25.S2.1',
    patches: ['14.3', '24.3', '12.24', '25.S2.1', '26.01'],
    checkedAt: '',
  }));

  assert.deepEqual(readPatchLaunchCache(storage), {
    latestPatch: '26.01',
    patches: ['26.01', '14.3'],
    checkedAt: '',
  });
});

test('first launch uses the canonical current patch as the seen-version fallback', async () => {
  const result = await checkPatchLaunch(async () => response(['16.24.1']), memoryStorage());
  assert.equal(result.status, 'current');
  assert.equal(result.isNewPatch, false);
  assert.equal(result.latestPatch, '26.24');
});

test('background patch refresh advances only the default-following selector, never an explicit selection', () => {
  assert.equal(resolveLatestPatchSelection('16.24.1', '26.25', '26.24', true), '26.25');
  assert.equal(resolveLatestPatchSelection('26.20', '26.25', '26.24', true), '26.20');
  assert.equal(resolveLatestPatchSelection('26.24', '26.25', '26.24', false), '26.24');
});