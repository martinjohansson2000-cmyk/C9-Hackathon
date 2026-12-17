import assert from 'node:assert/strict';
import test from 'node:test';
import { getDraftSequence } from './draftCore.ts';
import { buildDraftApproachSampleLadder, buildTeamPoolSynergyIndex, buildTeamScoutingBrief, catalogueScoutingPicks, filterTrendEntriesByRole, isExactPickOrderGame, laneGamesInSliceByChampion, listScoutingEvents, listScoutingPatches, listScoutingWindowYears, normalizeScoutingTeamAliases, resolveCandidateRoles, resolveScoutingPickRoles, scoutingRolePicksFromProfiles, selectScoutingPicksByRole } from './teamScouting.ts';

const pickSets = [
  [1, 2, 3, 4, 5],
  [1, 2, 3, 4, 5],
  [1, 2, 3, 4, 5],
  [1, 2, 6, 7, 8],
  [1, 2, 6, 7, 8],
  [1, 2, 6, 7, 8],
  [1, 2, 6, 7, 8],
];

function makeGame(index, patch, targetSide, targetPicks, targetBans) {
  let teamPickIndex = 0;
  let opponentPickIndex = 0;
  let teamBanIndex = 0;
  let opponentBanIndex = 0;
  let pickSlot = 0;
  const actions = getDraftSequence('blue').map(({ side, type }, actionIndex) => {
    const isTargetTeam = side === targetSide;
    let championId;
    let actionPickSlot;
    if (type === 'pick') {
      pickSlot += 1;
      actionPickSlot = pickSlot;
      championId = isTargetTeam
        ? targetPicks[teamPickIndex++]
        : 40 + opponentPickIndex++;
    } else {
      championId = isTargetTeam
        ? targetBans[teamBanIndex++] ?? 60 + teamBanIndex
        : 80 + opponentBanIndex++;
    }
    return {
      sequenceNumber: actionIndex + 1,
      teamId: isTargetTeam ? 'enemy-team' : 'other-team',
      side,
      type,
      championId,
      ...(actionPickSlot === undefined ? {} : { pickSlot: actionPickSlot }),
    };
  });
  return {
    seriesId: `series-${index}`,
    gameId: `game-${index}`,
    gameNumber: 1,
    event: 'LCK Spring 2026',
    patch,
    startedAt: `2026-01-${String(index).padStart(2, '0')}T10:00:00Z`,
    actions,
  };
}

const scoutingGames = pickSets.map((picks, index) => makeGame(
  index + 1,
  index < 3 ? '16.22' : '16.23',
  index === 1 || index === 4 || index === 6 ? 'red' : 'blue',
  picks,
  index < 3 ? [21, 22, 23, 24, 25] : [21, 26, 27, 28, 29],
));

test('exact pick-order inference excludes pre-2025 and synthetic-order games', () => {
  const exact2026 = makeGame(21, '16.23', 'blue', [1, 2, 3, 4, 5], [21, 22, 23, 24, 25]);
  const synthetic2026 = {
    ...makeGame(22, '16.23', 'blue', [6, 7, 8, 9, 10], [21, 22, 23, 24, 25]),
    seasonYear: 2026, isFearlessEra: true, hasExactPickOrder: false,
  };
  const exact2024 = {
    ...makeGame(23, '16.23', 'blue', [11, 12, 13, 14, 15], [21, 22, 23, 24, 25]),
    startedAt: '2024-05-01T10:00:00Z', seasonYear: 2024, isFearlessEra: false, hasExactPickOrder: true,
  };
  const exact2014 = {
    ...makeGame(24, '14.1', 'blue', [16, 17, 18, 19, 20], [21, 22, 23, 24, 25]),
    startedAt: '2014-05-01T10:00:00Z', seasonYear: 2014, isFearlessEra: false, hasExactPickOrder: true,
  };
  assert.equal(isExactPickOrderGame(exact2026), true, 'legacy games without flags keep prior behavior');
  assert.equal(isExactPickOrderGame(synthetic2026), false);
  assert.equal(isExactPickOrderGame(exact2024), false);
  assert.equal(isExactPickOrderGame(exact2014), false);

  const gatedIndex = {
    version: 4,
    generatedAt: '2026-01-08T10:00:00Z',
    completedGames: 4,
    indexedGames: 4,
    patchesByRecency: ['16.23'],
    turns: {},
    objectiveGames: [],
    scoutingGames: [exact2026, synthetic2026, exact2024, exact2014],
  };
  const brief = buildTeamScoutingBrief(gatedIndex, 'enemy-team', { window: 'all-patches' });
  const timedChampionIds = brief.priorityPicks.map((entry) => entry.championId);
  assert.ok(timedChampionIds.includes(1), 'verified-order 2026 game informs pick timing');
  assert.ok(!timedChampionIds.includes(6), 'synthetic-order game is excluded from slot timing');
  assert.ok(!timedChampionIds.includes(11), 'pre-2025 game is excluded from slot timing');
  assert.ok(!timedChampionIds.includes(16), '2014 records remain presence evidence only, not Fearless turn-order data');
  assert.ok(brief.topPicks.some((entry) => entry.championId === 6), 'presence counts still include the synthetic-order game');
});

const index = {
  version: 4,
  generatedAt: '2026-01-08T10:00:00Z',
  completedGames: scoutingGames.length,
  indexedGames: scoutingGames.length,
  patchesByRecency: ['16.23', '16.22'],
  turns: {},
  objectiveGames: [],
  scoutingGames,
};

test('team scouting and sample ladders exclude Tier 2+, unknown, and missing-event games', () => {
  const tierOne = makeGame(31, '16.23', 'blue', [1, 2, 3, 4, 5], [21, 22, 23, 24, 25]);
  const tierTwo = { ...makeGame(32, '16.24', 'blue', [6, 7, 8, 9, 10], [26, 27, 28, 29, 30]), event: 'HLL 2026' };
  const unknown = { ...makeGame(33, '16.24', 'blue', [11, 12, 13, 14, 15], [31, 32, 33, 34, 35]), event: 'Regional Invitational' };
  const missingEvent = { ...makeGame(34, '16.24', 'blue', [16, 17, 18, 19, 20], [36, 37, 38, 39, 40]), event: undefined };
  const mixedIndex = { ...index, patchesByRecency: ['16.24', '16.23'], scoutingGames: [tierOne, tierTwo, unknown, missingEvent] };

  const brief = buildTeamScoutingBrief(mixedIndex, 'enemy-team', { window: 'all-patches' });
  assert.equal(brief.totalDrafts, 1);
  assert.deepEqual(brief.topPicks.map(({ championId }) => championId), [1, 2, 3, 4, 5]);
  assert.deepEqual(listScoutingPatches(mixedIndex, 'enemy-team'), ['16.23']);
  assert.deepEqual(listScoutingEvents(mixedIndex, 'enemy-team', 2026), ['LCK Spring 2026']);

  const ladder = buildDraftApproachSampleLadder(mixedIndex, 'enemy-team', '16.24', 'blue', 'red');
  assert.equal(ladder.selectedPatchGames, 0, 'lower-tier-only patches remain 0G in Coach scouting');
  assert.equal(ladder.currentTeamGames.length, 0);
  assert.equal(ladder.previousPatch, '26.23', 'Tier 2-only recency entries cannot block the previous Tier 1 patch fallback');
  assert.equal(ladder.previousTeamGames.length, 1);

  const synergy = buildTeamPoolSynergyIndex([tierOne, tierTwo, unknown, missingEvent], 'enemy-team');
  assert.equal(synergy.size, 0, 'lower-tier and unknown events do not contribute player-pool pairs');
});

