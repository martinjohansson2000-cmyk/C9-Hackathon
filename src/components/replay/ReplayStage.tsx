import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { getChampionIconUrlForVersion, getDataDragonVersion, handleChampionIconError } from '../../services/ChampionService.ts';
import type { DraftMacroGame } from '../../services/DraftTacticalAnalysis.ts';
import type { SelectedTeam, TeamSide } from '../../types/Draft.ts';
import type { Champion } from '../../types/Champion.ts';
import type { GridDraftLineup, GridGame } from '../../types/MatchData.ts';
import type { ReplayBuilder, GameSnapshot, TeamSnapshot } from '../../domain/replay/ReplayBuilder.ts';
import { getPlayerMapTrack } from '../../domain/replay/replayMap.ts';
import type { GameReplayBundle, ReplayLogEvent } from '../../domain/replay/ReplayBundle.ts';
import { categoryEvents, formatNetWorth, formatReplayClock, getAvailableMilestones, getObservedNetWorthPoints, getReplayObservation, seekToReplayEvent } from '../../domain/replay/replayViewModel.ts';
import { getSummonerSpellIconUrl, resolveReplayChampion } from '../../domain/replay/replayPresentation.ts';
import { dataDragonVersionForPatch, getItemNumericId, loadItemIconCatalog, type ItemIconCatalog } from '../../domain/replay/itemIconCatalog.ts';
import { layoutActiveInventory, type ItemSnapshot, type SummonerSpellSnapshot } from '../../domain/replay/InventoryTracker.ts';
import { resolveExplicitPlayerRoles } from '../../services/MatchDataPresentation.ts';
import { formatPatchLabel } from '../../core/patchMeta.ts';
import { ReplayItemIcon } from './ReplayItemIcon.tsx';
import { RiftReplayMap, type ReplayMapPlayer } from './RiftReplayMap.tsx';
import './ReplayStage.css';

interface ReplayData {
  replay: ReplayBuilder;
  events: ReplayLogEvent[];
  source?: GameReplayBundle['source'];
  sources?: GameReplayBundle['sources'];
  matchV5Timeline?: GameReplayBundle['matchV5Timeline'];
}

interface ReplayStageProps {
  game: GridGame;
  teams: { blue: SelectedTeam; red: SelectedTeam };
  lineup: GridDraftLineup;
  championById: Map<number, Champion>;
  replayData: ReplayData | null;
  replayLoading: boolean;
  replayError?: string;
  onRetryReplay: () => void;
  macroGame?: DraftMacroGame;
}

interface DisplayPlayer {
  playerId: string;
  playerKey: string;
  teamId: string;
  side: TeamSide;
  name?: string;
  role?: string | null;
  roles?: string[];
  roleSource?: 'explicit' | 'profile' | 'manual' | 'unassigned';
  profileRoles?: string[];
  manualRoles?: string[];
  roleCandidates?: string[];
  champion?: Champion;
  observed?: GameSnapshot['teams'][number]['players'][number];
}

type EventFilter = ReplayLogEvent['category'] | 'all';

function sideSnapshot(snapshot: GameSnapshot | null, side: TeamSide, team: SelectedTeam): TeamSnapshot | undefined {
  return snapshot?.teams.find((candidate) => candidate.teamId === team.teamId && candidate.side === side)
    ?? snapshot?.teams.find((candidate) => candidate.side === side)
    ?? snapshot?.teams.find((candidate) => candidate.teamId === team.teamId);
}

/**
 * Drops non-starter entities from >5-player snapshots: champion-less extras
 * when five championed players remain, or the inactive entities when
 * explicit participationStatus cleanly leaves five actives without marking
 * any championed player inactive (mirrors classifyLineupCompleteness).
 * A championed player is never demoted by status alone.
 */
function filterExtraEntities<T>(
  players: readonly T[],
  isChampioned: (player: T) => boolean,
  statusOf: (player: T) => string | undefined,
): T[] {
  if (players.length <= 5) return [...players];
  const championed = players.filter(isChampioned);
  if (championed.length === 5) return championed;
  const known = (player: T) => statusOf(player) === 'active' || statusOf(player) === 'inactive';
  if (players.every(known)) {
    const actives = players.filter((player) => statusOf(player) === 'active');
    const inactiveChampioned = championed.some((player) => statusOf(player) === 'inactive');
    if (actives.length === 5 && !inactiveChampioned) return actives;
  }
  if (championed.length > 5) {
    const actives = championed.filter((player) => statusOf(player) === 'active');
    if (championed.every(known) && actives.length === 5) return actives;
    return championed;
  }
  return [...players];
}

function displayPlayers(side: TeamSide, team: SelectedTeam, lineup: GridDraftLineup, snapshotTeam: TeamSnapshot | undefined, championById: Map<number, Champion>): DisplayPlayer[] {
  const observedPlayers = snapshotTeam?.players ?? [];
  const lineupByPlayerId = new Map(lineup[side].map((pick) => [pick.playerId, pick]));
  const observedByPlayerId = new Map(observedPlayers.map((player) => [player.playerId, player]));
  const playerIds = [...new Set([...lineupByPlayerId.keys(), ...observedByPlayerId.keys()])];
  const resolvedPlayers = resolveExplicitPlayerRoles(playerIds.map((playerId) => {
    const pick = lineupByPlayerId.get(playerId);
    const observed = observedByPlayerId.get(playerId);
    const selectedPlayer = (team.players ?? []).find((player) => player.playerId === playerId);
    const champion = resolveReplayChampion(observed?.championId, observed?.champion, [...championById.values()])
      ?? (pick ? championById.get(pick.championId) : undefined);
    return {
      playerId,
      playerKey: `${side}:${team.teamId}:${playerId}`,
      teamId: team.teamId,
      side,
      name: observed?.name || pick?.playerName || selectedPlayer?.name,
      role: observed?.role || pick?.role || selectedPlayer?.role || null,
      roles: observed?.roles,
      profileRoles: pick?.profileRoles,
      manualRoles: pick?.manualRoles,
      champion,
      observed,
    };
  }));
  return filterExtraEntities(resolvedPlayers, (player) => Boolean(player.champion), (player) => player.observed?.participationStatus);
}

