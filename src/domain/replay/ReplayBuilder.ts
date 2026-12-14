import { findById, mergeGridState, type GridObject } from './GameState.ts';
import { countObjectives, type ObjectiveCounts } from './ObjectiveTracker.ts';
import { readInventory, readSummonerSpells, type ItemSnapshot, type SummonerSpellSnapshot } from './InventoryTracker.ts';

export interface ReplayEnvelope {
  id?: string;
  correlationId?: string;
  occurredAt?: string;
  publishedAt?: string;
  sequenceNumber?: number;
  sessionSequenceNumber?: number;
  events?: Array<{
    id?: string;
    type?: string;
    sequenceNumber?: number;
    gameId?: string;
    gameSeconds?: number;
    action?: unknown;
    actor?: GridObject;
    target?: GridObject;
    includesFullState?: boolean;
    revertedEventId?: string;
    state?: GridObject;
    stateDelta?: GridObject;
    seriesState?: GridObject;
    seriesStateDelta?: GridObject;
  }>;
}

export function orderReplayEnvelopes(envelopes: ReplayEnvelope[]): ReplayEnvelope[] {
  return envelopes.map((envelope, sourceOrder) => ({ envelope, sourceOrder }))
    .sort((left, right) => {
      const timeDelta = Date.parse(left.envelope.occurredAt ?? '') - Date.parse(right.envelope.occurredAt ?? '');
      if (Number.isFinite(timeDelta) && timeDelta !== 0) return timeDelta;
      const sequenceDelta = Number(left.envelope.sequenceNumber) - Number(right.envelope.sequenceNumber);
      return Number.isFinite(sequenceDelta) && sequenceDelta !== 0 ? sequenceDelta : left.sourceOrder - right.sourceOrder;
    })
    .map(({ envelope }) => envelope);
}

export interface TeamSnapshot {
  teamId: string;
  name?: string;
  side?: string;
  goldEarned: number | null;
  netWorth: number | null;
  objectives: ObjectiveCounts;
  objectivesObserved: boolean;
  towers: number;
  towersObserved: boolean;
  kills: number | null;
  deaths: number | null;
  players: Array<{
    playerId: string;
    name?: string;
    role?: string;
    /** Raw GRID PlayerRole ids (`roles { id }`), when the source carries any. */
    roles?: string[];
    /** Explicit GRID participation enum; snapshots can mark a championed starter inactive, so this never overrides champion identity alone. */
    participationStatus?: 'active' | 'inactive';
    championId?: string;
    champion?: string;
    position?: { x: number; y: number };
    goldEarned: number | null;
    netWorth: number | null;
    kills: number | null;
    deaths: number | null;
    assists: number | null;
    level: number | null;
    cs: number | null;
    minionsKilled: number | null;
    neutralMinionsKilled: number | null;
    jungleMinionsKilled: number | null;
    items: ItemSnapshot[];
    inventoryObserved: boolean;
    summonerSpells: SummonerSpellSnapshot[];
    summonerSpellsObserved: boolean;
  }>;
}

export interface StructureSnapshot {
  id: string;
  type?: string;
  teamId?: string;
  destroyed: boolean | null;
}

export interface GridPlayerPositionObservation {
  gameSeconds: number;
  teamId: string;
  side: 'blue' | 'red';
  playerId: string;
  x: number;
  y: number;
}

export interface GameSnapshot {
  gameId: string;
  seriesId?: string;
  minute: number;
  gameSeconds: number;
  sourceOccurredAt: string;
  stateAgeSeconds: number;
  observed: true;
  inventoryCompleteness: 'partial';
  structuresObserved: boolean;
  structures: StructureSnapshot[];
  teams: TeamSnapshot[];
}

interface TimedState { gameSeconds: number; occurredAt: string; state: GridObject; seriesTeams: GridObject[] }
const MAX_PLAUSIBLE_GAME_SECONDS = 3 * 60 * 60;

function readSeconds(game: GridObject): number | undefined {
  const clock = game.clock as GridObject | undefined;
  return typeof clock?.currentSeconds === 'number' ? clock.currentSeconds : undefined;
}

function totalNetWorth(team: GridObject): number | null {
  if (typeof team.netWorth === 'number') return team.netWorth;
  const players = Array.isArray(team.players) ? team.players as GridObject[] : [];
  if (players.length === 0 || players.some(player => typeof player.netWorth !== 'number')) return null;
  return players.reduce((sum, player) => sum + (player.netWorth as number), 0);
}

function totalGoldEarned(team: GridObject): number | null {
  if (typeof team.totalMoneyEarned === 'number') return team.totalMoneyEarned;
  const players = Array.isArray(team.players) ? team.players as GridObject[] : [];
  if (players.length === 0 || players.some(player => typeof player.totalMoneyEarned !== 'number')) return null;
  return players.reduce((sum, player) => sum + (player.totalMoneyEarned as number), 0);
}

