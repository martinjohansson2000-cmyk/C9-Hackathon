import assert from 'node:assert/strict';
import test from 'node:test';
import { getDraftSequence } from './draftCore.ts';
import { buildPatchMatchupMatrix } from './patchMeta.ts';
import { buildDraftApproach } from './draftApproach.ts';

const champions = new Map([
  [1, { id: 1, name: 'Champion One', roles: ['Top', 'Mid'] }],
  [2, { id: 2, name: 'Champion Two', roles: ['Jungle'] }],
  [3, { id: 3, name: 'Champion Three', roles: ['Bot', 'Support'] }],
  [4, { id: 4, name: 'Champion Four', roles: ['Top'] }],
]);

function brief(overrides = {}) {
  return {
    status: 'ready', teamId: 'team', sideFilter: 'all', window: 'all-patches', patchWindow: '16.1–16.2',
    totalDrafts: 10, indexedTeamDrafts: 10, supportLevel: 'strong', minSample: 3,
    topPicks: [{ championId: 1, count: 6, rate: 0.6 }, { championId: 2, count: 4, rate: 0.4 }],
    topBans: [{ championId: 3, count: 5, rate: 0.5 }],
    trends: { status: 'ready', beforeLabel: '16.1', afterLabel: '16.2', beforeDrafts: 5, afterDrafts: 5, rising: [], falling: [] },
    priorityPicks: [{ championId: 1, count: 6, rate: 0.6, averagePickSlot: 2.2 }],
    savedForLast: [{ championId: 2, count: 4, rate: 0.4, averagePickSlot: 8.5 }],
    commonDuos: [{ championIds: [1, 2], count: 3, rate: 0.3 }],
    backToBackPicks: [],
    ...overrides,
  };
}

function opponentScoutingGames() {
  return [1, 2, 3].map((gameNumber) => ({
    seriesId: `series-${gameNumber}`,
    gameId: `game-${gameNumber}`,
    gameNumber,
    patch: '16.2',
    startedAt: `2026-01-0${gameNumber}T10:00:00Z`,
    actions: (() => {
      let pickSlot = 0;
      return getDraftSequence('blue').map(({ side, type }, index) => {
        const sequenceNumber = index + 1;
        if (type === 'pick') pickSlot += 1;
        const championId = type === 'pick'
          ? side === 'red' ? 101 + sequenceNumber : 201 + sequenceNumber
          : side === 'red' && sequenceNumber === 2 ? 3
            : side === 'red' && sequenceNumber === 13 ? 1
              : 300 + gameNumber * 20 + sequenceNumber;
        return { sequenceNumber, teamId: `${side}-team`, side, type, championId, ...(type === 'pick' ? { pickSlot } : {}) };
      });
    })(),
  }));
}

function counterMatrix({ counterId, comfortId, role, counterWins, games }) {
  const matrixGames = [];
  const rolePicks = [];
  for (let index = 0; index < games; index += 1) {
    const gameId = `counter-${counterId}-${comfortId}-${index}`;
    matrixGames.push({
      gameId,
      winnerTeamId: index < counterWins ? 'blue-team' : 'red-team',
      actions: [
        { side: 'blue', teamId: 'blue-team', type: 'pick', championId: counterId, pickSlot: 1 },
        { side: 'red', teamId: 'red-team', type: 'pick', championId: comfortId, pickSlot: 2 },
        { side: 'blue', teamId: 'blue-team', type: 'pick', championId: 9001, pickSlot: 3 },
        { side: 'red', teamId: 'red-team', type: 'pick', championId: 9002, pickSlot: 4 },
      ],
    });
    rolePicks.push(
      { gameId, teamId: 'blue-team', championId: counterId, role },
      { gameId, teamId: 'red-team', championId: comfortId, role },
    );
  }
  return buildPatchMatchupMatrix(matrixGames, rolePicks);
}

