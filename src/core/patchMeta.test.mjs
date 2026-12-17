import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPatchMatchupMatrix,
  buildPatchExposureEvidence,
  buildPatchItemBuildRates,
  buildPatchItemDataCoverage,
  getPatchItemBuildReferencePatches,
  getPatchItemBuildSampleReliability,
  buildPatchCatalogIndex,
  buildPatchMetaByChampion,
  buildPatchOverview,
  buildPatchBacktestFeatureRow,
  buildTierOnePlayedPatchTimeline,
  buildRolePoolSeriesEvidence,
  applyLogitPatchAdjustment,
  calculateCumulativeSystemExposure,
  calculateCumulativePatchAdjustment,
  combinePatchDraftRipples,
  comparePatchChronology,
  countPatchOverviewGamesByPatch,
  CURRENT_LIVE_PATCH,
  decayCumulativePatchAdjustment,
  MAX_COMBINED_DRAFT_RIPPLE_PP,
  PATCH_IMPACT_ABLATION_STAGES,
  PATCH_META_MODEL_CONFIG,
  PATCH_SCHEMA_CONFIG,
  fitPatchImpactCalibration,
  getPatchProjectionConfidenceTier,
  getPatchProjectionUncertaintyBandPp,
  getThematicSeasonBoundaryContext,
  getRoleScopedPatchOverviewMovers,
  formatPatchOverviewCauseDescription,
  formatPatchOverviewCoachTag,
  formatPatchOverviewImpactNote,
  formatPatchOverviewRoleFitNote,
  formatPatchPresenceSplitShift,
  isValidPatchPresenceSplit,
  predictDirichletMultinomialPresence,
  formatPatchLabel,
  normalizePatchIdentifier,
  formatPatchOptionLabel,
  isCurrentLivePatch,
  listPatchOverviewLeagues,
  listPatchOverviewPatches,
  parsePatchKey,
  patchChangeTypeWeight,
  projectRolePoolPresence,
  projectPatchMatchupRipples,
  projectPatchSynergyRipples,
  ROLE_SOFTMAX_BETA,
  THEMATIC_SEASON_BOUNDARIES,
  runPatchImpactWalkForwardBacktest,
  solvePatchImpactRidge,
  sortPatchOverviewMovers,
  sortPatchOverviewProjections,
  togglePatchOverviewMoverSort,
  togglePatchOverviewProjectionSort,
  togglePatchOverviewSort,
} from './patchMeta.ts';
import { createPatchBalanceFeed } from './patchBalanceFeed.ts';

function game(gameId, patch, winnerTeamId, picks, bans = []) {
  let pickSlot = 0;
  const actions = [
    ...picks.map(([side, teamId, championId]) => ({ side, teamId, championId, type: 'pick', pickSlot: ++pickSlot })),
    ...bans.map(([side, teamId, championId]) => ({ side, teamId, championId, type: 'ban' })),
  ];
  return { gameId, seriesId: `series-${gameId}`, gameNumber: 1, patch, winnerTeamId, actions };
}

function overviewGame(gameId, patch, event, winnerTeamId, bluePicks, redPicks, bans = []) {
  let sequenceNumber = 0;
  const actions = [
    ...bluePicks.map((championId, index) => ({ sequenceNumber: ++sequenceNumber, teamId: 'blue-team', side: 'blue', championId, type: 'pick', pickSlot: index + 1 })),
    ...redPicks.map((championId, index) => ({ sequenceNumber: ++sequenceNumber, teamId: 'red-team', side: 'red', championId, type: 'pick', pickSlot: index + 1 })),
    ...bans.map(([side, championId]) => ({ sequenceNumber: ++sequenceNumber, teamId: `${side}-team`, side, championId, type: 'ban' })),
  ];
  return { gameId, seriesId: `series-${gameId}`, gameNumber: 1, patch, event, winnerTeamId, actions };
}

function completeOverviewGame(gameId, patch, includeFirstPick = true) {
  const bluePicks = [includeFirstPick ? 1 : 21, 2, 3, 4, 5];
  const redPicks = [6, 7, 8, 9, 10];
  const bans = [
    ...[11, 12, 13, 14, 15].map((championId) => ['blue', championId]),
    ...[16, 17, 18, 19, 20].map((championId) => ['red', championId]),
  ];
  return {
    ...overviewGame(gameId, patch, 'LCK Spring', 'blue-team', bluePicks, redPicks, bans),
    startedAt: `2026-${String(Number(patch.split('.')[1]) - 18).padStart(2, '0')}-01T00:00:00.000Z`,
    source: 'grid',
  };
}

function rolePicksForGames(games, championById) {
  return games.flatMap((game) => game.actions
    .filter((action) => action.type === 'pick')
    .flatMap((action) => (championById.get(action.championId)?.roles ?? []).map((role) => ({
      gameId: game.gameId, teamId: action.teamId, championId: action.championId, role,
    }))));
}

function makePairedCohortGames() {
  const rates = {
    LCK: { '26.20': 4, '26.21': 6, '26.22': 10 },
    LEC: { '26.20': 4, '26.21': 5, '26.22': 9 },
  };
  return Object.entries(rates).flatMap(([event, patchCounts]) => Object.entries(patchCounts).flatMap(([patch, targetGames]) =>
    Array.from({ length: 20 }, (_, index) => overviewGame(
      `${event}-${patch}-${index}`, patch, event, 'blue-team',
      [index < targetGames ? 1 : 8, 2, 3, 9, 10], [4, 5, 6, 7, 11],
    ))));
}

test('normalizes legacy season patches and year-format patches to one canonical label', () => {
  assert.deepEqual(parsePatchKey('15.17'), { year: 2025, patch: 17 });
  assert.deepEqual(parsePatchKey('16.17'), { year: 2026, patch: 17 });
  assert.deepEqual(parsePatchKey('26.24'), parsePatchKey('16.24'));
  assert.equal(formatPatchLabel('15.17'), '25.17');
  assert.equal(formatPatchLabel('15.1.1'), '25.S1.1', 'Data Dragon IDs use Riot’s actual 2025 season patch names');
  assert.equal(formatPatchLabel('15.4.1'), '25.4', 'the 2025 annual format resumed at patch 25.04');
  assert.equal(formatPatchLabel('15.5'), '25.5', 'the 2025 numbering returned to year.patch after S1.3');
  assert.equal(formatPatchLabel('25.1'), '25.S1.1', 'year-only aliases for the first themed releases share the Riot label');
  assert.equal(formatPatchLabel('25.S2.1'), '25.S2.1', 'unpublished thematic aliases are not inferred from season boundaries');
  assert.equal(formatPatchLabel('26.S2.1'), '26.S2.1', '2026 uses annual patch labels rather than thematic aliases');
  assert.equal(formatPatchLabel('16.17'), '26.17');
  assert.equal(formatPatchLabel('26.24'), '26.24');
  assert.equal(formatPatchLabel('14.24'), '14.24', '2024 retains Season 14 patch labels');
  assert.equal(formatPatchLabel('lolpatch_7.20'), '7.20', 'legacy Data Dragon patch names normalize to their real patch label');
  assert.equal(formatPatchLabel('1.0.0.151'), '1.0.0.151', 'early client patch identifiers retain their full version');
  assert.equal(formatPatchLabel('1.0.0.94b'), '1.0.0.94b', 'lettered official patches keep their release suffix');
  assert.equal(formatPatchLabel('3.1'), '3.01', 'early 2013 releases retain Riot’s zero-padded patch names');
  assert.equal(formatPatchLabel('3.10a'), '3.10a', 'lettered balance patches retain their published name');
  assert.deepEqual(parsePatchKey('25.S1.1'), { year: 2025, patch: 1 });
  assert.equal(parsePatchKey('25.S2.1'), null, 'the 2025 thematic prefix is valid only for S1 patches 1–3');
  assert.equal(parsePatchKey('26.S2.1'), null, '2026 patch labels use annual numbering');
  assert.equal(parsePatchKey('25.S2.9'), null, 'thematic aliases cannot cross the configured next-season boundary');
  assert.equal(parsePatchKey('25.S1.4'), null, 'the themed label format ended before annual patch 25.4');
  const firstPatchIdentity = normalizePatchIdentifier('15.1');
  assert.deepEqual(firstPatchIdentity, {
    annualCycleYear: 2025,
    sequenceNumber: 1,
    convention: 'season.patch',
    seasonNumber: 15,
    thematicSeason: 1,
    rawId: '15.1',
    legacyEquivalent: '15.1',
    canonicalKey: '2025:1',
    canonicalLabel: '25.S1.1',
    thematicSeasonStartDate: '2025-01-08',
    nextThematicSeasonStartDate: '2025-04-30',
  });
  assert.equal(normalizePatchIdentifier('25.S2.1'), null);
  assert.equal(normalizePatchIdentifier('14.3')?.canonicalKey, normalizePatchIdentifier('24.3')?.canonicalKey);
  assert.equal(normalizePatchIdentifier('24.3')?.canonicalLabel, '14.3', 'legacy annual aliases display with the official Season 14 label');
  assert.equal(normalizePatchIdentifier('25.S1.1')?.convention, 'thematic');
  assert.equal(normalizePatchIdentifier('26.01')?.convention, 'annual');
  assert.equal(normalizePatchIdentifier('1.0.0.151')?.convention, 'client-version');
  assert.equal(normalizePatchIdentifier('26.01')?.canonicalLabel, '26.01');
  assert.equal(normalizePatchIdentifier('V26.01')?.canonicalLabel, '26.01');
  assert.equal(normalizePatchIdentifier('V25.S1.1')?.convention, 'thematic');
  assert.deepEqual(parsePatchKey('20.1'), { year: 2020, patch: 1 }, 'year-only aliases from 2020 use Riot’s Season 10 identity');
  assert.equal(normalizePatchIdentifier('27.1')?.thematicSeason, null);
  assert.equal(THEMATIC_SEASON_BOUNDARIES.length, 6);
  assert.equal(getThematicSeasonBoundaryContext('2026-04-20')?.daysFromBoundary, 9);
  assert.equal(getThematicSeasonBoundaryContext('2026-05-10')?.daysFromBoundary, -11);
  assert.equal(getThematicSeasonBoundaryContext('2026-06-01'), null);
  assert.equal(getThematicSeasonBoundaryContext('not-a-date'), null);
  assert.equal(parsePatchKey('14.25'), null, 'the 2024 patch schema ends at 24');
  assert.equal(parsePatchKey('12.24'), null, 'the 2022 annual season ended at patch 12.23');
  assert.equal(parsePatchKey('26.25'), null, 'year-based seasons reject patch numbers beyond the configured bound');
  assert.deepEqual(parsePatchKey('20.24'), { year: 2020, patch: 24 }, '2020 year-only labels normalize into the Season 10 cycle');
  assert.equal(formatPatchLabel('20.24'), '10.24', '2020 calendar labels retain Riot’s official Season 10 display');
  assert.deepEqual(parsePatchKey('21.1'), { year: 2021, patch: 1 });
  assert.deepEqual(parsePatchKey('23.1'), { year: 2023, patch: 1 });
  assert.deepEqual(parsePatchKey('27.1'), { year: 2027, patch: 1 }, 'future year-based labels remain parseable for explicit quarantine');
  assert.deepEqual(parsePatchKey('17.24'), { year: 2027, patch: 24 }, 'future legacy-format labels normalize into the 2027 annual cycle');
  assert.deepEqual(parsePatchKey('18.1'), { year: 2028, patch: 1 });
  assert.deepEqual(parsePatchKey('19.1'), { year: 2029, patch: 1 });
  assert.equal(formatPatchLabel('17.24'), '27.24');
  assert.equal(parsePatchKey('17.25'), null, 'future legacy-format labels retain the annual patch-number bound');
  assert.deepEqual(parsePatchKey('lolpatch_7.20'), { year: 2017, patch: 20 });
  assert.deepEqual(parsePatchKey('1.0.0.151'), { year: 2012, patch: 151 });
  assert.deepEqual(parsePatchKey('1.0.0.108'), { year: 2011, patch: 108 });
  assert.deepEqual(parsePatchKey('0.9.25.34'), { year: 2009, patch: 11 });
  assert.equal(formatPatchLabel('16.1'), '26.01');
  assert.equal(formatPatchLabel('14.3'), '14.3', '2024 season labels retain their official Season 14 label');
  assert.deepEqual(parsePatchKey('4.3'), { year: 2014, patch: 3 });
  assert.equal(formatPatchLabel('4.3'), '4.3', 'true 2014 patches retain their original major number');
  assert.ok(comparePatchChronology('4.3', '14.3') < 0, 'true Season 4 patch numbers remain distinct from Season 14');
  assert.equal(formatPatchLabel('13.1'), '13.1');
  assert.equal(formatPatchLabel('10.1'), '10.1');
  assert.equal(comparePatchChronology('14.3', '24.3'), 0, 'legacy and calendar-style labels retain their shared normalized identity');
  assert.equal(formatPatchLabel('not-a-patch'), 'not-a-patch');
  assert.ok(comparePatchChronology('16.3', '15.24') > 0);
  assert.ok(comparePatchChronology('15.5', '15.4') > 0);
  assert.ok(comparePatchChronology('26.2', '16.10') < 0);
  assert.equal(comparePatchChronology('16.24', '26.24'), 0);
  assert.equal(formatPatchLabel('26.01'), '26.01');
  assert.ok(comparePatchChronology('26.24', '26.01') > 0);
  assert.equal(CURRENT_LIVE_PATCH, '26.24');
  assert.equal(PATCH_SCHEMA_CONFIG.modernYearBasedStart, 2025);
  assert.equal(PATCH_SCHEMA_CONFIG.currentLivePatch, '26.24');
  assert.equal(PATCH_META_MODEL_CONFIG.baseline.recencyDecay, 0.72);
  assert.equal(PATCH_META_MODEL_CONFIG.patchNotes.recencyDecay, 0.75);
  assert.equal(PATCH_META_MODEL_CONFIG.baseline.referencePatchCount, 3);
  assert.equal(PATCH_META_MODEL_CONFIG.baseline.maxTargetGames, 10);
  assert.equal(PATCH_META_MODEL_CONFIG.ripples.combinedDraftCapPp, 4);
  assert.equal(PATCH_META_MODEL_CONFIG.rolePool.softmaxBeta, ROLE_SOFTMAX_BETA);
  assert.deepEqual(PATCH_IMPACT_ABLATION_STAGES.map(({ key }) => key), [
    'baseline', 'direct', 'systemItem', 'counterSynergy', 'roleSoftmax',
  ]);
  assert.equal(isCurrentLivePatch('26.24'), true);
  assert.equal(isCurrentLivePatch('16.24'), true, 'legacy season format of the live patch still identifies as current');
  assert.equal(isCurrentLivePatch('16.17'), false, 'historical patches are not mislabeled as the live patch');
  assert.equal(isCurrentLivePatch('15.17'), false);
});

test('patch-balance parsing warns and excludes malformed, non-finite, and catalog-unmapped champion signals', () => {
  const warnings = [];
  const feed = createPatchBalanceFeed({
    'not-a-patch': { champions: [] },
    '26.24': { champions: [
      { championId: 1, direction: 'buff', impactScore: 0.4, coachTag: 'Q BUFF' },
      { championId: 999, direction: 'nerf', impactScore: -0.5, coachTag: 'BASE STAT NERF' },
      { championId: 2, direction: 'buff', impactScore: Number.NaN, coachTag: 'INVALID' },
    ] },
  }, { knownChampionIds: new Set([1]), onWarning: (message) => warnings.push(message) });

  assert.deepEqual(Object.keys(feed), ['26.24']);
  assert.deepEqual(feed['26.24'].champions.map(({ championId }) => championId), [1]);
  assert.equal(warnings.length, 3);
  assert.match(warnings.join('\n'), /unrecognized patch key/);
  assert.match(warnings.join('\n'), /unmapped champion id 999/);
  assert.match(warnings.join('\n'), /invalid champion change/);
});

test('Patch Overview warns and excludes balance signals whose champion ids are absent from its catalog', () => {
  const games = Array.from({ length: 4 }, (_, index) => overviewGame(
    `catalog-feed-${index}`, '26.23', 'LCK Spring', 'blue-team', [1, 2], [3, 4],
  ));
  const feed = createPatchBalanceFeed({
    '26.24': {
      champions: [
        { championId: 1, direction: 'buff', impactScore: 0.4, coachTag: 'Q BUFF' },
        { championId: 999, direction: 'nerf', impactScore: -0.5, coachTag: 'UNKNOWN NERF' },
      ],
      systemShifts: [{ direction: 'system_buff', impactScore: 0.3, coachTag: 'SYSTEM BUFF', affectedChampionIds: [999] }],
    },
  });
  const warnings = [];
  const overview = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24',
    championById: new Map([[1, { name: 'Known' }]]),
    patchBalanceFeed: feed,
    validatePatchBalanceFeedChampionIds: true,
    onPatchBalanceWarning: (message) => warnings.push(message),
  });
  assert.deepEqual(overview.balanceChanges.map(({ championId }) => championId), [1]);
  assert.equal(overview.systemShifts.length, 0);
  assert.equal(warnings.length, 3);
  assert.match(warnings.join('\n'), /unmapped champion id 999/);
  assert.match(warnings.join('\n'), /excluded system change SYSTEM BUFF/);
});

test('backtest feature groups are additive and future-dated or non-finite groups are rejected', () => {
  const row = buildPatchBacktestFeatureRow('26.22', [
    { name: 'history', asOfPatch: '26.21', values: { lastRate: 12, rollingRate: 15 } },
    { name: 'balance', asOfPatch: '26.22', values: { directImpact: 0.4 } },
    { name: 'future', asOfPatch: '26.23', values: { leakedRate: 99 } },
    { name: 'futureDate', asOfPatch: '26.22', asOfDate: '2026-03-01T00:00:00Z', values: { leakedTimestampRate: 88 } },
    { name: 'invalid', asOfPatch: '26.21', values: { invalidSignal: Number.NaN } },
  ], '2026-02-01T00:00:00Z');
  assert.deepEqual(row.includedGroups, ['history', 'balance']);
  assert.deepEqual(row.excludedGroups, ['future', 'futureDate', 'invalid']);
  assert.deepEqual(row.values, {
    'history.lastRate': 12,
    'history.rollingRate': 15,
    'balance.directImpact': 0.4,
  });
});

