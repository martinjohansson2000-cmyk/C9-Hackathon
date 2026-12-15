import assert from 'node:assert/strict';
import test from 'node:test';
import { DraftStateService } from './DraftStateService.ts';
import { planDraftScenarios, rankDraftCandidates } from './DraftScenarioPlanner.ts';
import { getDraftSequence, POLICY_FEATURE_COUNT } from '../core/draftCore.ts';

const champions = Array.from({ length: 16 }, (_, index) => ({
  id: index + 1,
  name: `Champion ${index + 1}`,
  title: 'The test champion',
  roles: ['Top', 'Mid'],
  region: 'Runeterra',
  image: `Champion${index + 1}.png`,
  gamesPlayed: 100 - index,
}));

const teamProfile = (picks) => ({
  matches: 12,
  sideRecord: { blue: { games: 7, wins: 4 }, red: { games: 5, wins: 2 } },
  championPicks: picks,
  playerChampionPicks: { player: picks },
});

function getUserPickTurn(includeFirstPick = true) {
  const service = new DraftStateService();
  service.startDraft();
  for (let id = 1; id <= 6; id += 1) service.banChampion(id);
  if (includeFirstPick) service.pickChampion(7);
  service.setFearlessPool([7, 8, 9, 11, 12, 13, 14, 15, 16]);
  return service.getState();
}

function makePolicySnapshot(favoredChampion, stepIndex) {
  const ids = champions.map(({ id }) => id);
  const weights = Array(2 * POLICY_FEATURE_COUNT + 25 * ids.length).fill(0);
  weights[2 * POLICY_FEATURE_COUNT + stepIndex * ids.length + ids.indexOf(favoredChampion)] = 12;
  const today = new Date().toISOString().slice(0, 10);
  return {
    schemaVersion: 1,
    cutoffDate: today,
    cutoffDay: Math.floor(Date.parse(`${today}T00:00:00Z`) / 86400000),
    latestPatch: 'test',
    ids,
    roles: Object.fromEntries(champions.map(({ id, roles }) => [id, roles])),
    weights,
    counts: {},
    teams: [],
    players: [],
  };
}

test('builds three legal lines with a modeled opponent reply and explicit evidence', () => {
  const state = getUserPickTurn();
  assert.equal(state.history.length, 7);
  const scenarios = planDraftScenarios({
    state,
    champions,
    insights: { games: 120, observations: 1200, championPickCounts: { 7: 90, 8: 70, 9: 50 }, teams: {} },
    userProfile: teamProfile({ 7: 10, 8: 8, 9: 6 }),
    opponentProfile: teamProfile({ 8: 11, 11: 9, 12: 6 }),
    userRoles: ['Top', 'Mid'],
    opponentRoles: ['Top', 'Mid'],
    playerNames: { player: 'Our player' },
  });

  assert.equal(scenarios.length, 3);
  assert.deepEqual(scenarios.map(({ rank }) => rank), [1, 2, 3]);
  assert.ok(Array.isArray(scenarios[0].scoreContributions));
  assert.ok(Math.abs(scenarios[0].scoreContributions.reduce((sum, contribution) => sum + contribution.scorePoints, 0) - scenarios[0].score) < 1e-9);
  assert.deepEqual(Object.keys(scenarios[0].featureAttributions), [
    'roleFit', 'compSynergy', 'winCondition', 'playerComfort', 'metaPriority',
    'banRegretDelta', 'counterSafety', 'lookaheadDelta', 'draftTurnPriority', 'optionalModelPrior',
  ]);
  assert.equal(scenarios[0].featureAttributions.counterSafety.basis, 'not-modeled');
  assert.equal(scenarios[0].lookaheadLine.length, 2);
  for (const action of scenarios[0].lookaheadLine) {
    assert.deepEqual(Object.keys(action.featureAttributions), Object.keys(scenarios[0].featureAttributions));
    assert.ok(action.featureAttributions.roleFit);
    assert.ok(action.featureAttributions.playerComfort);
    assert.ok(action.featureAttributions.draftTurnPriority);
  }
  assert.ok(scenarios[0].scoreContributions.some(({ id }) => id === 'lookahead-delta'));
  assert.equal(scenarios[0].confidenceSampleSource, 'no comparable sample');
  assert.equal(scenarios[0].confidenceSampleCount, 0);
  assert.equal(scenarios[0].scoreGap, scenarios[0].score - scenarios[1].score);
  for (const scenario of scenarios) {
    assert.equal(scenario.recommendation.type, 'pick');
    assert.equal(scenario.recommendation.side, 'blue');
    assert.ok(![1, 2, 3, 4, 5, 6, 10].includes(scenario.recommendation.champion.id));
    assert.equal(scenario.ownContinuation.length, 1);
    assert.equal(scenario.ownContinuation[0].side, 'blue');
    assert.equal(scenario.ownContinuationOptions.length, scenario.ownContinuation.length);
    assert.equal(scenario.ownContinuationOptions[0].length, 3);
    assert.equal(scenario.ownContinuationOptions[0][0].champion.id, scenario.ownContinuation[0].champion.id);
    assert.equal(new Set(scenario.ownContinuationOptions[0].map(({ champion }) => champion.id)).size, 3);
    for (const option of scenario.ownContinuationOptions[0]) {
      assert.equal(option.type, 'pick');
      assert.equal(option.side, 'blue');
      assert.ok(![1, 2, 3, 4, 5, 6, 7, 10, scenario.recommendation.champion.id].includes(option.champion.id));
    }
    assert.equal(scenario.opponentReply.length, 2);
    assert.equal(scenario.opponentReply[0].type, 'pick');
    assert.equal(scenario.opponentReply[1].type, 'ban');
    assert.equal(scenario.worstReply.length, 2);
    assert.equal(scenario.worstReply[0].type, 'pick');
    assert.equal(new Set([
      scenario.recommendation.champion.id,
      scenario.ownContinuation[0].champion.id,
      scenario.opponentReply[0].champion.id,
    ]).size, 3);
    assert.ok(scenario.evidence.some((item) => item.includes('sample-shrunk comfort/pool signal')));
    assert.ok(scenario.worstOutcome.includes('Worst-case reply'));
    assert.ok(scenario.worstOutcome.includes('not a forecast or a probability'));
  }
  assert.equal(new Set(scenarios.map(({ recommendation }) => recommendation.champion.id)).size, 3);
});