function matchupMatrix({ targetGames = 4, baselineGames = 4, ownSide = 'blue' } = {}) {
  const games = [];
  const rolePicks = [];
  const ownTeamId = ownSide === 'blue' ? 'blue-team' : 'red-team';
  const opponentTeamId = ownSide === 'blue' ? 'red-team' : 'blue-team';
  for (const [opponentChampionId, count, ownWins] of [[4, targetGames, 1], [2, baselineGames, 3]]) {
    for (let index = 0; index < count; index += 1) {
      const gameId = `match-${ownSide}-${opponentChampionId}-${index}`;
      const opponentSide = ownSide === 'blue' ? 'red' : 'blue';
      games.push({
        gameId,
        winnerTeamId: index < ownWins ? ownTeamId : opponentTeamId,
        actions: [
          { side: ownSide, teamId: ownTeamId, type: 'pick', championId: 1, pickSlot: 1 },
          { side: opponentSide, teamId: opponentTeamId, type: 'pick', championId: opponentChampionId, pickSlot: 2 },
          { side: ownSide, teamId: ownTeamId, type: 'pick', championId: 9001, pickSlot: 3 },
          { side: opponentSide, teamId: opponentTeamId, type: 'pick', championId: 9002, pickSlot: 4 },
        ],
      });
      rolePicks.push(
        { gameId, teamId: ownTeamId, championId: 1, role: 'Top' },
        { gameId, teamId: opponentTeamId, championId: opponentChampionId, role: 'Top' },
      );
    }
  }
  return buildPatchMatchupMatrix(games, rolePicks);
}

test('builds deterministic forecast, comfort bans, contested picks, flex options, and history-backed denials', () => {
  const approach = buildDraftApproach({
    opponentBrief: brief({ teamId: 'red-team' }),
    coachedTeamBrief: brief({ teamId: 'own', topPicks: [{ championId: 2, count: 7, rate: 0.7 }, { championId: 3, count: 1, rate: 0.1 }], priorityPicks: [{ championId: 2, count: 7, rate: 0.7, averagePickSlot: 1.8 }] }),
    opponentProfile: {
      championPicks: { 1: 999, 2: 4 },
      championRoleGames: { 1: { Mid: 3, Support: 1 } },
      playerChampionPicks: { 'player-1': { 1: 5, 2: 2 } },
      recentPlayerChampionPicks: { 'player-1': { 1: 2, 2: 1 } },
      recentPlayerGameCounts: { 'player-1': 2 },
      playerGameCounts: { 'player-1': 12 }, playerNames: { 'player-1': 'Player One' },
    },
    coachedTeamProfile: {
      championPicks: { 1: 999, 2: 7, 3: 4 },
      championRoleGames: { 2: { Jungle: 7 }, 3: { Bot: 2, Support: 2 } },
    },
    opponentRoster: [{ playerId: 'player-1', role: 'Mid' }],
    opponentScoutingGames: opponentScoutingGames(),
    championById: champions,
  });

  assert.equal(approach.status, 'ready');
  assert.equal(approach.confidence, 'strong');
  assert.equal(approach.opponentDrafts, 10);
  assert.match(approach.forecastSummary, /10 drafts/);
  assert.match(approach.forecastSummary, /Champion Three/);
  assert.match(approach.forecastSummary, /set the first rotation/);
  assert.match(approach.forecastSummary, /Phase 1 ban history includes Champion Three/);
  assert.match(approach.forecastSummary, /Phase 2 ban history includes Champion One/);
  assert.equal(approach.phaseOneBanPressure.indexedDrafts, 3);
  assert.deepEqual(approach.phaseOneBanPressure.candidates[0], { championId: 3, count: 3, rate: 100 });
  assert.deepEqual(approach.phaseTwoBanPressure.candidates[0], { championId: 1, count: 3, rate: 100 });
  assert.equal(approach.likelyBanPressure[0].championId, 3);
  assert.equal(approach.contestedPicks[0].championId, 2);
  assert.deepEqual(approach.pickOrderSwingPoints.map(({ championId }) => championId), [1, 2]);
  assert.equal(approach.comfortBanTargets[0].playerName, 'Player One');
  assert.equal(approach.comfortBanTargets[0].role, 'Mid');
  assert.equal(approach.comfortBanTargets[0].sampleSupport, 'low-sample');
  assert.equal(approach.comfortBanTargets[0].sampleWindow, 'recent-games');
  assert.equal(approach.duoDisruptions[0].championIds.join(','), '1,2');
  assert.equal(approach.priorityPicks[0].championId, 2);
  assert.equal(approach.priorityPicks[0].count, 7);
  assert.equal(approach.earlyPicks[0].averagePickSlot, 1.8);
  assert.ok(approach.flexOptions.some(({ championId }) => championId === 3));
  assert.equal(approach.keyDenials[0].championId, 1);
  assert.deepEqual(approach.keyDenials[0].roles, ['Mid', 'Support'], 'denial roles come from who played the champion, never the Top catalog tag');
  assert.deepEqual(approach.roleEligibility.find(({ role }) => role === 'Mid'), {
    role: 'Mid', opponentChampionCount: 1, opponentPoolSize: 2, coachedChampionCount: 0, coachedPoolSize: 2,
  });
  assert.equal(approach.roleEligibility.find(({ role }) => role === 'Support').opponentChampionCount, 1, 'the same champion also counts under Support from its Support-player games');
  assert.equal(approach.roleEligibility.find(({ role }) => role === 'Top').opponentChampionCount, 0, 'catalog Top alone never attributes the champion to Top');
  assert.ok(approach.keyDraftRisks.some((risk) => /same-role matchup records/i.test(risk)));
  assert.equal(approach.counterEvidenceAvailable, false);
  assert.equal(approach.winConditionEvidenceAvailable, false);
  assert.equal(approach.plan.keyThreat.playerName, 'Player One');
  assert.equal(approach.plan.keyThreat.confidence, 'low');
  assert.equal(approach.plan.winCondition.outcomeBacked, false);
  assert.equal(approach.plan.banPriorities.length, 0, 'thin comfort counts do not become ban calls');
  assert.ok(approach.plan.priorityLocksAndFlex.length <= 3);
  assert.ok(approach.plan.banPriorities.length <= 3);
});

