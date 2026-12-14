import { ReplayBuilder, orderReplayEnvelopes, type ReplayEnvelope } from './ReplayBuilder.ts';
import { isMatchV5ReplayTimeline, type MatchV5ReplayTimeline } from './matchV5Timeline.ts';

export type ReplayEventCategory = 'kill' | 'objective' | 'tower' | 'level' | 'ability' | 'respawn' | 'other';

export interface ReplayLogEvent {
  id: string;
  gameSeconds: number;
  occurredAt?: string;
  type: string;
  category: ReplayEventCategory;
  actorId?: string;
  actorTeamId?: string;
  actorSide?: 'blue' | 'red';
  targetId?: string;
  targetTeamId?: string;
  targetSide?: 'blue' | 'red';
  teamId?: string;
  teamSide?: 'blue' | 'red';
}

export interface ReplayBundleDraftAction {
  sequenceNumber: number;
  type: 'pick' | 'ban';
  teamId: string;
  championId: string;
  championName?: string;
  side?: 'blue' | 'red';
  playerId?: string;
  playerName?: string;
  role?: string;
  pickSlot?: number;
}

export interface ReplayBundlePlayerItem {
  id?: string;
  name?: string;
  numericId?: number;
  itemId?: number;
  slot?: number;
  slotIndex?: number;
  slotType?: string;
  itemType?: string;
  quantity?: number;
  equipped?: number | boolean;
  stashed?: number | boolean;
}

export interface ReplayBundleTeamSnapshot {
  id: string;
  name?: string;
  side?: 'blue' | 'red';
  won?: boolean;
  score?: number;
  kills?: number;
  deaths?: number;
  money?: number;
  totalMoneyEarned?: number;
  netWorth?: number;
  players?: Array<{
    id: string;
    name?: string;
    role?: string;
    roles?: string[];
    participationStatus?: 'active' | 'inactive';
    characterId?: string;
    characterName?: string;
    kills?: number;
    deaths?: number;
    assists?: number;
    money?: number;
    totalMoneyEarned?: number;
    netWorth?: number;
    level?: number;
    cs?: number;
    totalMinionsKilled?: number;
    neutralMinionsKilled?: number;
    position?: { x: number; y: number };
    items?: ReplayBundlePlayerItem[];
  }>;
}

export interface ReplayGameCheckpoint {
  gameSeconds: number;
  blueGold?: number;
  redGold?: number;
  goldDiff?: number;
  blueKills?: number;
  redKills?: number;
  killDiff?: number;
  objectives?: Array<{ teamId: string; kind: string; count: number }>;
}

export interface ReplayGameMetadata {
  patch?: string;
  tournamentName?: string;
  leagueCode?: string;
  seriesStartTime?: string;
  gameNumber?: number;
  startedAt?: string;
  finished?: boolean;
  winnerTeamId?: string;
  teams?: ReplayBundleTeamSnapshot[];
  draftActions?: ReplayBundleDraftAction[];
  checkpoints?: {
    at10m?: ReplayGameCheckpoint;
    at15m?: ReplayGameCheckpoint;
  };
}

