import assert from 'node:assert/strict';
import test from 'node:test';
import { getDraftSequence } from './draftCore.ts';
import { buildTeamScoutingBrief } from './teamScouting.ts';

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
  assert.equal(latest.patchWindow, 'Patch 16.23');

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

test('does not present undated games as a latest recency window', () => {
  const undatedIndex = {
    ...index,
    scoutingGames: scoutingGames.map(({ startedAt, ...game }) => game),
  };
  const brief = buildTeamScoutingBrief(undatedIndex, 'enemy-team', { window: 'recent-10' });
  assert.equal(brief.status, 'window-unavailable');
  assert.match(brief.trends.note, /timestamps/);
});