test('patch catalog indexes normalized game patches, tier/source coverage, malformed values, and missing balance entries', () => {
  const catalog = buildPatchCatalogIndex([
    { gameId: 'grid-9', patch: '16.9', event: 'LCK', source: 'grid' },
    { gameId: 'oracle-10', patch: '26.10', event: 'LPL', source: 'oracles_elixir' },
    { gameId: 'tier2-9', patch: '26.9', event: 'HLL', source: 'grid' },
    { gameId: 'missing-patch', patch: '', event: 'LEC', source: 'grid' },
    { gameId: 'malformed-patch', patch: '26.spring', event: 'LCK', source: 'grid' },
  ], createPatchBalanceFeed({ '16.10': { champions: [] } }));

  assert.equal(catalog.gamesAudited, 5);
  assert.equal(catalog.missingPatchGames, 1);
  assert.deepEqual(catalog.malformedPatchGames.map(({ gameId, value }) => ({ gameId, value })), [
    { gameId: 'malformed-patch', value: '26.spring' },
  ]);
  assert.deepEqual(catalog.patches.map(({ patch }) => patch), ['26.09', '26.10']);
  assert.ok(comparePatchChronology(catalog.patches[0].patch, catalog.patches[1].patch) < 0);
  assert.deepEqual(catalog.patches[0], {
    patch: '26.09', canonicalKey: '2026:9', annualCycleYear: 2026, sequenceNumber: 9,
    thematicSeason: 2, thematicSeasonStartDate: '2026-04-29', nextThematicSeasonStartDate: '2026-07-29',
    games: 2,
    sourceGames: { grid: 2, oracles_elixir: 0 },
    tierGames: { tier1: 1, tier2_plus: 1 },
    hasBalanceFeed: false,
  });
  assert.deepEqual(catalog.patchesMissingBalanceFeed, ['26.09']);
});

test('balance-feed joins normalize zero-padded modern patch minors without collapsing patch chronology', () => {
  const catalog = buildPatchCatalogIndex([
    { gameId: 'patch-9', patch: '26.09', event: 'LCK', source: 'grid' },
    { gameId: 'patch-10', patch: '26.10', event: 'LCK', source: 'grid' },
  ], createPatchBalanceFeed({
    '26.09': { champions: [] },
    '26.10': { champions: [] },
  }));

  assert.deepEqual(catalog.patches.map(({ patch, hasBalanceFeed }) => ({ patch, hasBalanceFeed })), [
    { patch: '26.09', hasBalanceFeed: true },
    { patch: '26.10', hasBalanceFeed: true },
  ]);
  assert.deepEqual(catalog.patchesMissingBalanceFeed, []);
});

test('patch catalog exposes canonical annual and thematic identity while merging equivalent labels', () => {
  const catalog = buildPatchCatalogIndex([
    { gameId: 'data-dragon-alias', patch: '15.1', event: 'LCK', source: 'grid' },
    { gameId: 'thematic-alias', patch: '25.S1.1', event: 'LCK', source: 'grid' },
    { gameId: 'annual-season-two', patch: '25.9', event: 'LCK', source: 'grid' },
    { gameId: 'unsupported-thematic-alias', patch: '25.S2.1', event: 'LCK', source: 'grid' },
  ], createPatchBalanceFeed({}));

  assert.deepEqual(catalog.patches.map(({ patch, canonicalKey, annualCycleYear, sequenceNumber, thematicSeason }) => ({
    patch, canonicalKey, annualCycleYear, sequenceNumber, thematicSeason,
  })), [
    { patch: '25.S1.1', canonicalKey: '2025:1', annualCycleYear: 2025, sequenceNumber: 1, thematicSeason: 1 },
    { patch: '25.9', canonicalKey: '2025:9', annualCycleYear: 2025, sequenceNumber: 9, thematicSeason: 2 },
  ]);
  assert.deepEqual(catalog.patches.map(({ games }) => games), [2, 1]);
  assert.deepEqual(catalog.malformedPatchGames.map(({ value }) => value), ['25.S2.1']);
  assert.equal(catalog.patches[0].thematicSeasonStartDate, '2025-01-08');
  assert.equal(catalog.patches[0].nextThematicSeasonStartDate, '2025-04-30');
});

test('future, patchless, and duplicate rows stay out of patch ordering and item reference rates', () => {
  const withItem = (gameId, patch) => ({
    ...overviewGame(gameId, patch, 'LCK', 'blue-team', [1, 2, 3, 4, 5], [6, 7, 8, 9, 10]),
    source: 'grid',
    hasItemData: true,
    itemParticipants: [{ championId: 1, hasItemData: true, itemIds: [], itemNames: ['Observed Item'] }],
  });
  const games = [
    withItem('current-reference', '26.23'),
    withItem('current-reference', '26.23'),
    withItem('future-label', '29.1'),
    withItem('patchless-row', ''),
  ];

  assert.deepEqual(listPatchOverviewPatches(games), ['26.23']);
  assert.deepEqual(buildTierOnePlayedPatchTimeline(games).map(({ patch }) => patch), ['26.23']);
  assert.deepEqual(getPatchItemBuildReferencePatches(games, '26.24'), ['26.23']);
  const itemRates = buildPatchItemBuildRates(games, ['26.23']);
  assert.equal(itemRates.get(1).gameCount, 1, 'a repeated game id contributes only once');
  assert.equal(itemRates.get(1).itemBuildRates.observeditem.buildCount, 1);
  assert.ok(itemRates.get(1).itemBuildRates.observeditem.effectiveBuildRate
    < itemRates.get(1).itemBuildRates.observeditem.buildRate, 'single-build evidence is shrunk before its ripple is applied');

  const leaguepediaOracleGame = {
    ...withItem('oracle-cargo-item', '25.24'),
    source: 'oracles_elixir',
    seasonYear: 2025,
    startedAt: '2025-12-01T10:00:00Z',
    itemParticipants: [{
      championId: 1, hasItemData: true, itemIds: [], itemNames: ['Cargo Item'], source: 'leaguepedia',
    }],
  };
  const crossSourceGames = [...games, leaguepediaOracleGame];
  const crossSourceReferencePatches = getPatchItemBuildReferencePatches(crossSourceGames, '26.24');
  assert.deepEqual(crossSourceReferencePatches, ['25.24', '26.23']);
  const crossSourceRates = buildPatchItemBuildRates(crossSourceGames, crossSourceReferencePatches);
  assert.equal(crossSourceRates.get(1).itemBuildRates.cargoitem.buildCount, 1);
  assert.equal(crossSourceRates.get(1).gameCount, 2);
  assert.equal(buildPatchItemDataCoverage([leaguepediaOracleGame]).gamesWithItemData, 1);

  const untaggedOracleGame = { ...withItem('oracle-unavailable-items', '26.22'), source: 'oracles_elixir' };
  assert.deepEqual(getPatchItemBuildReferencePatches([untaggedOracleGame], '26.24'), [],
    'Oracle games without an explicit Leaguepedia item source remain unavailable');
  assert.equal(buildPatchItemBuildRates([untaggedOracleGame], ['26.22']).size, 0,
    'untagged Oracle item fields cannot fabricate empirical builds');
});

test('named item shifts use weighted 2025+ Tier 1 champion build rates and expose unavailable inventory samples', () => {
  const makeItemGame = (gameId, patch, year, championOneItems, championTwoItems, event = 'LCK', includeCounter = true) => ({
    ...overviewGame(gameId, patch, event, 'blue-team', [1, 2, 3, 4, 5], includeCounter ? [6, 7, 8, 9, 10] : [11, 7, 8, 9, 10]),
    source: 'grid',
    seasonYear: year,
    startedAt: `${year}-10-01T10:00:00Z`,
    hasItemData: true,
    itemParticipants: [
      { championId: 1, hasItemData: true, itemIds: [], itemNames: championOneItems },
      { championId: 2, hasItemData: true, itemIds: [], itemNames: championTwoItems },
    ],
  });
  const referenceGames = [
    makeItemGame('item-25-23', '25.23', 2025, ['Test Item'], []),
    makeItemGame('item-26-1', '26.01', 2026, [], [], 'LCK', false),
    makeItemGame('item-26-2', '26.02', 2026, ['Test Item'], []),
  ];
  const pre2025Game = makeItemGame('item-14-24', '14.24', 2024, ['Test Item'], []);
  const tier2Game = makeItemGame('item-tier2', '26.2', 2026, ['Test Item'], [], 'HLL');
  const unavailableOracleGame = {
    ...makeItemGame('oe:inventory-unavailable', '26.2', 2026, [], [], 'LPL'),
    source: 'oracles_elixir',
    hasItemData: false,
    itemParticipants: undefined,
  };
  const referencePatches = ['25.23', '26.01', '26.02'];
  const itemRates = buildPatchItemBuildRates(
    [...referenceGames, pre2025Game, tier2Game, unavailableOracleGame],
    referencePatches,
  );
  const championOne = itemRates.get(1);
  const expectedRate = (0.72 ** 2 + 1) / (0.72 ** 2 + 0.72 + 1);
  assert.ok(Math.abs(championOne.itemBuildRates.testitem.buildRate - expectedRate) < 1e-12);
  assert.equal(championOne.itemBuildRates.testitem.buildCount, 2);
  assert.equal(championOne.itemBuildRates.testitem.gameCount, 3);
  const expectedReliability = getPatchItemBuildSampleReliability(2, 3);
  assert.equal(championOne.itemBuildRates.testitem.sampleReliability, expectedReliability);
  assert.equal(championOne.itemBuildRates.testitem.effectiveBuildRate, expectedRate * expectedReliability);
  assert.ok(getPatchItemBuildSampleReliability(9, 9) < 0.5, 'nine builds from nine games remain explicitly low reliability');
  assert.equal(getPatchItemBuildSampleReliability(0, 9), 0);
  assert.deepEqual(championOne.referencePatches, referencePatches);
  assert.equal(itemRates.get(2).gameCount, 3);
  assert.equal(itemRates.get(2).itemBuildRates.testitem, undefined, 'an observed zero-build sample stays distinct from missing data');
  assert.equal(itemRates.get(3), undefined, 'no inventory is inferred for an unobserved champion');

  const rolePicks = referenceGames.flatMap((entry) => entry.actions
    .filter((action) => action.type === 'pick')
    .map((action) => ({
      gameId: entry.gameId,
      teamId: action.teamId,
      championId: action.championId,
      role: ['TOP', 'JUNGLE', 'MID', 'BOT', 'SUPPORT'][(action.championId - 1) % 5],
    })));
  const exposure = buildPatchExposureEvidence(referenceGames, rolePicks, itemRates);
  const feed = createPatchBalanceFeed({
    '26.24': { champions: [], systemShifts: [{
      direction: 'system_buff', impactScore: 1, coachTag: 'ITEM SYSTEM BUFF', itemName: 'Test Item',
      changeType: 'system', affectedRoles: ['Top'],
    }] },
  });
  const calibration = { mode: 'EMPIRICAL', pairedPatchCount: 2, observationsByDirection: { buff: 0, nerf: 0, system_shift: 0 }, alphaByDirection: { buff: 7, nerf: 7, system_shift: 7 } };
  const projections = calculateCumulativeSystemExposure(feed, calibration, '26.2', '26.24', exposure);
  assert.ok(projections.get(1).deltaPp > 0 && projections.get(1).deltaPp <= 3);
  assert.equal(projections.get(1).causes[0].itemBuildRate, expectedRate);
  assert.equal(projections.get(1).causes[0].itemSampleReliability, expectedReliability);
  assert.equal(projections.get(1).causes[0].itemEffectiveBuildRate, expectedRate * expectedReliability);
  assert.equal(projections.has(2), false, 'same-role champions with observed 0% builds receive no item impact');
  assert.equal(projections.has(3), false, 'champions without item data receive no fabricated impact');

  const coverage = buildPatchItemDataCoverage([...referenceGames, unavailableOracleGame]);
  assert.equal(coverage.referenceGames, 4);
  assert.equal(coverage.gamesWithItemData, 3);
  assert.deepEqual(coverage.sourceCoverage.oracles_elixir, { games: 1, gamesWithItemData: 0 });

  const overview = buildPatchOverview(referenceGames, ['26.02', '26.01', '25.23'], {
    patch: '26.24',
    championById: new Map([[1, { name: 'Item Builder', roles: ['Top'] }]]),
    patchBalanceFeed: feed,
    rolePicks,
  });
  const overviewChampion = overview.champions.find((entry) => entry.championId === 1);
  assert.equal(overview.projectionEligible, true);
  assert.equal(overview.itemBuildCoverage.gamesWithItemData, 3);
  assert.deepEqual(overview.itemBuildReferencePatches, referencePatches);
  assert.equal(overview.itemBuildReferenceCoverage.gamesWithItemData, 3);
  assert.equal(overviewChampion.itemBuildEvidence[0].buildRatePercent, expectedRate * 100);
  assert.equal(overviewChampion.itemBuildEvidence[0].effectiveBuildRatePercent, expectedRate * expectedReliability * 100);
  assert.equal(overviewChampion.itemBuildEvidence[0].buildCount, 2);
  assert.equal(overviewChampion.itemBuildEvidence[0].sampleReliability, expectedReliability);
  assert.equal(overviewChampion.itemBuildEvidence[0].gameCount, 3);
  assert.equal(overviewChampion.projectionCauses.find((cause) => cause.itemName === 'Test Item').itemBuildRate, expectedRate);

  const nerfFeed = createPatchBalanceFeed({
    '26.24': { champions: [], systemShifts: [{
      direction: 'system_nerf', impactScore: -1, coachTag: 'TEST ITEM NERF', itemName: 'Test Item',
      changeType: 'system', affectedRoles: ['Top'],
    }] },
  });
  const matchupGames = [
    ...referenceGames,
    ...Array.from({ length: 40 }, (_, index) => makeItemGame(
      `item-matchup-${index}`,
      index < 20 ? '26.02' : '26.01',
      2026,
      index % 2 === 0 ? ['Test Item'] : [],
      [],
      'LCK',
      index < 20,
    )),
  ];
  const matchupRolePicks = matchupGames.flatMap((entry) => entry.actions
    .filter((action) => action.type === 'pick')
    .map((action) => ({
      gameId: entry.gameId,
      teamId: action.teamId,
      championId: action.championId,
      role: ['TOP', 'JUNGLE', 'MID', 'BOT', 'SUPPORT'][(action.championId - 1) % 5],
    })));
  const nerfOverview = buildPatchOverview(matchupGames, ['26.02', '26.01', '25.23'], {
    patch: '26.24',
    championById: new Map([[1, { name: 'Item Builder', roles: ['Top'] }], [6, { name: 'Counter Pick', roles: ['Top'] }]]),
    patchBalanceFeed: nerfFeed,
    rolePicks: matchupRolePicks,
  });
  const historicalCounter = nerfOverview.champions.find(({ championId }) => championId === 6);
  assert.ok(historicalCounter.matchupRipplePp > 0,
    'an item nerf on a historically favored lane opponent lifts its same-role counter');
  assert.equal(historicalCounter.matchupRippleFrom, 1);
  assert.ok(historicalCounter.matchupRipplePp <= 3, 'item-driven matchup lift remains under the existing ripple cap');
  assert.ok(historicalCounter.projectedPresenceRate > historicalCounter.lastProPresenceRate,
    'the empirical item exposure flows through the counter edge into projected presence');
  assert.doesNotMatch(JSON.stringify({ itemRates: [...itemRates], projections: [...projections], coverage }), /NaN|Infinity|undefined/);
});

test('item evidence falls back to the latest item-bearing modern Tier 1 patches without changing the projection baseline', () => {
  const gridGame = (gameId, patch, withItem) => ({
    ...overviewGame(gameId, patch, 'LCK', 'blue-team', [1, 2, 3, 4, 5], [6, 7, 8, 9, 10]),
    source: 'grid', seasonYear: 2026, startedAt: `2026-10-${String(Number(patch.split('.')[1])).padStart(2, '0')}T10:00:00Z`,
    hasItemData: true,
    itemParticipants: [
      { championId: 1, hasItemData: true, itemIds: [], itemNames: withItem ? ['Test Item'] : [] },
      { championId: 2, hasItemData: true, itemIds: [], itemNames: [] },
    ],
  });
  const oracleGame = (patch, index) => ({
    ...overviewGame(`oe:recent-${index}`, patch, 'LPL', 'blue-team', [1, 2, 3, 4, 5], [6, 7, 8, 9, 10]),
    source: 'oracles_elixir', seasonYear: 2026, startedAt: `2026-11-${String(index).padStart(2, '0')}T10:00:00Z`,
    hasExactPickOrder: false, hasItemData: false,
  });
  const games = [
    gridGame('grid-26-15', '26.15', true),
    gridGame('grid-26-16', '26.16', false),
    gridGame('grid-26-17', '26.17', true),
    oracleGame('26.18', 1), oracleGame('26.20', 2), oracleGame('26.22', 3),
  ];
  const referencePatches = getPatchItemBuildReferencePatches(games);
  assert.deepEqual(referencePatches, ['26.15', '26.16', '26.17']);
  assert.deepEqual(getPatchItemBuildReferencePatches(games, '26.17'), ['26.15', '26.16'], 'future item observations never leak into an earlier target patch');
  const rolePicks = games.flatMap((entry) => entry.actions
    .filter((action) => action.type === 'pick' && [1, 2].includes(action.championId))
    .map((action) => ({ gameId: entry.gameId, teamId: action.teamId, championId: action.championId, role: 'TOP' })));
  const overview = buildPatchOverview(games, ['26.24'], {
    patch: '26.24',
    championById: new Map([[1, { name: 'Item Builder', roles: ['Top'] }]]),
    patchBalanceFeed: createPatchBalanceFeed({
      '26.24': { champions: [], systemShifts: [{
        direction: 'system_buff', impactScore: 0.5, coachTag: 'ITEM SYSTEM BUFF', itemName: 'Test Item', changeType: 'system',
      }] },
    }),
    rolePicks,
  });
  assert.deepEqual(overview.projectionReferencePatches, ['26.18', '26.20', '26.22']);
  assert.equal(overview.itemBuildCoverage.gamesWithItemData, 0, 'newest all-source projection games lack inventories');
  assert.deepEqual(overview.itemBuildReferencePatches, referencePatches);
  assert.equal(overview.itemBuildReferenceCoverage.gamesWithItemData, 3);
  const champion = overview.champions.find((entry) => entry.championId === 1);
  assert.equal(champion.itemBuildEvidence[0].gameCount, 3);
  assert.deepEqual(champion.itemBuildEvidence[0].referencePatches, referencePatches);
  assert.ok(champion.itemBuildEvidence[0].buildRatePercent > 0);
});

