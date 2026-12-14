import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assessDraftCandidate,
  buildDraftMacroHandoff,
  buildDraftTacticalEvidence,
  compareDraftChampionMacroStates,
  effectiveSampleSize,
  estimatePlayerChampion,
  getPlayerSpecialty,
  reviewDraftMacroPlan,
  reviewDraftTactics,
} from './DraftTacticalAnalysis.ts';

const champions = [
  { id: 1, name: 'Mid A', title: '', roles: ['Mid'], region: '', image: '' },
  { id: 2, name: 'Mid B', title: '', roles: ['Mid'], region: '', image: '' },
  { id: 3, name: 'Bot A', title: '', roles: ['ADC'], region: '', image: '' },
  { id: 4, name: 'Support A', title: '', roles: ['Support'], region: '', image: '' },
  { id: 5, name: 'Flex', title: '', roles: ['Top', 'Mid'], region: '', image: '' },
];

const participants = [
  ...[1, 3, 4].map((championId) => ({ gameId: 'game-1', teamId: 'blue-team', championId })),
  ...[2, 5].map((championId) => ({ gameId: 'game-1', teamId: 'red-team', championId })),
];

const games = [{
  gameId: 'game-1',
  winnerTeamId: 'blue-team',
  team1Id: 'blue-team',
  team1Side: 'blue',
  team2Id: 'red-team',
  team2Side: 'red',
  weight: 0.8,
}];

test('builds observed champion-pair and role-tagged full-game results', () => {
  const evidence = buildDraftTacticalEvidence(participants, games, champions);

  assert.deepEqual(evidence.championPairs['3:4'], {
    games: 1,
    wins: 1,
    weightedGames: 0.8,
    weightedWins: 0.8,
    weightedGamesSquared: 0.6400000000000001,
  });
  assert.equal(evidence.laneMatchups['Mid:1:2'].games, 1);
  assert.equal(evidence.laneMatchups['Mid:1:2'].blueWins, 1);
  assert.equal(evidence.laneMatchups['Mid:1:5'], undefined);
  assert.deepEqual(evidence.champions['1'], {
    games: 1,
    wins: 1,
    weightedGames: 0.8,
    weightedWins: 0.8,
    weightedGamesSquared: 0.6400000000000001,
  });
  assert.equal(evidence.champions['2'].wins, 0);
});

test('effective sample size reflects unequal recency and patch weights with a legacy fallback', () => {
  const effective = effectiveSampleSize({ games: 2, weightedGames: 1, weightedGamesSquared: 0.82 });

  assert.ok(effective > 1 && effective < 2);
  assert.equal(effectiveSampleSize({ games: 3, weightedGames: 2 }), 2);
  assert.equal(effectiveSampleSize({ games: 3 }), 3);
});

test('uses observed combo and lane results as low-confidence context, not a win guarantee', () => {
  const evidence = buildDraftTacticalEvidence(participants, games, champions);
  const candidate = assessDraftCandidate(1, [3, 4], [2], 'blue', champions, evidence);
  const review = reviewDraftTactics(
    [{ role: 'Mid', championId: 1 }, { role: 'Bot', championId: 3 }, { role: 'Support', championId: 4 }],
    [{ role: 'Mid', championId: 2 }],
    champions,
    evidence,
  );

  assert.equal(candidate.reasons.length, 3);
  assert.ok(candidate.reasons.some((reason) => reason.includes('not a lane-win rate')));
  assert.equal(review.laneMatchups[0].role, 'Mid');
  assert.equal(review.laneMatchups[0].games, 1);
  assert.equal(review.botDuos[0].wins, 1);
  assert.ok(review.botDuos[0].explanation.includes('historical bot-lane assignments are not verified'));
});

test('omits tactical explanations when catalog names are unavailable', () => {
  const relationship = {
    games: 1,
    wins: 1,
    weightedGames: 1,
    weightedWins: 1,
    blueWins: 1,
    weightedBlueWins: 1,
  };
  const evidence = {
    championPairs: { '1:2': relationship, '3:4': relationship },
    laneMatchups: { 'Mid:1:2': relationship },
    playerChampions: {},
    players: {},
    playerNames: {},
  };

  const candidate = assessDraftCandidate(1, [2], [], 'blue', [], evidence);
  const review = reviewDraftTactics(
    [{ role: 'Mid', championId: 1 }, { role: 'Bot', championId: 3 }, { role: 'Support', championId: 4 }],
    [{ role: 'Mid', championId: 2 }],
    [],
    evidence,
  );

  assert.deepEqual(candidate.reasons, []);
  assert.deepEqual(review.laneMatchups, []);
  assert.deepEqual(review.botDuos, []);
  assert.deepEqual(review.playerSpecialties, []);
});

