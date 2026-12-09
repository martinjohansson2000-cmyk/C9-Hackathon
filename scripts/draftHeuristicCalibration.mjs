import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadArchive } from './draftLabArchive.mjs';
import { assertDraftLabPersistenceGates, prepare } from './draftLab.mjs';
import { assignLatestLineup } from '../src/services/roleAssignment.ts';
import { buildDraftTacticalEvidence } from '../src/services/DraftTacticalAnalysis.ts';
import { buildDraftPickEvidence, getDraftTurnEvidenceKey } from '../src/services/DraftTurnHistory.ts';
import { planDraftScenarios, rankDraftCandidates } from '../src/services/DraftScenarioPlanner.ts';
import { buildDraftDecision, compareAlternativeSets, selectStabilityCandidateSets } from '../src/services/DraftDecisionEngine.ts';
import { registerPipelineManifest } from './pipelineManifest.mjs';
import { buildBanValidationReport } from './draftDecisionReports.mjs';
import {
  createDraftReviewAnswer,
  createDraftReviewArtifacts,
  createDraftReviewCase,
  selectDraftReviewEntries,
} from './draftReviewBundle.mjs';

const DAY_MS = 86_400_000;
const PATCH_RETENTION = 0.55;
const AGE_HALF_LIFE_DAYS = 45;
const RELIABILITY_BINS = 10;
const DEFAULT_MIN_CALIBRATION_ACTIONS = 200;
const DEFAULT_MAX_CALIBRATION_ACTIONS = 2000;
const DEFAULT_REFIT_DAYS = 7;

const sideForTeam = (game, teamId) => teamId === game.blue ? 'blue' : teamId === game.red ? 'red' : undefined;
const gameKey = (game) => `${game.series_id}:${game.game_number}`;
const emptyCounts = () => ({});
const addCount = (counts, key, amount = 1) => { counts[key] = (counts[key] || 0) + amount; };
const createStabilityAccumulator = () => ({ actions: 0, comparableActions: 0, scoreTotal: 0, exactSetMatches: 0, labelCounts: { stable: 0, mixed: 0, fragile: 0 } });

function addStability(accumulator, score) {
  accumulator.actions += 1;
  if (score === null) return;
  accumulator.comparableActions += 1;
  accumulator.scoreTotal += score;
  const label = score === 1 ? 'stable' : score >= 0.5 ? 'mixed' : 'fragile';
  accumulator.labelCounts[label] += 1;
  accumulator.exactSetMatches += Number(score === 1);
}

function summarizeStability(accumulator) {
  return {
    actions: accumulator.actions,
    comparableActions: accumulator.comparableActions,
    insufficientAlternativeActions: accumulator.actions - accumulator.comparableActions,
    stabilityScore: accumulator.comparableActions ? accumulator.scoreTotal / accumulator.comparableActions : null,
    exactSetMatchRate: accumulator.comparableActions ? accumulator.exactSetMatches / accumulator.comparableActions : null,
    labelCounts: accumulator.labelCounts,
  };
}

export function softmaxScores(ranking, temperature = 1) {
  if (!Number.isFinite(temperature) || temperature <= 0) throw new RangeError('Temperature must be positive and finite');
  if (!ranking.length) return [];
  const maxScore = Math.max(...ranking.map(({ score }) => score));
  const exponentials = ranking.map(({ score }) => Math.exp((score - maxScore) / temperature));
  const total = exponentials.reduce((sum, value) => sum + value, 0);
  return exponentials.map((value) => value / total);
}

function prepareCalibrationExamples(examples) {
  return examples.flatMap(({ ranking, actualChampion }) => {
    const actual = ranking.find(({ champion }) => champion === actualChampion);
    if (!actual || ranking.length < 2 || ranking.some(({ score }) => !Number.isFinite(score))) return [];
    const topScore = ranking[0].score;
    const deltas = ranking.map(({ score }) => score - topScore);
    if (deltas.every((delta) => delta === 0)) return [];
    return [{ deltas, actualDelta: actual.score - topScore }];
  });
}

function calibrationObjective(examples, logTemperature) {
  const temperature = Math.exp(logTemperature);
  let totalLoss = 0;
  for (const { deltas, actualDelta } of examples) {
    const denominator = deltas.reduce((sum, delta) => sum + Math.exp(delta / temperature), 0);
    totalLoss += Math.log(denominator) - actualDelta / temperature;
  }
  return totalLoss / examples.length + 0.002 * logTemperature * logTemperature;
}

