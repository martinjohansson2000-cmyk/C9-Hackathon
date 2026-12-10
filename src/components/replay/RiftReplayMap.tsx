import { getChampionIconUrlForVersion, handleChampionIconError, getDataDragonVersion } from '../../services/ChampionService.ts';
import type { Champion } from '../../types/Champion.ts';
import type { TeamSide } from '../../types/Draft.ts';
import type { ReplayLogEvent } from '../../domain/replay/ReplayBundle.ts';
import type { GridPlayerPositionObservation, StructureSnapshot } from '../../domain/replay/ReplayBuilder.ts';
import { getPlayerMapTrack, getStructureMapPosition, isPlayerMarkedDead } from '../../domain/replay/replayMap.ts';
import { dataDragonVersionForPatch } from '../../domain/replay/itemIconCatalog.ts';
import type { MatchV5ReplayTimeline } from '../../domain/replay/matchV5Timeline.ts';

export interface ReplayMapPlayer {
  playerId: string;
  playerKey: string;
  name?: string;
  role?: string | null;
  champion?: Champion;
  side: TeamSide;
  teamId: string;
}

interface RiftReplayMapProps {
  players: ReplayMapPlayer[];
  structures: StructureSnapshot[];
  structuresObserved: boolean;
  events: ReplayLogEvent[];
  matchV5Timeline?: MatchV5ReplayTimeline | null;
  gridPositionObservations?: readonly GridPlayerPositionObservation[];
  patch?: string;
  gameSeconds: number;
  selectedPlayerKey: string | null;
  onSelectPlayer: (playerKey: string) => void;
}

function MapFallback() {
  return (
    <svg className="replay-map-art replay-map-fallback" viewBox="0 0 100 100" aria-hidden="true">
      <path className="rift-map-base" d="M8 8H92V92H8z" />
      <path className="rift-river" d="M13 57 27 51 35 44 43 40 52 33 60 29 70 23 84 17 89 21 80 32 68 39 61 47 53 53 45 60 38 68 30 75 18 86 13 81 20 69 25 61z" />
      <path className="rift-lane" d="M13 87 87 13M13 13 87 87M9 50 91 50" />
      <path className="rift-jungle" d="M26 26 40 21 47 29 41 38 28 40zM61 60 72 56 79 65 73 77 61 74zM57 25 67 18 76 25 71 36 61 37zM24 62 35 57 42 65 36 77 25 75z" />
      <circle className="rift-base-blue" cx="12" cy="88" r="5" />
      <circle className="rift-base-red" cx="88" cy="12" r="5" />
      <circle className="rift-objective-reference" cx="72" cy="72" r="3" />
      <circle className="rift-objective-reference" cx="28" cy="28" r="3" />
    </svg>
  );
}

function objectivePoint(event: ReplayLogEvent): { x: number; y: number; label: string } | null {
  const kind = `${event.type} ${event.category}`.toLowerCase();
  if (kind.includes('dragon')) return { x: 72, y: 72, label: 'Dragon pit reference' };
  if (kind.includes('baron')) return { x: 28, y: 28, label: 'Baron pit reference' };
  if (kind.includes('herald')) return { x: 28, y: 43, label: 'Herald pit reference' };
  return null;
}