test('highlights a player specialty against that player’s other champion results', () => {
  const specialtyGames = Array.from({ length: 13 }, (_, index) => ({
    gameId: `specialty-${index}`,
    winnerTeamId: index < 5 || (index >= 5 && index < 7) ? 'blue-team' : 'red-team',
    team1Id: 'blue-team',
    team1Side: 'blue',
    team2Id: 'red-team',
    team2Side: 'red',
    weight: 0.8,
  }));
  const specialtyParticipants = specialtyGames.map((game, index) => ({
    gameId: game.gameId,
    teamId: 'blue-team',
    playerId: 'player-1',
    playerName: 'Player One',
    championId: index < 5 ? 1 : 2,
  }));
  const evidence = buildDraftTacticalEvidence(specialtyParticipants, specialtyGames, champions);

  const candidate = assessDraftCandidate(1, [], [], 'blue', champions, evidence, 'player-1');

  assert.equal(candidate.specialty.games, 5);
  assert.equal(candidate.specialty.wins, 5);
  assert.equal(candidate.specialty.baselineGames, 8);
  assert.equal(candidate.specialty.baselineWins, 2);
  assert.ok(candidate.reasons.some((reason) => reason.includes('5/5') && reason.includes('2/8')));
  assert.ok(candidate.reasons.some((reason) => /estimated game-win rate is \d+% ± \d+(\.\d)? pp/.test(reason)));
  assert.ok(candidate.reasons.some((reason) => reason.includes('player-associated team record')));

  const review = reviewDraftTactics(
    [{ role: 'Mid', championId: 1, playerId: 'player-1', playerName: 'Player One' }],
    [],
    champions,
    evidence,
  );
  assert.match(review.playerSpecialties[0].explanation, /estimated game-win rate is \d+% ± \d+(\.\d)? pp/);
});

test('does not promote a player specialty without support for both sides of the comparison', () => {
  const sparseGames = [0, 1, 2].map((index) => ({
    gameId: `sparse-${index}`,
    winnerTeamId: 'blue-team',
    team1Id: 'blue-team',
    team1Side: 'blue',
    team2Id: 'red-team',
    team2Side: 'red',
    weight: 1,
  }));
  const sparseParticipants = sparseGames.map((game, index) => ({
    gameId: game.gameId,
    teamId: 'blue-team',
    playerId: 'player-1',
    championId: index === 0 ? 1 : 2,
  }));
  const evidence = buildDraftTacticalEvidence(sparseParticipants, sparseGames, champions);

  const candidate = assessDraftCandidate(1, [], [], 'blue', champions, evidence, 'player-1');

  assert.equal(candidate.specialty, undefined);
  assert.ok(!candidate.reasons.some((reason) => reason.includes('standout')));
});

test('role-specific specialty baseline excludes strong off-role history', () => {
  const record = (games, wins) => ({
    games,
    wins,
    weightedGames: games,
    weightedWins: wins,
    weightedGamesSquared: games,
  });
  const evidence = {
    championPairs: {},
    laneMatchups: {},
    playerChampions: {
      'player:1': record(5, 5),
      'player:2': record(8, 4),
      'player:3': record(20, 20),
    },
    players: { player: record(33, 29) },
    playerNames: {},
  };

  const specialty = getPlayerSpecialty('player', 1, evidence, [1, 2]);
  const unadjusted = getPlayerSpecialty('player', 1, evidence);

  assert.equal(specialty.baselineGames, 8);
  assert.equal(specialty.baselineWins, 4);
  assert.equal(specialty.baselineNEff, 8);
  assert.ok(specialty.adjustedAdvantage >= 0.12);
  assert.equal(unadjusted, undefined);
});