export function fitDraftHeuristicTemperature(examples, minimumActions = DEFAULT_MIN_CALIBRATION_ACTIONS) {
  const prepared = prepareCalibrationExamples(examples);
  if (prepared.length < minimumActions) return undefined;

  let low = Math.log(0.05);
  let high = Math.log(1000);
  const ratio = (Math.sqrt(5) - 1) / 2;
  let left = high - ratio * (high - low);
  let right = low + ratio * (high - low);
  let leftValue = calibrationObjective(prepared, left);
  let rightValue = calibrationObjective(prepared, right);

  for (let iteration = 0; iteration < 48; iteration += 1) {
    if (leftValue <= rightValue) {
      high = right;
      right = left;
      rightValue = leftValue;
      left = high - ratio * (high - low);
      leftValue = calibrationObjective(prepared, left);
    } else {
      low = left;
      left = right;
      leftValue = rightValue;
      right = low + ratio * (high - low);
      rightValue = calibrationObjective(prepared, right);
    }
  }

  const temperature = Math.exp((low + high) / 2);
  return {
    temperature,
    actions: prepared.length,
    trainingMeanLogLoss: calibrationObjective(prepared, Math.log(temperature)) - 0.002 * Math.log(temperature) ** 2,
  };
}

function createReliability() {
  return { bins: Array.from({ length: RELIABILITY_BINS }, (_, index) => ({
    from: index / RELIABILITY_BINS,
    to: (index + 1) / RELIABILITY_BINS,
    count: 0,
    confidence: 0,
    hits: 0,
  })) };
}

function addReliability(stats, confidence, hit) {
  if (!Number.isFinite(confidence)) return;
  const index = Math.min(RELIABILITY_BINS - 1, Math.floor(Math.max(0, Math.min(1, confidence)) * RELIABILITY_BINS));
  const bin = stats.bins[index];
  bin.count += 1;
  bin.confidence += confidence;
  bin.hits += Number(hit);
}

function summarizeReliability(stats) {
  const count = stats.bins.reduce((sum, bin) => sum + bin.count, 0);
  const bins = stats.bins.map(({ from, to, count: n, confidence, hits }) => ({
    from,
    to,
    count: n,
    meanConfidence: n ? confidence / n : null,
    observedTopRecommendationRate: n ? hits / n : null,
  }));
  const expectedCalibrationError = count
    ? bins.reduce((sum, bin) => sum + (bin.count / count) * Math.abs(bin.meanConfidence - bin.observedTopRecommendationRate), 0)
    : null;
  return { count, expectedCalibrationError, bins };
}

function createMetricAccumulator() {
  return {
    actions: 0,
    top1: 0,
    top3: 0,
    logLoss: 0,
    brier: 0,
    topRecommendationReliability: createReliability(),
  };
}

function addMetrics(stats, ranking, probabilities, actualChampion) {
  const actualIndex = ranking.findIndex(({ champion }) => champion === actualChampion);
  if (actualIndex < 0) throw new Error(`Observed action ${actualChampion} is outside legal planner support`);
  const observed = probabilities[actualIndex];
  stats.actions += 1;
  stats.top1 += Number(actualIndex === 0);
  stats.top3 += Number(actualIndex < 3);
  stats.logLoss += -Math.log(Math.max(Number.MIN_VALUE, observed));
  stats.brier += probabilities.reduce((sum, probability, index) => sum + (probability - Number(index === actualIndex)) ** 2, 0);
  addReliability(stats.topRecommendationReliability, probabilities[0], actualIndex === 0);
}

function summarizeMetrics(stats) {
  return {
    actions: stats.actions,
    top1Agreement: stats.actions ? stats.top1 / stats.actions : null,
    top3Agreement: stats.actions ? stats.top3 / stats.actions : null,
    meanMulticlassLogLoss: stats.actions ? stats.logLoss / stats.actions : null,
    meanMulticlassBrier: stats.actions ? stats.brier / stats.actions : null,
    topRecommendationReliability: summarizeReliability(stats.topRecommendationReliability),
  };
}

function profileFor(teamId, profiles) {
  if (!profiles[teamId]) {
    profiles[teamId] = {
      matches: 0,
      sideRecord: { blue: { games: 0, wins: 0 }, red: { games: 0, wins: 0 } },
      championPicks: emptyCounts(),
      playerChampionPicks: {},
      weightedChampionPicks: emptyCounts(),
      weightedPlayerChampionPicks: {},
      weightedPlayerGames: {},
      playerGameCounts: {},
      playerNames: {},
      recentChampionPicks: emptyCounts(),
      recentPlayerChampionPicks: {},
    };
  }
  return profiles[teamId];
}

function addPlayerPick(profile, playerId, championId, weight, playerName = playerId) {
  addCount(profile.championPicks, championId);
  addCount(profile.weightedChampionPicks, championId, weight);
  const playerCounts = profile.playerChampionPicks[playerId] || (profile.playerChampionPicks[playerId] = {});
  addCount(playerCounts, championId);
  const weightedPlayerCounts = profile.weightedPlayerChampionPicks[playerId] || (profile.weightedPlayerChampionPicks[playerId] = {});
  addCount(weightedPlayerCounts, championId, weight);
  addCount(profile.weightedPlayerGames, playerId, weight);
  addCount(profile.playerGameCounts, playerId);
  if (playerName) profile.playerNames[playerId] = playerName;
}