function playerCs(player: GridObject): { cs: number | null; minionsKilled: number | null; neutralMinionsKilled: number | null; jungleMinionsKilled: number | null } {
  const minionsKilled = typeof player.minionsKilled === 'number' ? player.minionsKilled : null;
  const teamJungle = typeof player.neutralMinionsKilledTeamJungle === 'number' ? player.neutralMinionsKilledTeamJungle
    : typeof player.minionsKilledTeamJungle === 'number' ? player.minionsKilledTeamJungle : null;
  const enemyJungle = typeof player.neutralMinionsKilledEnemyJungle === 'number' ? player.neutralMinionsKilledEnemyJungle
    : typeof player.minionsKilledEnemyJungle === 'number' ? player.minionsKilledEnemyJungle : null;
  const explicitJungle = typeof player.neutralMinionsKilled === 'number' ? player.neutralMinionsKilled : null;
  const jungleMinionsKilled = explicitJungle ?? (teamJungle !== null || enemyJungle !== null ? (teamJungle ?? 0) + (enemyJungle ?? 0) : null);
  const explicitTotal = typeof player.totalMinionsKilled === 'number' ? player.totalMinionsKilled
    : typeof player.cs === 'number' ? player.cs : null;
  return {
    cs: explicitTotal ?? (minionsKilled !== null || jungleMinionsKilled !== null
      ? (minionsKilled ?? 0) + (jungleMinionsKilled ?? 0) : null),
    minionsKilled,
    neutralMinionsKilled: jungleMinionsKilled,
    jungleMinionsKilled,
  };
}

function readPlayerRoleIds(player: GridObject): string[] | undefined {
  if (!Array.isArray(player.roles)) return undefined;
  const ids = (player.roles as unknown[]).flatMap((entry): string[] => {
    if (typeof entry === 'string') return entry ? [entry] : [];
    if (entry && typeof entry === 'object') {
      const record = entry as GridObject;
      const raw = record.id ?? record.name ?? record.type;
      return typeof raw === 'string' && raw ? [raw] : [];
    }
    return [];
  });
  return ids.length > 0 ? ids : undefined;
}

function snapshotGame(game: GridObject, seriesTeams: GridObject[], seriesId: string | undefined, at: number, source: TimedState): GameSnapshot {
  const teams = (Array.isArray(game.teams) ? game.teams : []) as GridObject[];
  const structures = (Array.isArray(game.structures) ? game.structures : []) as GridObject[];
  return {
    gameId: String(game.id),
    ...(seriesId ? { seriesId } : {}),
    minute: at / 60,
    gameSeconds: at,
    sourceOccurredAt: source.occurredAt,
    stateAgeSeconds: at - source.gameSeconds,
    observed: true,
    inventoryCompleteness: 'partial',
    structuresObserved: Array.isArray(game.structures),
    structures: structures.flatMap((structure): StructureSnapshot[] => structure.id === undefined ? [] : [{
      id: String(structure.id),
      ...(typeof structure.type === 'string' ? { type: structure.type } : {}),
      ...(structure.teamId !== undefined ? { teamId: String(structure.teamId) } : {}),
      destroyed: typeof structure.destroyed === 'boolean' ? structure.destroyed : null,
    }]),
    teams: teams.map(team => {
      const teamId = String(team.id);
      const matchingSeriesTeams = seriesTeams.filter((candidate) => String(candidate.id) === teamId);
      const seriesTeam = typeof team.side === 'string'
        ? matchingSeriesTeams.find((candidate) => candidate.side === team.side)
        : matchingSeriesTeams.length === 1 ? matchingSeriesTeams[0] : undefined;
      const name = typeof team.name === 'string' ? team.name : typeof seriesTeam?.name === 'string' ? seriesTeam.name : undefined;
      const side = typeof team.side === 'string' ? team.side : typeof seriesTeam?.side === 'string' ? seriesTeam.side : undefined;
      return {
      teamId,
      ...(name ? { name: String(name) } : {}),
      ...(side ? { side: String(side) } : {}),
      goldEarned: totalGoldEarned(team),
      netWorth: totalNetWorth(team),
      objectives: countObjectives(team),
      objectivesObserved: Array.isArray(team.objectives),
      towers: structures.filter(structure => structure.type === 'tower' && structure.destroyed === true && structure.teamId !== team.id).length,
      towersObserved: Array.isArray(game.structures),
      kills: typeof team.kills === 'number' ? team.kills : null,
      deaths: typeof team.deaths === 'number' ? team.deaths : null,
      players: ((Array.isArray(team.players) ? team.players : []) as GridObject[]).flatMap(player => {
        if (player.id === undefined) return [];
        const summonerSpells = readSummonerSpells(player);
        return [{
        playerId: String(player.id),
        ...(typeof player.name === 'string' ? { name: player.name } : {}),
        ...(typeof player.role === 'string' ? { role: player.role } : {}),
        ...(() => { const roles = readPlayerRoleIds(player); return roles ? { roles } : {}; })(),
        ...(player.participationStatus === 'active' || player.participationStatus === 'inactive' ? { participationStatus: player.participationStatus } : {}),
        ...(player.character && typeof player.character === 'object'
          ? {
            ...((player.character as GridObject).id !== undefined ? { championId: String((player.character as GridObject).id) } : {}),
            ...(typeof (player.character as GridObject).name === 'string' ? { champion: String((player.character as GridObject).name) } : {}),
          }
          : {}),
        ...(player.position && typeof player.position === 'object'
          && typeof (player.position as GridObject).x === 'number' && Number.isFinite((player.position as GridObject).x)
          && typeof (player.position as GridObject).y === 'number' && Number.isFinite((player.position as GridObject).y)
          ? { position: { x: (player.position as GridObject).x as number, y: (player.position as GridObject).y as number } }
          : {}),
        goldEarned: typeof player.totalMoneyEarned === 'number' ? player.totalMoneyEarned : null,
        netWorth: typeof player.netWorth === 'number' ? player.netWorth : null,
        kills: typeof player.kills === 'number' ? player.kills : null,
        deaths: typeof player.deaths === 'number' ? player.deaths : null,
        assists: typeof player.assists === 'number' ? player.assists : null,
        level: typeof player.level === 'number' ? player.level : null,
        ...playerCs(player),
        items: readInventory(player),
        inventoryObserved: Boolean(player.inventory && typeof player.inventory === 'object' && Array.isArray((player.inventory as GridObject).items)),
        summonerSpells: summonerSpells.spells,
        summonerSpellsObserved: summonerSpells.observed,
      }];
      }),
    };
    }),
  };
}