test('counterfactual ban evidence contributions reconcile exactly to the score and separate intent boundaries', () => {
  const service = new DraftStateService();
  service.startDraft();
  const scenarios = planDraftScenarios({
    state: service.getState(),
    champions,
    opponentProfile: teamProfile({ 1: 10, 2: 5 }),
    opponentRoles: ['Top', 'Mid'],
  });

  assert.ok(scenarios.length > 0);
  for (const scenario of scenarios) {
    assert.equal(scenario.recommendation.type, 'ban');
    assert.deepEqual(scenario.scoreContributions.map(({ id }) => id), [
      'counterfactual-opponent-regret',
      'opponent-player-pool',
      'opponent-open-role-fit',
      'patch-ban-frequency',
      'team-ban-tendency',
      'lookahead-delta',
    ]);
    assert.equal(scenario.scoreContributions[0].scorePoints, 0);
    assert.equal(scenario.banIntent.coachStatedMotiveObserved, false);
    assert.equal(scenario.banIntent.counterRemovalIdentifiable, false);
    assert.ok(scenario.banIntent.unobservableSignals.includes('matchup-protection-intent'));
    assert.ok(scenario.banIntent.counterfactual.lookaheadPickWindows > 0);
    assert.ok(Math.abs(scenario.scoreContributions.reduce((sum, contribution) => sum + contribution.scorePoints, 0) - scenario.score) < 1e-9);
  }
});

