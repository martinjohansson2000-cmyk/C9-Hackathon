import { useEffect, useMemo, useRef, useState } from 'react';
import { gridDataService } from '../services/GridDataService.ts';
import { getChampionIconUrl, handleChampionIconError } from '../services/ChampionService.ts';
import { createSelectedTeam, filterGridSeries, getGridGameSides, listGridSeriesFilterOptions, normalizeGameLineup, normalizeMatchHubSeries, resolveExplicitPlayerRoles, type GridSeriesSortMode, type GridSeriesTierFilter } from '../services/MatchDataPresentation.ts';
import { CoachDrawer } from './CoachDrawer.tsx';
import { shouldAutoActivateLiveTab, type CoachSection } from './coachTabGuidance.ts';
import type { Champion } from '../types/Champion.ts';
import type { DraftState, SelectedTeam, TeamSide } from '../types/Draft.ts';
import type { DraftInsights } from '../services/DraftAnalysis.ts';
import type { GridDraftLineup, GridGame, GridSeries, OraclesGameStats, OraclesPlayerGameStats, RecordedGameItemBuild } from '../types/MatchData.ts';
import type { DraftMacroGame } from '../services/DraftTacticalAnalysis.ts';
import { TeamMark } from './TeamMark.tsx';
import { getMatchHubDataBoundary } from './draftFeedback.ts';
import { buildMatchHubCoachContext } from './matchHubCoachContext.ts';
import { resolveHubDraftActions, type HubDraftActionSummary } from './hubDraftActionSummary.ts';

export type { HubDraftActionSummary } from './hubDraftActionSummary.ts';
import { CURRENT_LIVE_PATCH, formatPatchLabel } from '../core/patchMeta.ts';
import { fallbackChampionIdForName, normalizeChampionNameKey } from '../core/gameIdentity.ts';
import { ReplayStage } from './replay/ReplayStage.tsx';

type LoadedReplayData = NonNullable<Awaited<ReturnType<typeof gridDataService.getReplayData>>>;
const EMPTY_LINEUP: GridDraftLineup = { blue: [], red: [] };

interface MatchDataHubProps {
  series: GridSeries[];
  games: GridGame[];
  champions: Champion[];
  draftState: DraftState;
  insights: DraftInsights | null;
  loading?: boolean;
  macroGames?: DraftMacroGame[];
}

function gameKey(seriesId: string, gameNumber: number): string {
  return `${seriesId}:${gameNumber}`;
}

