import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DuckDBInstance } from '@duckdb/node-api';
import * as ort from 'onnxruntime-web';
import { loadArchive } from './draftLabArchive.mjs';
import { registerPipelineManifest } from './pipelineManifest.mjs';
import { empiricalBayesMean, enumerateRoleAssignments, normalizeDraftRole } from '../src/core/draftCore.ts';
import {
  DRAFT_OUTCOME_BASELINE_FEATURE_COUNT,
  DRAFT_OUTCOME_FEATURES,
  normalizeDraftOutcomeFeatures,
  sigmoid,
} from '../src/core/draftOutcomeModel.ts';

const projectRoot = resolve(import.meta.dirname, '..');
const defaultOutput = resolve(projectRoot, '.draft-lab', 'draft-outcome-model');
const priorStrengths = { player: 4, pair: 5, matchup: 5, champion: 10 };
const eloK = 32;
const ROLES = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'];

function mean(values) {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : 0;
}

function recordFor(map, key) {
  return map.get(key) || { games: 0, wins: 0 };
}

function bayesEdge(record, priorWeight) {
  if (!record?.games) return 0;
  return empiricalBayesMean(record.wins, record.games, 0.5, priorWeight) - 0.5;
}

function stageFeatures(stage = '') {
  const normalized = stage.toLowerCase();
  return [
    /regular|split|season|league/.test(normalized) ? 1 : 0,
    /group|cup|swiss/.test(normalized) ? 1 : 0,
    /playoff|final|championship|regional|promotion/.test(normalized) ? 1 : 0,
  ];
}

function normalizedSeriesKey(seriesId) {
  return String(seriesId ?? '');
}

function championRoles(catalog, championId) {
  return [...new Set((catalog[championId]?.roles || []).map(normalizeDraftRole).filter(Boolean))];
}

function softmax(values) {
  const maximum = Math.max(...values);
  const exponentials = values.map((value) => Math.exp(value - maximum));
  const total = exponentials.reduce((sum, value) => sum + value, 0);
  return exponentials.map((value) => value / total);
}

function teamRoleDistribution(game, side, history, catalog) {
  const players = game.players?.[game[side]] || [];
  if (players.length !== ROLES.length) return undefined;
  const optionsByPlayer = players.map((player) => {
    const roleEvidence = history.playerRoleEligibility.get(String(player.id)) || new Map();
    const totalEvidence = [...roleEvidence.values()].reduce((sum, value) => sum + value, 0);
    return championRoles(catalog, player.champion).map((role) => ({
      role,
      score: 20 + Math.log(((roleEvidence.get(role) || 0) + 1) / (totalEvidence + ROLES.length)),
    }));
  });
  if (optionsByPlayer.some((options) => options.length === 0)) return undefined;
  const assignments = enumerateRoleAssignments(optionsByPlayer, ROLES, true);
  if (!assignments.length) return undefined;
  const assignmentWeights = softmax(assignments.map(({ score }) => score));
  const roleChampionProbabilities = Object.fromEntries(ROLES.map((role) => [role, {}]));
  const playerRoleProbabilities = Object.fromEntries(players.map((player) => [String(player.id), Object.fromEntries(ROLES.map((role) => [role, 0]))]));
  assignments.forEach(({ roles }, assignmentIndex) => {
    const probability = assignmentWeights[assignmentIndex];
    roles.forEach((role, playerIndex) => {
      if (!role) return;
      const player = players[playerIndex];
      const playerId = String(player.id);
      playerRoleProbabilities[playerId][role] += probability;
      const championId = String(player.champion);
      const roleChampions = roleChampionProbabilities[role];
      roleChampions[championId] = (roleChampions[championId] || 0) + probability;
    });
  });
  return { players, roleChampionProbabilities, playerRoleProbabilities, assignmentCount: assignments.length };
}

function createHistory() {
  return {
    elo: new Map(),
    playerChampions: new Map(),
    playerRoleEligibility: new Map(),
    championPairs: new Map(),
    laneMatchups: new Map(),
    champions: new Map(),
    completedSeries: 0,
    completedGames: 0,
    latestCompletion: null,
  };
}