test('ban score uses the 40/30/20/10 evidence blend and shrunk policy ban counts', () => {
  const service = new DraftStateService();
  service.startDraft();
  const snapshot = makePolicySnapshot(1, 0);
  snapshot.counts = {
    'patch:test:ban:1': 10,
    'patch:test:ban:2': 3,
    'teamtotal:blue-team:ban': 10,
    'team:blue-team:ban:1': 6,
    'team:blue-team:ban:2': 1,
  };
  const rankings = rankDraftCandidates({
    state: service.getState(),
    champions,
    insights: { currentPatch: 'test', teams: {} },
    opponentProfile: teamProfile({ 1: 8, 2: 4 }),
    opponentRoles: ['Top', 'Mid'],
    teamIds: { blue: 'blue-team', red: 'red-team' },
    policySnapshot: snapshot,
  });
  const favored = rankings.find(({ champion }) => champion.id === 1);
  const alternative = rankings.find(({ champion }) => champion.id === 2);
  const contribution = (candidate, id) => candidate.scoreContributions.find((entry) => entry.id === id);

  assert.ok(favored);
  assert.ok(alternative);
  assert.equal(contribution(favored, 'counterfactual-opponent-regret').scorePoints, 0);
  assert.ok(Math.abs(contribution(favored, 'opponent-player-pool').scorePoints - 32) < 1e-9);
  assert.ok(Math.abs(contribution(favored, 'opponent-open-role-fit').scorePoints - 30) < 1e-9);
  assert.ok(contribution(favored, 'patch-ban-frequency').scorePoints > contribution(alternative, 'patch-ban-frequency').scorePoints);
  assert.ok(contribution(favored, 'team-ban-tendency').scorePoints > contribution(alternative, 'team-ban-tendency').scorePoints);
  assert.equal(contribution(favored, 'patch-ban-frequency').supportCount, 10);
  assert.equal(contribution(favored, 'team-ban-tendency').supportCount, 6);
  assert.ok(Math.abs(favored.scoreContributions.reduce((sum, entry) => sum + entry.scorePoints, 0) - favored.score) < 1e-9);
});

test('projected ban branches use policy patch and acting-team ban evidence', () => {
  const service = new DraftStateService();
  service.startDraft();
  const snapshot = makePolicySnapshot(1, 0);
  snapshot.counts = Object.fromEntries([
    ['teamtotal:red-team:ban', champions.length],
    ...champions.flatMap(({ id }) => [
      [`patch:test:ban:${id}`, 1],
      [`team:red-team:ban:${id}`, 1],
    ]),
  ]);

  const scenarios = planDraftScenarios({
    state: service.getState(),
    champions,
    insights: { currentPatch: 'test', teams: {} },
    userProfile: teamProfile({ 1: 8, 2: 4 }),
    opponentProfile: teamProfile({ 1: 8, 2: 4 }),
    userRoles: ['Top', 'Mid'],
    opponentRoles: ['Top', 'Mid'],
    teamIds: { blue: 'blue-team', red: 'red-team' },
    policySnapshot: snapshot,
  });

  const projectedRedBan = scenarios[0].lookaheadLine.find(({ side, type }) => side === 'red' && type === 'ban');
  assert.ok(projectedRedBan);
  assert.equal(projectedRedBan.featureAttributions.metaPriority.scorePoints, 10);
  assert.equal(projectedRedBan.featureAttributions.metaPriority.supportCount, 1);
  assert.match(projectedRedBan.featureAttributions.metaPriority.supportSource, /patch ban history/);
  assert.equal(projectedRedBan.featureAttributions.draftTurnPriority.scorePoints, 5);
  assert.equal(projectedRedBan.featureAttributions.draftTurnPriority.supportCount, 1);
  assert.match(projectedRedBan.featureAttributions.draftTurnPriority.supportSource, /team ban history/);
});

test('ban policy components remain neutral when optional snapshot evidence is absent', () => {
  const service = new DraftStateService();
  service.startDraft();
  const rankings = rankDraftCandidates({ state: service.getState(), champions });
  const candidate = rankings[0];
  const contribution = (id) => candidate.scoreContributions.find((entry) => entry.id === id);

  assert.equal(contribution('patch-ban-frequency').scorePoints, 10);
  assert.equal(contribution('team-ban-tendency').scorePoints, 5);
  assert.match(contribution('patch-ban-frequency').explanation, /remains neutral/);
  assert.match(contribution('team-ban-tendency').explanation, /remains neutral/);
});