test('window-scoped reads restrict player lanes to the brief slice when per-game tallies exist', () => {
  const approach = buildDraftApproach({
    opponentBrief: brief({
      teamId: 'red-team',
      gameIds: ['g1', 'g2'],
      topPicks: [{ championId: 1, count: 2, rate: 1 }],
      topBans: [],
      priorityPicks: [{ championId: 1, count: 2, rate: 1, averagePickSlot: 2 }],
      savedForLast: [],
      commonDuos: [],
    }),
    coachedTeamBrief: brief({ teamId: 'blue-team', topPicks: [], topBans: [], priorityPicks: [], savedForLast: [], commonDuos: [] }),
    opponentProfile: {
      championPicks: { 1: 11 },
      championRoleGames: { 1: { Mid: 2, Top: 9 } },
      championRoleGamesByGame: { g1: { 1: { Mid: 1 } }, g2: { 1: { Mid: 1 } }, 'g-outside': { 1: { Top: 9 } } },
    },
    championById: champions,
  });

  assert.deepEqual(approach.keyDenials[0].roles, ['Mid'], 'denial roles come only from in-slice player lanes');
  assert.equal(approach.roleEligibility.find(({ role }) => role === 'Mid').opponentChampionCount, 1);
  assert.equal(approach.roleEligibility.find(({ role }) => role === 'Top').opponentChampionCount, 0, 'nine all-time Top games outside the slice do not enter the window pool');

  const aggregateOnly = buildDraftApproach({
    opponentBrief: brief({
      teamId: 'red-team',
      gameIds: ['g1', 'g2'],
      topPicks: [{ championId: 1, count: 2, rate: 1 }],
      topBans: [],
      priorityPicks: [{ championId: 1, count: 2, rate: 1, averagePickSlot: 2 }],
      savedForLast: [],
      commonDuos: [],
    }),
    coachedTeamBrief: brief({ teamId: 'blue-team', topPicks: [], topBans: [], priorityPicks: [], savedForLast: [], commonDuos: [] }),
    opponentProfile: {
      championPicks: { 1: 11 },
      championRoleGames: { 1: { Mid: 2, Top: 9 } },
      championRoleGamesByGame: {},
    },
    championById: champions,
  });
  assert.deepEqual(aggregateOnly.keyDenials[0].roles, ['Top', 'Mid'], 'an empty per-game map is treated as absent and falls back to aggregate tallies (games-descending)');
});