test('cumulative patch adjustments walk every feed patch, exclude the reference, and clamp to fifteen points', () => {
  const feed = createPatchBalanceFeed({
    '26.20': { champions: [{ championId: 1, direction: 'nerf', impactScore: -1, coachTag: 'OLD NERF' }] },
    '26.21': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'Q BUFF' }] },
    '26.22': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'W BUFF' }] },
    '26.23': { champions: [{ championId: 1, direction: 'nerf', impactScore: -0.5, coachTag: 'E NERF' }] },
    '16.24.1': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'R BUFF' }] },
  });
  const calibration = {
    mode: 'EMPIRICAL', pairedPatchCount: 2,
    observationsByDirection: { buff: 3, nerf: 2, system_shift: 0 },
    alphaByDirection: { buff: 7, nerf: 7, system_shift: 7 },
  };
  const gap = calculateCumulativePatchAdjustment(feed, calibration, '26.20', '26.24', 1);
  assert.deepEqual(gap.traversedPatches, ['26.21', '26.22', '26.23', '26.24']);
  assert.equal(gap.deltaPp, 4.3203125, 'older unplayed patches decay by 0.75^patchesAgo, newest patch notes weigh most');
  assert.equal(calculateCumulativePatchAdjustment(feed, calibration, '26.23', '16.24.1', 1).deltaPp, 3.5);

  const cappedFeed = createPatchBalanceFeed(Object.fromEntries(['26.21', '26.22', '26.23', '26.24'].map((patch) => [patch, {
    champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'STACKED BUFF' }],
  }])));
  assert.equal(calculateCumulativePatchAdjustment(cappedFeed, calibration, '26.20', '26.24', 1).deltaPp, 15);
  assert.deepEqual([0, 4, 8].map((games) => decayCumulativePatchAdjustment(15, games)), [15, 7.5, 0]);
});

test('patch change type weights preserve material changes and damp minor adjustments', () => {
  const feed = createPatchBalanceFeed({
    '26.24': { champions: [
      { championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'BASE BUFF', changeType: 'base' },
      { championId: 2, direction: 'buff', impactScore: 0.5, coachTag: 'MINOR BUFF', changeType: 'minor' },
    ] },
  });
  const calibration = { mode: 'EMPIRICAL', pairedPatchCount: 2, observationsByDirection: { buff: 2, nerf: 0, system_shift: 0 }, alphaByDirection: { buff: 7, nerf: 7, system_shift: 7 } };

  assert.equal(patchChangeTypeWeight('base'), 1);
  assert.equal(patchChangeTypeWeight('cooldown'), 0.9);
  assert.equal(patchChangeTypeWeight('minor'), 0.35);
  assert.equal(calculateCumulativePatchAdjustment(feed, calibration, '26.23', '26.24', 1).deltaPp, 3.5);
  assert.ok(Math.abs(calculateCumulativePatchAdjustment(feed, calibration, '26.23', '26.24', 2).deltaPp - 1.225) < 1e-10);
  assert.ok(patchChangeTypeWeight('mechanic', 'Q COOLDOWN BUFF') > patchChangeTypeWeight('mechanic', 'AP RATIO TWEAK'));
});

test('logit patch scaling respects headroom and directional baseline sensitivity', () => {
  const lowPresenceBuff = applyLogitPatchAdjustment(10, 7);
  const contestedStapleNerf = applyLogitPatchAdjustment(70, -7);
  assert.ok(lowPresenceBuff > 10 && lowPresenceBuff - 10 < 70 - contestedStapleNerf,
    'a low-presence buff is damped while a contested-staple nerf can move farther');
  assert.ok(99 < applyLogitPatchAdjustment(99, 15) && applyLogitPatchAdjustment(99, 15) <= 100);
  assert.ok(0 <= applyLogitPatchAdjustment(0.1, -15));
  assert.ok(applyLogitPatchAdjustment(50, 15) - 50 <= 15);
  assert.ok(applyLogitPatchAdjustment(50, -15) - 50 >= -15);
  assert.ok([lowPresenceBuff, contestedStapleNerf].every(Number.isFinite));
});

test('role pool projections compete two-way in a conserved softmax lane budget and preserve the zero-baseline deadzone', () => {
  assert.equal(ROLE_SOFTMAX_BETA, 0.08);
  const projections = projectRolePoolPresence([
    { championId: 1, baselinePresenceRate: 60, roleShares: { TOP: 1 }, patchAdjustmentPp: -7 },
    { championId: 2, baselinePresenceRate: 25, roleShares: { TOP: 1 }, patchAdjustmentPp: 0 },
    { championId: 3, baselinePresenceRate: 10, roleShares: { TOP: 1 }, patchAdjustmentPp: 0 },
    { championId: 4, baselinePresenceRate: 0, roleShares: { TOP: 1 }, patchAdjustmentPp: 1 },
    { championId: 5, baselinePresenceRate: 0, roleShares: { TOP: 1 }, patchAdjustmentPp: 1, directBuff: true },
    { championId: 6, baselinePresenceRate: 0, roleShares: { TOP: 1 }, patchAdjustmentPp: 2 },
  ]);
  const donor = projections.get(1);
  const contender = projections.get(2);
  assert.ok(donor.roleProjectedPresenceRates.TOP < 60);
  assert.ok(contender.roleProjectedPresenceRates.TOP > 25, 'a strong remaining role contender receives some vacated presence');
  assert.ok(projections.get(4).projectedPresenceRate === 0, 'unshifted zero-baseline champions stay pinned at zero');
  assert.ok(projections.get(5).projectedPresenceRate > 0, 'a direct buff can lift a zero-baseline champion');
  assert.ok(projections.get(6).projectedPresenceRate > 0, 'a strong positive net signal can lift a zero-baseline champion');
  assert.ok(contender.redistributedPresencePp > 0, 'softmax share gain over the unredistributed logit projection is positive');
  assert.ok(donor.projectedPresenceRate + contender.projectedPresenceRate < 60 + 25, 'conserved lane budget: the nerfed donor’s loss funds the contender’s gain');
  const adcNormalized = projectRolePoolPresence([{
    championId: 7, baselinePresenceRate: 40, roleShares: { ADC: 1 }, patchAdjustmentPp: 0,
  }]).get(7);
  assert.equal(adcNormalized.roleProjectedPresenceRates.BOT, 40, 'ADC role-share input normalizes to BOT');
  for (const entry of projections.values()) {
    assert.ok(entry.projectedPresenceRate >= 0 && entry.projectedPresenceRate <= 100);
    assert.ok(entry.projectedPresenceRate - entry.baselinePresenceRate >= -15);
    assert.ok(entry.projectedPresenceRate - entry.baselinePresenceRate <= 15);
  }
  assert.doesNotMatch(JSON.stringify([...projections.values()]), /NaN|Infinity|undefined/);

  const softmaxPair = projectRolePoolPresence([
    { championId: 31, baselinePresenceRate: 20, roleShares: { TOP: 1 }, patchAdjustmentPp: 10 },
    { championId: 32, baselinePresenceRate: 20, roleShares: { TOP: 1 }, patchAdjustmentPp: 0 },
  ]);
  const logShareRatio = Math.log(softmaxPair.get(31).roleProjectedPresenceRates.TOP
    / softmaxPair.get(32).roleProjectedPresenceRates.TOP);
  assert.ok(Math.abs(logShareRatio - ROLE_SOFTMAX_BETA * 10) < 1e-10,
    'role softmax applies beta 0.08 to the ten-point signal difference');

  assert.equal(MAX_COMBINED_DRAFT_RIPPLE_PP, 4);
  assert.equal(combinePatchDraftRipples(3, 2), 4, 'positive matchup and synergy ripples share the +4pp cap');
  assert.equal(combinePatchDraftRipples(-3, -2), -4, 'negative matchup and synergy ripples share the -4pp cap');
  assert.equal(combinePatchDraftRipples(Number.NaN, 1), 1, 'non-finite ripple inputs cannot poison the forecast');

  const deepPool = projectRolePoolPresence([
    { championId: 11, baselinePresenceRate: 65, roleShares: { TOP: 1 }, patchAdjustmentPp: -15 },
    { championId: 12, baselinePresenceRate: 20, roleShares: { TOP: 1 }, patchAdjustmentPp: -7 },
    { championId: 13, baselinePresenceRate: 9, roleShares: { TOP: 1 }, patchAdjustmentPp: 0, rolePickGames: { TOP: 20 }, roleBanGames: { TOP: 3 }, roleSeriesDepth: { TOP: 4 } },
    { championId: 14, baselinePresenceRate: 6, roleShares: { TOP: 1 }, patchAdjustmentPp: 0, rolePickGames: { TOP: 20 }, roleBanGames: { TOP: 3 }, roleSeriesDepth: { TOP: 4 } },
    { championId: 15, baselinePresenceRate: 4, roleShares: { TOP: 1 }, patchAdjustmentPp: 0 },
  ]);
  assert.ok(deepPool.get(13).roleProjectedPresenceRates.TOP > 9, 'the reliable third role option gains a secondary lift under series demand');
  assert.ok(deepPool.get(14).roleProjectedPresenceRates.TOP > 6, 'the reliable fourth role option remains eligible for pool redistribution');
  assert.ok(deepPool.get(15).roleProjectedPresenceRates.TOP > 4, 'softmax lifts every eligible contender some share');
  assert.ok(deepPool.get(15).roleProjectedPresenceRates.TOP < deepPool.get(13).roleProjectedPresenceRates.TOP, 'a proven deeper option gains more absolute share than an unproven one');
});

test('softmax lane competition pulls share from rivals when one champion is buffed', () => {
  const projections = projectRolePoolPresence([
    { championId: 21, baselinePresenceRate: 60, roleShares: { TOP: 1 }, patchAdjustmentPp: 7 },
    { championId: 22, baselinePresenceRate: 25, roleShares: { TOP: 1 }, patchAdjustmentPp: 0 },
    { championId: 23, baselinePresenceRate: 10, roleShares: { TOP: 1 }, patchAdjustmentPp: 0 },
  ]);
  const buffed = projections.get(21);
  const rival = projections.get(22);
  assert.ok(buffed.roleProjectedPresenceRates.TOP > 60, 'buffed champion gains lane share');
  assert.ok(rival.roleProjectedPresenceRates.TOP < 25, 'unbuffed rival loses lane share two-way');
  const pureBuff = projectRolePoolPresence([
    { championId: 24, baselinePresenceRate: 40, roleShares: { MID: 1 }, patchAdjustmentPp: 5 },
  ]).get(24);
  const pureNerf = projectRolePoolPresence([
    { championId: 25, baselinePresenceRate: 40, roleShares: { MID: 1 }, patchAdjustmentPp: -5 },
  ]).get(25);
  assert.ok(pureBuff.projectedPresenceRate >= 40, 'a pure buff cannot reduce projected presence');
  assert.ok(pureNerf.projectedPresenceRate <= 40, 'a pure nerf cannot increase projected presence');
  const total = [21, 22, 23].reduce((sum, id) => sum + (projections.get(id)?.roleProjectedPresenceRates.TOP ?? 0), 0);
  assert.ok(Math.abs(total - 95) < 1e-9, 'conserved lane budget: projected role presence sums to the baseline pool');
});

test('nerfs relieve ban pressure before pick rate on high-ban champions', () => {
  const projections = projectRolePoolPresence([
    { championId: 31, baselinePresenceRate: 60, baselinePickRate: 20, baselineBanRate: 40, roleShares: { BOT: 1 }, patchAdjustmentPp: -10 },
    { championId: 32, baselinePresenceRate: 30, baselinePickRate: 30, baselineBanRate: 0, roleShares: { BOT: 1 }, patchAdjustmentPp: 0 },
  ]);
  const nerfed = projections.get(31);
  assert.ok(nerfed.projectedPresenceRate < 60);
  assert.ok(40 - nerfed.projectedBanRate > 20 - nerfed.projectedPickRate, 'ban rate absorbs more of the nerf than pick rate');
  assert.ok(Math.abs(nerfed.projectedPickRate + nerfed.projectedBanRate - nerfed.projectedPresenceRate) < 1e-9);
  assert.ok(projections.get(32).projectedPresenceRate > 30, 'rival gains the vacated lane share');
});

test('zero-baseline seeding requires a meaningful buff, rework/mechanic tag, or strong system exposure', () => {
  const projections = projectRolePoolPresence([
    { championId: 41, baselinePresenceRate: 50, roleShares: { MID: 1 }, patchAdjustmentPp: 0 },
    { championId: 42, baselinePresenceRate: 0, roleShares: { MID: 1 }, patchAdjustmentPp: 1, seedEligible: true },
    { championId: 43, baselinePresenceRate: 0, roleShares: { MID: 1 }, patchAdjustmentPp: 1 },
    { championId: 44, baselinePresenceRate: 0, roleShares: { MID: 1 }, patchAdjustmentPp: 2 },
  ]);
  assert.ok(projections.get(42).projectedPresenceRate > 0, 'seed-eligible zero-baseline champion can grow');
  assert.equal(projections.get(43).projectedPresenceRate, 0, 'weak-signal zero-baseline champion stays pinned at zero');
  assert.ok(projections.get(44).projectedPresenceRate > 0, 'strong net signal (>=2pp) seeds a zero-baseline champion');
});

test('ridge calibration shrinks toward priors, falls back on sparse rows, and is deterministic', () => {
  const prior = solvePatchImpactRidge([], [7, 7, 7]);
  assert.deepEqual(prior, [7, 7, 7], 'no rows returns the deterministic prior weights');
  const rows = Array.from({ length: 8 }, () => ({ features: [1, 0, 0], observedShiftPp: 11 }));
  const first = solvePatchImpactRidge(rows, [7, 7, 7]);
  const second = solvePatchImpactRidge(rows, [7, 7, 7]);
  assert.deepEqual(first, second, 'ridge solution is deterministic');
  assert.ok(first[0] > 7 && first[0] < 11, 'ridge shrinks the empirical buff weight toward the 7pp prior');
  assert.equal(first[1], 7);
  assert.equal(first[2], 7);

  const ridgeGames = ['26.20', '26.21', '26.22'].flatMap((patch, patchIndex) => Array.from({ length: 10 }, (_, index) => overviewGame(
    `ridge-${patch}-${index}`, patch, 'LCK Spring', 'blue-team',
    index < (patchIndex + 1) * 2 ? [1, 2, 3, 4, 5] : [2, 3, 4, 5, 6],
    [7, 8, 9, 10, 11],
  )));
  const ridgeFeed = createPatchBalanceFeed({
    '26.20': { champions: [] },
    '26.21': { champions: [1, 2, 3].map((championId) => ({ championId, direction: 'buff', impactScore: 1, coachTag: 'BUFF' })) },
    '26.22': { champions: [1, 2, 3].map((championId) => ({ championId, direction: 'buff', impactScore: 1, coachTag: 'BUFF' })) },
  });
  const fitted = fitPatchImpactCalibration(ridgeGames, ridgeFeed);
  assert.equal(fitted.estimator, 'ridge', 'six paired champion transitions fit jointly via Ridge');
  assert.equal(fitted.ridgeLambda, 4);
  assert.ok(fitted.alphaByDirection.buff > 7, 'ridge buff weight is pulled above the prior by observed shifts');
});

test('populated patches return exact measured presence with zero projected delta', () => {
  const games = [
    overviewGame('measured-a', '26.24', 'LCK Spring', 'blue-team', [1, 2], [3, 4]),
    overviewGame('measured-b', '26.24', 'LCK Spring', 'blue-team', [1, 5], [3, 4], [['red', 1]]),
  ];
  const feed = createPatchBalanceFeed({
    '26.24': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q BUFF' }] },
  });
  const overview = buildPatchOverview(games, ['26.24'], {
    patch: '26.24',
    championById: new Map([[1, { name: 'Measured', roles: ['Top'] }]]),
    patchBalanceFeed: feed,
  });
  const measured = overview.champions.find((entry) => entry.championId === 1);
  assert.equal(overview.patchGamesTotal, 2);
  assert.equal(measured.patchPresenceRate, 100, 'picked in 2/2 games measures 100% presence');
  assert.equal(measured.projectedPresenceRate, 100);
  assert.equal(measured.projectedPresenceRate, measured.patchPresenceRate);
  assert.equal(measured.estimatedPresenceShiftPp, 0);
});

test('every projected patch row exposes a bounded pick/ban split summing to total presence', () => {
  const games = Array.from({ length: 4 }, (_, index) => overviewGame(
    `split-${index}`, '26.23', 'LCK Spring', 'blue-team', index < 3 ? [1, 2, 3, 4, 5] : [2, 3, 4, 5, 6], [7, 8, 9, 10, 11],
  ));
  const overview = buildPatchOverview(games, ['26.24'], {
    patch: '26.24',
    championById: new Map([[1, { name: 'Split Pick', roles: ['MID'] }]]),
    patchBalanceFeed: createPatchBalanceFeed({
      '26.24': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.6, coachTag: 'Q BUFF' }] },
    }),
  });
  assert.ok(overview.champions.length > 0);
  for (const entry of overview.champions) {
    assert.ok(isValidPatchPresenceSplit(entry.projectedPickRate, entry.projectedBanRate, entry.projectedPresenceRate));
    assert.equal(entry.projectedPickRate + entry.projectedBanRate, entry.projectedPresenceRate);
    assert.ok(entry.projectedPickRate >= 0 && entry.projectedPickRate <= 100);
    assert.ok(entry.projectedBanRate >= 0 && entry.projectedBanRate <= 100);
  }
});

test('named item shifts with unavailable inventories do not fall back to role-only exposure', () => {
  const games = Array.from({ length: 4 }, (_, index) => overviewGame(
    `exposure-${index}`, '26.23', 'LCK Spring', 'blue-team', index < 2 ? [1, 2] : [2, 5], [3, 4],
  ));
  const rolePicks = games.flatMap((entry) => entry.actions.filter((action) => action.type === 'pick').map((action) => ({
    gameId: entry.gameId, teamId: action.teamId, championId: action.championId,
    role: action.championId === 1 ? 'TOP' : action.championId === 2 ? 'MID' : 'SUPPORT',
  })));
  const feed = createPatchBalanceFeed({
    '26.24': { champions: [], systemShifts: [{
      direction: 'system_buff', impactScore: 1, coachTag: 'ITEM SYSTEM BUFF', itemName: 'Test Item',
      changeType: 'system', affectedRoles: ['Top'],
    }] },
  });
  const calibration = { mode: 'EMPIRICAL', pairedPatchCount: 2, observationsByDirection: { buff: 0, nerf: 0, system_shift: 0 }, alphaByDirection: { buff: 7, nerf: 7, system_shift: 7 } };
  const exposure = buildPatchExposureEvidence(games, rolePicks);
  const projections = calculateCumulativeSystemExposure(feed, calibration, '26.23', '26.24', exposure);

  assert.equal(exposure.get(1).rolePickGames.Top, 2);
  assert.equal(projections.size, 0, 'named item effects are omitted when there are no inventory observations');
  assert.doesNotMatch(JSON.stringify([...projections]), /NaN|Infinity|undefined/);
});