test('year selection lists every archived Tier 1 team year and scopes draft counts to the chosen year', () => {
  const games = [
    { ...makeGame(40, '14.1', 'blue', [1, 2, 3, 4, 5], [21, 22, 23, 24, 25]), startedAt: '2014-02-01T10:00:00Z', seasonYear: 2014 },
    { ...makeGame(41, '14.2', 'red', [6, 7, 8, 9, 10], [21, 22, 23, 24, 25]), startedAt: '2024-03-01T10:00:00Z', seasonYear: 2024 },
    { ...makeGame(42, '15.1', 'blue', [11, 12, 13, 14, 15], [21, 22, 23, 24, 25]), startedAt: '2025-03-01T10:00:00Z', seasonYear: 2025 },
    { ...makeGame(43, '16.1', 'red', [16, 17, 18, 19, 20], [21, 22, 23, 24, 25]), startedAt: '2026-03-01T10:00:00Z', seasonYear: 2026 },
    { ...makeGame(44, '16.2', 'blue', [26, 27, 28, 29, 30], []), startedAt: '2026-04-01T10:00:00Z', event: 'HLL 2026' },
  ];
  const archiveIndex = { ...index, scoutingGames: games, patchesByRecency: ['16.1', '15.1', '14.2', '14.1'] };

  assert.deepEqual(listScoutingWindowYears(archiveIndex, 'enemy-team'), [2026, 2025, 2024, 2014]);
  const historicalBrief = buildTeamScoutingBrief(archiveIndex, 'enemy-team', { window: 'year-2024' });
  assert.equal(historicalBrief.totalDrafts, 1);
  assert.equal(historicalBrief.patchWindow, 'Calendar year 2024');
  assert.deepEqual(listScoutingEvents(archiveIndex, 'enemy-team', 2024), ['LCK Spring 2026']);
  assert.doesNotMatch(JSON.stringify(historicalBrief), /NaN|Infinity|undefined/);
});

test('historical franchise aliases map to the selected current team without changing source records or slot eligibility', () => {
  const legacyGame = {
    ...makeGame(45, '4.1', 'blue', [1, 2, 3, 4, 5], [21, 22, 23, 24, 25]),
    gameId: 'legacy-game-2014',
    seriesId: 'legacy-series-2014',
    team1Id: 'legacy-blue-id',
    team2Id: 'legacy-red-id',
    team1Name: 'Legacy Org',
    team2Name: 'Rival Org',
    source: 'oracles_elixir',
    event: 'LCK 2014',
    startedAt: '2014-06-01T10:00:00Z',
    seasonYear: 2014,
    isFearlessEra: false,
    hasExactPickOrder: false,
    actions: makeGame(46, '4.1', 'blue', [1, 2, 3, 4, 5], [21, 22, 23, 24, 25]).actions.map((action) => ({
      ...action,
      teamId: action.side === 'blue' ? 'legacy-blue-id' : 'legacy-red-id',
    })),
  };
  const originalIndex = { ...index, scoutingGames: [legacyGame] };
  const remapped = normalizeScoutingTeamAliases(originalIndex, 'current-team', ['Current Org', 'Legacy Org']);

  assert.deepEqual(listScoutingWindowYears(remapped, 'current-team'), [2014]);
  assert.equal(buildTeamScoutingBrief(remapped, 'current-team', { window: 'year-2014' }).totalDrafts, 1);
  assert.equal(isExactPickOrderGame(remapped.scoutingGames[0]), false, 'team alias mapping cannot promote reconstructed Oracle order');
  assert.equal(originalIndex.scoutingGames[0].actions[0].teamId, 'legacy-blue-id', 'source index remains immutable');
  assert.equal(remapped.scoutingGames[0].actions[0].teamId, 'current-team');
});

test('team-pool duo fit is smoothed against the team baseline and capped to a secondary signal', () => {
  const games = Array.from({ length: 20 }, (_, gameIndex) => {
    const pair = gameIndex < 10 ? [1, 2] : [2, 3];
    const winnerTeamId = gameIndex < 8 ? 'target-team' : gameIndex < 10 ? 'other-team' : gameIndex < 12 ? 'target-team' : 'other-team';
    return {
      gameId: `synergy-${gameIndex}`, seriesId: 'synergy-series', gameNumber: 1, patch: '26.24', event: 'LCK Spring 2026', winnerTeamId,
      actions: [
        ...pair.map((championId, index) => ({ sequenceNumber: index + 1, teamId: 'target-team', side: 'blue', type: 'pick', championId })),
        { sequenceNumber: 3, teamId: 'other-team', side: 'red', type: 'pick', championId: 4 },
        { sequenceNumber: 4, teamId: 'other-team', side: 'red', type: 'pick', championId: 5 },
      ],
    };
  });
  const synergy = buildTeamPoolSynergyIndex(games, 'target-team');

  assert.equal(synergy.get('1:2').games, 10);
  assert.equal(synergy.get('1:2').deltaPp, 3);
  assert.equal(synergy.get('2:3').deltaPp, -3);
  assert.equal(buildTeamPoolSynergyIndex(games, undefined).size, 0);
  assert.ok([...synergy.values()].every(({ deltaPp }) => deltaPp >= -3 && deltaPp <= 3));
});

test('ranks pick and ban presence by indexed team drafts, not global action shares', () => {
  const brief = buildTeamScoutingBrief(index, 'enemy-team', { window: 'all-patches', minSample: 2 });

  assert.equal(brief.totalDrafts, 7);
  assert.equal(brief.supportLevel, 'limited');
  assert.deepEqual(brief.topPicks.slice(0, 3).map(({ championId }) => championId), [1, 2, 6]);
  assert.equal(brief.topPicks[0].count, 7);
  assert.equal(brief.topPicks[0].rate, 100);
  assert.deepEqual(brief.topBans.slice(0, 2).map(({ championId }) => championId), [21, 26]);
  assert.equal(brief.topBans[1].count, 4);
  assert.equal(brief.topBans[1].rate, 4 / 7 * 100);
});

test('filters by the target team map side and selected patch/recency window', () => {
  const red = buildTeamScoutingBrief(index, 'enemy-team', { side: 'red', window: 'all-patches' });
  assert.equal(red.totalDrafts, 3);
  assert.ok(red.topPicks.every((entry) => entry.count <= 3));
  assert.equal(red.patchWindow, 'All indexed patches');

  const latest = buildTeamScoutingBrief(index, 'enemy-team', { window: 'latest-patch' });
  assert.equal(latest.totalDrafts, 4);
  assert.equal(latest.patchWindow, 'Patch 26.23');

  const recent = buildTeamScoutingBrief(index, 'enemy-team', { window: 'recent-10' });
  assert.equal(recent.totalDrafts, 7);
  assert.match(recent.patchWindow, /Latest 7 dated drafts/);
});

test('compares latest and prior patch presence rates and marks thin windows honestly', () => {
  const enoughSupport = buildTeamScoutingBrief(index, 'enemy-team', { window: 'latest-patch', minSample: 2 });
  assert.equal(enoughSupport.trends.status, 'ready');
  assert.equal(enoughSupport.trends.beforeDrafts, 3);
  assert.equal(enoughSupport.trends.afterDrafts, 4);
  assert.equal(enoughSupport.trends.rising[0].championId, 6);
  assert.equal(enoughSupport.trends.rising[0].deltaPp, 100);
  assert.ok(enoughSupport.trends.falling.some(({ championId, deltaPp }) => championId === 3 && deltaPp === -100));

  const thin = buildTeamScoutingBrief(index, 'enemy-team', { minSample: 5 });
  assert.equal(thin.trends.status, 'limited');
  assert.match(thin.trends.note, /5 drafts/);
});

