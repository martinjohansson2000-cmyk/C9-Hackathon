import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createZstdDecompress } from 'node:zlib';
import { createInterface } from 'node:readline';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { validateDraftActionSequence } from '../src/core/draftCore.ts';
import { parseCsvRows } from '../src/core/csv.ts';
import { DraftTurnActionSchema, PatchVersionSchema } from '../src/core/ingestionSchemas.ts';
import { DRAFT_TURN_INDEX_VERSION } from '../src/services/DraftTurnHistory.ts';
import { dedupeGamesByCanonicalKey } from '../src/core/gameIdentity.ts';
import { formatPatchLabel, parsePatchKey } from '../src/core/patchMeta.ts';
import { registerPipelineManifest } from './pipelineManifest.mjs';
import { aggregateNumericRows } from './duckdbAnalytics.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataRoot = resolve(process.env.STL_DATA_DIR || join(projectRoot, 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main'));
const outputPath = join(projectRoot, 'public', 'grid-data', 'derived', 'draft-turn-index.json');
const pickMetricParquetPath = join(projectRoot, '.draft-lab', 'analytics-cache', 'draft-turn-picks.parquet');
const PATCH_RETENTION = 0.55;
const AGE_HALF_LIFE_DAYS = 45;
const UNKNOWN_DATE_WEIGHT = 0.25;
const DAY_MS = 86_400_000;

export function draftTurnIndexManifestOutputs(cacheOnly = false, skipPickCache = false) {
  return [
    ...(!cacheOnly ? [{ name: 'Public draft-turn index', path: outputPath }] : []),
    ...(!skipPickCache ? [{ name: 'Draft-turn pick aggregates', path: pickMetricParquetPath }] : []),
  ];
}

const parseCsv = (text) => parseCsvRows(text, { stripBom: false, trimCells: true });

export function canonicalPatchId(patch) {
  const rawPatch = String(patch ?? '').trim();
  return parsePatchKey(rawPatch) ? formatPatchLabel(rawPatch) : '';
}

function sideForTeam(game, teamId) {
  if (teamId === game.team1Id) return game.team1Side;
  if (teamId === game.team2Id) return game.team2Side;
  return undefined;
}

export function getDraftValidationError(actions, game) {
  const invalidActionIndex = actions.findIndex((action) => !DraftTurnActionSchema.safeParse({
    sequenceNumber: action.sequenceNumber,
    type: action.type,
    side: sideForTeam(game, action.teamId),
    championId: action.championId,
  }).success);
  if (invalidActionIndex >= 0) {
    return { reason: 'invalidActionRecord', index: invalidActionIndex, actual: actions[invalidActionIndex]?.sequenceNumber };
  }
  return validateDraftActionSequence(actions.map((action) => ({
    sequenceNumber: action.sequenceNumber,
    type: action.type,
    side: sideForTeam(game, action.teamId),
    championId: action.championId,
  })));
}

export function getObjectiveKind(eventType, targetId = '') {
  const type = String(eventType || '');
  const target = String(targetId || '').toLowerCase();
  if (type === 'player-completed-destroyTower') return 'tower';
  if (!type.startsWith('player-killed-')) return undefined;
  if (/atakhan/.test(target)) return 'atakhan';
  if (/baron|nashor/.test(target)) return 'baron';
  if (/herald/.test(target)) return 'herald';
  if (/void.?grub/.test(target)) return 'void-grubs';
  if (/dragon|drake/.test(target)) return 'dragon';
  return undefined;
}

export function toObjectiveObservation(event, occurredAt) {
  const gameId = event.seriesStateDelta?.games?.find((game) => game?.id)?.id;
  const teamId = event.actor?.state?.teamId;
  const kind = getObjectiveKind(event.type, event.target?.id);
  if (!gameId || !teamId || !kind) return undefined;
  return {
    gameId: String(gameId),
    kind,
    teamId: String(teamId),
    playerId: event.actor?.id ? String(event.actor.id) : undefined,
    occurredAt,
  };
}