function featureVector(game, side, roleAssignments, history, firstPickSide) {
  const otherSide = side === 'blue' ? 'red' : 'blue';
  const ownPlayers = roleAssignments[side].players;
  const ownElo = history.elo.get(game[side]) ?? 1500;
  const enemyElo = history.elo.get(game[otherSide]) ?? 1500;
  const [stageRegular, stageGroups, stagePlayoffs] = stageFeatures(game.stage);
  const playerComfort = ownPlayers.map((player) =>
    bayesEdge(recordFor(history.playerChampions, `${player.id}:${player.champion}`), priorStrengths.player));
  const pairEdges = [];
  for (let first = 0; first < ownPlayers.length; first += 1) {
    for (let second = first + 1; second < ownPlayers.length; second += 1) {
      const a = ownPlayers[first].champion;
      const b = ownPlayers[second].champion;
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      pairEdges.push(bayesEdge(recordFor(history.championPairs, key), priorStrengths.pair));
    }
  }
  const matchupEdges = ROLES.map((role) => {
    const blueChampions = roleAssignments.blue.roleChampionProbabilities[role];
    const redChampions = roleAssignments.red.roleChampionProbabilities[role];
    let expectedBlueEdge = 0;
    for (const [blueChampion, blueProbability] of Object.entries(blueChampions)) {
      for (const [redChampion, redProbability] of Object.entries(redChampions)) {
        const record = recordFor(history.laneMatchups, `${role}:${blueChampion}:${redChampion}`);
        expectedBlueEdge += blueProbability * redProbability * bayesEdge(record, priorStrengths.matchup);
      }
    }
    return side === 'blue' ? expectedBlueEdge : -expectedBlueEdge;
  });
  const championEdges = ownPlayers.map((player) =>
    bayesEdge(recordFor(history.champions, player.champion), priorStrengths.champion));

  return [
    Math.max(-4, Math.min(4, (ownElo - enemyElo) / 400)),
    side === 'blue' ? 1 : -1,
    firstPickSide === side ? 1 : -1,
    (Number(game.game_number) - 1) / 4,
    stageRegular,
    stageGroups,
    stagePlayoffs,
    mean(playerComfort),
    mean(pairEdges),
    mean(matchupEdges),
    mean(championEdges),
  ];
}

function buildSeriesIndex(games) {
  const bySeries = new Map();
  for (const game of games) {
    const key = normalizedSeriesKey(game.series_id);
    if (!bySeries.has(key)) bySeries.set(key, []);
    bySeries.get(key).push(game);
  }
  return [...bySeries.entries()].map(([seriesId, rows]) => {
    const ordered = [...rows].sort((a, b) => Number(a.game_number) - Number(b.game_number));
    const end = ordered.map(({ end }) => end).filter(Boolean).sort().at(-1);
    const first = ordered[0];
    const teams = new Set([first?.blue, first?.red]);
    const contiguousComplete = ordered.length > 0
      && ordered[0].game_number === 1
      && ordered.every((game, index) => game.end
        && Number.isInteger(game.game_number)
        && new Set([game.blue, game.red]).size === 2
        && [game.blue, game.red].every((team) => teams.has(team))
        && game.winner && teams.has(game.winner)
        && (index === 0 || game.game_number === ordered[index - 1].game_number + 1));
    const teamWins = [...teams].map((team) => ordered.filter((game) => game.winner === team).length);
    const listedWinners = new Set(ordered.map(({ series_winner }) => series_winner).filter(Boolean));
    const officialWinner = listedWinners.size === 1 && teams.has([...listedWinners][0]) ? [...listedWinners][0] : undefined;
    const inferredWinner = contiguousComplete && teamWins.length === 2 && teamWins[0] !== teamWins[1]
      ? teamWins[0] > teamWins[1] ? first.blue : first.red
      : undefined;
    const winner = officialWinner || inferredWinner;
    return {
      seriesId,
      rows: ordered.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.game_id).localeCompare(String(b.game_id))),
      end,
      winner,
      winnerSource: officialWinner ? 'official' : inferredWinner ? 'completed-game-results' : null,
      valid: Boolean(end && winner && contiguousComplete && ordered.every((game) => game.date && game.date <= end)),
    };
  }).filter((series) => series.valid).sort((a, b) => a.end.localeCompare(b.end) || a.seriesId.localeCompare(b.seriesId));
}

