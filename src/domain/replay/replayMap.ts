import type { MatchV5ReplayTimeline } from './matchV5Timeline.ts';
import type { ReplayLogEvent } from './ReplayBundle.ts';
import type { GridPlayerPositionObservation } from './ReplayBuilder.ts';

export interface MapPoint {
  x: number;
  y: number;
}

export interface EstimatedPlayerPosition extends MapPoint {
  area: string;
  estimated: true;
}

export interface ReplayPlayerMapTrack {
  points: MapPoint[];
  source: 'observed' | 'estimated' | 'mixed';
  markerSource: 'observed' | 'estimated';
  coordinateSource: 'grid' | 'match-v5' | 'estimated';
  marker: MapPoint;
  area: string;
}

export interface EstimatedPositionContext {
  isDead?: boolean;
  objectiveFocus?: MapPoint;
  destroyedEnemyStructures?: number;
}

export interface ReplayMapPlayerIdentity {
  playerId: string;
  teamId: string;
  side: Side;
}

const MAP_MAX_X = 14_870;
const MAP_MAX_Y = 14_980;

type Side = 'blue' | 'red';
type Lane = 'top' | 'mid' | 'bot';
type Role = 'Top' | 'Jungle' | 'Mid' | 'Bot' | 'Support' | 'Unknown';

const TOWER_POINTS: Record<Side, Record<Lane, MapPoint[]>> = {
  blue: {
    top: [{ x: 15, y: 55 }, { x: 28, y: 42 }, { x: 41, y: 29 }],
    mid: [{ x: 28, y: 72 }, { x: 39, y: 61 }, { x: 50, y: 50 }],
    bot: [{ x: 45, y: 85 }, { x: 58, y: 72 }, { x: 71, y: 59 }],
  },
  red: {
    top: [{ x: 85, y: 45 }, { x: 72, y: 58 }, { x: 59, y: 71 }],
    mid: [{ x: 72, y: 28 }, { x: 61, y: 39 }, { x: 50, y: 50 }],
    bot: [{ x: 55, y: 15 }, { x: 42, y: 28 }, { x: 29, y: 41 }],
  },
};

const INHIBITOR_POINTS: Record<Side, Record<Lane, MapPoint>> = {
  blue: { top: { x: 67, y: 14 }, mid: { x: 16, y: 84 }, bot: { x: 86, y: 65 } },
  red: { top: { x: 33, y: 86 }, mid: { x: 84, y: 16 }, bot: { x: 14, y: 35 } },
};

const PLAYER_ROUTES: Record<Role, Record<Side, MapPoint[]>> = {
  Top: {
    blue: [{ x: 8, y: 92 }, { x: 12, y: 70 }, { x: 15, y: 55 }, { x: 27, y: 42 }, { x: 41, y: 29 }],
    red: [{ x: 92, y: 8 }, { x: 88, y: 30 }, { x: 85, y: 45 }, { x: 73, y: 58 }, { x: 59, y: 71 }],
  },
  Mid: {
    blue: [{ x: 8, y: 92 }, { x: 25, y: 75 }, { x: 40, y: 60 }, { x: 50, y: 50 }, { x: 68, y: 32 }],
    red: [{ x: 92, y: 8 }, { x: 75, y: 25 }, { x: 60, y: 40 }, { x: 50, y: 50 }, { x: 32, y: 68 }],
  },
  Bot: {
    blue: [{ x: 8, y: 92 }, { x: 30, y: 88 }, { x: 48, y: 84 }, { x: 64, y: 74 }, { x: 71, y: 59 }],
    red: [{ x: 92, y: 8 }, { x: 70, y: 12 }, { x: 52, y: 16 }, { x: 36, y: 26 }, { x: 29, y: 41 }],
  },
  Support: {
    blue: [{ x: 8, y: 92 }, { x: 24, y: 88 }, { x: 42, y: 84 }, { x: 56, y: 74 }, { x: 64, y: 60 }],
    red: [{ x: 92, y: 8 }, { x: 76, y: 12 }, { x: 58, y: 16 }, { x: 44, y: 26 }, { x: 36, y: 40 }],
  },
  Jungle: {
    blue: [{ x: 8, y: 92 }, { x: 23, y: 70 }, { x: 34, y: 62 }, { x: 47, y: 52 }, { x: 58, y: 40 }],
    red: [{ x: 92, y: 8 }, { x: 77, y: 30 }, { x: 66, y: 38 }, { x: 53, y: 48 }, { x: 42, y: 60 }],
  },
  Unknown: {
    blue: [{ x: 8, y: 92 }, { x: 20, y: 78 }, { x: 34, y: 66 }, { x: 46, y: 54 }, { x: 50, y: 50 }],
    red: [{ x: 92, y: 8 }, { x: 80, y: 22 }, { x: 66, y: 34 }, { x: 54, y: 46 }, { x: 50, y: 50 }],
  },
};