/** Replays GRID absolute state updates. Queries return the latest observation at or before game time. */
export class ReplayBuilder {
  private readonly seriesId?: string;
  private state: GridObject = {};
  private readonly history = new Map<string, TimedState[]>();
  private readonly gridPositionHistory = new Map<string, Map<string, GridPlayerPositionObservation[]>>();
  private readonly endedGames = new Set<string>();
  private readonly clockAnomalies = new Map<string, number>();
  private seriesValid = true;

  constructor(seriesId?: string) { this.seriesId = seriesId; }

  push(envelope: ReplayEnvelope): void {
    const occurredAt = envelope.occurredAt ?? '';
    for (const event of envelope.events ?? []) {
      if (!event.seriesState || typeof event.seriesState !== 'object') continue;
      if (event.type === 'grid-invalidated-series') {
        // GRID invalidation resets the authoritative series state; discard the superseded timeline.
        this.seriesValid = false;
        this.state = {};
        this.history.clear();
        this.gridPositionHistory.clear();
        this.endedGames.clear();
        this.clockAnomalies.clear();
      }
      if (event.type === 'grid-validated-series') this.seriesValid = true;
      this.state = mergeGridState(this.state, event.seriesState);
      const games = Array.isArray(this.state.games) ? this.state.games as GridObject[] : [];
      const updatedGames = Array.isArray(event.seriesState.games) ? event.seriesState.games as GridObject[] : [];
      for (const updatedGame of updatedGames) {
        if (updatedGame.id === undefined) continue;
        const gameId = String(updatedGame.id);
        if (this.endedGames.has(gameId)) continue;
        const mergedGame = games.find((game) => String(game.id) === gameId);
        const seconds = readSeconds(updatedGame) ?? (mergedGame ? readSeconds(mergedGame) : undefined);
        if (seconds === undefined || seconds > MAX_PLAUSIBLE_GAME_SECONDS) continue;
        const teams = Array.isArray(updatedGame.teams) ? updatedGame.teams as GridObject[] : [];
        for (const team of teams) {
          const teamId = team.id === undefined ? undefined : String(team.id);
          const teamSide = team.side === 'blue' || team.side === 'red' ? team.side : undefined;
          const players = Array.isArray(team.players) ? team.players as GridObject[] : [];
          for (const player of players) {
            if (player.id === undefined) continue;
            const playerTeamId = teamId ?? (player.teamId === undefined ? undefined : String(player.teamId));
            const playerState = player.state as GridObject | undefined;
            const position = (player.position ?? playerState?.position) as GridObject | undefined;
            const x = position?.x;
            const y = position?.y;
            const sideValue = player.side === 'blue' || player.side === 'red' ? player.side : teamSide;
            if (sideValue !== 'blue' && sideValue !== 'red') continue;
            const side: 'blue' | 'red' = sideValue;
            if (!playerTeamId || !side || typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) continue;
            const playerId = String(player.id);
            const identity = `${playerTeamId}\u0000${side}\u0000${playerId}`;
            const byIdentity = this.gridPositionHistory.get(gameId) ?? new Map<string, GridPlayerPositionObservation[]>();
            const observations = byIdentity.get(identity) ?? [];
            const latest = observations[observations.length - 1];
            if (latest && seconds < latest.gameSeconds) continue;
            const observation = { gameSeconds: seconds, teamId: playerTeamId, side, playerId, x, y };
            if (latest && seconds === latest.gameSeconds) observations[observations.length - 1] = observation;
            else observations.push(observation);
            byIdentity.set(identity, observations);
            this.gridPositionHistory.set(gameId, byIdentity);
          }
        }
      }
      for (const game of games) {
        const seconds = readSeconds(game);
        if (seconds === undefined || game.id === undefined) continue;
        const id = String(game.id);
        if (this.endedGames.has(id)) continue;
        if (seconds > MAX_PLAUSIBLE_GAME_SECONDS) {
          this.clockAnomalies.set(id, (this.clockAnomalies.get(id) ?? 0) + 1);
          continue;
        }
        const timeline = this.history.get(id) ?? [];
        const last = timeline[timeline.length - 1];
        if (!last || seconds > last.gameSeconds || (seconds === last.gameSeconds && occurredAt >= last.occurredAt)) {
          // mergeGridState creates fresh objects along changed paths, so prior game roots stay immutable.
          timeline.push({
            gameSeconds: seconds,
            occurredAt,
            state: game,
            seriesTeams: (Array.isArray(this.state.teams) ? this.state.teams : []).map(team => {
              const { id, name, side } = team as GridObject;
              return { id, name, side };
            }),
          });
          this.history.set(id, timeline);
        }
        if (event.type === 'series-ended-game' || game.finished === true) this.endedGames.add(id);
      }
    }
  }