function buildDraftTurnIndex(history, weights, day, patchesByRecency) {
  const turns = {};
  for (const { game, rows } of history) {
    if (game.game_number !== 1) continue;
    const weight = weights.get(gameKey(game)) || 0;
    const blocked = new Set();
    for (const row of rows) {
      if (row.action_type === 'pick') {
        const key = getDraftTurnEvidenceKey(row.acting_team_id, row.side, row.step_index, game.game_number);
        const summary = turns[key] || (turns[key] = {
          teamId: row.acting_team_id,
          side: row.side,
          gameNumber: game.game_number,
          turnIndex: row.step_index,
          opportunities: 0,
          weightedOpportunities: 0,
          blockedChampionCounts: {},
          weightedBlockedChampionCounts: {},
          pickedChampionCounts: {},
          weightedPickedChampionCounts: {},
          unknownAvailabilityPicks: {},
          latestPickDates: {},
          patches: {},
        });
        summary.opportunities += 1;
        summary.weightedOpportunities += weight;
        for (const championId of blocked) {
          addCount(summary.blockedChampionCounts, championId);
          addCount(summary.weightedBlockedChampionCounts, championId, weight);
        }
        addCount(summary.pickedChampionCounts, row.champion_id);
        addCount(summary.weightedPickedChampionCounts, row.champion_id, weight);
        summary.latestPickDates[row.champion_id] = game.date;
        if (game.patch) {
          const patches = summary.patches[row.champion_id] || (summary.patches[row.champion_id] = []);
          if (!patches.includes(game.patch)) patches.push(game.patch);
        }
      }
      blocked.add(row.champion_id);
    }
  }
  return {
    version: 2,
    generatedAt: `${day}T00:00:00.000Z`,
    latestPatch: patchesByRecency[0],
    patchesByRecency,
    turns,
  };
}

export function buildHistoricalPlannerSnapshot(history, catalog, day) {
  const targetTime = Date.parse(`${day}T00:00:00.000Z`);
  const latestByPatch = new Map();
  for (const { game } of history) {
    if (!game.patch) continue;
    latestByPatch.set(game.patch, Math.max(latestByPatch.get(game.patch) || 0, Date.parse(game.date) || 0));
  }
  const patchesByRecency = [...latestByPatch.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([patch]) => patch);
  const patchDistance = new Map(patchesByRecency.map((patch, index) => [patch, index]));
  const weights = new Map(history.map(({ game }) => {
    const gameTime = Date.parse(game.date);
    const ageWeight = Number.isFinite(gameTime)
      ? Math.pow(0.5, Math.max(0, (targetTime - gameTime) / DAY_MS) / AGE_HALF_LIFE_DAYS)
      : 0.25;
    const patchAge = game.patch ? patchDistance.get(game.patch) ?? Math.max(1, patchesByRecency.length) : Math.max(1, patchesByRecency.length);
    return [gameKey(game), Math.pow(PATCH_RETENTION, patchAge) * ageWeight];
  }));

  const profiles = {};
  const globalCounts = emptyCounts();
  const weightedGlobalCounts = emptyCounts();
  const patchCounts = new Map();
  const patchGameIds = new Map();
  const gameIds = new Set();
  const teamGameEntries = new Map();
  const participants = [];
  const tacticalGames = [];
  const roleHistory = [];
  let weightedObservations = 0;
  let observations = 0;

  for (const { game } of history) {
    const weight = weights.get(gameKey(game)) || 0;
    const gameId = gameKey(game);
    gameIds.add(gameId);
    if (game.patch) {
      const patchGames = patchGameIds.get(game.patch) || new Set();
      patchGames.add(gameId);
      patchGameIds.set(game.patch, patchGames);
    }
    for (const [teamId, side] of [[game.blue, 'blue'], [game.red, 'red']]) {
      const profile = profileFor(teamId, profiles);
      profile.matches += 1;
      profile.sideRecord[side].games += 1;
      if (game.winner === teamId) profile.sideRecord[side].wins += 1;
      const teamGames = teamGameEntries.get(teamId) || [];
      teamGames.push({ game, weight });
      teamGameEntries.set(teamId, teamGames);

      for (const player of game.players[teamId] || []) {
        addPlayerPick(profile, player.id, player.champion, weight);
        addCount(globalCounts, player.champion);
        addCount(weightedGlobalCounts, player.champion, weight);
        observations += 1;
        weightedObservations += weight;
        if (game.patch) {
          const counts = patchCounts.get(game.patch) || {};
          addCount(counts, player.champion);
          patchCounts.set(game.patch, counts);
        }
        participants.push({ gameId, teamId, championId: player.champion, playerId: player.id, playerName: player.id });
        roleHistory.push({
          playerId: player.id,
          gameId,
          playedAt: game.date,
          roles: catalog[player.champion]?.roles || [],
        });
      }
    }
    tacticalGames.push({
      gameId,
      winnerTeamId: game.winner,
      team1Id: game.blue,
      team1Side: 'blue',
      team2Id: game.red,
      team2Side: 'red',
      weight,
    });
  }

  for (const [teamId, entries] of teamGameEntries) {
    const recent = [...entries].sort((left, right) => left.game.date.localeCompare(right.game.date)).slice(-10);
    const profile = profiles[teamId];
    profile.recentGames = recent.length;
    const latest = recent.at(-1)?.game;
    profile.latestPatch = latest?.patch;
    profile.latestPlayedAt = latest?.date;
    for (const { game } of recent) {
      for (const player of game.players[teamId] || []) {
        addCount(profile.recentChampionPicks, player.champion);
        const playerCounts = profile.recentPlayerChampionPicks[player.id]
          || (profile.recentPlayerChampionPicks[player.id] = {});
        addCount(playerCounts, player.champion);
      }
    }
  }

  const currentPatch = patchesByRecency[0];
  const currentPatchPickCounts = currentPatch ? patchCounts.get(currentPatch) || {} : {};
  const draftTurnIndex = buildDraftTurnIndex(history, weights, day, patchesByRecency);
  return {
    weights,
    roleHistory,
    profiles,
    insights: {
      games: gameIds.size,
      observations,
      weightedObservations,
      currentPatch,
      currentPatchPickCounts,
      currentPatchObservations: Object.values(currentPatchPickCounts).reduce((sum, count) => sum + count, 0),
      patchGames: Object.fromEntries([...patchGameIds].map(([patch, ids]) => [patch, ids.size])),
      championPickCounts: globalCounts,
      weightedChampionPickCounts: weightedGlobalCounts,
      teams: profiles,
      draftTurnIndex,
    },
    draftTacticalEvidence: buildDraftTacticalEvidence(participants, tacticalGames, catalogToChampions(catalog)),
  };
}