test('live ban explanations and confidence expose policy samples without presenting regret as a rank signal', () => {
  const service = new DraftStateService();
  service.startDraft();
  const snapshot = makePolicySnapshot(1, 0);
  snapshot.counts = { 'patch:test:ban:1': 100 };
  const scenarios = planDraftScenarios({
    state: service.getState(),
    champions,
    insights: { currentPatch: 'test', teams: {} },
    opponentProfile: teamProfile({ 1: 1 }),
    opponentRoles: ['Top', 'Mid'],
    teamIds: { blue: 'blue-team', red: 'red-team' },
    policySnapshot: snapshot,
  });
  const scenario = scenarios.find(({ recommendation }) => recommendation.champion.id === 1);

  assert.ok(scenario);
  assert.equal(scenario.confidenceSampleSource, 'latest patch ban observations');
  assert.equal(scenario.confidenceSampleCount, 100);
  assert.match(scenario.whyNow, /Counterfactual pick-score regret is diagnostic only and has zero weight/);
  assert.ok(scenario.evidence.some((item) => item.includes('effective prior observations')));
  assert.ok(scenario.evidence.some((item) => item.includes('zero ban-rank weight')));
  assert.ok(scenario.banIntent.observableSignals.includes('patch-ban-history'));
  assert.ok(!scenario.banIntent.observableSignals.includes('counterfactual-opponent-pick-regret'));
});

test('lookahead crosses from the final first-phase pick into the two phase-two bans in actual order', () => {
  const service = new DraftStateService();
  service.startDraft();
  for (let id = 1; id <= 6; id += 1) service.banChampion(id);
  for (let id = 7; id <= 11; id += 1) service.pickChampion(id);
  const state = service.getState();
  assert.equal(state.history.length, 11);
  assert.equal(state.phase, 'pick');
  assert.equal(state.side, 'red');

  const scenarios = planDraftScenarios({ state, champions, userRoles: ['Top', 'Mid'] });
  assert.ok(scenarios.length >= 3);
  for (const scenario of scenarios) {
    assert.deepEqual(scenario.lookaheadLine.map(({ type, side }) => ({ type, side })), [
      { type: 'ban', side: 'red' },
      { type: 'ban', side: 'blue' },
    ]);
    for (const action of scenario.lookaheadLine) {
      assert.equal(action.featureAttributions.banRegretDelta.basis, 'not-modeled');
      assert.equal(action.featureAttributions.playerComfort.basis, 'observed-sample');
    }
  }
});

test('optional normalized model scores are bounded to a five-percent ranking prior', () => {
  const state = { ...getUserPickTurn(), userSide: 'red' };
  const ranking = rankDraftCandidates({
    state,
    champions,
    optionalModelScores: { source: 'test model output', scoresByChampion: { 8: 3 } },
  });
  const candidate = ranking.find(({ champion }) => champion.id === 8);
  const contribution = candidate.scoreContributions.find(({ id }) => id === 'optional-onnx-model');

  assert.ok(contribution);
  assert.equal(contribution.supportSource, 'test model output');
  assert.equal(contribution.scorePoints, 5);
  assert.equal(candidate.featureAttributions.optionalModelPrior.scorePoints, 5);
  assert.ok(Math.abs(candidate.scoreContributions.reduce((sum, item) => sum + item.scorePoints, 0) - candidate.score) < 1e-9);
});

test('optional model priors are excluded from simulated opponent and future branches', () => {
  const state = { ...getUserPickTurn(), userSide: 'blue' };
  const ranking = rankDraftCandidates({
    state,
    champions,
    optionalModelScores: { source: 'test model output', scoresByChampion: { 8: 1 } },
  });

  assert.ok(ranking.every((candidate) => !candidate.scoreContributions.some(({ id }) => id === 'optional-onnx-model')));
});

test('optional model priors never enter ban rankings', () => {
  const service = new DraftStateService();
  service.startDraft();
  const state = service.getState();
  assert.equal(state.phase, 'ban');
  const ranking = rankDraftCandidates({
    state,
    champions,
    optionalModelScores: { source: 'test model output', scoresByChampion: { 1: 1, 2: 1, 3: 1 } },
  });

  assert.ok(ranking.length > 0);
  assert.ok(ranking.every((candidate) => !candidate.scoreContributions.some(({ id }) => id === 'optional-onnx-model')), 'ban scores stay on the transparent heuristic components only');
});