test('named item and jungle system shift tags remain available as projected causes', () => {
  const feed = createPatchBalanceFeed({
    '26.24': { champions: [], systemShifts: [
      { direction: 'system_buff', impactScore: 0.6, coachTag: 'core_item_buffed', itemName: 'Core Item A', changeType: 'system', affectedRoles: ['Jungle'] },
      { direction: 'system_nerf', impactScore: -0.4, coachTag: 'core_item_nerfed', itemName: 'Core Item B', changeType: 'system', affectedRoles: ['Jungle'] },
      { direction: 'system_buff', impactScore: 0.5, coachTag: 'jungle_clear_shift', changeType: 'mechanic', affectedRoles: ['Jungle'] },
    ] },
  });
  const exposure = new Map([[1, { gamesPlayed: 10, pickGames: 8, rolePickGames: { Jungle: 8 } }]]);
  const calibration = { mode: 'EMPIRICAL', pairedPatchCount: 2, observationsByDirection: { buff: 0, nerf: 0, system_shift: 0 }, alphaByDirection: { buff: 7, nerf: 7, system_shift: 7 } };
  const projection = calculateCumulativeSystemExposure(feed, calibration, '26.23', '26.24', exposure).get(1);

  assert.deepEqual(projection.tags, ['jungle_clear_shift'], 'item-specific shifts without inventory evidence are omitted');
  assert.deepEqual(projection.causes.map(({ coachTag }) => coachTag).sort(), projection.tags);
  assert.ok(Math.abs(projection.deltaPp) <= 3);
  assert.doesNotMatch(JSON.stringify(projection), /NaN|Infinity|undefined/);
});

test('projection explanations use coach-friendly sentences for role fit and modeled drivers', () => {
  assert.equal(
    formatPatchOverviewRoleFitNote({ TOP: 199, BOT: 1 }, { TOP: 0.995, BOT: 0.005 }),
    'Historically played Top in 99.5% of recorded pro role assignments.',
  );
  assert.equal(
    formatPatchOverviewRoleFitNote({ TOP: 199, BOT: 1 }, { TOP: 0.995, BOT: 0.005 }, 'ADC'),
    'Historically played Bot in 0.5% of recorded pro role assignments.',
    'ADC uses the canonical Bot label in the role explanation',
  );
  assert.equal(formatPatchOverviewCoachTag('Q CD BUFF'), 'Q CD buff');

  const impactNote = formatPatchOverviewImpactNote({
    estimatedPresenceShiftPp: 0.2,
    directChangeCount: 1,
    matchupRipplePp: -0.3,
    matchupSourceName: 'Rumble',
    matchupRole: 'TOP',
    systemExposurePp: 0.2,
    systemItemNames: ['Iceborn Gauntlet'],
  });
  assert.match(impactNote, /presence to rise by 0\.2 pp/i);
  assert.match(impactNote, /Tougher Top-lane pressure from Rumble is estimated at -0\.3 pp/);
  assert.match(impactNote, /indirect \+0\.2 pp system effect weighted by observed champion item-build rates for Iceborn Gauntlet/);
  assert.match(impactNote, /Direct champion balance changes are included in the estimate/);
  assert.doesNotMatch(impactNote, /[A-Z]{3,}\s·|NaN|undefined/);
  assert.equal(formatPatchOverviewImpactNote({
    estimatedPresenceShiftPp: 0,
    directChangeCount: 0,
    matchupRipplePp: 0,
    systemExposurePp: 0,
  }), 'The estimate remains at the last pro baseline. No direct patch changes or major matchup/system drivers are linked to this estimate.');
  assert.match(formatPatchOverviewImpactNote({
    estimatedPresenceShiftPp: 0.4,
    directChangeCount: 0,
    matchupRipplePp: 0,
    systemExposurePp: 0,
    roleRedistributionPp: 1.2,
  }), /Role-pool competition is projected to return 1\.2 pp to this champion/);
  assert.equal(formatPatchPresenceSplitShift(20, 40, 24, 37),
    'Projected pick presence rises by +4.0 pp while ban presence falls by -3.0 pp.');
  assert.equal(formatPatchPresenceSplitShift(20, 40, 19, 42),
    'Projected ban presence rises by +2.0 pp while pick presence falls by -1.0 pp.');
  assert.equal(formatPatchPresenceSplitShift(20, 40, 22, 42), null, 'same-direction movement needs no mix-shift explanation');
  assert.equal(formatPatchPresenceSplitShift(20, 40, Number.NaN, 42), null, 'non-finite rates never render in reasoning');
  assert.equal(isValidPatchPresenceSplit(18, 42, 60), true);
  assert.equal(isValidPatchPresenceSplit(18, 42, 59), false);
  assert.equal(isValidPatchPresenceSplit(101, 0, 100), false);
});

test('empirical patch elasticity uses paired recorded patches and falls back below two pairs', () => {
  const makeCalibrationPatch = (patch, championOnePresence) => Array.from({ length: 10 }, (_, index) => overviewGame(
    `${patch}-${index}`, patch, 'LCK', 'blue-team', [2, 3, 4, 5, 6], [7, 8, 9, 10, 11],
    index < championOnePresence ? [['blue', 1]] : [],
  ));
  const games = [
    ...makeCalibrationPatch('26.20', 2),
    ...makeCalibrationPatch('26.21', 3),
    ...makeCalibrationPatch('26.22', 4),
  ];
  const feed = createPatchBalanceFeed({
    '26.20': { champions: [] },
    '26.21': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q BUFF' }] },
    '26.22': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q BUFF' }] },
  });
  const empirical = fitPatchImpactCalibration(games, feed);
  assert.equal(empirical.mode, 'EMPIRICAL');
  assert.equal(empirical.pairedPatchCount, 2);
  assert.equal(empirical.alphaByDirection.buff, 10);
  assert.equal(empirical.observationsByDirection.buff, 2);

  const fallback = fitPatchImpactCalibration(games.slice(0, 20), feed);
  assert.equal(fallback.mode, 'DEFAULT ±7pp PRIOR');
  assert.equal(fallback.estimator, 'default', 'sparse paired history falls back to deterministic priors');
  assert.equal(fallback.pairedPatchCount, 1);
  assert.equal(fallback.alphaByDirection.buff, 7);
});

test('empirical buff and nerf elasticities are fitted independently', () => {
  const makePatch = (patch, buffGames, nerfGames) => Array.from({ length: 10 }, (_, index) => {
    const bluePicks = [3, 4];
    if (index < buffGames) bluePicks.push(1);
    if (index < nerfGames) bluePicks.push(2);
    return overviewGame(`${patch}-${index}`, patch, 'LCK', 'blue-team', bluePicks, [5, 6]);
  });
  const games = [
    ...makePatch('26.20', 1, 8),
    ...makePatch('26.21', 2, 8),
    ...makePatch('26.22', 2, 6),
  ];
  const feed = createPatchBalanceFeed({
    '26.20': { champions: [] },
    '26.21': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q DAMAGE BUFF' }] },
    '26.22': { champions: [{ championId: 2, direction: 'nerf', impactScore: -1, coachTag: 'BASE STAT NERF' }] },
  });
  const calibration = fitPatchImpactCalibration(games, feed);
  assert.equal(calibration.mode, 'EMPIRICAL');
  assert.equal(calibration.pairedPatchCount, 2);
  assert.equal(calibration.observationsByDirection.buff, 1);
  assert.equal(calibration.observationsByDirection.nerf, 1);
  assert.ok(calibration.alphaByDirection.nerf > calibration.alphaByDirection.buff,
    'the observed contested-staple nerf receives a stronger fitted elasticity than the buff');
});

test('cohort sensitivity shrinks toward the global calibration and walk-forward scoring is deterministic', () => {
  const games = makePairedCohortGames();
  const feed = createPatchBalanceFeed({
    '26.20': { champions: [] },
    '26.21': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q BUFF' }] },
    '26.22': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q BUFF' }] },
  });
  const global = fitPatchImpactCalibration(games, feed);
  const lck = fitPatchImpactCalibration(games, feed, { cohortLeague: 'LCK' });
  assert.equal(lck.cohortLeague, 'LCK');
  assert.equal(lck.cohortPairedPatchCount, 2);
  assert.equal(lck.cohortObservationsByDirection.buff, 2);
  assert.ok(lck.cohortBlendWeight > 0 && lck.cohortBlendWeight < 1);
  assert.ok(Math.abs(lck.alphaByDirection.buff - 15) < Math.abs(global.alphaByDirection.buff - 15),
    'LCK-specific sensitivity is partially blended toward its cohort estimate rather than replacing the global prior');
  assert.ok(lck.alphaByDirection.buff >= -15 && lck.alphaByDirection.buff <= 15);

  const backtest = runPatchImpactWalkForwardBacktest(games, feed, { maxErrorPp: 25 });
  assert.deepEqual(backtest, runPatchImpactWalkForwardBacktest(games, feed, { maxErrorPp: 25 }), 'the walk-forward result is deterministic');
  assert.equal(backtest.pairedPatchCount, 2);
  assert.equal(backtest.forecastCount, 2);
  assert.equal(backtest.confidenceTierMetrics.Low.forecastCount, 2, 'forecast tiers use errors from earlier transitions only');
  assert.equal(backtest.confidenceTierMetrics.High.forecastCount, 0);
  assert.deepEqual(backtest.ablation.map(({ stage }) => stage), PATCH_IMPACT_ABLATION_STAGES.map(({ key }) => key));
  assert.equal(backtest.roleSoftmaxAvailable, false);
  assert.equal(backtest.ablation.find(({ stage }) => stage === 'roleSoftmax')?.status, 'unavailable');
  assert.equal(backtest.confidenceTierOrderingValidated, null, 'tier ordering stays unvalidated without enough samples in each tier');
  assert.equal(Object.values(backtest.confidenceTierMetrics).reduce((sum, metrics) => sum + metrics.forecastCount, 0), backtest.forecastCount);
  for (const metrics of Object.values(backtest.confidenceTierMetrics)) {
    assert.ok(Number.isFinite(metrics.meanAbsoluteErrorPp) && Number.isFinite(metrics.maxAbsoluteErrorPp));
    assert.ok(metrics.spearmanRankCorrelation === null
      || (metrics.spearmanRankCorrelation >= -1 && metrics.spearmanRankCorrelation <= 1));
  }
  assert.ok(Number.isFinite(backtest.meanAbsoluteErrorPp) && Number.isFinite(backtest.maxAbsoluteErrorPp));
  assert.ok(backtest.maxAbsoluteErrorPp <= 25 && backtest.withinErrorBound, 'the scored forecasts stay within the configured error bound');
  assert.ok(backtest.spearmanRankCorrelation === null || (backtest.spearmanRankCorrelation >= -1 && backtest.spearmanRankCorrelation <= 1));
  assert.ok(backtest.heuristicComparison.spearmanRankCorrelation === null
    || (backtest.heuristicComparison.spearmanRankCorrelation >= -1 && backtest.heuristicComparison.spearmanRankCorrelation <= 1));
  for (const hitRate of [backtest.top10RiserHitRate, backtest.top10FallerHitRate]) {
    assert.ok(hitRate === null || (hitRate >= 0 && hitRate <= 1));
  }
  assert.ok(['High', 'Medium', 'Low'].includes(backtest.confidenceTier));
  assert.equal(getPatchProjectionConfidenceTier({ ...backtest, confidenceTier: 'High', forecastCount: 12 }, 12, true), 'High');
  assert.equal(getPatchProjectionConfidenceTier(backtest, 1, true), 'Low', 'a thin prior sample remains low confidence');
  const highConfidenceBacktest = { ...backtest, confidenceTier: 'High', forecastCount: 12, withinErrorBound: true };
  assert.equal(getPatchProjectionConfidenceTier(highConfidenceBacktest, 20, true, {
    signalType: 'direct', impactMagnitudePp: 6, earlyObservedPresenceRate: 31, projectedPresenceRate: 30, earlyGames: 4,
  }), 'High', 'high sample, direct signal, and early agreement support high confidence');
  assert.equal(getPatchProjectionConfidenceTier(highConfidenceBacktest, 15, true, {
    signalType: 'indirect', impactMagnitudePp: 3,
  }), 'Medium', 'indirect-only effects are capped below high confidence');
  assert.equal(getPatchProjectionConfidenceTier(highConfidenceBacktest, 30, true, {
    signalType: 'baseline', impactMagnitudePp: 5,
  }), 'Low', 'baseline-only rows do not claim a signal confidence');
  assert.equal(getPatchProjectionConfidenceTier(highConfidenceBacktest, 20, true, {
    signalType: 'direct', impactMagnitudePp: 6, earlyObservedPresenceRate: 70, projectedPresenceRate: 30, earlyGames: 4,
  }), 'Low', 'strong disagreement with early games lowers confidence');
  const narrowBand = getPatchProjectionUncertaintyBandPp({
    baselineGames: 20, baselineVariancePp: 4, confidenceTier: 'High', signalType: 'direct',
  });
  const wideBand = getPatchProjectionUncertaintyBandPp({
    baselineGames: 2, baselineVariancePp: 12, confidenceTier: 'Low', signalType: 'indirect',
    earlyGames: 5, earlyObservedPresenceRate: 75, projectedPresenceRate: 35,
  });
  assert.ok(Number.isFinite(narrowBand) && narrowBand >= 0.5 && narrowBand <= 25);
  assert.ok(Number.isFinite(wideBand) && wideBand >= narrowBand && wideBand <= 25,
    'thin baseline, indirect signal, and early disagreement widen the numeric band');
  assert.equal(Number.isInteger(narrowBand * 10), true, 'uncertainty bands are rounded to tenths of a point');
  assert.doesNotMatch(JSON.stringify({ global, lck, backtest }), /NaN|Infinity|undefined/);
});

test('Dirichlet-multinomial predictions normalize, shrink, use role priors for cold starts, and are deterministic', () => {
  const history = new Map([
    [1, { pickCount: 8, banCount: 0, weightedGames: 10 }],
    [2, { pickCount: 0, banCount: 0, weightedGames: 10 }],
    [3, { pickCount: 80, banCount: 0, weightedGames: 100 }],
    [4, { pickCount: 0, banCount: 0, weightedGames: 100 }],
  ]);
  const roles = new Map([[1, ['MID']], [2, ['MID']], [3, ['MID']], [4, ['MID']], [99, ['MID']]]);
  const first = predictDirichletMultinomialPresence([1, 2, 3, 4, 99], history, roles);
  const second = predictDirichletMultinomialPresence([1, 2, 3, 4, 99], history, roles);
  assert.deepEqual(first, second);
  for (const prediction of first.values()) {
    assert.ok(Math.abs(prediction.pickRate + prediction.banRate + prediction.noneRate - 1) < 1e-12);
    assert.ok(prediction.pickRate + prediction.banRate <= 1);
    assert.ok(prediction.probabilityPresenceAtLeastFivePercent >= 0
      && prediction.probabilityPresenceAtLeastFivePercent <= 1);
  }
  const lowSample = first.get(1);
  const highSample = first.get(3);
  const coldStart = first.get(99);
  assert.ok(Math.abs(lowSample.presenceRate - 0.8) > Math.abs(highSample.presenceRate - 0.8),
    'posterior means move toward the observed champion rate as history grows');
  assert.equal(coldStart.coldStart, true);
  assert.equal(coldStart.priorSource, 'role');
  assert.ok(Math.abs(coldStart.presenceRate - 0.4) < 1e-12,
    'a new MID champion receives the pooled MID prior instead of an all-absent prediction');
  assert.doesNotMatch(JSON.stringify([...first.values()]), /NaN|Infinity|undefined/);
});

test('complete-game backtest scores four predictors on identical modern transitions and does not apply the production 10-game cap', () => {
  const games = [
    ...Array.from({ length: 12 }, (_, index) => completeOverviewGame(`complete-26.20-${index}`, '26.20')),
    ...Array.from({ length: 12 }, (_, index) => completeOverviewGame(`complete-26.21-${index}`, '26.21')),
    ...Array.from({ length: 12 }, (_, index) => completeOverviewGame(`complete-26.22-${index}`, '26.22', index < 6)),
    overviewGame('incomplete-26.23', '26.23', 'LCK Spring', 'blue-team', [1, 2], [3, 4]),
  ];
  const rolePicks = games.flatMap((entry) => entry.actions.filter((action) => action.type === 'pick').map((action) => ({
    gameId: entry.gameId, teamId: action.teamId, championId: action.championId,
    role: action.championId === 1 ? 'MID' : 'TOP',
  })));
  const result = runPatchImpactWalkForwardBacktest(games, createPatchBalanceFeed({}), { rolePicks });
  const evaluation = result.completeGameEvaluation;
  assert.equal(evaluation.status, 'scored');
  assert.equal(evaluation.transitionCount, 2);
  assert.equal(evaluation.completeTargetGameCount, 24);
  assert.equal(evaluation.signalSupportedForecastCount, 0);
  assert.equal(evaluation.baselineFallbackForecastCount, Object.values(evaluation.predictors)[0].forecastCount);
  assert.equal(evaluation.productionTargetEligibilityApplied, false);
  const metricCounts = Object.values(evaluation.predictors).map(({ forecastCount }) => forecastCount);
  assert.equal(new Set(metricCounts).size, 1, 'all four predictors score the same champion/transition rows');
  for (const metrics of Object.values(evaluation.predictors)) {
    assert.ok(metrics.meanAbsoluteErrorPp !== null && Number.isFinite(metrics.meanAbsoluteErrorPp));
    assert.ok(metrics.rootMeanSquaredErrorPp !== null && Number.isFinite(metrics.rootMeanSquaredErrorPp));
    assert.ok(metrics.kendallTau === null || (metrics.kendallTau >= -1 && metrics.kendallTau <= 1));
    assert.ok(metrics.ndcgAt10 === null || (metrics.ndcgAt10 >= 0 && metrics.ndcgAt10 <= 1));
    assert.ok(metrics.presenceBuckets.zero);
  }
  const highGameTarget = evaluation.diagnostics.find(({ targetPatch }) => targetPatch === '26.22');
  assert.equal(highGameTarget.targetGames, 12);
  assert.equal(highGameTarget.targetWithinProductionTenGameWindow, false);
  assert.equal(highGameTarget.rejected, false, 'the production ≤10-game prediction window does not reject evaluation targets');
  const incompleteTarget = evaluation.diagnostics.find(({ targetPatch }) => targetPatch === '26.23');
  assert.ok(incompleteTarget.rejectionReasons.includes('target-has-no-complete-games'));
  assert.equal(incompleteTarget.rejected, true);
  assert.doesNotMatch(JSON.stringify(evaluation), /NaN|Infinity|undefined/);
});