async function readFinalSeriesState(feedPath) {
  let finalGames;
  const objectiveEventsByGame = new Map();
  const input = createReadStream(feedPath).pipe(createZstdDecompress());
  for await (const line of createInterface({ input })) {
    const envelope = JSON.parse(line);
    for (const event of envelope.events || []) {
      if (Array.isArray(event.seriesState?.games)) finalGames = event.seriesState.games;
      const observation = toObjectiveObservation(event, envelope.occurredAt);
      if (observation) {
        const events = objectiveEventsByGame.get(observation.gameId) || [];
        events.push(observation);
        objectiveEventsByGame.set(observation.gameId, events);
      }
    }
  }
  return { games: finalGames || [], objectiveEventsByGame };
}

function toDraftActions(gameState, championIds) {
  return (gameState.draftActions || []).map((action) => ({
    sequenceNumber: Number(action.sequenceNumber),
    type: action.type,
    teamId: String(action.drafter?.id || ''),
    championId: championIds.get(action.draftable?.id),
  })).sort((left, right) => left.sequenceNumber - right.sequenceNumber);
}

export function toDraftScoutingGame(game, actions, event, gameState, championIds = new Map()) {
  let pickSlot = 0;
  const startedAt = game.startedAt || game.started_at;
  const seasonYear = startedAt && Number.isFinite(Date.parse(startedAt)) ? new Date(startedAt).getUTCFullYear() : undefined;
  const stateTeams = Array.isArray(gameState?.teams) ? gameState.teams : [];
  const hasItemData = stateTeams.some((team) => (Array.isArray(team?.players) ? team.players : []).some((player) =>
    Array.isArray(player?.inventory?.items) || Array.isArray(player?.items)));
  const itemParticipants = stateTeams.flatMap((team) =>
    (Array.isArray(team?.players) ? team.players : []).flatMap((player) => {
      const inventory = player?.inventory;
      const items = Array.isArray(inventory?.items) ? inventory.items
        : Array.isArray(player?.items) ? player.items : undefined;
      const championKey = String(player?.character?.id ?? player?.characterId ?? '');
      const championId = championIds.get(championKey)
        ?? (Number.isSafeInteger(Number(championKey)) && Number(championKey) > 0 ? Number(championKey) : undefined);
      if (!items || !championId) return [];
      const itemIds = [...new Set(items.flatMap((item) => {
        const id = item?.numericId ?? item?.itemId ?? item?.id;
        return typeof id === 'string' || (typeof id === 'number' && Number.isSafeInteger(id) && id > 0)
          ? [String(id).trim()]
          : [];
      }).filter(Boolean))];
      const itemNames = [...new Set(items.flatMap((item) => typeof item?.name === 'string' && item.name.trim()
        ? [item.name.trim()]
        : []))];
      return [{ championId, hasItemData: true, itemIds, itemNames }];
    }));
  return {
    seriesId: String(game.seriesId || game.series_id || ''),
    gameId: String(game.gameId || game.game_id || ''),
    gameNumber: Number(game.gameNumber || game.game_number),
    source: 'grid',
    ...(game.team1Id || game.team1_id ? { team1Id: String(game.team1Id || game.team1_id) } : {}),
    ...(game.team2Id || game.team2_id ? { team2Id: String(game.team2Id || game.team2_id) } : {}),
    ...(game.team1Name || game.team1_name ? { team1Name: String(game.team1Name || game.team1_name) } : {}),
    ...(game.team2Name || game.team2_name ? { team2Name: String(game.team2Name || game.team2_name) } : {}),
    ...(seasonYear ? { seasonYear, isFearlessEra: seasonYear >= 2025 } : {}),
    hasExactPickOrder: true,
    ...(event ? { event: String(event) } : {}),
    ...(canonicalPatchId(game.patch) ? { patch: canonicalPatchId(game.patch) } : {}),
    ...(game.startedAt || game.started_at ? { startedAt: String(game.startedAt || game.started_at) } : {}),
    ...(game.winnerTeamId || game.winner_team_id ? { winnerTeamId: String(game.winnerTeamId || game.winner_team_id) } : {}),
    hasItemData,
    ...(itemParticipants.length ? { itemParticipants } : {}),
    actions: actions.map((action) => ({
      sequenceNumber: Number(action.sequenceNumber),
      teamId: String(action.teamId),
      side: sideForTeam(game, action.teamId),
      type: action.type,
      championId: Number(action.championId),
      ...(action.type === 'pick' ? { pickSlot: ++pickSlot } : {}),
    })),
  };
}