test('Bayesian player estimates keep a one-game result uncertain and allow supported specialties without fixed game cutoffs', () => {
  const record = (games, wins) => ({
    games,
    wins,
    weightedGames: games,
    weightedWins: wins,
    weightedGamesSquared: games,
  });
  const makeEvidence = (championGames, championWins) => ({
    championPairs: {},
    laneMatchups: {},
    playerChampions: {
      'player:1': record(championGames, championWins),
      'player:2': record(8, 2),
    },
    players: { player: record(championGames + 8, championWins + 2) },
    playerNames: {},
  });

  const oneGame = makeEvidence(1, 1);
  const oneGameEstimate = estimatePlayerChampion('player', 1, oneGame, [1, 2]);
  assert.ok(oneGameEstimate);
  assert.equal(getPlayerSpecialty('player', 1, oneGame, [1, 2]), undefined);

  const fourGames = makeEvidence(4, 4);
  const estimate = estimatePlayerChampion('player', 1, fourGames, [1, 2]);
  const specialty = getPlayerSpecialty('player', 1, fourGames, [1, 2]);
  assert.ok(estimate);
  assert.ok(specialty);
  assert.ok(estimate.posterior > estimate.prior);
  assert.ok(estimate.posterior < 1);
  assert.ok(specialty.edgeInterval[0] < specialty.adjustedAdvantage);
  assert.ok(specialty.edgeInterval[1] > specialty.adjustedAdvantage);
  assert.ok(specialty.probabilityPositive >= 0.79);

  const singleChampionEvidence = {
    championPairs: {},
    laneMatchups: {},
    playerChampions: { 'player:1': record(10, 10) },
    players: { player: record(10, 10) },
    playerNames: {},
  };
  const noBaselineCandidate = assessDraftCandidate(1, [], [], 'blue', champions, singleChampionEvidence, 'player');
  assert.ok(noBaselineCandidate.specialty);
  assert.equal(noBaselineCandidate.reasons.length, 0);
  assert.ok(noBaselineCandidate.reasons.every((reason) => !reason.includes('NaN')));
});

test('builds a draft-matched opening-river comparison without inventing a fallback', () => {
  const macroGames = Array.from({ length: 12 }, (_, index) => {
    const blueSecuresDragon = index < 6;
    const blueSecuresHerald = index < 6;
    const blueWins = index < 5 || (index >= 6 && index < 7);
    return {
      gameId: `macro-${index}`,
      winnerTeamId: blueWins ? 'blue-team' : 'red-team',
      team1Id: 'blue-team',
      team1Side: 'blue',
      team2Id: 'red-team',
      team2Side: 'red',
      weight: 1,
      teamChampionIds: { 'blue-team': [1], 'red-team': [2] },
      objectives: [
        { kind: 'dragon', teamId: blueSecuresDragon ? 'blue-team' : 'red-team', atSeconds: 360 },
        { kind: 'herald', teamId: blueSecuresHerald ? 'blue-team' : 'red-team', atSeconds: 840 },
        ...(index < 4 ? [{ kind: 'baron', teamId: 'blue-team', atSeconds: 1500 }] : []),
      ],
    };
  });

  const plan = reviewDraftMacroPlan('blue', [{ role: 'Mid', championId: 1 }], macroGames);

  assert.equal(plan.basis, 'draft-champions');
  assert.equal(plan.primary.kind, 'dragon');
  assert.equal(plan.primary.winsWhenSecured, 5);
  assert.equal(plan.primary.gamesWhenSecured, 6);
  assert.equal(plan.primary.gamesWhenNotSecured, 6);
  assert.deepEqual(plan.objectives.map(({ kind }) => kind), ['dragon', 'herald', 'void-grubs']);
  assert.equal('fallback' in plan, false);

  const redPlan = reviewDraftMacroPlan('red', [{ role: 'Mid', championId: 2 }], macroGames);
  assert.equal(redPlan.primary.kind, 'dragon');
  assert.equal(redPlan.primary.winsWhenSecured, 5);
  assert.equal(redPlan.primary.gamesWhenSecured, 6);
});

test('applies roster-continuity weights to objective evidence without changing raw game counts', () => {
  const macroGames = Array.from({ length: 12 }, (_, index) => ({
    gameId: `continuity-${index}`,
    winnerTeamId: 'blue-team',
    team1Id: 'blue-team', team1Side: 'blue', team2Id: 'red-team', team2Side: 'red', weight: 1,
    teamWeights: { 'blue-team': index === 0 ? 0.2 : index === 6 ? 0.6 : 1 },
    teamChampionIds: { 'blue-team': [99], 'red-team': [2] },
    objectives: [{ kind: 'dragon', teamId: index < 6 ? 'blue-team' : 'red-team', atSeconds: 360 }],
  }));

  const plan = reviewDraftMacroPlan('blue', [{ role: 'Mid', championId: 99 }], macroGames);
  const dragon = plan.objectives.find(({ kind }) => kind === 'dragon');

  assert.equal(dragon.gamesWhenSecured, 6);
  assert.equal(dragon.gamesWhenNotSecured, 6);
  assert.equal(dragon.weightedGamesWhenSecured, 5.2);
  assert.equal(dragon.weightedGamesWhenNotSecured, 5.6);
});