export interface GameReplayBundle {
  version: 1;
  seriesId: string;
  gameId: string;
  source?: 'grid-events' | 'grid-series-state' | 'grid-file-download';
  sources?: Array<'grid-events' | 'grid-series-state' | 'grid-file-download'>;
  envelopes: ReplayEnvelope[];
  events: ReplayLogEvent[];
  matchV5Timeline?: MatchV5ReplayTimeline;
  gameMetadata?: ReplayGameMetadata;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isReplayEnvelope(value: unknown): value is ReplayEnvelope {
  return isRecord(value)
    && (value.id === undefined || typeof value.id === 'string')
    && (value.correlationId === undefined || typeof value.correlationId === 'string')
    && (value.occurredAt === undefined || typeof value.occurredAt === 'string')
    && (value.publishedAt === undefined || typeof value.publishedAt === 'string')
    && (value.sequenceNumber === undefined || Number.isSafeInteger(value.sequenceNumber))
    && (value.sessionSequenceNumber === undefined || Number.isSafeInteger(value.sessionSequenceNumber))
    && Array.isArray(value.events)
    && value.events.every((event) => isRecord(event)
      && (event.id === undefined || typeof event.id === 'string')
      && (event.type === undefined || typeof event.type === 'string')
      && (event.sequenceNumber === undefined || Number.isSafeInteger(event.sequenceNumber))
      && (event.gameId === undefined || typeof event.gameId === 'string')
      && (event.gameSeconds === undefined || (typeof event.gameSeconds === 'number' && Number.isFinite(event.gameSeconds)))
      && (event.includesFullState === undefined || typeof event.includesFullState === 'boolean')
      && (event.revertedEventId === undefined || typeof event.revertedEventId === 'string')
      && (event.actor === undefined || isRecord(event.actor))
      && (event.target === undefined || isRecord(event.target))
      && (event.seriesState === undefined || isRecord(event.seriesState))
      && (event.seriesStateDelta === undefined || isRecord(event.seriesStateDelta))
      && (event.stateDelta === undefined || isRecord(event.stateDelta))
      && (event.state === undefined || isRecord(event.state)));
}

function isReplayLogEvent(value: unknown): value is ReplayLogEvent {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.gameSeconds === 'number'
    && Number.isFinite(value.gameSeconds)
    && value.gameSeconds >= 0
    && typeof value.type === 'string'
    && ['kill', 'objective', 'tower', 'level', 'ability', 'respawn', 'other'].includes(String(value.category))
    && (value.occurredAt === undefined || (typeof value.occurredAt === 'string' && Number.isFinite(Date.parse(value.occurredAt))))
    && ['actorId', 'actorTeamId', 'targetId', 'targetTeamId', 'teamId'].every((key) => value[key] === undefined || typeof value[key] === 'string')
    && ['actorSide', 'targetSide', 'teamSide'].every((key) => value[key] === undefined || value[key] === 'blue' || value[key] === 'red');
}

function finiteOptional(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value));
}

function isPlayerPosition(value: unknown): boolean {
  return isRecord(value)
    && typeof value.x === 'number' && Number.isFinite(value.x)
    && typeof value.y === 'number' && Number.isFinite(value.y);
}

function isPlayerItem(value: unknown): boolean {
  return isRecord(value)
    && ['id', 'name', 'slotType', 'itemType'].every((field) => value[field] === undefined || typeof value[field] === 'string')
    && ['numericId', 'itemId', 'slot', 'slotIndex', 'quantity'].every((field) => finiteOptional(value[field]))
    && ['equipped', 'stashed'].every((field) => value[field] === undefined || typeof value[field] === 'boolean' || (typeof value[field] === 'number' && Number.isFinite(value[field])));
}

function isCheckpoint(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value.gameSeconds !== 'number' || !Number.isFinite(value.gameSeconds) || value.gameSeconds < 0) return false;
  if (!['blueGold', 'redGold', 'goldDiff', 'blueKills', 'redKills', 'killDiff'].every((field) => finiteOptional(value[field]))) return false;
  if (value.objectives !== undefined && (!Array.isArray(value.objectives) || !value.objectives.every((obj) => isRecord(obj)
    && typeof obj.teamId === 'string'
    && typeof obj.kind === 'string'
    && typeof obj.count === 'number' && Number.isFinite(obj.count)))) return false;
  return true;
}

