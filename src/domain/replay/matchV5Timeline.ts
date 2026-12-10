export type MapSide = 'blue' | 'red';

export interface MatchV5ParticipantBinding {
  participantId: number;
  playerId: string;
  teamId: string;
  side: MapSide;
}

export interface MatchV5PlayerPosition extends MatchV5ParticipantBinding {
  gameSeconds: number;
  x: number;
  y: number;
  xPct: number;
  yPct: number;
  source: 'match-v5';
}

export interface MatchV5EventPosition {
  gameSeconds: number;
  type: string;
  xPct: number;
  yPct: number;
}

export interface MatchV5ReplayTimeline {
  matchId: string;
  positions: MatchV5PlayerPosition[];
  eventPositions: MatchV5EventPosition[];
}

const MAP_MAX_X = 14_870;
const MAP_MAX_Y = 14_980;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clamp(value: number, maximum: number): number {
  return Math.max(0, Math.min(maximum, value));
}

function normalizedPoint(value: unknown): { x: number; y: number; xPct: number; yPct: number } | null {
  if (!isRecord(value) || typeof value.x !== 'number' || typeof value.y !== 'number'
    || !Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
  const x = clamp(value.x, MAP_MAX_X);
  const y = clamp(value.y, MAP_MAX_Y);
  return { x, y, xPct: x / MAP_MAX_X * 100, yPct: (1 - y / MAP_MAX_Y) * 100 };
}

function frameTimeSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value / 1000 : null;
}

function bindingMap(value: unknown): Map<number, MatchV5ParticipantBinding> {
  if (!Array.isArray(value)) return new Map();
  const bindings = new Map<number, MatchV5ParticipantBinding>();
  for (const candidate of value) {
    if (!isRecord(candidate)
      || typeof candidate.participantId !== 'number' || !Number.isSafeInteger(candidate.participantId)
      || typeof candidate.playerId !== 'string' || !candidate.playerId
      || typeof candidate.teamId !== 'string' || !candidate.teamId
      || (candidate.side !== 'blue' && candidate.side !== 'red')) continue;
    const binding: MatchV5ParticipantBinding = {
      participantId: candidate.participantId,
      playerId: candidate.playerId,
      teamId: candidate.teamId,
      side: candidate.side,
    };
    if (!bindings.has(binding.participantId)) bindings.set(binding.participantId, binding);
  }
  return bindings;
}

/** Converts Riot Match-v5 timeline coordinates only when an explicit participant-to-GRID binding exists. */
export function normalizeMatchV5Timeline(payload: unknown): MatchV5ReplayTimeline | null {
  if (!isRecord(payload)) return null;
  const metadata = isRecord(payload.metadata) ? payload.metadata : {};
  const info = isRecord(payload.info) ? payload.info : {};
  const matchId = typeof metadata.matchId === 'string' ? metadata.matchId : typeof payload.matchId === 'string' ? payload.matchId : '';
  const frames = Array.isArray(info.frames) ? info.frames : [];
  if (!matchId.trim() || frames.length === 0) return null;
  const bindings = bindingMap(payload.participantBindings ?? payload.bindings);
  const positions: MatchV5PlayerPosition[] = [];
  const eventPositions: MatchV5EventPosition[] = [];

  for (const frameValue of frames) {
    if (!isRecord(frameValue)) continue;
    const frameSeconds = frameTimeSeconds(frameValue.timestamp);
    if (frameSeconds === null) continue;
    const participantFrames = isRecord(frameValue.participantFrames) ? frameValue.participantFrames : {};
    for (const [participantKey, participantValue] of Object.entries(participantFrames)) {
      if (!isRecord(participantValue)) continue;
      const participantId = Number(participantValue.participantId ?? participantKey);
      const binding = bindings.get(participantId);
      const point = normalizedPoint(participantValue.position);
      if (!binding || !point) continue;
      positions.push({ ...binding, ...point, gameSeconds: frameSeconds, source: 'match-v5' });
    }

    for (const eventValue of Array.isArray(frameValue.events) ? frameValue.events : []) {
      if (!isRecord(eventValue)) continue;
      const eventSeconds = frameTimeSeconds(eventValue.timestamp) ?? frameSeconds;
      const point = normalizedPoint(eventValue.position);
      if (!point) continue;
      eventPositions.push({
        gameSeconds: eventSeconds,
        type: typeof eventValue.type === 'string' ? eventValue.type : 'MATCH_V5_EVENT',
        xPct: point.xPct,
        yPct: point.yPct,
      });
    }
  }

  if (positions.length === 0 && eventPositions.length === 0) return null;
  return {
    matchId: matchId.trim(),
    positions: positions.sort((left, right) => left.gameSeconds - right.gameSeconds || left.participantId - right.participantId),
    eventPositions: eventPositions.sort((left, right) => left.gameSeconds - right.gameSeconds),
  };
}

export function isMatchV5ReplayTimeline(value: unknown): value is MatchV5ReplayTimeline {
  return isRecord(value)
    && typeof value.matchId === 'string' && value.matchId.length > 0
    && Array.isArray(value.positions) && value.positions.every((position) => isRecord(position)
      && Number.isSafeInteger(position.participantId)
      && typeof position.playerId === 'string' && typeof position.teamId === 'string'
      && (position.side === 'blue' || position.side === 'red')
      && typeof position.gameSeconds === 'number' && Number.isFinite(position.gameSeconds) && position.gameSeconds >= 0
      && typeof position.x === 'number' && position.x >= 0 && position.x <= MAP_MAX_X
      && typeof position.y === 'number' && position.y >= 0 && position.y <= MAP_MAX_Y
      && typeof position.xPct === 'number' && position.xPct >= 0 && position.xPct <= 100
      && typeof position.yPct === 'number' && position.yPct >= 0 && position.yPct <= 100
      && Math.abs(position.xPct - position.x / MAP_MAX_X * 100) < 1e-6
      && Math.abs(position.yPct - (1 - position.y / MAP_MAX_Y) * 100) < 1e-6
      && position.source === 'match-v5')
    && Array.isArray(value.eventPositions) && value.eventPositions.every((event) => isRecord(event)
      && typeof event.gameSeconds === 'number' && Number.isFinite(event.gameSeconds) && event.gameSeconds >= 0
      && typeof event.type === 'string'
      && typeof event.xPct === 'number' && event.xPct >= 0 && event.xPct <= 100
      && typeof event.yPct === 'number' && event.yPct >= 0 && event.yPct <= 100);
}

export function getObservedMapPosition(
  timeline: MatchV5ReplayTimeline | null | undefined,
  teamId: string,
  playerId: string,
  requestedSeconds: number,
  side?: MapSide,
): MatchV5PlayerPosition | null {
  if (!timeline || !Number.isFinite(requestedSeconds) || requestedSeconds < 0) return null;
  let latest: MatchV5PlayerPosition | undefined;
  for (const position of timeline.positions) {
    if (position.teamId !== teamId || position.playerId !== playerId || (side && position.side !== side) || position.gameSeconds > requestedSeconds) continue;
    if (!latest || position.gameSeconds >= latest.gameSeconds) latest = position;
  }
  return latest ?? null;
}