test('assigns the jungle caller and objective-specific lane checks from the final lineup', () => {
  const assignments = [
    { role: 'Jungle', championId: 5, playerName: 'Jungler' },
    { role: 'Bot', championId: 3, playerName: 'Bot laner' },
    { role: 'Support', championId: 4, playerName: 'Support player' },
    { role: 'Mid', championId: 1, playerName: 'Mid laner' },
    { role: 'Top', championId: 2, playerName: 'Top laner' },
  ];
  const dragonHandoff = buildDraftMacroHandoff(assignments, {
    basis: 'draft-champions', games: 12, draftMatchedGames: 8, objectives: [],
    primary: { kind: 'dragon', label: 'first Dragon' },
  });
  const grubsHandoff = buildDraftMacroHandoff(assignments, {
    basis: 'draft-champions', games: 12, draftMatchedGames: 8, objectives: [],
    primary: { kind: 'void-grubs', label: 'Void Grubs' },
  });

  assert.equal(dragonHandoff.caller, 'Jungler (Jungle)');
  assert.deepEqual(dragonHandoff.confirmRoles.map(({ role }) => role), ['Bot', 'Support', 'Mid']);
  assert.deepEqual(dragonHandoff.confirmRoles.map(({ player }) => player), ['Bot laner', 'Support player', 'Mid laner']);
  assert.match(dragonHandoff.goCondition, /first Dragon/);
  assert.match(dragonHandoff.abortCondition, /Top laner/);
  assert.deepEqual(grubsHandoff.confirmRoles.map(({ role }) => role), ['Top', 'Mid']);
  assert.match(grubsHandoff.goCondition, /Void Grubs/);
});

test('uses a neutral wave-check handoff when only side-wide or no objective evidence exists', () => {
  const macroGames = Array.from({ length: 12 }, (_, index) => ({
    gameId: `side-${index}`,
    winnerTeamId: index < 6 ? 'blue-team' : 'red-team',
    team1Id: 'blue-team', team1Side: 'blue', team2Id: 'red-team', team2Side: 'red', weight: 1,
    teamChampionIds: { 'blue-team': [1], 'red-team': [2] },
    objectives: [{ kind: 'dragon', teamId: index < 6 ? 'blue-team' : 'red-team', atSeconds: 360 }],
  }));
  const sideOnlyPlan = reviewDraftMacroPlan('blue', [{ role: 'Mid', championId: 99 }], macroGames);
  const neutral = buildDraftMacroHandoff([
    { role: 'Jungle', championId: 5, playerName: 'Jungler' },
    { role: 'Bot', championId: 3 },
    { role: 'Support', championId: 4 },
    { role: 'Mid', championId: 1 },
    { role: 'Top', championId: 2 },
  ], sideOnlyPlan);
  const unavailable = buildDraftMacroHandoff([], {
    basis: 'unavailable', games: 0, draftMatchedGames: 0, objectives: [],
  });

  assert.equal(sideOnlyPlan.basis, 'side-history');
  assert.equal(sideOnlyPlan.primary, undefined);
  assert.equal(neutral.primary, undefined);
  assert.match(neutral.goCondition, /wave|priority/i);
  assert.deepEqual(neutral.riverChecks.map(({ kind }) => kind), ['dragon', 'top-river']);
  assert.equal(unavailable.caller, 'Jungle');
  assert.match(unavailable.summary, /GRID objective events are not loaded/);
});

function objectiveGame({
  gameId,
  seriesId,
  championId,
  side = 'blue',
  patch = '16.1',
  startedAt,
  weight = 1,
  dragonTeam = 'blue-team',
  grubsTeam = 'red-team',
  includeDragon = true,
  includeGrubs = true,
  allies = [],
  winnerTeamId = 'blue-team',
}) {
  const teamId = side === 'blue' ? 'blue-team' : 'red-team';
  const opponentId = side === 'blue' ? 'red-team' : 'blue-team';
  return {
    gameId,
    seriesId,
    startedAt,
    patch,
    winnerTeamId,
    team1Id: 'blue-team',
    team1Side: 'blue',
    team2Id: 'red-team',
    team2Side: 'red',
    weight,
    teamChampionIds: {
      [teamId]: [championId, ...allies],
      [opponentId]: [99],
    },
    objectives: [
      ...(includeDragon ? [{ kind: 'dragon', teamId: dragonTeam, atSeconds: 360 }] : []),
      ...(includeGrubs ? [{ kind: 'void-grubs', teamId: grubsTeam, atSeconds: 600 }] : []),
    ],
  };
}