test('single-patch windows stay anchored to the two patches instead of expanding to a game window', () => {
  const samePatchGames = scoutingGames.map((game, index) => ({
    ...game,
    seriesId: `single-patch-series-${index}`,
    gameId: `single-patch-game-${index}`,
    patch: '16.23',
  }));
  const samePatchIndex = { ...index, patchesByRecency: ['16.23'], scoutingGames: samePatchGames };
  const brief = buildTeamScoutingBrief(samePatchIndex, 'enemy-team', { minSample: 3 });

  assert.equal(brief.trends.status, 'limited', 'no prior patch means no comparison, not a halves window');
  assert.equal(brief.trends.comparisonMode, 'patch');
  assert.equal(brief.trends.beforeLabel, 'NO PRIOR PATCH');
  assert.equal(brief.trends.afterLabel, '26.23', 'the one existing patch is named explicitly');
  assert.equal(brief.trends.beforeDrafts, 0);
  assert.equal(brief.trends.afterDrafts, 7);
  assert.match(brief.trends.note, /Only patch 26\.23 has indexed drafts/);
  assert.deepEqual(brief.trends.rising, []);
});

test('returns up to five trend and timing rows when the observed sample supports them', () => {
  const broadPicks = [
    [1, 2, 3, 4, 5],
    [1, 2, 3, 4, 5],
    [1, 2, 3, 4, 5],
    [6, 7, 8, 9, 10],
    [6, 7, 8, 9, 10],
    [6, 7, 8, 9, 10],
  ];
  const games = broadPicks.map((picks, gameIndex) => makeGame(
    gameIndex + 1,
    gameIndex < 3 ? '16.22' : '16.23',
    'blue',
    picks,
    [21, 22, 23, 24, 25],
  ));
  const broadIndex = { ...index, scoutingGames: games };
  const brief = buildTeamScoutingBrief(broadIndex, 'enemy-team', { minSample: 2, minPickSample: 2 });

  assert.equal(brief.trends.rising.length, 5);
  assert.equal(brief.trends.falling.length, 5);
  assert.equal(brief.priorityPicks.length, 5);
  assert.equal(brief.savedForLast.length, 5);
  assert.ok(brief.priorityPicks.every(({ averagePickSlot }) => averagePickSlot >= 1 && averagePickSlot <= 5), 'team-relative slots stay within 1-5');
  assert.ok(brief.savedForLast.every(({ averagePickSlot }) => averagePickSlot >= 1 && averagePickSlot <= 5));
});

test('averages team-relative pick slots (1-5) and honors minimum picks', () => {
  const red = buildTeamScoutingBrief(index, 'enemy-team', { side: 'red', window: 'all-patches', minPickSample: 2 });
  const early = red.priorityPicks.find(({ championId }) => championId === 1);
  const late = red.savedForLast.find(({ championId }) => championId === 8);

  assert.equal(early.averagePickSlot, 1, 'red first pick is team pick 1, not global slot 2');
  assert.equal(late.averagePickSlot, 5, 'red last pick is team pick 5, not global slot 10');
  assert.equal(late.count, 2);
  assert.equal(red.priorityPicks[0].championId, 1);
  assert.equal(red.savedForLast[0].championId, 8);
});

test('team-relative slots average across positions and exclude single-appearance champions', () => {
  const swingGames = [
    makeGame(21, '16.23', 'blue', [9, 2, 3, 4, 5], []),
    makeGame(22, '16.23', 'blue', [2, 3, 4, 5, 9], []),
    makeGame(23, '16.23', 'blue', [2, 3, 4, 5, 6], []),
  ];
  const brief = buildTeamScoutingBrief({ ...index, scoutingGames: swingGames }, 'enemy-team', { window: 'all-patches', minPickSample: 2 });
  const swing = brief.priorityPicks.find(({ championId }) => championId === 9);

  assert.equal(swing.averagePickSlot, 3, 'picked 1st once and 5th once averages to team pick 3');
  assert.equal(swing.count, 2);
  assert.ok(!brief.priorityPicks.some(({ championId }) => championId === 6), 'single-appearance champion is filtered by the >=2 window rule');
  assert.ok(brief.priorityPicks.every(({ averagePickSlot }) => averagePickSlot >= 1 && averagePickSlot <= 5));
});

test('all-patches window organizes priority timing by patch recency, single-patch keeps slot order', () => {
  const patchGames = [
    makeGame(31, '16.22', 'blue', [3, 10, 11, 12, 13], []),
    makeGame(32, '16.22', 'blue', [3, 10, 11, 12, 13], []),
    makeGame(33, '16.22', 'blue', [3, 10, 11, 12, 13], []),
    makeGame(34, '16.23', 'blue', [4, 10, 11, 12, 13], []),
    makeGame(35, '16.23', 'blue', [4, 10, 11, 12, 13], []),
    makeGame(36, '16.23', 'blue', [4, 10, 11, 12, 13], []),
  ].map((game, index) => ({ ...game, startedAt: `2026-02-${10 + index}T10:00:00Z` }));
  const patchIndex = { ...index, patchesByRecency: ['16.23', '16.22'], scoutingGames: patchGames };

  const allPatches = buildTeamScoutingBrief(patchIndex, 'enemy-team', { window: 'all-patches', minPickSample: 2 });
  assert.deepEqual(allPatches.priorityPicks.map(({ championId }) => championId), [4, 10, 11, 12, 13], 'latest-patch group first, slot order within the group; older-patch champion 3 falls beyond the top-5 cap');
  assert.ok(allPatches.priorityPicks.every(({ patch }) => patch === '16.23'), 'entries carry their latest-appearance patch for display');
  assert.equal(allPatches.savedForLast[0].championId, 13, 'saved-for-last also groups by patch recency before slot');
  assert.equal(allPatches.savedForLast[0].patch, '16.23');
  assert.ok(allPatches.priorityPicks.every(({ averagePickSlot }) => averagePickSlot >= 1 && averagePickSlot <= 5));

  const latestOnly = buildTeamScoutingBrief(patchIndex, 'enemy-team', { window: 'latest-patch', minPickSample: 2 });
  assert.deepEqual(latestOnly.priorityPicks.map(({ championId }) => championId), [4, 10, 11, 12, 13], 'single-patch window keeps plain slot ordering');
  assert.ok(!latestOnly.priorityPicks.some(({ championId }) => championId === 3), 'older-patch-only champion is absent from the single-patch window');
});

test('separates same-game duos from consecutive team picks within a pick phase', () => {
  const brief = buildTeamScoutingBrief(index, 'enemy-team', { window: 'all-patches', minSample: 2 });

  assert.equal(brief.commonDuos[0].championIds.join(','), '1,2');
  assert.equal(brief.commonDuos[0].count, 7);
  assert.equal(brief.backToBackPicks[0].championIds.join(','), '1,2');
  assert.equal(brief.backToBackPicks[0].count, 7);
  assert.equal(brief.backToBackPicks[0].rate, 100);
  assert.ok(brief.backToBackPicks.some(({ championIds, count }) => championIds.join(',') === '2,3' && count === 3));
});

