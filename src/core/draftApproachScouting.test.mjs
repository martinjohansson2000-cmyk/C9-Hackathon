import assert from 'node:assert/strict';
import test from 'node:test';
import { createPatchBalanceFeed, loadPatchBalanceFeed, lookupChampionPatchPrior, lookupPatchBalanceEntry, calculatePatchPriorInfluence } from './patchBalanceFeed.ts';
import { buildDraftApproachSampleLadder } from './teamScouting.ts';
import { normalizeMatchupEdge } from './patchMeta.ts';
import { buildDraftApproachBoard, classifyChampionContribution } from './draftApproachScouting.ts';

function makeGame(gameId, patch, bluePicks = [1, 2], redPicks = [3, 4], winnerTeamId = 'blue-team', event = 'LCK Spring 2026') {
  const actions = [];
  let sequenceNumber = 1;
  for (const [side, teamId, picks] of [['blue', 'blue-team', bluePicks], ['red', 'red-team', redPicks]]) {
    picks.slice(0, 5).forEach((championId, index) => {
      actions.push({ sequenceNumber: sequenceNumber++, teamId, side, type: 'pick', championId, pickSlot: index + 1 });
    });
  }
  return { seriesId: `series-${gameId}`, gameId, gameNumber: 1, patch, event, winnerTeamId, actions };
}

function makeIndex(games, patchesByRecency = ['26.24', '26.23']) {
  return {
    version: 4, generatedAt: '2026-01-01T00:00:00Z', completedGames: games.length, indexedGames: games.length,
    patchesByRecency, turns: {}, objectiveGames: [], scoutingGames: games,
  };
}

const champions = new Map([
  [1, { id: 1, name: 'Jinx', title: 'The Loose Cannon', roles: ['Bot'], region: 'Human', image: '' }],
  [2, { id: 2, name: 'Ornn', title: 'The Fire Below the Mountain', roles: ['Top'], region: 'Other', image: '' }],
  [3, { id: 3, name: 'Nautilus', title: 'The Titan of the Depths', roles: ['Support'], region: 'Other', image: '' }],
  [4, { id: 4, name: 'Ahri', title: 'The Nine-Tailed Fox', roles: ['Mid'], region: 'Spirit', image: '' }],
]);

test('patch-balance registry normalizes Data Dragon aliases and clamps prior influence through eight games', () => {
  const feed = createPatchBalanceFeed({
    '15.1': {
      champions: [{ championId: 1, direction: 'buff', impactScore: 4, coachTag: 'Q CD BUFF' }],
      systemShifts: [{ direction: 'system_buff', impactScore: 0.5, coachTag: 'ITEM SYSTEM BUFF' }],
    },
  });

  assert.equal(lookupChampionPatchPrior(feed, '25.S1.1', 1)?.impactScore, 1);
  assert.equal(lookupChampionPatchPrior(feed, '15.1', 1)?.coachTag, 'Q CD BUFF');
  assert.equal(lookupChampionPatchPrior(feed, '26.24', 1), undefined);
  assert.deepEqual([0, 2, 4, 8].map((games) => calculatePatchPriorInfluence({ championId: 1, direction: 'buff', impactScore: 1, coachTag: 'Q CD BUFF' }, games)), [8, 6, 4, 0]);
  assert.deepEqual([0, 2, 8].map((games) => calculatePatchPriorInfluence({ championId: 1, direction: 'nerf', impactScore: -1, coachTag: 'Q CD NERF' }, games)), [-8, -6, 0]);
});

