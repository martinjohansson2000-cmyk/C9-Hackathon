import assert from 'node:assert/strict';
import test from 'node:test';
import { getDraftSequence } from './draftCore.ts';
import { buildTeamScoutingBrief, catalogueScoutingPicks, resolveScoutingPickRole, selectScoutingPicksByRole } from './teamScouting.ts';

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

test('falls back to labeled dated halves when there is no supported prior patch', () => {
  const samePatchGames = scoutingGames.map((game, index) => ({
    ...game,
    seriesId: `single-patch-series-${index}`,
    gameId: `single-patch-game-${index}`,
    patch: '16.23',
  }));
  const samePatchIndex = { ...index, patchesByRecency: ['16.23'], scoutingGames: samePatchGames };
  const brief = buildTeamScoutingBrief(samePatchIndex, 'enemy-team', { minSample: 3 });

  assert.equal(brief.trends.status, 'ready');
  assert.equal(brief.trends.beforeLabel, 'EARLIER HALF');
  assert.equal(brief.trends.afterLabel, 'RECENT HALF');
  assert.equal(brief.trends.beforeDrafts, 3);
  assert.equal(brief.trends.afterDrafts, 4);
  assert.match(brief.trends.note, /Patch comparison has limited depth/);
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
  assert.ok(brief.priorityPicks.every(({ averagePickSlot }) => averagePickSlot >= 1 && averagePickSlot <= 10));
  assert.ok(brief.savedForLast.every(({ averagePickSlot }) => averagePickSlot >= 1 && averagePickSlot <= 10));
});

test('averages chronological pick slots from first through tenth and honors minimum picks', () => {
  const red = buildTeamScoutingBrief(index, 'enemy-team', { side: 'red', window: 'all-patches', minPickSample: 2 });
  const early = red.priorityPicks.find(({ championId }) => championId === 1);
  const late = red.savedForLast.find(({ championId }) => championId === 8);

  assert.equal(early.averagePickSlot, 2);
  assert.equal(late.averagePickSlot, 10);
  assert.equal(late.count, 2);
  assert.equal(red.priorityPicks[0].championId, 1);
  assert.equal(red.savedForLast[0].championId, 8);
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

test('reports missing index, legacy index and unmapped team without invented zero-scoring profiles', () => {
  assert.equal(buildTeamScoutingBrief(undefined, 'enemy-team').status, 'missing-index');
  assert.equal(buildTeamScoutingBrief(index, undefined).status, 'unmapped-team');
  assert.equal(buildTeamScoutingBrief({ ...index, version: 3, scoutingGames: undefined }, 'enemy-team').status, 'refresh-required');
  assert.equal(buildTeamScoutingBrief({ ...index, scoutingGames: [] }, 'enemy-team').status, 'no-drafts');
});

test('orders TOP PICKS canonically by resolved role and filters to one role', () => {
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

  const all = selectScoutingPicksByRole(picks, { filter: 'All Roles', championRolesById, observedRoleGamesByChampion: observed });
  assert.deepEqual(all.map(({ pick }) => pick.championId), [1, 2, 3, 5, 6, 4], 'TOP -> JUNGLE -> MID -> ADC/BOT -> SUPPORT regardless of pick count');
  assert.deepEqual(all.map(({ resolvedRole }) => resolvedRole), ['Top', 'Jungle', 'Mid', 'Bot', 'Support', 'Support']);
  assert.equal(resolveScoutingPickRole(['Mid', 'Top'], { Mid: 6, Top: 2 }), 'Mid', 'observed team role wins over metadata order');
  assert.equal(resolveScoutingPickRole(['Mid', 'Top'], undefined), 'Top', 'metadata falls back to first canonical role');
  assert.equal(resolveScoutingPickRole(['Support', 'Top'], { Support: 5, Top: 1 }), 'Support');

  const midOnly = selectScoutingPicksByRole(picks, { filter: 'Mid', championRolesById, observedRoleGamesByChampion: observed });
  assert.deepEqual(midOnly.map(({ pick }) => pick.championId), [3]);

  const topOnly = selectScoutingPicksByRole(picks, { filter: 'Top', championRolesById, observedRoleGamesByChampion: observed });
  assert.deepEqual(topOnly.map(({ pick }) => pick.championId), [1], 'strict filtering: secondary-role metadata (Nautilus-style Support/Top, flex Mid/Top) never leaks into TOP');

  const supportOnly = selectScoutingPicksByRole(picks, { filter: 'Support', championRolesById, observedRoleGamesByChampion: observed });
  assert.deepEqual(supportOnly.map(({ pick }) => pick.championId), [6, 4], 'ranks stay contiguous within the filtered role');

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

test('brief carries every distinct pick in the slice so no lane is capped away', () => {
  const brief = buildTeamScoutingBrief(index, 'enemy-team', { side: 'all', window: 'all-patches' });
  const ids = brief.topPicks.map(({ championId }) => championId);
  assert.equal(new Set(ids).size, ids.length, 'distinct champions are not duplicated');
  assert.ok(ids.length > 6, 'full pick list exceeds the old display cap of 6');
  for (const championId of [1, 2, 3, 4, 5, 6, 7, 8]) assert.ok(ids.includes(championId), `champion ${championId} survives into the brief`);
  const totalPicks = brief.topPicks.reduce((sum, { count }) => sum + count, 0);
  assert.equal(totalPicks, brief.totalDrafts * 5, 'every team pick in the slice is accounted for');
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
  const championRolesById = new Map([
    [11, ['Top']],
    [12, ['Jungle']],
    [13, ['Mid']],
    [14, ['Bot']],
    [15, ['Support']],
    [16, ['Top', 'Jungle']],
    [17, ['Jungle']],
  ]);
  const observed = { 16: { Top: 2, Jungle: 1 }, 17: { Jungle: 2 } };
  const select = (filter) => selectScoutingPicksByRole(picks, { filter, championRolesById, observedRoleGamesByChampion: observed });

  assert.deepEqual(select('Jungle').map(({ pick }) => pick.championId), [12, 17], 'junglers beyond the old top-6 cap still surface under JUNGLE');
  const partitioned = ['Top', 'Jungle', 'Mid', 'Bot', 'Support']
    .flatMap((role) => select(role).map(({ pick }) => pick.count));
  assert.equal(partitioned.reduce((sum, count) => sum + count, 0), picks.reduce((sum, { count }) => sum + count, 0), 'per-role pick totals sum to the slice total');
  assert.deepEqual(
    select('All Roles').map(({ pick }) => pick.championId),
    [...select('Top'), ...select('Jungle'), ...select('Mid'), ...select('Bot'), ...select('Support')].map(({ pick }) => pick.championId),
    'All Roles ordering is the canonical concatenation of the per-role groups',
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