test('ban player-pool evidence is empirical-Bayes shrunk by its supporting sample size', () => {
  const service = new DraftStateService();
  service.startDraft();
  const banChampions = champions.map((champion) => ({
    ...champion,
    roles: champion.id === 1 ? ['Top'] : [2, 3].includes(champion.id) ? ['Mid'] : ['Jungle'],
  }));
  const opponentProfile = {
    matches: 20,
    sideRecord: { blue: { games: 10, wins: 5 }, red: { games: 10, wins: 5 } },
    championPicks: { 1: 1, 2: 10, 3: 9 },
    playerChampionPicks: { top: { 1: 1 }, mid: { 2: 10, 3: 9 } },
  };
  const rankings = rankDraftCandidates({
    state: service.getState(),
    champions: banChampions,
    opponentProfile,
    opponentRoles: ['Top', 'Mid'],
    opponentPlayerIds: ['top', 'mid'],
  });
  const oneGame = rankings.find(({ champion }) => champion.id === 1);
  const wellSupported = rankings.find(({ champion }) => champion.id === 2);
  const poolEvidence = (candidate) => candidate.scoreContributions.find(({ id }) => id === 'opponent-player-pool');

  assert.ok(oneGame);
  assert.ok(wellSupported);
  assert.equal(poolEvidence(oneGame).reliability, 1 / 3);
  assert.equal(poolEvidence(wellSupported).reliability, 10 / 12);
  assert.ok(poolEvidence(wellSupported).scorePoints > poolEvidence(oneGame).scorePoints);
});

test('marks confidence as limited and reports no comparable sample when evidence is absent', () => {
  const scenarios = planDraftScenarios({ state: getUserPickTurn(), champions });

  assert.equal(scenarios[0].confidence, 'limited');
  assert.equal(scenarios[0].confidenceSampleCount, 0);
  assert.equal(scenarios[0].confidenceSampleSource, 'no comparable sample');
  assert.equal(scenarios[1].scoreGap, scenarios[0].score - scenarios[1].score);
});

test('ranks a live pick higher when the selected team repeatedly chose it at this turn', () => {
  const scenarios = planDraftScenarios({
    state: getUserPickTurn(),
    champions,
    userRoles: ['Top', 'Mid'],
    teamIds: { blue: 'team-us' },
    teamNames: { blue: 'Cloud9' },
    draftPickEvidence: {
      'team-us:blue:1:9': {
        8: { opportunities: 6, picks: 5, weightedOpportunities: 6, weightedPicks: 5, unknownAvailabilityPicks: 0, patches: ['16.23'] },
        9: { opportunities: 6, picks: 0, weightedOpportunities: 6, weightedPicks: 0, unknownAvailabilityPicks: 0, patches: ['16.23'] },
      },
    },
  });

  assert.equal(scenarios[0].recommendation.champion.id, 8);
  assert.equal(scenarios[0].confidenceSampleCount, 6);
  assert.equal(scenarios[0].confidenceSampleSource, 'draft-turn opportunities');
  assert.ok(scenarios[0].evidence.some((item) => item.includes('Cloud9 chose Champion 8 5 of 6 times')));
});

test('projects the opponent action before our next turn without treating it as observed history', () => {
  const service = new DraftStateService();
  service.setUserSide('red');
  service.startDraft();
  const scenarios = planDraftScenarios({
    state: service.getState(),
    champions,
    userProfile: teamProfile({ 7: 8, 8: 5 }),
    opponentProfile: teamProfile({ 1: 9, 2: 6 }),
  });

  assert.equal(scenarios.length, 3);
  assert.equal(scenarios[0].prefix.length, 1);
  assert.equal(scenarios[0].prefix[0].type, 'ban');
  assert.equal(scenarios[0].prefix[0].side, 'blue');
  assert.equal(scenarios[0].recommendation.side, 'red');
  assert.ok(scenarios[0].worstOutcome.includes('Worst-case reply'));
});

test('uses the trained team policy for likely replies and compares it with a neutral baseline', () => {
  const service = new DraftStateService();
  service.setUserSide('red');
  service.startDraft();
  const ids = champions.map(({id}) => id);
  const weights = Array(2 * POLICY_FEATURE_COUNT + 25 * ids.length).fill(0);
  weights[3] = 3;
  const today = new Date().toISOString().slice(0, 10);
  const policySnapshot = {
    schemaVersion: 1,
    cutoffDate: today,
    cutoffDay: Math.floor(Date.parse(`${today}T00:00:00Z`) / 86400000),
    latestPatch: 'test',
    ids,
    roles: Object.fromEntries(champions.map(({id, roles}) => [id, roles])),
    weights,
    counts: {
      'ban:7': 2,
      'total:ban': 10,
      'team:team-blue:ban:7': 5,
      'teamtotal:team-blue:ban': 5,
    },
    teams: ['team-blue', 'team-red'],
    players: [],
  };
  const scenarios = planDraftScenarios({
    state: service.getState(),
    champions,
    teamIds: {blue: 'team-blue', red: 'team-red'},
    policySnapshot,
  });

  const reply = scenarios[0].prefix[0];
  assert.equal(reply.side, 'blue');
  assert.equal(reply.champion.id, 7);
  assert.ok(reply.modelProbability !== undefined);
  assert.ok(reply.leagueProbability !== undefined);
  assert.ok(reply.modelProbability > reply.leagueProbability);
});