function catalogToChampions(catalog) {
  return Object.entries(catalog).map(([id, champion]) => ({
    id: Number(id),
    name: champion.name,
    title: '',
    roles: champion.roles || [],
    region: '',
    image: '',
  }));
}

function createHistoricalState(game, row, catalog) {
  const actions = game.actions.slice(0, row.step_index);
  const picks = { blue: [], red: [] };
  const bans = { blue: [], red: [] };
  const history = [];
  let currentBanIndex = 0;
  let currentPickIndex = 0;

  for (const [index, action] of actions.entries()) {
    const side = sideForTeam(game, action.team);
    history.push({ type: action.kind, side, championId: action.champion, timestamp: Date.parse(game.date) + index });
    if (action.kind === 'ban') {
      bans[side].push(action.champion);
      currentBanIndex += 1;
    } else {
      const ownPicks = picks[side];
      ownPicks.push({ order: index + 1, championId: action.champion, slot: ownPicks.length + 1 });
      currentPickIndex += 1;
    }
  }

  const currentActions = new Set(actions.map(({ champion }) => champion));
  const locked = (row.unavailable_champs || []).filter((champion) => !currentActions.has(champion));
  return {
    gameNumber: game.game_number,
    phase: row.action_type,
    side: row.side,
    userSide: row.side,
    firstSide: row.first_side,
    bans,
    picks,
    fearlessPool: Object.keys(catalog).map(Number).filter((champion) => !locked.includes(champion)),
    history,
    redoStack: [],
    slotHistory: [],
    slotRedoStack: [],
    currentBanIndex,
    currentPickIndex,
  };
}

function plannerInput(entry, row, snapshot, champions, teamNames, draftPickEvidence) {
  const { game } = entry;
  const userTeamId = row.acting_team_id;
  const opponentTeamId = row.opposing_team_id;
  const lineups = {};
  for (const teamId of [game.blue, game.red]) {
    const players = (game.players[teamId] || []).map(({ id }) => ({ playerId: id, name: id, role: '' }));
    lineups[teamId] = assignLatestLineup(players, snapshot.roleHistory);
  }
  const userLineup = lineups[userTeamId] || [];
  const opponentLineup = lineups[opponentTeamId] || [];
  const playerNames = Object.fromEntries([...userLineup, ...opponentLineup].map(({ playerId, name }) => [playerId, name]));

  return {
    state: createHistoricalState(game, row, snapshot.catalog),
    champions,
    insights: snapshot.insights,
    userProfile: snapshot.profiles[userTeamId],
    opponentProfile: snapshot.profiles[opponentTeamId],
    userRoles: userLineup.map(({ role }) => role),
    opponentRoles: opponentLineup.map(({ role }) => role),
    userPlayerIds: userLineup.map(({ playerId }) => playerId),
    opponentPlayerIds: opponentLineup.map(({ playerId }) => playerId),
    playerNames,
    teamIds: { blue: game.blue, red: game.red },
    teamNames: { blue: teamNames[game.blue], red: teamNames[game.red] },
    draftPickEvidence,
    draftTacticalEvidence: snapshot.draftTacticalEvidence,
  };
}

function reliabilityStats() {
  return { raw: createMetricAccumulator(), calibrated: createMetricAccumulator() };
}