test('excludes departed players from comfort calls while carrying active-player history across teams', () => {
  const approach = buildDraftApproach({
    opponentBrief: brief({ teamId: 'red-team' }),
    coachedTeamBrief: brief({ teamId: 'blue-team' }),
    opponentProfile: {
      championPicks: { 1: 20 },
      playerChampionPicks: { 'active-player': { 1: 2 }, 'departed-player': { 4: 20 } },
      recentPlayerChampionPicks: { 'active-player': { 1: 2 }, 'departed-player': { 4: 10 } },
      recentPlayerGameCounts: { 'active-player': 5, 'departed-player': 10 },
      playerGameCounts: { 'active-player': 7, 'departed-player': 20 },
      playerNames: { 'active-player': 'Current Starter', 'departed-player': 'Former Starter' },
    },
    opponentRoster: [{ playerId: 'active-player', role: 'Mid' }],
    opponentTeamName: 'Red Team',
    opponentPlayerHistory: {
      'active-player': {
        playerId: 'active-player', playerName: 'Current Starter', currentTeamId: 'red-team',
        currentTeamGames: 2, priorTeamGames: 5, currentTeamSeries: 1, priorTeamSeries: 4,
        recentAcquisition: true, gamesPlayed: 7, recentGames: 7,
        championPicks: { 1: 3 }, weightedChampionPicks: { 1: 2.5 }, recentChampionPicks: { 1: 2 },
        currentTeamChampionPicks: { 1: 1 }, priorTeamChampionPicks: { 1: 2 },
        championOutcomes: { 1: { games: 3, wins: 2 } }, rolesPlayed: { Mid: 2, Top: 5 },
      },
    },
    championById: champions,
  });

  assert.ok(approach.comfortBanTargets.length > 0);
  assert.ok(approach.comfortBanTargets.every(({ playerId }) => playerId === 'active-player'));
  const activeComfort = approach.comfortBanTargets.find(({ championId }) => championId === 1);
  assert.equal(activeComfort.playerName, 'Current Starter');
  assert.equal(activeComfort.currentTeamCount, 1);
  assert.equal(activeComfort.priorTeamCount, 2);
  assert.equal(activeComfort.currentTeamGames, 2);
  assert.equal(activeComfort.priorTeamGames, 5);
  assert.equal(activeComfort.recentAcquisition, true);
  assert.equal(approach.plan.keyThreat.playerName, 'Current Starter');
  assert.ok(approach.plan.keyThreat.proofMetrics.some((proof) => proof.includes('1 Red Team picks · 2 prior-team picks')));
});

test('uses the selected patch-window scouting counts instead of all-history profile pick totals', () => {
  const approach = buildDraftApproach({
    opponentBrief: brief({
      totalDrafts: 4,
      supportLevel: 'moderate',
      patchWindow: 'Patch 16.2',
      topPicks: [{ championId: 3, count: 2, rate: 50 }],
    }),
    coachedTeamBrief: brief({
      totalDrafts: 3,
      supportLevel: 'moderate',
      patchWindow: 'Patch 16.2',
      topPicks: [{ championId: 2, count: 1, rate: 33.3 }],
      priorityPicks: [],
    }),
    opponentProfile: { championPicks: { 1: 500 } },
    coachedTeamProfile: { championPicks: { 1: 600 } },
    championById: champions,
  });

  assert.equal(approach.patchWindow, 'Patch 16.2');
  assert.deepEqual(approach.keyDenials.map(({ championId, count }) => ({ championId, count })), [{ championId: 3, count: 2 }]);
  assert.deepEqual(approach.priorityPicks.map(({ championId, count }) => ({ championId, count })), [{ championId: 2, count: 1 }]);
});

test('caps the forecast confidence at the weaker of the two team sample windows', () => {
  const approach = buildDraftApproach({
    opponentBrief: brief({ supportLevel: 'strong', totalDrafts: 20 }),
    coachedTeamBrief: brief({ supportLevel: 'limited', totalDrafts: 1 }),
    championById: champions,
  });
  assert.equal(approach.confidence, 'limited');
});

test('reports limited or unavailable coverage instead of fabricating forecasts', () => {
  const limited = buildDraftApproach({
    opponentBrief: brief({ totalDrafts: 1, supportLevel: 'limited', topPicks: [], topBans: [], commonDuos: [], priorityPicks: [], savedForLast: [] }),
    coachedTeamBrief: brief({ totalDrafts: 0, topPicks: [], topBans: [], commonDuos: [], priorityPicks: [], savedForLast: [] }),
    championById: champions,
  });
  assert.equal(limited.status, 'limited');
  assert.equal(limited.confidence, 'limited');
  assert.deepEqual(limited.likelyBanPressure, []);
  assert.deepEqual(limited.comfortBanTargets, []);
  assert.match(limited.forecastSummary, /no repeated phase-ban or pick-slot pattern/i);
  assert.deepEqual(limited.phaseOneBanPressure, { indexedDrafts: 0, candidates: [] });
  assert.deepEqual(limited.phaseTwoBanPressure, { indexedDrafts: 0, candidates: [] });
  assert.ok(limited.keyDraftRisks.some((risk) => risk.includes('Only 1 opponent drafts')));

  const unavailable = buildDraftApproach({
    opponentBrief: brief({ totalDrafts: 0, topPicks: [], topBans: [], commonDuos: [], priorityPicks: [], savedForLast: [] }),
    coachedTeamBrief: brief({ totalDrafts: 0, topPicks: [], topBans: [], commonDuos: [], priorityPicks: [], savedForLast: [] }),
    championById: champions,
  });
  assert.equal(unavailable.status, 'unavailable');
  assert.match(unavailable.forecastSummary, /no indexed draft record/i);
  assert.ok(unavailable.keyDraftRisks.length > 0);
  assert.equal(unavailable.counterEvidenceAvailable, false);
});