test('pick timing flags a policy-ranked opponent threat and reports the turn before our next pick', () => {
  const service = new DraftStateService();
  service.startDraft();
  for (let id = 1; id <= 6; id += 1) service.banChampion(id);
  const state = service.getState();
  const initial = planDraftScenarios({ state, champions, userRoles: ['Top', 'Mid'], opponentRoles: ['Top', 'Mid'] });
  const favoredChampion = initial[0].recommendation.champion.id;
  const scenarios = planDraftScenarios({
    state,
    champions,
    userRoles: ['Top', 'Mid'],
    opponentRoles: ['Top', 'Mid'],
    policySnapshot: makePolicySnapshot(favoredChampion, 7),
  });
  const timing = scenarios.find(({ recommendation }) => recommendation.champion.id === favoredChampion)?.timing;

  assert.ok(timing);
  assert.equal(timing.verdict, 'take-now');
  assert.equal(timing.survival, 'unlikely');
  assert.equal(timing.source, 'policy');
  assert.equal(timing.nextTurnLabel, 'B2 pick');
  assert.ok(timing.threats.some(({ label, type, championRank }) => label === 'R1 pick' && type === 'pick' && championRank === 1));
  assert.match(timing.summary, /not calibrated odds/);
});

test('a same-side consecutive pick creates no opponent window and no-policy timing uses heuristics', () => {
  const service = new DraftStateService();
  service.setUserSide('red');
  service.startDraft();
  for (let id = 1; id <= 6; id += 1) service.banChampion(id);
  const scenarios = planDraftScenarios({
    state: service.getState(),
    champions,
    userRoles: ['Top', 'Mid'],
    opponentRoles: ['Top', 'Mid'],
  });
  const timing = scenarios[0].timing;

  assert.equal(timing.verdict, 'no-window');
  assert.equal(timing.survival, null);
  assert.equal(timing.source, 'heuristic');
  assert.equal(timing.nextTurnLabel, 'R2 pick');
  assert.deepEqual(timing.threats, []);
});

test('pick timing compares the selected player estimate with the best available same-role alternative', () => {
  const state = getUserPickTurn(false);
  const initial = planDraftScenarios({ state, champions, userRoles: ['Top'] });
  const selectedId = initial[0].recommendation.champion.id;
  const alternativeId = initial[1].recommendation.champion.id;
  const record = (games, wins) => ({
    games,
    wins,
    weightedGames: games,
    weightedWins: wins,
    weightedGamesSquared: games,
  });
  const scenarios = planDraftScenarios({
    state,
    champions,
    userRoles: ['Top'],
    userPlayerIds: ['ours'],
    draftTacticalEvidence: {
      championPairs: {},
      laneMatchups: {},
      playerChampions: { [`ours:${selectedId}`]: record(10, 10), [`ours:${alternativeId}`]: record(10, 0) },
      players: { ours: record(20, 12) },
      playerNames: { ours: 'Our top' },
    },
  });
  const timing = scenarios.find(({ recommendation }) => recommendation.champion.id === selectedId)?.timing;

  assert.equal(timing.cost.player, 'Our top');
  assert.equal(timing.cost.toChampion.id, alternativeId);
  assert.ok(timing.cost.fromRate > timing.cost.toRate);
});