function updateHistoryForSeries(series, history, catalog) {
  const blueTeam = series.rows[0].blue;
  const redTeam = series.rows[0].red;
  const blueElo = history.elo.get(blueTeam) ?? 1500;
  const redElo = history.elo.get(redTeam) ?? 1500;
  const blueExpected = 1 / (1 + 10 ** ((redElo - blueElo) / 400));
  const blueWon = series.winner === blueTeam ? 1 : 0;
  history.elo.set(blueTeam, blueElo + eloK * (blueWon - blueExpected));
  history.elo.set(redTeam, redElo - eloK * (blueWon - blueExpected));
  history.completedSeries += 1;

  for (const game of series.rows) {
    const roleAssignments = {
      blue: teamRoleDistribution(game, 'blue', history, catalog),
      red: teamRoleDistribution(game, 'red', history, catalog),
    };
    if (!game.winner) continue;
    const blueWonGame = game.winner === game.blue;
    const teamWon = (side) => game.winner === game[side] ? 1 : 0;
    for (const side of ['blue', 'red']) {
      const roster = game.players?.[game[side]] || [];
      for (const player of roster) {
        const key = `${player.id}:${player.champion}`;
        const record = recordFor(history.playerChampions, key);
        record.games += 1;
        record.wins += teamWon(side);
        history.playerChampions.set(key, record);

        const championRecord = recordFor(history.champions, String(player.champion));
        championRecord.games += 1;
        championRecord.wins += teamWon(side);
        history.champions.set(String(player.champion), championRecord);
      }
      for (let first = 0; first < roster.length; first += 1) {
        for (let second = first + 1; second < roster.length; second += 1) {
          const a = roster[first].champion;
          const b = roster[second].champion;
          const key = a < b ? `${a}:${b}` : `${b}:${a}`;
          const record = recordFor(history.championPairs, key);
          record.games += 1;
          record.wins += teamWon(side);
          history.championPairs.set(key, record);
        }
      }
      for (const player of roster) {
        const roleTags = championRoles(catalog, player.champion);
        if (!roleTags.length) continue;
        const playerId = String(player.id);
        const roleEvidence = history.playerRoleEligibility.get(playerId) || new Map();
        const contribution = 1 / roleTags.length;
        for (const role of roleTags) roleEvidence.set(role, (roleEvidence.get(role) || 0) + contribution);
        history.playerRoleEligibility.set(playerId, roleEvidence);
      }
    }
    if (roleAssignments.blue && roleAssignments.red) {
      for (const role of ROLES) {
        const blueChampions = roleAssignments.blue.roleChampionProbabilities[role];
        const redChampions = roleAssignments.red.roleChampionProbabilities[role];
        for (const [blueChampion, blueProbability] of Object.entries(blueChampions)) {
          for (const [redChampion, redProbability] of Object.entries(redChampions)) {
            const weight = blueProbability * redProbability;
            const key = `${role}:${blueChampion}:${redChampion}`;
            const record = recordFor(history.laneMatchups, key);
            record.games += weight;
            record.wins += weight * blueWonGame;
            history.laneMatchups.set(key, record);
          }
        }
      }
    }
    history.completedGames += 1;
  }
  history.latestCompletion = series.end;
}

export function buildCausalPerGameDataset(games, catalog) {
  const ordered = [...games].sort((a, b) => a.date.localeCompare(b.date) || String(a.game_id).localeCompare(String(b.game_id)));
  const series = buildSeriesIndex(ordered);
  const history = createHistory();
  const rows = [];
  const diagnostics = {
    sourceGames: games.length,
    includedGames: 0,
    skipped: {},
    historySeries: 0,
    historyGames: 0,
    dates: 0,
    sameSeriesHistoryLeakage: 0,
    maxPriorEndViolations: 0,
  };
  const increment = (key) => { diagnostics.skipped[key] = (diagnostics.skipped[key] || 0) + 1; };
  let completionIndex = 0;
  const seenDates = new Set();
  const seenGameIds = new Set();

  for (const game of ordered) {
    if (!game.game_id || !game.series_id || !game.date || !game.winner || !game.blue || !game.red) {
      increment('missingGameKeyOrResult');
      continue;
    }
    if (seenGameIds.has(String(game.game_id))) {
      increment('duplicateGameId');
      continue;
    }
    seenGameIds.add(String(game.game_id));
    if (!Number.isFinite(Date.parse(game.date))) {
      increment('invalidDate');
      continue;
    }
    if (game.winner !== game.blue && game.winner !== game.red) {
      increment('invalidWinner');
      continue;
    }
    while (completionIndex < series.length && series[completionIndex].end < game.date) {
      const completed = series[completionIndex++];
      if (completed.seriesId === normalizedSeriesKey(game.series_id)) {
        diagnostics.sameSeriesHistoryLeakage += 1;
        continue;
      }
      updateHistoryForSeries(completed, history, catalog);
      diagnostics.historySeries += 1;
      diagnostics.historyGames = history.completedGames;
    }
    const roleAssignments = {
      blue: teamRoleDistribution(game, 'blue', history, catalog),
      red: teamRoleDistribution(game, 'red', history, catalog),
    };
    if (!roleAssignments.blue || !roleAssignments.red) {
      increment('incompleteOrInfeasibleRoleAssignment');
      continue;
    }
    if (history.latestCompletion && history.latestCompletion >= game.date) diagnostics.maxPriorEndViolations += 1;
    const firstPickAction = game.actions?.find((action, index) => index >= 6 && action.kind === 'pick');
    if (!firstPickAction) {
      increment('missingFirstPick');
      continue;
    }
    const firstPickSide = firstPickAction.team === game.blue ? 'blue' : firstPickAction.team === game.red ? 'red' : undefined;
    if (!firstPickSide) {
      increment('invalidFirstPickSide');
      continue;
    }
    const labels = { blue: game.winner === game.blue ? 1 : 0, red: game.winner === game.red ? 1 : 0 };
    rows.push({
      date: game.date,
      seriesId: String(game.series_id),
      gameId: String(game.game_id),
      gameNumber: Number(game.game_number),
      patch: String(game.patch || 'unknown'),
      stage: String(game.stage || 'unknown'),
      blueTeamId: String(game.blue),
      redTeamId: String(game.red),
      winnerTeamId: String(game.winner),
      firstPickSide,
      historyCutoffExclusive: game.date,
      maxPriorSeriesCompletion: history.latestCompletion,
      priorCompletedSeries: history.completedSeries,
      priorCompletedGames: history.completedGames,
      labels,
      features: {
        blue: featureVector(game, 'blue', roleAssignments, history, firstPickSide),
        red: featureVector(game, 'red', roleAssignments, history, firstPickSide),
      },
      roleAssignmentProbabilities: Object.fromEntries(['blue', 'red'].map((side) => [side, roleAssignments[side].playerRoleProbabilities])),
      roleAssignmentCount: { blue: roleAssignments.blue.assignmentCount, red: roleAssignments.red.assignmentCount },
      championsValid: ['blue', 'red'].every((side) => roleAssignments[side].players.every(({ champion }) => Boolean(catalog[champion]))),
    });
    diagnostics.includedGames += 1;
    seenDates.add(game.date.slice(0, 10));
  }
  diagnostics.dates = seenDates.size;
  return { rows, diagnostics };
}