test('duos count any same-game pairing while back-to-back requires same-phase consecutive team picks', () => {
  const games = [
    makeGame(41, '16.23', 'blue', [20, 21, 22, 23, 24], []),
    makeGame(42, '16.23', 'blue', [21, 20, 23, 24, 25], []),
  ];
  const brief = buildTeamScoutingBrief({ ...index, scoutingGames: games }, 'enemy-team', { window: 'all-patches', minSample: 2, maxEntries: 50 });
  const duoKey = (entry) => entry.championIds.join(',');
  const duoByKey = new Map(brief.commonDuos.map((entry) => [duoKey(entry), entry]));
  const backByKey = new Map(brief.backToBackPicks.map((entry) => [duoKey(entry), entry]));

  assert.equal(duoByKey.get('20,21')?.count, 2, 'duo counts the pair in both games regardless of pick order');
  assert.equal(duoByKey.get('22,23')?.count, 1, 'duo counts the cross-phase pair from game 1');
  assert.equal(backByKey.get('20,21')?.count, 2, 'back-to-back merges reversed consecutive occurrences into one unordered pair');
  assert.equal(backByKey.get('20,21')?.rate, 100);
  assert.equal(backByKey.get('21,22')?.count, 1, 'same-phase consecutive pair from game 1 counts');
  assert.ok(!backByKey.has('22,23'), 'cross-phase consecutive picks (team picks 3->4) are not back-to-back');
  assert.ok([...brief.commonDuos, ...brief.backToBackPicks].every(({ rate }) => rate >= 0 && rate <= 100), 'pair rates stay bounded by per-game dedup');
});

test('reports missing index, legacy index and unmapped team without invented zero-scoring profiles', () => {
  assert.equal(buildTeamScoutingBrief(undefined, 'enemy-team').status, 'missing-index');
  assert.equal(buildTeamScoutingBrief(index, undefined).status, 'unmapped-team');
  assert.equal(buildTeamScoutingBrief({ ...index, version: 3, scoutingGames: undefined }, 'enemy-team').status, 'refresh-required');
  assert.equal(buildTeamScoutingBrief({ ...index, scoutingGames: [] }, 'enemy-team').status, 'no-drafts');
});

test('orders TOP PICKS strictly descending by count and filters to one role', () => {
  const picks = [
    { championId: 5, count: 9, rate: 90 },
    { championId: 1, count: 3, rate: 30 },
    { championId: 3, count: 7, rate: 70 },
    { championId: 2, count: 5, rate: 50 },
    { championId: 4, count: 1, rate: 10 },
    { championId: 6, count: 8, rate: 80 },
  ];
  const championRolesById = new Map([
    [1, ['Top']],
    [2, ['Jungle']],
    [3, ['Mid', 'Top']],
    [4, ['Support']],
    [5, ['Bot']],
    [6, ['Support', 'Top']],
  ]);
  const observed = { 3: { Mid: 6, Top: 2 }, 6: { Support: 5, Top: 1 } };

  const all = selectScoutingPicksByRole(picks, { filter: 'All Roles', observedRoleGamesByChampion: observed });
  assert.deepEqual(all.map(({ pick }) => pick.championId), [5, 6, 3, 2, 1, 4], 'All Roles sorts strictly descending by count (then rate, then championId) before any podium split');
  assert.deepEqual(all.map(({ resolvedRoles }) => resolvedRoles[0]?.role), [undefined, 'Support', 'Mid', undefined, undefined, undefined], 'no catalog role is ever resolved for unobserved champions');
  assert.deepEqual(resolveScoutingPickRoles({ Mid: 6, Top: 2 }), [{ role: 'Mid', games: 6 }, { role: 'Top', games: 2 }], 'every observed lane is kept, most-played first');
  assert.deepEqual(resolveScoutingPickRoles(undefined), [], 'no observed lanes means no role at all: catalog metadata is never a fallback');
  assert.deepEqual(resolveScoutingPickRoles({ Support: 5, Top: 1 }), [{ role: 'Support', games: 5 }, { role: 'Top', games: 1 }]);

  const midOnly = selectScoutingPicksByRole(picks, { filter: 'Mid', observedRoleGamesByChampion: observed });
  assert.deepEqual(midOnly.map(({ pick }) => pick.championId), [3]);
  assert.deepEqual(midOnly[0].resolvedRoles, [{ role: 'Mid', games: 6 }, { role: 'Top', games: 2 }], 'the same champion carries its other lane into the Mid view');

  const topOnly = selectScoutingPicksByRole(picks, { filter: 'Top', observedRoleGamesByChampion: observed });
  assert.deepEqual(topOnly.map(({ pick }) => pick.championId), [3, 6], 'champion 3 appears in TOP too (2 Top-player games); catalog-Top champion 1 with no Top-player games stays out');
  assert.deepEqual(topOnly.map(({ resolvedRoles }) => resolvedRoles.find(({ role }) => role === 'Top')?.games), [2, 1], 'per-lane counts reflect appearances in that lane');

  const supportOnly = selectScoutingPicksByRole(picks, { filter: 'Support', observedRoleGamesByChampion: observed });
  assert.deepEqual(supportOnly.map(({ pick }) => pick.championId), [6], 'catalog-Support champion 4 without Support-player games never leaks into SUPPORT');

  assert.deepEqual(picks.map(({ championId }) => championId), [5, 1, 3, 2, 4, 6], 'input order is not mutated');
});

test('catalogued picks drop unknown and duplicate champions so ranks stay contiguous', () => {
  const names = new Map([[1, 'Ambessa'], [2, 'Gnar'], [3, 'Gnar'], [4, 'Karma']]);
  const picks = [
    { championId: 1, count: 4, rate: 40 },
    { championId: 2, count: 3, rate: 30 },
    { championId: 99, count: 3, rate: 30 },
    { championId: 3, count: 2, rate: 20 },
    { championId: 4, count: 2, rate: 20 },
  ];
  assert.deepEqual(
    catalogueScoutingPicks(picks, names).map(({ championId }) => championId),
    [1, 2, 4],
    'unknown champions and later same-name duplicates are removed before rank assignment',
  );
});

test('empty slice tallies leave picks unassigned without falling back to aggregate lanes', () => {
  const picks = [{ championId: 31, count: 2, rate: 50 }];
  const aggregate = { 31: { Mid: 9 } };

  const sliced = selectScoutingPicksByRole(picks, {
    filter: 'All Roles',
    observedRoleGamesByChampion: aggregate,
    laneGamesInSliceByChampion: {},
  });
  assert.deepEqual(sliced.map(({ pick }) => pick.championId), [31], 'pick still lists in All Roles');
  assert.deepEqual(sliced[0].resolvedRoles, [], 'empty slice map means no in-slice lane attribution');

  const aggregated = selectScoutingPicksByRole(picks, {
    filter: 'All Roles',
    observedRoleGamesByChampion: aggregate,
  });
  assert.deepEqual(aggregated[0].resolvedRoles, [{ role: 'Mid', games: 9 }], 'absent slice map falls back to aggregate tallies');

  const missingGameIds = selectScoutingPicksByRole(picks, { filter: 'Mid', observedRoleGamesByChampion: aggregate, laneGamesInSliceByChampion: undefined });
  assert.deepEqual(missingGameIds.map(({ resolvedRoles }) => resolvedRoles), [[{ role: 'Mid', games: 9 }]], 'undefined slice map never suppresses the aggregate fallback');
});

test('ban-style filtered sorting orders by window count while lane tallies only place membership', () => {
  const bans = [
    { championId: 41, count: 1, rate: 25 },
    { championId: 42, count: 3, rate: 75 },
  ];
  const observed = { 41: { Mid: 9 }, 42: { Mid: 2 } };
  const byCount = selectScoutingPicksByRole(bans, { filter: 'Mid', observedRoleGamesByChampion: observed, sortFilteredByCount: true });
  assert.deepEqual(byCount.map(({ pick }) => pick.championId), [42, 41], 'filtered bans sort by ban count, not lane appearances');
  assert.deepEqual(byCount.map(({ pick }) => pick.count), [3, 1], 'displayed ban counts stay the window counts');

  const byLane = selectScoutingPicksByRole(bans, { filter: 'Mid', observedRoleGamesByChampion: observed });
  assert.deepEqual(byLane.map(({ pick }) => pick.championId), [41, 42], 'default filtered sort remains lane-appearance order for picks');
});