test('ban pivots show same-role policy options and the banned champion counterfactual rank', () => {
  const service = new DraftStateService();
  service.startDraft();
  const scenarios = planDraftScenarios({
    state: service.getState(),
    champions,
    userRoles: ['Top', 'Mid'],
    opponentRoles: ['Top', 'Mid'],
    policySnapshot: makePolicySnapshot(8, 7),
  });
  const scenario = scenarios.find(({ recommendation }) => recommendation.champion.id === 1);

  assert.ok(scenario.pivot);
  assert.equal(scenario.pivot.source, 'policy');
  assert.equal(scenario.pivot.turnLabel, 'R1 pick');
  assert.equal(scenario.pivot.bannedRank, 2);
  assert.equal(scenario.pivot.options.length, 3);
  assert.equal(scenario.pivot.options[0].champion.id, 8);
  assert.ok(scenario.pivot.options.every(({ champion }) => champion.id !== 1 && champion.roles.some((role) => ['Top', 'Mid'].includes(role))));
  assert.match(scenario.pivot.summary, /ranks are not pick odds/);
});

test('player-pool comfort is an additive, sample-shrunk pick component', () => {
  const state = getUserPickTurn(false);
  const profile = {
    ...teamProfile({ 7: 20, 8: 15 }),
    recentGames: 10,
    recentChampionPicks: { 8: 5 },
    recentPlayerChampionPicks: { player: { 8: 5 } },
  };
  const scenarios = planDraftScenarios({
    state,
    champions,
    insights: { games: 200, observations: 2000, championPickCounts: { 7: 100, 8: 100 }, teams: {} },
    userProfile: profile,
  });
  const baseline = planDraftScenarios({ state, champions });

  assert.notDeepEqual(
    scenarios.map(({ recommendation }) => recommendation.champion.id),
    baseline.map(({ recommendation }) => recommendation.champion.id),
  );
  const comfort = scenarios[0].scoreContributions.find(({ id }) => id === 'player-comfort-pool');
  assert.ok(comfort);
  assert.ok(comfort.scorePoints > 0);
  assert.equal(comfort.reliability, comfort.supportCount / (comfort.supportCount + 2));
});

test('omits patch-date reasoning when the indexed date is unavailable', () => {
  const scenarios = planDraftScenarios({
    state: getUserPickTurn(false),
    champions,
    insights: {
      games: 200,
      observations: 3000,
      currentPatch: '16.23',
      currentPatchPickCounts: { 7: 1, 8: 100 },
      currentPatchObservations: 1000,
      championPickCounts: { 7: 150, 8: 80 },
      teams: {},
    },
  });

  assert.equal(scenarios[0].recommendation.champion.id, 8);
  assert.ok(scenarios[0].evidence.every((item) => !item.includes('unknown')));
  assert.ok(scenarios[0].evidence.every((item) => !item.includes('Our newest sample is patch 16.23')));
  assert.ok(scenarios[0].whyNow.includes('No comparable GRID pair or lane result'));
});

test('counterfactual ban scorer weighs opponent pool likelihood and open-role compatibility', () => {
  const service = new DraftStateService();
  service.startDraft();
  const sequence = getDraftSequence('blue');
  for (const [index, turn] of sequence.slice(0, 13).entries()) {
    const championId = index + 1;
    assert.equal(turn.type === 'ban'
      ? service.banChampion(championId)
      : service.pickChampion(championId), true);
  }
  const roleSpecificChampions = champions.map((champion) => ({
    ...champion,
    roles: champion.id === 14 ? ['Mid'] : champion.id === 15 ? ['Mid', 'Top'] : champion.id === 16 ? ['Top'] : ['Top', 'Mid'],
  }));
  const opponentProfile = {
    ...teamProfile({ 14: 50, 15: 101, 16: 100 }),
    playerChampionPicks: { mid: { 14: 50, 15: 1 }, top: { 15: 100, 16: 100 } },
    weightedPlayerChampionPicks: { mid: { 14: 50, 15: 1 }, top: { 15: 100, 16: 100 } },
    playerGameCounts: { mid: 20, top: 20 },
    playerNames: { mid: 'Mid player', top: 'Top player' },
  };
  const input = {
    state: service.getState(),
    champions: roleSpecificChampions,
    userProfile: teamProfile({}),
    opponentProfile,
    userRoles: ['Mid', 'Top'],
    opponentRoles: ['Mid', 'Top'],
    opponentPlayerIds: ['mid', 'top'],
    resolvedRoleAssignments: { red: { 8: 'Mid', 9: 'Jungle', 12: 'Bot' } },
  };
  const rankings = rankDraftCandidates(input);
  const midOnly = rankings.find(({ champion }) => champion.id === 14);
  const flex = rankings.find(({ champion }) => champion.id === 15);

  assert.ok(flex.opponentPickProbability > midOnly.opponentPickProbability);
  assert.ok(flex.opponentOpenRoleFit > midOnly.opponentOpenRoleFit);
  assert.ok(flex.scoreContributions.some(({ id }) => id === 'counterfactual-opponent-regret'));
});

