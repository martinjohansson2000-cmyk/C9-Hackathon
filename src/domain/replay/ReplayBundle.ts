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

export interface GameReplayBundle {
  version: 1;
  seriesId: string;
  gameId: string;
  source?: 'grid-events' | 'grid-series-state';
  envelopes: ReplayEnvelope[];
  events: ReplayLogEvent[];
  matchV5Timeline?: MatchV5ReplayTimeline;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isReplayEnvelope(value: unknown): value is ReplayEnvelope {
  return isRecord(value)
    && (value.occurredAt === undefined || typeof value.occurredAt === 'string')
    && (value.sequenceNumber === undefined || Number.isSafeInteger(value.sequenceNumber))
    && Array.isArray(value.events)
    && value.events.every((event) => isRecord(event)
      && (event.type === undefined || typeof event.type === 'string')
      && (event.seriesState === undefined || isRecord(event.seriesState)));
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

export function isGameReplayBundle(value: unknown): value is GameReplayBundle {
  if (!isRecord(value)
    || value.version !== 1
    || typeof value.seriesId !== 'string' || value.seriesId.length === 0
    || typeof value.gameId !== 'string' || value.gameId.length === 0
    || (value.source !== undefined && value.source !== 'grid-events' && value.source !== 'grid-series-state')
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
  return value.events.every(isReplayLogEvent)
    && new Set(value.events.map((event) => (event as ReplayLogEvent).id)).size === value.events.length;
}

export function createReplayBuilder(bundle: GameReplayBundle): ReplayBuilder {
  const replay = new ReplayBuilder(bundle.seriesId);
  for (const envelope of orderReplayEnvelopes(bundle.envelopes)) replay.push(envelope);
  return replay;
}