test('walk-forward ablation isolates 2025+ baselines and reports role-softmax evidence availability', () => {
  const patchGames = (patch, year, targetCount) => Array.from({ length: 10 }, (_, index) => ({
    ...overviewGame(`${patch}-${index}`, patch, 'LCK Spring', 'blue-team',
      [index < targetCount ? 1 : 8, 2, 3, 9, 10], [4, 5, 6, 7, 11]),
    source: 'grid',
    seasonYear: year,
    startedAt: `${year}-${String(patch === '25.2' ? 7 : 6).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}T10:00:00Z`,
  }));
  const games = [
    ...patchGames('14.24', 2024, 9),
    ...patchGames('25.1', 2025, 1),
    ...patchGames('25.2', 2025, 5),
  ];
  const feed = createPatchBalanceFeed({
    '14.24': { champions: [] },
    '25.1': { champions: [] },
    '25.2': { champions: [
      { championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q DAMAGE BUFF' },
      { championId: 8, direction: 'nerf', impactScore: -1, coachTag: 'BASE STAT NERF' },
    ] },
  });
  const rolePicks = games.flatMap((game) => game.actions.filter((action) => action.type === 'pick').map((action) => ({
    gameId: game.gameId, teamId: action.teamId, championId: action.championId, role: 'Mid',
  })));
  const withoutRoleEvidence = runPatchImpactWalkForwardBacktest(games, feed);
  const withRoleEvidence = runPatchImpactWalkForwardBacktest(games, feed, { rolePicks });
  const baselineStage = withoutRoleEvidence.ablation.find(({ stage }) => stage === 'baseline');
  const roleStage = withRoleEvidence.ablation.find(({ stage }) => stage === 'roleSoftmax');

  assert.equal(withoutRoleEvidence.scoredTransitions, 1,
    `2024-to-2025 transition is not an evaluation baseline: ${JSON.stringify(withoutRoleEvidence.transitionDiagnostics)}`);
  assert.equal(baselineStage?.forecastCount, 11);
  assert.ok(Math.abs((baselineStage?.meanAbsoluteErrorPp ?? 0) - (80 / 11)) < 1e-10,
    'full-cohort baseline error uses 25.1 rates rather than 14.24 rates');
  assert.equal(withoutRoleEvidence.ablation.find(({ stage }) => stage === 'roleSoftmax')?.status, 'unavailable');
  assert.equal(withRoleEvidence.roleSoftmaxAvailable, true);
  assert.equal(roleStage?.status, 'measured');
  assert.equal(roleStage?.pairedBaselineForecastCount, roleStage?.forecastCount);
  assert.ok(Number.isFinite(roleStage?.pairedBaselineMeanAbsoluteErrorPp));
  assert.ok(Number.isFinite(roleStage?.meanAbsoluteErrorDeltaVsPairedBaselinePp));
  assert.doesNotMatch(JSON.stringify({ withoutRoleEvidence, withRoleEvidence }), /NaN|Infinity|undefined/);
});

test('baseline ablation scores eligible modern transitions even when patch-note evidence is absent', () => {
  const games = [
    overviewGame('no-feed-ref-a', '25.1', 'LCK Spring', 'blue-team', [1, 2], [3, 4]),
    overviewGame('no-feed-ref-b', '25.1', 'LCK Spring', 'blue-team', [1, 2], [3, 4]),
    overviewGame('no-feed-target-a', '25.2', 'LCK Spring', 'blue-team', [1, 5], [3, 6]),
    overviewGame('no-feed-target-b', '25.2', 'LCK Spring', 'blue-team', [1, 5], [3, 6]),
  ];
  const backtest = runPatchImpactWalkForwardBacktest(games, createPatchBalanceFeed({}));
  const baseline = backtest.ablation.find(({ stage }) => stage === 'baseline');
  const direct = backtest.ablation.find(({ stage }) => stage === 'direct');
  const systems = backtest.ablation.find(({ stage }) => stage === 'systemItem');

  assert.equal(backtest.pairedPatchCount, 1);
  assert.equal(backtest.scoredTransitions, 1);
  assert.equal(backtest.forecastCount, 0, 'signal-based confidence scoring remains unavailable without notes');
  assert.equal(baseline?.status, 'measured');
  assert.ok((baseline?.forecastCount ?? 0) > 0);
  assert.ok(Number.isFinite(baseline?.meanAbsoluteErrorPp));
  assert.equal(direct?.evidenceTransitionCount, 0);
  assert.equal(systems?.evidenceTransitionCount, 0);
  assert.equal(direct?.meanAbsoluteErrorPp, baseline?.meanAbsoluteErrorPp,
    'without patch-note evidence, the direct-note ablation equals its baseline');
  assert.equal(backtest.ablation.find(({ stage }) => stage === 'roleSoftmax')?.status, 'unavailable');
  assert.doesNotMatch(JSON.stringify(backtest), /NaN|Infinity|undefined/);
});

test('played patch timeline is chronological and reports Tier 1 dates, sources, and era only', () => {
  const games = [
    { ...overviewGame('timeline-26-9', '26.9', 'LCK 2026', 'blue-team', [1, 2], [3, 4]), startedAt: '2026-03-01T10:00:00Z', source: 'grid' },
    { ...overviewGame('timeline-26-10-grid', '26.10', 'LCK 2026', 'blue-team', [1, 2], [3, 4]), startedAt: '2026-04-01T10:00:00Z', source: 'grid' },
    { ...overviewGame('timeline-26-10-oe', '26.10', 'LCK 2026', 'blue-team', [1, 2], [3, 4]), startedAt: '2026-04-02T10:00:00Z', source: 'oracles_elixir', hasExactPickOrder: false },
    { ...overviewGame('timeline-pre', '14.24', 'LCK 2024', 'blue-team', [1, 2], [3, 4]), startedAt: '2024-12-01T10:00:00Z', source: 'grid' },
    overviewGame('timeline-hll', '26.11', 'HLL 2026', 'blue-team', [5, 6], [7, 8]),
    overviewGame('timeline-unknown', '26.12', 'Regional Cup', 'blue-team', [5, 6], [7, 8]),
  ];
  const timeline = buildTierOnePlayedPatchTimeline(games);

  assert.deepEqual(timeline.map(({ patch }) => patch), ['14.24', '26.09', '26.10']);
  assert.deepEqual(timeline[0], {
    patch: '14.24', games: 1, minDate: '2024-12-01T10:00:00.000Z', maxDate: '2024-12-01T10:00:00.000Z',
    sourceMix: { grid: 1, oraclesElixir: 0 }, era: 'Pre-Fearless',
  });
  assert.deepEqual(timeline[2].sourceMix, { grid: 1, oraclesElixir: 1 });
  assert.equal(timeline[2].era, '2025+ Fearless');
  assert.equal(timeline[2].games, 2);
});

test('sparse forecasts anchor to recent 2025+ Tier 1 patches and isolate observed early signals', () => {
  const makePatchGames = (patch, total, targetCount, year, gameNumber = 1, source = 'grid', exact = true) => Array.from({ length: total }, (_, index) => {
    const month = year === 2026 && patch === '26.01' ? 1
      : year === 2026 && patch === '26.02' ? 2
        : year === 2026 && patch === '26.03' ? 3 : 6;
    return {
      ...overviewGame(`${patch}-${source}-${index}`, patch, 'LCK Spring', 'blue-team',
        [index < targetCount ? 1 : 8, 2], [3, 4]),
      startedAt: `${year}-${String(month).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}T10:00:00Z`,
      gameNumber,
      source,
      hasExactPickOrder: exact,
    };
  });
  const games = [
    ...makePatchGames('14.24', 10, 9, 2024),
    ...makePatchGames('25.20', 10, 9, 2025),
    ...makePatchGames('25.21', 10, 2, 2025),
    ...makePatchGames('26.01', 10, 2, 2026),
    ...makePatchGames('26.02', 10, 2, 2026),
    ...makePatchGames('26.02', 5, 5, 2026, 4, 'oracles_elixir', false),
    ...makePatchGames('26.03', 3, 0, 2026),
    overviewGame('sparse-hll', '26.02', 'HLL 2026', 'blue-team', [1, 2], [3, 4]),
  ];
  const championById = new Map([[1, { name: 'Test Champion', roles: ['MID'] }], [2, { name: 'Lane Mate', roles: ['TOP'] }]]);
  const rolePicks = rolePicksForGames(games, championById);
  const feed = createPatchBalanceFeed({
    '26.03': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.8, coachTag: 'Q DAMAGE BUFF' }] },
  });
  const overview = buildPatchOverview(games, ['26.03', '26.02', '26.01', '25.21', '25.20', '14.24'], {
    patch: '26.03', league: 'LCK', championById, rolePicks, patchBalanceFeed: feed,
  });
  const projection = overview.champions.find(({ championId }) => championId === 1);

  assert.equal(overview.projectionEligible, true);
  assert.deepEqual(overview.projectionReferencePatches, ['25.21', '26.01', '26.02']);
  assert.equal(overview.historicalDeltaTrainingPairs, 0, 'pre-2025 data does not contribute to this forward calibration window');
  assert.equal(overview.patchGamesTotal, 3);
  assert.equal(projection.patchPresenceRate, 0, 'observed early presence stays separate from the model estimate');
  assert.notEqual(projection.projectedPresenceRate, projection.patchPresenceRate);
  assert.equal(projection.earlyObservedPresenceRate, 0);
  assert.equal(projection.earlyDivergenceTag, 'Potential sleeper');
  assert.equal(projection.baselineAnchorGames, 35);
  assert.ok(Number.isFinite(projection.baselinePresenceStdDevPp) && projection.baselinePresenceStdDevPp >= 0);
  assert.ok(Number.isFinite(projection.uncertaintyBandPp) && projection.uncertaintyBandPp > 0 && projection.uncertaintyBandPp <= 25);
  assert.ok(projection.lastProPresenceRate < 50, 'pre-2025 presence does not overwrite the modern baseline anchor');
  assert.equal(projection.gameOneBaselineGames, 30, 'Oracle’s Elixir and deeper games are excluded from Game 1 slot inference');
  assert.equal(projection.deeperFearlessBaselineGames, 0, 'hasExactPickOrder:false games are excluded from Fearless depth');
  assert.ok(projection.projectedPresenceRate >= 0 && projection.projectedPresenceRate <= 100);
  assert.ok(projection.projectedPickRate >= 0 && projection.projectedPickRate <= 100);
  assert.ok(projection.projectedBanRate >= 0 && projection.projectedBanRate <= 100);
  assert.ok(Math.abs(projection.projectedPickRate + projection.projectedBanRate - projection.projectedPresenceRate) < 1e-9,
    'the exposed projected pick and ban rates sum to total presence');
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);

  const zeroGame = buildPatchOverview(games, ['26.04', '26.03', '26.02', '26.01'], {
    patch: '26.04', league: 'LCK', championById, rolePicks,
    patchBalanceFeed: createPatchBalanceFeed({
      '26.04': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.6, coachTag: 'Q DAMAGE BUFF' }] },
    }),
  });
  const zeroGameChampion = zeroGame.champions.find(({ championId }) => championId === 1);
  assert.equal(zeroGame.patchGamesTotal, 0);
  assert.equal(zeroGame.projectionEligible, true);
  assert.equal(zeroGameChampion.earlyObservedPresenceRate, null);
  assert.equal(zeroGameChampion.earlyDivergenceTag, null, '0G remains a pre-series prior, not an early-divergence sample');
  assert.ok(Number.isFinite(zeroGameChampion.uncertaintyBandPp) && zeroGameChampion.uncertaintyBandPp > 0);
  assert.equal(zeroGameChampion.patchWinRate, 0, 'observed win-rate remains zero in the helper and UI renders it unavailable for 0G');
  assert.doesNotMatch(JSON.stringify(zeroGame), /NaN|Infinity|undefined/);

  const measured = buildPatchOverview(games, [], {
    patch: '26.02', league: 'LCK', championById, rolePicks, patchBalanceFeed: feed,
  });
  assert.equal(measured.projectionEligible, false, 'a measured patch with more than ten games is not projection blended');
  assert.equal(measured.champions.find(({ championId }) => championId === 1).projectedPresenceRate,
    measured.champions.find(({ championId }) => championId === 1).patchPresenceRate);
});

test('projection baseline is the three latest modern patches weighted by 0.72 per patch back', () => {
  const patches = [
    ['26.18', 0],
    ['26.19', 2],
    ['26.20', 5],
    ['26.21', 9],
  ];
  const games = patches.flatMap(([patch, championGames]) => Array.from({ length: 10 }, (_, index) => overviewGame(
    `baseline-${patch}-${index}`, patch, 'LCK Spring', 'blue-team',
    [index < championGames ? 1 : 8, 2], [3, 4],
  )));
  const overview = buildPatchOverview(games, patches.map(([patch]) => patch), {
    patch: '26.22', league: 'LCK', championById: new Map([[1, { name: 'Baseline Pick', roles: ['MID'] }]]),
  });
  const baselinePick = overview.champions.find(({ championId }) => championId === 1);
  const expected = (20 * 0.72 ** 2 + 50 * 0.72 + 90) / (0.72 ** 2 + 0.72 + 1);

  assert.deepEqual(overview.projectionReferencePatches, ['26.19', '26.20', '26.21']);
  assert.equal(baselinePick.lastProPresenceRate, expected);
  assert.equal(baselinePick.baselineAnchorGames, 30);
});

test('walk-forward reports baselines and threshold calibration when patch-note signals are absent', () => {
  const patchGames = (patch, year, targetGames, pickedChampionGames) => Array.from({ length: targetGames }, (_, index) => ({
    ...overviewGame(
      `baseline-diagnostic-${patch}-${index}`, patch, 'LCK Spring', 'blue-team',
      [index < pickedChampionGames ? 1 : 8, 2, 3], [4, 5],
    ),
    seasonYear: year,
    startedAt: `${year}-${String(year === 2024 ? Number(patch.split('.')[1]) - 18 : Number(patch.split('.')[1]) - 17).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}T10:00:00Z`,
  }));
  const games = [
    ...patchGames('14.23', 2024, 12, 9),
    ...patchGames('14.24', 2024, 12, 3),
    ...patchGames('26.18', 2026, 12, 2),
    ...patchGames('26.19', 2026, 12, 8),
    ...patchGames('26.20', 2026, 11, 1),
  ];
  const result = runPatchImpactWalkForwardBacktest(games, createPatchBalanceFeed({}));
  const pair = result.transitionDiagnostics.find(({ targetPatch }) => targetPatch === '26.20');

  assert.equal(result.pairedPatchCount, 2,
    `modern scored transitions remain separate from historical structural checks: ${JSON.stringify(result.transitionDiagnostics)}`);
  assert.equal(result.forecastCount, 0, 'no patch-note signal is claimed when the feed has no matching patch');
  assert.equal(result.baselineComparison.lastPatch.forecastCount, 18);
  assert.equal(result.baselineComparison.rollingRecentPatches.forecastCount, 18);
  assert.equal(result.baselineComparison.currentSignalModel.forecastCount, 12);
  assert.equal(result.baselineComparison.currentSignalModel.signalSupportedForecastCount, 0);
  assert.equal(result.baselineComparison.currentSignalModel.baselineFallbackForecastCount, 12);
  assert.equal(result.baselineComparison.historicalTransitionCount, 1);
  assert.equal(result.baselineComparison.modernTransitionCount, 2);
  assert.equal(result.baselineComparison.modern.lastPatch.forecastCount, 12);
  assert.equal(result.baselineComparison.historicalStructural.lastPatch.forecastCount, 6);
  assert.match(result.baselineComparison.predictionTiming, /Patch start/);
  assert.ok(Number.isFinite(result.baselineComparison.rollingRecentPatches.brierScoreAtFivePercent));
  assert.ok(Number.isFinite(result.baselineComparison.rollingRecentPatches.logLossAtFivePercent));
  assert.ok(result.baselineComparison.rollingRecentPatches.reliabilityCurve.length > 0);
  assert.equal(result.baselineComparison.rollingRecentPatches.reliabilityCurve
    .reduce((sum, bin) => sum + bin.forecastCount, 0), result.baselineComparison.rollingRecentPatches.forecastCount);
  for (const bin of result.baselineComparison.rollingRecentPatches.reliabilityCurve) {
    assert.ok(bin.lowerBound >= 0 && bin.upperBound <= 1 && bin.lowerBound < bin.upperBound);
    assert.ok(bin.meanPredictedProbability >= bin.lowerBound && bin.meanPredictedProbability <= bin.upperBound);
    assert.ok(bin.observedRate >= 0 && bin.observedRate <= 1);
  }
  assert.equal(pair.targetGames, 11, 'target samples above the UI projection limit remain valid backtest outcomes');
  assert.equal(pair.baselineStatus, 'scored');
  assert.equal(pair.signalModelStatus, 'baseline-fallback');
  assert.ok(pair.rejectionReasons.includes('no-balance-feed-entry-on-target-patch'));
  assert.doesNotMatch(JSON.stringify(result), /NaN|Infinity|undefined/);
});

test('primary role follows recency-weighted 2025+ Tier 1 role play rather than raw lifetime counts', () => {
  const games = [
    ...Array.from({ length: 4 }, (_, index) => overviewGame(`role-weight-old-${index}`, '26.20', 'LCK Spring', 'blue-team', [1, 2], [3, 4])),
    ...Array.from({ length: 3 }, (_, index) => overviewGame(`role-weight-new-${index}`, '26.21', 'LCK Spring', 'blue-team', [1, 2], [3, 4])),
    ...Array.from({ length: 2 }, (_, index) => overviewGame(`role-weight-new-lec-${index}`, '26.21', 'LEC Spring', 'blue-team', [1, 2], [3, 4])),
    ...Array.from({ length: 20 }, (_, index) => overviewGame(`role-weight-future-${index}`, '26.23', 'LCK Spring', 'blue-team', [1, 2], [3, 4])),
    ...Array.from({ length: 12 }, (_, index) => overviewGame(`role-weight-legacy-${index}`, '14.24', 'LCK 2024', 'blue-team', [1, 2], [3, 4])),
  ];
  const rolesByPatch = { '26.20': 'TOP', '26.21': 'MID', '26.23': 'BOT', '14.24': 'SUPPORT' };
  const rolePicks = games.flatMap((game) => game.actions.filter((action) => action.type === 'pick').map((action) => ({
    gameId: game.gameId,
    teamId: action.teamId,
    championId: action.championId,
    role: action.championId === 1 ? rolesByPatch[game.patch] : action.championId === 2 ? 'TOP' : action.championId === 3 ? 'MID' : 'SUPPORT',
  })));
  const overview = buildPatchOverview(games, ['26.23', '26.22', '26.21', '26.20'], {
    patch: '26.22', league: 'LCK', rolePicks,
    championById: new Map([[1, { name: 'Flex Candidate' }]]),
  });
  const champion = overview.champions.find(({ championId }) => championId === 1);

  assert.equal(champion.primaryRole, 'Mid', 'the recent 3 MID games outweigh 4 older TOP games after patch-age weighting');
  assert.ok(champion.roleShares.MID > champion.roleShares.TOP);
  assert.deepEqual(champion.roleHistoryCounts, { TOP: 4, JUNGLE: 0, MID: 5, BOT: 0, SUPPORT: 0 },
    'projection role history includes only modern games strictly before the selected patch');
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});

