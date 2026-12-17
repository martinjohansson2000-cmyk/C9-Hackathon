import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPatchDatabaseAudit } from './auditPatchDatabase.mjs';
import { comparePatchChronology } from '../src/core/patchMeta.ts';
import { createPatchBalanceFeed } from '../src/core/patchBalanceFeed.ts';

test('database patch audit covers source/tier rows, normalized chronology, duplicates, and Oracle index gaps', () => {
  const audit = buildPatchDatabaseAudit({
    gamesRows: [
      { title: 'lol', game_id: 'grid-9', series_id: 'lck', patch: '16.9' },
      { title: 'lol', game_id: 'oe:game-10', series_id: 'lpl', patch: '26.10' },
      { title: 'lol', game_id: 'grid-tier2', series_id: 'tier2', patch: '26.9' },
      { title: 'lol', game_id: 'grid-missing', series_id: 'lck', patch: '', started_at: '2026-03-01T10:00:00Z' },
      { title: 'lol', game_id: 'grid-malformed', series_id: 'lck', patch: '26.spring' },
      { title: 'lol', game_id: 'grid-out-of-range', series_id: 'lck', patch: '29.1' },
    ],
    discoveredGameRows: [
      { title: 'lol', game_id: 'grid-9', series_id: 'lck', patch: '26.9' },
    ],
    seriesRows: [
      { series_id: 'lck', event: 'LCK' },
      { series_id: 'lpl', event: 'LPL' },
      { series_id: 'tier2', event: 'HLL' },
    ],
    oracleStatsGameIds: ['oe:game-10', 'oe:orphan'],
  }, createPatchBalanceFeed({ '16.10': { champions: [] } }));

  assert.equal(audit.databaseGameRowsAudited, 7);
  assert.equal(audit.distinctGameIdsAudited, 6);
  assert.equal(audit.duplicateGameRows, 1);
  assert.deepEqual(audit.duplicateGameIdSample, ['grid-9']);
  assert.equal(audit.duplicateGameIdsWithModernTierOne, 1);
  assert.deepEqual(audit.duplicateGameIdModernTierOneSample, ['grid-9']);
  assert.equal(audit.modernTierOneDuplicateIdsWithConflictingPatches, 0);
  assert.equal(audit.modernTierOneDuplicateIdsWithMixedTiers, 0);
  assert.equal(audit.modernTierOneDuplicateIdsWithPatchlessCopies, 0);
  assert.equal(audit.modernTierOneFirstCopyPatchlessIds, 0);
  assert.equal(audit.oracleStatsGamesAudited, 2);
  assert.deepEqual(audit.missingOracleStatsGameIds, ['oe:orphan']);
  assert.equal(audit.patchCatalogIndex.gamesAudited, 7);
  assert.equal(audit.patchCatalogIndex.missingPatchGames, 1);
  assert.equal(audit.patchlessRowsByTier.tier1, 1);
  assert.equal(audit.patchlessRowsBySource.grid, 1);
  assert.equal(audit.modernTierOnePatchlessRows, 1);
  assert.deepEqual(audit.patchlessRowsByStartedYearTier, { 2026: { tier1: 1, tier2_plus: 0 } });
  assert.equal(audit.malformedPatchRows, 1);
  assert.deepEqual(audit.malformedPatchValueCounts, { '26.spring': 1 });
  assert.equal(audit.futurePatchRowsQuarantined, 1, 'future-labeled rows are counted for quarantine without disappearing from the audit');
  assert.deepEqual(audit.futurePatchLabelsQuarantined, ['29.01']);
  assert.deepEqual(audit.futurePatchRowsByYear, { 2029: 1 });
  assert.deepEqual(audit.patchCatalogIndex.malformedPatchGames, [{ gameId: 'grid-malformed', value: '26.spring' }]);
  assert.deepEqual(audit.patchCatalogIndex.patches.map(({ patch }) => patch), ['26.09', '26.10', '29.01']);
  assert.ok(comparePatchChronology(audit.patchCatalogIndex.patches[0].patch, audit.patchCatalogIndex.patches[1].patch) < 0);
  assert.deepEqual(audit.patchCatalogIndex.patches[0], {
    patch: '26.09', canonicalKey: '2026:9', annualCycleYear: 2026, sequenceNumber: 9,
    thematicSeason: 2, thematicSeasonStartDate: '2026-04-29', nextThematicSeasonStartDate: '2026-07-29',
    games: 3,
    sourceGames: { grid: 3, oracles_elixir: 0 },
    tierGames: { tier1: 2, tier2_plus: 1 },
    hasBalanceFeed: false,
  });
  assert.deepEqual(audit.patchCatalogIndex.patchesMissingBalanceFeed, ['26.09', '29.01']);
  assert.deepEqual(audit.patchesOutsideRequestedYears, ['29.01']);
  assert.equal(audit.futurePatchRowsQuarantined, 1);
  assert.deepEqual(audit.futurePatchRowsByYearTier, { 2029: { tier1: 1, tier2_plus: 0 } });
  assert.deepEqual(audit.futurePatchRowsByTier, { tier1: 1, tier2_plus: 0 });
  assert.deepEqual(audit.futurePatchRowsBySource, { grid: 1, oracles_elixir: 0 });
  assert.equal(audit.futureModernTierOneRows, 1);
  assert.equal(audit.modernTierOnePatchlessRows, 1, 'dated Tier 1 records with no patch remain separately measurable');
  assert.deepEqual(audit.patchlessRowsByStartedYearTier, { 2026: { tier1: 1, tier2_plus: 0 } });
});