function teamEvents(macroGame: DraftMacroGame | undefined, replayEvents: ReplayLogEvent[]): ReplayLogEvent[] {
  const indexed = (macroGame?.objectives ?? []).map((objective, index): ReplayLogEvent => ({
    id: `indexed:${macroGame?.gameId}:${index}`,
    gameSeconds: objective.atSeconds,
    type: objective.kind,
    category: objective.kind === 'tower' ? 'tower' : 'objective',
    teamId: objective.teamId,
    ...(objective.playerId ? { actorId: objective.playerId } : {}),
  }));
  const unique = new Map<string, ReplayLogEvent>();
  for (const event of [...indexed, ...replayEvents]) {
    const key = `${event.gameSeconds}:${event.type}:${event.teamId ?? ''}:${event.actorId ?? ''}:${event.targetId ?? ''}`;
    if (!unique.has(key)) unique.set(key, event);
  }
  return [...unique.values()].sort((left, right) => left.gameSeconds - right.gameSeconds);
}

type PlayerNameIndex = Map<string, Array<{ teamId: string; side: TeamSide; name: string }>>;

function eventPlayerName(playerId: string | undefined, teamId: string | undefined, side: TeamSide | undefined, playerNames: PlayerNameIndex): string | undefined {
  if (!playerId) return undefined;
  const matches = (playerNames.get(playerId) ?? []).filter((player) => (!teamId || player.teamId === teamId) && (!side || player.side === side));
  return matches.length === 1 ? matches[0]?.name : undefined;
}

function eventMatchesPlayer(event: ReplayLogEvent, player: DisplayPlayer, playerNames: PlayerNameIndex): boolean {
  const matches = [
    { playerId: event.actorId, teamId: event.actorTeamId, side: event.actorSide },
    { playerId: event.targetId, teamId: event.targetTeamId, side: event.targetSide },
  ];
  return matches.some(({ playerId, teamId, side }) => {
    if (playerId !== player.playerId) return false;
    const candidates = (playerNames.get(playerId) ?? []).filter((candidate) => (!teamId || candidate.teamId === teamId)
      && (!side || candidate.side === side));
    return candidates.length === 1 && candidates[0]?.teamId === player.teamId && candidates[0]?.side === player.side;
  });
}

function eventText(event: ReplayLogEvent, playerNames: PlayerNameIndex, teams: { blue: SelectedTeam; red: SelectedTeam }): string {
  const actor = eventPlayerName(event.actorId, event.actorTeamId, event.actorSide, playerNames);
  const target = eventPlayerName(event.targetId, event.targetTeamId, event.targetSide, playerNames);
  const teamName = event.teamSide === 'blue' ? teams.blue.name
    : event.teamSide === 'red' ? teams.red.name
      : event.teamId === teams.blue.teamId && event.teamId !== teams.red.teamId ? teams.blue.name
    : event.teamId === teams.red.teamId && event.teamId !== teams.blue.teamId ? teams.red.name : undefined;
  if (event.category === 'kill') return [actor, 'kill recorded', target ? `· ${target}` : ''].filter(Boolean).join(' ');
  if (event.category === 'objective' || event.category === 'tower') return [teamName, event.type.split('-').join(' ')].filter(Boolean).join(' · ');
  if (event.category === 'ability') return [actor, 'ability use recorded'].filter(Boolean).join(' · ');
  if (event.category === 'level') return [actor, 'level-up event recorded'].filter(Boolean).join(' · ');
  if (event.category === 'respawn') return [actor, 'respawn recorded'].filter(Boolean).join(' · ');
  return event.type.split('-').join(' ');
}

function ReplaySpellIcon({ spell, letter, patch }: { spell: SummonerSpellSnapshot | undefined; letter: 'D' | 'F'; patch: string }) {
  const [failed, setFailed] = useState(false);
  const iconUrl = spell ? getSummonerSpellIconUrl(spell, patch, getDataDragonVersion()) : null;
  useEffect(() => setFailed(false), [iconUrl]);
  const name = spell?.name || (spell ? 'Summoner spell' : 'Not recorded');
  const charges = spell?.charges !== undefined && spell.charges > 1 ? spell.charges : undefined;
  return (
    <span className={`replay-summoner-spell${spell ? '' : ' is-unrecorded'}`} title={`${letter} · ${name}${charges ? ` · ${charges} charges` : ''}`} aria-label={`${letter} summoner spell: ${name}${charges ? `, ${charges} charges` : ''}`}>
      {iconUrl && !failed ? <img src={iconUrl} alt="" onError={() => setFailed(true)} /> : <b>{letter}</b>}
      <small>{letter}</small>
      {charges && <b className="replay-spell-charge">{charges}</b>}
    </span>
  );
}

function InventorySlots({ items, catalog, observed }: { items: ItemSnapshot[]; catalog: ItemIconCatalog; observed: boolean }) {
  const layout = layoutActiveInventory(items, (item) => getItemNumericId(item, catalog));
  return (
    <div className="replay-inventory-layout" aria-label="Six active item slots and dedicated trinket slot">
      <small className="replay-inventory-provenance">{observed ? 'PARTIAL INVENTORY · OBSERVED ITEMS ONLY' : 'INVENTORY NOT OBSERVED · EMPTY SLOTS ARE UNKNOWN'}</small>
      <div className="replay-active-inventory" aria-label="Active items, slots one through six">
        {layout.slots.map((item, index) => <span className="replay-item-slot" key={`slot-${index + 1}`} aria-label={`Item slot ${index + 1}`}>
          <small>{index + 1}</small>
          {item ? <ReplayItemIcon item={item} catalog={catalog} /> : <i aria-hidden="true">—</i>}
        </span>)}
      </div>
      <span className="replay-trinket-slot" aria-label="Trinket slot">
        <small>TRINKET</small>
        {layout.trinket ? <ReplayItemIcon item={layout.trinket} catalog={catalog} /> : <i>—</i>}
      </span>
      {layout.stashed.length > 0 && <div className="replay-stashed-items"><small>STASHED · {layout.stashed.length}</small>{layout.stashed.map((item) => <ReplayItemIcon key={item.id} item={item} catalog={catalog} />)}</div>}
      {layout.overflow.length > 0 && <div className="replay-stashed-items"><small>ADDITIONAL RECORDED ITEMS · {layout.overflow.length}</small>{layout.overflow.map((item) => <ReplayItemIcon key={item.id} item={item} catalog={catalog} />)}</div>}
    </div>
  );
}