export function getStructureMapPosition(structureId: string): MapPoint | null {
  const parts = structureId.toLowerCase().split('-');
  const side = parts[0];
  if (side !== 'blue' && side !== 'red') return null;
  if (parts.includes('nexus')) return side === 'blue' ? { x: 10, y: 90 } : { x: 90, y: 10 };

  const lane = parts.find((part): part is Lane => part === 'top' || part === 'mid' || part === 'bot');
  if (!lane) return null;
  if (parts.includes('inhibitor')) return INHIBITOR_POINTS[side][lane];
  if (!parts.includes('turret') && !parts.includes('tower')) return null;

  const ordinal = Number(parts[parts.length - 1]);
  const points = TOWER_POINTS[side][lane];
  return points[Math.max(0, Math.min(points.length - 1, (Number.isInteger(ordinal) ? ordinal : 2) - 1))] ?? null;
}

function normalizedRole(role: string): Role | null {
  const value = role.trim().toLowerCase();
  if (value === 'top' || value === 'top lane') return 'Top';
  if (value === 'jungle' || value === 'jg') return 'Jungle';
  if (value === 'mid' || value === 'middle' || value === 'mid lane') return 'Mid';
  if (value === 'bot' || value === 'bottom' || value === 'adc' || value === 'carry' || value === 'bottom lane') return 'Bot';
  if (value === 'support' || value === 'sup') return 'Support';
  return null;
}

function interpolateRoute(route: MapPoint[], progress: number): MapPoint {
  const lengths = route.slice(1).map((point, index) => {
    const previous = route[index]!;
    return Math.hypot(point.x - previous.x, point.y - previous.y);
  });
  const totalLength = lengths.reduce((sum, length) => sum + length, 0);
  let distance = totalLength * progress;
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index]!;
    if (distance <= length || index === lengths.length - 1) {
      const start = route[index]!;
      const end = route[index + 1]!;
      const segmentProgress = length === 0 ? 0 : Math.min(1, distance / length);
      return {
        x: start.x + (end.x - start.x) * segmentProgress,
        y: start.y + (end.y - start.y) * segmentProgress,
      };
    }
    distance -= length;
  }
  return route[route.length - 1]!;
}

function playerOffset(seed: string): MapPoint {
  let hash = 0;
  for (const character of seed) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return { x: ((hash & 3) - 1.5) * 0.55, y: (((hash >>> 2) & 3) - 1.5) * 0.55 };
}

export function estimatePlayerPosition(side: Side, roleLabel: string, gameSeconds: number, playerId = '', context: EstimatedPositionContext = {}): EstimatedPlayerPosition {
  const role = normalizedRole(roleLabel) ?? 'Unknown';
  const offset = playerOffset(playerId);
  if (context.isDead) {
    const base = side === 'blue' ? { x: 8, y: 92 } : { x: 92, y: 8 };
    return { x: base.x + offset.x, y: base.y + offset.y, area: 'Death event recorded · estimated at base', estimated: true };
  }
  if (gameSeconds < 0) {
    return { ...(side === 'blue' ? { x: 8, y: 92 } : { x: 92, y: 8 }), area: `${side === 'blue' ? 'Blue' : 'Red'} base`, estimated: true };
  }

  const structureAdvance = Math.min(0.12, Math.max(0, context.destroyedEnemyStructures ?? 0) * 0.015);
  const progress = Math.max(0, Math.min(1, (gameSeconds / (30 * 60)) + structureAdvance));
  let point = interpolateRoute(PLAYER_ROUTES[role][side], progress);
  if (context.objectiveFocus && ['Jungle', 'Support', 'Unknown'].includes(role)) {
    const attraction = 0.12;
    point = {
      x: point.x * (1 - attraction) + context.objectiveFocus.x * attraction,
      y: point.y * (1 - attraction) + context.objectiveFocus.y * attraction,
    };
  }
  return {
    x: Math.max(2, Math.min(98, point.x + offset.x)),
    y: Math.max(2, Math.min(98, point.y + offset.y)),
    area: context.objectiveFocus && ['Jungle', 'Support', 'Unknown'].includes(role) ? 'Objective-side route estimate'
      : role === 'Jungle' ? 'Jungle / river route'
        : role === 'Unknown' ? `${side === 'blue' ? 'Blue' : 'Red'} side route · role not recorded`
          : `${role === 'Bot' ? 'Bottom' : role} lane route`,
    estimated: true,
  };
}