test('new champion cold starts from its pre-target role average and labels the prior in its reasoning', () => {
  const games = Array.from({ length: 12 }, (_, index) => overviewGame(
    `cold-start-reference-${index}`, '26.23', 'LCK Spring', 'blue-team',
    index < 8 ? [1, 2, 3, 4, 5] : [2, 3, 4, 5, 6], [7, 8, 9, 10, 11],
  ));
  const championById = new Map([[900, { name: 'New Release', roles: ['MID'] }]]);
  const rolePicks = games.flatMap((game) => game.actions.filter((action) => action.type === 'pick').map((action) => ({
    gameId: game.gameId, teamId: action.teamId, championId: action.championId,
    role: action.championId === 1 ? 'MID' : 'TOP',
  })));
  const overview = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', championById, rolePicks, patchBalanceFeed: createPatchBalanceFeed({}),
  });
  const newChampion = overview.champions.find(({ championId }) => championId === 900);

  assert.equal(newChampion.coldStartPriorApplied, true);
  assert.equal(newChampion.coldStartPriorRole, 'Mid');
  assert.ok(newChampion.baselinePickRate + newChampion.baselineBanRate > 0);
  assert.ok(newChampion.projectedPresenceRate > 0);
  assert.match(newChampion.proImpactNote, /No recent history — prior from the Mid role average/);
  assert.ok(isValidPatchPresenceSplit(newChampion.projectedPickRate, newChampion.projectedBanRate, newChampion.projectedPresenceRate));
  assert.doesNotMatch(JSON.stringify(newChampion), /NaN|Infinity|undefined/);
});

test('one recent off-role appearance does not replace the primary role or become an emerging-flex signal', () => {
  const games = [
    ...Array.from({ length: 12 }, (_, index) => overviewGame(`role-noise-old-${index}`, '26.20', 'LCK Spring', 'blue-team', [1, 2], [3, 4])),
    overviewGame('role-noise-new', '26.21', 'LCK Spring', 'blue-team', [1, 2], [3, 4]),
  ];
  const rolePicks = games.flatMap((game) => game.actions.filter((action) => action.type === 'pick').map((action) => ({
    gameId: game.gameId,
    teamId: action.teamId,
    championId: action.championId,
    role: action.championId === 1 ? game.patch === '26.20' ? 'TOP' : 'MID' : 'SUPPORT',
  })));
  const overview = buildPatchOverview(games, ['26.22', '26.21', '26.20'], {
    patch: '26.22', league: 'LCK', rolePicks,
  });
  const champion = overview.champions.find(({ championId }) => championId === 1);

  assert.equal(champion.primaryRole, 'Top');
  assert.deepEqual(champion.emergingRoles, [], 'insufficient recent off-role evidence is not promoted to a flex candidate');
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});

test('emerging flex roles require a supported recent rise and surface only recorded patch, build, and matchup evidence', () => {
  const rolesByPatch = { '26.17': 'TOP', '26.18': 'TOP', '26.19': 'MID', '26.20': 'MID' };
  const games = Object.entries(rolesByPatch).flatMap(([patch, role]) => Array.from({ length: 10 }, (_, index) => ({
    ...overviewGame(`flex-${patch}-${index}`, patch, 'LCK Spring', 'blue-team', [1, 2], [3, 4]),
    source: 'grid',
    itemParticipants: [{ championId: 1, hasItemData: true, itemNames: ['Role-aligned item'] }],
  })));
  const rolePicks = games.flatMap((game) => game.actions.filter((action) => action.type === 'pick').map((action) => ({
    gameId: game.gameId,
    teamId: action.teamId,
    championId: action.championId,
    role: action.championId === 1 ? rolesByPatch[game.patch] : action.championId === 2 ? 'TOP' : action.championId === 3 ? 'MID' : 'SUPPORT',
  })));
  const patchBalanceFeed = createPatchBalanceFeed({
    '26.20': {
      champions: [{ championId: 1, direction: 'buff', impactScore: 0.3, coachTag: 'MID LANE CLEAR ADJUSTMENT', changeType: 'mechanic' }],
      systemShifts: [{
        direction: 'system_buff', impactScore: 0.2, coachTag: 'MID ITEM UPDATE', itemName: 'Role-aligned item',
        affectedChampionIds: [1], affectedRoles: ['MID'],
      }],
    },
  });
  const overview = buildPatchOverview(games, ['26.21', '26.20', '26.19'], {
    patch: '26.21', league: 'LCK', rolePicks, patchBalanceFeed,
    championById: new Map([
      [1, { name: 'Flex Candidate' }], [2, { name: 'Top Ally' }], [3, { name: 'Mid Opponent' }], [4, { name: 'Support' }],
    ]),
  });
  const champion = overview.champions.find(({ championId }) => championId === 1);
  const midFlex = champion.emergingRoles.find(({ role }) => role === 'Mid');

  assert.ok(midFlex, 'a strong historical-to-recent MID share increase is surfaced as an emerging role');
  assert.equal(midFlex.recentSharePercent, 100);
  assert.equal(midFlex.olderSharePercent, 0);
  assert.deepEqual(midFlex.directPatchNotes, ['26.20 · MID LANE CLEAR ADJUSTMENT']);
  assert.deepEqual(midFlex.itemBuildEvidence, [{ itemName: 'Role-aligned item', buildRatePercent: 100, gameCount: 30 }]);
  assert.equal(midFlex.sameRoleMatchupGames, 20);
  assert.equal(midFlex.sameRoleMatchupExample.opponentChampionId, 3);
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});

test('projection activation counts eligible Tier 1 target games and requires a modern same-league reference', () => {
  const reference = overviewGame('gate-reference', '26.20', 'LCK Spring', 'blue-team', [1, 2], [3, 4]);
  const targetGames = (count, patch = '26.21') => Array.from({ length: count }, (_, index) => overviewGame(
    `gate-target-${patch}-${index}`, patch, 'LCK Spring', 'blue-team', [1, 2], [3, 4],
  ));
  const tierTwoGames = Array.from({ length: 4 }, (_, index) => overviewGame(
    `gate-tier-two-${index}`, '26.21', 'HLL 2026', 'blue-team', [1, 2], [3, 4],
  ));
  const atLimit = buildPatchOverview([reference, ...targetGames(10), ...tierTwoGames], ['26.21', '26.20'], {
    patch: '26.21', league: 'LCK',
  });
  const overLimit = buildPatchOverview([reference, ...targetGames(11)], ['26.21', '26.20'], {
    patch: '26.21', league: 'LCK',
  });
  const noReference = buildPatchOverview(targetGames(0, '26.21'), ['26.21'], {
    patch: '26.21', league: 'LCK',
  });
  const pre2025Target = buildPatchOverview([
    overviewGame('gate-pre-reference', '14.23', 'LCK 2024', 'blue-team', [1, 2], [3, 4]),
    overviewGame('gate-pre-target', '14.24', 'LCK 2024', 'blue-team', [1, 2], [3, 4]),
  ], ['14.24', '14.23'], { patch: '14.24', league: 'LCK' });

  assert.equal(atLimit.patchGamesTotal, 10, 'tier2_plus games are excluded from the target-patch count');
  assert.equal(atLimit.projectionEligible, true, 'the ten-game boundary remains eligible');
  assert.equal(overLimit.patchGamesTotal, 11);
  assert.equal(overLimit.projectionEligible, false);
  assert.equal(noReference.projectionEligible, false, 'a target patch without an earlier modern reference is ineligible');
  assert.equal(pre2025Target.projectionEligible, false, 'pre-2025 target patches never activate the forecast');
});

test('legacy patch labels retain an earlier dated reference after applying the target patch cutoff', () => {
  const games = [
    ...Array.from({ length: 3 }, (_, index) => ({
      ...overviewGame(`cutoff-target-${index}`, '16.1', 'LCK Spring', 'blue-team', [1, 2], [3, 4]),
      startedAt: `2026-01-0${index + 1}T10:00:00Z`,
    })),
    {
      ...overviewGame('cutoff-reference', '15.24', 'LCK Spring', 'blue-team', [1, 2], [3, 4]),
      startedAt: '2025-12-20T10:00:00Z',
    },
  ];
  const overview = buildPatchOverview(games, ['16.1', '15.24'], { patch: '16.1' });
  assert.equal(overview.patch, '26.01');
  assert.equal(overview.previousPatch, '25.24');
  assert.deepEqual(overview.projectionReferencePatches, ['25.24']);
  assert.equal(overview.projectionEligible, true);
});

test('pre-2025 paired patches can calibrate delta sensitivity without replacing modern baseline presence', () => {
  const patchGames = (patch, year, championGames) => Array.from({ length: 10 }, (_, index) => ({
    ...overviewGame(`${patch}-${index}`, patch, 'LCK 2025', 'blue-team',
      [index < championGames ? 1 : 8, 2], [3, 4]),
    startedAt: `${year}-${String(year === 2024 ? Number(patch.split('.')[1]) - 18 : 7).padStart(2, '0')}-${String(index + 1).padStart(2, '0')}T10:00:00Z`,
    seasonYear: year,
  }));
  const games = [
    ...patchGames('14.23', 2024, 2),
    ...patchGames('14.24', 2024, 5),
    ...patchGames('25.1', 2025, 8),
  ];
  const championById = new Map([[1, { name: 'Modern Anchor', roles: ['MID'] }]]);
  const feed = createPatchBalanceFeed({
    '14.23': { champions: [] },
    '14.24': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'Q DAMAGE BUFF' }] },
    '25.1': { champions: [] },
    '25.2': { champions: [] },
  });
  const overview = buildPatchOverview(games, ['25.2', '25.1', '14.24', '14.23'], {
    patch: '25.2', league: 'LCK', championById, patchBalanceFeed: feed,
  });
  const champion = overview.champions.find(({ championId }) => championId === 1);

  assert.deepEqual(overview.projectionReferencePatches, ['25.S1.1']);
  assert.equal(overview.historicalDeltaTrainingPairs, 1, 'pre-2025 paired data is tagged as delta-only calibration');
  assert.equal(champion.baselineAnchorGames, 10);
  assert.equal(champion.lastProPresenceRate, 80, 'the 2024 20–50% rates do not overwrite the 2025+ anchor');
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});

test('Meta Movers can rank and filter role-specific pick-rate movement with canonical role resolution', () => {
  const rolePicksForPhase = (index, current) => [
    index < (current ? 2 : 8) ? 1 : 6,
    index < (current ? 7 : 2) ? 7 : 5,
    index < (current ? 8 : 2) ? 2 : 9,
    index < (current ? 8 : 3) ? 3 : 10,
    index < (current ? 6 : 2) ? 4 : 11,
  ];
  const games = [
    ...Array.from({ length: 10 }, (_, index) => overviewGame(`role-prior-${index}`, '26.23', 'LCK 2026', 'blue-team',
      rolePicksForPhase(index, false), [12, 13])),
    ...Array.from({ length: 10 }, (_, index) => overviewGame(`role-current-${index}`, '26.24', 'LCK 2026', 'blue-team',
      rolePicksForPhase(index, true), [12, 13])),
  ];
  const championById = new Map([
    [1, { name: 'Topper', roles: ['TOP'] }], [2, { name: 'Mid', roles: ['MID'] }],
    [3, { name: 'Bot', roles: ['ADC'] }], [4, { name: 'Support', roles: ['SUPPORT'] }],
    [5, { name: 'Jungler', roles: ['JUNGLE'] }], [6, { name: 'Top counter', roles: ['TOP'] }],
    [7, { name: 'Jungle riser', roles: ['JUNGLE'] }], [9, { name: 'Mid counter', roles: ['MID'] }],
    [10, { name: 'Bot counter', roles: ['BOT'] }], [11, { name: 'Support counter', roles: ['SUPPORT'] }],
    [12, { name: 'Unassigned pick', roles: [] }], [13, { name: 'Second unassigned', roles: [] }],
  ]);
  const overview = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', championById, rolePicks: rolePicksForGames(games, championById),
  });
  const risingTop = getRoleScopedPatchOverviewMovers(overview.champions, 'rising', 'TOP');
  const risingSupport = getRoleScopedPatchOverviewMovers(overview.champions, 'rising', 'SUPPORT');
  const risingJungle = getRoleScopedPatchOverviewMovers(overview.champions, 'rising', 'JUNGLE');
  const risingMid = getRoleScopedPatchOverviewMovers(overview.champions, 'rising', 'MID');
  const risingBot = getRoleScopedPatchOverviewMovers(overview.champions, 'rising', 'BOT');
  const fallingTop = getRoleScopedPatchOverviewMovers(overview.champions, 'falling', 'TOP');
  const risingAll = getRoleScopedPatchOverviewMovers(overview.champions, 'rising', 'ALL');

  assert.deepEqual(risingTop.map(({ championId }) => championId), [6]);
  assert.deepEqual(risingSupport.map(({ championId }) => championId), [4]);
  assert.deepEqual(risingJungle.map(({ championId }) => championId), [7]);
  assert.deepEqual(risingMid.map(({ championId }) => championId), [2]);
  assert.deepEqual(risingBot.map(({ championId }) => championId), [3]);
  assert.deepEqual(fallingTop.map(({ championId }) => championId), [1]);
  assert.ok(risingAll.length >= risingTop.length);
  assert.equal(overview.champions.find(({ championId }) => championId === 3).roles[0], 'Bot', 'ADC evidence normalizes to BOT');
  assert.deepEqual(overview.champions.find(({ championId }) => championId === 12).roles, [], 'champions without role evidence retain an honest unassigned state');
  assert.doesNotMatch(JSON.stringify({ overview, risingTop, risingJungle, risingMid, risingBot, risingSupport }), /NaN|Infinity|undefined/);
});

test('active picks without lane assignments inherit the most-played observed role instead of becoming unassigned', () => {
  const games = [
    overviewGame('role-evidence-prior', '26.23', 'LCK 2026', 'blue-team', [1, 2], [3, 4]),
    overviewGame('role-evidence-active', '26.24', 'LCK 2026', 'blue-team', [1, 2], [3, 4]),
  ];
  const overview = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24',
    championById: new Map([[1, { name: 'Role Evidence', roles: [] }]]),
    rolePicks: [{ gameId: 'role-evidence-prior', teamId: 'blue-team', championId: 1, role: 'MID' }],
  });
  const champion = overview.champions.find(({ championId }) => championId === 1);

  assert.deepEqual(champion.roles, ['Mid']);
  assert.ok(champion.roleShares.MID > 0);
  assert.deepEqual(champion.roleTrendPp.MID, 0);
  assert.doesNotMatch(JSON.stringify(champion), /ROLE UNASSIGNED|NaN|undefined/);
});

test('aggregates patch-wide picks, bans, pick slots, outcomes, and strength labels', () => {
  const games = [
    ...Array.from({ length: 7 }, (_, index) => game(`power-${index}`, '16.2', index < 4 ? 'blue' : 'red', [['blue', 'blue', 1], ['red', 'red', 2]])),
    ...Array.from({ length: 7 }, (_, index) => game(`staple-${index}`, '16.2', index < 3 ? 'blue' : 'red', [['blue', 'blue', 4], ['red', 'red', 5]])),
    game('ban-1', '16.2', 'blue', [['blue', 'blue', 8], ['red', 'red', 9]], [['blue', 'blue', 10]]),
  ];
  const result = buildPatchMetaByChampion(games, ['16.2'], { minimumPatchGames: 2, leagues: ['LPL', 'LCK', 'LEC'] });
  assert.equal(result.patchGamesTotal, 15);
  assert.equal(result.patchWindow, 'Patch 26.02');
  assert.deepEqual(result.leagues, ['LCK', 'LEC', 'LPL']);
  assert.equal(result.cohortLabel, '15 indexed Patch 26.02 games across LCK/LEC/LPL');
  assert.equal(result.champions[1].patchPickCount, 7);
  assert.equal(result.champions[1].patchWins, 4);
  assert.equal(result.champions[1].patchWinRate, 4 / 7);
  assert.equal(result.champions[1].patchPresenceRate, 7 / 15);
  assert.equal(result.champions[1].patchAvgPickOrder, 1);
  assert.equal(result.champions[1].patchTierLabel, 'Patch Power Pick');
  assert.equal(result.champions[4].patchTierLabel, 'Contested Staple');
  assert.equal(result.champions[5].patchTierLabel, 'Patch Power Pick');
  assert.equal(result.champions[10].patchTierLabel, 'Pocket / Comfort Pick');
  assert.equal(result.champions[10].patchBanCount, 1);
});

test('falls back across recent patches until the minimum sample is met and tolerates missing patch tags', () => {
  const games = [game('new-1', '16.2', 'blue', [['blue', 'blue', 1], ['red', 'red', 2]])]
    .concat(Array.from({ length: 3 }, (_, index) => game(`old-${index}`, '16.1', 'red', [['blue', 'blue', 4], ['red', 'red', 2]])));
  const fallback = buildPatchMetaByChampion(games, ['16.2', '16.1'], { minimumPatchGames: 4 });
  assert.equal(fallback.activePatch, '26.02');
  assert.deepEqual(fallback.patches, ['26.02', '26.01']);
  assert.equal(fallback.patchGamesTotal, 4);
  assert.equal(fallback.usedFallback, true);
  assert.match(fallback.patchWindow, /recent-patch sample/);
  assert.equal(fallback.cohortLabel, '4 indexed Patches 26.02 + 26.01 games');

  const untagged = buildPatchMetaByChampion([game('untagged', undefined, 'blue', [['blue', 'blue', 1], ['red', 'red', 2]])], [], { minimumPatchGames: 10 });
  assert.equal(untagged.patchGamesTotal, 1);
  assert.equal(untagged.patchWindow, 'All indexed games · patch tags unavailable');
  assert.equal(untagged.champions[1].patchWinRate, 1);
});

test('honors explicit current, last-two-patches, and all-indexed cohort scopes', () => {
  const scopedGame = (gameId, patch) => game(gameId, patch, 'blue', [['blue', 'blue', 1], ['red', 'red', 2]]);
  const games = [
    ...Array.from({ length: 3 }, (_, index) => scopedGame(`cur-${index}`, '16.3')),
    ...Array.from({ length: 2 }, (_, index) => scopedGame(`prev-${index}`, '16.2')),
    scopedGame('old-0', '16.1'),
  ];
  const current = buildPatchMetaByChampion(games, ['16.3', '16.2', '16.1'], { scope: 'current' });
  assert.deepEqual(current.patches, ['26.03']);
  assert.equal(current.patchGamesTotal, 3);
  assert.equal(current.cohortLabel, '3 indexed Patch 26.03 games');

  const lastTwo = buildPatchMetaByChampion(games, ['16.3', '16.2', '16.1'], { scope: 'last-two' });
  assert.deepEqual(lastTwo.patches, ['26.03', '26.02']);
  assert.equal(lastTwo.patchGamesTotal, 5);

  const all = buildPatchMetaByChampion(games, ['16.3', '16.2', '16.1'], { scope: 'all' });
  assert.deepEqual(all.patches, ['26.03', '26.02', '26.01']);
  assert.equal(all.patchGamesTotal, 6);
  assert.match(all.patchWindow, /All indexed patches \(3\)/);
});

test('does not turn missing winner metadata into losses or fabricate finite win rates', () => {
  const result = buildPatchMetaByChampion([game('missing', '16.2', undefined, [['blue', 'blue', 1], ['red', 'red', 2]])], ['16.2']);
  assert.equal(result.champions[1].patchPickCount, 1);
  assert.equal(result.champions[1].patchOutcomePicks, 0);
  assert.equal(result.champions[1].patchWinRate, null);
  assert.ok(Number.isFinite(result.champions[1].patchPresenceRate));
  assert.equal(result.champions[1].patchTierLabel, 'High Presence · WR unavailable');
});