function getGameWeight(game, patchesByRecency, generatedAt) {
  const gameTime = Date.parse(game.startedAt || '');
  const ageWeight = Number.isFinite(gameTime)
    ? Math.pow(0.5, Math.max(0, (generatedAt.getTime() - gameTime) / DAY_MS) / AGE_HALF_LIFE_DAYS)
    : UNKNOWN_DATE_WEIGHT;
  const patchPosition = game.patch ? patchesByRecency.indexOf(game.patch) : -1;
  const patchAge = patchPosition >= 0 ? patchPosition : Math.max(1, patchesByRecency.length);
  return Math.pow(PATCH_RETENTION, patchAge) * ageWeight;
}

function toMacroGame(game, objectiveEvents, patchesByRecency, generatedAt) {
  const startedAt = Date.parse(game.startedAt || '');
  const firstByKind = new Map();
  [...objectiveEvents]
    .sort((left, right) => Date.parse(left.occurredAt || '') - Date.parse(right.occurredAt || ''))
    .forEach((event) => {
      if (firstByKind.has(event.kind)) return;
      const occurredAt = Date.parse(event.occurredAt || '');
      if (!Number.isFinite(startedAt) || !Number.isFinite(occurredAt)) return;
      firstByKind.set(event.kind, {
        kind: event.kind,
        teamId: event.teamId,
        playerId: event.playerId,
        atSeconds: Math.max(0, Math.round((occurredAt - startedAt) / 1000)),
      });
    });
  const objectives = [...firstByKind.values()];
  return {
    gameId: game.gameId,
    winnerTeamId: game.winnerTeamId,
    team1Id: game.team1Id,
    team1Side: game.team1Side,
    team2Id: game.team2Id,
    team2Side: game.team2Side,
    patch: game.patch,
    weight: getGameWeight(game, patchesByRecency, generatedAt),
    objectives,
  };
}