test('builds conditional ban and objective cards only from sample-backed, side-aware observations', () => {
  const tacticalEvidence = {
    championPairs: {}, players: { 'player-1': { games: 12, wins: 9, weightedGames: 8, weightedWins: 6 } }, playerNames: {}, playerChampions: {},
  };
  const macroGames = Array.from({ length: 12 }, (_, index) => {
    const blueSecuresDragon = index < 6;
    const blueWins = index < 5 || index === 6;
    return {
      gameId: `macro-${index}`, winnerTeamId: blueWins ? 'blue-team' : 'red-team',
      team1Id: 'blue-team', team1Side: 'blue', team2Id: 'red-team', team2Side: 'red', weight: 1,
      teamChampionIds: { 'blue-team': [1], 'red-team': [2] },
      objectives: [{ kind: 'dragon', teamId: blueSecuresDragon ? 'blue-team' : 'red-team', atSeconds: 360 }],
    };
  });
  const input = {
    opponentBrief: brief({ teamId: 'red-team', totalDrafts: 12, topPicks: [{ championId: 4, count: 8, rate: 66.7 }], topBans: [{ championId: 4, count: 6, rate: 50 }] }),
    coachedTeamBrief: brief({ teamId: 'blue-team', totalDrafts: 12, topPicks: [{ championId: 1, count: 9, rate: 75 }], priorityPicks: [{ championId: 1, count: 9, rate: 75, averagePickSlot: 2 }] }),
    opponentProfile: {
      playerChampionPicks: { 'player-1': { 4: 8 } },
      recentPlayerChampionPicks: { 'player-1': { 4: 6 } },
      recentPlayerGameCounts: { 'player-1': 10 },
      playerGameCounts: { 'player-1': 12 }, playerNames: { 'player-1': 'Player One' },
    },
    coachedTeamProfile: { championRoleGames: { 1: { Top: 8 } }, championOutcomes: { 1: { games: 9, wins: 7, weightedGames: 7, weightedWins: 5 } } },
    opponentRoster: [{ playerId: 'player-1', role: 'Top' }],
    tacticalEvidence, macroGames, matchupMatrix: matchupMatrix(), coachingSide: 'blue',
    opponentTeamName: 'Red Org', coachedTeamName: 'Blue Org', championById: champions,
  };
  const before = JSON.stringify(input);
  const approach = buildDraftApproach(input);
  const conditional = approach.plan.banPriorities[0];

  assert.equal(conditional.banChampionId, 4);
  assert.equal(conditional.banType, 'COUNTER_PROTECTION');
  assert.equal(conditional.pairedTargetChampionId, 1);
  assert.deepEqual(conditional.conditionalMatchup, {
    role: 'Top', withTargetWinRate: 0.25, withoutTargetWinRate: 0.75, withTargetGames: 4, withoutTargetGames: 4,
    opponentWinRateVsTarget: 0.75, winRateDrop: 0.5,
  });
  assert.match(conditional.headline, /Ban Champion Four — protects Blue Org's Champion One lock/);
  assert.match(conditional.reason, /Across 4 same-role games/);
  assert.equal(conditional.proofMetrics.length, 3);
  assert.equal(conditional.confidence, 'medium');
  assert.equal(approach.plan.keyThreat.sampleSize, 10);
  assert.equal(approach.plan.keyThreat.confidence, 'high');
  assert.match(approach.plan.keyThreat.proofMetrics.join(' '), /75\.0% overall player WR \(9\/12G\)/);
  assert.equal(approach.plan.winCondition.outcomeBacked, true);
  assert.equal(approach.plan.winCondition.sampleSize, 12);
  assert.equal(approach.plan.winCondition.confidence, 'medium');
  assert.match(approach.plan.winCondition.headline, /dragon/i);
  assert.equal(JSON.stringify(input), before, 'draft and tactical input data is not mutated');

  const redApproach = buildDraftApproach({ ...input, coachingSide: 'red', matchupMatrix: matchupMatrix({ ownSide: 'red' }) });
  assert.equal(redApproach.plan.banPriorities[0].pairedTargetChampionId, 1);
  assert.equal(redApproach.plan.banPriorities[0].conditionalMatchup.withTargetWinRate, 0.25);
});

test('does not present conditional ban language when either same-role sample is below four games', () => {
  for (const matrix of [matchupMatrix({ targetGames: 3, baselineGames: 4 }), matchupMatrix({ targetGames: 4, baselineGames: 3 })]) {
    const approach = buildDraftApproach({
      opponentBrief: brief({ topBans: [{ championId: 4, count: 4, rate: 40 }] }),
      coachedTeamBrief: brief({ topPicks: [{ championId: 1, count: 5, rate: 50 }] }),
      opponentProfile: {
        playerChampionPicks: { 'player-1': { 4: 4 } }, playerGameCounts: { 'player-1': 8 },
        playerNames: { 'player-1': 'Player One' },
      },
      opponentRoster: [{ playerId: 'player-1', role: 'Top' }],
      matchupMatrix: matrix,
      coachingSide: 'blue', championById: champions,
    });
    assert.equal(approach.plan.banPriorities[0].pairedTargetChampionId, undefined);
    assert.equal(approach.plan.banPriorities[0].banType, 'MUST_BAN');
    assert.match(approach.plan.banPriorities[0].headline, /Must Ban Champion Four — .* has no proven answer in Top/);
    assert.equal(approach.plan.baitAndCounterOpportunities.length, 0);
  }
});

test('labels a global patch staple as patch-power denial only when the opponent has picked it', () => {
  const patchStats = {
    championId: 4, patchGamesTotal: 10, patchPickCount: 6, patchBanCount: 0, patchWins: 4,
    patchOutcomePicks: 6, patchPresenceRate: 0.6, patchWinRate: 4 / 6, patchAvgPickOrder: 3.5,
    patchTierLabel: 'Patch Power Pick',
  };
  const approach = buildDraftApproach({
    opponentBrief: brief({ topPicks: [{ championId: 4, count: 5, rate: 50 }], topBans: [] }),
    coachedTeamBrief: brief(),
    opponentProfile: { championPicks: {}, playerChampionPicks: {}, playerNames: {} },
    coachedTeamProfile: { championPicks: {} },
    patchMetaByChampion: {
      activePatch: '16.2', patches: ['16.2'], patchWindow: 'Patch 16.2', patchGamesTotal: 10,
      minimumPatchGames: 10, usedFallback: false, champions: { 4: patchStats },
    },
    opponentTeamName: 'Red Org',
    coachedTeamName: 'Blue Org',
    championById: champions,
  });
  const ban = approach.plan.banPriorities.find((entry) => entry.banChampionId === 4);
  assert.equal(ban.banType, 'PATCH_POWER_DENIAL');
  assert.match(ban.headline, /Ban Champion Four — denies a Patch 26\.02 power pick/);
  assert.equal(ban.proofMetrics.length, 3);

  const withoutOpponentUse = buildDraftApproach({
    opponentBrief: brief({ topPicks: [], topBans: [] }),
    coachedTeamBrief: brief(),
    patchMetaByChampion: {
      activePatch: '16.2', patches: ['16.2'], patchWindow: 'Patch 16.2', patchGamesTotal: 10,
      minimumPatchGames: 10, usedFallback: false, champions: { 4: patchStats },
    },
    championById: champions,
  });
  assert.equal(withoutOpponentUse.plan.banPriorities.some((entry) => entry.banChampionId === 4), false);
  assert.equal(withoutOpponentUse.plan.blindSpot.championId, 4);
  assert.match(withoutOpponentUse.plan.blindSpot.headline, /Blind Spot: Opponent has not solved Champion Four/);
  assert.equal(withoutOpponentUse.plan.blindSpot.opponentPickCount, 0);
  assert.equal(withoutOpponentUse.plan.blindSpot.proofMetrics.length, 3);
  assert.equal(approach.plan.blindSpot, null, 'a patch power pick the opponent already uses is a ban call, not a blind spot');
});

test('flags an overvalued comfort pick whose pool share runs far ahead of its patch presence', () => {
  const approach = buildDraftApproach({
    opponentBrief: brief({ topPicks: [{ championId: 1, count: 8, rate: 80 }] }),
    coachedTeamBrief: brief(),
    opponentProfile: {
      recentPlayerChampionPicks: { 'player-1': { 1: 8, 2: 2 } },
      recentPlayerGameCounts: { 'player-1': 10 },
      playerChampionPicks: { 'player-1': { 1: 8, 2: 2 } },
      playerGameCounts: { 'player-1': 10 },
      playerNames: { 'player-1': 'Player One' },
    },
    opponentRoster: [{ playerId: 'player-1', role: 'Top' }],
    patchMetaByChampion: {
      activePatch: '16.2', patches: ['16.2'], patchWindow: 'Patch 16.2', patchGamesTotal: 10,
      minimumPatchGames: 10, usedFallback: false, cohortLabel: '10 indexed Patch 16.2 games',
      champions: {
        1: {
          championId: 1, patchGamesTotal: 10, patchPickCount: 1, patchBanCount: 0, patchWins: 1,
          patchOutcomePicks: 1, patchPresenceRate: 0.1, patchWinRate: 1, patchAvgPickOrder: 2,
          patchTierLabel: 'Pocket / Comfort Pick',
        },
      },
    },
    championById: champions,
  });
  assert.ok(approach.plan.keyThreat.overvaluedComfort);
  assert.ok(approach.plan.keyThreat.overvaluedComfort.delta > 0.69);
  assert.equal(approach.plan.keyThreat.overvaluedComfort.cohortPresenceRate, 0.1);
});

test('uses recency-weighted player pool counts when recent pick history has no matching denominator', () => {
  const approach = buildDraftApproach({
    opponentBrief: brief({ topPicks: [{ championId: 1, count: 4, rate: 40 }] }),
    coachedTeamBrief: brief(),
    opponentProfile: {
      recentPlayerChampionPicks: { 'player-1': { 1: 9 } },
      weightedPlayerChampionPicks: { 'player-1': { 1: 4.2 } },
      playerChampionPicks: { 'player-1': { 1: 11 } },
      weightedPlayerGames: { 'player-1': 8.5 }, playerGameCounts: { 'player-1': 20 },
      playerNames: { 'player-1': 'Player One' },
    },
    opponentRoster: [{ playerId: 'player-1', role: 'Top' }],
    championById: champions,
  });

  assert.equal(approach.comfortBanTargets[0].sampleWindow, 'recency-weighted');
  assert.equal(approach.comfortBanTargets[0].rawCount, 11);
  assert.equal(approach.comfortBanTargets[0].weightedCount, 4.2);
  assert.equal(approach.comfortBanTargets[0].playerGames, 20);
  assert.match(approach.plan.keyThreat.proofMetrics[0], /4\.2 weighted Champion One picks · 11 total/);
  assert.match(approach.plan.keyThreat.proofMetrics[1], /20 all-history player games/);
});

const baitChampions = new Map([
  ...champions,
  [5, { id: 5, name: 'Champion Five', roles: ['Jungle'] }],
]);

function baitScenario(counterWins, coachingSide = 'red') {
  return buildDraftApproach({
    opponentBrief: brief({
      teamId: 'blue-team',
      topPicks: [{ championId: 5, count: 6, rate: 60 }, { championId: 2, count: 2, rate: 20 }],
      topBans: [],
    }),
    coachedTeamBrief: brief({
      teamId: 'red-team',
      topPicks: [{ championId: 1, count: 6, rate: 60 }, { championId: 2, count: 5, rate: 50 }, { championId: 3, count: 4, rate: 40 }],
      priorityPicks: [{ championId: 1, count: 6, rate: 60, averagePickSlot: 2 }],
    }),
    opponentProfile: {
      recentPlayerChampionPicks: { 'player-1': { 5: 6, 2: 1 } },
      recentPlayerGameCounts: { 'player-1': 10 },
      playerChampionPicks: { 'player-1': { 5: 6, 2: 1 } },
      playerGameCounts: { 'player-1': 10 },
      playerNames: { 'player-1': 'Player One' },
    },
    coachedTeamProfile: {
      championPicks: { 1: 6, 2: 5, 3: 4 },
      championRoleGames: { 1: { Top: 6 }, 2: { Jungle: 5 }, 3: { Bot: 2, Support: 2 } },
      championOutcomes: { 2: { games: 5, wins: 4, weightedGames: 5, weightedWins: 4 } },
    },
    opponentRoster: [{ playerId: 'player-1', role: 'Jungle' }],
    matchupMatrix: counterMatrix({ counterId: 2, comfortId: 5, role: 'Jungle', counterWins, games: 5 }),
    coachingSide,
    opponentTeamName: 'Blue Org',
    coachedTeamName: 'Red Org',
    championById: baitChampions,
  });
}

test('leaves a verified-counter comfort pick open as a bait & counter trap on Red side', () => {
  const approach = baitScenario(4);
  assert.equal(approach.plan.baitAndCounterOpportunities.length, 1);
  const opportunity = approach.plan.baitAndCounterOpportunities[0];
  assert.equal(opportunity.opponentChampionId, 5);
  assert.equal(opportunity.counterChampionId, 2);
  assert.equal(opportunity.turnSlot, 'R3 / R5');
  assert.equal(approach.plan.banPriorities.some((entry) => entry.banChampionId === 5), false, 'the baited comfort pick does not waste a ban slot');

  const baitLock = approach.plan.priorityLocksAndFlex.find((entry) => entry.strategicRole === 'BAIT & COUNTER');
  assert.ok(baitLock);
  assert.equal(baitLock.championId, 2);
  assert.match(baitLock.headline, /Leave Player One's Champion Five open — counter on R3 \/ R5 with Champion Two/);
  assert.match(baitLock.proofMetrics[0], /80\.0% WR into Champion Five \(5G\)/);

  const roles = approach.plan.priorityLocksAndFlex.map((entry) => entry.strategicRole);
  assert.equal(new Set(roles).size, roles.length, 'lock cards carry distinct strategic jobs');
  assert.equal(approach.plan.priorityLocksAndFlex[0].strategicRole, 'EARLY ANCHOR');
  assert.equal(approach.plan.priorityLocksAndFlex[0].turnSlot, 'R1/R2');
});

test('moves the bait & counter window to B4/B5 when coaching Blue side', () => {
  const approach = baitScenario(4, 'blue');
  assert.equal(approach.plan.baitAndCounterOpportunities[0].turnSlot, 'B4/B5');
  assert.equal(approach.plan.priorityLocksAndFlex[0].turnSlot, 'B1');
  const baitLock = approach.plan.priorityLocksAndFlex.find((entry) => entry.strategicRole === 'BAIT & COUNTER');
  assert.match(baitLock.headline, /counter on B4\/B5 with Champion Two/);
});

test('escalates a comfort pick with no verified counter to a must-ban', () => {
  const approach = baitScenario(1);
  assert.equal(approach.plan.baitAndCounterOpportunities.length, 0);
  const ban = approach.plan.banPriorities.find((entry) => entry.banChampionId === 5);
  assert.equal(ban.banType, 'MUST_BAN');
  assert.match(ban.headline, /Must Ban Champion Five — Red Org has no proven answer in Jungle/);
  assert.match(ban.reason, /no matchup-verified answer into Champion Five on a later R3 \/ R5 slot/);
});

test('escalates a multi-role flex comfort pick even when a same-role counter exists', () => {
  const approach = buildDraftApproach({
    opponentBrief: brief({ teamId: 'blue-team', topPicks: [{ championId: 1, count: 6, rate: 60 }], topBans: [] }),
    coachedTeamBrief: brief({
      teamId: 'red-team',
      topPicks: [{ championId: 4, count: 6, rate: 60 }, { championId: 2, count: 3, rate: 30 }],
    }),
    opponentProfile: {
      recentPlayerChampionPicks: { 'player-1': { 1: 6, 2: 1 } },
      recentPlayerGameCounts: { 'player-1': 10 },
      playerChampionPicks: { 'player-1': { 1: 6, 2: 1 } },
      playerGameCounts: { 'player-1': 10 },
      playerNames: { 'player-1': 'Player One' },
    },
    coachedTeamProfile: {
      championPicks: { 4: 6, 2: 3 },
      championRoleGames: { 4: { Top: 6 }, 2: { Jungle: 3 } },
    },
    opponentRoster: [{ playerId: 'player-1', role: 'Top' }],
    matchupMatrix: counterMatrix({ counterId: 4, comfortId: 1, role: 'Top', counterWins: 4, games: 5 }),
    coachingSide: 'red',
    opponentTeamName: 'Blue Org',
    coachedTeamName: 'Red Org',
    championById: champions,
  });
  assert.equal(approach.plan.baitAndCounterOpportunities.length, 0, 'a flex can dodge a single held counter in turn order');
  const ban = approach.plan.banPriorities.find((entry) => entry.banChampionId === 1);
  assert.equal(ban.banType, 'MUST_BAN');
  assert.match(ban.reason, /flexes across Top \/ Mid/);
});