test('Option A ban fallback: slice lanes win, catalog fills unobserved, unmapped stays unassigned', () => {
  const bans = [
    { championId: 41, count: 3, rate: 75 },
    { championId: 42, count: 2, rate: 50 },
    { championId: 43, count: 1, rate: 25 },
  ];
  const aggregate = { 41: { Top: 9 }, 42: { Jungle: 7 } };
  const slice = { 41: { Mid: 2 } };
  const catalog = new Map([[41, ['Top']], [42, ['Mid', 'Top']], [43, []]]);
  const options = {
    observedRoleGamesByChampion: aggregate,
    laneGamesInSliceByChampion: slice,
    useCatalogFallback: true,
    catalogRolesByChampion: catalog,
    sortFilteredByCount: true,
  };

  const all = selectScoutingPicksByRole(bans, { ...options, filter: 'All Roles' });
  const byId = new Map(all.map((entry) => [entry.pick.championId, entry]));
  assert.deepEqual(byId.get(41).resolvedRoles, [{ role: 'Mid', games: 2 }], 'tier 1: in-slice observed lanes win over aggregate and catalog');
  assert.deepEqual(byId.get(42).resolvedRoles, [{ role: 'Mid', games: 0 }, { role: 'Top', games: 0 }], 'tier 2: catalog roles fill in when no slice lanes exist (aggregate Jungle outside the slice is not borrowed)');
  assert.deepEqual(byId.get(43).resolvedRoles, [], 'tier 3: no observed or catalog roles stays unassigned, never artificially matched');

  assert.deepEqual(
    selectScoutingPicksByRole(bans, { ...options, filter: 'Mid' }).map(({ pick }) => pick.championId),
    [41, 42],
    'Option A any-match: catalog-Mid champion joins the MID tab, sorted by ban count',
  );
  assert.deepEqual(
    selectScoutingPicksByRole(bans, { ...options, filter: 'Top' }).map(({ pick }) => pick.championId),
    [42],
    'multi-role catalog champion also matches its other lane tab with its true window ban count',
  );
  assert.deepEqual(
    selectScoutingPicksByRole(bans, { ...options, filter: 'Jungle' }),
    [],
    'aggregate-only lanes outside the slice never leak into the window tab',
  );
  for (const entry of all) {
    assert.ok(entry.pick.rate <= 100, 'window ban rates stay bounded');
  }

  const strict = selectScoutingPicksByRole(bans, { filter: 'Mid', observedRoleGamesByChampion: aggregate, laneGamesInSliceByChampion: slice });
  assert.deepEqual(strict.map(({ pick }) => pick.championId), [41], 'without the catalog fallback, catalog-only champions stay out (strict observed semantics)');

  const picksWithFallback = selectScoutingPicksByRole(bans, { filter: 'Top', useCatalogFallback: true, catalogRolesByChampion: catalog });
  assert.deepEqual(picksWithFallback.map(({ pick }) => pick.championId), [41, 42], 'picks opt into the same catalog tier only when the caller enables it (both catalog-Top champions match, by count)');
  assert.deepEqual(picksWithFallback.map(({ resolvedRoles }) => resolvedRoles[0].games), [0, 0], 'catalog-attributed roles carry the games-0 sentinel');
  assert.deepEqual(picksWithFallback[1].resolvedRoles, [{ role: 'Mid', games: 0 }, { role: 'Top', games: 0 }], 'catalog-attributed roles carry the games-0 sentinel so display counts stay window-bound');
});

test('brief carries every distinct pick in the slice so no lane is capped away', () => {
  const brief = buildTeamScoutingBrief(index, 'enemy-team', { side: 'all', window: 'all-patches' });
  const ids = brief.topPicks.map(({ championId }) => championId);
  assert.equal(new Set(ids).size, ids.length, 'distinct champions are not duplicated');
  assert.ok(ids.length > 6, 'full pick list exceeds the old display cap of 6');
  for (const championId of [1, 2, 3, 4, 5, 6, 7, 8]) assert.ok(ids.includes(championId), `champion ${championId} survives into the brief`);
  const totalPicks = brief.topPicks.reduce((sum, { count }) => sum + count, 0);
  assert.equal(totalPicks, brief.totalDrafts * 5, 'every team pick in the slice is accounted for');
  assert.equal(brief.gameIds.length, brief.totalDrafts, 'brief carries the slice game ids lane tallies restrict to');
});

test('slice-restricted lane tallies keep filtered counts inside the brief denominator', () => {
  const picks = [
    { championId: 21, count: 1, rate: 25 },
    { championId: 22, count: 1, rate: 25 },
  ];
  const observed = { 21: { Mid: 10, Top: 10 }, 22: { Mid: 8 } };
  const slice = { 21: { Mid: 1 }, 22: { Bot: 1 } };

  const mid = selectScoutingPicksByRole(picks, { filter: 'Mid', observedRoleGamesByChampion: observed, laneGamesInSliceByChampion: slice });
  assert.deepEqual(mid.map(({ pick }) => pick.championId), [21], 'only the slice Mid appearance qualifies');
  assert.deepEqual(mid[0].resolvedRoles, [{ role: 'Mid', games: 1 }], 'filtered count is the in-slice lane appearance, not the all-time tally');

  const top = selectScoutingPicksByRole(picks, { filter: 'Top', observedRoleGamesByChampion: observed, laneGamesInSliceByChampion: slice });
  assert.deepEqual(top, [], 'all-time Top games outside the slice never leak into the slice Top view');

  const all = selectScoutingPicksByRole(picks, { filter: 'All Roles', observedRoleGamesByChampion: observed, laneGamesInSliceByChampion: slice });
  assert.deepEqual(
    all.map(({ resolvedRoles }) => resolvedRoles),
    [[{ role: 'Mid', games: 1 }], [{ role: 'Bot', games: 1 }]],
    'All Roles labels come from the slice, not career tallies',
  );
});

test('trend deltas track picks only: bans never move PRIOR -> LATEST pick priority', () => {
  const brief = buildTeamScoutingBrief(index, 'enemy-team', { side: 'all', window: 'latest-patch' });
  const trends = brief.trends;

  assert.equal(trends.status, 'ready');
  assert.equal(trends.beforeLabel, '26.22', 'patch mode labels the prior patch explicitly');
  assert.equal(trends.afterLabel, '26.23', 'patch mode labels the current patch explicitly');
  assert.equal(trends.comparisonMode, 'patch');
  assert.equal(trends.beforeDrafts, 3);
  assert.equal(trends.afterDrafts, 4);

  const trendingIds = [...trends.rising, ...trends.falling].map(({ championId }) => championId);
  assert.ok(!trendingIds.includes(21), 'champion 21 is banned in every game but never picked, so it has no pick-priority trend');
  assert.equal(trends.rising[0].championId, 6, 'champion 6 enters only in the latest patch');
  assert.equal(trends.rising[0].beforeRate, 0);
  assert.equal(trends.rising[0].afterRate, 100, 'picked in all 4 latest drafts sits exactly at the 100% bound');
  assert.equal(trends.rising[0].deltaPp, 100);
  assert.deepEqual(trends.falling.map(({ championId }) => championId).sort(), [3, 4, 5], 'prior-only picks decline by full pick rate');
  for (const entry of [...trends.rising, ...trends.falling]) {
    assert.ok(entry.beforeRate >= 0 && entry.beforeRate <= 100, 'before rate bounded');
    assert.ok(entry.afterRate >= 0 && entry.afterRate <= 100, 'after rate bounded');
    assert.ok(Math.abs(entry.deltaPp) <= 100, 'delta bounded by the rate range');
  }
});

