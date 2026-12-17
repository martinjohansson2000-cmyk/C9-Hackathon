import assert from 'node:assert/strict';
import test from 'node:test';
import { HISTORICAL_PATCHES, mergePatchCatalogs, parseRiotPatchVersions } from './riotPatchCatalog.ts';
import { normalizePatchIdentifier, parsePatchKey } from './patchMeta.ts';

test('normalizes authentic Data Dragon releases, deduplicates builds, and orders by year', () => {
  const patches = parseRiotPatchVersions([
    '16.24.1',
    '16.24.2',
    '16.23.1',
    '16.1.1',
    '15.24.1',
    '15.1.1',
    '15.4.1',
    '14.24.1',
    'lolpatch_7.20',
    '4.20.5',
    '4.21.5',
    '12.24.1',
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
    '26.01',
    '25.24',
    '25.4',
    '25.S1.1',
    '14.24',
    '7.20',
    '4.20',
    '3.6',
    '1.0.0.154',
    '1.0.0.153',
    '1.0.0.152',
    '1.0.0.151',
  ]);
  assert.equal(patches.includes('24.25'), false, 'the catalog does not synthesize missing patch numbers');
  assert.equal(patches.includes('4.21'), false, 'Season 4 ended at patch 4.20');
  assert.equal(patches.includes('12.24'), false, 'the 2022 patch catalog ends at 12.23');
});

test('patch parser honors representative identifiers across legacy, thematic, and annual eras', () => {
  const examples = [
    ['V0.9.25.34', 2009, 'client-version', null, '0.9.25.34'],
    ['V1.0.0.70', 2010, 'client-version', null, '1.0.0.70'],
    ['V1.0.0.109', 2011, 'client-version', null, '1.0.0.109'],
    ['V1.0.0.151', 2012, 'client-version', null, '1.0.0.151'],
    ['V3.01', 2013, 'season.patch', 3, '3.01'],
    ['V4.20', 2014, 'season.patch', 4, '4.20'],
    ['V14.24', 2024, 'season.patch', 14, '14.24'],
    ['V25.S1.3', 2025, 'thematic', null, '25.S1.3'],
    ['V25.4', 2025, 'annual', null, '25.4'],
    ['V26.01', 2026, 'annual', null, '26.01'],
  ];

  for (const [rawId, annualCycleYear, convention, seasonNumber, canonicalLabel] of examples) {
    const identity = normalizePatchIdentifier(rawId);
    assert.ok(identity, `${rawId} is a supported patch identifier`);
    assert.equal(identity.annualCycleYear, annualCycleYear, rawId);
    assert.equal(identity.convention, convention, rawId);
    assert.equal(identity.seasonNumber, seasonNumber, rawId);
    assert.equal(identity.rawId, rawId, rawId);
    assert.equal(identity.canonicalLabel, canonicalLabel, rawId);
  }
  for (let year = 2015; year <= 2023; year += 1) {
    const seasonNumber = year - 2010;
    const identity = normalizePatchIdentifier(`V${seasonNumber}.1`);
    assert.equal(identity?.annualCycleYear, year, `Season ${seasonNumber} belongs to ${year}`);
    assert.equal(identity?.convention, 'season.patch');
    assert.equal(identity?.seasonNumber, seasonNumber);
    assert.equal(identity?.canonicalLabel, `${seasonNumber}.1`);
  }
  assert.equal(parsePatchKey('3.16'), null);
  assert.equal(parsePatchKey('4.21'), null);
  assert.equal(parsePatchKey('12.23')?.year, 2022);
  assert.equal(parsePatchKey('12.24'), null);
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
  assert.deepEqual(mergePatchCatalogs(['16.24.1', '26.23'], ['26.24', '26.01'], ['26.22']), ['26.24', '26.23', '26.22', '26.01']);
});