function PlayerCard({ player, side, selected, replayAvailable, itemCatalog, patch, onSelect }: {
  player: DisplayPlayer;
  side: TeamSide;
  selected: boolean;
  replayAvailable: boolean;
  itemCatalog: ItemIconCatalog;
  patch?: string;
  onSelect: () => void;
}) {
  const observed = player.observed;
  const kda = observed && (observed.kills !== null || observed.deaths !== null || observed.assists !== null)
    ? `${observed.kills ?? '—'} / ${observed.deaths ?? '—'} / ${observed.assists ?? '—'}`
    : '— / — / —';
  const iconVersion = dataDragonVersionForPatch(patch, getDataDragonVersion());
  const spellBySlot = new Map((observed?.summonerSpells ?? []).flatMap((spell) => spell.slot ? [[spell.slot, spell] as const] : []));
  const unassignedSpells = (observed?.summonerSpells ?? []).filter((spell) => spell.slot === null);
  return (
    <button type="button" className={`replay-player-card replay-player-${side}${selected ? ' is-selected' : ''}`} onClick={onSelect} aria-pressed={selected} aria-label={`${player.name || 'Recorded player'}${player.role ? `, ${player.role}` : ''}. Select player`}>
      <span className="replay-player-portrait">
        {player.champion
          ? <img src={getChampionIconUrlForVersion(player.champion, iconVersion)} alt="" onError={(event) => handleChampionIconError(event, player.champion!)} />
          : <span aria-hidden="true">{(player.name || '?').slice(0, 1)}</span>}
      </span>
      <span className="replay-player-identity"><strong>{player.name || 'Player not recorded'}</strong><small className={player.role ? undefined : 'is-role-unassigned'} data-role-source={player.roleSource ?? (player.role ? 'explicit' : 'unassigned')} title={player.roleSource === 'manual' ? 'Manual role override from curated roster file (not GRID API data)' : player.roleSource === 'profile' ? 'Verified player-profile role from GRID Central Data (not a per-game lane assignment)' : player.role ? 'Explicit role from GRID data' : 'Warning: no explicit role in GRID data (missing-explicit-role)'}>{player.role || '⚠ ROLE UNASSIGNED'}</small></span>
      <span className="replay-player-stats"><span><small>LVL</small>{observed?.level ?? '—'}</span><span><small>K/D/A</small>{kda}</span><span><small>NW</small>{formatNetWorth(observed?.netWorth)}</span><span><small>GOLD</small>{formatNetWorth(observed?.goldEarned)}</span><span><small>CS/JNG</small>{observed?.cs ?? '—'} / {observed?.jungleMinionsKilled ?? '—'}</span></span>
      <span className="replay-inventory-tag">{observed?.inventoryObserved ? 'PARTIAL INVENTORY' : replayAvailable ? 'INVENTORY NOT OBSERVED' : 'REPLAY SNAPSHOT UNAVAILABLE'}</span>
      <InventorySlots items={observed?.inventoryObserved ? observed.items : []} catalog={itemCatalog} observed={Boolean(observed?.inventoryObserved)} />
      <span className="replay-summoner-spells" aria-label="Summoner spells">
        <ReplaySpellIcon spell={spellBySlot.get('D')} letter="D" patch={patch || ''} />
        <ReplaySpellIcon spell={spellBySlot.get('F')} letter="F" patch={patch || ''} />
        {!observed?.summonerSpellsObserved && <small className="replay-spells-unrecorded">Summoner spells not recorded</small>}
        {unassignedSpells.map((spell, index) => <span className="replay-unassigned-spell" key={`${spell.id || spell.name || 'spell'}:${index}`} title={spell.name || spell.id}>{spell.name || 'Spell not named'} · SLOT NOT RECORDED</span>)}
      </span>
    </button>
  );
}

