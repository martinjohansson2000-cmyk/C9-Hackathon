import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createZstdDecompress } from 'node:zlib';
import { createInterface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { parseCsvRows } from '../src/core/csv.ts';
import { orderReplayEnvelopes, ReplayBuilder } from '../src/domain/replay/ReplayBuilder.ts';
import { isGameReplayBundle } from '../src/domain/replay/ReplayBundle.ts';
import { normalizeMatchV5Timeline } from '../src/domain/replay/matchV5Timeline.ts';
import { normalizeDraftRole } from '../src/core/draftCore.ts';
import { createSeriesStateEnvelope, fetchGridSeriesState, GridPermanentSeriesError, isPermanentGridSeriesFailure, summarizeSeriesStateCoverage } from './gridSeriesState.mjs';
import { discoverGridLoLSeries, extractGridLeagueCode } from './gridCentralData.mjs';
import { createGridPacer, resolveGridRateTier } from './gridRetry.mjs';
import { classifyGridEvent, readGridFileDownloadJsonl } from './gridFileDownload.mjs';
import { registerPipelineManifest } from './pipelineManifest.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultDataRoot = join(projectRoot, 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main');

// --- Generated hub index ---------------------------------------------------
// Discovery ingests far more series (incl. true MSI/Worlds tournaments)
// than the static served starter CSVs list. These generated index files
// (merged with prior runs, never rewritten from scratch) let the Match
// Data Hub surface discovered series/games/rosters alongside the served
// corpus. Hub-only: scouting aggregates keep using the served files.
export const HUB_SERIES_INDEX_HEADER = 'series_id,event,stage,scheduled_start,teams,file';
export const HUB_GAMES_INDEX_HEADER = 'title,series_id,game_id,riot_match_id,game_number,map,patch,started_at,finished,winner_team_id,team1_id,team1_name,team1_side,team1_score,team2_id,team2_name,team2_side,team2_score';
export const HUB_ROSTERS_INDEX_HEADER = 'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status,role';