export function getEstimatedPlayerTrail(
  side: Side,
  roleLabel: string,
  gameSeconds: number,
  playerId = '',
  pointCount = 6,
  secondsBetweenPoints = 30,
  context: EstimatedPositionContext = {},
): EstimatedPlayerPosition[] {
  if (!Number.isSafeInteger(pointCount) || pointCount < 1 || pointCount > 20
    || !Number.isFinite(secondsBetweenPoints) || secondsBetweenPoints <= 0) return [];
  const end = Math.max(0, gameSeconds);
  const start = Math.max(0, end - (pointCount - 1) * secondsBetweenPoints);
  return Array.from({ length: pointCount }, (_, index) => {
    const seconds = pointCount === 1 ? end : start + (end - start) * index / (pointCount - 1);
    return estimatePlayerPosition(side, roleLabel, seconds, playerId, context);
  });
}

export function getPlayerMapTrack(
  timeline: MatchV5ReplayTimeline | null | undefined,
  player: { playerId: string; teamId: string; side: Side; role?: string | null },
  gameSeconds: number,
  pointCount = 6,
  context: EstimatedPositionContext = {},
  gridPositions: readonly GridPlayerPositionObservation[] = [],
): ReplayPlayerMapTrack {
  const observedGrid = gridPositions
    .filter((position) => position.playerId === player.playerId && position.teamId === player.teamId
      && position.side === player.side && position.gameSeconds <= gameSeconds
      && Number.isFinite(position.x) && Number.isFinite(position.y))
    .slice(-Math.max(1, pointCount));
  const observedMatchV5 = timeline?.positions
    .filter((position) => position.playerId === player.playerId && position.teamId === player.teamId
      && position.side === player.side && position.gameSeconds <= gameSeconds)
    .slice(-Math.max(1, pointCount));
  const useGridCoordinates = observedGrid.length > 0;
  const observed = useGridCoordinates ? observedGrid : observedMatchV5 ?? [];
  const coordinateSource: ReplayPlayerMapTrack['coordinateSource'] = useGridCoordinates ? 'grid' : observedMatchV5?.length ? 'match-v5' : 'estimated';
  const observedPoints: MapPoint[] = useGridCoordinates
    ? observedGrid.map((position) => ({
      x: Math.max(0, Math.min(100, position.x / MAP_MAX_X * 100)),
      y: Math.max(0, Math.min(100, (1 - position.y / MAP_MAX_Y) * 100)),
    }))
    : (observedMatchV5 ?? []).map(({ xPct, yPct }) => ({ x: xPct, y: yPct }));
  if (observed.length > 1) {
    const marker = observedPoints[observedPoints.length - 1]!;
    return {
      points: observedPoints,
      source: 'observed',
      markerSource: 'observed',
      coordinateSource,
      marker,
      area: coordinateSource === 'grid' ? 'Observed GRID player positions' : 'Observed Match-v5 participant frames',
    };
  }
  const estimated = getEstimatedPlayerTrail(player.side, player.role ?? '', gameSeconds, player.playerId, pointCount, 30, context);
  const lastEstimated = estimated[estimated.length - 1];
  const lastObserved = observedPoints[observedPoints.length - 1];
  const marker = lastObserved ?? (lastEstimated ? { x: lastEstimated.x, y: lastEstimated.y } : { x: player.side === 'blue' ? 8 : 92, y: player.side === 'blue' ? 92 : 8 });
  return {
    points: estimated.map(({ x, y }) => ({ x, y })),
    source: lastObserved ? 'mixed' : 'estimated',
    markerSource: lastObserved ? 'observed' : 'estimated',
    coordinateSource: lastObserved ? coordinateSource : 'estimated',
    marker,
    area: lastObserved ? coordinateSource === 'grid' ? 'Observed GRID player position' : 'Observed Match-v5 participant position'
      : lastEstimated?.area ?? 'Estimated position unavailable',
  };
}

export function isPlayerMarkedDead(
  events: readonly ReplayLogEvent[],
  player: ReplayMapPlayerIdentity,
  roster: readonly ReplayMapPlayerIdentity[],
  requestedSeconds: number,
): boolean {
  if (!Number.isFinite(requestedSeconds) || requestedSeconds < 0) return false;
  const samePlayer = (playerId: string | undefined, teamId: string | undefined, side: Side | undefined) => {
    if (playerId !== player.playerId) return false;
    if (teamId && teamId !== player.teamId) return false;
    if (side && side !== player.side) return false;
    return Boolean(teamId || side) || roster.filter((candidate) => candidate.playerId === playerId).length === 1;
  };
  let latestEvent: ReplayLogEvent | undefined;
  let isDead = false;
  for (const event of events) {
    if (event.gameSeconds > requestedSeconds) continue;
    const isDeath = event.category === 'kill' && samePlayer(event.targetId, event.targetTeamId, event.targetSide);
    const isRespawn = event.category === 'respawn' && samePlayer(event.actorId, event.actorTeamId, event.actorSide);
    if ((isDeath || isRespawn) && (!latestEvent || event.gameSeconds >= latestEvent.gameSeconds)) {
      latestEvent = event;
      isDead = isDeath;
    }
  }
  return isDead;
}