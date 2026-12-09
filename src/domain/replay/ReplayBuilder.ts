import { findById, mergeGridState, type GridObject } from './GameState.ts';
import { countObjectives, type ObjectiveCounts } from './ObjectiveTracker.ts';
import { readInventory, type ItemSnapshot } from './InventoryTracker.ts';

export interface ReplayEnvelope {
  occurredAt?: string;
  sequenceNumber?: number;
  events?: Array<{ type?: string; seriesState?: GridObject; sequenceNumber?: number }>;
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
  players: Array<{ playerId: string; name?: string; champion?: string; goldEarned: number | null; netWorth: number | null; items: ItemSnapshot[]; inventoryObserved: boolean }>;
}

export interface GameSnapshot {
  gameId: string;
  seriesId?: string;
  minute: number;
  gameSeconds: number;
  sourceOccurredAt: string;
  stateAgeSeconds: number;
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
    teams: teams.map(team => ({
      teamId: String(team.id),
      ...(typeof team.name === 'string' || typeof findById(seriesTeams, String(team.id))?.name === 'string'
        ? { name: String(team.name ?? findById(seriesTeams, String(team.id))?.name) } : {}),
      ...(typeof team.side === 'string' || typeof findById(seriesTeams, String(team.id))?.side === 'string'
        ? { side: String(team.side ?? findById(seriesTeams, String(team.id))?.side) } : {}),
      goldEarned: totalGoldEarned(team),
      netWorth: totalNetWorth(team),
      objectives: countObjectives(team),
      objectivesObserved: Array.isArray(team.objectives),
      towers: structures.filter(structure => structure.type === 'tower' && structure.destroyed === true && structure.teamId !== team.id).length,
      towersObserved: Array.isArray(game.structures),
      players: ((Array.isArray(team.players) ? team.players : []) as GridObject[]).map(player => ({
        playerId: String(player.id),
        ...(typeof player.name === 'string' ? { name: player.name } : {}),
        ...(player.character && typeof player.character === 'object' && typeof (player.character as GridObject).name === 'string'
          ? { champion: String((player.character as GridObject).name) } : {}),
        goldEarned: typeof player.totalMoneyEarned === 'number' ? player.totalMoneyEarned : null,
        netWorth: typeof player.netWorth === 'number' ? player.netWorth : null,
        items: readInventory(player),
        inventoryObserved: Boolean(player.inventory && typeof player.inventory === 'object' && Array.isArray((player.inventory as GridObject).items)),
      })),
    })),
  };
}

/** Replays GRID absolute state updates. Queries return the latest observation at or before game time. */
export class ReplayBuilder {
  private readonly seriesId?: string;
  private state: GridObject = {};
  private readonly history = new Map<string, TimedState[]>();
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
        this.endedGames.clear();
        this.clockAnomalies.clear();
      }
      if (event.type === 'grid-validated-series') this.seriesValid = true;
      this.state = mergeGridState(this.state, event.seriesState);
      const games = Array.isArray(this.state.games) ? this.state.games as GridObject[] : [];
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

  at(gameId: string, time: number | string): GameSnapshot | null {
    const targetSeconds = typeof time === 'number' ? time * 60 : parseTime(time);
    if (!Number.isFinite(targetSeconds) || targetSeconds < 0) return null;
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