function structureName(structure: StructureSnapshot): string {
  return structure.id.split('-').slice(1).join(' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function RiftReplayMap({ players, structures, structuresObserved, events, matchV5Timeline, gridPositionObservations = [], patch, gameSeconds, selectedPlayerKey, onSelectPlayer }: RiftReplayMapProps) {
  const version = dataDragonVersionForPatch(patch, getDataDragonVersion());
  const mapUrl = `https://ddragon.leagueoflegends.com/cdn/${version}/img/map/map11.png`;
  const pastObjectives = events.filter((event) => event.category === 'objective' && event.gameSeconds <= gameSeconds)
    .flatMap((event) => {
      const position = objectivePoint(event);
      return position ? [{ event, position }] : [];
    }).slice(-4);
  const recentObjectives = pastObjectives.filter(({ event }) => gameSeconds - event.gameSeconds <= 150);
  const recentObjective = recentObjectives[recentObjectives.length - 1];
  const playerTracks = players.map((player) => {
    const enemySide = player.side === 'blue' ? 'red' : 'blue';
    const destroyedEnemyStructures = structures.filter((structure) => structure.destroyed === true
      && structure.id.toLowerCase().startsWith(`${enemySide}-`)).length;
    const isDead = isPlayerMarkedDead(events, player, players, gameSeconds);
    const track = getPlayerMapTrack(matchV5Timeline, player, gameSeconds, 6, {
      isDead,
      objectiveFocus: recentObjective?.position,
      destroyedEnemyStructures,
    }, gridPositionObservations);
    return { player, track, isDead };
  });
  const observedPlayerCount = new Set(playerTracks.filter(({ track }) => track.markerSource === 'observed').map(({ player }) => player.playerKey)).size;
  const observedGridCount = playerTracks.filter(({ track }) => track.coordinateSource === 'grid').length;
  const observedMatchV5Count = playerTracks.filter(({ track }) => track.coordinateSource === 'match-v5').length;
  const estimatedPlayerCount = playerTracks.length - observedPlayerCount;
  return (
    <div className="replay-map-canvas" role="group" aria-label="Summoner’s Rift minimap with observed GRID or Match-v5 positions where available, estimated positions otherwise, and recorded structure states">
      <MapFallback />
      <img className="replay-map-image" src={mapUrl} alt="" aria-hidden="true" onError={(event) => { event.currentTarget.style.display = 'none'; }} />
      {structuresObserved && structures.map((structure) => {
        const point = getStructureMapPosition(structure.id);
        if (!point) return null;
        const side = structure.id.startsWith('blue-') ? 'blue' : 'red';
        const state = structure.destroyed === true ? 'destroyed' : structure.destroyed === false ? 'standing' : 'unknown';
        return <span
          key={structure.id}
          className={`replay-map-structure structure-${side} structure-${state} structure-${structure.type || 'unknown'}`}
          style={{ left: `${point.x}%`, top: `${point.y}%` }}
          title={`${structureName(structure)} · ${structure.destroyed === true ? 'destroyed in observed state' : structure.destroyed === false ? 'standing in observed state' : 'state not recorded'}`}
          aria-label={`${structureName(structure)} ${structure.destroyed === true ? 'destroyed' : structure.destroyed === false ? 'standing' : 'state not recorded'}`}
        >{structure.destroyed === true ? '×' : structure.type === 'nexus' ? '◆' : structure.type === 'inhibitor' ? '□' : '•'}</span>;
      })}
      {pastObjectives.map(({ event, position }) => <span
        className="replay-map-objective-event"
        key={event.id}
        style={{ left: `${position.x}%`, top: `${position.y}%` }}
        title={`${event.type} recorded at ${Math.floor(event.gameSeconds / 60)}:${String(Math.floor(event.gameSeconds % 60)).padStart(2, '0')} · ${position.label}`}
        aria-label={`${event.type} event recorded; objective pit reference marker`}
      >◇</span>)}
      <svg className="replay-map-trails" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {playerTracks.filter(({ track }) => track.points.length > 1).map(({ player, track }) => <g key={player.playerKey} className={`replay-map-trail-group replay-map-trail-${player.side} is-${track.source}`}>
          <polyline points={track.points.map(({ x, y }) => `${x},${y}`).join(' ')} />
          {track.points.slice(0, -1).map((point, index) => <circle key={`${player.playerKey}:${index}`} cx={point.x} cy={point.y} r="0.8" />)}
        </g>)}
      </svg>
      {matchV5Timeline?.eventPositions.filter((point) => point.gameSeconds <= gameSeconds).slice(-8).map((point, index) => <span
        key={`match-v5-event:${point.gameSeconds}:${point.type}:${index}`}
        className="replay-map-observed-event"
        style={{ left: `${point.xPct}%`, top: `${point.yPct}%` }}
        title={`${point.type} · Match-v5 event position · ${Math.floor(point.gameSeconds / 60)}:${String(Math.floor(point.gameSeconds % 60)).padStart(2, '0')}`}
        aria-label={`${point.type} recorded Match-v5 event position`}
      >·</span>)}
      {playerTracks.map(({ player, track, isDead }) => {
        const position = track.marker;
        const selected = player.playerKey === selectedPlayerKey;
        const markerSource = track.markerSource === 'observed'
          ? track.coordinateSource === 'grid' ? 'Observed GRID coordinate' : 'Observed Match-v5 coordinate'
          : 'Estimated GRID role-and-clock coordinate';
        const trailSource = `${track.source} trail`;
        const label = `${player.name || player.champion?.name || 'Player'} · ${player.champion?.name || 'Champion unavailable'} · ${player.role || 'Role not recorded'} · ${track.area} · ${markerSource} · ${trailSource}`;
        return <button
          type="button"
          key={player.playerKey}
          className={`replay-map-player replay-map-player-${player.side}${selected ? ' is-selected' : ''}${isDead && track.markerSource === 'estimated' ? ' is-dead-estimate' : ''}`}
          style={{ left: `${position.x}%`, top: `${position.y}%` }}
          title={label}
          aria-label={label}
          aria-pressed={selected}
          onClick={() => onSelectPlayer(player.playerKey)}
        >
          {player.champion
            ? <img src={getChampionIconUrlForVersion(player.champion, version)} alt="" onError={(event) => handleChampionIconError(event, player.champion!)} />
            : <span aria-hidden="true">{(player.name || '?').slice(0, 1)}</span>}
        </button>;
      })}
      {!structuresObserved && <span className="replay-map-structure-note">STRUCTURES NOT OBSERVED</span>}
      <span className="replay-map-estimate-note">{observedPlayerCount ? `GRID ${observedGridCount} · MATCH-V5 ${observedMatchV5Count} · ESTIMATED ${estimatedPlayerCount}` : 'ESTIMATED · NOT COORDINATE TELEMETRY'}</span>
      {pastObjectives.length > 0 && <span className="replay-map-objective-note">◇ Recorded objective event · pit location is reference</span>}
    </div>
  );
}