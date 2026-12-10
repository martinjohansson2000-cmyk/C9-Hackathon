import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createZstdDecompress } from 'node:zlib';
import { createInterface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parseCsvRows } from '../src/core/csv.ts';
import { orderReplayEnvelopes } from '../src/domain/replay/ReplayBuilder.ts';
import { isGameReplayBundle } from '../src/domain/replay/ReplayBundle.ts';
import { normalizeMatchV5Timeline } from '../src/domain/replay/matchV5Timeline.ts';
import { createSeriesStateEnvelope, fetchGridSeriesState } from './gridSeriesState.mjs';
import { getObjectiveKind } from './buildDraftTurnIndex.mjs';
import { registerPipelineManifest } from './pipelineManifest.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultDataRoot = join(projectRoot, 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main');

function categoryForEvent(event) {
  const type = typeof event?.type === 'string' ? event.type : '';
  if (type === 'player-killed-player' || type === 'game-killed-player' || type === 'team-killed-player') return 'kill';
  const objectiveKind = getObjectiveKind(type, event?.target?.id);
  if (objectiveKind === 'tower') return 'tower';
  if (objectiveKind) return 'objective';
  if (/increaseLevel|level-up/i.test(type)) return 'level';
  if (/used-ability|cast-ability/i.test(type)) return 'ability';
  if (/respawned-player/i.test(type)) return 'respawn';
  return null;
}

