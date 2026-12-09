import test from 'node:test';
import assert from 'node:assert/strict';
import { describeFlexibility, evidenceQuality, findFearlessSqueeze, findFlexCollapse, findOpponentDependency, findOpponentPrep, findPlayerOutliers, findPoolSqueeze, fromFinal, fromMacroComparisons, fromScenarios, rankKeyPoints } from './DraftKeyPoints.ts';
import { POLICY_FEATURE_COUNT } from '../core/draftCore.ts';

const champions = [
  { id: 1, name: 'Aster', roles: ['Top'] },
  { id: 2, name: 'Bramble', roles: ['Top'] },
  { id: 3, name: 'Cinder', roles: ['Top'] },
  { id: 4, name: 'Dusk', roles: ['Top'] },
];

const relationship = (games, wins) => ({ games, wins, weightedGames: games, weightedWins: wins });

const tacticalEvidence = {
  championPairs: {},
  laneMatchups: {},
  playerChampions: {
    'enemy:1': relationship(6, 6),
    'enemy:2': relationship(5, 2),
    'enemy:3': relationship(4, 1),
    'enemy:4': relationship(4, 1),
    'ally:1': relationship(6, 6),
  },
  players: {
    enemy: relationship(19, 10),
    ally: relationship(25, 16),
  },
  playerNames: { enemy: 'Enemy Top', ally: 'Our Top' },
};

function makeSnapshot() {
  const weights = Array(2 * POLICY_FEATURE_COUNT + 25 * champions.length).fill(0);
  weights[POLICY_FEATURE_COUNT + 3] = 2;
  return {
    schemaVersion: 1,
    cutoffDate: '2026-12-01',
    cutoffDay: Math.floor(Date.parse('2026-12-01T00:00:00Z') / 86400000),
    latestPatch: '16.1',
    ids: champions.map(({ id }) => id),
    roles: Object.fromEntries(champions.map(({ id, roles }) => [id, roles])),
    weights,
    counts: {
      'total:pick': 100,
      'pick:1': 20,
      'pick:2': 20,
      'pick:3': 20,
      'pick:4': 20,
      'teamtotal:enemy:pick': 100,
      'team:enemy:pick:1': 80,
      'team:enemy:pick:2': 10,
      'team:enemy:pick:3': 5,
      'team:enemy:pick:4': 5,
    },
    teams: ['enemy'],
    players: [],
  };
}

function prepInput(overrides = {}) {
  return {
    snapshot: makeSnapshot(),
    champions,
    firstSide: 'blue',
    enemySide: 'red',
    enemyTeamId: 'enemy',
    ownTeamId: 'ally',
    gameNumber: 1,
    unavailable: [],
    picks: { blue: [], red: [] },
    rosters: { blue: ['ally-top'], red: ['enemy-top'] },
    ...overrides,
  };
}

test('evidence quality increases with sample size and is bounded', () => {
  assert.equal(evidenceQuality(0, 10), 0);
  assert.equal(evidenceQuality(10, 10), 0.5);
  assert.ok(evidenceQuality(1000, 10) < 1);
});

test('key points are ranked by impact and evidence, filtered, and deduplicated by champion', () => {
  const ranked = rankKeyPoints([
    { id: 'weak', headline: 'Weak', why: '', action: '', label: 'Observed', impact: 0.1, quality: 0.2 },
    { id: 'first', headline: 'First', why: '', action: '', label: 'Observed', impact: 0.8, quality: 0.8, championId: 1 },
    { id: 'duplicate', headline: 'Duplicate', why: '', action: '', label: 'Projected', impact: 0.9, quality: 0.8, championId: 1 },
    { id: 'second', headline: 'Second', why: '', action: '', label: 'Projected', impact: 0.6, quality: 0.7, championId: 2 },
  ], 2);

  assert.deepEqual(ranked.map(({ id }) => id), ['duplicate', 'second']);
  assert.equal(ranked[0].score, 0.72);
});

test('opponent preparation only surfaces a team-over-league signal and excludes unavailable champions', () => {
  const points = findOpponentPrep(prepInput());
  assert.ok(points.some(({ championId }) => championId === 1));

  const unavailable = findOpponentPrep(prepInput({ unavailable: [1] }));
  assert.ok(!unavailable.some(({ championId }) => championId === 1));

  const noDeltaSnapshot = makeSnapshot();
  noDeltaSnapshot.counts['team:enemy:pick:1'] = 20;
  noDeltaSnapshot.counts['team:enemy:pick:2'] = 20;
  noDeltaSnapshot.counts['team:enemy:pick:3'] = 20;
  noDeltaSnapshot.counts['team:enemy:pick:4'] = 20;
  assert.deepEqual(findOpponentPrep(prepInput({ snapshot: noDeltaSnapshot })), []);
});