function expandTrainingRows(games, featureIndices = DRAFT_OUTCOME_FEATURES.map((_, index) => index)) {
  return games.flatMap((game) => ['blue', 'red'].map((side) => ({
    gameId: game.gameId,
    date: game.date,
    side,
    label: game.labels[side],
    features: featureIndices.map((index) => game.features[side][index]),
  })));
}

export function fitLogisticRegression(trainingRows, { regularization = 0.05, epochs = 900, learningRate = 0.04 } = {}) {
  if (trainingRows.length < 20) throw new RangeError('At least 20 team-game rows are required to fit the outcome model');
  const width = trainingRows[0].features.length;
  if (trainingRows.some((row) => row.features.length !== width || row.features.some((value) => !Number.isFinite(value)))) {
    throw new TypeError('Training rows must contain consistent finite feature vectors');
  }
  const means = Array.from({ length: width }, (_, index) => mean(trainingRows.map((row) => row.features[index])));
  const scales = Array.from({ length: width }, (_, index) => {
    const variance = mean(trainingRows.map((row) => (row.features[index] - means[index]) ** 2));
    return Math.sqrt(variance) || 1;
  });
  const normalized = trainingRows.map((row) => normalizeDraftOutcomeFeatures(
    width === DRAFT_OUTCOME_FEATURES.length ? row.features : [...row.features, ...Array(DRAFT_OUTCOME_FEATURES.length - width).fill(0)],
    width === DRAFT_OUTCOME_FEATURES.length ? means : [...means, ...Array(DRAFT_OUTCOME_FEATURES.length - width).fill(0)],
    width === DRAFT_OUTCOME_FEATURES.length ? scales : [...scales, ...Array(DRAFT_OUTCOME_FEATURES.length - width).fill(1)],
  ).slice(0, width));
  const weights = Array(width + 1).fill(0);
  const prevalence = mean(trainingRows.map(({ label }) => label));
  weights[0] = Math.log(Math.max(1e-6, prevalence) / Math.max(1e-6, 1 - prevalence));

  for (let epoch = 0; epoch < epochs; epoch += 1) {
    const gradient = Array(width + 1).fill(0);
    normalized.forEach((features, rowIndex) => {
      let logit = weights[0];
      for (let index = 0; index < width; index += 1) logit += weights[index + 1] * features[index];
      const error = sigmoid(logit) - trainingRows[rowIndex].label;
      gradient[0] += error;
      for (let index = 0; index < width; index += 1) gradient[index + 1] += error * features[index];
    });
    const step = learningRate / trainingRows.length;
    weights[0] -= step * gradient[0];
    for (let index = 0; index < width; index += 1) {
      weights[index + 1] -= step * (gradient[index + 1] + regularization * weights[index + 1]);
    }
  }
  return { means, scales, weights, featureCount: width, regularization, epochs };
}

export function predictLogistic(model, features) {
  const normalized = features.map((value, index) => (value - model.means[index]) / model.scales[index]);
  return sigmoid(model.weights[0] + normalized.reduce((sum, value, index) => sum + value * model.weights[index + 1], 0));
}