test('Patch Overview filters by league, role, and side and computes picks-only trend with bounded rates', () => {
  const games = [
    overviewGame('current-a', '26.24', 'LCK Spring', 'blue-team', [1, 3], [2, 4], [['blue', 7]]),
    overviewGame('current-b', '26.24', 'LCK Summer', 'red-team', [3, 5], [4, 6], [['blue', 1]]),
    overviewGame('current-lec', '26.24', 'LEC Spring', 'blue-team', [8, 9], [10, 11]),
    overviewGame('prior-a', '26.23', 'LCK Spring', 'blue-team', [1, 3], [2, 4]),
    overviewGame('prior-b', '26.23', 'LCK Summer', 'red-team', [1, 5], [2, 6]),
  ];
  const championById = new Map([
    [1, { name: 'Carry', roles: ['ADC'] }], [2, { name: 'Mage', roles: ['Mid'] }],
    [3, { name: 'Topper', roles: ['Top'] }], [4, { name: 'Support', roles: ['Support'] }],
    [5, { name: 'Bruiser', roles: ['Top'] }], [6, { name: 'Jungler', roles: ['Jungle'] }],
    [7, { name: 'Banned', roles: ['ADC'] }],
  ]);
  const rolePicks = rolePicksForGames(games, championById);
  const overview = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '16.24', league: 'LCK', role: 'BOT', side: 'blue', sort: 'presence', championById, rolePicks,
  });

  assert.equal(overview.patch, '26.24');
  assert.equal(overview.previousPatch, '26.23');
  assert.equal(overview.patchGamesTotal, 2);
  assert.equal(overview.blueWinRate, 50);
  assert.equal(overview.redWinRate, 50);
  const carry = overview.champions.find((entry) => entry.championId === 1);
  assert.deepEqual(carry.roles, ['Bot'], 'ADC catalog roles normalize to BOT');
  assert.equal(carry.patchPickCount, 1);
  assert.equal(carry.patchBanCount, 1);
  assert.equal(carry.patchPickRate, 50);
  assert.equal(carry.patchBanRate, 50);
  assert.equal(carry.patchPresenceRate, 100);
  assert.equal(carry.patchGamesCount, 2);
  assert.equal(carry.patchTrendPp, -50, 'patch trend uses picks per game and excludes the additional ban');
  assert.equal(carry.patchPresenceTrendPp, -50, 'Meta Movers keep picks-only percentage-point deltas');
  assert.equal(carry.patchWinRate, 100);
  assert.equal(carry.hasTrend, true);
  assert.equal(overview.risers.some((entry) => entry.championId === 7), false, 'ban-only appearances do not create picks-only Meta Movers');
  assert.deepEqual(listPatchOverviewLeagues(games), ['LCK', 'LEC']);
  assert.deepEqual(listPatchOverviewPatches(games, ['26.24', '26.23'], '26.22'), ['26.24', '26.23', '26.22']);

  const roleSlice = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', league: 'LCK', role: 'BOT', side: 'all', championById, rolePicks,
  });
  assert.deepEqual(roleSlice.champions.map((entry) => entry.championId), [1, 7]);
  assert.equal(roleSlice.champions.find((entry) => entry.championId === 1).patchPickCount, 1);
  assert.equal(roleSlice.champions.find((entry) => entry.championId === 1).patchBanCount, 1);
  const gamesSorted = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', league: 'LCK', sort: 'games', championById,
  });
  assert.equal(gamesSorted.champions[0].championId, 1, 'Games sorting orders champions by unique pick-or-ban appearances');
  const roleSorted = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', league: 'LCK', sort: 'role-asc', championById, rolePicks,
  });
  assert.deepEqual(roleSorted.champions.map((entry) => entry.roles[0]), ['Top', 'Top', 'Jungle', 'Mid', 'Bot', 'Bot', 'Support']);
  const flexibleChampionById = new Map([...championById].map(([championId, champion]) => [
    championId,
    championId === 2 ? { ...champion, roles: ['Mid', 'Top'] } : champion,
  ]));
  const flexibleRoleSorted = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', league: 'LCK', sort: 'role-asc', championById: flexibleChampionById, rolePicks,
  });
  assert.deepEqual(flexibleRoleSorted.champions.slice(0, 3).map((entry) => entry.championId), [3, 5, 6], 'role sorting uses played roles only, so the unplayed catalog Top lane cannot move champion 2 ahead of Jungle picks');
  const reverseRoleSorted = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', league: 'LCK', sort: 'role-desc', championById, rolePicks,
  });
  assert.deepEqual(reverseRoleSorted.champions.map((entry) => entry.roles[0]), ['Support', 'Bot', 'Bot', 'Mid', 'Jungle', 'Top', 'Top']);
});

test('Patch Overview counts, cohorts, and previous-patch transitions use Tier 1 games only', () => {
  const games = [
    overviewGame('tier-one-current', '26.24', 'LCK Spring 2026', 'blue-team', [1, 2], [3, 4]),
    overviewGame('tier-two-current', '26.24', 'HLL 2026', 'blue-team', [5, 6], [7, 8]),
    overviewGame('unknown-current', '26.24', 'Regional Invitational', 'blue-team', [9, 10], [11, 12]),
    overviewGame('tier-two-previous', '26.23', 'HLL 2026', 'blue-team', [5, 6], [7, 8]),
  ];
  const overview = buildPatchOverview(games, ['26.24', '26.23'], { patch: '26.24' });

  assert.equal(overview.patchGamesTotal, 1, 'Tier 2+ does not inflate selected patch game counts');
  assert.equal(overview.previousPatch, undefined, 'Tier 2+ cannot create a prior-patch transition');
  assert.deepEqual(listPatchOverviewLeagues(games), ['LCK'], 'Tier 2+ leagues are not offered as Patch Overview cohorts');
  assert.deepEqual(countPatchOverviewGamesByPatch(games), { '26.24': 1 }, 'tier-two-only historical patches do not contribute game counts');
});

test('Patch Overview uses played roles in the active slice and prior roles only for champions without active picks', () => {
  const games = [
    overviewGame('prior', '26.23', 'LCK Spring', 'blue-team', [1, 5], [2, 3]),
    overviewGame('current', '26.24', 'LCK Spring', 'blue-team', [1, 2], [3, 4], [['blue', 5]]),
  ];
  const rolePicks = [
    { gameId: 'prior', teamId: 'blue-team', championId: 1, role: 'MID' },
    { gameId: 'prior', teamId: 'blue-team', championId: 5, role: 'SUPPORT' },
    { gameId: 'prior', teamId: 'red-team', championId: 2, role: 'SUPPORT' },
    { gameId: 'prior', teamId: 'red-team', championId: 3, role: 'MID' },
    { gameId: 'current', teamId: 'blue-team', championId: 1, role: 'ADC' },
    { gameId: 'current', teamId: 'blue-team', championId: 2, role: 'TOP' },
    { gameId: 'current', teamId: 'red-team', championId: 3, role: 'JUNGLE' },
    { gameId: 'current', teamId: 'red-team', championId: 4, role: 'BOT' },
  ];
  const championById = new Map([
    [1, { name: 'Lucian', roles: ['Bot', 'Mid'] }],
    [2, { name: 'Pantheon', roles: ['Top', 'Support'] }],
    [3, { name: 'Flex Jungler', roles: ['Mid', 'Jungle'] }],
    [4, { name: 'Support Carry', roles: ['Bot', 'Support'] }],
    [5, { name: 'Ban Only', roles: ['Mid'] }],
  ]);
  const options = { patch: '26.24', league: 'LCK', championById, rolePicks };
  const overview = buildPatchOverview(games, ['26.24', '26.23'], options);
  assert.deepEqual(overview.champions.find((entry) => entry.championId === 1).roles, ['Bot'], 'Lucian only shows BOT, where he was played in the active slice');
  assert.deepEqual(overview.champions.find((entry) => entry.championId === 2).roles, ['Top'], 'Pantheon only shows TOP, where he was played in the active slice');
  assert.deepEqual(overview.champions.find((entry) => entry.championId === 5).roles, ['Support'], 'ban-only rows fall back to prior observed roles before catalog roles');

  const midSlice = buildPatchOverview(games, ['26.24', '26.23'], { ...options, role: 'MID' });
  assert.equal(midSlice.champions.some((entry) => entry.championId === 1), false, 'catalog MID does not qualify Lucian when the active pick was BOT');
  assert.equal(midSlice.champions.some((entry) => entry.championId === 3), false, 'catalog MID does not qualify a champion played only JUNGLE');
  const supportSlice = buildPatchOverview(games, ['26.24', '26.23'], { ...options, role: 'SUPPORT' });
  assert.equal(supportSlice.champions.some((entry) => entry.championId === 5), true, 'ban-only champions can match their prior observed role');

  const zeroGame = buildPatchOverview(games, ['26.24', '26.23'], { ...options, patch: '26.25', sort: 'role-asc' });
  assert.deepEqual(zeroGame.champions.find((entry) => entry.championId === 1).roles, ['Bot'], '0G rows use the last observed pro role rather than every catalog role');
  assert.deepEqual(zeroGame.champions.find((entry) => entry.championId === 2).roles, ['Top']);
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});

test('zero-game patches suppress trend deltas and count all known normalized patch games for selector labels', () => {
  const prior = overviewGame('prior', '26.23', 'LCK Spring', 'blue-team', [1, 3], [2, 4]);
  const emptyPatch = buildPatchOverview([prior], ['26.23'], {
    patch: '26.24', championById: new Map([[1, { name: 'Carry', roles: ['ADC'] }]]),
    patchBalanceFeed: { '26.24': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'Q BUFF' }] } },
  });
  assert.equal(emptyPatch.patchGamesTotal, 0);
  assert.equal(emptyPatch.champions[0].patchTrendPp, null);
  assert.equal(emptyPatch.champions[0].patchPresenceTrendPp, null);
  assert.equal(emptyPatch.champions[0].hasTrend, false);
  assert.deepEqual(emptyPatch.risers, []);
  assert.deepEqual(emptyPatch.fallers, []);

  const gameCounts = countPatchOverviewGamesByPatch([prior, { ...prior, gameId: 'data-dragon-equivalent', patch: '16.23.1' }]);
  assert.deepEqual(gameCounts, { '26.23': 2 });
  assert.equal(formatPatchOptionLabel('16.24.1', gameCounts), '26.24 · 0G · NO PRO GAMES');
  assert.equal(formatPatchOptionLabel('26.23', gameCounts), '26.23 · 2G');
});

test('zero-game champion projections combine the prior pro baseline, patch gap, alpha fallback, and role sorting', () => {
  const games = [
    overviewGame('prior-a', '26.20', 'LCK Spring', 'blue-team', [1, 2], [3, 4]),
    overviewGame('prior-b', '26.20', 'LCK Spring', 'red-team', [5, 6], [4, 7]),
  ];
  const championById = new Map([
    [1, { name: 'Aster', roles: ['ADC'] }],
    [2, { name: 'Topaz', roles: ['Top'] }],
    [3, { name: 'Morrow', roles: ['Support'] }],
    [4, { name: 'Beryl', roles: ['Mid'] }],
  ]);
  const feed = createPatchBalanceFeed({
    '26.21': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q CD BUFF' }] },
    '26.22': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'W DMG BUFF' }] },
    '26.23': { champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'E RANGE BUFF' }] },
    '26.24': { champions: [{ championId: 3, direction: 'nerf', impactScore: -1, coachTag: 'BASE STAT NERF' }] },
  });
  const overview = buildPatchOverview(games, ['26.20'], {
    patch: '16.24.1', championById, patchBalanceFeed: feed, sort: 'expected-impact',
  });
  const aster = overview.champions.find((entry) => entry.championId === 1);
  const morrow = overview.champions.find((entry) => entry.championId === 3);
  assert.equal(overview.patchGamesTotal, 0);
  assert.equal(aster.lastProPresenceRate, 50);
  assert.ok(aster.expectedProImpactScore > 95 && aster.expectedProImpactScore <= 100);
  assert.ok(aster.estimatedPresenceShiftPp > 14 && aster.estimatedPresenceShiftPp <= 15, 'three accumulated buffs stay within the +15pp cap');
  assert.ok(aster.projectedPresenceRate > 64 && aster.projectedPresenceRate <= 65);
  assert.match(aster.proImpactNote, /presence to rise by 15\.0 pp/i, 'decayed cumulative buffs saturate at the +15pp cap');
  assert.equal(morrow.lastProPresenceRate, 50);
  assert.ok(morrow.estimatedPresenceShiftPp > -15 && morrow.estimatedPresenceShiftPp < -10, 'the fallback nerf is amplified by softmax competition against unnerfed support rivals');
  assert.ok(morrow.projectedPresenceRate > 39 && morrow.projectedPresenceRate < 40);
  assert.ok(morrow.expectedProImpactScore > 70 && morrow.expectedProImpactScore <= 100);
  assert.match(morrow.proImpactNote, /presence to fall by 11\.0 pp/i);
  assert.deepEqual(overview.champions.slice(0, 3).map((entry) => entry.championName), ['Aster', 'Morrow', 'Champion 5']);
  const lastProSorted = buildPatchOverview(games, ['26.20'], {
    patch: '26.24', championById, patchBalanceFeed: feed, sort: 'last-pro-presence',
  });
  assert.equal(lastProSorted.champions[0].championName, 'Beryl');
  const nameSorted = buildPatchOverview(games, ['26.20'], {
    patch: '26.24', championById, patchBalanceFeed: feed, sort: 'name-asc',
  });
  assert.deepEqual(nameSorted.champions.map((entry) => entry.championName), ['Aster', 'Beryl', 'Champion 5', 'Champion 6', 'Champion 7', 'Morrow', 'Topaz']);
  const byRole = buildPatchOverview(games, ['26.20'], {
    patch: '26.24', championById, patchBalanceFeed: feed, sort: 'role-asc',
  });
  assert.deepEqual(byRole.champions.slice(0, 4).map((entry) => entry.roles[0]), ['Top', 'Mid', 'Bot', 'Support']);
  assert.equal(byRole.champions.find((entry) => entry.championId === 1).roles[0], 'Bot', 'ADC normalizes to BOT');
  assert.ok(byRole.champions.every((entry) => entry.patchGamesCount === 0 && entry.patchTrendPp === null && entry.patchWinRate === 0));
  assert.doesNotMatch(JSON.stringify(byRole), /NaN|Infinity|undefined/);
  for (const entry of byRole.champions) {
    assert.ok(entry.lastProPresenceRate >= 0 && entry.lastProPresenceRate <= 100);
    assert.ok(entry.projectedPresenceRate >= 0 && entry.projectedPresenceRate <= 100);
    assert.ok(entry.expectedProImpactScore >= 0 && entry.expectedProImpactScore <= 100);
    assert.ok(entry.estimatedPresenceShiftPp >= -15 && entry.estimatedPresenceShiftPp <= 15);
  }
});

test('zero-game role projections use smoothed per-role likelihoods and keep observed flex roles selectable', () => {
  const games = Array.from({ length: 5 }, (_, index) => overviewGame(
    `role-share-${index}`, '26.23', 'LCK Spring', 'blue-team', index < 4 ? [1, 10] : [10, 12], index < 4 ? [2, 11] : [11, 13],
  ));
  const rolePicks = games.flatMap((entry, index) => index < 4 ? [
    { gameId: entry.gameId, teamId: 'blue-team', championId: 1, role: index < 2 ? 'MID' : index === 2 ? 'TOP' : 'BOT' },
    { gameId: entry.gameId, teamId: 'red-team', championId: 2, role: 'ADC' },
  ] : []);
  const championById = new Map([
    [1, { name: 'Aster Flex', roles: ['MID', 'TOP', 'BOT'] }],
    [2, { name: 'Beryl Bot', roles: ['BOT'] }],
  ]);
  const patchBalanceFeed = createPatchBalanceFeed({
    '26.24': { champions: [1, 2].map((championId) => ({ championId, direction: 'buff', impactScore: 1, coachTag: 'PATCH BUFF' })) },
  });
  const overview = buildPatchOverview(games, ['26.23'], {
    patch: '26.24', role: 'BOT', championById, rolePicks, patchBalanceFeed,
  });
  const flex = overview.champions.find((entry) => entry.championId === 1);
  const botStaple = overview.champions.find((entry) => entry.championId === 2);

  assert.ok(flex, 'a historically played low-share BOT role remains eligible');
  assert.ok(botStaple);
  assert.ok(flex.roleShares.BOT > 0 && flex.roleShares.BOT < flex.roleShares.MID);
  assert.ok(flex.roleShares.BOT < botStaple.roleShares.BOT, 'the BOT staple has higher posterior lane likelihood');
  assert.ok(flex.projectedPresenceRate < botStaple.projectedPresenceRate, 'role-filtered projected presence is weighted by lane likelihood');
  assert.ok(flex.estimatedPresenceShiftPp < botStaple.estimatedPresenceShiftPp, 'the same patch buff is weighted by each champion’s BOT share');
  assert.ok(flex.projectionCauses[0].estimatedShiftPp < botStaple.projectionCauses[0].estimatedShiftPp);
  const impactRanked = sortPatchOverviewProjections(overview.champions, 'expected-impact');
  assert.ok(impactRanked.indexOf(botStaple) < impactRanked.indexOf(flex), 'the role-specific projection ranking puts the BOT staple first when impact ties');
  for (const entry of [flex, botStaple]) {
    assert.ok(Object.values(entry.roleShares).every((share) => Number.isFinite(share) && share >= 0 && share <= 1));
    assert.ok(Math.abs(Object.values(entry.roleShares).reduce((sum, share) => sum + share, 0) - 1) < 1e-9);
    assert.ok(entry.projectedPresenceRate >= 0 && entry.projectedPresenceRate <= 100);
  }
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});

test('patch game counts deduplicate by canonical identity without collapsing id-less games', () => {
  const base = overviewGame('count-a', '26.24', 'LCK Spring', 'blue-team', [1, 2], [3, 4]);
  const duplicate = { ...base };
  const idlessGame2 = { ...overviewGame('count-b', '26.24', 'LCK Spring', 'blue-team', [1, 2], [3, 4]), gameId: '', gameNumber: 2, seriesId: 'series-count' };
  const idlessGame2Duplicate = { ...idlessGame2 };
  const counts = countPatchOverviewGamesByPatch([base, duplicate, idlessGame2, idlessGame2Duplicate]);
  assert.equal(counts['26.24'], 2, 'duplicate ids count once while distinct id-less games both count');
});