test('player outliers include only legal champion specialties for selected roles', () => {
  const own = findPlayerOutliers({
    evidence: tacticalEvidence,
    players: [{ id: 'ally', name: 'Our Top', role: 'Top' }],
    champions,
    unavailable: [1],
    side: 'blue',
    userSide: 'blue',
  });
  const enemy = findPlayerOutliers({
    evidence: tacticalEvidence,
    players: [{ id: 'enemy', name: 'Enemy Top', role: 'Top' }],
    champions,
    unavailable: [],
    side: 'red',
    userSide: 'blue',
  });

  assert.deepEqual(own, []);
  assert.ok(enemy.some(({ championId }) => championId === 1));
  assert.match(enemy.find(({ championId }) => championId === 1).why, /estimated record is \d+% ± \d+(\.\d)? pp.*baseline/);
});

test('opponent dependency highlights a well-supported pool gap and suppresses a flat pool', () => {
  const concentrated = {
    ...tacticalEvidence,
    playerChampions: {
      'enemy:1': relationship(30, 27),
      'enemy:2': relationship(20, 8),
      'enemy:3': relationship(20, 9),
      'enemy:4': relationship(20, 8),
    },
  };
  const input = {
    evidence: concentrated,
    players: [{ id: 'enemy', name: 'Enemy Top', role: 'Top' }],
    champions,
    unavailable: [],
  };
  const dependency = findOpponentDependency(input);
  assert.equal(dependency.length, 1);
  assert.equal(dependency[0].championId, 1);
  assert.match(dependency[0].why, /estimated team-win record is \d+% ± \d+(\.\d)? pp on Aster, versus \d+% ± \d+(\.\d)? pp on/);
  assert.equal(dependency[0].label, 'Observed');

  const flat = {
    ...tacticalEvidence,
    playerChampions: Object.fromEntries(champions.map(({ id }) => [`enemy:${id}`, relationship(20, 10)])),
  };
  assert.deepEqual(findOpponentDependency({ ...input, evidence: flat }), []);
});

test('live flexibility reports role-tag options and still-feasible approach templates', () => {
  const flexibleChampions = [
    { id: 10, name: 'Aatrox', roles: ['Top', 'Mid'] },
    { id: 11, name: 'Sejuani', roles: ['Jungle'] },
    { id: 12, name: 'Ashe', roles: ['ADC'] },
    { id: 13, name: 'Lulu', roles: ['Support'] },
    { id: 14, name: 'Ahri', roles: ['Mid'] },
    { id: 15, name: 'Jinx', roles: ['ADC'] },
    { id: 16, name: 'Nautilus', roles: ['Support'] },
  ];
  const flexibility = describeFlexibility(10, [], flexibleChampions, 4);
  assert.deepEqual(flexibility.lanes, ['Top', 'Mid']);
  assert.ok(flexibility.plans.includes('Frontline + peel'));
  assert.ok(flexibility.plans.length > 0);
});

test('specialty explanation names the neutral prior when no other role results exist', () => {
  const evidence = {
    ...tacticalEvidence,
    playerChampions: { 'ally:1': relationship(10, 10) },
    players: { ally: relationship(10, 10) },
  };
  const points = findPlayerOutliers({
    evidence,
    players: [{ id: 'ally', name: 'Our Top', role: 'Top' }],
    champions,
    unavailable: [],
    side: 'blue',
    userSide: 'blue',
  });

  assert.equal(points.length, 1);
  assert.match(points[0].why, /baseline falls back to 50%/);
  assert.ok(!points[0].why.includes('NaN'));
});

test('Fearless squeeze is limited to later games with reduced practiced pools', () => {
  const players = [{ id: 'enemy', name: 'Enemy Top', role: 'Top' }];
  const input = {
    evidence: tacticalEvidence,
    players,
    champions,
    unavailable: [1, 2],
    gameNumber: 2,
  };
  assert.ok(findFearlessSqueeze(input).length > 0);
  assert.deepEqual(findFearlessSqueeze({ ...input, gameNumber: 1 }), []);
  assert.deepEqual(findFearlessSqueeze({ ...input, unavailable: [] }), []);
});

test('role pool squeeze surfaces a comfort pinch from weighted role history without requiring Fearless', () => {
  const playerChampions = {
    'enemy:1': relationship(30, 18),
    'enemy:2': relationship(5, 3),
    'enemy:3': relationship(1, 1),
    'enemy:4': relationship(1, 0),
  };
  const evidence = { ...tacticalEvidence, playerChampions };
  const pinch = findPoolSqueeze({
    evidence,
    players: [{ id: 'enemy', name: 'Enemy Top', role: 'Top' }],
    champions,
    unavailable: [],
  });

  assert.equal(pinch.length, 1);
  assert.match(pinch[0].headline, /comfort gap/);
  assert.match(pinch[0].why, /pool depth/);
  assert.ok(pinch[0].quality > 0);

  const flatEvidence = {
    ...tacticalEvidence,
    playerChampions: Object.fromEntries(champions.map(({ id }) => [`enemy:${id}`, relationship(6, 3)])),
  };
  assert.deepEqual(findPoolSqueeze({
    evidence: flatEvidence,
    players: [{ id: 'enemy', name: 'Enemy Top', role: 'Top' }],
    champions,
    unavailable: [],
  }), []);
});