test('compares objective access separately from wins after the state and checks later-series consistency', () => {
  const macroGames = Array.from({ length: 20 }, (_, index) => {
    const isA = index % 2 === 0;
    const inEarlierHalf = index < 10;
    const reached = isA ? index % 10 < 7 : index % 10 < 4;
    return objectiveGame({
      gameId: `comparison-${index}`,
      seriesId: `series-${index}`,
      championId: isA ? 1 : 2,
      startedAt: `2026-01-${String(index + 1).padStart(2, '0')}T12:00:00Z`,
      weight: index < 10 ? 0.5 : 1,
      patch: inEarlierHalf ? '15.9' : '16.1',
      dragonTeam: reached ? 'blue-team' : 'red-team',
      winnerTeamId: reached && index !== 0 ? 'blue-team' : 'red-team',
    });
  });

  const comparison = compareDraftChampionMacroStates({
    macroGames,
    side: 'blue',
    championIds: [1, 2],
    state: 'first-dragon',
    patch: 'all',
  });

  assert.equal(comparison.champions[0].games, 10);
  assert.equal(comparison.champions[0].gamesReached, 8);
  assert.equal(comparison.champions[0].winsAfterReached, 7);
  assert.equal(comparison.champions[0].weightedGames, 7.5);
  assert.equal(comparison.champions[1].gamesReached, 4);
  assert.equal(comparison.seriesConsistency, 'champion-a');
  assert.equal(comparison.earlier?.champions[0].games, 5);
  assert.equal(comparison.later?.champions[1].games, 5);
});

test('filters by side, patch and locked allies, excludes shared-pick and missing-state games', () => {
  const macroGames = [
    objectiveGame({ gameId: 'kept', seriesId: 's1', championId: 1, startedAt: '2026-01-01', allies: [5] }),
    objectiveGame({ gameId: 'other-patch', seriesId: 's2', championId: 1, patch: '15.9', startedAt: '2026-01-02', allies: [5] }),
    objectiveGame({ gameId: 'no-ally', seriesId: 's3', championId: 1, startedAt: '2026-01-03' }),
    objectiveGame({ gameId: 'missing-dragon', seriesId: 's4', championId: 1, startedAt: '2026-01-04', allies: [5], includeDragon: false }),
    {
      ...objectiveGame({ gameId: 'shared', seriesId: 's5', championId: 1, startedAt: '2026-01-05', allies: [5] }),
      teamChampionIds: { 'blue-team': [1, 2, 5], 'red-team': [99] },
    },
    objectiveGame({ gameId: 'red-side', seriesId: 's6', championId: 1, side: 'red', startedAt: '2026-01-06', allies: [5], dragonTeam: 'red-team' }),
  ];

  const comparison = compareDraftChampionMacroStates({
    macroGames,
    side: 'blue',
    championIds: [1, 2],
    state: 'first-dragon',
    patch: '16.1',
    lockedAllyChampionIds: [5],
  });

  assert.equal(comparison.champions[0].games, 1);
  assert.equal(comparison.champions[0].gamesReached, 1);
  assert.equal(comparison.champions[1].games, 0);
  assert.equal(comparison.seriesConsistency, 'insufficient');

  const redSideComparison = compareDraftChampionMacroStates({
    macroGames,
    side: 'red',
    championIds: [1, 2],
    state: 'first-dragon',
    patch: '16.1',
    lockedAllyChampionIds: [5],
  });
  assert.equal(redSideComparison.champions[0].games, 1);
  assert.equal(redSideComparison.champions[0].gamesReached, 1);
});

test('counts only observed Dragon-for-Grubs split states and requires both events', () => {
  const macroGames = [
    objectiveGame({ gameId: 'split', seriesId: 'split-series', championId: 1, startedAt: '2026-01-01', dragonTeam: 'blue-team', grubsTeam: 'red-team' }),
    objectiveGame({ gameId: 'not-split', seriesId: 'other-series', championId: 1, startedAt: '2026-01-02', dragonTeam: 'blue-team', grubsTeam: 'blue-team' }),
    objectiveGame({ gameId: 'missing-grubs', seriesId: 'missing-series', championId: 1, startedAt: '2026-01-03', includeGrubs: false }),
  ];

  const comparison = compareDraftChampionMacroStates({
    macroGames,
    side: 'blue',
    championIds: [1, 2],
    state: 'dragon-grub-split',
    patch: 'all',
  });

  assert.equal(comparison.champions[0].games, 2);
  assert.equal(comparison.champions[0].gamesReached, 1);
  assert.equal(comparison.champions[0].winsAfterReached, 1);
});