test('live patch 26.24 remains in range while future, patchless, and duplicate rows are reported separately', () => {
  const audit = buildPatchDatabaseAudit({
    gamesRows: [
      { title: 'lol', game_id: 'grid-live-duplicate', series_id: 'lck', patch: '26.24' },
      { title: 'lol', game_id: 'grid-future', series_id: 'lck', patch: '27.1' },
      { title: 'lol', game_id: 'grid-patchless', series_id: 'lck', patch: '' },
      { title: 'lol', game_id: 'grid-patchless-first', series_id: 'lck', patch: '' },
    ],
    discoveredGameRows: [
      { title: 'lol', game_id: 'grid-live-duplicate', series_id: 'lck', patch: '26.24' },
      { title: 'lol', game_id: 'grid-patchless-first', series_id: 'lck', patch: '26.24' },
    ],
    seriesRows: [{ series_id: 'lck', event: 'LCK' }],
  }, createPatchBalanceFeed({}));

  assert.equal(audit.currentLivePatchRows, 3);
  assert.equal(audit.currentLivePatchTierOneRows, 3);
  assert.equal(audit.futurePatchRowsQuarantined, 1);
  assert.deepEqual(audit.futurePatchLabelsQuarantined, ['27.01']);
  assert.deepEqual(audit.futurePatchRowsByYear, { 2027: 1 });
  assert.equal(audit.patchlessRowsExcludedFromForecastInputs, 2);
  assert.equal(audit.duplicateGameIdsWithModernTierOne, 2);
  assert.deepEqual(audit.duplicateGameIdModernTierOneSample, ['grid-live-duplicate', 'grid-patchless-first']);
  assert.equal(audit.modernTierOneDuplicateIdsWithConflictingPatches, 0);
  assert.equal(audit.modernTierOneDuplicateIdsWithMixedTiers, 0);
  assert.equal(audit.modernTierOneDuplicateIdsWithPatchlessCopies, 1);
  assert.equal(audit.modernTierOneFirstCopyPatchlessIds, 1);
  assert.deepEqual(audit.patchesOutsideRequestedYears, ['27.01']);
  assert.deepEqual(audit.patchCatalogIndex.patches.map(({ patch }) => patch), ['26.24', '27.01']);
});