export function evaluateDraftHeuristicCalibration(days, catalog, {
  teamNames = {},
  warmupDays = 14,
  minimumCalibrationActions = DEFAULT_MIN_CALIBRATION_ACTIONS,
  maximumCalibrationActions = DEFAULT_MAX_CALIBRATION_ACTIONS,
  refitDays = DEFAULT_REFIT_DAYS,
  reviewGames,
} = {}) {
  if (!Number.isSafeInteger(warmupDays) || warmupDays < 1) throw new RangeError('warmupDays must be a positive integer');
  if (!Number.isSafeInteger(minimumCalibrationActions) || minimumCalibrationActions < 1) throw new RangeError('minimumCalibrationActions must be a positive integer');
  if (!Number.isSafeInteger(maximumCalibrationActions) || maximumCalibrationActions < minimumCalibrationActions) throw new RangeError('maximumCalibrationActions must be at least minimumCalibrationActions');
  if (!Number.isSafeInteger(refitDays) || refitDays < 1) throw new RangeError('refitDays must be a positive integer');

  const champions = catalogToChampions(catalog);
  const entries = [...days.values()].flat();
  const dates = [...days.keys()].sort();
  if (reviewGames !== undefined && (!Number.isSafeInteger(reviewGames) || reviewGames < 1)) {
    throw new RangeError('reviewGames must be a positive integer when requested');
  }
  const reviewEntries = reviewGames ? selectDraftReviewEntries(days, warmupDays, reviewGames) : [];
  if (reviewGames && !reviewEntries.length) {
    throw new Error('No eligible held-out drafts are available for review; check archive coverage or reduce warmupDays');
  }
  const reviewEntryKeys = new Set(reviewEntries.map(({ game }) => `${game.series_id}:${game.game_number}`));
  const reviewCases = [];
  const reviewAnswers = [];
  const completedEntries = [...entries].sort((left, right) => left.trainDay.localeCompare(right.trainDay));
  const history = [];
  let completedIndex = 0;
  let calibrationRows = [];
  let lastFitIndex = -refitDays;
  let temperature = 1;
  let temperatureFit;
  const folds = [];
  const rawMetrics = createMetricAccumulator();
  const calibratedMetrics = createMetricAccumulator();
  const byActionType = { pick: reliabilityStats(), ban: reliabilityStats() };
  const stabilityOverall = createStabilityAccumulator();
  const stabilityByActionType = { pick: createStabilityAccumulator(), ban: createStabilityAccumulator() };
  const stabilityByStep = {};
  const heldOutDays = dates.slice(warmupDays);

  for (const [dateIndex, day] of dates.entries()) {
    while (completedIndex < completedEntries.length && completedEntries[completedIndex].trainDay < day) {
      history.push(completedEntries[completedIndex]);
      completedIndex += 1;
    }
    const snapshot = buildHistoricalPlannerSnapshot(history, catalog, day);
    snapshot.catalog = catalog;
    const heldOut = dateIndex >= warmupDays;
    const fold = {
      date: day,
      actions: 0,
      top1: 0,
      top3: 0,
      calibrationTrainingActions: calibrationRows.length,
      temperature: null,
      temperatureSource: null,
    };

    if (dateIndex - lastFitIndex >= refitDays) {
      temperatureFit = fitDraftHeuristicTemperature(calibrationRows, minimumCalibrationActions);
      if (temperatureFit) {
        temperature = temperatureFit.temperature;
        fold.temperatureSource = 'walk-forward-fitted';
      } else {
        temperature = 1;
        fold.temperatureSource = 'identity; insufficient prior actions';
      }
      lastFitIndex = dateIndex;
    }
    fold.temperature = temperature;

    const dateCalibrationRows = [];
    for (const entry of days.get(day) || []) {
      const { game } = entry;
      const draftPickEvidence = buildDraftPickEvidence(
        snapshot.insights.draftTurnIndex,
        { blue: game.blue, red: game.red },
        game.game_number,
        champions.map(({ id }) => id),
        Date.parse(`${day}T00:00:00.000Z`),
      );
      for (const row of entry.rows) {
        const input = plannerInput(entry, row, snapshot, champions, teamNames, draftPickEvidence);
        const rankedCandidates = rankDraftCandidates(input);
        const ranking = rankedCandidates.map(({ champion, score }) => ({ champion: champion.id, score }));
        if (!ranking.length || !ranking.some(({ champion }) => champion === row.champion_id)) {
          throw new Error(`Historical action ${row.champion_id} at ${entry.game.series_id}/${entry.game.game_number}/${row.step_index} is outside legal planner support`);
        }
        if (reviewEntryKeys.has(`${entry.game.series_id}:${entry.game.game_number}`)) {
          const scenarios = planDraftScenarios(input);
          const decision = buildDraftDecision(input, scenarios);
          if (!decision) {
            throw new Error(`Unable to build review decision at ${entry.game.series_id}/${entry.game.game_number}/${row.step_index}`);
          }
          const reviewCase = createDraftReviewCase({ entry, row, input, decision, catalog });
          reviewCases.push(reviewCase);
          reviewAnswers.push(createDraftReviewAnswer({ caseId: reviewCase.id, row, catalog }));
        }
        if (heldOut) {
          const leaderId = ranking[0].champion;
          const counterfactualState = {
            ...input.state,
            bans: {
              ...input.state.bans,
              [input.state.userSide]: [...input.state.bans[input.state.userSide], leaderId],
            },
          };
          const counterfactualRanking = rankDraftCandidates({ ...input, state: counterfactualState });
          const candidateSets = selectStabilityCandidateSets(input, rankedCandidates, counterfactualRanking);
          const stability = compareAlternativeSets(candidateSets.baseline, candidateSets.afterRemoval);
          addStability(stabilityOverall, stability.score);
          addStability(stabilityByActionType[row.action_type], stability.score);
          const stepAccumulator = stabilityByStep[row.step_index] ||= createStabilityAccumulator();
          addStability(stepAccumulator, stability.score);
        }
        const trainingExample = { ranking, actualChampion: row.champion_id };
        dateCalibrationRows.push(trainingExample);
        if (!heldOut) continue;

        const rawProbabilities = softmaxScores(ranking, 1);
        const calibratedProbabilities = softmaxScores(ranking, temperature);
        addMetrics(rawMetrics, ranking, rawProbabilities, row.champion_id);
        addMetrics(calibratedMetrics, ranking, calibratedProbabilities, row.champion_id);
        addMetrics(byActionType[row.action_type].raw, ranking, rawProbabilities, row.champion_id);
        addMetrics(byActionType[row.action_type].calibrated, ranking, calibratedProbabilities, row.champion_id);
        const actualRank = ranking.findIndex(({ champion }) => champion === row.champion_id);
        fold.actions += 1;
        fold.top1 += Number(actualRank === 0);
        fold.top3 += Number(actualRank < 3);
      }
    }

    if (heldOut) folds.push({
      ...fold,
      top1Agreement: fold.actions ? fold.top1 / fold.actions : null,
      top3Agreement: fold.actions ? fold.top3 / fold.actions : null,
    });
    calibrationRows.push(...dateCalibrationRows);
    if (calibrationRows.length > maximumCalibrationActions) {
      calibrationRows = calibrationRows.slice(-maximumCalibrationActions);
    }
  }

  const byType = Object.fromEntries(Object.entries(byActionType).map(([type, stats]) => [type, {
    raw: summarizeMetrics(stats.raw),
    calibrated: summarizeMetrics(stats.calibrated),
  }]));
  const evaluatedActions = rawMetrics.actions;
  const calibrationImprovement = evaluatedActions
    ? summarizeMetrics(rawMetrics).meanMulticlassLogLoss - summarizeMetrics(calibratedMetrics).meanMulticlassLogLoss
    : null;
  const recommendationStability = {
    version: 1,
    target: 'Sensitivity of live-heuristic top alternatives to removing the lead candidate in held-out historical draft states; not strategic value, confidence, or win probability.',
    method: 'For each held-out action, remove the current top-ranked candidate from legal availability and rerun the production ranker with the same point-in-time inputs. Pick comparisons filter both rankings to the lead pick intent’s viable roles and styles before measuring top-two Jaccard overlap; ban comparisons use the raw top two. Scores range from 0 to 1; 1 means an identical alternative set within that scope.',
    heldOutActions: stabilityOverall.actions,
    overall: summarizeStability(stabilityOverall),
    byActionType: Object.fromEntries(Object.entries(stabilityByActionType).map(([type, counts]) => [type, summarizeStability(counts)])),
    byDraftStep: Object.fromEntries(Object.entries(stabilityByStep).map(([step, counts]) => [step, summarizeStability(counts)])),
  };
  const reviewArtifacts = reviewGames ? createDraftReviewArtifacts({
    cases: reviewCases,
    answers: reviewAnswers,
    requestedGames: reviewGames,
    heldOutDates: dates.slice(warmupDays),
  }) : undefined;

  return {
    version: 1,
    target: 'Agreement between the live coaching-heuristic top recommendation and the observed professional action; not draft quality, win probability, or recommendation value.',
    method: 'Replays every legal draft action with the production candidate-ranking heuristic. Fits a single softmax temperature to earlier out-of-fold action rankings, refitting on a bounded rolling history; each UTC date is held out as a block.',
    historyBoundary: 'Only verified draft games whose entire series ended before the target UTC start date contribute historical profiles, current-patch rates, draft-turn evidence, role histories, and tactical evidence. Same-day and unfinished-series observations are withheld.',
    scope: 'Both pick and ban turns are scored. The calibrated softmax estimates the historical action distribution conditional on legal candidates; it does not estimate match wins and is not enabled in the live UI.',
    rosterAssumption: 'The roster IDs recorded for the target game are used as a proxy for the lineup announced before draft. The archive does not provide announcement timestamps.',
    calibration: {
      minimumPriorActions: minimumCalibrationActions,
      maximumPriorActions: maximumCalibrationActions,
      refitEveryEligibleDates: refitDays,
      latestFit: temperatureFit || null,
      heldOutActions: evaluatedActions,
      meanLogLossImprovementFromTemperature: calibrationImprovement,
      raw: summarizeMetrics(rawMetrics),
      calibrated: summarizeMetrics(calibratedMetrics),
      byActionType: byType,
    },
    walkForward: {
      warmupDates: warmupDays,
      scoredDates: heldOutDays.length,
      heldOutDateRange: heldOutDays.length ? { first: heldOutDays[0], last: heldOutDays.at(-1) } : null,
      folds,
    },
    recommendationStability,
    ...(reviewArtifacts ? { reviewArtifacts } : {}),
    limitations: [
      'Professional action agreement is an imperfect proxy for coaching usefulness; disagreement is not proof a suggestion was wrong.',
      'The score is calibrated as a conditional action distribution over currently legal catalog champions, not as confidence that the top recommendation is strategically correct.',
      'Historical player lineups are used as a proxy for pre-draft announced rosters because the archive does not include roster announcement times.',
      'Evidence uses only completed series with verified draft actions available to the archive loader; coverage can differ from the browser data service.',
      'Reliability bins and aggregate metrics are descriptive and should be reviewed by phase, patch, team and sample size before any product display.',
    ],
  };
}