function GoldDifferenceChart({ points, duration, playhead, teams }: {
  points: ReturnType<typeof getObservedNetWorthPoints>;
  duration: number;
  playhead: number;
  teams: { blue: SelectedTeam; red: SelectedTeam };
}) {
  const width = 720;
  const height = 220;
  const margin = { top: 16, right: 12, bottom: 28, left: 44 };
  const differences = points.map((point) => point.blueNetWorth !== null && point.redNetWorth !== null ? point.blueNetWorth - point.redNetWorth : null);
  const observed = differences.filter((value): value is number => value !== null);
  if (points.length === 0 || observed.length === 0 || duration <= 0) {
    return <p className="replay-empty-note">Not enough observed gold-difference points to draw the economy chart.</p>;
  }
  const symmetricMax = Math.max(1, ...observed.map((value) => Math.abs(value)));
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const x = (seconds: number) => margin.left + (seconds / duration) * plotWidth;
  const y = (value: number) => margin.top + (1 - (value + symmetricMax) / (2 * symmetricMax)) * plotHeight;
  const formatSigned = (value: number) => value > 0 ? `+${formatNetWorth(value)}` : value < 0 ? `−${formatNetWorth(Math.abs(value))}` : '0';
  let inSegment = false;
  const path = points.flatMap((point, index) => {
    const value = differences[index];
    if (value === null) {
      inSegment = false;
      return [];
    }
    const command = inSegment ? 'L' : 'M';
    inSegment = true;
    return [`${command}${x(point.seconds).toFixed(1)},${y(value).toFixed(1)}`];
  }).join(' ');
  let playheadDifference: number | null = null;
  for (let index = points.length - 1; index >= 0; index -= 1) {
    if (points[index].seconds <= playhead && differences[index] !== null) {
      playheadDifference = differences[index];
      break;
    }
  }
  const markerX = x(Math.min(playhead, duration));
  return (
    <div className="replay-chart-wrap">
      <svg className="replay-net-worth-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Observed gold difference, ${teams.blue.name} minus ${teams.red.name}, through ${formatReplayClock(playhead)}${playheadDifference !== null ? `. ${playheadDifference >= 0 ? teams.blue.name : teams.red.name} leads by ${formatNetWorth(Math.abs(playheadDifference))}` : ''}. Gaps are not interpolated.`}>
        {[symmetricMax, 0, -symmetricMax].map((value) => <g key={value}><line className={value === 0 ? 'replay-chart-zero-line' : 'replay-chart-grid'} x1={margin.left} x2={width - margin.right} y1={y(value)} y2={y(value)} /><text className="replay-chart-axis" x={4} y={y(value) + 4}>{formatSigned(value)}</text></g>)}
        {path && <path className="replay-chart-line-blue" d={path} />}
        {points.flatMap((point, index) => {
          const value = differences[index];
          return value !== null
            ? [<circle key={`diff:${point.seconds}`} className={value >= 0 ? 'replay-chart-point-blue' : 'replay-chart-point-red'} cx={x(point.seconds)} cy={y(value)} r="2.5"><title>{`${formatReplayClock(point.seconds)} · Gold diff ${formatSigned(value)} · ${value >= 0 ? teams.blue.name : teams.red.name} lead`}</title></circle>]
            : [];
        })}
        <line className="replay-chart-cursor" x1={markerX} x2={markerX} y1={margin.top} y2={height - margin.bottom} />
        {[0, 0.5, 1].map((fraction) => <text key={fraction} className="replay-chart-axis replay-chart-time" x={margin.left + plotWidth * fraction} y={height - 5} textAnchor="middle">{formatReplayClock(duration * fraction)}</text>)}
      </svg>
      <div className="replay-chart-legend"><span className="blue-legend">{teams.blue.name} ahead (+)</span><span className="red-legend">{teams.red.name} ahead (−)</span><small>Gold difference (Blue − Red) at observed samples only; gaps are not interpolated.</small></div>
    </div>
  );
}

function TeamEconomy({ team, side, snapshot, championById, selectedPlayerKey, onSelectPlayer, profileRolesByPlayerId, manualRolesByPlayerId }: {
  team: SelectedTeam;
  side: TeamSide;
  snapshot: TeamSnapshot | undefined;
  championById: Map<number, Champion>;
  selectedPlayerKey: string | null;
  onSelectPlayer: (id: string) => void;
  profileRolesByPlayerId?: Map<string, string[]>;
  manualRolesByPlayerId?: Map<string, string[]>;
}) {
  const snapshotPlayers = resolveExplicitPlayerRoles((snapshot?.players ?? []).map((player) => ({
    ...player,
    profileRoles: profileRolesByPlayerId?.get(player.playerId),
    manualRoles: manualRolesByPlayerId?.get(player.playerId),
  })));
  const players = filterExtraEntities(
    snapshotPlayers,
    (player) => Boolean(resolveReplayChampion(player.championId, player.champion, [...championById.values()])),
    (player) => player.participationStatus,
  );
  const sum = players.reduce((total, player) => total + (player.netWorth ?? 0), 0);
  return (
    <section className={`replay-economy-side replay-economy-${side}`}>
      <h3>{team.name} <span>{side.toUpperCase()} SIDE</span></h3>
      {!players.length
        ? <p className="replay-empty-note">No player-level net-worth observation is available at this time.</p>
        : players.map((player) => {
          const share = sum > 0 && player.netWorth !== null ? Math.max(0, Math.min(100, player.netWorth / sum * 100)) : null;
          const playerKey = `${side}:${team.teamId}:${player.playerId}`;
          return <button type="button" key={playerKey} className={`replay-share-row${selectedPlayerKey === playerKey ? ' is-selected' : ''}`} onClick={() => onSelectPlayer(playerKey)}>
            <span>{player.name || player.playerId}<small className={player.role ? undefined : 'is-role-unassigned'} data-role-source={player.roleSource ?? (player.role ? 'explicit' : 'unassigned')} title={player.roleSource === 'manual' ? 'Manual role override from curated roster file (not GRID API data)' : player.roleSource === 'profile' ? 'Verified player-profile role from GRID Central Data (not a per-game lane assignment)' : player.role ? 'Explicit role from GRID data' : 'Warning: no explicit role in GRID data (missing-explicit-role)'}>{player.role || '⚠ ROLE UNASSIGNED'}</small></span><span>{formatNetWorth(player.netWorth)}</span>
            <i aria-hidden="true"><b style={{ width: `${share ?? 0}%` }} /></i>
            <small>{share === null ? 'Share unavailable' : `${share.toFixed(0)}% of observed team net worth`}</small>
          </button>;
        })}
    </section>
  );
}