function hubCsvField(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function hubCsvLine(fields) {
  return fields.map(hubCsvField).join(',');
}

export function buildHubSeriesIndexRow(series) {
  const teamNames = (series?.teams ?? []).map((team) => team?.baseInfo?.name).filter(Boolean);
  return [
    String(series?.id ?? ''),
    series?.tournament?.name ?? '',
    series?.format?.nameShortened ?? '',
    series?.startTimeScheduled ?? '',
    teamNames.join(' vs '),
    `discovered/${series?.id ?? ''}`,
  ];
}

export function buildHubGameAndRosterIndexRows(seriesId, state) {
  const games = [];
  const rosters = [];
  const seriesTeams = Array.isArray(state?.teams) ? state.teams : [];
  const seriesTeamById = new Map(
    seriesTeams.filter((team) => team?.id !== undefined).map((team) => [String(team.id), team]),
  );
  const gameList = Array.isArray(state?.games) ? state.games : [];
  gameList.forEach((game, gameIndex) => {
    if (!game || game.id === undefined) return;
    const gameNumber = game.sequenceNumber ?? gameIndex + 1;
    const teams = Array.isArray(game.teams) ? game.teams : [];
    const teamInfo = (index) => {
      const team = teams[index] ?? {};
      const meta = team.id !== undefined ? seriesTeamById.get(String(team.id)) : undefined;
      return {
        id: team.id !== undefined ? String(team.id) : '',
        name: team.name || meta?.name || '',
        side: team.side || meta?.side || (index === 0 ? 'blue' : 'red'),
        score: typeof team.score === 'number' ? team.score : (typeof meta?.score === 'number' ? meta.score : ''),
      };
    };
    const first = teamInfo(0);
    const second = teamInfo(1);
    const winner = teams.find((team) => team && team.won === true);
    const finished = game.finished ?? state?.finished ?? false;
    games.push([
      'lol', String(seriesId), String(game.id), '', String(gameNumber), '',
      typeof game.patch === 'string' ? game.patch : '',
      typeof game.startedAt === 'string' ? game.startedAt : (typeof state?.startedAt === 'string' ? state.startedAt : ''),
      finished ? 'True' : 'False',
      winner?.id !== undefined ? String(winner.id) : '',
      first.id, first.name, first.side, String(first.score),
      second.id, second.name, second.side, String(second.score),
    ]);
    teams.forEach((team, teamIndex) => {
      if (!team || team.id === undefined) return;
      const info = teamInfo(teamIndex);
      for (const player of team.players ?? []) {
        if (!player || player.id === undefined) continue;
        rosters.push([
          'lol', String(seriesId), String(game.id), String(gameNumber),
          String(team.id), info.name, info.side,
          String(player.id), typeof player.name === 'string' ? player.name : '',
          player.character?.id !== undefined ? String(player.character.id) : '',
          typeof player.character?.name === 'string' ? player.character.name : '',
          typeof player.participationStatus === 'string' ? player.participationStatus : '',
          typeof player.role === 'string' ? player.role : '',
        ]);
      }
    });
  });
  return { games, rosters };
}

export function createHubIndexCollector() {
  const seriesById = new Map();
  const gamesById = new Map();
  const rostersByKey = new Map();
  return {
    seriesById,
    gamesById,
    rostersByKey,
    addSeries(series) {
      const row = buildHubSeriesIndexRow(series);
      if (row[0]) seriesById.set(row[0], row);
    },
    addState(seriesId, state) {
      const { games, rosters } = buildHubGameAndRosterIndexRows(seriesId, state);
      for (const row of games) gamesById.set(row[2], row);
      for (const row of rosters) rostersByKey.set(`${row[2]}|${row[7]}`, row);
    },
  };
}

async function mergeHubIndexFile(path, header, keyOfObject, keyOfRow, newRows) {
  const linesByKey = new Map();
  try {
    const text = await readFile(path, 'utf8');
    const objects = parseCsvRows(text);
    const rawLines = text.trim().split(/\r?\n/).slice(1).filter(Boolean);
    objects.forEach((row, index) => {
      const key = keyOfObject(row);
      if (key && rawLines[index] !== undefined) linesByKey.set(key, rawLines[index]);
    });
  } catch { /* first write creates the index */ }
  for (const row of newRows) linesByKey.set(keyOfRow(row), hubCsvLine(row));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${header}\n${[...linesByKey.values()].join('\n')}${linesByKey.size ? '\n' : ''}`);
  return linesByKey.size;
}

export async function writeHubIndexFiles({ hubIndexRoot, collector }) {
  const seriesRows = await mergeHubIndexFile(
    join(hubIndexRoot, 'discovered-series.csv'), HUB_SERIES_INDEX_HEADER,
    (row) => row.series_id, (row) => row[0], [...collector.seriesById.values()],
  );
  const gameRows = await mergeHubIndexFile(
    join(hubIndexRoot, 'discovered-games.csv'), HUB_GAMES_INDEX_HEADER,
    (row) => row.game_id, (row) => row[2], [...collector.gamesById.values()],
  );
  const rosterRows = await mergeHubIndexFile(
    join(hubIndexRoot, 'discovered-rosters.csv'), HUB_ROSTERS_INDEX_HEADER,
    (row) => (row.game_id && row.player_id ? `${row.game_id}|${row.player_id}` : ''), (row) => `${row[2]}|${row[7]}`,
    [...collector.rostersByKey.values()],
  );
  return { seriesRows, gameRows, rosterRows };
}

function categoryForEvent(event) {
  return classifyGridEvent(event);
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

function slimPlayerRoleIds(player) {
  if (!Array.isArray(player.roles)) return undefined;
  const ids = player.roles.flatMap((entry) => {
    if (typeof entry === 'string') return entry ? [entry] : [];
    if (entry && typeof entry === 'object') {
      const raw = entry.id ?? entry.name ?? entry.type;
      return typeof raw === 'string' && raw ? [raw] : [];
    }
    return [];
  });
  return ids.length > 0 ? ids : undefined;
}

function slimPlayer(player) {
  const spells = Array.isArray(player.summonerSpells) ? player.summonerSpells
    : Array.isArray(player.spells) ? player.spells : undefined;
  const spellSlots = player.summonerSpells && typeof player.summonerSpells === 'object' && !Array.isArray(player.summonerSpells)
    ? player.summonerSpells
    : player.spells && typeof player.spells === 'object' && !Array.isArray(player.spells) ? player.spells : undefined;
  const roleIds = slimPlayerRoleIds(player);
  return {
    ...pickFields(player, ['id', 'name', 'role', 'participationStatus', 'money', 'totalMoneyEarned', 'netWorth', 'kills', 'deaths', 'assists', 'level', 'cs', 'totalMinionsKilled', 'minionsKilled', 'minionsKilledTeamJungle', 'minionsKilledEnemyJungle', 'neutralMinionsKilled', 'neutralMinionsKilledTeamJungle', 'neutralMinionsKilledEnemyJungle']),
    ...(roleIds ? { roles: roleIds.map((id) => ({ id })) } : {}),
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
    ...pickFields(team, ['id', 'name', 'side', 'won', 'score', 'money', 'totalMoneyEarned', 'netWorth', 'kills', 'deaths']),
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

function slimDraftAction(action) {
  if (!action || typeof action !== 'object') return undefined;
  const type = action.type === 'pick' || action.type === 'ban' ? action.type : undefined;
  const champion = action.draftable ?? action.character ?? action.champion ?? {
    ...(action.championId === undefined ? {} : { id: action.championId }),
    ...(action.championName === undefined ? {} : { name: action.championName }),
  };
  const drafter = action.drafter ?? action.team;
  const player = action.player ?? action.picker;
  const teamId = drafter?.id ?? action.teamId;
  const playerId = player?.id ?? action.playerId;
  const playerName = player?.name ?? action.playerName;
  const rawRole = player?.role ?? action.role ?? drafter?.role;
  const role = typeof rawRole === 'string' ? normalizeDraftRole(rawRole) : undefined;
  const sequenceNumber = Number(action.sequenceNumber);
  if (!type || champion?.id === undefined || teamId === undefined || !Number.isSafeInteger(sequenceNumber)) return undefined;
  return {
    sequenceNumber,
    type,
    teamId: String(teamId),
    championId: String(champion.id),
    ...(typeof champion.name === 'string' ? { championName: champion.name } : {}),
    ...(playerId === undefined ? {} : { playerId: String(playerId) }),
    ...(typeof playerName === 'string' ? { playerName } : {}),
    ...(role ? { role } : {}),
  };
}

function slimPlayerPosition(position) {
  if (!position || typeof position !== 'object') return undefined;
  if (typeof position.x !== 'number' || !Number.isFinite(position.x)) return undefined;
  if (typeof position.y !== 'number' || !Number.isFinite(position.y)) return undefined;
  return { x: position.x, y: position.y };
}

function slimPlayerItems(player) {
  const sourceItems = Array.isArray(player?.inventory?.items) ? player.inventory.items
    : Array.isArray(player?.items) ? player.items : undefined;
  if (!sourceItems) return undefined;
  return sourceItems.map((item) => pickFields(item, ['id', 'name', 'numericId', 'itemId', 'slot', 'slotIndex', 'slotType', 'itemType', 'quantity', 'equipped', 'stashed']));
}

function slimGameTeamSnapshot(team) {
  return {
    ...pickFields(team, ['id', 'name', 'side', 'won', 'score', 'kills', 'deaths', 'money', 'totalMoneyEarned', 'netWorth']),
    ...(Array.isArray(team.players) ? { players: team.players.map((player) => {
      const position = slimPlayerPosition(player.position ?? player.state?.position);
      const items = slimPlayerItems(player);
      const roleIds = slimPlayerRoleIds(player);
      return {
        ...pickFields(player, ['id', 'name', 'role', 'participationStatus', 'kills', 'deaths', 'assists', 'money', 'totalMoneyEarned', 'netWorth', 'level', 'cs', 'totalMinionsKilled', 'neutralMinionsKilled']),
        ...(roleIds ? { roles: roleIds } : {}),
        ...(player.character && typeof player.character === 'object' ? {
          characterId: player.character.id === undefined ? undefined : String(player.character.id),
          characterName: typeof player.character.name === 'string' ? player.character.name : undefined,
        } : {}),
        ...(position ? { position } : {}),
        ...(items ? { items } : {}),
      };
    }) } : {}),
  };
}

function slimGame(game) {
  return {
    ...pickFields(game, ['id', 'sequenceNumber', 'started', 'startedAt', 'finished', 'patch']),
    ...(game.clock && typeof game.clock === 'object' ? { clock: pickFields(game.clock, ['currentSeconds']) } : {}),
    ...(Array.isArray(game.teams) ? { teams: game.teams.map(slimTeam) } : {}),
    ...(Array.isArray(game.structures) ? { structures: game.structures.map((structure) => pickFields(structure, ['id', 'type', 'destroyed', 'teamId'])) } : {}),
    ...(Array.isArray(game.draftActions) ? { draftActions: game.draftActions.map(slimDraftAction).filter(Boolean) } : {}),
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
  const explicitGameId = event.gameId ?? event.game?.id;
  if (!game && !invalidation && String(explicitGameId ?? '') !== String(gameId)) return null;

  return {
    ...(event.id !== undefined ? { id: String(event.id) } : {}),
    ...(typeof event.type === 'string' ? { type: event.type } : {}),
    ...(event.sequenceNumber !== undefined ? { sequenceNumber: event.sequenceNumber } : {}),
    ...pickFields(event, ['correlationId', 'action', 'includesFullState', 'revertedEventId', 'state', 'stateDelta', 'seriesStateDelta']),
    ...(String(explicitGameId ?? '') === String(gameId) ? { gameId: String(gameId) } : {}),
    ...(typeof event.gameSeconds === 'number' && Number.isFinite(event.gameSeconds) ? { gameSeconds: event.gameSeconds } : {}),
    ...pickFields(event, ['teamId', 'side']),
    ...(event.actor ? { actor: slimEventEntity(event.actor) } : {}),
    ...(event.target ? { target: slimEventEntity(event.target) } : {}),
    ...(state ? { seriesState: {
      id: state?.id,
      ...pickFields(state, ['startedAt', 'started', 'finished']),
      ...(Array.isArray(state?.teams) ? { teams: state.teams.map(slimSeriesTeam) } : {}),
      games: game ? [slimGame(game)] : [],
    } } : {}),
  };
}

function deriveCheckpointAt(replay, gameId, events, targetSeconds, gameTeams) {
  const snapshot = replay.atSeconds(String(gameId), targetSeconds);
  const sideForTeam = new Map(gameTeams.filter((team) => team.side === 'blue' || team.side === 'red').map((team) => [String(team.id), team.side]));
  const hasSnapshot = snapshot && snapshot.gameSeconds > 0 && snapshot.gameSeconds <= targetSeconds;
  const windowEvents = events.filter((event) => event.gameSeconds > 0 && event.gameSeconds <= targetSeconds);
  if (!hasSnapshot && windowEvents.length === 0) return undefined;

  let blueGold;
  let redGold;
  let blueKills;
  let redKills;
  const objectiveCounts = new Map();

  if (hasSnapshot) {
    const blueTeam = snapshot.teams.find((team) => team.side === 'blue' || sideForTeam.get(team.teamId) === 'blue');
    const redTeam = snapshot.teams.find((team) => team.side === 'red' || sideForTeam.get(team.teamId) === 'red');
    if (typeof (blueTeam?.goldEarned ?? blueTeam?.netWorth) === 'number') blueGold = blueTeam.goldEarned ?? blueTeam.netWorth;
    if (typeof (redTeam?.goldEarned ?? redTeam?.netWorth) === 'number') redGold = redTeam.goldEarned ?? redTeam.netWorth;
    if (typeof blueTeam?.kills === 'number') blueKills = blueTeam.kills;
    if (typeof redTeam?.kills === 'number') redKills = redTeam.kills;
    for (const team of snapshot.teams) {
      if (!team.objectivesObserved) continue;
      for (const [kind, count] of Object.entries(team.objectives || {})) {
        if (typeof count === 'number' && count > 0) objectiveCounts.set(`${team.teamId}\u0000${kind}`, count);
      }
      if (team.towersObserved && team.towers > 0) objectiveCounts.set(`${team.teamId}\u0000towers`, team.towers);
    }
  }

  const killEvents = windowEvents.filter((event) => event.category === 'kill');
  if (blueKills === undefined && redKills === undefined && killEvents.length > 0) {
    blueKills = killEvents.filter((event) => (event.actorSide ?? sideForTeam.get(event.actorTeamId ?? '')) === 'blue').length;
    redKills = killEvents.filter((event) => (event.actorSide ?? sideForTeam.get(event.actorTeamId ?? '')) === 'red').length;
  }

  if (objectiveCounts.size === 0) {
    for (const event of windowEvents) {
      if (event.category !== 'objective' && event.category !== 'tower') continue;
      const actorTeamId = event.actorTeamId ?? event.teamId;
      if (!actorTeamId) continue;
      const kind = event.category === 'tower' ? 'towers' : 'objective';
      const key = `${actorTeamId}\u0000${kind}`;
      objectiveCounts.set(key, (objectiveCounts.get(key) ?? 0) + 1);
    }
  }

  const objectives = [...objectiveCounts.entries()].map(([key, count]) => {
    const [teamId, kind] = key.split('\u0000');
    return { teamId, kind, count };
  });

  if (blueGold === undefined && redGold === undefined && blueKills === undefined && redKills === undefined && objectives.length === 0) {
    return undefined;
  }

  return {
    gameSeconds: hasSnapshot ? snapshot.gameSeconds : targetSeconds,
    ...(blueGold !== undefined ? { blueGold } : {}),
    ...(redGold !== undefined ? { redGold } : {}),
    ...(blueGold !== undefined && redGold !== undefined ? { goldDiff: blueGold - redGold } : {}),
    ...(blueKills !== undefined ? { blueKills } : {}),
    ...(redKills !== undefined ? { redKills } : {}),
    ...(blueKills !== undefined && redKills !== undefined ? { killDiff: blueKills - redKills } : {}),
    ...(objectives.length > 0 ? { objectives } : {}),
  };
}

function deriveCheckpoints(seriesId, gameId, selectedEnvelopes, events, gameTeams) {
  const replay = new ReplayBuilder(String(seriesId));
  for (const envelope of selectedEnvelopes) replay.push(envelope);
  const at10m = deriveCheckpointAt(replay, gameId, events, 600, gameTeams);
  const at15m = deriveCheckpointAt(replay, gameId, events, 900, gameTeams);
  if (!at10m && !at15m) return undefined;
  return {
    ...(at10m ? { at10m } : {}),
    ...(at15m ? { at15m } : {}),
  };
}

export function toGameReplayBundle(seriesId, gameId, envelopes, matchV5Payload, source = 'grid-events', additionalSources = [], externalGameMetadata = {}) {
  const selectedEnvelopes = [];
  const replayEvents = new Map();
  for (const envelope of orderReplayEnvelopes(envelopes)) {
    const selected = [];
    for (const event of envelope.events || []) {
      if (!event || typeof event !== 'object') continue;
      const stateGames = Array.isArray(event.seriesState?.games) ? event.seriesState.games : [];
      const game = stateGames.find((entry) => String(entry?.id) === String(gameId));
      const retained = slimEvent(event, gameId);
      if (retained) selected.push(retained);

      if (!game && String(event.gameId ?? event.game?.id ?? '') !== String(gameId)) continue;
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
      const id = `${gameId}:${event.id ?? `${event.sequenceNumber ?? envelope.sequenceNumber ?? envelope.occurredAt ?? 'event'}:${type}:${actorId ?? ''}:${targetId ?? ''}`}`;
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

  const sortedEvents = [...replayEvents.values()].sort((left, right) => left.gameSeconds - right.gameSeconds);
  const matchV5Timeline = matchV5Payload ? normalizeMatchV5Timeline(matchV5Payload) : null;
  const sources = [...new Set([source, ...additionalSources])];
  const latestEnvelopeState = [...selectedEnvelopes].reverse().flatMap((envelope) => envelope.events)
    .map((event) => event.seriesState)
    .find((state) => state?.games?.some((entry) => String(entry?.id) === String(gameId)));
  const gameState = latestEnvelopeState?.games?.find((entry) => String(entry?.id) === String(gameId));
  const stateTeams = gameState?.teams?.filter((team) => team && team.id !== undefined).map(slimGameTeamSnapshot) ?? [];
  const externalTeams = Array.isArray(externalGameMetadata.teams) ? externalGameMetadata.teams : [];
  const stateTeamIds = new Set(stateTeams.map((team) => String(team.id)));
  const gameTeams = [
    ...stateTeams.map((team) => ({ ...externalTeams.find((candidate) => String(candidate.id) === String(team.id)), ...team })),
    ...externalTeams.filter((team) => !stateTeamIds.has(String(team.id))),
  ];
  const sideByTeamId = new Map(gameTeams.filter((team) => team.side === 'blue' || team.side === 'red').map((team) => [String(team.id), team.side]));
  let pickSlot = 0;
  // Sort by raw sequenceNumber before assigning pick slots, so exact ban/pick
  // turn order survives any upstream action ordering (INTL included).
  const orderedDraftActions = (gameState?.draftActions ?? []).map(slimDraftAction).filter(Boolean)
    .sort((left, right) => left.sequenceNumber - right.sequenceNumber);
  const draftActions = orderedDraftActions.map((action) => {
    const team = gameTeams.find((candidate) => String(candidate.id) === action.teamId);
    const player = team?.players?.find((candidate) => candidate.characterId === action.championId
      || (candidate.characterName && action.championName && candidate.characterName === action.championName));
    const role = action.role ?? (typeof player?.role === 'string' ? normalizeDraftRole(player.role) : undefined);
    return {
      ...action,
      ...(sideByTeamId.has(action.teamId) ? { side: sideByTeamId.get(action.teamId) } : {}),
      ...(player?.id && !action.playerId ? { playerId: player.id } : {}),
      ...(player?.name && !action.playerName ? { playerName: player.name } : {}),
      ...(role ? { role } : {}),
      // Upstream occasionally reports a 21st action (e.g. an extra pick):
      // pickSlot only exists for the canonical first ten picks, so overflow
      // picks keep their sequenceNumber without a pickSlot instead of
      // invalidating the whole bundle.
      ...(action.type === 'pick' && pickSlot < 10 ? { pickSlot: ++pickSlot } : {}),
    };
  }).sort((left, right) => left.sequenceNumber - right.sequenceNumber);
  const winningTeam = gameTeams.find((team) => team.won === true);
  const checkpoints = externalGameMetadata.checkpoints ?? deriveCheckpoints(seriesId, gameId, selectedEnvelopes, sortedEvents, gameTeams);
  const tournamentName = externalGameMetadata.tournamentName;
  const leagueCode = externalGameMetadata.leagueCode ?? (tournamentName ? extractGridLeagueCode(tournamentName) : undefined);
  const seriesStartTime = externalGameMetadata.seriesStartTime ?? latestEnvelopeState?.startedAt;
  const gameMetadata = {
    ...pickFields(externalGameMetadata, ['patch', 'tournamentName', 'leagueCode', 'seriesStartTime', 'gameNumber', 'startedAt', 'finished', 'winnerTeamId']),
    ...(externalGameMetadata.patch || gameState?.patch ? { patch: externalGameMetadata.patch || gameState.patch } : {}),
    ...(tournamentName ? { tournamentName } : {}),
    ...(leagueCode ? { leagueCode } : {}),
    ...(seriesStartTime ? { seriesStartTime } : {}),
    ...(externalGameMetadata.gameNumber || gameState?.sequenceNumber ? { gameNumber: externalGameMetadata.gameNumber || gameState.sequenceNumber } : {}),
    ...(externalGameMetadata.startedAt || gameState?.startedAt ? { startedAt: externalGameMetadata.startedAt || gameState.startedAt } : {}),
    ...(externalGameMetadata.finished !== undefined || gameState?.finished !== undefined ? { finished: externalGameMetadata.finished ?? gameState.finished } : {}),
    ...(externalGameMetadata.winnerTeamId || winningTeam?.id ? { winnerTeamId: externalGameMetadata.winnerTeamId || String(winningTeam.id) } : {}),
    ...(gameTeams.length ? { teams: gameTeams } : externalGameMetadata.teams ? { teams: externalGameMetadata.teams } : {}),
    ...(draftActions.length ? { draftActions } : externalGameMetadata.draftActions ? { draftActions: externalGameMetadata.draftActions } : {}),
    ...(checkpoints ? { checkpoints } : {}),
  };
  return {
    version: 1,
    seriesId: String(seriesId),
    gameId: String(gameId),
    source,
    sources,
    envelopes: selectedEnvelopes,
    events: sortedEvents,
    ...(Object.keys(gameMetadata).length > 0 ? { gameMetadata } : {}),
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

/** Structured reasons a built bundle failed schema validation (for quarantine diagnostics). */
export function describeInvalidBundleReasons(bundle) {
  if (!bundle || typeof bundle !== 'object') return ['bundle is not an object'];
  const reasons = [];
  if (bundle.version !== 1) reasons.push('version is not 1');
  if (typeof bundle.seriesId !== 'string' || !bundle.seriesId) reasons.push('seriesId missing');
  if (typeof bundle.gameId !== 'string' || !bundle.gameId) reasons.push('gameId missing');
  if (bundle.source !== undefined && !['grid-events', 'grid-series-state', 'grid-file-download'].includes(String(bundle.source))) reasons.push(`invalid source ${String(bundle.source)}`);
  if (bundle.sources !== undefined) {
    if (!Array.isArray(bundle.sources) || bundle.sources.length === 0) reasons.push('sources empty or not an array');
    else if (new Set(bundle.sources).size !== bundle.sources.length) reasons.push('duplicate sources');
    else if (bundle.source !== undefined && !bundle.sources.includes(bundle.source)) reasons.push('source not included in sources');
  }
  if (!Array.isArray(bundle.envelopes)) reasons.push('envelopes not an array');
  if (!Array.isArray(bundle.events)) reasons.push('events not an array');
  const actions = bundle.gameMetadata?.draftActions;
  if (Array.isArray(actions)) {
    const sequences = new Set();
    const slots = new Set();
    for (const action of actions) {
      if (sequences.has(action.sequenceNumber)) reasons.push(`duplicate draftAction sequenceNumber ${action.sequenceNumber}`);
      sequences.add(action.sequenceNumber);
      if (action.pickSlot !== undefined) {
        if (!Number.isSafeInteger(action.pickSlot) || action.pickSlot < 1 || action.pickSlot > 10) reasons.push(`draftAction pickSlot out of range: ${action.pickSlot}`);
        else if (slots.has(action.pickSlot)) reasons.push(`duplicate draftAction pickSlot ${action.pickSlot}`);
        slots.add(action.pickSlot);
      }
      if (action.type === 'ban' && action.pickSlot !== undefined) reasons.push('ban action carries pickSlot');
    }
  }
  return reasons.length > 0 ? reasons : ['schema validation failed'];
}

/**
 * Exit failure only when a run accomplished nothing (no writes and no skips)
 * and at least one series failed transiently. Series quarantined as
 * permanent upstream failures (`seriesQuarantined`: GRID returns no Series
 * State, or a state with no games) are surfaced in diagnostics but never
 * fail the run on their own — refetching them cannot succeed.
 */
export function shouldFailIngestionRun({ seriesFailed = 0, seriesQuarantined = 0, bundlesWritten = 0, bundlesSkipped = 0 } = {}) {
  void seriesQuarantined;
  return seriesFailed > 0 && bundlesWritten === 0 && bundlesSkipped === 0;
}

function hasUsefulReplayData(bundle) {
  if (bundle.events.length > 0) return true;
  return bundle.envelopes.some((envelope) => envelope.events.some((event) => {
    const game = event.seriesState?.games?.find((candidate) => String(candidate?.id) === String(bundle.gameId));
    return Boolean(game && (typeof game.clock?.currentSeconds === 'number'
      || (Array.isArray(game.teams) && game.teams.length > 0)
      || (Array.isArray(game.structures) && game.structures.length > 0)));
  }));
}

function missingFile(error) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT');
}

function replayMetadataFromGameRow(game) {
  const teams = [1, 2].flatMap((slot) => {
    const id = game[`team${slot}_id`];
    if (!id) return [];
    const side = game[`team${slot}_side`];
    const score = Number(game[`team${slot}_score`]);
    return [{
      id: String(id),
      ...(game[`team${slot}_name`] ? { name: String(game[`team${slot}_name`]) } : {}),
      ...(side === 'blue' || side === 'red' ? { side } : {}),
      ...(Number.isFinite(score) ? { score } : {}),
    }];
  });
  return {
    ...(game.patch ? { patch: String(game.patch) } : {}),
    ...(Number.isFinite(Number(game.game_number)) && Number(game.game_number) > 0 ? { gameNumber: Number(game.game_number) } : {}),
    ...(game.started_at ? { startedAt: String(game.started_at) } : {}),
    ...(game.finished ? { finished: String(game.finished).toLowerCase() === 'true' } : {}),
    ...(game.winner_team_id ? { winnerTeamId: String(game.winner_team_id) } : {}),
    ...(teams.length > 0 ? { teams } : {}),
  };
}

async function loadLocalGameMetadata(dataRoot) {
  try {
    const rows = parseCsvRows(await readFile(join(dataRoot, 'meta', 'games.csv'), 'utf8'));
    return new Map(rows.filter((game) => game.title === 'lol' && game.game_id)
      .map((game) => [String(game.game_id), replayMetadataFromGameRow(game)]));
  } catch (error) {
    if (missingFile(error)) return new Map();
    throw error;
  }
}

async function hasValidExistingBundle(root, seriesId, gameId) {
  try {
    const existing = JSON.parse(await readFile(join(root, `${encodeURIComponent(String(gameId))}.json`), 'utf8'));
    return isGameReplayBundle(existing)
      && String(existing.seriesId) === String(seriesId)
      && String(existing.gameId) === String(gameId)
      && hasUsefulReplayData(existing);
  } catch {
    return false;
  }
}

async function allOutputRootsValid(outputRoots, seriesId, gameId) {
  const roots = [...new Set(outputRoots.filter(Boolean).map((value) => resolve(value)))];
  if (roots.length === 0) return false;
  for (const root of roots) {
    if (!await hasValidExistingBundle(root, seriesId, gameId)) return false;
  }
  return true;
}

async function loadLocalSeriesGameIds(dataRoot) {
  const bySeries = new Map();
  try {
    const rows = parseCsvRows(await readFile(join(dataRoot, 'meta', 'games.csv'), 'utf8'));
    for (const game of rows) {
      if (game.title !== 'lol' || !game.game_id || !game.series_id) continue;
      if (game.finished && String(game.finished).toLowerCase() !== 'true') continue;
      const ids = bySeries.get(String(game.series_id)) ?? [];
      ids.push(String(game.game_id));
      bySeries.set(String(game.series_id), ids);
    }
  } catch (error) {
    if (!missingFile(error)) throw error;
  }
  return bySeries;
}

async function writeReplayBundle(bundle, outputRoots) {
  if (!isGameReplayBundle(bundle) || !hasUsefulReplayData(bundle)) return false;
  let written = false;
  const filename = `${encodeURIComponent(bundle.gameId)}.json`;
  for (const root of [...new Set(outputRoots.filter(Boolean).map((value) => resolve(value)))]) {
    const path = join(root, filename);
    await mkdir(root, { recursive: true });
    const temporaryPath = `${path}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify(bundle)}\n`);
    await rename(temporaryPath, path);
    written = true;
  }
  return written;
}

function permanentFailureCachePath(cacheRoot, apiTier, seriesId) {
  return cacheRoot ? join(cacheRoot, `${apiTier}-${encodeURIComponent(String(seriesId))}.permanent-failure.json`) : undefined;
}

async function readPermanentSeriesFailure(cacheRoot, apiTier, seriesId) {
  const path = permanentFailureCachePath(cacheRoot, apiTier, seriesId);
  if (!path) return null;
  try {
    const marker = JSON.parse(await readFile(path, 'utf8'));
    if (marker && marker.permanent === true) return marker;
  } catch { /* no usable marker: the series is fetched normally */ }
  return null;
}

async function writePermanentSeriesFailure(cacheRoot, apiTier, error) {
  const path = permanentFailureCachePath(cacheRoot, apiTier, error?.seriesId);
  if (!path || !error?.seriesId) return;
  try {
    await mkdir(dirname(path), { recursive: true });
    const temporaryPath = `${path}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify({
      permanent: true,
      seriesId: String(error.seriesId),
      message: error.message,
      failedAt: new Date().toISOString(),
    })}\n`);
    await rename(temporaryPath, path);
  } catch { /* marker caching is best-effort; quarantine counting still applies */ }
}

async function clearPermanentSeriesFailure(cacheRoot, apiTier, seriesId) {
  const path = permanentFailureCachePath(cacheRoot, apiTier, seriesId);
  if (!path) return;
  try {
    await rm(path, { force: true });
  } catch { /* best-effort */ }
}

async function loadCachedSeriesState(seriesId, {
  apiKey,
  apiTier,
  cacheRoot,
  forceRefresh,
  seriesStateFetcher,
  maxRetries,
  retryBaseDelayMs,
  sleepImpl,
  randomImpl,
  pacer,
}) {
  const cachePath = cacheRoot ? join(cacheRoot, `${apiTier}-${encodeURIComponent(String(seriesId))}.json`) : undefined;
  if (!forceRefresh) {
    // A cached permanent-failure marker means GRID has already answered
    // that this series has no Series State; do not spend pacer slots or
    // rate-limit budget refetching it on every sweep.
    const marker = await readPermanentSeriesFailure(cacheRoot, apiTier, seriesId);
    if (marker) {
      throw new GridPermanentSeriesError(
        marker.message || `GRID returned no Series State for series ${String(seriesId)}`,
        String(seriesId),
      );
    }
  }
  if (cachePath && !forceRefresh) {
    try {
      const cached = JSON.parse(await readFile(cachePath, 'utf8'));
      const state = cached?.seriesState;
      if (state && String(state.id) === String(seriesId) && Array.isArray(state.games)
        && state.games.some((game) => game?.id !== undefined && game?.id !== null)) {
        return { state, queryVariant: 'series-state-cache', cacheHit: true };
      }
    } catch (error) {
      if (!missingFile(error)) console.warn(`Ignoring invalid GRID Series State cache for ${seriesId}.`);
    }
  }
  let queryVariant = 'full';
  const state = await seriesStateFetcher(seriesId, {
    apiKey,
    apiTier,
    onDiagnostics: (summary) => { queryVariant = summary.queryVariant ?? queryVariant; },
    maxRetries,
    baseDelayMs: retryBaseDelayMs,
    sleepImpl,
    randomImpl,
    pacer,
  });
  if (cachePath && state && String(state.id) === String(seriesId) && Array.isArray(state.games)
    && state.games.some((game) => game?.id !== undefined && game?.id !== null)) {
    await mkdir(dirname(cachePath), { recursive: true });
    const temporaryPath = `${cachePath}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify({ cachedAt: new Date().toISOString(), seriesState: state })}\n`);
    const { rename } = await import('node:fs/promises');
    await rename(temporaryPath, cachePath);
  }
  if (state) await clearPermanentSeriesFailure(cacheRoot, apiTier, seriesId);
  return { state, queryVariant, cacheHit: false };
}

async function loadFileDownloadBySeries(seriesId, { fileDownloadPath, fileDownloadRoot }) {
  const candidates = fileDownloadPath
    ? [fileDownloadPath]
    : fileDownloadRoot
      ? [join(fileDownloadRoot, `${encodeURIComponent(String(seriesId))}.jsonl`), join(fileDownloadRoot, `${encodeURIComponent(String(seriesId))}.jsonl.zst`)]
      : [];
  for (const path of candidates) {
    try {
      return await readGridFileDownloadJsonl(path, { seriesId });
    } catch (error) {
      if (missingFile(error) && !fileDownloadPath) continue;
      throw error;
    }
  }
  return new Map();
}

function recordBundleCoverage(tracker, bundle) {
  tracker.bundles += 1;
  const meta = bundle.gameMetadata;
  const patch = meta?.patch || 'untagged';
  tracker.patches[patch] = (tracker.patches[patch] ?? 0) + 1;
  const league = meta?.leagueCode || 'unknown';
  tracker.leagues[league] = (tracker.leagues[league] ?? 0) + 1;
  if (meta?.teams?.some((team) => team.players?.some((player) => player.id !== undefined && player.id !== null && String(player.id)))) {
    tracker.fieldCoverage.withPlayerIds += 1;
  }
  if (meta?.draftActions?.length && meta.draftActions.every((action) => Number.isFinite(action.sequenceNumber))) {
    tracker.fieldCoverage.withPickOrder += 1;
  }
  if (meta?.draftActions?.length) tracker.fieldCoverage.withDraftActions += 1;
  if (meta?.teams?.length) tracker.fieldCoverage.withTeams += 1;
  if (meta?.teams?.some((team) => team.players?.some((player) => player.position))) {
    tracker.fieldCoverage.withPositions += 1;
  }
  if (meta?.teams?.some((team) => team.players?.some((player) => Array.isArray(player.items) && player.items.length > 0))) {
    tracker.fieldCoverage.withItems += 1;
  }
  if (meta?.checkpoints?.at10m || meta?.checkpoints?.at15m) tracker.fieldCoverage.withCheckpoints += 1;
  if (bundle.matchV5Timeline) tracker.fieldCoverage.withMatchV5 += 1;
}

async function buildBundlesFromSeriesState(seriesId, state, {
  gameId,
  outputRoots,
  matchV5Root,
  fileDownloadByGame,
  gameMetadataById,
  seriesMetadata = {},
  summaryTracker,
  forceRefresh = false,
}) {
  const games = state.games.filter((game) => game && game.id !== undefined && (!gameId || String(game.id) === String(gameId)));
  if (gameId && games.length === 0) throw Error(`GRID Series State ${seriesId} does not contain game ${gameId}`);
  if (games.length === 0) throw new GridPermanentSeriesError(`GRID Series State ${seriesId} contains no games with IDs`, String(seriesId));
  const envelopes = createSeriesStateEnvelope(state);
  let bundlesWritten = 0;
  let matchV5TimelinesIncluded = 0;
  for (const game of games) {
    const download = fileDownloadByGame.get(String(game.id));
    const selectedMatchV5 = await readOptionalMatchV5(matchV5Root, game);
    const localMeta = gameMetadataById.get(String(game.id)) ?? {};
    const externalMetadata = {
      ...seriesMetadata,
      ...localMeta,
      ...(state.startedAt && !localMeta.seriesStartTime && !seriesMetadata.seriesStartTime ? { seriesStartTime: state.startedAt } : {}),
    };
    const bundle = toGameReplayBundle(
      seriesId,
      String(game.id),
      [...envelopes, ...(download?.envelopes ?? [])],
      selectedMatchV5,
      'grid-series-state',
      download && (download.events.length > 0 || download.envelopes.length > 0) ? ['grid-file-download'] : [],
      externalMetadata,
    );
    if (!isGameReplayBundle(bundle)) {
      summaryTracker.quarantinedGames += 1;
      console.warn(JSON.stringify({ kind: 'game-quarantined', seriesId: String(seriesId), gameId: String(game.id), reasons: describeInvalidBundleReasons(bundle) }));
      continue;
    }
    if (!forceRefresh && await allOutputRootsValid(outputRoots, seriesId, game.id)) {
      summaryTracker.bundlesSkipped += 1;
      continue;
    }
    recordBundleCoverage(summaryTracker, bundle);
    if (await writeReplayBundle(bundle, outputRoots)) bundlesWritten += 1;
    if (bundle.matchV5Timeline) matchV5TimelinesIncluded += 1;
  }
  return { gamesSeen: games.length, bundlesWritten, matchV5TimelinesIncluded };
}

export async function buildReplayBundles({
  dataRoot = process.env.STL_DATA_DIR || defaultDataRoot,
  outputRoot = join(projectRoot, '.draft-lab', 'replay-bundles'),
  publicOutputRoot = join(projectRoot, 'public', 'grid-data', 'replays'),
  publicExport = false,
  gameId,
  seriesId,
  apiTier = 'open',
  apiKey = process.env.GRID_API_KEY,
  seriesStateFetcher = fetchGridSeriesState,
  seriesDiscoveryFetcher = discoverGridLoLSeries,
  discover = false,
  tournamentIds,
  from,
  to,
  forceRefresh = false,
  centralCacheRoot = join(projectRoot, '.draft-lab', 'cache', 'central-data'),
  seriesStateCacheRoot,
  limitSeries = Infinity,
  targetCohortSize = 120,
  maxRetries = 3,
  retryBaseDelayMs = 500,
  rateTier = 'open',
  includeInternational = false,
  hubIndexRoot = null,
  pacer,
  sleepImpl,
  randomImpl,
  matchV5Root,
  fileDownloadPath,
  fileDownloadRoot,
  diagnostics,
  onSummary,
} = {}) {
  if (discover && seriesId) throw new Error('--discover cannot be combined with --series-id');
  if (!Number.isSafeInteger(targetCohortSize) || targetCohortSize < 1) throw new RangeError('--target-cohort-size must be a positive integer');
  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) throw new RangeError('--max-retries must be a non-negative integer');
  if (!Number.isFinite(retryBaseDelayMs) || retryBaseDelayMs < 0) throw new RangeError('--retry-base-delay-ms must be a finite non-negative number');
  resolveGridRateTier(rateTier);
  const effectivePacer = pacer ?? createGridPacer({ tier: rateTier, sleepImpl });
  const outputRoots = [outputRoot, ...(publicExport ? [publicOutputRoot] : [])];
  const gameMetadataById = await loadLocalGameMetadata(dataRoot);
  const summaryTracker = {
    cacheHits: 0,
    cacheMisses: 0,
    bundles: 0,
    bundlesSkipped: 0,
    quarantinedGames: 0,
    seriesQuarantined: 0,
    seriesSkipped: 0,
    patches: {},
    leagues: {},
    fieldCoverage: {
      withDraftActions: 0,
      withTeams: 0,
      withPositions: 0,
      withItems: 0,
      withCheckpoints: 0,
      withMatchV5: 0,
      withPlayerIds: 0,
      withPickOrder: 0,
    },
  };
  const seriesGameIds = await loadLocalSeriesGameIds(dataRoot);
  const hubIndex = hubIndexRoot ? createHubIndexCollector() : null;

  const processSeriesState = async (targetSeriesId, selectedGameId, seriesMetadata = {}) => {
    // Indexed runs still load (cached) state so hub rows can be extracted
    // even when every bundle is already valid; cache hits stay local.
    if (!forceRefresh && !hubIndex) {
      const knownGameIds = selectedGameId
        ? [String(selectedGameId)]
        : seriesGameIds.get(String(targetSeriesId)) ?? [];
      if (knownGameIds.length > 0) {
        let allValid = true;
        for (const knownGameId of knownGameIds) {
          if (!await allOutputRootsValid(outputRoots, targetSeriesId, knownGameId)) { allValid = false; break; }
        }
        if (allValid) {
          summaryTracker.seriesSkipped += 1;
          summaryTracker.bundlesSkipped += knownGameIds.length;
          return { gamesSeen: knownGameIds.length, bundlesWritten: 0, matchV5TimelinesIncluded: 0, skipped: true };
        }
      }
    }
    try {
      const fileDownloadByGame = await loadFileDownloadBySeries(targetSeriesId, { fileDownloadPath, fileDownloadRoot });
      let loaded;
      try {
        loaded = await loadCachedSeriesState(targetSeriesId, {
          apiKey,
          apiTier,
          cacheRoot: seriesStateCacheRoot,
          forceRefresh,
          seriesStateFetcher,
          maxRetries,
          retryBaseDelayMs,
          sleepImpl,
          randomImpl,
          pacer: effectivePacer,
        });
      } catch (error) {
        summaryTracker.cacheMisses += 1;
        throw error;
      }
      if (loaded.cacheHit) summaryTracker.cacheHits += 1;
      else summaryTracker.cacheMisses += 1;
      diagnostics?.({ ...summarizeSeriesStateCoverage(loaded.state, loaded.queryVariant), cacheHit: loaded.cacheHit });
      hubIndex?.addState(targetSeriesId, loaded.state);
      return await buildBundlesFromSeriesState(targetSeriesId, loaded.state, {
        gameId: selectedGameId,
        outputRoots,
        matchV5Root,
        fileDownloadByGame,
        gameMetadataById,
        seriesMetadata,
        summaryTracker,
        forceRefresh,
      });
    } catch (error) {
      // Permanent upstream absences are cached once so later sweeps
      // quarantine the series locally instead of refetching it.
      if (isPermanentGridSeriesFailure(error)) {
        const seriesIdForMarker = error?.seriesId !== undefined ? String(error.seriesId) : String(targetSeriesId);
        await writePermanentSeriesFailure(seriesStateCacheRoot, apiTier, { ...error, seriesId: seriesIdForMarker, message: error.message });
      }
      throw error;
    }
  };

  if (seriesId) {
    try {
      const result = await processSeriesState(seriesId, gameId);
      onSummary?.(summaryTracker);
      return { ...result, source: 'grid-series-state' };
    } catch (error) {
      if (!isPermanentGridSeriesFailure(error)) throw error;
      // Known upstream-unrecoverable series: quarantine with diagnostics
      // instead of failing the caller; the failure marker is already cached.
      summaryTracker.seriesQuarantined += 1;
      onSummary?.(summaryTracker);
      console.warn(JSON.stringify({ kind: 'series-build-error', seriesId: String(seriesId), message: error.message, permanent: true }));
      return {
        gamesSeen: 0,
        bundlesWritten: 0,
        matchV5TimelinesIncluded: 0,
        source: 'grid-series-state',
        seriesFailed: 0,
        seriesQuarantined: 1,
        errors: [{ seriesId: String(seriesId), message: error.message, permanent: true }],
      };
    }
  }

  if (discover) {
    const discovered = await seriesDiscoveryFetcher({
      apiKey,
      apiTier,
      cacheRoot: centralCacheRoot,
      forceRefresh,
      maxRetries,
      baseDelayMs: retryBaseDelayMs,
      sleepImpl,
      randomImpl,
      pacer: effectivePacer,
      includeInternational,
      ...(Number.isFinite(limitSeries) ? { seriesLimit: limitSeries } : {}),
      ...(Array.isArray(tournamentIds) && tournamentIds.length > 0 ? { tournamentIds } : {}),
      from,
      to,
    });
    let selectedGameId;
    let seriesFilterId;
    if (gameId) {
      const directSeries = discovered.series.find((series) => String(series.id) === String(gameId));
      if (directSeries) {
        seriesFilterId = String(directSeries.id);
      } else {
        try {
          const localGames = parseCsvRows(await readFile(join(dataRoot, 'meta', 'games.csv'), 'utf8'));
          const localGame = localGames.find((game) => game.title === 'lol' && String(game.game_id) === String(gameId));
          if (localGame?.series_id) {
            seriesFilterId = String(localGame.series_id);
            selectedGameId = String(gameId);
          }
        } catch (error) {
          if (!missingFile(error)) throw error;
        }
      }
      if (!seriesFilterId) {
        throw new Error(`No discovered series or local game mapping matches ${gameId}; use --series-id <series> --game-id <game> when the local game index is unavailable`);
      }
    }
    const discoveredSeries = discovered.series.filter((series) => !seriesFilterId || String(series.id) === seriesFilterId);
    const selectedSeries = discoveredSeries.slice(0, limitSeries);
    let gamesSeen = 0;
    let bundlesWritten = 0;
    let matchV5TimelinesIncluded = 0;
    let seriesProcessed = 0;
    const errors = [];
    for (const metadata of selectedSeries) {
      hubIndex?.addSeries(metadata);
      const targetSeriesId = String(metadata.id);
      const tournamentName = metadata.tournament?.name;
      const leagueCode = extractGridLeagueCode(tournamentName);
      const seriesMetadata = {
        ...(tournamentName ? { tournamentName } : {}),
        ...(leagueCode ? { leagueCode } : {}),
        ...(metadata.startTimeScheduled ? { seriesStartTime: metadata.startTimeScheduled } : {}),
      };
      try {
        const result = await processSeriesState(targetSeriesId, selectedGameId, seriesMetadata);
        gamesSeen += result.gamesSeen;
        bundlesWritten += result.bundlesWritten;
        matchV5TimelinesIncluded += result.matchV5TimelinesIncluded;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown series build error';
        const permanent = isPermanentGridSeriesFailure(error);
        errors.push({ seriesId: targetSeriesId, message, ...(permanent ? { permanent: true } : {}) });
        if (permanent) summaryTracker.seriesQuarantined += 1;
        console.warn(JSON.stringify({ kind: 'series-build-error', seriesId: targetSeriesId, message, ...(permanent ? { permanent: true } : {}) }));
      }
      seriesProcessed += 1;
      if (gamesSeen >= targetCohortSize) break;
    }
    const hubIndexSummary = hubIndex ? await writeHubIndexFiles({ hubIndexRoot, collector: hubIndex }) : null;
    onSummary?.(summaryTracker);
    return {
      gamesSeen,
      bundlesWritten,
      matchV5TimelinesIncluded,
      targetCohortSize,
      seriesProcessed,
      seriesSeen: selectedSeries.length,
      seriesFailed: errors.filter((entry) => !entry.permanent).length,
      seriesQuarantined: errors.filter((entry) => entry.permanent).length,
      errors,
      from: discovered.from,
      to: discovered.to,
      tournaments: discovered.tournaments,
      cache: discovered.cache,
      ...(hubIndexSummary ? { hubIndex: hubIndexSummary } : {}),
      source: 'grid-central-data',
    };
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
    const fileDownloadByGame = await loadFileDownloadBySeries(seriesId, { fileDownloadPath, fileDownloadRoot });
    const leagueCode = extractGridLeagueCode(series.event);
    const seriesMetadata = {
      ...(series.event ? { tournamentName: series.event } : {}),
      ...(leagueCode ? { leagueCode } : {}),
      ...(series.scheduled_start ? { seriesStartTime: series.scheduled_start } : {}),
    };
    for (const game of seriesGames) {
      const matchV5Payload = await readOptionalMatchV5(matchV5Root, game);
      const download = fileDownloadByGame.get(String(game.game_id));
      const bundle = toGameReplayBundle(
        seriesId,
        game.game_id,
        [...envelopes, ...(download?.envelopes ?? [])],
        matchV5Payload,
        'grid-events',
        download && (download.events.length > 0 || download.envelopes.length > 0) ? ['grid-file-download'] : [],
        { ...seriesMetadata, ...replayMetadataFromGameRow(game) },
      );
      if (!isGameReplayBundle(bundle)) {
        summaryTracker.quarantinedGames += 1;
        console.warn(JSON.stringify({ kind: 'game-quarantined', seriesId: String(seriesId), gameId: String(game.game_id), reasons: describeInvalidBundleReasons(bundle) }));
        continue;
      }
      if (!forceRefresh && await allOutputRootsValid(outputRoots, seriesId, game.game_id)) {
        summaryTracker.bundlesSkipped += 1;
        continue;
      }
      recordBundleCoverage(summaryTracker, bundle);
      if (await writeReplayBundle(bundle, outputRoots)) written += 1;
      if (bundle.matchV5Timeline) matchV5TimelinesIncluded += 1;
    }
  }
  onSummary?.(summaryTracker);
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

/**
 * GRID API mode is active when discovery/Series-State flags are present.
 * `--tournament-ids`/`--from`/`--to`/`--refresh-cache` imply discovery when
 * no explicit series is targeted, provided a GRID_API_KEY is available from
 * the environment or `.env.local` (loaded by loadLocalEnvironment).
 */
export function resolveCliGridDiscover({
  discover = false,
  seriesId,
  from,
  to,
  tournamentIds,
  forceRefresh = false,
  includeInternational = false,
  hasApiKey = false,
} = {}) {
  const gridFlagMode = Boolean(discover || from || to || forceRefresh || includeInternational
    || (Array.isArray(tournamentIds) && tournamentIds.length > 0));
  if (!gridFlagMode) return false;
  if (!hasApiKey) {
    throw new Error('GRID_API_KEY must be set in .env.local or the environment to use GRID API discovery / Series State mode (--from, --to, --tournament-ids, and --refresh-cache/--force-refresh require a GRID API key)');
  }
  if (seriesId) return Boolean(discover);
  return true;
}

async function main() {
  loadLocalEnvironment();
  const { values } = parseArgs({ options: {
    'data-dir': { type: 'string' },
    'game-id': { type: 'string' },
    'series-id': { type: 'string' },
    discover: { type: 'boolean', default: false },
    'tournament-ids': { type: 'string' },
    'api-tier': { type: 'string', default: 'open' },
    'limit-series': { type: 'string' },
    'target-cohort-size': { type: 'string' },
    'max-retries': { type: 'string' },
    'retry-base-delay-ms': { type: 'string' },
    'rate-tier': { type: 'string' },
    'match-v5-dir': { type: 'string' },
    'file-download': { type: 'string' },
    'file-download-dir': { type: 'string' },
    'central-cache-dir': { type: 'string' },
    'series-state-cache-dir': { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    'force-refresh': { type: 'boolean', default: false },
    'refresh-cache': { type: 'boolean', default: false },
    'include-international': { type: 'boolean', default: false },
    'output-dir': { type: 'string' },
    'public-export': { type: 'boolean', default: false },
  } });
  const forceRefresh = Boolean(values['force-refresh'] || values['refresh-cache']);
  const tournamentIds = values['tournament-ids']
    ? values['tournament-ids'].split(',').map((entry) => entry.trim()).filter(Boolean)
    : undefined;
  if (values['api-tier'] !== 'open' && values['api-tier'] !== 'commercial') throw RangeError('--api-tier must be open or commercial');
  if (values.discover && values['series-id']) throw Error('--discover cannot be combined with --series-id');
  if (values['series-id'] && values['limit-series'] !== undefined) throw Error('--limit-series applies to discovery or local GRID archive mode');
  if (values['file-download'] && !values['series-id']) throw Error('--file-download requires --series-id; use --file-download-dir for batch discovery');
  const discoverMode = resolveCliGridDiscover({
    discover: values.discover,
    seriesId: values['series-id'],
    from: values.from,
    to: values.to,
    tournamentIds,
    forceRefresh,
    includeInternational: Boolean(values['include-international']),
    hasApiKey: Boolean(process.env.GRID_API_KEY?.trim()),
  });
  const limitSeries = values['limit-series'] === undefined ? Infinity : Number(values['limit-series']);
  if (limitSeries !== Infinity && (!Number.isSafeInteger(limitSeries) || limitSeries < 1)) throw RangeError('--limit-series must be a positive integer');
  const targetCohortSize = values['target-cohort-size'] === undefined ? 120 : Number(values['target-cohort-size']);
  if (!Number.isSafeInteger(targetCohortSize) || targetCohortSize < 1) throw RangeError('--target-cohort-size must be a positive integer');
  const maxRetries = values['max-retries'] === undefined ? 3 : Number(values['max-retries']);
  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) throw RangeError('--max-retries must be a non-negative integer');
  const retryBaseDelayMs = values['retry-base-delay-ms'] === undefined ? 500 : Number(values['retry-base-delay-ms']);
  if (!Number.isFinite(retryBaseDelayMs) || retryBaseDelayMs < 0) throw RangeError('--retry-base-delay-ms must be a finite non-negative number');
  const rateTier = values['rate-tier'] ?? 'open';
  if (rateTier !== 'open' && rateTier !== 'closed') throw RangeError('--rate-tier must be "open" or "closed"');
  const ratePreset = resolveGridRateTier(rateTier);
  console.log(`GRID rate tier: ${rateTier} (central-data every ${ratePreset.centralData.minIntervalMs}ms; series-state every ${ratePreset.seriesState.minIntervalMs}ms overall, ${ratePreset.seriesState.perSeriesMinIntervalMs}ms per series; file-download every ${ratePreset.fileDownload.minIntervalMs}ms)`);
  if (values['public-export'] && values['output-dir']) throw Error('--output-dir cannot be combined with --public-export');
  const dataRoot = resolve(values['data-dir'] ?? process.env.STL_DATA_DIR ?? defaultDataRoot);
  const outputRoot = values['output-dir']
    ? resolve(projectRoot, values['output-dir'])
    : join(projectRoot, '.draft-lab', 'replay-bundles');
  const publicOutputRoot = join(projectRoot, 'public', 'grid-data', 'replays');
  const centralCacheRoot = values['central-cache-dir'] ? resolve(projectRoot, values['central-cache-dir'])
    : join(projectRoot, '.draft-lab', 'cache', 'central-data');
  const seriesStateCacheRoot = values['series-state-cache-dir'] ? resolve(projectRoot, values['series-state-cache-dir'])
    : join(projectRoot, '.draft-lab', 'cache', 'series-state');
  const manifestInputs = discoverMode ? [
    { name: 'GRID Central Data discovery implementation', path: fileURLToPath(import.meta.url) },
    { name: 'GRID Central Data metadata cache', path: centralCacheRoot, recursive: true },
  ] : values['series-id'] ? [
    { name: 'GRID Series State query implementation', path: fileURLToPath(import.meta.url) },
  ] : [
    { name: 'GRID archive file inventory', path: dataRoot, recursive: true },
    { name: 'GRID games metadata', path: join(dataRoot, 'meta', 'games.csv') },
    { name: 'GRID series metadata', path: join(dataRoot, 'lol', 'series.csv') },
  ];
  if (values['match-v5-dir']) manifestInputs.push({ name: 'Linked Match-v5 timelines', path: resolve(values['match-v5-dir']), recursive: true });
  if (values['file-download']) manifestInputs.push({ name: 'GRID File Download JSONL', path: resolve(values['file-download']) });
  if (values['file-download-dir']) manifestInputs.push({ name: 'GRID File Download JSONL directory', path: resolve(values['file-download-dir']), recursive: true });
  registerPipelineManifest({
    pipeline: 'data-replay-bundles',
    inputs: manifestInputs,
    outputs: [
      { name: 'Private per-game replay bundles', path: outputRoot, recursive: true },
      ...(values['public-export'] ? [{ name: 'Explicitly permitted public replay bundles', path: publicOutputRoot, recursive: true }] : []),
      ...(values['series-id'] || discoverMode ? [{ name: 'GRID Series State cache', path: seriesStateCacheRoot, recursive: true }] : []),
    ],
  });
  const matchV5Root = values['match-v5-dir'] ? resolve(values['match-v5-dir']) : undefined;
  const fileDownloadPath = values['file-download'] ? resolve(values['file-download']) : undefined;
  const fileDownloadRoot = values['file-download-dir'] ? resolve(values['file-download-dir']) : undefined;
  let runSummary;
  const result = await buildReplayBundles({
    dataRoot,
    outputRoot,
    publicOutputRoot,
    publicExport: values['public-export'],
    gameId: values['game-id'],
    seriesId: values['series-id'],
    apiTier: values['api-tier'],
    discover: discoverMode,
    tournamentIds,
    from: values.from,
    to: values.to,
    forceRefresh,
    centralCacheRoot,
    seriesStateCacheRoot,
    limitSeries,
    targetCohortSize,
    maxRetries,
    retryBaseDelayMs,
    rateTier,
    includeInternational: Boolean(values['include-international']),
    hubIndexRoot: discoverMode ? join(projectRoot, 'public', 'grid-data', 'meta') : null,
    matchV5Root,
    fileDownloadPath,
    fileDownloadRoot,
    onSummary: (summary) => { runSummary = summary; },
  });
  console.log(`Built ${result.bundlesWritten} per-game replay bundles from ${result.gamesSeen} selected games (${result.source}).`);
  if (result.seriesSeen !== undefined) console.log(`Central Data selected ${result.seriesSeen} series (${result.seriesProcessed} processed toward the ${result.targetCohortSize}-game cohort target); ${result.seriesFailed} series failed; ${result.seriesQuarantined ?? 0} series quarantined as permanent upstream failures; window ${result.from} through ${result.to}.`);
  if (matchV5Root) console.log(`Included ${result.matchV5TimelinesIncluded} explicitly bound Match-v5 timelines from ${matchV5Root}.`);
  console.log(`Private bundle output: ${outputRoot}`);
  if (runSummary) {
    console.log(JSON.stringify({
      kind: 'ingestion-summary',
      source: result.source,
      gamesSeen: result.gamesSeen,
      bundlesWritten: result.bundlesWritten,
      seriesFailed: result.seriesFailed ?? 0,
      seriesQuarantined: result.seriesQuarantined ?? runSummary.seriesQuarantined ?? 0,
      quarantinedSeries: result.errors ?? [],
      quarantinedGames: runSummary.quarantinedGames ?? 0,
      hubIndex: result.hubIndex ?? null,
      seriesProcessed: result.seriesProcessed ?? null,
      seriesSkipped: runSummary.seriesSkipped,
      bundlesSkipped: runSummary.bundlesSkipped,
      pagesTraversed: result.cache?.pages ?? null,
      cacheHits: runSummary.cacheHits,
      cacheMisses: runSummary.cacheMisses,
      targetCohortSize: result.targetCohortSize ?? targetCohortSize,
      rateTier,
      patches: runSummary.patches,
      leagues: runSummary.leagues,
      patchSummary: Object.entries(runSummary.patches)
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .map(([patch, count]) => patch === 'untagged' ? `Untagged: ${count}G` : `Patch ${patch}: ${count}G`),
      fieldCoverage: runSummary.fieldCoverage,
    }));
  }
  if (fileDownloadPath || fileDownloadRoot) console.log('Optional GRID File Download JSONL input was enabled; deltas were not used as absolute snapshots.');
  if (values['public-export']) console.warn('Public export is enabled. Confirm GRID redistribution rights before deploying this directory.');
  if (shouldFailIngestionRun({ seriesFailed: result.seriesFailed ?? 0, seriesQuarantined: result.seriesQuarantined ?? 0, bundlesWritten: result.bundlesWritten ?? 0, bundlesSkipped: runSummary?.bundlesSkipped ?? 0 })) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();