function binaryMetrics(entries) {
  if (!entries.length) return { games: 0, logLoss: null, brier: null, accuracy: null };
  const epsilon = 1e-12;
  const logLoss = mean(entries.map(({ label, probability }) =>
    -(label * Math.log(Math.max(epsilon, probability)) + (1 - label) * Math.log(Math.max(epsilon, 1 - probability)))));
  const brier = mean(entries.map(({ label, probability }) => (probability - label) ** 2));
  const accuracy = mean(entries.map(({ label, probability }) => Number((probability >= 0.5) === Boolean(label))));
  return { games: entries.length, logLoss, brier, accuracy };
}

function predictGame(model, game, featureIndices) {
  const blueFeatures = featureIndices.map((index) => game.features.blue[index]);
  const redFeatures = featureIndices.map((index) => game.features.red[index]);
  const blueProbability = predictLogistic(model, blueFeatures);
  const redProbability = predictLogistic(model, redFeatures);
  return (blueProbability + (1 - redProbability)) / 2;
}

export function evaluateWalkForward(games, { warmupGames = 160, refitDates = 50 } = {}) {
  const dates = [...new Set(games.map(({ date }) => date.slice(0, 10)))].sort();
  const baselineIndices = Array.from({ length: DRAFT_OUTCOME_BASELINE_FEATURE_COUNT }, (_, index) => index);
  const fullIndices = DRAFT_OUTCOME_FEATURES.map((_, index) => index);
  const predictions = { baseline: [], full: [] };
  const folds = [];
  let cursor = 0;
  while (cursor < dates.length) {
    const startDate = dates[cursor];
    const trainGames = games.filter(({ date }) => date.slice(0, 10) < startDate);
    let end = cursor;
    while (end < dates.length && end < cursor + refitDates) end += 1;
    const blockDates = new Set(dates.slice(cursor, end));
    const testGames = games.filter(({ date }) => blockDates.has(date.slice(0, 10)));
    if (trainGames.length >= warmupGames && testGames.length) {
      const baselineRows = expandTrainingRows(trainGames, baselineIndices);
      const fullRows = expandTrainingRows(trainGames, fullIndices);
      const baseline = fitLogisticRegression(baselineRows);
      const full = fitLogisticRegression(fullRows);
      for (const game of testGames) {
        predictions.baseline.push({ gameId: game.gameId, label: game.labels.blue, probability: predictGame(baseline, game, baselineIndices) });
        predictions.full.push({ gameId: game.gameId, label: game.labels.blue, probability: predictGame(full, game, fullIndices) });
      }
      folds.push({
        trainGames: trainGames.length,
        testGames: testGames.length,
        lastTrainDate: trainGames.at(-1)?.date.slice(0, 10),
        startDate,
        endDate: dates[end - 1],
      });
    }
    cursor = end;
  }
  return {
    warmupGames,
    refitDates,
    folds,
    baseline: binaryMetrics(predictions.baseline),
    full: binaryMetrics(predictions.full),
    evaluatedGameIds: predictions.full.map(({ gameId }) => gameId),
    predictions,
  };
}

function encodeVarint(value) {
  let remaining = BigInt(value);
  const bytes = [];
  while (remaining > 0x7fn) {
    bytes.push(Number((remaining & 0x7fn) | 0x80n));
    remaining >>= 7n;
  }
  bytes.push(Number(remaining));
  return Buffer.from(bytes);
}

function protobufVarint(fieldNumber, value) {
  return Buffer.concat([encodeVarint(fieldNumber << 3), encodeVarint(value)]);
}

function protobufBytes(fieldNumber, value) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  return Buffer.concat([encodeVarint((fieldNumber << 3) | 2), encodeVarint(bytes.length), bytes]);
}

function protobufString(fieldNumber, value) {
  return protobufBytes(fieldNumber, Buffer.from(value, 'utf8'));
}

function packVarints(values) {
  return Buffer.concat(values.map(encodeVarint));
}

function tensorProto(name, dimensions, values) {
  const raw = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => raw.writeFloatLE(value, index * 4));
  return Buffer.concat([
    protobufBytes(1, packVarints(dimensions)),
    protobufVarint(2, 1),
    protobufString(8, name),
    protobufBytes(9, raw),
  ]);
}

function tensorShape(dimensions) {
  return Buffer.concat(dimensions.map((dimension) => protobufBytes(1,
    typeof dimension === 'string' ? protobufString(2, dimension) : protobufVarint(1, dimension))));
}

function valueInfo(name, dimensions) {
  const tensorType = Buffer.concat([
    protobufVarint(1, 1),
    protobufBytes(2, tensorShape(dimensions)),
  ]);
  return Buffer.concat([
    protobufString(1, name),
    protobufBytes(2, protobufBytes(1, tensorType)),
  ]);
}