export function ReplayStage({ game, teams, lineup, championById, replayData, replayLoading, replayError, onRetryReplay, macroGame }: ReplayStageProps) {
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [selectedPlayerKey, setSelectedPlayerKey] = useState<string | null>(null);
  const [eventFilter, setEventFilter] = useState<EventFilter>('all');
  const [itemCatalog, setItemCatalog] = useState<ItemIconCatalog>(() => ({ version: getDataDragonVersion(), itemIdsByName: new Map() }));
  const replay = replayData?.replay ?? null;
  const matchV5Timeline = replayData?.matchV5Timeline ?? null;
  const gridPositionObservations = useMemo(() => replay?.gridPositionObservations(game.gameId) ?? [], [game.gameId, replay]);
  const duration = replay?.duration(game.gameId) ?? null;

  useEffect(() => {
    setPlayhead(0);
    setPlaying(false);
    setSelectedPlayerKey(null);
  }, [game.gameId, replay]);

  useEffect(() => {
    if (!replay) return;
    let active = true;
    void loadItemIconCatalog(game.patch, getDataDragonVersion()).then((catalog) => {
      if (active) setItemCatalog(catalog);
    });
    return () => { active = false; };
  }, [game.patch, replay]);

  useEffect(() => {
    if (!playing || duration === null) return;
    const timer = window.setTimeout(() => setPlayhead((current) => Math.min(duration, current + speed * 0.25)), 250);
    return () => window.clearTimeout(timer);
  }, [duration, playhead, playing, speed]);

  useEffect(() => {
    if (duration !== null && playhead >= duration) setPlaying(false);
  }, [duration, playhead]);

  const observation = replay ? getReplayObservation(replay, game.gameId, playhead) : null;
  const snapshot = observation?.snapshot ?? null;
  const blueSnapshot = sideSnapshot(snapshot, 'blue', teams.blue);
  const redSnapshot = sideSnapshot(snapshot, 'red', teams.red);
  const profileRolesByPlayerId = useMemo(() => new Map(
    [...lineup.blue, ...lineup.red]
      .filter((pick) => pick.profileRoles?.length)
      .map((pick) => [pick.playerId, pick.profileRoles!] as const),
  ), [lineup]);
  const manualRolesByPlayerId = useMemo(() => new Map(
    [...lineup.blue, ...lineup.red]
      .filter((pick) => pick.manualRoles?.length)
      .map((pick) => [pick.playerId, pick.manualRoles!] as const),
  ), [lineup]);
  const bluePlayers = useMemo(() => displayPlayers('blue', teams.blue, lineup, blueSnapshot, championById), [blueSnapshot, championById, lineup, teams.blue]);
  const redPlayers = useMemo(() => displayPlayers('red', teams.red, lineup, redSnapshot, championById), [championById, lineup, redSnapshot, teams.red]);
  const allPlayers = [...bluePlayers, ...redPlayers];
  const playerNames: PlayerNameIndex = new Map();
  for (const player of allPlayers) {
    playerNames.set(player.playerId, [...(playerNames.get(player.playerId) ?? []), { teamId: player.teamId, side: player.side, name: player.name || player.playerId }]);
  }
  const selectedPlayer = allPlayers.find((player) => player.playerKey === selectedPlayerKey);
  const indexedAndReplayEvents = useMemo(() => teamEvents(macroGame, replayData?.events ?? []), [macroGame, replayData?.events]);
  const visibleEvents = categoryEvents(indexedAndReplayEvents, eventFilter)
    .filter((event) => duration === null || event.gameSeconds <= playhead)
    .filter((event) => !selectedPlayer || eventMatchesPlayer(event, selectedPlayer, playerNames))
    .slice().reverse();
  const observedPoints = useMemo(() => replay ? getObservedNetWorthPoints(replay, game.gameId) : [], [game.gameId, replay]);
  const timelineEvents = useMemo(() => {
    const matchV5Objectives = (matchV5Timeline?.eventPositions ?? []).flatMap((event, index): ReplayLogEvent[] => (
      /dragon|drake|baron|herald|grub|tower|inhibitor/i.test(event.type)
        ? [{ id: `matchv5-objective:${index}:${event.type}:${event.gameSeconds}`, gameSeconds: event.gameSeconds, type: event.type, category: 'objective' as const }]
        : []
    ));
    const unique = new Map<string, ReplayLogEvent>();
    for (const event of [...indexedAndReplayEvents, ...matchV5Objectives]) {
      const key = `${event.gameSeconds}:${event.type}:${event.teamId ?? ''}`;
      if (!unique.has(key)) unique.set(key, event);
    }
    return [...unique.values()].filter((event) => event.category === 'objective' || event.category === 'tower').sort((a, b) => a.gameSeconds - b.gameSeconds);
  }, [indexedAndReplayEvents, matchV5Timeline]);
  const durationForChart = duration ?? Math.max(0, ...indexedAndReplayEvents.map((event) => event.gameSeconds));
  const milestones = duration === null ? [] : getAvailableMilestones(duration);
  const netWorthDifferential = blueSnapshot?.netWorth !== null && blueSnapshot?.netWorth !== undefined && redSnapshot?.netWorth !== null && redSnapshot?.netWorth !== undefined
    ? blueSnapshot.netWorth - redSnapshot.netWorth : null;
  const keyTimes = duration === null ? [] : [...new Set([...getAvailableMilestones(duration), playhead])].sort((a, b) => a - b);
  const mapTracks = allPlayers.map((player) => getPlayerMapTrack(matchV5Timeline, player, playhead, 6, {}, gridPositionObservations));
  const observedGridPlayerCount = mapTracks.filter((track) => track.coordinateSource === 'grid').length;
  const observedMatchV5PlayerCount = mapTracks.filter((track) => track.coordinateSource === 'match-v5').length;
  const estimatedMapPlayerCount = mapTracks.filter((track) => track.coordinateSource === 'estimated').length;
  const mapSourceLabel = `GRID ${observedGridPlayerCount} · MATCH-V5 ${observedMatchV5PlayerCount} · ESTIMATED ${estimatedMapPlayerCount}`;
  const activeBundleStatus = replay
    ? !replay.isSeriesValid() ? 'INVALIDATED SERIES'
      : replay.isGameEnded(game.gameId) ? 'FROZEN AT GAME END'
        : replay.hasClockAnomaly(game.gameId) ? 'CLOCK ANOMALY · OBSERVATIONS SKIPPED' : 'OBSERVED REPLAY'
    : replayLoading ? 'LOADING REPLAY BUNDLE'
      : replayError ? 'REPLAY BUNDLE ERROR'
        : replayData === null ? 'NO REPLAY BUNDLE' : 'REPLAY NOT REQUESTED';

  const jumpTo = (seconds: number) => {
    setPlayhead(Math.max(0, duration === null ? seconds : Math.min(duration, seconds)));
    setPlaying(false);
  };

  const renderPlayer = (side: TeamSide, player: DisplayPlayer) => <PlayerCard
    key={player.playerKey}
    player={player}
    side={side}
    selected={selectedPlayerKey === player.playerKey}
    replayAvailable={!!replay}
    itemCatalog={itemCatalog}
    patch={game.patch}
    onSelect={() => setSelectedPlayerKey((current) => current === player.playerKey ? null : player.playerKey)}
  />;

  return (
    <section className="match-replay" aria-label="Match replay and game visualizations">
      <header className="replay-heading">
        <div><span className="eyebrow mono">MATCH REPLAY · GAME {game.gameNumber}</span><h2>{teams.blue.name} <i>vs.</i> {teams.red.name}</h2><p>{game.patch ? `PATCH ${formatPatchLabel(game.patch)}` : 'PATCH NOT RECORDED'} · OBSERVATIONAL TELEMETRY</p></div>
        <span className={`replay-status${replay && replay.isSeriesValid() ? ' is-ready' : ''}`} role="status">{activeBundleStatus}</span>
      </header>

      {replayData?.source === 'grid-series-state' && <p className="replay-feed-note">GRID Series State provides one current/final snapshot, not a chronological event timeline. Earlier scrub positions are unobserved; no intermediate values are inferred.</p>}
      {replayData?.sources?.includes('grid-file-download') && <p className="replay-feed-note">GRID File Download JSONL contributes only game-associated events with recorded in-game clocks; state deltas are not treated as replay snapshots.</p>}
      {replayError && <p className="replay-alert" role="alert">{replayError}</p>}
      {!replay && !replayLoading && <p className="replay-feed-note">{replayError ? 'Retry loading this game’s replay bundle.' : 'No replay bundle available for this game. GRID roster details remain available above. To build a local bundle, run'}{!replayError && <> <code>npm run data:replay-bundles -- --game-id {game.gameId}</code>. Bundles remain private by default; only export a permitted game explicitly.</>} <button type="button" onClick={onRetryReplay} aria-label={`Retry replay load for ${teams.blue.name} vs ${teams.red.name}, game ${game.gameNumber}`}>Retry replay load</button></p>}
      {replayLoading && <p className="replay-feed-note" role="status">Loading the selected game’s optional replay bundle…</p>}
      {replay && !replay.isSeriesValid() && <p className="replay-alert">GRID marked this series invalidated. Superseded observations were discarded by the replay reducer.</p>}
      {replay?.hasClockAnomaly(game.gameId) && <p className="replay-alert">One or more game-clock observations exceeded three hours and were excluded from the timeline.</p>}

      <div className="replay-control-deck">
        <div className="replay-scoreboard">
          <div className="replay-score-team replay-score-blue"><span>BLUE SIDE</span><strong>{teams.blue.name}</strong><small>NW {formatNetWorth(blueSnapshot?.netWorth)}</small></div>
          <div className="replay-score-center"><small>OBSERVED CLOCK</small><strong>{formatReplayClock(playhead)}</strong><span>{netWorthDifferential === null ? 'NET WORTH NOT RECORDED' : `${netWorthDifferential >= 0 ? '+' : '−'}${formatNetWorth(Math.abs(netWorthDifferential))} ${netWorthDifferential >= 0 ? teams.blue.name : teams.red.name} LEAD`}</span></div>
          <div className="replay-score-team replay-score-red"><span>RED SIDE</span><strong>{teams.red.name}</strong><small>NW {formatNetWorth(redSnapshot?.netWorth)}</small></div>
        </div>
        <div className="replay-objective-strip">
          <span>DRAGONS <b>{blueSnapshot?.objectivesObserved && redSnapshot?.objectivesObserved ? `${blueSnapshot.objectives.dragons ?? 0} — ${redSnapshot.objectives.dragons ?? 0}` : 'Not recorded'}</b></span>
          <span>BARONS <b>{blueSnapshot?.objectivesObserved && redSnapshot?.objectivesObserved ? `${blueSnapshot.objectives.barons ?? 0} — ${redSnapshot.objectives.barons ?? 0}` : 'Not recorded'}</b></span>
          <span>HERALDS <b>{blueSnapshot?.objectivesObserved && redSnapshot?.objectivesObserved ? `${blueSnapshot.objectives.heralds ?? 0} — ${redSnapshot.objectives.heralds ?? 0}` : 'Not recorded'}</b></span>
          <span>VOID GRUBS <b>{blueSnapshot?.objectivesObserved && redSnapshot?.objectivesObserved ? `${blueSnapshot.objectives.voidGrubs ?? 0} — ${redSnapshot.objectives.voidGrubs ?? 0}` : 'Not recorded'}</b></span>
          <span>ATAKHAN <b>{blueSnapshot?.objectivesObserved && redSnapshot?.objectivesObserved ? `${blueSnapshot.objectives.atakhans ?? 0} — ${redSnapshot.objectives.atakhans ?? 0}` : 'Not recorded'}</b></span>
          <span>TOWERS <b>{blueSnapshot?.towersObserved && redSnapshot?.towersObserved ? `${blueSnapshot.towers} — ${redSnapshot.towers}` : 'Not recorded'}</b></span>
          <small>Cumulative counters include dragons, elders, Barons, Herald, Void Grubs, and Atakhan when team objectives are observed; otherwise they remain unrecorded rather than zero.</small>
        </div>
        <div className="replay-controls">
          <div className="replay-control-buttons">
            <button type="button" onClick={() => jumpTo(playhead - 60)} disabled={!replay || duration === null} aria-label="Step backward 60 seconds">−60s</button>
            <button type="button" onClick={() => jumpTo(playhead - 10)} disabled={!replay || duration === null} aria-label="Step backward 10 seconds">−10s</button>
            <button type="button" className="replay-play-button" onClick={() => setPlaying((current) => !current)} disabled={!replay || duration === null} aria-label={playing ? 'Pause replay' : 'Play replay'}>{playing ? 'PAUSE' : 'PLAY'}</button>
            <button type="button" onClick={() => jumpTo(playhead + 10)} disabled={!replay || duration === null} aria-label="Step forward 10 seconds">+10s</button>
            <button type="button" onClick={() => jumpTo(playhead + 60)} disabled={!replay || duration === null} aria-label="Step forward 60 seconds">+60s</button>
            <label className="replay-speed-select">SPEED<select aria-label="Playback speed" value={speed} onChange={(event) => setSpeed(Number(event.target.value))}><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option></select></label>
          </div>
          <label className="replay-scrubber-label">{duration === null ? 'TIME SCRUBBER UNAVAILABLE' : `${formatReplayClock(playhead)} / ${formatReplayClock(duration)}`}<input type="range" min="0" max={duration ?? 0} step="1" value={Math.min(playhead, duration ?? 0)} onChange={(event) => jumpTo(Number(event.target.value))} disabled={!replay || duration === null} aria-label="Scrub match replay time" /></label>
          <div className="replay-milestones" aria-label="Replay milestone jumps">
            {milestones.map((seconds) => {
              const isLastObservation = seconds === duration;
              const label = isLastObservation && !replay?.isGameEnded(game.gameId) ? 'LAST OBSERVED' : isLastObservation ? 'END' : formatReplayClock(seconds);
              return <button type="button" key={seconds} onClick={() => jumpTo(seconds)} disabled={!replay || duration === null} aria-label={`Jump to ${label === 'LAST OBSERVED' ? 'last observed timestamp' : label === 'END' ? 'end' : label}`}>{label}</button>;
            })}
          </div>
          <p className="replay-observation-status">{observation ? `Latest observation ${formatReplayClock(observation.observedSeconds)} · ${Math.floor(observation.ageSeconds)}s old · source ${observation.snapshot.sourceOccurredAt || 'timestamp unavailable'}` : 'No observation exists at or before this scrub position.'} Values hold at the last observation; no interpolation is applied.</p>
        </div>
      </div>

      <div className="replay-arena">
        <div className="replay-team-column replay-team-blue"><header><span>BLUE SIDE</span><strong>{teams.blue.name}</strong></header>{bluePlayers.length ? bluePlayers.map((player) => renderPlayer('blue', player)) : <p className="replay-empty-note">No player roster or replay entities are recorded for this side.</p>}</div>
        <div className="replay-map-panel"><header><span className="eyebrow mono">SUMMONER’S RIFT</span><small>{mapSourceLabel}</small></header><div className="replay-map-wrap"><RiftReplayMap
          players={allPlayers as ReplayMapPlayer[]}
          structures={snapshot?.structures ?? []}
          structuresObserved={snapshot?.structuresObserved ?? false}
          events={indexedAndReplayEvents.filter((event) => event.gameSeconds <= playhead)}
          matchV5Timeline={matchV5Timeline}
          gridPositionObservations={gridPositionObservations}
          patch={game.patch}
          gameSeconds={playhead}
          selectedPlayerKey={selectedPlayerKey}
          onSelectPlayer={(key) => setSelectedPlayerKey((current) => current === key ? null : key)}
        /></div><p>{observedGridPlayerCount + observedMatchV5PlayerCount > 0
          ? `Player locations include observed GRID coordinates for ${observedGridPlayerCount} and Match-v5 positions for ${observedMatchV5PlayerCount}; missing movement history uses estimated role-and-clock trails.`
          : 'Champion markers and trails are estimated from role and clock, not observed player locations.'} Structure states and objective events appear only when recorded.</p></div>
        <div className="replay-team-column replay-team-red"><header><span>RED SIDE</span><strong>{teams.red.name}</strong></header>{redPlayers.length ? redPlayers.map((player) => renderPlayer('red', player)) : <p className="replay-empty-note">No player roster or replay entities are recorded for this side.</p>}</div>
      </div>

      <div className="replay-lower-grid">
        <section className="replay-panel replay-net-worth-panel"><header><div><span className="eyebrow mono">OBSERVED ECONOMY</span><h3>Gold Difference</h3></div><span className="replay-panel-clock mono">{formatReplayClock(playhead)}</span></header><GoldDifferenceChart points={observedPoints} duration={durationForChart} playhead={playhead} teams={teams} /><div className="replay-networth-totals"><span>{teams.blue.name}<b>{formatNetWorth(blueSnapshot?.netWorth)}</b></span><span>{netWorthDifferential === null ? 'DIFF —' : `DIFF ${netWorthDifferential >= 0 ? '+' : '−'}${formatNetWorth(Math.abs(netWorthDifferential))}`}</span><span>{teams.red.name}<b>{formatNetWorth(redSnapshot?.netWorth)}</b></span></div></section>
        <section className="replay-panel replay-event-panel"><header><div><span className="eyebrow mono">TIMESTAMPED GRID / INDEXED EVENTS</span><h3>Event Log</h3></div><label className="visually-hidden" htmlFor={`replay-filter-${game.gameId}`}>Filter replay events</label><select id={`replay-filter-${game.gameId}`} value={eventFilter} onChange={(event) => setEventFilter(event.target.value as EventFilter)}><option value="all">All events</option><option value="kill">Kills</option><option value="objective">Objectives</option><option value="tower">Towers</option><option value="ability">Abilities</option><option value="level">Levels</option><option value="respawn">Respawns</option></select></header>
          <p className="replay-event-source-note">Objective/tower rows come from the validated turn index. Combat, ability, level, or respawn rows appear only when present in the selected replay bundle.</p>
          <div className="replay-event-list">{visibleEvents.length ? visibleEvents.map((event) => <button type="button" className={`replay-event-row${selectedPlayer && eventMatchesPlayer(event, selectedPlayer, playerNames) ? ' is-selected' : ''}`} key={event.id} onClick={() => jumpTo(seekToReplayEvent(event))} aria-label={`Seek to ${formatReplayClock(event.gameSeconds)}: ${eventText(event, playerNames, teams)}`}><time>{formatReplayClock(event.gameSeconds)}</time><span>{eventText(event, playerNames, teams)}</span><small>{event.category}</small></button>) : <p className="replay-empty-note">No recorded events match this time and filter.</p>}</div>
        </section>
      </div>

      <section className="replay-visualizations" aria-labelledby={`game-viz-${game.gameId}`}>
        <header className="replay-viz-heading"><div><span className="eyebrow mono">BELOW-THE-FOLD ANALYSIS</span><h2 id={`game-viz-${game.gameId}`}>Key Game Visualizations</h2></div><p>Observed snapshots and indexed events describe the match; they do not establish causal win impact or coach intent.</p></header>
        <section className="replay-panel replay-checkpoint-panel"><header><div><span className="eyebrow mono">ECONOMY CHECKPOINTS</span><h3>Gold / Net Worth Progression</h3></div><span className="replay-unrecorded-tag">Player CS shown when recorded</span></header>
          {keyTimes.length ? <div className="replay-checkpoint-grid">{keyTimes.map((seconds) => {
            const at = replay ? getReplayObservation(replay, game.gameId, seconds) : null;
            const blue = sideSnapshot(at?.snapshot ?? null, 'blue', teams.blue);
            const red = sideSnapshot(at?.snapshot ?? null, 'red', teams.red);
            const isLast = seconds === duration && !replay?.isGameEnded(game.gameId);
            return <article key={seconds}><span>{seconds === playhead ? `CURRENT · ${formatReplayClock(seconds)}` : isLast ? `LAST OBSERVED · ${formatReplayClock(seconds)}` : formatReplayClock(seconds)}</span><b className="blue-legend">{formatNetWorth(blue?.netWorth)}</b><b className="red-legend">{formatNetWorth(red?.netWorth)}</b><small>{at ? `snapshot age ${Math.floor(at.ageSeconds)}s` : 'No observation by this time'}</small></article>;
          })}</div> : <p className="replay-empty-note">No match duration is available for checkpoint comparison.</p>}
        </section>
        <div className="replay-economy-grid">
          <TeamEconomy team={teams.blue} side="blue" snapshot={blueSnapshot} championById={championById} selectedPlayerKey={selectedPlayerKey} onSelectPlayer={(key) => setSelectedPlayerKey((current) => current === key ? null : key)} profileRolesByPlayerId={profileRolesByPlayerId} manualRolesByPlayerId={manualRolesByPlayerId} />
          <TeamEconomy team={teams.red} side="red" snapshot={redSnapshot} championById={championById} selectedPlayerKey={selectedPlayerKey} onSelectPlayer={(key) => setSelectedPlayerKey((current) => current === key ? null : key)} profileRolesByPlayerId={profileRolesByPlayerId} manualRolesByPlayerId={manualRolesByPlayerId} />
        </div>
        <div className="replay-viz-grid">
          <section className="replay-panel replay-objective-panel"><header><div><span className="eyebrow mono">PACING</span><h3>Objective Timeline</h3></div></header>
            {timelineEvents.length
              ? <div className="replay-objective-track" style={{ '--objective-duration': `${Math.max(1, durationForChart)}s` } as CSSProperties}>{timelineEvents.map((event) => <button type="button" key={event.id} style={{ left: `${Math.min(100, event.gameSeconds / Math.max(1, durationForChart) * 100)}%` }} title={`${formatReplayClock(event.gameSeconds)} · ${event.type}`} onClick={() => jumpTo(event.gameSeconds)} aria-label={`Seek to ${formatReplayClock(event.gameSeconds)} ${event.type}`} />)}<span>00:00</span><span>{durationForChart ? formatReplayClock(durationForChart) : 'Duration unavailable'}</span></div>
              : <p className="replay-empty-note">No timestamped objective or tower events are indexed for this game.</p>}
            <p className="replay-footnote">Dragon, Baron, tower, Herald, Void Grub, and Atakhan events are shown only when explicitly indexed or observed in the snapshot. Missing categories are unrecorded, not zero.</p>
          </section>
          <section className="replay-panel replay-player-analysis"><header><div><span className="eyebrow mono">PLAYER TELEMETRY</span><h3>Combat & Activity</h3></div></header>
            {snapshot?.teams.some((team) => team.players.length > 0) ? <div className="replay-analysis-list">{allPlayers.map((player) => <div className={`replay-analysis-row${selectedPlayerKey === player.playerKey ? ' is-selected' : ''}`} key={player.playerKey}><span>{player.champion?.name || player.name || player.playerId}</span><b>{player.observed && (player.observed.kills !== null || player.observed.deaths !== null || player.observed.assists !== null) ? `${player.observed.kills ?? '—'} / ${player.observed.deaths ?? '—'} / ${player.observed.assists ?? '—'}` : 'K/D/A not recorded'}</b><small>LVL {player.observed?.level ?? '—'} · CS {player.observed?.cs ?? '—'} (JNG {player.observed?.jungleMinionsKilled ?? '—'}) · GOLD {formatNetWorth(player.observed?.goldEarned)} · NW/min {player.observed?.netWorth !== null && player.observed?.netWorth !== undefined && playhead > 0 ? formatNetWorth(player.observed.netWorth / (playhead / 60)) : 'Not available'}</small></div>)}</div> : <p className="replay-empty-note">Player combat metrics are unavailable until an observed replay snapshot contains player entities.</p>}
          </section>
        </div>
        <div className="replay-data-footnote"><strong>DATA COMPLETENESS</strong><span>Inventory observations are partial; absence of an item is not evidence that it was not owned. Match-v5 coordinates are observed only when a linked and explicitly bound timeline is present; otherwise the map uses estimates. CS, K/D/A, gold, and level display only values recorded in the current snapshot.</span></div>
      </section>
    </section>
  );
}