function formatGameStart(startedAt: string | undefined): string {
  if (!startedAt || !Number.isFinite(Date.parse(startedAt))) return '';
  const date = new Date(startedAt);
  return `${date.toLocaleDateString()} · ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

export function GameLineup({ lineup, side, championById, team, draftActions = [], importedOrder = false, itemBuildsByChampion }: {
  lineup: GridDraftLineup;
  side: TeamSide;
  championById: Map<number, Champion>;
  team: SelectedTeam;
  draftActions?: HubDraftActionSummary[];
  /** Imported games whose pick order was reconstructed rather than recorded. */
  importedOrder?: boolean;
  itemBuildsByChampion?: ReadonlyMap<number, RecordedGameItemBuild>;
}) {
  const normalizedLineup = normalizeGameLineup(lineup);
  const picks = resolveExplicitPlayerRoles(normalizedLineup[side]
    .map((pick) => ({
      ...pick,
      role: (team.players || []).find((player) => player.playerId === pick.playerId)?.role || pick.role || null,
    })));
  const sideActions = draftActions.filter((action) => action.side === side);
  const bans = sideActions.filter((action) => action.type === 'ban').sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  const pickOrderByChampion = new Map(sideActions.filter((action) => action.type === 'pick').map((action, index) => [action.championId, action.pickSlot ?? index + 1] as const));
  const teamName = team.name || `${side.toUpperCase()} SIDE`;
  const unassignedRoleCount = picks.filter((pick) => pick.roleSource === 'unassigned').length;

  return (
    <section className={`hub-lineup-side hub-lineup-${side}`} aria-label={`${side} side recorded roster picks`}>
      <header className="hub-lineup-heading">
        <TeamMark team={{ name: teamName, region: team.region || '' }} compact />
        <div><h4>{teamName} <span className={`hub-side-badge hub-side-${side}`}>{side.toUpperCase()}</span></h4>{team.region && <small>{team.region}</small>}{unassignedRoleCount > 0 && <span className="hub-lineup-role-warning" data-role-source="unassigned" title="Warning: no explicit role data in GRID records for these players (missing-explicit-role)">⚠ {unassignedRoleCount} ROLE UNASSIGNED</span>}</div>
      </header>
      {picks.length === 0
        ? <p>No roster picks are recorded.</p>
        : picks.map((pick) => {
          const champion = championById.get(pick.championId);
          const championLabel = champion?.name ?? pick.championName ?? 'Unknown champion';
          const role = pick.role;
          const pickOrder = importedOrder ? undefined : pickOrderByChampion.get(pick.championId);
          const itemBuild = itemBuildsByChampion?.get(pick.championId);
          return (
            <div className="hub-lineup-pick" key={`${pick.playerId}-${pick.championId}`}>
              {champion && <img src={getChampionIconUrl(champion)} alt="" onError={(event) => handleChampionIconError(event, champion)} />}
              <div className="hub-lineup-copy">
                <span className="hub-lineup-champion">{championLabel}</span>
                {pick.playerName && <strong className="hub-lineup-player">{pick.playerName}</strong>}
                <small className={`hub-lineup-role${role ? '' : ' is-role-unassigned'}`} data-role-source={pick.roleSource} title={pick.roleSource === 'manual' ? 'Manual role override from curated roster file (not GRID API data)' : pick.roleSource === 'profile' ? 'Verified player-profile role from GRID Central Data (not a per-game lane assignment)' : role ? 'Explicit role from GRID data' : 'Warning: no explicit role in GRID data (missing-explicit-role)'}>{role || '⚠ ROLE UNASSIGNED'}{pickOrder !== undefined ? ` · PICK ${pickOrder}` : ''}</small>
                {itemBuild && <small className="hub-lineup-items" title="Recorded end-game item list; purchase timing is not available">{itemBuild.source === 'grid-inventory' ? 'GRID inventory' : 'Leaguepedia items'} · {itemBuild.itemNames.join(', ')}</small>}
              </div>
            </div>
          );
        })}
      <div className="hub-lineup-bans" aria-label={`${side} side bans`}>
        <span>{side === 'blue' ? 'BANS B1–B5' : 'BANS R1–R5'}</span>
        {bans.length > 0
          ? bans.map((ban, index) => {
            const champion = championById.get(ban.championId);
            const banLabel = champion?.name ?? ban.championName;
            return banLabel
              ? <span className="hub-lineup-ban" key={`${ban.championId}-${ban.sequenceNumber}`}>{champion && <img src={getChampionIconUrl(champion)} alt="" onError={(event) => handleChampionIconError(event, champion)} />}<small>{side === 'blue' ? 'B' : 'R'}{index + 1} · {banLabel}</small></span>
              : null;
          })
          : <small>Ban order not recorded for this game</small>}
      </div>
    </section>
  );
}

function normalizedOeRole(role: string | null | undefined): string {
  const normalized = String(role ?? '').trim().toUpperCase();
  if (normalized === 'ADC' || normalized === 'BOT') return 'BOT';
  if (normalized === 'MIDDLE') return 'MID';
  return ['TOP', 'JUNGLE', 'MID', 'SUPPORT'].includes(normalized) ? normalized : '—';
}

function formatOeNumber(value: number | null | undefined): string {
  return value !== null && value !== undefined && Number.isFinite(value)
    ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value)
    : '—';
}

function formatOeGoldDifference(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${formatOeNumber(Math.abs(value))}`;
}

