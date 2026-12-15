import assert from 'node:assert/strict';
import test from 'node:test';
import { HISTORICAL_PATCHES, mergePatchCatalogs, parseRiotPatchVersions } from './riotPatchCatalog.ts';
import { parsePatchKey } from './patchMeta.ts';

test('normalizes authentic Data Dragon releases, deduplicates builds, and orders by year', () => {
  const patches = parseRiotPatchVersions([
    '16.24.1',
    '16.24.2',
    '16.23.1',
    '15.24.1',
    '15.1.1',
    '15.4.1',
    '14.24.1',
    'lolpatch_7.20',
    '4.21.5',
    '3.6.15',
    '0.151.2',
    '0.152.115',
    '0.153.2',
    '0.154.3',
    '0.150.1',
    'not-a-release',
    null,
  ]);

  assert.deepEqual(patches, [
    '26.24',
    '26.23',
    '25.24',
    '25.S1.4',
    '25.S1.1',
    '14.24',
    '7.20',
    '4.21',
    '3.6',
    '1.0.0.154',
    '1.0.0.153',
    '1.0.0.152',
    '1.0.0.151',
  ]);
  assert.equal(patches.includes('14.25'), false, 'the catalog does not synthesize missing patch numbers');
});

test('historical catalog uses documented releases and keeps known gaps', () => {
  assert.ok(HISTORICAL_PATCHES.includes('0.9.25.34'), 'includes the 2009 closed-beta release');
  assert.ok(HISTORICAL_PATCHES.includes('1.0.0.32'), 'includes the first open-beta release');
  assert.ok(HISTORICAL_PATCHES.includes('3.01'), 'includes early zero-padded 2013 releases');
  assert.ok(HISTORICAL_PATCHES.includes('3.10a'), 'includes the published lettered balance patch');
  assert.equal(HISTORICAL_PATCHES.includes('1.0.0.117'), false);
  assert.equal(HISTORICAL_PATCHES.includes('1.0.0.137'), false);
  assert.ok(HISTORICAL_PATCHES.every((patch) => parsePatchKey(patch)), 'every listed patch has a sortable year');
});

test('rejects malformed or non-array Data Dragon version payloads', () => {
  assert.deepEqual(parseRiotPatchVersions({ versions: ['16.24.1'] }), []);
  assert.deepEqual(parseRiotPatchVersions(['', 'lolpatch_26.24.1', '0.155.1']), []);
});

test('merges launch, match-history, and balance-feed patch sources canonically and chronologically', () => {
  assert.deepEqual(mergePatchCatalogs(['16.24.1', '26.23'], ['26.24', '26.01'], ['26.22']), ['26.24', '26.23', '26.22', '26.1']);
});