  gameIds(): string[] { return [...this.history.keys()]; }

  isSeriesValid(): boolean { return this.seriesValid; }

  clockAnomalyCount(): number { return [...this.clockAnomalies.values()].reduce((sum, count) => sum + count, 0); }

  hasClockAnomaly(gameId: string): boolean { return this.clockAnomalies.has(gameId); }

  isGameEnded(gameId: string): boolean { return this.endedGames.has(gameId); }

  observationTimes(gameId: string): number[] {
    return [...new Set((this.history.get(gameId) ?? []).map(({ gameSeconds }) => gameSeconds))];
  }

  gridPositionObservations(gameId: string, requestedSeconds = Number.POSITIVE_INFINITY): GridPlayerPositionObservation[] {
    if (Number.isNaN(requestedSeconds) || requestedSeconds < 0) return [];
    return [...(this.gridPositionHistory.get(gameId)?.values() ?? [])]
      .flat()
      .filter((position) => position.gameSeconds <= requestedSeconds)
      .sort((left, right) => left.gameSeconds - right.gameSeconds || left.teamId.localeCompare(right.teamId) || left.playerId.localeCompare(right.playerId))
      .map((position) => ({ ...position }));
  }

  atSeconds(gameId: string, seconds: number): GameSnapshot | null {
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return this.atTargetSeconds(gameId, seconds);
  }

  at(gameId: string, time: number | string): GameSnapshot | null {
    const targetSeconds = typeof time === 'number' ? time * 60 : parseTime(time);
    if (!Number.isFinite(targetSeconds) || targetSeconds < 0) return null;
    return this.atTargetSeconds(gameId, targetSeconds);
  }

  private atTargetSeconds(gameId: string, targetSeconds: number): GameSnapshot | null {
    const timeline = this.history.get(gameId);
    if (!timeline?.length) return null;
    let selected: TimedState | undefined;
    for (const entry of timeline) {
      if (entry.gameSeconds > targetSeconds) break;
      selected = entry;
    }
    if (!selected) return null;
    const game = findById([selected.state], gameId)!;
    return snapshotGame(game, selected.seriesTeams, this.seriesId, targetSeconds, selected);
  }

  duration(gameId: string): number | null {
    const timeline = this.history.get(gameId);
    return timeline?.length ? timeline[timeline.length - 1]!.gameSeconds : null;
  }
}

function parseTime(value: string): number {
  const match = /^(\d+):(\d{1,2})$/.exec(value);
  if (match) return Number(match[1]) * 60 + Number(match[2]);
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric * 60 : NaN;
}