export function createLinearSigmoidOnnx(model) {
  if (model.featureCount !== DRAFT_OUTCOME_FEATURES.length || model.weights.length !== model.featureCount + 1) {
    throw new RangeError('ONNX export requires a full draft outcome model with an intercept');
  }
  const graphNodes = [
    Buffer.concat([
      protobufString(1, 'features'), protobufString(1, 'weights'), protobufString(1, 'bias'),
      protobufString(2, 'logits'), protobufString(3, 'outcome-logit'), protobufString(4, 'Gemm'),
    ]),
    Buffer.concat([
      protobufString(1, 'logits'), protobufString(2, 'probability'),
      protobufString(3, 'outcome-probability'), protobufString(4, 'Sigmoid'),
    ]),
  ];
  const weights = model.weights.slice(1).map((weight) => Math.fround(weight));
  const bias = [Math.fround(model.weights[0])];
  const graph = Buffer.concat([
    ...graphNodes.map((node) => protobufBytes(1, node)),
    protobufString(2, 'draft-outcome-logistic'),
    protobufBytes(5, tensorProto('weights', [model.featureCount, 1], weights)),
    protobufBytes(5, tensorProto('bias', [1], bias)),
    protobufBytes(11, valueInfo('features', ['N', model.featureCount])),
    protobufBytes(12, valueInfo('probability', ['N', 1])),
  ]);
  const opset = Buffer.concat([protobufString(1, ''), protobufVarint(2, 13)]);
  return Buffer.concat([
    protobufVarint(1, 8),
    protobufString(2, 'draft-lab'),
    protobufString(3, '1'),
    protobufBytes(7, graph),
    protobufVarint(5, 1),
    protobufBytes(8, opset),
  ]);
}

export async function verifyOnnxRuntime(modelBytes, model, sample) {
  const session = await ort.InferenceSession.create(new Uint8Array(modelBytes), { executionProviders: ['wasm'] });
  try {
    const normalized = normalizeDraftOutcomeFeatures(sample, model.means, model.scales);
    const input = new ort.Tensor('float32', Float32Array.from(normalized), [1, normalized.length]);
    const output = await session.run({ features: input });
    const probability = Number(output.probability.data[0]);
    const expected = predictLogistic(model, sample);
    assert.ok(Number.isFinite(probability) && probability >= 0 && probability <= 1);
    assert.ok(Math.abs(probability - expected) < 1e-5, `ONNX parity error: ${probability} vs ${expected}`);
    return { probability, parityAbsoluteError: Math.abs(probability - expected) };
  } finally {
    await session.release();
  }
}

export async function benchmarkOnnxRuntime(modelBytes, model, samples, { warmups = 10, runs = 50 } = {}) {
  if (!samples.length || samples.some((sample) => sample.length !== model.featureCount)) {
    throw new RangeError('ONNX inference benchmark requires non-empty, consistent feature rows');
  }
  if (!Number.isSafeInteger(warmups) || warmups < 0 || !Number.isSafeInteger(runs) || runs < 1) {
    throw new RangeError('ONNX benchmark warmups and run count are invalid');
  }
  const session = await ort.InferenceSession.create(new Uint8Array(modelBytes), { executionProviders: ['wasm'] });
  const elapsed = [];
  try {
    for (let iteration = 0; iteration < warmups + runs; iteration += 1) {
      const start = performance.now();
      const batch = samples.flatMap((sample) => normalizeDraftOutcomeFeatures(sample, model.means, model.scales));
      const input = new ort.Tensor('float32', Float32Array.from(batch), [samples.length, model.featureCount]);
      const output = await session.run({ features: input });
      const duration = performance.now() - start;
      assert.equal(output.probability.data.length, samples.length);
      assert.ok(Array.from(output.probability.data).every((probability) => Number.isFinite(probability) && probability >= 0 && probability <= 1));
      if (iteration >= warmups) elapsed.push(duration);
    }
  } finally {
    await session.release();
  }
  const sorted = [...elapsed].sort((a, b) => a - b);
  return {
    batchSize: samples.length,
    warmups,
    runs,
    medianMs: sorted[Math.floor(sorted.length / 2)],
    p95Ms: sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)],
    includesFeatureNormalization: true,
    executionProvider: 'wasm',
  };
}