function isGameMetadata(value: unknown): value is ReplayGameMetadata {
  if (!isRecord(value)) return false;
  if (value.patch !== undefined && typeof value.patch !== 'string') return false;
  if (value.tournamentName !== undefined && typeof value.tournamentName !== 'string') return false;
  if (value.leagueCode !== undefined && typeof value.leagueCode !== 'string') return false;
  if (value.seriesStartTime !== undefined && (typeof value.seriesStartTime !== 'string' || !Number.isFinite(Date.parse(value.seriesStartTime)))) return false;
  if (value.gameNumber !== undefined && (!Number.isSafeInteger(value.gameNumber) || Number(value.gameNumber) < 1)) return false;
  if (value.startedAt !== undefined && (typeof value.startedAt !== 'string' || !Number.isFinite(Date.parse(value.startedAt)))) return false;
  if (value.finished !== undefined && typeof value.finished !== 'boolean') return false;
  if (value.winnerTeamId !== undefined && typeof value.winnerTeamId !== 'string') return false;
  if (value.teams !== undefined && (!Array.isArray(value.teams) || !value.teams.every((team) => isRecord(team)
    && typeof team.id === 'string'
    && (team.name === undefined || typeof team.name === 'string')
    && (team.side === undefined || team.side === 'blue' || team.side === 'red')
    && (team.won === undefined || typeof team.won === 'boolean')
    && ['score', 'kills', 'deaths', 'money', 'totalMoneyEarned', 'netWorth'].every((field) => finiteOptional(team[field]))
    && (team.players === undefined || (Array.isArray(team.players) && team.players.every((player) => isRecord(player)
      && typeof player.id === 'string'
      && ['name', 'role', 'characterId', 'characterName'].every((field) => player[field] === undefined || typeof player[field] === 'string')
      && (player.participationStatus === undefined || player.participationStatus === 'active' || player.participationStatus === 'inactive')
      && (player.roles === undefined || (Array.isArray(player.roles) && player.roles.every((roleId) => typeof roleId === 'string')))
      && ['kills', 'deaths', 'assists', 'money', 'totalMoneyEarned', 'netWorth', 'level', 'cs', 'totalMinionsKilled', 'neutralMinionsKilled'].every((field) => finiteOptional(player[field]))
      && (player.position === undefined || isPlayerPosition(player.position))
      && (player.items === undefined || (Array.isArray(player.items) && player.items.every(isPlayerItem))))))))) return false;
  if (value.checkpoints !== undefined) {
    if (!isRecord(value.checkpoints)) return false;
    if (value.checkpoints.at10m !== undefined && !isCheckpoint(value.checkpoints.at10m)) return false;
    if (value.checkpoints.at15m !== undefined && !isCheckpoint(value.checkpoints.at15m)) return false;
  }
  if (value.draftActions !== undefined) {
    if (!Array.isArray(value.draftActions)) return false;
    const sequenceNumbers = new Set<number>();
    const pickSlots = new Set<number>();
    for (const action of value.draftActions) {
      if (!isRecord(action)
        || !Number.isSafeInteger(action.sequenceNumber) || Number(action.sequenceNumber) < 1
        || (action.type !== 'pick' && action.type !== 'ban')
        || typeof action.teamId !== 'string'
        || typeof action.championId !== 'string'
        || (action.side !== undefined && action.side !== 'blue' && action.side !== 'red')
        || !['championName', 'playerId', 'playerName', 'role'].every((field) => action[field] === undefined || typeof action[field] === 'string')
        || (action.pickSlot !== undefined && (!Number.isSafeInteger(action.pickSlot) || Number(action.pickSlot) < 1 || Number(action.pickSlot) > 10 || action.type !== 'pick'))) return false;
      const sequenceNumber = Number(action.sequenceNumber);
      if (sequenceNumbers.has(sequenceNumber)) return false;
      sequenceNumbers.add(sequenceNumber);
      if (action.pickSlot !== undefined) {
        const pickSlot = Number(action.pickSlot);
        if (pickSlots.has(pickSlot)) return false;
        pickSlots.add(pickSlot);
      }
    }
  }
  return true;
}

export function isGameReplayBundle(value: unknown): value is GameReplayBundle {
  if (!isRecord(value)
    || value.version !== 1
    || typeof value.seriesId !== 'string' || value.seriesId.length === 0
    || typeof value.gameId !== 'string' || value.gameId.length === 0
    || (value.source !== undefined && !['grid-events', 'grid-series-state', 'grid-file-download'].includes(String(value.source)))
    || (value.sources !== undefined && (!Array.isArray(value.sources) || value.sources.length === 0
      || value.sources.some((source) => !['grid-events', 'grid-series-state', 'grid-file-download'].includes(String(source)))
      || new Set(value.sources).size !== value.sources.length
      || (value.source !== undefined && !value.sources.includes(value.source))))
    || !Array.isArray(value.envelopes) || !Array.isArray(value.events)) return false;

  const validEnvelopes = value.envelopes.every((envelope) => isReplayEnvelope(envelope)
    && envelope.events?.every((event) => {
      if (!event.seriesState) return true;
      const state = event.seriesState;
      if (state.id !== undefined && String(state.id) !== value.seriesId) return false;
      if (state.games !== undefined && (!Array.isArray(state.games)
        || state.games.some((game) => !isRecord(game) || String(game.id) !== value.gameId))) return false;
      return true;
    }));

  if (!validEnvelopes) return false;
  if (value.matchV5Timeline !== undefined && !isMatchV5ReplayTimeline(value.matchV5Timeline)) return false;
  if (value.gameMetadata !== undefined && !isGameMetadata(value.gameMetadata)) return false;
  return value.events.every(isReplayLogEvent)
    && new Set(value.events.map((event) => (event as ReplayLogEvent).id)).size === value.events.length;
}

export function createReplayBuilder(bundle: GameReplayBundle): ReplayBuilder {
  const replay = new ReplayBuilder(bundle.seriesId);
  for (const envelope of orderReplayEnvelopes(bundle.envelopes)) replay.push(envelope);
  return replay;
}