test('trend candidate roles follow slice -> aggregate -> catalog -> unassigned without touching rates', () => {
  const entries = [
    { championId: 51, beforeCount: 0, afterCount: 3, beforeRate: 0, afterRate: 100, deltaPp: 100 },
    { championId: 52, beforeCount: 3, afterCount: 0, beforeRate: 100, afterRate: 0, deltaPp: -100 },
    { championId: 53, beforeCount: 1, afterCount: 2, beforeRate: 33.3, afterRate: 66.7, deltaPp: 33.4 },
    { championId: 54, beforeCount: 2, afterCount: 1, beforeRate: 66.7, afterRate: 33.3, deltaPp: -33.4 },
  ];
  const observed = { 51: { Top: 9 }, 52: { Bot: 4 } };
  const slice = laneGamesInSliceByChampion({ g1: { 51: { Bot: 2 } } }, ['g1']);
  const catalog = new Map([[51, ['Top']], [52, ['Jungle']], [53, ['Mid', 'Bot']], [54, []]]);
  const sources = { observedRoleGamesByChampion: observed, laneGamesInSliceByChampion: slice, catalogRolesByChampion: catalog, useCatalogFallback: true };
  const byChampion = new Map(entries.map((entry) => [entry.championId, resolveCandidateRoles(entry.championId, sources)]));

  assert.deepEqual(byChampion.get(51), [{ role: 'Bot', games: 2 }], 'slice lanes win over aggregate and catalog');
  assert.deepEqual(byChampion.get(52), [{ role: 'Jungle', games: 0 }], 'with a slice map present, aggregate lanes are not borrowed; catalog fills instead');
  assert.deepEqual(byChampion.get(53), [{ role: 'Mid', games: 0 }, { role: 'Bot', games: 0 }], 'catalog fills champions with no observed lanes at either level');
  assert.deepEqual(byChampion.get(54), [], 'no observed and no catalog roles stays unassigned');
  assert.deepEqual(
    resolveCandidateRoles(52, { observedRoleGamesByChampion: observed, catalogRolesByChampion: catalog, useCatalogFallback: true }),
    [{ role: 'Bot', games: 4 }],
    'without a slice map, aggregate observed lanes apply before catalog',
  );

  assert.deepEqual(filterTrendEntriesByRole(entries, 'Bot', byChampion).map(({ championId }) => championId), [51, 53], 'BOT tab any-matches slice and catalog Bot lanes');
  assert.deepEqual(filterTrendEntriesByRole(entries, 'Top', byChampion), [], 'slice precedence keeps aggregate/catalog Top out of the window view');
  assert.deepEqual(filterTrendEntriesByRole(entries, 'All Roles', byChampion), entries, 'All Roles returns every entry untouched');
  for (const entry of filterTrendEntriesByRole(entries, 'Bot', byChampion)) {
    assert.ok(entry.beforeRate <= 100 && entry.afterRate <= 100, 'rates unchanged and bounded by filtering');
  }
  assert.equal(laneGamesInSliceByChampion(undefined, ['g1']), undefined, 'absent per-game map stays undefined (aggregate fallback)');
  assert.deepEqual(laneGamesInSliceByChampion({ g1: { 51: { Bot: 2 } } }, ['g2']), {}, 'populated map with zero overlap stays an explicit empty slice');
});

test('scoutingRolePicksFromProfiles flattens only positive, normalized per-game played roles deterministically', () => {
  const picks = scoutingRolePicksFromProfiles({
    'team-b': { championRoleGamesByGame: { game2: { 2: { Support: 1 } } } },
    'team-a': { championRoleGamesByGame: {
      game1: { 1: { ADC: 1, MID: 0, 'not-a-role': 2 }, 3: { Top: 2, TOP: 1 } },
      game2: { 1: { Mid: 1 } },
    } },
  });

  assert.deepEqual(picks, [
    { gameId: 'game1', teamId: 'team-a', championId: 1, role: 'Bot' },
    { gameId: 'game1', teamId: 'team-a', championId: 3, role: 'Top' },
    { gameId: 'game2', teamId: 'team-a', championId: 1, role: 'Mid' },
    { gameId: 'game2', teamId: 'team-b', championId: 2, role: 'Support' },
  ]);
});

test('game-mode trend labels carry exact prior/latest counts instead of half wording', () => {
  const dated = (games) => games.map((game, i) => ({ ...game, startedAt: `2026-03-${String(10 + i).padStart(2, '0')}T10:00:00Z` }));
  const fourteen = dated(Array.from({ length: 14 }, (_, i) => makeGame(i + 1, '16.23', 'blue', [1, 2, 3, 4, 5], [])));
  const recentBrief = buildTeamScoutingBrief({ ...index, patchesByRecency: ['16.23'], scoutingGames: fourteen }, 'enemy-team', { window: 'recent-10', minSample: 2 });
  assert.equal(recentBrief.trends.beforeLabel, 'PRIOR 4 GAMES', 'recent-10 with 14 drafts labels the actual prior window size');
  assert.equal(recentBrief.trends.afterLabel, 'LATEST 10 GAMES');
  assert.equal(recentBrief.trends.beforeDrafts, 4);
  assert.equal(recentBrief.trends.afterDrafts, 10);

  const five = dated(Array.from({ length: 5 }, (_, i) => makeGame(i + 1, '16.23', 'blue', [1, 2, 3, 4, 5], [])));
  const halvesBrief = buildTeamScoutingBrief({ ...index, patchesByRecency: ['16.23'], scoutingGames: five }, 'enemy-team', { window: 'latest-patch', minSample: 2 });
  assert.equal(halvesBrief.trends.status, 'limited', 'single-patch latest window never expands into a dated-games window');
  assert.equal(halvesBrief.trends.beforeLabel, 'NO PRIOR PATCH');
  assert.equal(halvesBrief.trends.afterLabel, '26.23');
  assert.equal(halvesBrief.trends.beforeDrafts, 0);
  assert.equal(halvesBrief.trends.afterDrafts, 5);
  assert.doesNotMatch(`${halvesBrief.trends.beforeLabel} ${halvesBrief.trends.afterLabel}`, /HALF|GAMES/, 'no generic half/game wording remains in patch mode');
});

test('calendar-year windows filter drafts by UTC year with invalid dates excluded', () => {
  const withDates = (games) => games.map((game, i) => ({ ...game, startedAt: i < 3 ? `2025-06-0${i + 1}T10:00:00Z` : i < 7 ? `2026-01-0${i - 2}T10:00:00Z` : '' }));
  const yearGames = withDates([
    ...Array.from({ length: 3 }, (_, i) => makeGame(i + 1, '16.22', 'blue', [1, 2, 3, 4, 5], [9])),
    ...Array.from({ length: 4 }, (_, i) => makeGame(i + 4, '16.23', 'blue', [1, 2, 3, 4, 5], [9])),
    makeGame(8, '16.23', 'blue', [9, 2, 3, 4, 5], []),
  ]);
  const yearIndex = { ...index, patchesByRecency: ['16.23', '16.22'], scoutingGames: yearGames };

  assert.deepEqual(listScoutingWindowYears(yearIndex, 'enemy-team'), [2026, 2025], 'years derive from valid draft timestamps, newest first');
  assert.deepEqual(listScoutingWindowYears(yearIndex), [2026, 2025]);
  assert.deepEqual(listScoutingWindowYears(yearIndex, 'missing-team'), []);

  const brief = buildTeamScoutingBrief(yearIndex, 'enemy-team', { window: 'year-2026', minSample: 2 });
  assert.equal(brief.totalDrafts, 4, 'only 2026 drafts (invalid-date game excluded) form the denominator');
  assert.equal(brief.patchWindow, 'Calendar year 2026');
  assert.ok(brief.topPicks.every(({ rate }) => rate <= 100), 'year-filtered pick rates stay bounded');
  assert.ok(!brief.topPicks.some(({ championId }) => championId === 9), 'the undated game contributes no year-slice picks');
  assert.ok(brief.priorityPicks.every(({ averagePickSlot }) => averagePickSlot >= 1 && averagePickSlot <= 5));
  assert.equal(brief.trends.comparisonMode, 'year', 'year trends compare against the previous available year');
  assert.equal(brief.trends.beforeLabel, '2025');
  assert.equal(brief.trends.afterLabel, '2026');
  assert.equal(brief.trends.beforeDrafts, 3);
  assert.equal(brief.trends.afterDrafts, 4);
  assert.equal(brief.trends.status, 'ready');

  const emptyYear = buildTeamScoutingBrief(yearIndex, 'enemy-team', { window: 'year-2030' });
  assert.equal(emptyYear.status, 'window-unavailable');
  assert.equal(emptyYear.totalDrafts, 0);
  assert.equal(emptyYear.patchWindow, 'Calendar year 2030 unavailable');
});