test('zero-game projections clamp cumulative changes and retain patch-level balance causes', () => {
  const games = [
    overviewGame('prior-a', '26.20', 'LCK Spring', 'blue-team', [1, 2], [3, 4]),
    overviewGame('prior-b', '26.20', 'LCK Spring', 'blue-team', [5, 6], [3, 4]),
  ];
  const championById = new Map([
    [1, { name: 'Stacked', roles: ['Jungle'] }],
    [2, { name: 'Quiet', roles: ['MID'] }],
  ]);
  const feed = createPatchBalanceFeed(Object.fromEntries(['26.21', '26.22', '26.23', '26.24'].map((patch) => [patch, {
    champions: [{ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'STACKED BUFF' }],
  }])));
  const overview = buildPatchOverview(games, ['26.20'], {
    patch: '26.24', championById, patchBalanceFeed: feed, sort: 'last-pro-presence',
  });
  const stacked = overview.champions.find((entry) => entry.championId === 1);
  assert.ok(stacked.estimatedPresenceShiftPp > 14 && stacked.estimatedPresenceShiftPp <= 15);
  const quiet = overview.champions.find((entry) => entry.championId === 2);
  assert.equal(quiet.lastProPresenceRate, 50);
  assert.equal(quiet.estimatedPresenceShiftPp, 0);
  assert.match(quiet.proImpactNote, /No direct patch changes or major matchup\/system drivers are linked to this estimate/i);
  assert.deepEqual(overview.champions.find((entry) => entry.championId === 1).projectionCauses.map(({ patch, coachTag }) => ({ patch, coachTag })), [
    { patch: '26.21', coachTag: 'STACKED BUFF' },
    { patch: '26.22', coachTag: 'STACKED BUFF' },
    { patch: '26.23', coachTag: 'STACKED BUFF' },
    { patch: '26.24', coachTag: 'STACKED BUFF' },
  ]);
});

test('Patch Overview returns at most ten movers with descending-first role and projected-presence sorting', () => {
  const championById = new Map(Array.from({ length: 60 }, (_, index) => {
    const championId = index + 1;
    const role = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'][index % 5];
    return [championId, { name: `Champion ${championId}`, roles: [role] }];
  }));
  const previous = Array.from({ length: 3 }, (_, index) => overviewGame(
    `mover-prior-${index}`, '26.23', 'LCK Spring', undefined,
    Array.from({ length: 5 }, (_, slot) => 31 + index * 5 + slot),
    Array.from({ length: 5 }, (_, slot) => 46 + index * 5 + slot),
  ));
  const current = Array.from({ length: 3 }, (_, index) => overviewGame(
    `mover-current-${index}`, '26.24', 'LCK Spring', undefined,
    Array.from({ length: 5 }, (_, slot) => 1 + index * 5 + slot),
    Array.from({ length: 5 }, (_, slot) => 16 + index * 5 + slot),
  ));
  const games = [...previous, ...current];
  const feed = createPatchBalanceFeed({ '26.24': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'Q DAMAGE BUFF' }] } });
  const overview = buildPatchOverview(games, ['26.24', '26.23'], {
    patch: '26.24', championById, patchBalanceFeed: feed, rolePicks: rolePicksForGames(games, championById),
  });

  assert.equal(overview.risers.length, 10, 'rising movers are capped at ten entries');
  assert.equal(overview.fallers.length, 10, 'falling movers are capped at ten entries');
  assert.ok(overview.risers.every((entry) => entry.projectedPresenceRate >= 0 && entry.projectedPresenceRate <= 100));
  const roleDescending = sortPatchOverviewMovers(overview.risers, 'role-desc');
  const roleAscending = sortPatchOverviewMovers(overview.risers, 'role-asc');
  assert.equal(roleDescending[0].roles[0], 'Support', 'descending role order starts at SUPPORT');
  assert.equal(roleAscending[0].roles[0], 'Top', 'ascending role order starts at TOP');
  assert.deepEqual(sortPatchOverviewMovers(overview.risers, 'magnitude'), overview.risers, 'default order retains delta magnitude order');
  const presenceRows = overview.risers.map((entry, index) => ({ ...entry, projectedPresenceRate: index }));
  assert.equal(sortPatchOverviewMovers(presenceRows, 'projected-presence-desc')[0].projectedPresenceRate, 9);
  assert.equal(sortPatchOverviewMovers(presenceRows, 'projected-presence-asc')[0].projectedPresenceRate, 0);
  assert.equal(togglePatchOverviewMoverSort('magnitude', 'role'), 'role-desc', 'first Champion / Role header click starts descending');
  assert.equal(togglePatchOverviewMoverSort('role-desc', 'role'), 'role-asc', 'repeating the active Role header toggles ascending');
  assert.equal(togglePatchOverviewMoverSort('role-asc', 'role'), 'role-desc');
  assert.equal(togglePatchOverviewMoverSort('projected-presence-desc', 'role'), 'role-desc', 'selecting Role after another column starts descending');
  assert.equal(togglePatchOverviewMoverSort('magnitude', 'projected-presence'), 'projected-presence-desc', 'first projected-presence header click starts descending');
  assert.equal(togglePatchOverviewMoverSort('projected-presence-desc', 'projected-presence'), 'projected-presence-asc', 'repeating projected presence toggles ascending');
  assert.equal(togglePatchOverviewMoverSort('projected-presence-asc', 'projected-presence'), 'projected-presence-desc');

  assert.equal(togglePatchOverviewSort('presence', 'presence', false), 'presence', 'the first click on the default column remains descending');
  assert.equal(togglePatchOverviewSort('ban', 'presence', false), 'presence', 'a newly selected column starts descending');
  assert.equal(togglePatchOverviewSort('presence', 'presence'), 'presence-asc', 'repeating the active column toggles ascending');
  assert.equal(togglePatchOverviewSort('games-asc', 'role', false), 'role-desc', 'Role starts descending on its first selection');
  assert.equal(togglePatchOverviewSort('role-desc', 'role'), 'role-asc');
  assert.equal(togglePatchOverviewSort('role-asc', 'role'), 'role-desc');
  assert.equal(togglePatchOverviewSort('actions', 'actions'), 'actions-asc', 'Picks / Bans supports the same direction toggle');
});

test('zero-game projection table sorts by clickable columns descending first and toggles direction', () => {
  const entries = [
    { championId: 1, championName: 'Alpha', lastProPresenceRate: 42, estimatedPresenceShiftPp: -2, projectedPresenceRate: 40 },
    { championId: 2, championName: 'Zulu', lastProPresenceRate: 15, estimatedPresenceShiftPp: 4, projectedPresenceRate: 19 },
    { championId: 3, championName: 'Morrow', lastProPresenceRate: 75, estimatedPresenceShiftPp: 1, projectedPresenceRate: 76 },
  ];

  assert.equal(togglePatchOverviewProjectionSort('expected-impact', 'expected-impact', false), 'expected-impact', 'the initial estimated-impact column is descending');
  assert.equal(togglePatchOverviewProjectionSort('expected-impact', 'expected-impact'), 'expected-impact-asc', 'clicking the active column again toggles ascending');
  assert.equal(togglePatchOverviewProjectionSort('expected-impact-asc', 'expected-impact'), 'expected-impact', 'a third click returns to descending');
  assert.equal(togglePatchOverviewProjectionSort('expected-impact', 'champion'), 'champion', 'selecting another column starts descending');
  assert.equal(togglePatchOverviewProjectionSort('champion', 'champion'), 'champion-asc');
  assert.deepEqual(sortPatchOverviewProjections(entries, 'expected-impact').map(({ championName }) => championName), ['Zulu', 'Morrow', 'Alpha']);
  assert.deepEqual(sortPatchOverviewProjections(entries, 'expected-impact-asc').map(({ championName }) => championName), ['Alpha', 'Morrow', 'Zulu']);
  assert.deepEqual(sortPatchOverviewProjections(entries, 'champion').map(({ championName }) => championName), ['Zulu', 'Morrow', 'Alpha']);
  assert.deepEqual(sortPatchOverviewProjections(entries, 'champion-asc').map(({ championName }) => championName), ['Alpha', 'Morrow', 'Zulu']);
  assert.deepEqual(sortPatchOverviewProjections(entries, 'last-pro-presence').map(({ championName }) => championName), ['Morrow', 'Alpha', 'Zulu']);
  assert.deepEqual(sortPatchOverviewProjections(entries, 'projected-presence').map(({ championName }) => championName), ['Morrow', 'Alpha', 'Zulu']);
});

test('Patch Overview respects five team-pick slots and handles zero-game balance slices without invalid values', () => {
  const tooManyPicks = overviewGame('slots', '26.24', 'LCK Spring', 'blue-team', [1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]);
  const onePickEach = overviewGame('partial', '26.24', 'LCK Spring', 'blue-team', [13], [14]);
  const feed = {
    '26.24': {
      champions: [{ championId: 1, direction: 'buff', impactScore: 0.6, coachTag: 'Q CD BUFF' }],
      systemShifts: [{ direction: 'system_buff', impactScore: 0.4, coachTag: 'ITEM SYSTEM BUFF' }],
    },
  };
  const overview = buildPatchOverview([tooManyPicks, onePickEach], ['26.24'], {
    patch: '26.24', championById: new Map([[1, { name: 'Carry', roles: ['Bot'] }]]), patchBalanceFeed: feed,
  });
  assert.equal(overview.patchGamesTotal, 1, 'drafts without at least two picks per team do not enter the meta denominator');
  assert.ok(!overview.champions.some((entry) => entry.championId === 6 || entry.championId === 12), 'only five picks per team are included');
  assert.equal(overview.balanceChanges[0].coachTag, 'Q CD BUFF');
  assert.equal(overview.systemShifts[0].coachTag, 'ITEM SYSTEM BUFF');

  const empty = buildPatchOverview([], [], {
    patch: '26.24', championById: new Map([[1, { name: 'Carry', roles: ['ADC'] }]]), patchBalanceFeed: feed,
  });
  assert.equal(empty.patchGamesTotal, 0);
  assert.equal(empty.champions[0].patchPickRate, 0);
  assert.equal(empty.champions[0].patchWinRate, 0);
  assert.equal(empty.champions[0].hasTrend, false);
  for (const value of JSON.stringify(empty).matchAll(/"(?:patchPickRate|patchBanRate|patchPresenceRate|patchWinRate|blueWinRate|redWinRate)":([\d.]+)/g)) {
    assert.ok(Number(value[1]) >= 0 && Number(value[1]) <= 100);
  }
  assert.doesNotMatch(JSON.stringify(empty), /NaN|Infinity|undefined/);
});

test('builds directional overall and explicitly-role-matched matchup evidence from indexed games', () => {
  const games = [
    game('g1', '16.2', 'blue-team', [['blue', 'blue-team', 1], ['blue', 'blue-team', 3], ['red', 'red-team', 2], ['red', 'red-team', 4]]),
    game('g2', '16.1', 'red-team', [['blue', 'blue-team', 1], ['blue', 'blue-team', 3], ['red', 'red-team', 2], ['red', 'red-team', 4]]),
  ];
  const rolePicks = games.flatMap((entry) => [
    { gameId: entry.gameId, teamId: 'blue-team', championId: 1, role: 'Top' },
    { gameId: entry.gameId, teamId: 'red-team', championId: 2, role: 'TOP' },
  ]);
  const matrix = buildPatchMatchupMatrix(games, rolePicks);
  assert.deepEqual(matrix.overall['1:2'], {
    championId: 1, opponentChampionId: 2, gamesAgainst: 2, outcomeGames: 2,
    championWins: 1, opponentWins: 1, championWinRate: 0.5, opponentWinRate: 0.5,
  });
  assert.equal(matrix.sameRole['Top:1:2'].gamesAgainst, 2);
  assert.equal(matrix.sameRole['Top:1:2'].championWins, 1);
  assert.equal(matrix.sameRole['Top:2:1'].championWins, 1);
  const noRoleEvidence = buildPatchMatchupMatrix(games);
  assert.equal(Object.keys(noRoleEvidence.sameRole).length, 0);

  const collidedRoles = buildPatchMatchupMatrix(games, [
    ...rolePicks,
    { gameId: 'g1', teamId: 'blue-team', championId: 3, role: 'Top' },
  ]);
  assert.equal(collidedRoles.sameRole['Top:1:2'].gamesAgainst, 1, 'the ambiguous game is excluded while the unique game remains');
});

test('a nerfed frequent counter creates a bounded positive projected matchup ripple', () => {
  const roleByChampion = new Map([
    [1, 'Top'], [2, 'Top'], [3, 'Jungle'], [4, 'Mid'], [5, 'Bot'], [6, 'Support'],
    [7, 'Jungle'], [8, 'Mid'], [9, 'Bot'], [10, 'Support'], [12, 'Top'],
  ]);
  const games = Array.from({ length: 40 }, (_, index) => overviewGame(
    `counter-${index}`, '26.23', 'LCK Spring', 'red-team',
    [index < 10 ? 2 : 12, 3, 4, 5, 6], [1, 7, 8, 9, 10],
  ));
  const rolePicks = games.flatMap((entry) => entry.actions
    .filter((action) => action.type === 'pick')
    .map((action) => ({ gameId: entry.gameId, teamId: action.teamId, championId: action.championId, role: roleByChampion.get(action.championId) }))
    .filter((pick) => pick.role));
  const directImpact = new Map([[1, -7]]);
  const ripple = projectPatchMatchupRipples(games, rolePicks, directImpact).get(2);

  assert.ok(ripple, 'same-role loss history links the countered champion to the directly nerfed champion');
  assert.equal(ripple.sourceChampionId, 1);
  assert.equal(ripple.gamesAgainst, 10);
  assert.ok(ripple.matchupEdgePp < 0, 'the countered champion has a negative normalized matchup edge');
  assert.ok(ripple.deltaPp > 0 && ripple.deltaPp <= 3, 'indirect positive shift is secondary and within the ±3pp ripple cap');
  assert.equal(ripple.sourceProUsageRate, 1);

  const feed = createPatchBalanceFeed({
    '26.24': { champions: [{ championId: 1, direction: 'nerf', impactScore: -1, coachTag: 'COUNTER NERF' }] },
  });
  const championById = new Map([...roleByChampion].map(([championId, role]) => [championId, { name: championId === 1 ? 'Counter' : championId === 2 ? 'Countered' : `Champion ${championId}`, roles: [role] }]));
  const overview = buildPatchOverview(games, ['26.23'], {
    patch: '26.24', championById, patchBalanceFeed: feed, rolePicks,
  });
  const projected = overview.champions.find((entry) => entry.championId === 2);
  assert.ok(projected.matchupRipplePp > 0 && projected.estimatedPresenceShiftPp > 0);
  assert.ok(projected.estimatedPresenceShiftPp <= 15 && projected.projectedPresenceRate <= 100, 'softmax share gains from the nerfed rival stay within the global ±15pp bound');
  assert.equal(projected.patchTrendPp, null, 'the 0G observed trend remains unavailable');
  assert.equal(projected.patchWinRate, 0, 'the 0G observed win rate remains distinct from the projection');
  assert.match(projected.proImpactNote, /Reduced Top-lane pressure from Counter is estimated at \+[\d.]+ pp/);
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});

test('a buff to a primary historical duo partner adds a damped positive synergy projection', () => {
  const roleByChampion = new Map([[1, 'BOT'], [2, 'SUPPORT'], [3, 'TOP'], [4, 'MID'], [5, 'JUNGLE'], [6, 'BOT'], [7, 'SUPPORT'], [8, 'BOT']]);
  const games = Array.from({ length: 20 }, (_, index) => ({
    ...overviewGame(
      `duo-${index}`, '26.23', 'LCK Spring', index % 2 ? 'blue-team' : 'red-team',
      [index < 12 ? 1 : 8, 2, 3], [4, 5, 6, 7],
    ),
    seriesId: `duo-series-${Math.floor(index / 5)}`,
    gameNumber: (index % 5) + 1,
  }));
  const rolePicks = games.flatMap((entry) => entry.actions
    .filter((action) => action.type === 'pick')
    .map((action) => ({ gameId: entry.gameId, teamId: action.teamId, championId: action.championId, role: roleByChampion.get(action.championId) }))
    .filter((pick) => pick.role));
  const seriesEvidence = buildRolePoolSeriesEvidence(games, rolePicks).get(1);
  assert.equal(seriesEvidence.rolePickGames.Bot, 12);
  assert.equal(seriesEvidence.roleSeriesDepth.Bot, 2.75, 'series depth reflects repeated games, not just distinct series count');

  const directBuffs = new Set([2]);
  const directImpact = new Map([[2, 7]]);
  const ripple = projectPatchSynergyRipples(games, rolePicks, directImpact, directBuffs).get(1);
  assert.ok(ripple && ripple.deltaPp > 0 && ripple.deltaPp <= 2);
  assert.equal(ripple.sourceChampionId, 2);
  assert.equal(ripple.role, 'Bot');
  assert.ok(ripple.pairedGames >= 10 && ripple.pairWinRate >= 0 && ripple.pairWinRate <= 1);

  const feed = createPatchBalanceFeed({
    '26.24': { champions: [{ championId: 2, direction: 'buff', impactScore: 1, coachTag: 'SUPPORT BUFF' }] },
  });
  const championById = new Map([...roleByChampion].map(([championId, role]) => [championId, {
    name: championId === 1 ? 'Bot Pick' : championId === 2 ? 'Support Partner' : `Champion ${championId}`,
    roles: [role],
  }]));
  const overview = buildPatchOverview(games, ['26.23'], { patch: '26.24', championById, patchBalanceFeed: feed, rolePicks });
  const projected = overview.champions.find((entry) => entry.championId === 1);
  assert.ok(projected.synergyRipplePp > 0);
  assert.ok(projected.estimatedPresenceShiftPp > 0 && projected.estimatedPresenceShiftPp <= 15);
  assert.match(projected.proImpactNote, /buff to frequent Bot-lane duo partner Support Partner adds an estimated \+[\d.]+ pp synergy lift/);
  assert.ok(['High', 'Medium', 'Low'].includes(projected.projectionConfidence));
  assert.equal(overview.projectionBacktest.confidenceTier, 'Low', 'insufficient paired-patch history is explicitly low confidence');
  assert.doesNotMatch(JSON.stringify(overview), /NaN|Infinity|undefined/);
});

test('Fearless role-pool depth ignores games without exact pick order', () => {
  const games = [
    { ...overviewGame('depth-exact', '26.23', 'LCK Spring', 'blue-team', [1, 2], [3, 4]), gameNumber: 1 },
    { ...overviewGame('depth-inexact', '26.23', 'LCK Spring', 'blue-team', [1, 2], [3, 4]), gameNumber: 5, hasExactPickOrder: false },
  ];
  const championById = new Map([[1, { roles: ['Top'] }]]);
  const rolePicks = rolePicksForGames(games, championById);
  const evidence = buildRolePoolSeriesEvidence(games, rolePicks).get(1);

  assert.equal(evidence.rolePickGames.Top, 2, 'inexact drafts remain usable as ordinary role-history evidence');
  assert.equal(evidence.roleSeriesDepth.Top, 1, 'hasExactPickOrder:false cannot imply a deeper Fearless slot');
});