test('selected-player pool experience affects ranking through a shrunk comfort contribution', () => {
  const state = getUserPickTurn(false);
  state.fearlessPool = state.fearlessPool.filter((id) => id !== 9);
  const scenarios = planDraftScenarios({
    state,
    champions: champions.map((champion) => ({ ...champion, gamesPlayed: 1 })),
    userProfile: {
      ...teamProfile({ 7: 1, 8: 100 }),
      playerChampionPicks: { active: { 7: 1, 9: 10 }, substitute: { 8: 10, 9: 1 } },
      weightedPlayerChampionPicks: { active: { 7: 1, 9: 10 }, substitute: { 8: 10, 9: 1 } },
      playerNames: { active: 'Active player', substitute: 'Substitute' },
    },
    userPlayerIds: ['active'],
  });

  assert.equal(scenarios[0].recommendation.champion.id, 7);
  const comfort = scenarios[0].scoreContributions.find(({ id }) => id === 'player-comfort-pool');
  assert.equal(comfort.supportCount, 1);
  assert.equal(comfort.reliability, 1 / 3);
  assert.ok(comfort.scorePoints > 0);
});

test('explains selected-player comfort without claiming champion strength', () => {
  const state = getUserPickTurn(false);
  const roleSpecificChampions = champions.map((champion) => ({
    ...champion,
    roles: champion.id === 7 ? ['Top'] : champion.id === 8 ? ['Mid'] : ['Top', 'Mid'],
    gamesPlayed: 1,
  }));
  const scenarios = planDraftScenarios({
    state,
    champions: roleSpecificChampions,
    userProfile: {
      ...teamProfile({ 7: 50, 8: 1 }),
      playerChampionPicks: { active: { 7: 50, 8: 1 } },
      weightedPlayerChampionPicks: { active: { 7: 50, 8: 1 } },
    },
    userRoles: ['Mid'],
    userPlayerIds: ['active'],
    playerNames: { active: 'Active player' },
  });
  const lead = scenarios.find(({ recommendation }) => recommendation.champion.id === 8);
  assert.ok(lead);
  assert.ok(lead.evidence.some((item) => item.includes('Active player') && item.includes('supports familiarity')));
  assert.ok(lead.scoreContributions.some(({ id }) => id === 'player-comfort-pool'));
});

test('uses patch- and time-weighted global evidence rather than raw all-patch totals', () => {
  const scenarios = planDraftScenarios({
    state: getUserPickTurn(false),
    champions,
    insights: {
      games: 500,
      observations: 5000,
      championPickCounts: { 7: 500, 8: 50 },
      weightedObservations: 100,
      weightedChampionPickCounts: { 7: 1, 8: 20 },
      teams: {},
    },
  });

  assert.equal(scenarios[0].recommendation.champion.id, 8);
});

test('shows only the real number of legal lines and no reply after the final action', () => {
  const state = getUserPickTurn(false);
  state.fearlessPool = [7, 8];
  const shortLines = planDraftScenarios({ state, champions: champions.slice(0, 8) });
  assert.equal(shortLines.length, 2);

  const service = new DraftStateService();
  service.startDraft();
  for (let id = 1; id <= 20; id += 1) {
    const current = service.getState();
    if (current.phase === 'ban') service.banChampion(id);
    else service.pickChampion(id);
  }
  assert.equal(service.getState().phase, 'complete');
  assert.deepEqual(planDraftScenarios({ state: service.getState(), champions }), []);
});

test('scenario branches leave the primary timeline unchanged and respect the legal pool', () => {
  const state = getUserPickTurn();
  const input = { state, champions };
  const initialState = structuredClone(state);
  const first = planDraftScenarios(input);
  const second = planDraftScenarios(input);

  assert.deepEqual(state, initialState);
  assert.deepEqual(first, second);
  assert.ok(first.every(({ recommendation }) => state.fearlessPool.includes(recommendation.champion.id)));
  assert.ok(first.every(({ recommendation }) => ![1, 2, 3, 4, 5, 6, 7, 10].includes(recommendation.champion.id)));
});