function gameClock(event) {
  const candidates = [
    event?.actor?.state?.clock?.currentSeconds,
    event?.target?.state?.clock?.currentSeconds,
    event?.clock?.currentSeconds,
    event?.gameSeconds,
  ];
  return candidates.find((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

function entityId(value) {
  return value && typeof value === 'object' && value.id !== undefined ? String(value.id) : undefined;
}

function entityTeamId(value) {
  const teamId = value?.state?.teamId ?? value?.teamId;
  return teamId === undefined || teamId === null ? undefined : String(teamId);
}

function entityTeamSide(value) {
  const side = value?.state?.side ?? value?.side;
  return side === 'blue' || side === 'red' ? side : undefined;
}

function pickFields(value, fields) {
  return Object.fromEntries(fields.filter((field) => value?.[field] !== undefined).map((field) => [field, value[field]]));
}

function slimPlayer(player) {
  const spells = Array.isArray(player.summonerSpells) ? player.summonerSpells
    : Array.isArray(player.spells) ? player.spells : undefined;
  const spellSlots = player.summonerSpells && typeof player.summonerSpells === 'object' && !Array.isArray(player.summonerSpells)
    ? player.summonerSpells
    : player.spells && typeof player.spells === 'object' && !Array.isArray(player.spells) ? player.spells : undefined;
  return {
    ...pickFields(player, ['id', 'name', 'money', 'totalMoneyEarned', 'netWorth', 'kills', 'deaths', 'assists', 'level', 'cs', 'totalMinionsKilled', 'minionsKilled', 'minionsKilledTeamJungle', 'minionsKilledEnemyJungle', 'neutralMinionsKilled', 'neutralMinionsKilledTeamJungle', 'neutralMinionsKilledEnemyJungle']),
    ...(player.character && typeof player.character === 'object' ? { character: pickFields(player.character, ['id', 'name']) } : {}),
    ...(player.position && typeof player.position === 'object' ? { position: pickFields(player.position, ['x', 'y']) } : {}),
    ...(player.inventory && typeof player.inventory === 'object' && Array.isArray(player.inventory.items)
      ? { inventory: { items: player.inventory.items.map((item) => pickFields(item, ['id', 'name', 'numericId', 'itemId', 'slot', 'slotIndex', 'slotType', 'itemType', 'quantity', 'equipped', 'stashed'])) } }
      : {}),
    ...(spells ? { summonerSpells: spells.map((spell) => pickFields(spell, ['id', 'name', 'slot', 'key', 'position'])) } : {}),
    ...(spellSlots ? { summonerSpells: pickFields(spellSlots, ['summonerSpellD', 'summonerSpellF', 'D', 'F', 'spellD', 'spellF', 'summonerSpell1', 'summonerSpell2', 'spell1', 'spell2']) } : {}),
  };
}

function slimTeam(team) {
  return {
    ...pickFields(team, ['id', 'name', 'side', 'money', 'totalMoneyEarned', 'netWorth', 'kills', 'deaths']),
    ...(Array.isArray(team.objectives) ? { objectives: team.objectives.map((objective) => pickFields(objective, ['id', 'type'])) } : {}),
    ...(Array.isArray(team.players) ? { players: team.players.map(slimPlayer) } : {}),
  };
}

function slimSeriesTeam(team) {
  return {
    ...pickFields(team, ['id', 'name', 'side', 'won', 'score', 'kills', 'deaths']),
    ...(Array.isArray(team.players) ? { players: team.players.map(slimPlayer) } : {}),
  };
}

function slimGame(game) {
  return {
    ...pickFields(game, ['id', 'sequenceNumber', 'started', 'startedAt', 'finished']),
    ...(game.clock && typeof game.clock === 'object' ? { clock: pickFields(game.clock, ['currentSeconds']) } : {}),
    ...(Array.isArray(game.teams) ? { teams: game.teams.map(slimTeam) } : {}),
    ...(Array.isArray(game.structures) ? { structures: game.structures.map((structure) => pickFields(structure, ['id', 'type', 'destroyed', 'teamId'])) } : {}),
  };
}

function slimEventEntity(entity) {
  if (!entity || typeof entity !== 'object') return undefined;
  const state = entity.state && typeof entity.state === 'object' ? entity.state : undefined;
  return {
    ...pickFields(entity, ['id', 'name', 'teamId', 'side']),
    ...(state ? { state: {
      ...pickFields(state, ['teamId', 'side']),
      ...(state.clock && typeof state.clock === 'object' ? { clock: pickFields(state.clock, ['currentSeconds']) } : {}),
    } } : {}),
  };
}

function slimEvent(event, gameId) {
  const state = event.seriesState;
  const game = Array.isArray(state?.games) ? state.games.find((entry) => String(entry?.id) === String(gameId)) : undefined;
  const invalidation = event.type === 'grid-invalidated-series' || event.type === 'grid-validated-series';
  if (!game && !invalidation) return null;

  return {
    ...(typeof event.type === 'string' ? { type: event.type } : {}),
    ...(event.sequenceNumber !== undefined ? { sequenceNumber: event.sequenceNumber } : {}),
    ...pickFields(event, ['teamId', 'side']),
    ...(event.actor ? { actor: slimEventEntity(event.actor) } : {}),
    ...(event.target ? { target: slimEventEntity(event.target) } : {}),
    seriesState: {
      id: state?.id,
      ...pickFields(state, ['startedAt', 'started', 'finished']),
      ...(Array.isArray(state?.teams) ? { teams: state.teams.map(slimSeriesTeam) } : {}),
      games: game ? [slimGame(game)] : [],
    },
  };
}

export function toGameReplayBundle(seriesId, gameId, envelopes, matchV5Payload, source = 'grid-events') {
  const selectedEnvelopes = [];
  const replayEvents = new Map();
  for (const envelope of orderReplayEnvelopes(envelopes)) {
    const selected = [];
    for (const event of envelope.events || []) {
      if (!event?.seriesState || typeof event.seriesState !== 'object') continue;
      const stateGames = Array.isArray(event.seriesState.games) ? event.seriesState.games : [];
      const game = stateGames.find((entry) => String(entry?.id) === String(gameId));
      const retained = slimEvent(event, gameId);
      if (retained) selected.push(retained);

      if (!game || !envelope.occurredAt) continue;
      const type = typeof event.type === 'string' ? event.type : '';
      const category = categoryForEvent(event);
      const seconds = gameClock(event);
      if (!category || seconds === undefined || seconds > 3 * 60 * 60) continue;
      const actorId = entityId(event.actor);
      const targetId = entityId(event.target);
      const actorTeamId = entityTeamId(event.actor);
      const targetTeamId = entityTeamId(event.target);
      const actorSide = entityTeamSide(event.actor);
      const targetSide = entityTeamSide(event.target);
      const id = `${gameId}:${event.sequenceNumber ?? envelope.sequenceNumber ?? envelope.occurredAt}:${type}:${actorId ?? ''}:${targetId ?? ''}`;
      replayEvents.set(id, {
        id,
        gameSeconds: seconds,
        occurredAt: envelope.occurredAt,
        type,
        category,
        ...(actorId ? { actorId } : {}),
        ...(actorTeamId ? { actorTeamId } : {}),
        ...(actorSide ? { actorSide } : {}),
        ...(targetId ? { targetId } : {}),
        ...(targetTeamId ? { targetTeamId } : {}),
        ...(targetSide ? { targetSide } : {}),
        ...(event.teamId !== undefined ? { teamId: String(event.teamId) } : {}),
        ...(event.side === 'blue' || event.side === 'red' ? { teamSide: event.side } : {}),
      });
    }
    if (selected.length > 0) {
      selectedEnvelopes.push({
        ...(envelope.occurredAt ? { occurredAt: envelope.occurredAt } : {}),
        ...(envelope.sequenceNumber !== undefined ? { sequenceNumber: envelope.sequenceNumber } : {}),
        events: selected,
      });
    }
  }

  const matchV5Timeline = matchV5Payload ? normalizeMatchV5Timeline(matchV5Payload) : null;
  return {
    version: 1,
    seriesId: String(seriesId),
    gameId: String(gameId),
    source,
    envelopes: selectedEnvelopes,
    events: [...replayEvents.values()].sort((left, right) => left.gameSeconds - right.gameSeconds),
    ...(matchV5Timeline ? { matchV5Timeline } : {}),
  };
}

async function readEnvelopes(path, seriesId) {
  const source = createReadStream(path);
  const input = path.endsWith('.zst') ? source.pipe(createZstdDecompress()) : source;
  const envelopes = [];
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      const envelope = JSON.parse(line);
      if (envelope.seriesId != null && String(envelope.seriesId) !== String(seriesId)) {
        throw Error(`Unexpected GRID series in ${path}`);
      }
      envelopes.push(envelope);
    }
  } finally {
    input.destroy();
    source.destroy();
  }
  return envelopes;
}

async function readOptionalMatchV5(matchV5Root, game) {
  if (!matchV5Root) return undefined;
  const expectedMatchId = [game.riot_match_id, game.match_id, game.riot_matchid, game.riotMatchId, game.matchId]
    .find((value) => typeof value === 'string' && value.trim());
  const names = [game.game_id, expectedMatchId]
    .filter((name) => typeof name === 'string' && name.trim())
    .map((name) => `${encodeURIComponent(name.trim())}.json`);
  for (const name of [...new Set(names)]) {
    try {
      const payload = JSON.parse(await readFile(join(matchV5Root, name), 'utf8'));
      const actualMatchId = payload?.metadata?.matchId ?? payload?.matchId;
      if (expectedMatchId && actualMatchId && expectedMatchId !== actualMatchId) {
        throw Error(`Match-v5 sidecar ${name} identifies ${actualMatchId}, expected ${expectedMatchId}`);
      }
      return payload;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
  }
  return undefined;
}

export async function buildReplayBundles({
  dataRoot = process.env.STL_DATA_DIR || defaultDataRoot,
  outputRoot = join(projectRoot, '.draft-lab', 'replay-bundles'),
  gameId,
  seriesId,
  apiTier = 'open',
  apiKey = process.env.GRID_API_KEY,
  seriesStateFetcher = fetchGridSeriesState,
  limitSeries = Infinity,
  matchV5Root,
} = {}) {
  if (seriesId) {
    const state = await seriesStateFetcher(seriesId, { apiKey, apiTier });
    const games = state.games.filter((game) => game && game.id !== undefined && (!gameId || String(game.id) === String(gameId)));
    if (gameId && games.length === 0) throw Error(`GRID Series State ${seriesId} does not contain game ${gameId}`);
    if (games.length === 0) throw Error(`GRID Series State ${seriesId} contains no games with IDs`);

    await mkdir(outputRoot, { recursive: true });
    let bundlesWritten = 0;
    let matchV5TimelinesIncluded = 0;
    const envelopes = createSeriesStateEnvelope(state);
    for (const game of games) {
      const selectedMatchV5 = await readOptionalMatchV5(matchV5Root, game);
      const bundle = toGameReplayBundle(seriesId, String(game.id), envelopes, selectedMatchV5, 'grid-series-state');
      if (!isGameReplayBundle(bundle)) throw Error(`GRID Series State ${seriesId} produced an invalid replay bundle for game ${game.id}`);
      await writeFile(join(outputRoot, `${encodeURIComponent(String(game.id))}.json`), `${JSON.stringify(bundle)}\n`);
      bundlesWritten += 1;
      if (bundle.matchV5Timeline) matchV5TimelinesIncluded += 1;
    }
    return { gamesSeen: games.length, bundlesWritten, matchV5TimelinesIncluded, source: 'grid-series-state' };
  }

  const [gamesText, seriesText] = await Promise.all([
    readFile(join(dataRoot, 'meta', 'games.csv'), 'utf8'),
    readFile(join(dataRoot, 'lol', 'series.csv'), 'utf8'),
  ]);
  const games = parseCsvRows(gamesText).filter((game) => game.title === 'lol' && game.finished?.toLowerCase() === 'true' && (!gameId || game.game_id === gameId));
  const seriesById = new Map(parseCsvRows(seriesText).map((series) => [series.series_id, series]));
  const gamesBySeries = new Map();
  for (const game of games) {
    const group = gamesBySeries.get(game.series_id) || [];
    group.push(game);
    gamesBySeries.set(game.series_id, group);
  }
  const selectedSeries = [...gamesBySeries.entries()].slice(0, limitSeries);
  const gamesSeen = selectedSeries.reduce((count, [, seriesGames]) => count + seriesGames.length, 0);

  await mkdir(outputRoot, { recursive: true });
  let written = 0;
  let matchV5TimelinesIncluded = 0;
  for (const [seriesId, seriesGames] of selectedSeries) {
    const series = seriesById.get(seriesId);
    if (!series) continue;
    const relative = series.file || `lol/events_${seriesId}_grid.jsonl.zst`;
    const envelopes = await readEnvelopes(resolve(dataRoot, relative.replaceAll('\\', '/')), seriesId);
    for (const game of seriesGames) {
      const matchV5Payload = await readOptionalMatchV5(matchV5Root, game);
      const bundle = toGameReplayBundle(seriesId, game.game_id, envelopes, matchV5Payload);
      if (!bundle.envelopes.some((envelope) => envelope.events.some((event) => Array.isArray(event.seriesState?.games) && event.seriesState.games.length > 0))) continue;
      if (!isGameReplayBundle(bundle)) throw Error(`GRID archive produced an invalid replay bundle for game ${game.game_id}`);
      await writeFile(join(outputRoot, `${encodeURIComponent(game.game_id)}.json`), `${JSON.stringify(bundle)}\n`);
      written += 1;
      if (bundle.matchV5Timeline) matchV5TimelinesIncluded += 1;
    }
  }
  return { gamesSeen, bundlesWritten: written, matchV5TimelinesIncluded, source: 'grid-events' };
}

function loadLocalEnvironment() {
  if (process.env.GRID_API_KEY || typeof process.loadEnvFile !== 'function') return;
  for (const envPath of [join(projectRoot, '.env.local'), join(projectRoot, '.env')]) {
    try {
      process.loadEnvFile(envPath);
      if (process.env.GRID_API_KEY) return;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
  }
}

async function main() {
  loadLocalEnvironment();
  const { values } = parseArgs({ options: {
    'data-dir': { type: 'string' },
    'game-id': { type: 'string' },
    'series-id': { type: 'string' },
    'api-tier': { type: 'string', default: 'open' },
    'limit-series': { type: 'string' },
    'match-v5-dir': { type: 'string' },
    'output-dir': { type: 'string' },
    'public-export': { type: 'boolean', default: false },
  } });
  if (values['api-tier'] !== 'open' && values['api-tier'] !== 'commercial') throw RangeError('--api-tier must be open or commercial');
  if (values['series-id'] && values['limit-series'] !== undefined) throw Error('--limit-series applies only to local GRID archive mode');
  const limitSeries = values['limit-series'] === undefined ? Infinity : Number(values['limit-series']);
  if (limitSeries !== Infinity && (!Number.isSafeInteger(limitSeries) || limitSeries < 1)) throw RangeError('--limit-series must be a positive integer');
  if (values['public-export'] && values['output-dir']) throw Error('--output-dir cannot be combined with --public-export');
  const dataRoot = resolve(values['data-dir'] ?? process.env.STL_DATA_DIR ?? defaultDataRoot);
  const outputRoot = values['public-export']
    ? join(projectRoot, 'public', 'grid-data', 'replays')
    : values['output-dir']
      ? resolve(projectRoot, values['output-dir'])
      : join(projectRoot, '.draft-lab', 'replay-bundles');
  registerPipelineManifest({
    pipeline: 'data-replay-bundles',
    inputs: values['series-id'] ? [
      { name: 'GRID Series State query implementation', path: fileURLToPath(import.meta.url) },
    ] : [
      { name: 'GRID archive file inventory', path: dataRoot, recursive: true },
      { name: 'GRID games metadata', path: join(dataRoot, 'meta', 'games.csv') },
      { name: 'GRID series metadata', path: join(dataRoot, 'lol', 'series.csv') },
    ].concat(values['match-v5-dir'] ? [{ name: 'Linked Match-v5 timelines', path: resolve(values['match-v5-dir']), recursive: true }] : []),
    outputs: [{ name: 'Per-game replay bundles', path: outputRoot, recursive: true }],
  });
  const matchV5Root = values['match-v5-dir'] ? resolve(values['match-v5-dir']) : undefined;
  const result = await buildReplayBundles({
    dataRoot,
    outputRoot,
    gameId: values['game-id'],
    seriesId: values['series-id'],
    apiTier: values['api-tier'],
    limitSeries,
    matchV5Root,
  });
  console.log(`Built ${result.bundlesWritten} per-game replay bundles from ${result.gamesSeen} selected games (${result.source}).`);
  if (matchV5Root) console.log(`Included ${result.matchV5TimelinesIncluded} explicitly bound Match-v5 timelines from ${matchV5Root}.`);
  console.log(`Bundle output: ${outputRoot}`);
  if (values['public-export']) console.warn('Public export is enabled. Confirm GRID redistribution rights before deploying this directory.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();