export function createCalibrationOutput(archive, report) {
  const { reviewArtifacts, ...calibrationReport } = report;
  return { archive, ...calibrationReport };
}

async function main() {
  const { values } = parseArgs({ options: {
    'limit-series': { type: 'string' },
    'warmup-days': { type: 'string' },
    'minimum-calibration-actions': { type: 'string' },
    'maximum-calibration-actions': { type: 'string' },
    'refit-days': { type: 'string' },
    'review-games': { type: 'string' },
    'review-artifact-dir': { type: 'string' },
    'review-only': { type: 'boolean', default: false },
    'no-write': { type: 'boolean', default: false },
    out: { type: 'string' },
  } });
  const positiveInteger = (value, fallback) => {
    if (value === undefined) return fallback;
    if (!/^\d+$/.test(value) || Number(value) < 1) throw new Error(`Expected positive integer: ${value}`);
    return Number(value);
  };
  const dataRoot = resolve(process.env.STL_DATA_DIR || resolve(import.meta.dirname, '..', 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main'));
  const outputPath = resolve(values.out || '.draft-lab', values.out ? '' : 'draft_heuristic_calibration.json');
  const outputDirectory = dirname(outputPath);
  const stabilityPath = resolve(outputDirectory, 'recommendation_stability.json');
  const banValidationPath = resolve(outputDirectory, 'ban_validation.json');
  const reviewArtifactDirectory = resolve(values['review-artifact-dir'] || outputDirectory);
  const reviewQueuePath = resolve(reviewArtifactDirectory, 'recommendation_review_queue.json');
  const reviewKeyPath = resolve(reviewArtifactDirectory, 'recommendation_review_key.json');
  const featureImportancePath = resolve(outputDirectory, 'report_feature_importance.json');
  const draftLabReportPath = resolve(outputDirectory, 'report.json');
  const reviewGames = positiveInteger(values['review-games'], undefined);
  const reviewOnly = values['review-only'];
  if (reviewOnly && !reviewGames) throw new Error('--review-only requires --review-games');
  registerPipelineManifest({
    pipeline: 'draft-heuristic-calibration',
    inputs: [
      { name: 'GRID archive file inventory', path: dataRoot, recursive: true },
      { name: 'GRID series metadata', path: resolve(dataRoot, 'lol', 'series.csv') },
      { name: 'GRID game metadata', path: resolve(dataRoot, 'meta', 'games.csv') },
      { name: 'GRID roster metadata', path: resolve(dataRoot, 'meta', 'rosters.csv') },
      { name: 'GRID team metadata', path: resolve(dataRoot, 'meta', 'teams.csv') },
      { name: 'Champion catalog', path: resolve('public', 'data', 'champions.json') },
      { name: 'Draft rules', path: resolve('scripts', 'draftLabRules.json') },
      { name: 'Action-specific historical-policy feature importance', path: featureImportancePath },
      { name: 'Historical-policy ban evidence', path: draftLabReportPath },
    ],
    outputs: [
      ...(!reviewOnly ? [
        { name: 'Live heuristic calibration report', path: outputPath },
        { name: 'Recommendation stability report', path: stabilityPath },
        { name: 'Pick and ban validation report', path: banValidationPath },
      ] : []),
      ...(reviewGames ? [
        { name: 'Human review queue without current action labels', path: reviewQueuePath },
        { name: 'Separate observed-action answer key', path: reviewKeyPath },
      ] : []),
    ],
    sources: [
      resolve('scripts', 'draftHeuristicCalibration.mjs'),
      resolve('scripts', 'draftLabArchive.mjs'),
      resolve('scripts', 'draftLab.mjs'),
      resolve('scripts', 'draftDecisionReports.mjs'),
      resolve('scripts', 'draftReviewBundle.mjs'),
      resolve('src', 'services', 'roleAssignment.ts'),
      resolve('src', 'services', 'DraftTacticalAnalysis.ts'),
      resolve('src', 'services', 'DraftTurnHistory.ts'),
      resolve('src', 'services', 'DraftScenarioPlanner.ts'),
      resolve('src', 'services', 'DraftDecisionEngine.ts'),
      resolve('src', 'core', 'draftCore.ts'),
      resolve('src', 'services', 'FearlessDraftRules.ts'),
      resolve('src', 'services', 'DraftApproaches.ts'),
      resolve('src', 'data', 'currentTeams2026.ts'),
    ],
  });
  const [featureImportance, draftLabReport] = await Promise.all([
    readFile(featureImportancePath, 'utf8').then(JSON.parse),
    readFile(draftLabReportPath, 'utf8').then(JSON.parse),
  ]);
  if (!values['no-write']) assertDraftLabPersistenceGates(draftLabReport);
  if (!featureImportance.byActionType?.pick || !featureImportance.byActionType?.ban
    || !draftLabReport.signalValidation?.byActionType?.pick
    || !draftLabReport.signalValidation?.byActionType?.ban
    || !draftLabReport.signalValidation?.banIntentAnalysis) {
    throw new Error('Run npm run lab:draft with matching options first to generate action-specific ablations and ban evidence');
  }
  for (const actionType of ['pick', 'ban']) {
    if (featureImportance.byActionType[actionType].heldOutActions
      !== draftLabReport.signalValidation.byActionType[actionType].fullModel.actions) {
      throw new Error(`The draft-lab ${actionType} reports are from different held-out action sets; rerun npm run lab:draft`);
    }
  }
  const rules = JSON.parse(await readFile(resolve('scripts', 'draftLabRules.json'), 'utf8'));
  const { games, catalog, teamNames, diagnostics } = await loadArchive({
    limitSeries: positiveInteger(values['limit-series'], undefined),
  });
  const prepared = prepare(games, catalog, rules);
  const report = evaluateDraftHeuristicCalibration(prepared.days, catalog, {
    teamNames,
    warmupDays: positiveInteger(values['warmup-days'], 14),
    minimumCalibrationActions: positiveInteger(values['minimum-calibration-actions'], DEFAULT_MIN_CALIBRATION_ACTIONS),
    maximumCalibrationActions: positiveInteger(values['maximum-calibration-actions'], DEFAULT_MAX_CALIBRATION_ACTIONS),
    refitDays: positiveInteger(values['refit-days'], DEFAULT_REFIT_DAYS),
    reviewGames,
  });
  const output = createCalibrationOutput(
    { diagnostics, skipped: prepared.skipped, eligibleDates: prepared.days.size },
    report,
  );
  const banValidation = buildBanValidationReport(
    report,
    featureImportance,
    draftLabReport.signalValidation.banIntentAnalysis,
  );
  if (!values['no-write']) {
    await mkdir(reviewGames ? reviewArtifactDirectory : dirname(outputPath), { recursive: true });
    await Promise.all([
      ...(!reviewOnly ? [
        writeFile(outputPath, JSON.stringify(output, null, 2)),
        writeFile(stabilityPath, JSON.stringify(report.recommendationStability, null, 2)),
        writeFile(banValidationPath, JSON.stringify(banValidation, null, 2)),
      ] : []),
      ...(report.reviewArtifacts ? [
        writeFile(reviewQueuePath, JSON.stringify(report.reviewArtifacts.queue, null, 2)),
        writeFile(reviewKeyPath, JSON.stringify(report.reviewArtifacts.key, null, 2)),
      ] : []),
    ]);
  }
  console.log(JSON.stringify({
    archive: output.archive,
    heldOutActions: report.calibration.heldOutActions,
    raw: report.calibration.raw,
    calibrated: report.calibration.calibrated,
    meanLogLossImprovementFromTemperature: report.calibration.meanLogLossImprovementFromTemperature,
    recommendationStability: report.recommendationStability.overall,
    pickTop3: banValidation.pickTop3,
    banTop3: banValidation.banTop3,
    heldOutDateRange: report.walkForward.heldOutDateRange,
    reportPath: values['no-write'] || reviewOnly ? null : values.out || '.draft-lab\\draft_heuristic_calibration.json',
    stabilityPath: values['no-write'] || reviewOnly ? null : stabilityPath,
    banValidationPath: values['no-write'] || reviewOnly ? null : banValidationPath,
    reviewSample: report.reviewArtifacts?.queue.sample || null,
    reviewQueuePath: values['no-write'] || !report.reviewArtifacts ? null : reviewQueuePath,
    reviewKeyPath: values['no-write'] || !report.reviewArtifacts ? null : reviewKeyPath,
  }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();