function addPickTurns(turns, game, actions, patchesByRecency, generatedAt, pickMetricRows) {
  const banned = new Set();
  const picked = new Set();
  const availabilityKnown = Number(game.gameNumber) === 1;
  const weight = getGameWeight(game, patchesByRecency, generatedAt);

  actions.forEach((action, turnIndex) => {
    if (action.type === 'pick') {
      const side = sideForTeam(game, action.teamId);
      const gameNumber = Number(game.gameNumber);
      const key = `${action.teamId}:${side}:${gameNumber}:${turnIndex}`;
      const summary = turns[key] || (turns[key] = {
        teamId: action.teamId,
        side,
        gameNumber,
        turnIndex,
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
      const addCount = (counts, championId, amount = 1) => {
        counts[championId] = (counts[championId] || 0) + amount;
      };

      if (availabilityKnown) {
        pickMetricRows.push({
          teamId: action.teamId,
          side,
          gameNumber: String(gameNumber),
          turnIndex: String(turnIndex),
          championId: String(action.championId),
          value: 1,
          weight,
        });
        summary.opportunities += 1;
        summary.weightedOpportunities += weight;
        for (const blockedChampionId of [...banned, ...picked]) {
          addCount(summary.blockedChampionCounts, blockedChampionId);
          addCount(summary.weightedBlockedChampionCounts, blockedChampionId, weight);
        }
        addCount(summary.pickedChampionCounts, action.championId);
        addCount(summary.weightedPickedChampionCounts, action.championId, weight);
        if (game.startedAt && (!summary.latestPickDates[action.championId] || game.startedAt > summary.latestPickDates[action.championId])) {
          summary.latestPickDates[action.championId] = game.startedAt;
        }
        if (game.patch) {
          const patches = summary.patches[action.championId] || (summary.patches[action.championId] = []);
          if (!patches.includes(game.patch)) patches.push(game.patch);
        }
      } else {
        addCount(summary.unknownAvailabilityPicks, action.championId);
      }
      picked.add(action.championId);
    } else {
      banned.add(action.championId);
    }
  });
}

export async function buildDraftTurnIndex({ cacheOnly = false, skipPickCache = false } = {}) {
  const [gamesText, seriesText, championText] = await Promise.all([
    readFile(join(dataRoot, 'meta', 'games.csv'), 'utf8'),
    readFile(join(dataRoot, 'lol', 'series.csv'), 'utf8'),
    readFile(join(projectRoot, 'public', 'data', 'champions.json'), 'utf8'),
  ]);
  const games = parseCsv(gamesText)
    .filter((game) => game.title === 'lol' && game.finished === 'True')
    .map((game) => ({
      ...game,
      patch: canonicalPatchId(game.patch),
      seriesId: game.series_id,
      gameId: game.game_id,
      gameNumber: Number(game.game_number),
      startedAt: game.started_at,
      winnerTeamId: game.winner_team_id,
      team1Id: game.team1_id,
      team1Side: game.team1_side,
      team2Id: game.team2_id,
      team2Side: game.team2_side,
    }));
  const dedupedGames = dedupeGamesByCanonicalKey(games);
  const duplicateGamesSkipped = games.length - dedupedGames.length;
  const gamesBySeries = new Map();
  for (const game of dedupedGames) {
    const seriesGames = gamesBySeries.get(game.series_id) || [];
    seriesGames.push(game);
    gamesBySeries.set(game.series_id, seriesGames);
  }
  const seenSeriesIds = new Set();
  const seriesRows = parseCsv(seriesText).filter((series) => {
    if (!series.series_id || seenSeriesIds.has(series.series_id)) return false;
    seenSeriesIds.add(series.series_id);
    return gamesBySeries.has(series.series_id);
  });
  const championIds = new Map(JSON.parse(championText).map((champion) => [champion.gridId, champion.id]));
  const latestByPatch = new Map();
  for (const game of games) {
    const date = Date.parse(game.started_at);
    if (PatchVersionSchema.safeParse(game.patch).success && Number.isFinite(date)) {
      latestByPatch.set(game.patch, Math.max(latestByPatch.get(game.patch) || 0, date));
    }
  }
  const patchesByRecency = [...latestByPatch.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([patch]) => patch);
  const turns = {};
  const macroGames = {};
  const scoutingGames = [];
  const pickMetricRows = [];
  const generatedAt = new Date();
  const audit = {
    seriesRead: 0,
    duplicateGamesSkipped,
    completedGames: dedupedGames.length,
    indexedGames: 0,
    invalidDrafts: 0,
    invalidPatchGames: 0,
    invalidDraftsByReason: {},
    unmappedDrafts: 0,
    missingGameStates: 0,
    macroGames: 0,
    objectiveEvents: 0,
    examples: [],
    sideOrderExample: undefined,
  };

  for (const series of seriesRows) {
    const relativeFeed = series.file || `lol/events_${series.series_id}_grid.jsonl.zst`;
    const feedPath = resolve(dataRoot, relativeFeed.split(/[\\/]/).join(sep));
    let seriesGames;
    try {
      seriesGames = await readFinalSeriesState(feedPath);
    } catch (error) {
      if (error.code === 'ENOENT') {
        audit.missingGameStates += (gamesBySeries.get(series.series_id) || []).length;
        continue;
      }
      throw error;
    }
    audit.seriesRead += 1;
    const stateByGameId = new Map(seriesGames.games.map((game) => [String(game.id || game.gameId), game]));

    for (const game of gamesBySeries.get(series.series_id) || []) {
      if (!PatchVersionSchema.safeParse(game.patch).success) {
        audit.invalidPatchGames += 1;
        continue;
      }
      const gameState = stateByGameId.get(game.game_id);
      if (!gameState) {
        audit.missingGameStates += 1;
        continue;
      }
      const objectiveEvents = seriesGames.objectiveEventsByGame.get(String(game.game_id)) || [];
      const macroGame = toMacroGame(game, objectiveEvents, patchesByRecency, generatedAt);
      macroGames[macroGame.gameId] = macroGame;
      audit.macroGames += 1;
      audit.objectiveEvents += macroGame.objectives.length;
      const actions = toDraftActions(gameState, championIds);
      if (actions.some((action) => !Number.isInteger(action.championId))) {
        audit.unmappedDrafts += 1;
        continue;
      }
      const validationError = getDraftValidationError(actions, game);
      if (validationError) {
        audit.invalidDrafts += 1;
        audit.invalidDraftsByReason[validationError.reason] = (audit.invalidDraftsByReason[validationError.reason] || 0) + 1;
        if (audit.examples.length < 3) {
          audit.examples.push({ gameId: game.game_id, gameNumber: game.gameNumber, patch: game.patch, ...validationError });
        }
        if (validationError.reason === 'sideOrder' && !audit.sideOrderExample) {
          audit.sideOrderExample = { gameId: game.game_id, gameNumber: game.gameNumber, patch: game.patch, ...validationError };
        }
        continue;
      }
      addPickTurns(turns, game, actions, patchesByRecency, generatedAt, pickMetricRows);
      scoutingGames.push(toDraftScoutingGame(game, actions, series.event, gameState, championIds));
      audit.indexedGames += 1;
    }
  }

  if (!skipPickCache && pickMetricRows.length) {
    const pickAggregates = await aggregateNumericRows(
      pickMetricRows,
      ['teamId', 'side', 'gameNumber', 'turnIndex', 'championId'],
      pickMetricParquetPath,
    );
    const replacedTurnKeys = new Set();
    for (const row of pickAggregates) {
      const gameNumber = Number(row.gameNumber);
      const turnIndex = Number(row.turnIndex);
      const key = `${row.teamId}:${row.side}:${gameNumber}:${turnIndex}`;
      const summary = turns[key];
      if (!summary) continue;
      if (!replacedTurnKeys.has(key)) {
        summary.opportunities = 0;
        summary.weightedOpportunities = 0;
        summary.pickedChampionCounts = {};
        summary.weightedPickedChampionCounts = {};
        replacedTurnKeys.add(key);
      }
      summary.pickedChampionCounts[row.championId] = row.sampleCount;
      summary.weightedPickedChampionCounts[row.championId] = row.weightedTotal;
      summary.opportunities += row.sampleCount;
      summary.weightedOpportunities += row.weightedTotal;
    }
  }

  const index = {
    version: DRAFT_TURN_INDEX_VERSION,
    generatedAt: generatedAt.toISOString(),
    latestPatch: patchesByRecency[0],
    completedGames: audit.completedGames,
    indexedGames: audit.indexedGames,
    patchesByRecency,
    turns,
    objectiveGames: Object.values(macroGames),
    scoutingGames,
  };
  const serializedIndex = JSON.stringify(index);
  if (!cacheOnly) {
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, serializedIndex);
  }
  return { outputPath: cacheOnly ? null : outputPath, audit, bytes: Buffer.byteLength(serializedIndex) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    'cache-only': { type: 'boolean', default: false },
    'skip-pick-cache': { type: 'boolean', default: false },
  } });
  registerPipelineManifest({
    pipeline: 'draft-turn-index',
    inputs: [
      { name: 'GRID archive file inventory', path: dataRoot, recursive: true },
      { name: 'GRID game metadata', path: join(dataRoot, 'meta', 'games.csv') },
      { name: 'GRID series metadata', path: join(dataRoot, 'lol', 'series.csv') },
      { name: 'Champion catalog', path: join(projectRoot, 'public', 'data', 'champions.json') },
    ],
    outputs: draftTurnIndexManifestOutputs(values['cache-only'], values['skip-pick-cache']),
    sources: [resolve(projectRoot, 'src', 'core', 'draftCore.ts')],
  });
  const result = await buildDraftTurnIndex({ cacheOnly: values['cache-only'], skipPickCache: values['skip-pick-cache'] });
  console.log(result.outputPath ? `Draft turn index written to ${result.outputPath}` : 'Skipped public draft-turn index output (cache-only).');
  if (values['skip-pick-cache']) console.log('Skipped private pick-metric Parquet cache to preserve the existing cache.');
  console.log(`Indexed ${result.audit.indexedGames}/${result.audit.completedGames} draft sequences and ${result.audit.macroGames} macro games with ${result.audit.objectiveEvents} objective observations from ${result.audit.seriesRead} series; ${result.audit.missingGameStates} lacked a final event state, ${result.audit.unmappedDrafts} had unmapped champions, ${result.audit.invalidDrafts} failed order checks, and ${result.audit.invalidPatchGames} were quarantined for invalid patch labels.`);
  console.log(`Order-check failures: ${JSON.stringify(result.audit.invalidDraftsByReason)}; examples: ${JSON.stringify(result.audit.examples)}; side-order example: ${JSON.stringify(result.audit.sideOrderExample)}.`);
  console.log(`Output size: ${(result.bytes / 1_048_576).toFixed(2)} MiB.`);
}