async function writePerGameParquet(rows, path) {
  if (!rows.length) throw new RangeError('Cannot write an empty per-game dataset');
  await mkdir(dirname(path), { recursive: true });
  const featureColumns = DRAFT_OUTCOME_FEATURES.flatMap((feature) => [`blue_${feature}`, `red_${feature}`]);
  const columns = [
    'game_date VARCHAR', 'series_id VARCHAR', 'game_id VARCHAR', 'game_number INTEGER', 'patch VARCHAR', 'stage VARCHAR',
    'first_pick_side VARCHAR', 'winner_team_id VARCHAR', 'blue_won BOOLEAN', 'prior_completed_series INTEGER',
    'prior_completed_games INTEGER', 'history_cutoff_exclusive VARCHAR', 'max_prior_completion VARCHAR',
    'blue_role_assignment_probabilities VARCHAR', 'red_role_assignment_probabilities VARCHAR',
    'blue_role_assignment_count INTEGER', 'red_role_assignment_count INTEGER',
    ...featureColumns.map((column) => `"${column}" DOUBLE`),
  ];
  const instance = await DuckDBInstance.create(':memory:', { threads: '2' });
  const connection = await instance.connect();
  try {
    await connection.run(`CREATE TABLE per_game_features (${columns.join(', ')})`);
    const appender = await connection.createAppender('per_game_features');
    try {
      for (const row of rows) {
        appender.appendVarchar(row.date);
        appender.appendVarchar(row.seriesId);
        appender.appendVarchar(row.gameId);
        appender.appendInteger(row.gameNumber);
        appender.appendVarchar(row.patch);
        appender.appendVarchar(row.stage);
        appender.appendVarchar(row.firstPickSide);
        appender.appendVarchar(row.winnerTeamId);
        appender.appendBoolean(Boolean(row.labels.blue));
        appender.appendInteger(row.priorCompletedSeries);
        appender.appendInteger(row.priorCompletedGames);
        appender.appendVarchar(row.historyCutoffExclusive);
        appender.appendVarchar(row.maxPriorSeriesCompletion || '');
        appender.appendVarchar(JSON.stringify(row.roleAssignmentProbabilities.blue));
        appender.appendVarchar(JSON.stringify(row.roleAssignmentProbabilities.red));
        appender.appendInteger(row.roleAssignmentCount.blue);
        appender.appendInteger(row.roleAssignmentCount.red);
        DRAFT_OUTCOME_FEATURES.forEach((_, index) => {
          appender.appendDouble(row.features.blue[index]);
          appender.appendDouble(row.features.red[index]);
        });
        appender.endRow();
      }
      appender.flushSync();
    } finally {
      appender.closeSync();
    }
    const parquetPath = resolve(path).replaceAll('\\', '/').replaceAll("'", "''");
    await connection.run(`COPY per_game_features TO '${parquetPath}' (FORMAT PARQUET)`);
    const verification = await connection.runAndReadAll(`SELECT count(*), count(DISTINCT game_id), min(game_date), max(game_date) FROM read_parquet('${parquetPath}')`);
    const [count, distinctGames, firstDate, lastDate] = verification.getRows()[0];
    assert.equal(Number(count), rows.length);
    assert.equal(Number(distinctGames), rows.length);
    return { rows: Number(count), firstDate, lastDate };
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
}

export async function buildAndTrainDraftOutcomeModel({
  games,
  catalog,
  outputDirectory = defaultOutput,
  noWrite = false,
  walkForward = {},
} = {}) {
  const { rows, diagnostics } = buildCausalPerGameDataset(games, catalog);
  if (rows.length < 200) throw new RangeError(`At least 200 games with feasible champion-tag role assignments are required, received ${rows.length}`);
  const evaluation = evaluateWalkForward(rows, walkForward);
  const eligibleForOptionalRanking = evaluation.full.games >= 100
    && evaluation.full.logLoss < evaluation.baseline.logLoss - 0.001
    && evaluation.full.brier < evaluation.baseline.brier - 0.0005;
  const trainingRows = expandTrainingRows(rows);
  const model = fitLogisticRegression(trainingRows);
  const onnxBytes = createLinearSigmoidOnnx(model);
  const runtimeCheck = await verifyOnnxRuntime(onnxBytes, model, rows.at(-1).features.blue);
  const inferenceBenchmark = await benchmarkOnnxRuntime(
    onnxBytes,
    model,
    Array.from({ length: Math.min(155, rows.length) }, (_, index) => rows[index].features.blue),
  );
  const metadata = {
    schemaVersion: 1,
    modelType: 'causal-team-game-logistic-regression',
    target: 'Probability that the represented team wins a game, conditional on its full lineup and pre-game context.',
    featureNames: [...DRAFT_OUTCOME_FEATURES],
    means: model.means,
    scales: model.scales,
    weights: model.weights,
    regularization: model.regularization,
    epochs: model.epochs,
    source: 'Chronological per-game archive replay; only series completed strictly before each target game timestamp update historical inputs.',
    validation: {
      method: 'Expanding-window walk-forward by UTC start-date blocks; training uses earlier start dates only, with both sides of each game kept in the same date fold.',
      baseline: evaluation.baseline,
      model: evaluation.full,
      improvement: {
        logLoss: evaluation.baseline.logLoss - evaluation.full.logLoss,
        brier: evaluation.baseline.brier - evaluation.full.brier,
      },
      eligibleForOptionalRanking,
      eligibilityRule: 'At least 100 held-out games and both walk-forward log loss improvement > 0.001 and Brier improvement > 0.0005.',
      folds: evaluation.folds,
    },
    runtimeVerification: { ...runtimeCheck, inferenceBenchmark },
    dataset: {
      rows: rows.length,
      firstDate: rows[0].date,
      lastDate: rows.at(-1).date,
      distinctSeries: new Set(rows.map(({ seriesId }) => seriesId)).size,
      roleAssignmentSource: 'Expected role assignments from current champion catalog eligibility and player role-eligibility counts learned only from earlier completed series; no current-game item or role-resolution artifact is used.',
      cutoff: 'Series end must be strictly earlier than the target game start; no same-series game is used as historical input.',
      diagnostics,
    },
    deployment: {
      defaultEnabled: false,
      publicPath: '/grid-data/draft-outcome-model/',
      requiredFiles: ['model.onnx', 'model_metadata.json'],
      eligibleForOptionalRanking,
      note: 'Keep private by default. Publishing derived licensed-data models requires a separate license review; candidate scores on incomplete drafts are exploratory and are not calibrated draft-action probabilities.',
    },
    limitations: [
      'Player rosters are the historical game lineup, a proxy for the roster known before the draft; GRID has no roster-announcement timestamp.',
      'Same-role matchups average over all legal 5-role assignments, weighted by player champion-role eligibility learned only from earlier completed series; this is a role proxy, not a verified historical lane label.',
      'Pair, player, champion, and same-role win-rate features are observational associations, empirically shrunk toward 50%, not causal values.',
      'Walk-forward game-outcome quality does not validate champion pick ranking or coaching usefulness.',
      'Unknown live stage and team Elo inputs are neutralized; live candidate forecasts remain out-of-distribution until separately validated.',
    ],
  };

  if (!noWrite) {
    await mkdir(outputDirectory, { recursive: true });
    const jsonl = rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
    const parquet = await writePerGameParquet(rows, join(outputDirectory, 'per_game_features.parquet'));
    metadata.dataset.parquet = parquet;
    await Promise.all([
      writeFile(join(outputDirectory, 'per_game_features.jsonl'), jsonl),
      writeFile(join(outputDirectory, 'model_metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`),
      writeFile(join(outputDirectory, 'walk_forward_evaluation.json'), `${JSON.stringify({ ...evaluation, predictions: undefined }, null, 2)}\n`),
      writeFile(join(outputDirectory, 'model.onnx'), onnxBytes),
    ]);
  }
  return { rows, diagnostics, evaluation, model, onnxBytes, metadata, runtimeCheck, inferenceBenchmark };
}

async function main() {
  const { values } = parseArgs({ options: {
    'data-dir': { type: 'string' },
    'limit-series': { type: 'string' },
    'no-write': { type: 'boolean', default: false },
    out: { type: 'string' },
  } });
  const dataRoot = resolve(values['data-dir'] || process.env.STL_DATA_DIR || join(projectRoot, 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main'));
  const outputDirectory = resolve(values.out || defaultOutput);
  const limitSeries = values['limit-series'] === undefined ? undefined : Number(values['limit-series']);
  if (limitSeries !== undefined && (!Number.isSafeInteger(limitSeries) || limitSeries < 1)) throw new RangeError('--limit-series must be a positive integer');
  registerPipelineManifest({
    pipeline: 'draft-outcome-model',
    inputs: [
      { name: 'Licensed GRID archive inventory', path: dataRoot, recursive: true },
      { name: 'Champion catalog', path: join(projectRoot, 'public', 'data', 'champions.json') },
    ],
    outputs: values['no-write'] ? [] : [
      { name: 'Causal per-game feature table', path: join(outputDirectory, 'per_game_features.parquet') },
      { name: 'Readable per-game feature records', path: join(outputDirectory, 'per_game_features.jsonl') },
      { name: 'ONNX team-game outcome model', path: join(outputDirectory, 'model.onnx') },
      { name: 'Model metadata and walk-forward gate', path: join(outputDirectory, 'model_metadata.json') },
    ],
    sources: [resolve(import.meta.filename), resolve(projectRoot, 'src', 'core', 'draftOutcomeModel.ts')],
  });
  const { games, catalog, diagnostics: archiveDiagnostics } = await loadArchive({ dataRoot, limitSeries });
  const result = await buildAndTrainDraftOutcomeModel({
    games,
    catalog,
    outputDirectory,
    noWrite: values['no-write'],
  });
  console.log(JSON.stringify({
    archive: archiveDiagnostics,
    rows: result.rows.length,
    dataset: result.metadata.dataset,
    baseline: result.evaluation.baseline,
    model: result.evaluation.full,
    eligibleForOptionalRanking: result.metadata.deployment.eligibleForOptionalRanking,
    runtimeCheck: result.runtimeCheck,
    inferenceBenchmark: result.inferenceBenchmark,
    outputDirectory: values['no-write'] ? null : outputDirectory,
  }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();