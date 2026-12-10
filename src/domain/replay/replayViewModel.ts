import type { ReplayBuilder, GameSnapshot } from './ReplayBuilder.ts';
import type { ReplayLogEvent } from './ReplayBundle.ts';

export const REPLAY_MILESTONES = [10, 15, 20, 25, 30].map((minute) => minute * 60);

export interface ReplayObservation {
  requestedSeconds: number;
  observedSeconds: number;
  ageSeconds: number;
  snapshot: GameSnapshot;
}

export interface ReplayChartPoint {
  seconds: number;
  blueNetWorth: number | null;
  redNetWorth: number | null;
}

export interface PlayerNetWorthPoint {
  seconds: number;
  netWorth: number;
}

export function formatReplayClock(seconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(safeSeconds / 60)}:${String(safeSeconds % 60).padStart(2, '0')}`;
}

export function parseReplayClock(value: string): number | null {
  const match = /^(\d+):([0-5]\d)$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function getReplayObservation(replay: ReplayBuilder, gameId: string, requestedSeconds: number): ReplayObservation | null {
  if (!Number.isFinite(requestedSeconds) || requestedSeconds < 0) return null;
  const snapshot = replay.atSeconds(gameId, requestedSeconds);
  if (!snapshot) return null;
  const ageSeconds = Math.max(0, snapshot.stateAgeSeconds);
  return {
    requestedSeconds,
    observedSeconds: Math.max(0, requestedSeconds - ageSeconds),
    ageSeconds,
    snapshot,
  };
}

function pointAt(replay: ReplayBuilder, gameId: string, seconds: number): ReplayChartPoint | null {
  const snapshot = replay.atSeconds(gameId, seconds);
  if (!snapshot || snapshot.stateAgeSeconds !== 0) return null;
  const blue = snapshot.teams.find((team) => team.side === 'blue');
  const red = snapshot.teams.find((team) => team.side === 'red');
  return { seconds, blueNetWorth: blue?.netWorth ?? null, redNetWorth: red?.netWorth ?? null };
}

export function getObservedNetWorthPoints(replay: ReplayBuilder, gameId: string, maxPoints = 180): ReplayChartPoint[] {
  const times = replay.observationTimes(gameId);
  if (times.length === 0 || !Number.isSafeInteger(maxPoints) || maxPoints < 2) return [];
  const stride = Math.max(1, Math.ceil(times.length / maxPoints));
  const sampled = times.filter((_, index) => index % stride === 0);
  if (sampled[sampled.length - 1] !== times[times.length - 1]) sampled.push(times[times.length - 1]!);
  return sampled.flatMap((seconds) => {
    const point = pointAt(replay, gameId, seconds);
    return point ? [point] : [];
  });
}

export function getObservedPlayerNetWorthPoints(replay: ReplayBuilder, gameId: string, playerId: string, maxPoints = 180, teamId?: string, side?: 'blue' | 'red'): PlayerNetWorthPoint[] {
  const times = replay.observationTimes(gameId);
  if (times.length === 0 || !Number.isSafeInteger(maxPoints) || maxPoints < 2) return [];
  const stride = Math.max(1, Math.ceil(times.length / maxPoints));
  const sampled = times.filter((_, index) => index % stride === 0);
  if (sampled[sampled.length - 1] !== times[times.length - 1]) sampled.push(times[times.length - 1]!);
  return sampled.flatMap((seconds) => {
    const snapshot = replay.atSeconds(gameId, seconds);
    const teams = snapshot?.teams.filter((team) => (!teamId || team.teamId === teamId) && (!side || team.side === side));
    const player = teams?.flatMap((team) => team.players).find((candidate) => candidate.playerId === playerId);
    return snapshot?.stateAgeSeconds === 0 && player?.netWorth !== null && player?.netWorth !== undefined
      ? [{ seconds, netWorth: player.netWorth }]
      : [];
  });
}

export function getAvailableMilestones(durationSeconds: number | null): number[] {
  if (durationSeconds === null || !Number.isFinite(durationSeconds) || durationSeconds < 0) return [];
  return [...REPLAY_MILESTONES.filter((seconds) => seconds <= durationSeconds), durationSeconds]
    .filter((seconds, index, values) => values.indexOf(seconds) === index);
}

export function categoryEvents(events: ReplayLogEvent[], category: ReplayLogEvent['category'] | 'all'): ReplayLogEvent[] {
  return category === 'all' ? events : events.filter((event) => event.category === category);
}

export function seekToReplayEvent(event: ReplayLogEvent): number {
  return Math.max(0, event.gameSeconds);
}

export function formatNetWorth(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? 'Not recorded'
    : `${(value / 1000).toFixed(1)}k`;
}