test('event scoping inside a year window limits denominators to that event slice', () => {
  const eventsOf = (games) => games.map((game, i) => ({
    ...game,
    startedAt: i < 3 ? `2025-06-0${i + 1}T10:00:00Z` : `2026-01-0${i - 2}T10:00:00Z`,
    event: i < 3 ? 'LTA North - Split 1 2025' : i < 5 ? 'LCS Split 1 2026' : i < 7 ? 'LCS Split 2 2026' : undefined,
  }));
  const eventGames = eventsOf([
    ...Array.from({ length: 3 }, (_, i) => makeGame(i + 1, '16.22', 'blue', [1, 2, 3, 4, 5], [9])),
    ...Array.from({ length: 4 }, (_, i) => makeGame(i + 4, '16.23', 'blue', [1, 2, 3, 4, 5], [9])),
    makeGame(8, '16.23', 'blue', [9, 2, 3, 4, 5], []),
  ]);
  const eventIndex = { ...index, patchesByRecency: ['16.23', '16.22'], scoutingGames: eventGames };

  assert.deepEqual(listScoutingEvents(eventIndex, 'enemy-team', 2026), ['LCS Split 2 2026', 'LCS Split 1 2026'], 'events derive from dated drafts in the year (most recent first), missing-event drafts excluded');
  assert.deepEqual(listScoutingEvents(eventIndex, 'enemy-team', 2025), ['LTA North - Split 1 2025']);
  assert.deepEqual(listScoutingEvents(eventIndex, 'enemy-team', 2030), []);

  const brief = buildTeamScoutingBrief(eventIndex, 'enemy-team', { window: 'year-2026', event: 'LCS Split 2 2026', minSample: 2 });
  assert.equal(brief.totalDrafts, 2, 'only the selected event drafts form the denominator');
  assert.equal(brief.patchWindow, 'Calendar year 2026 · LCS Split 2 2026');
  assert.ok(brief.topPicks.every(({ rate }) => rate <= 100));
  assert.ok(brief.topBans.every(({ rate }) => rate <= 100));
  assert.ok(brief.priorityPicks.every(({ averagePickSlot }) => averagePickSlot >= 1 && averagePickSlot <= 5));
  assert.equal(brief.trends.comparisonMode, 'event', 'specific-event trends compare against the previous event in the year');
  assert.equal(brief.trends.beforeLabel, 'LCS Split 1 2026');
  assert.equal(brief.trends.afterLabel, 'LCS Split 2 2026');
  assert.equal(brief.trends.beforeDrafts, 2, 'previous-event drafts form the before denominator even though the brief slice is event-scoped');
  assert.equal(brief.trends.afterDrafts, 2);
  assert.equal(brief.trends.status, 'ready');

  const firstEvent = buildTeamScoutingBrief(eventIndex, 'enemy-team', { window: 'year-2026', event: 'LCS Split 1 2026', minSample: 2 });
  assert.equal(firstEvent.trends.status, 'limited', 'earliest event in the year has no predecessor to compare');
  assert.equal(firstEvent.trends.beforeLabel, 'NO PRIOR EVENT');
  assert.equal(firstEvent.trends.afterLabel, 'LCS Split 1 2026');
  assert.equal(firstEvent.trends.beforeDrafts, 0);
  assert.equal(firstEvent.trends.afterDrafts, 2);

  const allEvents = buildTeamScoutingBrief(eventIndex, 'enemy-team', { window: 'year-2026', event: 'All Events', minSample: 2 });
  assert.equal(allEvents.totalDrafts, 4, 'All Events keeps only recognized Tier 1 drafts in the year slice');
  const noEventOpt = buildTeamScoutingBrief(eventIndex, 'enemy-team', { window: 'year-2026', minSample: 2 });
  assert.equal(noEventOpt.totalDrafts, 4, 'omitting the event option is equivalent to All Events');
});

test('year windows compare selected year against the previous available year with exact uneven counts', () => {
  const dated = (games) => games.map((game, i) => ({
    ...game,
    startedAt: i < 13 ? `2025-06-${String(i + 1).padStart(2, '0')}T10:00:00Z` : `2026-02-${String(i - 12).padStart(2, '0')}T10:00:00Z`,
  }));
  const yearGames = dated([
    ...Array.from({ length: 13 }, (_, i) => makeGame(i + 1, '16.22', 'blue', [2, 3, 4, 5, 6], [7])),
    ...Array.from({ length: 14 }, (_, i) => makeGame(i + 14, '16.23', 'blue', [1, 2, 3, 4, 5], [7])),
  ]);
  const yearIndex = { ...index, patchesByRecency: ['16.23', '16.22'], scoutingGames: yearGames };

  const brief = buildTeamScoutingBrief(yearIndex, 'enemy-team', { window: 'year-2026' });
  assert.equal(brief.totalDrafts, 14, 'brief slice stays the selected year only');
  assert.equal(brief.trends.comparisonMode, 'year');
  assert.equal(brief.trends.beforeLabel, '2025', 'prior window is the previous available year, not a 13-game half');
  assert.equal(brief.trends.afterLabel, '2026');
  assert.equal(brief.trends.beforeDrafts, 13);
  assert.equal(brief.trends.afterDrafts, 14);
  assert.equal(brief.trends.status, 'ready');
  assert.equal(brief.trends.rising[0]?.championId, 1, 'champion 1 enters only in the selected year');
  assert.equal(brief.trends.rising[0]?.deltaPp, 100);
  assert.ok(brief.trends.rising.every(({ beforeRate, afterRate }) => beforeRate <= 100 && afterRate <= 100));
  assert.ok(brief.priorityPicks.every(({ averagePickSlot }) => averagePickSlot >= 1 && averagePickSlot <= 5));

  const shallowGames = dated([
    ...Array.from({ length: 2 }, (_, i) => makeGame(i + 1, '16.22', 'blue', [1, 2, 3, 4, 5], [])),
    ...Array.from({ length: 5 }, (_, i) => makeGame(i + 3, '16.23', 'blue', [1, 2, 3, 4, 5], [])),
  ]).map((game, i) => ({ ...game, startedAt: i < 2 ? `2025-06-0${i + 1}T10:00:00Z` : `2026-02-0${i - 1}T10:00:00Z` }));
  const shallow = buildTeamScoutingBrief({ ...yearIndex, scoutingGames: shallowGames }, 'enemy-team', { window: 'year-2026' });
  assert.equal(shallow.trends.status, 'ready', 'a 2-draft previous year still compares instead of being suppressed');
  assert.equal(shallow.trends.beforeLabel, '2025');
  assert.equal(shallow.trends.afterLabel, '2026');
  assert.equal(shallow.trends.beforeDrafts, 2);
  assert.equal(shallow.trends.afterDrafts, 5);
  assert.equal(shallow.trends.note, undefined, 'ready comparisons carry no limited-support note');
});