test('built-in patch priors and item-system shifts are sourced from the official selected-patch notes', () => {
  const feed = loadPatchBalanceFeed();
  const entry = lookupPatchBalanceEntry(feed, '26.24');
  assert.match(entry.sourceUrl, /^https:\/\/www\.leagueoflegends\.com\//);
  assert.equal(lookupChampionPatchPrior(feed, '26.24', 130)?.coachTag, 'Q DMG BUFF');
  assert.equal(entry.systemShifts[0].coachTag, 'ICEBORN +5 AH');
  assert.equal(lookupChampionPatchPrior(feed, '26.23', 130), undefined);
});

test('automatic sample ladder uses current patch plus a half-weight previous patch only below eight current games', () => {
  const games = [
    makeGame('current-1', '26.24'), makeGame('current-2', '26.24'),
    makeGame('previous-1', '26.23'), makeGame('previous-2', '26.23'), makeGame('previous-3', '26.23'),
  ];
  const ladder = buildDraftApproachSampleLadder(makeIndex(games), 'blue-team', '26.24', 'blue', 'blue');
  assert.equal(ladder.currentTeamGames.length, 2);
  assert.equal(ladder.previousTeamGames.length, 3);
  assert.equal(ladder.previousTeamGames[0].weight, 0.5);
  assert.equal(ladder.previousTeamGames[0].sourcePatch, '26.23');
  assert.equal(ladder.currentTeamGames[0].weight, 1.2);
  assert.equal(ladder.currentTeamGames[0].sourcePatch, '26.24');

  const eightCurrent = Array.from({ length: 8 }, (_, index) => makeGame(`current-${index}`, '26.24'));
  const full = buildDraftApproachSampleLadder(makeIndex([...eightCurrent, ...games.slice(2)]), 'blue-team', '26.24', 'blue', 'blue');
  assert.equal(full.currentTeamGames.length, 8);
  assert.equal(full.previousTeamGames.length, 0);
});

test('normalized same-role matchup edge subtracts patch baselines and smooths sparse evidence to neutral', () => {
  assert.equal(normalizeMatchupEdge(0.65, 0.55, 0.55, 4), 2.5);
  assert.equal(normalizeMatchupEdge(0.9, 0.5, 0.5, 0), 0);
});

test('Draft Approach opener uses a bounded projected lift when a frequent same-role counter is nerfed', () => {
  const games = Array.from({ length: 10 }, (_, index) => makeGame(
    `counter-ripple-${index}`, '26.23', [2, 4], [1, 3], 'red-team',
  ));
  const teamProfiles = {
    'blue-team': {
      championRoleGames: { 2: { Top: 10 } },
      championRoleGamesByGame: Object.fromEntries(games.map((game) => [game.gameId, { 2: { Top: 1 } }])),
    },
    'red-team': {
      championRoleGames: { 1: { Top: 10 } },
      championRoleGamesByGame: Object.fromEntries(games.map((game) => [game.gameId, { 1: { Top: 1 } }])),
    },
  };
  const championById = new Map([...champions].filter(([id]) => id === 1 || id === 2).map(([id, champion]) => [id, {
    ...champion,
    roles: id === 1 || id === 2 ? ['Top'] : champion.roles,
  }]));
  const board = buildDraftApproachBoard({
    index: makeIndex(games, ['26.23']), selectedPatch: '26.24', ourTeamId: 'blue-team', opponentTeamId: 'red-team',
    ourTeamName: 'Blue Org', opponentTeamName: 'Red Org', coachingSide: 'blue', ourRegion: 'LCK', opponentRegion: 'LEC',
    championById, teamProfiles,
    patchBalanceFeed: createPatchBalanceFeed({
      '26.24': { champions: [{ championId: 1, direction: 'nerf', impactScore: -1, coachTag: 'COUNTER NERF' }] },
    }),
  });
  const counteredPick = board.opening.options.flatMap(({ picks }) => picks).find(({ championId }) => championId === 2);

  assert.ok(counteredPick, 'the countered team comfort pick remains available in the opening blueprint');
  assert.ok(counteredPick.matchupRipplePp > 0 && counteredPick.matchupRipplePp <= 3);
  const visit = (value) => {
    if (typeof value === 'number') assert.ok(Number.isFinite(value));
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(board);
  assert.doesNotMatch(JSON.stringify(board), /NaN|Infinity|undefined/);
});

test('Draft Approach excludes lower-tier and unknown events from samples, pools, and role evidence', () => {
  const tierOneGames = [makeGame('tier-one-prior', '26.24', [1, 2], [3, 4])];
  const lowerTierGames = [
    makeGame('tier-two-current', '26.25', [4, 1], [2, 3], 'red-team', 'HLL 2026'),
    makeGame('unknown-current', '26.25', [3, 4], [1, 2], 'blue-team', 'Regional Invitational'),
    { ...makeGame('missing-event-current', '26.25', [2, 4], [1, 3], 'red-team'), event: undefined },
  ];
  const profilesFor = (games) => Object.fromEntries(['blue-team', 'red-team'].map((teamId) => {
    const championRoleGames = {};
    const championRoleGamesByGame = {};
    for (const game of games) {
      const byChampion = {};
      game.actions.filter((action) => action.teamId === teamId && action.type === 'pick').forEach((action, index) => {
        const role = ['Top', 'Mid', 'Bot', 'Support', 'Jungle'][index];
        byChampion[action.championId] = { [role]: 1 };
        championRoleGames[action.championId] ??= {};
        championRoleGames[action.championId][role] = (championRoleGames[action.championId][role] ?? 0) + 1;
      });
      championRoleGamesByGame[game.gameId] = byChampion;
    }
    return [teamId, { championRoleGames, championRoleGamesByGame }];
  }));
  const allGames = [...tierOneGames, ...lowerTierGames];
  const commonInput = {
    selectedPatch: '26.25', ourTeamId: 'blue-team', opponentTeamId: 'red-team',
    ourTeamName: 'Blue Org', opponentTeamName: 'Red Org', coachingSide: 'blue',
    ourRegion: 'LCK', opponentRegion: 'LEC', championById: champions,
    patchBalanceFeed: createPatchBalanceFeed({}),
  };
  const tierOneOnlyBoard = buildDraftApproachBoard({
    ...commonInput,
    index: makeIndex(tierOneGames, ['26.25', '26.24']),
    teamProfiles: profilesFor(tierOneGames),
  });
  const mixedTierBoard = buildDraftApproachBoard({
    ...commonInput,
    index: makeIndex(allGames, ['26.25', '26.24']),
    teamProfiles: profilesFor(allGames),
  });

  assert.equal(mixedTierBoard.sample.selectedPatchGames, 0, 'lower-tier-only patch is still reported as 0G');
  assert.equal(mixedTierBoard.sample.baselinePatch, '26.24', 'Tier 2+ patch cannot become the baseline');
  assert.equal(mixedTierBoard.sample.ourCurrentPatchGames, 0);
  assert.equal(mixedTierBoard.sample.opponentCurrentPatchGames, 0);
  assert.deepEqual(mixedTierBoard, tierOneOnlyBoard, 'lower-tier and unknown games and their per-game roles cannot alter Coach recommendations');
  assert.doesNotMatch(JSON.stringify(mixedTierBoard), /NaN|Infinity|undefined/);
});

test('Draft Approach opening combines item-system exposure estimates and recorded team-pool synergy', () => {
  const games = Array.from({ length: 20 }, (_, index) => {
    const pairGames = index < 10;
    const game = makeGame(
      `pool-fit-${index}`, '26.23',
      pairGames ? [1, 2] : [5, 6], [3, 4],
      pairGames ? (index < 8 ? 'blue-team' : 'red-team') : (index < 12 ? 'blue-team' : 'red-team'),
    );
    game.source = 'grid';
    game.seasonYear = 2026;
    game.startedAt = `2026-03-${String(index + 1).padStart(2, '0')}T10:00:00Z`;
    game.hasItemData = true;
    game.itemParticipants = game.actions.filter((action) => action.type === 'pick').map((action) => ({
      championId: action.championId,
      hasItemData: true,
      itemIds: [],
      itemNames: action.championId === 2 ? ['Test Item'] : [],
    }));
    return game;
  });
  const rolesByChampion = { 1: 'Top', 2: 'Top', 3: 'Support', 4: 'Mid', 5: 'Jungle', 6: 'Bot' };
  const teamProfiles = Object.fromEntries(['blue-team', 'red-team'].map((teamId) => {
    const championRoleGames = {};
    const championRoleGamesByGame = {};
    for (const game of games) {
      const byChampion = {};
      for (const action of game.actions.filter((entry) => entry.teamId === teamId && entry.type === 'pick')) {
        const role = rolesByChampion[action.championId];
        if (!role) continue;
        championRoleGames[action.championId] ??= {};
        championRoleGames[action.championId][role] = (championRoleGames[action.championId][role] ?? 0) + 1;
        byChampion[action.championId] = { [role]: 1 };
      }
      championRoleGamesByGame[game.gameId] = byChampion;
    }
    return [teamId, { championRoleGames, championRoleGamesByGame }];
  }));
  const feed = createPatchBalanceFeed({
    '26.24': { champions: [], systemShifts: [{
      direction: 'system_buff', impactScore: 1, coachTag: 'ITEM SYSTEM BUFF', itemName: 'Test Item',
      changeType: 'system', affectedRoles: ['Top'],
    }] },
  });
  const board = buildDraftApproachBoard({
    index: makeIndex(games, ['26.23']), selectedPatch: '26.24', ourTeamId: 'blue-team', opponentTeamId: 'red-team',
    ourTeamName: 'Blue Org', opponentTeamName: 'Red Org', coachingSide: 'blue', ourRegion: 'LCK', opponentRegion: 'LEC',
    championById: champions, teamProfiles, patchBalanceFeed: feed,
  });
  const openingPicks = board.opening.options.flatMap(({ picks }) => picks);
  const projectedComfortPick = openingPicks.find(({ championId }) => championId === 2);

  assert.ok(board.patchBalance.systemExposureByChampion[2].deltaPp > 0);
  assert.ok(projectedComfortPick, 'the recorded top-lane comfort pick remains a B1 candidate');
  assert.ok(projectedComfortPick.systemExposurePp > 0);
  assert.ok(openingPicks.some(({ teamPoolFitPp }) => teamPoolFitPp > 0), 'historically successful duo fit affects candidate ranking');
  assert.ok(board.opening.options[0].synergyDeltaPp >= 0 && board.opening.options[0].synergyDeltaPp <= 3);
  assert.match(JSON.stringify(board), /PREDICTED SYSTEM EXPOSURE|systemExposureByChampion/);
  const visit = (value) => {
    if (typeof value === 'number') assert.ok(Number.isFinite(value));
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(board);
  assert.doesNotMatch(JSON.stringify(board), /NaN|Infinity|undefined/);
});

test('pre-draft briefing uses confirmed lane roles, paired outcomes, and side-specific plans', () => {
  const rolesByChampion = { 1: 'Bot', 2: 'Top', 3: 'Support', 4: 'Mid', 5: 'Jungle', 6: 'Top', 7: 'Jungle', 8: 'Mid', 9: 'Bot', 10: 'Support' };
  const roleChampions = new Map([...champions, ...[
    [5, { id: 5, name: 'Lee Sin', title: 'The Blind Monk', roles: ['Jungle'], region: 'Human', image: '' }],
    [6, { id: 6, name: 'Gnar', title: 'The Missing Link', roles: ['Top'], region: 'Yordle', image: '' }],
    [7, { id: 7, name: 'Vi', title: 'The Piltover Enforcer', roles: ['Jungle'], region: 'Human', image: '' }],
    [8, { id: 8, name: 'Syndra', title: 'The Dark Sovereign', roles: ['Mid'], region: 'Human', image: '' }],
    [9, { id: 9, name: 'Caitlyn', title: 'The Sheriff of Piltover', roles: ['Bot'], region: 'Human', image: '' }],
    [10, { id: 10, name: 'Lulu', title: 'The Fae Sorceress', roles: ['Support'], region: 'Yordle', image: '' }],
  ]]);
  const games = Array.from({ length: 8 }, (_, index) => {
    const game = makeGame(`briefing-${index}`, '26.24', [2, 5, 4, 1, 3], [6, 7, 8, 9, 10], index < 6 ? 'blue-team' : 'red-team');
    game.actions = [
      ...[2, 5, 4, 1, 3].map((championId, slot) => ({ sequenceNumber: slot + 1, teamId: 'blue-team', side: 'blue', type: 'pick', championId, pickSlot: slot + 1 })),
      ...[6, 7, 8, 9, 10].map((championId, slot) => ({ sequenceNumber: slot + 6, teamId: 'red-team', side: 'red', type: 'pick', championId, pickSlot: slot + 1 })),
    ];
    return game;
  });
  const teamProfiles = Object.fromEntries(['blue-team', 'red-team'].map((teamId) => {
    const championRoleGames = {};
    const championRoleGamesByGame = {};
    for (const game of games) {
      const byChampion = {};
      for (const action of game.actions.filter((entry) => entry.teamId === teamId)) {
        const role = rolesByChampion[action.championId];
        byChampion[action.championId] = { [role]: 1 };
        championRoleGames[action.championId] ??= {};
        championRoleGames[action.championId][role] = (championRoleGames[action.championId][role] ?? 0) + 1;
      }
      championRoleGamesByGame[game.gameId] = byChampion;
    }
    return [teamId, { championRoleGames, championRoleGamesByGame }];
  }));
  const sharedInput = {
    index: makeIndex(games, ['26.24']), selectedPatch: '26.24', ourTeamId: 'blue-team', opponentTeamId: 'red-team',
    ourTeamName: 'Blue Org', opponentTeamName: 'Red Org', ourRegion: 'LCK', opponentRegion: 'LEC',
    teamProfiles, championById: roleChampions, patchBalanceFeed: createPatchBalanceFeed({}),
  };
  const blue = buildDraftApproachBoard({ ...sharedInput, coachingSide: 'blue' });
  const red = buildDraftApproachBoard({ ...sharedInput, coachingSide: 'red' });

  assert.deepEqual(blue.roleBriefs.map(({ role }) => role), ['Top', 'Jungle', 'Mid', 'Bot', 'Support']);
  assert.deepEqual(blue.roleBriefs.map(({ comfortChampionIds }) => comfortChampionIds[0]), [6, 7, 8, 9, 10]);
  assert.ok(blue.roleBriefs.every(({ counter }) => counter?.outcomeGames === 8 && counter.edgePp > 0));
  assert.ok(blue.opponentDuoEvidence.some(({ lanePair }) => lanePair === 'Bot + Support'));
  assert.ok(blue.opponentDuoEvidence.some(({ lanePair }) => lanePair === 'Mid + Jungle'));
  assert.equal(blue.gamePlans.length, 3);
  assert.equal(blue.gamePlans[0].sideLabel, 'Blue Side');
  assert.match(blue.gamePlans[0].rationale, /B1/);
  assert.equal(red.gamePlans.length, 3);
  assert.equal(red.gamePlans[0].sideLabel, 'Red Side');
  assert.match(red.gamePlans[0].rationale, /R1\/R2/);
  assert.match(red.gamePlans[2].rationale, /R5/);
  assert.ok(blue.standouts.length >= 3 && blue.standouts.length <= 4);
  assert.doesNotMatch(JSON.stringify({ blue, red }), /NaN|Infinity|undefined|ALL-CAPS · DOT-SEPARATED/);

  const zeroGame = buildDraftApproachBoard({ ...sharedInput, selectedPatch: '26.25', coachingSide: 'blue' });
  assert.equal(zeroGame.sample.selectedPatchGames, 0);
  assert.equal(zeroGame.gamePlans.length, 3, 'a zero-game patch still yields conservative, evidence-bounded playbooks');
});

test('approach board accounts for actual first pick and Fearless-locked champions', () => {
  const games = Array.from({ length: 3 }, (_, index) => makeGame(`series-g${index}`, '26.24', [1, 2], [3, 4]));
  const board = buildDraftApproachBoard({
    index: makeIndex(games), selectedPatch: '26.24', ourTeamId: 'blue-team', opponentTeamId: 'red-team',
    ourTeamName: 'Blue Org', opponentTeamName: 'Red Org', coachingSide: 'blue', firstPickSide: 'red', lockedChampionIds: [3, 1],
    ourRegion: 'LCK', opponentRegion: 'LEC', championById: champions, patchBalanceFeed: createPatchBalanceFeed({}),
    teamProfiles: {
      'blue-team': {
        championRoleGames: { 1: { Bot: 3 }, 2: { Top: 3 } },
        championRoleGamesByGame: Object.fromEntries(games.map((game) => [game.gameId, { 1: { Bot: 1 }, 2: { Top: 1 } }])),
      },
      'red-team': {
        championRoleGames: { 3: { Support: 3 }, 4: { Mid: 3 } },
        championRoleGamesByGame: Object.fromEntries(games.map((game) => [game.gameId, { 3: { Support: 1 }, 4: { Mid: 1 } }])),
      },
    },
  });

  assert.equal(board.sample.firstPickSide, 'red');
  assert.deepEqual(board.sample.lockedChampionIds, [1, 3]);
  assert.equal(board.gamePlans.length, 3);
  assert.match(board.gamePlans[0].title, /Answer the first pick at B2\/B3/);
  assert.match(board.gamePlans[0].rationale, /Red Side picks first/);
  assert.equal(board.opening.slotLabel, 'BLUE B2/B3');
  assert.ok(board.opening.options.every((option) => option.label.startsWith('B2/B3')));
  for (const plan of board.gamePlans) {
    assert.ok(plan.priorityPickChampionIds.every((championId) => championId !== 1), 'locked champion is never a priority pick');
    assert.ok(plan.phaseOneBanChampionIds.every((championId) => championId !== 3), 'locked champion is never a ban target');
  }
  assert.ok(board.phaseOneBans.every((ban) => ban.championId !== 3));
  assert.ok(board.roleBriefs.every((entry) => !entry.comfortChampionIds.includes(1) && !entry.comfortChampionIds.includes(3)), 'role comfort excludes locked champions');
  assert.ok(board.ourDuoEvidence.every((entry) => entry.championIds.every((championId) => championId !== 1)));
  const supportBrief = board.roleBriefs.find((entry) => entry.role === 'Support');
  assert.equal(supportBrief.lockedComfort?.championId, 3, 'the opponent main support comfort is reported as locked from the earlier draft');
  assert.doesNotMatch(JSON.stringify(board.gamePlans), /NaN|undefined/);
});

test('champion contribution classifier returns all composition dimensions', () => {
  assert.deepEqual(classifyChampionContribution(champions.get(1)), {
    teamfightJob: 'DPS/Carry', damageProfile: 'AD', powerCurve: 'Scaling', draftEconomy: 'Counter-Pick / Resource',
    contributionTag: 'DPS/CARRY · AD · SCALING',
  });
  const engage = classifyChampionContribution(champions.get(3));
  assert.equal(engage.teamfightJob, 'Engage/Frontline');
  assert.equal(engage.draftEconomy, 'Blind-Safe');
});

test('approach board falls back from an empty selected patch without leaking invalid values or out-of-range scores', () => {
  const games = [makeGame('prior-1', '26.23'), makeGame('prior-2', '26.23'), makeGame('prior-3', '26.23')];
  const board = buildDraftApproachBoard({
    index: makeIndex(games), selectedPatch: '26.24', ourTeamId: 'blue-team', opponentTeamId: 'red-team',
    ourTeamName: 'Blue Org', opponentTeamName: 'Red Org', coachingSide: 'blue', ourRegion: 'LCK', opponentRegion: 'LEC',
    championById: champions,
    teamProfiles: {
      'blue-team': { championRoleGames: { 1: { Bot: 3 }, 2: { Top: 3 } }, championRoleGamesByGame: Object.fromEntries(games.map((game) => [game.gameId, { 1: { Bot: 1 }, 2: { Top: 1 } }])) },
      'red-team': { championRoleGames: { 3: { Support: 3 }, 4: { Mid: 3 } }, championRoleGamesByGame: Object.fromEntries(games.map((game) => [game.gameId, { 3: { Support: 1 }, 4: { Mid: 1 } }])) },
    },
    patchBalanceFeed: createPatchBalanceFeed({}),
  });

  assert.equal(board.sample.selectedPatchGames, 0);
  assert.equal(board.sample.baselinePatch, '26.23');
  assert.equal(board.sample.usedPatchFallback, true);
  assert.equal(board.sample.confidenceLabel, '0G Patch Fallback');
  assert.equal(board.sample.patchGapFrom, '26.23');
  assert.equal(board.sample.patchGapTo, '26.24');
  assert.equal(board.sample.calibrationMode, 'DEFAULT ±7pp PRIOR');
  for (const value of JSON.stringify(board).matchAll(/"(?:score|availabilityPercent|rate|percent|edgeScore)":([\d.]+)/g)) {
    assert.ok(Number(value[1]) >= 0 && Number(value[1]) <= 100, `${value[0]} is bounded`);
  }
  const visit = (value) => {
    if (typeof value === 'number') assert.ok(Number.isFinite(value));
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(board);
  assert.doesNotMatch(JSON.stringify(board), /NaN|Infinity|undefined/);
});

test('Draft Approach projects cumulative historical balance shifts and fades cold-start prior by eight team games', () => {
  const feed = createPatchBalanceFeed({
    '26.20': { champions: [] },
    '26.21': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'Q BUFF' }] },
    '26.22': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'W BUFF' }] },
    '26.23': { champions: [{ championId: 1, direction: 'nerf', impactScore: -0.5, coachTag: 'E NERF' }] },
    '26.24': { champions: [{ championId: 1, direction: 'buff', impactScore: 0.5, coachTag: 'R BUFF' }] },
  });
  const oldGames = [makeGame('old-1', '26.20'), makeGame('old-2', '26.20')];
  const input = {
    selectedPatch: '26.24', ourTeamId: 'blue-team', opponentTeamId: 'red-team',
    ourTeamName: 'Blue Org', opponentTeamName: 'Red Org', coachingSide: 'blue', ourRegion: 'LCK', opponentRegion: 'LEC',
    championById: champions, patchBalanceFeed: feed,
  };
  const coldStart = buildDraftApproachBoard({ ...input, index: makeIndex(oldGames) });
  assert.equal(coldStart.sample.patchGapFrom, '26.20');
  assert.equal(coldStart.sample.patchGapTo, '26.24');
  assert.equal(coldStart.sample.calibrationMode, 'DEFAULT ±7pp PRIOR');
  assert.equal(coldStart.patchBalance.priorInfluenceByChampion[1], 4.3203125, 'four patch changes sum with 0.75 recency decay to +4.32pp at the default elasticity');

  const eightCurrentGames = Array.from({ length: 8 }, (_, index) => makeGame(`new-${index}`, '26.24'));
  const mature = buildDraftApproachBoard({ ...input, index: makeIndex([...oldGames, ...eightCurrentGames]) });
  assert.equal(mature.sample.ourCurrentPatchGames, 8);
  assert.equal(mature.patchBalance.priorInfluenceByChampion[1], 0, 'the cold-start influence reaches zero at eight current-patch games');
});