function formatOeDuration(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value < 0) return '—';
  const seconds = Math.floor(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function displayTeamName(side: TeamSide, team: SelectedTeam): string {
  return team.name?.trim() || `${side.toUpperCase()} side`;
}

function firstSideLabel(side: 'blue' | 'red' | null, teams: { blue: SelectedTeam; red: SelectedTeam }): string {
  return side ? displayTeamName(side, teams[side]) : '—';
}

export function OracleGameBreakdown({ stats, lineup, teams, championById }: {
  stats: OraclesGameStats;
  lineup: GridDraftLineup;
  teams: { blue: SelectedTeam; red: SelectedTeam };
  championById: Map<number, Champion>;
}) {
  const normalizedLineup = normalizeGameLineup(lineup);
  const lineupByPlayerId = new Map([...normalizedLineup.blue, ...normalizedLineup.red].map((pick) => [pick.playerId, pick]));
  const roleOrder = ['TOP', 'JUNGLE', 'MID', 'BOT', 'SUPPORT'];
  const playersBySide = (side: TeamSide): OraclesPlayerGameStats[] => {
    const seenParticipants = new Set<string>();
    return stats.players
    .filter((player) => {
      if (player.side !== side) return false;
      const playerId = player.playerId.trim().toLocaleLowerCase();
      const role = normalizedOeRole(player.role);
      const identity = playerId || (role !== '—' ? `role:${role}` : '');
      if (!identity) return true;
      if (seenParticipants.has(identity)) return false;
      seenParticipants.add(identity);
      return true;
    })
    .sort((a, b) => {
      const roleIndex = (role: string | null) => {
        const index = roleOrder.indexOf(normalizedOeRole(role));
        return index < 0 ? roleOrder.length : index;
      };
      const roleDifference = roleIndex(a.role) - roleIndex(b.role);
      return roleDifference || a.playerId.localeCompare(b.playerId);
    });
  };
  const firstObjectives = [
    ['First blood', stats.firstBloodSide],
    ['First dragon', stats.firstDragonSide],
    ['First tower', stats.firstTowerSide],
    ['First Baron', stats.firstBaronSide],
    ['First Herald', stats.firstHeraldSide],
  ] as const;
  const teamNames = {
    blue: displayTeamName('blue', teams.blue),
    red: displayTeamName('red', teams.red),
  };

  return (
    <section className="hub-oe-breakdown" aria-label="Oracle’s Elixir game statistics">
      <header className="hub-oe-heading">
        <div><span className="eyebrow mono">ORACLE’S ELIXIR · RECORDED GAME STATS</span><h3>Game breakdown</h3></div>
        <span className="hub-data-boundary-tag">CSV RECORD</span>
      </header>
      <div className="hub-oe-summary" aria-label="Game duration and early gold differences">
        <div><span>Duration</span><strong className="tabular-nums">{formatOeDuration(stats.durationSec)}</strong></div>
        <div><span>Gold difference @10</span><strong className="tabular-nums">Blue {formatOeGoldDifference(stats.teamGoldDiff10BySide.blue)} <i>·</i> Red {formatOeGoldDifference(stats.teamGoldDiff10BySide.red)}</strong></div>
        <div><span>Gold difference @15</span><strong className="tabular-nums">Blue {formatOeGoldDifference(stats.teamGoldDiff15BySide.blue)} <i>·</i> Red {formatOeGoldDifference(stats.teamGoldDiff15BySide.red)}</strong></div>
        <div><span>Team K / D</span><strong className="tabular-nums">Blue {formatOeNumber(stats.teams.blue.kills)} / {formatOeNumber(stats.teams.blue.deaths)} <i>·</i> Red {formatOeNumber(stats.teams.red.kills)} / {formatOeNumber(stats.teams.red.deaths)}</strong></div>
      </div>
      {(['blue', 'red'] as const).map((side) => (
        <section className={`hub-oe-side hub-oe-${side}`} key={side} aria-label={`${teamNames[side]} player scoreboard`}>
          <h4><span className={`hub-side-badge hub-side-${side}`}>{side.toUpperCase()}</span> {teamNames[side]}</h4>
          <div className="hub-oe-table-wrap">
            <table className="hub-oe-player-table">
              <thead><tr><th>Role</th><th>Player / champion</th><th>K / D / A</th><th>Gold</th><th>CS</th><th>Vision</th><th>Damage</th><th>Gold diff @10</th><th>Gold diff @15</th><th>Wards P / K / control</th></tr></thead>
              <tbody>
                {playersBySide(side).map((player) => {
                  const pick = lineupByPlayerId.get(player.playerId);
                  const champion = pick ? championById.get(pick.championId) : undefined;
                  const championName = champion?.name ?? pick?.championName ?? '—';
                  const kda = [player.kills, player.deaths, player.assists].map(formatOeNumber).join(' / ');
                  return (
                    <tr key={`${side}:${player.playerId}`}>
                      <td><span className="hub-oe-role">{normalizedOeRole(player.role || pick?.role)}</span></td>
                      <td><strong>{pick?.playerName || player.playerId || '—'}</strong><small>{championName}</small></td>
                      <td className="tabular-nums">{kda}</td>
                      <td className="tabular-nums">{formatOeNumber(player.gold)}</td>
                      <td className="tabular-nums">{formatOeNumber(player.cs)}</td>
                      <td className="tabular-nums">{formatOeNumber(player.vision)}</td>
                      <td className="tabular-nums">{formatOeNumber(player.damage)}</td>
                      <td className="tabular-nums">{formatOeGoldDifference(player.goldDiff10)}</td>
                      <td className="tabular-nums">{formatOeGoldDifference(player.goldDiff15)}</td>
                      <td className="tabular-nums">{formatOeNumber(player.wardsPlaced)} / {formatOeNumber(player.wardsKilled)} / {formatOeNumber(player.controlWardsBought)}</td>
                    </tr>
                  );
                })}
                {playersBySide(side).length === 0 && <tr><td colSpan={10}>Player statistics are not recorded for this side.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <section className="hub-oe-objectives" aria-label="Recorded team objectives">
        <h4>Team objectives</h4>
        <div className="hub-oe-objective-grid">
          {stats.objectives.map((objective) => (
            <div key={objective.key}><span>{objective.label}</span><strong className="tabular-nums">{formatOeNumber(objective.blue)} <i>·</i> {formatOeNumber(objective.red)}</strong></div>
          ))}
          <div><span>Elemental drakes</span><strong className="tabular-nums">{formatOeNumber(stats.teams.blue.elementalDrakes)} <i>·</i> {formatOeNumber(stats.teams.red.elementalDrakes)}</strong></div>
          <div><span>Elder dragons</span><strong className="tabular-nums">{formatOeNumber(stats.teams.blue.elders)} <i>·</i> {formatOeNumber(stats.teams.red.elders)}</strong></div>
          <div><span>Turret plates</span><strong className="tabular-nums">{formatOeNumber(stats.teams.blue.turretPlates)} <i>·</i> {formatOeNumber(stats.teams.red.turretPlates)}</strong></div>
        </div>
        <div className="hub-oe-first-objectives">
          {firstObjectives.map(([label, side]) => <span key={label}>{label}: <strong>{firstSideLabel(side, teams)}</strong></span>)}
        </div>
      </section>
      <p className="hub-data-boundary">These are recorded Oracle’s Elixir statistics. Blank source cells remain unavailable (—); team gold differences sum the five recorded player-vs-opponent values.</p>
    </section>
  );
}

export function OracleReplayUnavailable({ gameNumber, teams }: {
  gameNumber: number;
  teams: { blue: SelectedTeam; red: SelectedTeam };
}) {
  const blueName = displayTeamName('blue', teams.blue);
  const redName = displayTeamName('red', teams.red);
  return (
    <section className="match-replay hub-oe-replay-empty" aria-label="Replay timeline">
      <header className="replay-heading"><div><span className="eyebrow mono">GAME {gameNumber}</span><h2>{blueName} <i>vs.</i> {redName}</h2></div><span className="replay-status" role="status">NO TIMELINE</span></header>
      <p className="replay-feed-note">Replay timeline — Oracle’s Elixir CSV records final game statistics, not timestamped replay events.</p>
    </section>
  );
}

export function MatchDataHub({ series, games, champions, draftState, insights, loading = false, macroGames = [] }: MatchDataHubProps) {
  const [query, setQuery] = useState('');
  const [yearFilter, setYearFilter] = useState('');
  const [regionFilter, setRegionFilter] = useState('');
  const [eventFilter, setEventFilter] = useState('');
  const [patchFilter, setPatchFilter] = useState('');
  const [tierFilter, setTierFilter] = useState<GridSeriesTierFilter>('all');
  const [sortMode, setSortMode] = useState<GridSeriesSortMode>('newest');
  const [selectedSeriesId, setSelectedSeriesId] = useState<string | null>(null);
  const [selectedGameKey, setSelectedGameKey] = useState<string | null>(null);
  const [coachOpen, setCoachOpen] = useState(false);
  const [coachTab, setCoachTab] = useState<CoachSection>('opponent');
  const draftWasActiveRef = useRef(false);
  const draftIsActive = draftState.phase === 'ban' || draftState.phase === 'pick';
  useEffect(() => {
    if (shouldAutoActivateLiveTab(draftWasActiveRef.current, draftIsActive)) {
      setCoachTab('live');
    }
    draftWasActiveRef.current = draftIsActive;
  }, [draftIsActive]);
  const [lineups, setLineups] = useState<Record<string, GridDraftLineup>>({});
  const [loadingGames, setLoadingGames] = useState<Record<string, boolean>>({});
  const [replayData, setReplayData] = useState<Record<string, LoadedReplayData | null>>({});
  const [loadingReplay, setLoadingReplay] = useState<Record<string, boolean>>({});
  const [replayErrors, setReplayErrors] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [oeBans, setOeBans] = useState<Map<string, { blue: string[]; red: string[] }>>(new Map());
  const [oeStatsByYear, setOeStatsByYear] = useState<Record<number, Map<string, OraclesGameStats>>>({});
  const [leaguepediaItemsByYear, setLeaguepediaItemsByYear] = useState<Record<number, Map<string, Map<number, RecordedGameItemBuild>>>>({});
  const championById = useMemo(() => new Map(champions.map((champion) => [champion.id, champion])), [champions]);
  const championIdByName = useMemo(
    () => new Map(champions.map((champion) => [champion.name.trim().toLowerCase(), champion.id] as const)),
    [champions],
  );
  const normalizedHub = useMemo(() => normalizeMatchHubSeries(series, games), [games, series]);
  const hubSeries = normalizedHub.series;
  const gamesBySeries = normalizedHub.gamesBySeries;
  const filterOptions = useMemo(() => listGridSeriesFilterOptions(hubSeries, gamesBySeries), [gamesBySeries, hubSeries]);
  const filteredSeries = useMemo(
    () => filterGridSeries(hubSeries, gamesBySeries, query, { year: yearFilter || undefined, region: regionFilter || undefined, event: eventFilter || undefined, patch: patchFilter || undefined, tier: tierFilter, sort: sortMode }),
    [eventFilter, gamesBySeries, hubSeries, patchFilter, query, regionFilter, sortMode, tierFilter, yearFilter],
  );
  const visibleGameCount = filteredSeries.reduce((count, item) => count + (gamesBySeries.get(item.seriesId)?.length ?? 0), 0);
  const selectedSeries = filteredSeries.find((item) => item.seriesId === selectedSeriesId) || null;
  const selectedSeriesGames = selectedSeries ? gamesBySeries.get(selectedSeries.seriesId) || [] : [];
  const selectedGame = selectedSeriesGames.find((game) => selectedSeries && gameKey(selectedSeries.seriesId, game.gameNumber) === selectedGameKey) || null;
  const selectedOeYear = selectedGame?.gameId.startsWith('oe:') ? Number(String(selectedGame.startedAt ?? '').slice(0, 4)) : undefined;
  const selectedGameYear = selectedGame?.startedAt ? Number(String(selectedGame.startedAt).slice(0, 4)) : undefined;
  const selectedLineup = selectedGame && selectedGameKey ? lineups[selectedGameKey] : undefined;
  const selectedSides = selectedGame ? getGridGameSides(selectedGame) : null;
  const selectedTeams = useMemo(() => {
    if (!selectedGame) return null;
    const sides = getGridGameSides(selectedGame);
    return {
      blue: createSelectedTeam(selectedGame, selectedLineup || EMPTY_LINEUP, 'blue', gridDataService.getTeamById(sides.blue.teamId)),
      red: createSelectedTeam(selectedGame, selectedLineup || EMPTY_LINEUP, 'red', gridDataService.getTeamById(sides.red.teamId)),
    };
  }, [selectedGame, selectedLineup]);
  const coachContext = useMemo(() => selectedSeries && selectedGame && selectedTeams
    ? buildMatchHubCoachContext(selectedSeries, selectedGame, selectedTeams)
    : null, [selectedGame, selectedSeries, selectedTeams]);
  const selectedDraftActions = useMemo<HubDraftActionSummary[]>(() => {
    if (!selectedGame || !selectedSides) return [];
    const sides = { blueTeamId: selectedSides.blue.teamId, redTeamId: selectedSides.red.teamId };
    // Replay-bundle actions carry GRID UUID champion ids (Series State
    // draftable ids), resolved to Data Dragon ids via the recorded
    // champion name. International games have no regional scouting
    // fallback, so this path must not drop them on the UUID shape.
    const replayActions = replayData[selectedGameKey || '']?.gameMetadata?.draftActions;
    const fromReplay = replayActions?.length
      ? resolveHubDraftActions(replayActions, sides, championIdByName)
      : [];
    if (fromReplay.length > 0) return fromReplay;
    const scoutingGame = insights?.draftTurnIndex?.scoutingGames?.find((entry) => entry.gameId === selectedGame.gameId);
    const fromScouting = resolveHubDraftActions(scoutingGame?.actions ?? [], sides, championIdByName);
    if (fromScouting.length > 0) return fromScouting;
    // Imported OE games outside the scouting window still carry recorded
    // per-side bans (names only; order within a side is the recorded order).
    const importedBans = oeBans.get(selectedGame.gameId);
    if (importedBans) {
      return (['blue', 'red'] as const).flatMap((side) => importedBans[side].map((name, index) => {
        const championId = championIdByName.get(name.trim().toLowerCase());
        return {
          sequenceNumber: index + 1,
          type: 'ban' as const,
          side,
          championId: championId ?? fallbackChampionIdForName(name),
          championName: name,
        };
      }));
    }
    return fromScouting;
  }, [championIdByName, insights, oeBans, replayData, selectedGame, selectedGameKey, selectedSides]);
  const selectedScoutingGame = insights?.draftTurnIndex?.scoutingGames?.find((entry) => entry.gameId === selectedGame?.gameId);
  const selectedItemBuildsByChampion = useMemo(() => {
    const builds = new Map<number, RecordedGameItemBuild>();
    for (const participant of selectedScoutingGame?.itemParticipants ?? []) {
      if (!participant.hasItemData || participant.itemNames.length === 0) continue;
      builds.set(participant.championId, {
        itemNames: participant.itemNames,
        source: participant.source === 'grid' || selectedScoutingGame?.source === 'grid' ? 'grid-inventory' : 'leaguepedia-cargo',
      });
    }
    const importedBuilds = selectedGameYear ? leaguepediaItemsByYear[selectedGameYear]?.get(selectedGame?.gameId ?? '') : undefined;
    for (const [championId, itemBuild] of importedBuilds ?? []) {
      if (!builds.has(championId)) builds.set(championId, itemBuild);
    }
    return builds;
  }, [leaguepediaItemsByYear, selectedGame?.gameId, selectedGameYear, selectedScoutingGame]);
  useEffect(() => {
    if (!selectedGame?.gameId.startsWith('oe:')) return;
    let cancelled = false;
    void gridDataService.getOraclesBans().then((bans) => {
      if (!cancelled) setOeBans(bans);
    });
    return () => { cancelled = true; };
  }, [selectedGame?.gameId]);
  useEffect(() => {
    if (!selectedGame?.gameId.startsWith('oe:') || !selectedOeYear || oeStatsByYear[selectedOeYear]) return;
    let cancelled = false;
    void gridDataService.getOraclesGameStats(selectedOeYear)
      .then((stats) => {
        if (!cancelled) setOeStatsByYear((current) => ({ ...current, [selectedOeYear]: stats }));
      });
    return () => { cancelled = true; };
  }, [oeStatsByYear, selectedGame?.gameId, selectedOeYear]);
  useEffect(() => {
    if (!selectedGame || !selectedGameYear || leaguepediaItemsByYear[selectedGameYear]) return;
    let cancelled = false;
    void gridDataService.getLeaguepediaGameItems(selectedGameYear).then((items) => {
      if (!cancelled) setLeaguepediaItemsByYear((current) => ({ ...current, [selectedGameYear]: items }));
    });
    return () => { cancelled = true; };
  }, [leaguepediaItemsByYear, selectedGame, selectedGameYear]);
  const selectedOeStats = selectedGame && selectedOeYear ? oeStatsByYear[selectedOeYear]?.get(selectedGame.gameId) : undefined;
  const selectedReplay = selectedGameKey ? replayData[selectedGameKey] : undefined;
  const selectedReplayLoading = selectedGameKey ? loadingReplay[selectedGameKey] || false : false;
  const selectedReplayError = selectedGameKey ? replayErrors[selectedGameKey] : undefined;
  const selectedMacroGame = selectedGame ? macroGames.find((entry) => entry.gameId === selectedGame.gameId) : undefined;
  const selectedWinner = selectedGame?.winnerTeamId === selectedGame?.team1Id ? selectedGame?.team1Name
    : selectedGame?.winnerTeamId === selectedGame?.team2Id ? selectedGame?.team2Name : '';

  const selectSeries = (item: GridSeries) => {
    setCoachOpen(false);
    setSelectedSeriesId(item.seriesId);
    setSelectedGameKey(null);
  };

  const requestReplay = (game: GridGame, key: string) => {
    if (loadingReplay[key]) return;
    setLoadingReplay((current) => ({ ...current, [key]: true }));
    setReplayErrors((current) => ({ ...current, [key]: '' }));
    void gridDataService.getReplayData(game.seriesId, game.gameId)
      .then((result) => setReplayData((current) => ({ ...current, [key]: result })))
      .catch(() => setReplayErrors((current) => ({ ...current, [key]: 'The replay bundle could not be read or did not match this GRID game.' })))
      .finally(() => setLoadingReplay((current) => ({ ...current, [key]: false })));
  };

  const selectGame = async (item: GridSeries, game: GridGame) => {
    const key = gameKey(item.seriesId, game.gameNumber);
    setSelectedSeriesId(item.seriesId);
    setSelectedGameKey(key);
    if (!lineups[key] && !loadingGames[key]) {
      setLoadingGames((current) => ({ ...current, [key]: true }));
      setErrors((current) => ({ ...current, [key]: '' }));
      void gridDataService.getDraftLineup(game.seriesId, game.gameNumber)
        .then((lineup) => setLineups((current) => ({ ...current, [key]: lineup })))
        .catch(() => setErrors((current) => ({ ...current, [key]: 'GRID roster data could not be loaded.' })))
        .finally(() => setLoadingGames((current) => ({ ...current, [key]: false })));
    }
    const replayUnavailable = replayData[key] === null || Boolean(replayErrors[key]);
    if (!game.gameId.startsWith('oe:') && (!Object.prototype.hasOwnProperty.call(replayData, key) || replayUnavailable) && !loadingReplay[key]) {
      requestReplay(game, key);
    }
  };

  const retrySelectedReplay = () => {
    if (selectedSeries && selectedGame && selectedGameKey && !selectedGame.gameId.startsWith('oe:')) {
      requestReplay(selectedGame, selectedGameKey);
    }
  };

  return (
    <section className="hub-page">
      <header className="hub-heading">
        <div>
          <span className="eyebrow mono">RIFT DRAFT · RESEARCH</span>
          <h1>Match Data Hub</h1>
          <p>Browse GRID and Oracle’s Elixir game records, inspect recorded stats, and open a replay when timestamped game data is available.</p>
        </div>
        <label className="search-wrap hub-search">
          <span className="visually-hidden">Search GRID series and games</span>
          <span className="search-icon" aria-hidden="true">⌕</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search teams, event, patch, or game" />
        </label>
      </header>

      {!loading && hubSeries.length > 0 && (
        <div className="hub-filters" role="group" aria-label="Filter pro series">
          <label className="hub-filter">
            <span>Year</span>
            <select value={yearFilter} onChange={(event) => setYearFilter(event.target.value)} aria-label="Filter by year">
              <option value="">All years</option>
              {filterOptions.years.map((year) => <option key={year} value={year}>{year}</option>)}
            </select>
          </label>
          <label className="hub-filter">
            <span>Region</span>
            <select value={regionFilter} onChange={(event) => setRegionFilter(event.target.value)} aria-label="Filter by region">
              <option value="">All regions</option>
              {filterOptions.regions.map((region) => <option key={region} value={region}>{region}</option>)}
            </select>
          </label>
          <label className="hub-filter">
            <span>Event</span>
            <select value={eventFilter} onChange={(event) => setEventFilter(event.target.value)} aria-label="Filter by event">
              <option value="">All events</option>
              {filterOptions.events.map((eventName) => <option key={eventName} value={eventName}>{eventName}</option>)}
            </select>
          </label>
          <label className="hub-filter">
            <span>Patch</span>
            <select value={patchFilter} onChange={(event) => setPatchFilter(event.target.value)} aria-label="Filter by patch">
              <option value="">All patches</option>
              {filterOptions.patches.map((patch) => <option key={patch} value={patch}>{formatPatchLabel(patch)}</option>)}
            </select>
          </label>
          <label className="hub-filter">
            <span>Tier</span>
            <select value={tierFilter} onChange={(event) => setTierFilter(event.target.value as GridSeriesTierFilter)} aria-label="Filter by tier">
              <option value="all">All tiers</option>
              <option value="tier1">Tier 1</option>
              <option value="tier2_plus">Tier 2+</option>
            </select>
          </label>
          <label className="hub-filter">
            <span>Sort</span>
            <select value={sortMode} onChange={(event) => setSortMode(event.target.value as GridSeriesSortMode)} aria-label="Sort series">
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="most-games">Most games</option>
            </select>
          </label>
        </div>
      )}

      {loading
        ? <section className="hub-empty" role="status"><h2>LOADING GRID DATA</h2></section>
        : hubSeries.length === 0
          ? <section className="hub-empty"><span className="hub-empty-mark" aria-hidden="true">R</span><h2>NO GRID MATCH DATA</h2><p>No series metadata is available from the configured GRID feed.</p></section>
          : <div className="hub-browser">
            <section className="hub-browser-pane hub-series-pane" aria-label="Pro series">
              <div className="hub-pane-heading"><h2>PRO SERIES</h2><span className="mono tabular-nums whitespace-nowrap">{filteredSeries.length} / {hubSeries.length} SERIES <i>·</i> {visibleGameCount} GAMES</span></div>
              <div className="hub-pane-list">
                {filteredSeries.length === 0
                  ? <p className="hub-pane-empty">No matches found. Try another search.</p>
                  : filteredSeries.slice(0, 300).map((item) => {
                    const itemGames = gamesBySeries.get(item.seriesId) || [];
                    const latestGame = itemGames.reduce<GridGame | undefined>((latest, game) => !latest || game.startedAt > latest.startedAt ? game : latest, undefined);
                    return (
                      <button type="button" className={`hub-series-option${selectedSeriesId === item.seriesId ? ' is-selected' : ''}`} key={item.seriesId} onClick={() => selectSeries(item)}>
                        <span className="hub-series-topline mono"><span>{item.stage || item.event}</span><span className={`hub-tier-badge hub-tier-${item.tier}`}>{item.tier === 'tier1' ? 'TIER 1' : 'TIER 2+'}</span><span>{itemGames.length} GAMES</span></span>
                        <strong>{item.teams}</strong>
                        <span className="hub-series-event">{item.event}</span>
                        <small className="mono">{[latestGame?.patch && `PATCH ${formatPatchLabel(latestGame.patch)}`, latestGame?.startedAt && Number.isFinite(Date.parse(latestGame.startedAt)) && new Date(latestGame.startedAt).toLocaleDateString()].filter(Boolean).join(' · ')}</small>
                      </button>
                    );
                  })}
                {filteredSeries.length > 300 && <p className="hub-pane-empty">Showing the first 300 matches — refine the search to find a series.</p>}
              </div>
            </section>

            <section className="hub-browser-pane hub-games-pane" aria-label="Games in selected series">
              <div className="hub-pane-heading"><h2>GAMES</h2>{selectedSeries && <span className="mono">{selectedSeriesGames.length}</span>}</div>
              {!selectedSeries
                ? <p className="hub-pane-empty">Select a series to view its recorded games.</p>
                : selectedSeriesGames.length === 0
                  ? <p className="hub-pane-empty">No game records are available for this series.</p>
                  : <div className="hub-pane-list">
                    {selectedSeriesGames.map((game) => {
                      const key = gameKey(selectedSeries.seriesId, game.gameNumber);
                      const sides = getGridGameSides(game);
                      const winner = game.winnerTeamId === game.team1Id ? game.team1Name
                        : game.winnerTeamId === game.team2Id ? game.team2Name : '';
                      return (
                        <button type="button" className={`hub-game-option${selectedGameKey === key ? ' is-selected' : ''}`} key={key} onClick={() => void selectGame(selectedSeries, game)}>
                          <span><strong>GAME {game.gameNumber}</strong><small>{game.patch ? `PATCH ${formatPatchLabel(game.patch)}` : 'PATCH UNRECORDED'}</small></span>
                          <span className="hub-game-option-teams">{sides.blue.name} <i>vs.</i> {sides.red.name}</span>
                          <small className="hub-game-option-meta mono">{[formatGameStart(game.startedAt), game.finished && winner && `${winner} WON`].filter(Boolean).join(' · ')}</small>
                          {loadingGames[key] && <small className="hub-game-loading" role="status">LOADING ROSTER…</small>}
                        </button>
                      );
                    })}
                  </div>}
            </section>

            <section className="hub-browser-pane hub-details-pane" aria-label="Selected game details">
              {!selectedGame || !selectedSides
                ? <div className="hub-details-empty"><span className="mono">GAME DETAILS</span><p>Select a game to inspect its recorded roster and available game details.</p></div>
                : <>
                  <header className="hub-details-header">
                    <span className="eyebrow mono">GAME {selectedGame.gameNumber} · {selectedGame.gameId.startsWith('oe:') ? 'ORACLE’S ELIXIR RECORD' : 'GRID RECORD'}</span>
                    <h2><span className="hub-side-badge hub-side-blue">BLUE</span> {selectedSides.blue.name} <span>vs.</span> {selectedSides.red.name} <span className="hub-side-badge hub-side-red">RED</span></h2>
                    <p className="mono">{[selectedGame.patch && `PATCH ${formatPatchLabel(selectedGame.patch)}`, formatGameStart(selectedGame.startedAt), selectedGame.finished && selectedWinner && `${selectedWinner} WON`].filter(Boolean).join(' · ')}</p>
                  </header>
                  {loadingGames[selectedGameKey || '']
                    ? <p className="hub-details-status" role="status">Loading recorded roster picks…</p>
                    : errors[selectedGameKey || '']
                      ? <p className="hub-details-status" role="alert">{errors[selectedGameKey || '']}</p>
                      : selectedLineup
                        ? <>
                          <div className="hub-lineup-teams">
                            {selectedTeams && <>
                              <GameLineup lineup={selectedLineup} side="blue" championById={championById} team={selectedTeams.blue} draftActions={selectedDraftActions} importedOrder={selectedGame.gameId.startsWith('oe:')} itemBuildsByChampion={selectedItemBuildsByChampion} />
                              <GameLineup lineup={selectedLineup} side="red" championById={championById} team={selectedTeams.red} draftActions={selectedDraftActions} importedOrder={selectedGame.gameId.startsWith('oe:')} itemBuildsByChampion={selectedItemBuildsByChampion} />
                            </>}
                          </div>
                          <p className="hub-data-boundary">Observed end-game item lists: {selectedItemBuildsByChampion.size}/{selectedLineup.blue.length + selectedLineup.red.length} picked champions. Missing lists are not treated as empty, and these records do not show purchase timing.</p>
                          {selectedGame.gameId.startsWith('oe:') && <p className="hub-data-boundary">Role order · OE — roster order follows recorded player roles, not a recorded B/R pick-turn sequence.</p>}
                          {selectedGame.gameId.startsWith('oe:') && (selectedOeYear && !oeStatsByYear[selectedOeYear]
                            ? <p className="hub-details-status" role="status">Loading Oracle’s Elixir game statistics…</p>
                            : selectedOeStats && selectedTeams
                              ? <OracleGameBreakdown stats={selectedOeStats} lineup={selectedLineup} teams={selectedTeams} championById={championById} />
                              : <p className="hub-details-status">Per-game Oracle’s Elixir statistics are unavailable for this record.</p>)}
                          <p className="hub-data-boundary">{getMatchHubDataBoundary()}</p>
                        </>
                        : <p className="hub-details-status">No roster data is available for this game.</p>}
                </>}
            </section>
          </div>}
      {selectedGame && selectedTeams && (selectedGame.gameId.startsWith('oe:')
        ? <OracleReplayUnavailable gameNumber={selectedGame.gameNumber} teams={selectedTeams} />
        : <ReplayStage
          game={selectedGame}
          teams={selectedTeams}
          lineup={selectedLineup || EMPTY_LINEUP}
          championById={championById}
          replayData={selectedReplay || null}
          replayLoading={selectedReplayLoading}
          replayError={selectedReplayError}
          onRetryReplay={retrySelectedReplay}
          macroGame={selectedMacroGame}
        />)}
      {coachContext && <CoachDrawer
        open={coachOpen}
        onOpenChange={setCoachOpen}
        tab={coachTab}
        onTabChange={setCoachTab}
        hasTeams
        state={draftState}
        game={null}
        reviewContext={selectedGame ? { game: selectedGame, gameMetadata: selectedReplay?.gameMetadata } : undefined}
        teams={coachContext.teams}
        insights={insights}
        selectedPatch={selectedGame?.patch || CURRENT_LIVE_PATCH}
        gridTeamIds={coachContext.gridTeamIds}
        lineups={coachContext.lineups}
        championById={championById}
        contextLabel={coachContext.label}
        scenarios={[]}
        canLockRecommendation={false}
        onLock={() => undefined}
      />}
      <footer className="hub-footer mono">SOURCE · GRID METADATA {series.length > 0 && `· ${series.length} SERIES`}</footer>
    </section>
  );
}