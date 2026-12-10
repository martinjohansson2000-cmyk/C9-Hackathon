import assert from 'node:assert/strict';
import test from 'node:test';
import { getDraftSequence } from './draftCore.ts';
import { buildDraftApproach } from './draftApproach.ts';

const champions = new Map([
  [1, { id: 1, name: 'Champion One', roles: ['Top', 'Mid'] }],
  [2, { id: 2, name: 'Champion Two', roles: ['Jungle'] }],
  [3, { id: 3, name: 'Champion Three', roles: ['Bot', 'Support'] }],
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

test('builds deterministic forecast, comfort bans, contested picks, flex options, and history-backed denials', () => {
  const approach = buildDraftApproach({
    opponentBrief: brief({ teamId: 'red-team' }),
    coachedTeamBrief: brief({ teamId: 'own', topPicks: [{ championId: 2, count: 7, rate: 0.7 }], priorityPicks: [{ championId: 2, count: 7, rate: 0.7, averagePickSlot: 1.8 }] }),
    opponentProfile: {
      championPicks: { 1: 6, 2: 4 },
      playerChampionPicks: { 'player-1': { 1: 5, 2: 2 } },
      recentPlayerChampionPicks: { 'player-1': { 1: 2, 2: 1 } },
      playerGameCounts: { 'player-1': 12 }, playerNames: { 'player-1': 'Player One' },
    },
    coachedTeamProfile: { championPicks: { 2: 7, 3: 4 } },
    opponentRoster: [{ playerId: 'player-1', role: 'Mid' }],
    opponentScoutingGames: opponentScoutingGames(),
    championById: champions,
  });

  assert.equal(approach.status, 'ready');
  assert.equal(approach.confidence, 'strong');
  assert.equal(approach.opponentDrafts, 10);
  assert.match(approach.forecastSummary, /Across 10 indexed opponent drafts/);
  assert.match(approach.forecastSummary, /Champion Three/);
  assert.match(approach.forecastSummary, /not forecasts of the next action/);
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
  assert.equal(approach.duoDisruptions[0].championIds.join(','), '1,2');
  assert.equal(approach.priorityPicks[0].championId, 2);
  assert.equal(approach.earlyPicks[0].averagePickSlot, 1.8);
  assert.ok(approach.flexOptions.some(({ championId }) => championId === 3));
  assert.equal(approach.keyDenials[0].championId, 1);
  assert.deepEqual(approach.roleEligibility.find(({ role }) => role === 'Mid'), {
    role: 'Mid', opponentChampionCount: 1, opponentPoolSize: 2, coachedChampionCount: 0, coachedPoolSize: 2,
  });
  assert.ok(approach.keyDraftRisks.some((risk) => risk.includes('blind-pick safety')));
  assert.equal(approach.counterEvidenceAvailable, false);
  assert.equal(approach.winConditionEvidenceAvailable, false);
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
  assert.match(limited.forecastSummary, /no repeated ban or pick-slot tendency/i);
  assert.deepEqual(limited.phaseOneBanPressure, { indexedDrafts: 0, candidates: [] });
  assert.deepEqual(limited.phaseTwoBanPressure, { indexedDrafts: 0, candidates: [] });
  assert.ok(limited.keyDraftRisks.some((risk) => risk.includes('Coverage is limited')));

  const unavailable = buildDraftApproach({
    opponentBrief: brief({ totalDrafts: 0, topPicks: [], topBans: [], commonDuos: [], priorityPicks: [], savedForLast: [] }),
    coachedTeamBrief: brief({ totalDrafts: 0, topPicks: [], topBans: [], commonDuos: [], priorityPicks: [], savedForLast: [] }),
    championById: champions,
  });
  assert.equal(unavailable.status, 'unavailable');
  assert.match(unavailable.forecastSummary, /No indexed opponent drafts/);
  assert.ok(unavailable.keyDraftRisks.length > 0);
  assert.equal(unavailable.counterEvidenceAvailable, false);
});