test('select-a-patch mode scopes briefs and trends to the selected patch vs its predecessor', () => {
  const dated = (games) => games.map((game, i) => ({ ...game, startedAt: `2026-02-${String(i + 1).padStart(2, '0')}T10:00:00Z` }));
  const patchGames = dated([
    ...Array.from({ length: 3 }, (_, i) => makeGame(i + 1, '16.22', 'blue', [2, 3, 4, 5, 6], [])),
    ...Array.from({ length: 5 }, (_, i) => makeGame(i + 4, '16.23', 'blue', [1, 2, 3, 4, 5], [])),
    { ...makeGame(9, undefined, 'blue', [1, 2, 3, 4, 5], []), patch: undefined },
  ]);
  const patchIndex = { ...index, patchesByRecency: ['16.23', '16.22'], scoutingGames: patchGames };

  assert.deepEqual(listScoutingPatches(patchIndex, 'enemy-team'), ['16.23', '16.22'], 'patches derive from team drafts in recency order, missing patch metadata excluded');
  assert.deepEqual(listScoutingPatches(patchIndex, 'missing-team'), []);

  const brief = buildTeamScoutingBrief(patchIndex, 'enemy-team', { window: 'all-patches', patch: '16.23' });
  assert.equal(brief.totalDrafts, 5, 'selected-patch drafts form the denominator');
  assert.equal(brief.patchWindow, 'Patch 26.23');
  assert.ok(brief.topPicks.every(({ rate }) => rate <= 100));
  assert.ok(brief.priorityPicks.every(({ averagePickSlot }) => averagePickSlot >= 1 && averagePickSlot <= 5));
  assert.equal(brief.trends.comparisonMode, 'patch');
  assert.equal(brief.trends.beforeLabel, '26.22', 'trends compare the selected patch against its predecessor, not a halves window');
  assert.equal(brief.trends.afterLabel, '26.23');
  assert.equal(brief.trends.beforeDrafts, 3);
  assert.equal(brief.trends.afterDrafts, 5);
  assert.equal(brief.trends.status, 'ready');
  assert.equal(brief.trends.rising[0]?.championId, 1, 'champion 1 enters only in the selected patch');

  const firstPatch = buildTeamScoutingBrief(patchIndex, 'enemy-team', { window: 'all-patches', patch: '16.22' });
  assert.equal(firstPatch.trends.status, 'limited', 'earliest patch has no predecessor to compare');
  assert.equal(firstPatch.trends.beforeLabel, 'NO PRIOR PATCH');
  assert.equal(firstPatch.trends.afterLabel, '26.22');
  assert.equal(firstPatch.trends.beforeDrafts, 0);
  assert.equal(firstPatch.trends.afterDrafts, 3);
  assert.match(firstPatch.trends.note, /needs a prior patch/);
});

test('one-draft windows still produce patch trends and priority timing without suppression', () => {
  const dated = (games) => games.map((game, i) => ({ ...game, startedAt: `2026-02-0${i + 1}T10:00:00Z` }));
  const tinyIndex = {
    ...index,
    patchesByRecency: ['16.23', '16.22'],
    scoutingGames: dated([
      makeGame(51, '16.22', 'blue', [2, 3, 4, 5, 6], []),
      makeGame(52, '16.23', 'blue', [1, 2, 3, 4, 5], []),
    ]),
  };

  const brief = buildTeamScoutingBrief(tinyIndex, 'enemy-team', { window: 'latest-patch' });
  assert.equal(brief.totalDrafts, 1);
  assert.equal(brief.trends.status, 'ready', '1v1 patch comparison is not suppressed by sample size');
  assert.equal(brief.trends.beforeLabel, '26.22');
  assert.equal(brief.trends.afterLabel, '26.23');
  assert.equal(brief.trends.rising[0]?.championId, 1);
  assert.equal(brief.trends.rising[0]?.deltaPp, 100);
  assert.ok(brief.trends.rising.every(({ beforeRate, afterRate }) => beforeRate <= 100 && afterRate <= 100));

  const singleDraft = buildTeamScoutingBrief(tinyIndex, 'enemy-team', { window: 'year-2026' });
  assert.equal(singleDraft.totalDrafts, 2);
  assert.equal(singleDraft.priorityPicks.length, 5, 'single-appearance champions appear in priority timing');
  assert.deepEqual(singleDraft.priorityPicks.map(({ averagePickSlot }) => averagePickSlot), [1, 1.5, 2.5, 3.5, 4.5], 'team-relative slots average each champion appearances within 1-5');
  assert.ok(singleDraft.savedForLast.every(({ averagePickSlot }) => averagePickSlot >= 1 && averagePickSlot <= 5));

  const emptyYear = buildTeamScoutingBrief(tinyIndex, 'enemy-team', { window: 'year-2030' });
  assert.equal(emptyYear.totalDrafts, 0);
  assert.equal(emptyYear.trends.status, 'unavailable');
  assert.deepEqual(emptyYear.priorityPicks, []);
  assert.ok(!JSON.stringify(emptyYear).includes('NaN'), 'zero-draft briefs serialize without NaN');
});

test('per-role pick counts partition the slice total without dropping JUNGLE', () => {
  const picks = [
    { championId: 11, count: 4, rate: 100 },
    { championId: 12, count: 4, rate: 100 },
    { championId: 13, count: 4, rate: 100 },
    { championId: 14, count: 4, rate: 100 },
    { championId: 15, count: 4, rate: 100 },
    { championId: 16, count: 3, rate: 75 },
    { championId: 17, count: 2, rate: 50 },
  ];
  const observed = {
    11: { Top: 4 }, 12: { Jungle: 4 }, 13: { Mid: 4 }, 14: { Bot: 4 }, 15: { Support: 4 },
    16: { Top: 2, Jungle: 1 }, 17: { Jungle: 2 },
  };
  const select = (filter) => selectScoutingPicksByRole(picks, { filter, observedRoleGamesByChampion: observed });

  assert.deepEqual(select('Jungle').map(({ pick }) => pick.championId), [12, 17, 16], 'junglers beyond the old top-6 cap still surface under JUNGLE, multi-lane champion 16 included with its 1 Jungle game');
  const partitioned = ['Top', 'Jungle', 'Mid', 'Bot', 'Support']
    .flatMap((role) => select(role).map(({ resolvedRoles }) => resolvedRoles.find(({ role: lane }) => lane === role)?.games ?? 0));
  assert.equal(partitioned.reduce((sum, count) => sum + count, 0), picks.reduce((sum, { count }) => sum + count, 0), 'per-role attributed appearances sum to the slice total');
  assert.deepEqual(
    select('All Roles').map(({ pick }) => pick.championId),
    [11, 12, 13, 14, 15, 16, 17],
    'All Roles lists each champion once in unified descending count order (ties by championId); multi-lane champions additionally appear in their other lane tabs',
  );
});

test('does not present undated games as a latest recency window', () => {
  const undatedIndex = {
    ...index,
    scoutingGames: scoutingGames.map(({ startedAt, ...game }) => game),
  };
  const brief = buildTeamScoutingBrief(undatedIndex, 'enemy-team', { window: 'recent-10' });
  assert.equal(brief.status, 'window-unavailable');
  assert.match(brief.trends.note, /timestamps/);
});