test('flex-collapse points identify when a proposed pick resolves an existing lane flex', () => {
  const flexChampions = [
    { id: 20, name: 'Flex Pick', roles: ['Top', 'Mid'] },
    { id: 21, name: 'Mid Lock', roles: ['Mid'] },
    { id: 22, name: 'Support Lock', roles: ['Support'] },
  ];
  const scenario = (rank, id) => ({
    rank,
    recommendation: { type: 'pick', side: 'blue', champion: flexChampions.find(({ id: championId }) => championId === id) },
  });
  const collapsed = findFlexCollapse({
    scenarios: [scenario(1, 21)],
    ownPicks: [20],
    ownSide: 'blue',
    champions: flexChampions,
  });
  const unchanged = findFlexCollapse({
    scenarios: [scenario(1, 22)],
    ownPicks: [],
    ownSide: 'blue',
    champions: flexChampions,
  });

  assert.equal(collapsed.length, 1);
  assert.match(collapsed[0].headline, /reveals more about Flex Pick/);
  assert.match(collapsed[0].why, /2 possible lineup assignments to 1/);
  assert.deepEqual(unchanged, []);
});

test('scenario points distinguish a narrow recommendation from a clear line and compare likely vs adverse replies', () => {
  const action = (id, modelProbability, leagueProbability) => ({
    type: 'pick', side: 'red', champion: { id, name: `Champion ${id}`, roles: ['Top'] }, modelProbability, leagueProbability,
  });
  const makeScenario = (rank, score, reply, worstReply) => ({
    rank,
    recommendation: action(rank, undefined, undefined),
    score,
    confidence: 'moderate',
    opponentReply: [reply],
    worstReply: [worstReply],
  });

  const close = fromScenarios([
    makeScenario(1, 51, action(3, 0.3, 0.1), action(4, 0.4, 0.2)),
    makeScenario(2, 48, action(4, 0.3, 0.1), action(3, 0.4, 0.2)),
  ]);
  assert.ok(close.some(({ headline }) => headline.toLowerCase().includes('close')));
  assert.ok(close.some(({ headline }) => headline.toLowerCase().includes('reply')));

  const clear = fromScenarios([
    makeScenario(1, 90, action(3, 0.3, 0.1), action(4, 0.4, 0.2)),
    makeScenario(2, 40, action(4, 0.3, 0.1), action(3, 0.4, 0.2)),
  ]);
  assert.ok(clear.some(({ headline }) => headline.toLowerCase().includes('clear')));
});

test('macro comparison points require a stable series edge and explain the observed objective state', () => {
  const comparison = (seriesConsistency) => ({
    state: 'first-dragon',
    side: 'blue',
    patch: '16.1',
    lockedAllyChampionIds: [4],
    champions: [
      { championId: 1, games: 20, gamesReached: 12, winsAfterReached: 8, gamesNotReached: 8, winsNotReached: 3, weightedReachRate: 0.6, reachRate: 0.6 },
      { championId: 2, games: 20, gamesReached: 7, winsAfterReached: 3, gamesNotReached: 13, winsNotReached: 7, weightedReachRate: 0.35, reachRate: 0.35 },
    ],
    seriesConsistency,
  });

  const stable = fromMacroComparisons([comparison('champion-a')], champions, 'blue');
  assert.equal(stable.length, 1);
  assert.equal(stable[0].championId, 1);
  assert.equal(stable[0].label, 'Observed');
  assert.match(stable[0].why, /12\/20 games/);
  assert.match(stable[0].why, /earlier and later series/);
  assert.match(stable[0].why, /alongside Dusk/);
  assert.ok(stable[0].quality > 0);

  assert.deepEqual(fromMacroComparisons([
    comparison('mixed'),
    comparison('insufficient'),
    comparison('no-clear-edge'),
  ], champions, 'blue'), []);
});

test('finished-draft points lead with selected-side matchup evidence and a supported conditional river plan', () => {
  const review = {
    laneMatchups: [{
      role: 'Top', blueChampionId: 1, redChampionId: 2, games: 10, wins: 7, blueWins: 7,
      weightedGames: 8, weightedBlueWins: 5.6, explanation: 'Blue teams won 7 of 10 full games.',
    }],
    playerSpecialties: [],
    macroPlan: { draftMatchedGames: 12 },
  };
  const handoff = {
    primary: {
      supported: true,
      kind: 'dragon',
      label: 'First Dragon',
      weightedGamesWhenSecured: 8,
      weightedWinRateWhenSecured: 0.7,
      weightedGamesWhenNotSecured: 5,
      weightedWinRateWhenNotSecured: 0.3,
    },
    goCondition: 'Go only if mid and bot can move first.',
    abortCondition: 'Call it off if either wave is pinned.',
  };
  const redPoints = fromFinal(review, handoff, 'red');

  assert.ok(redPoints.some(({ championId, headline }) => championId === 2 && headline.includes('matchup')));
  assert.ok(redPoints.some(({ id, action }) => id === 'final-river-dragon' && action.includes('Call it off')));
  assert.ok(!fromFinal(review, { ...handoff, primary: { ...handoff.primary, supported: false } }, 'blue')
    .some(({ id }) => id === 'final-river-dragon'));
});