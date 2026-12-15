import { useEffect, useMemo, useRef, useState } from 'react';
import { gridDataService } from '../services/GridDataService.ts';
import { getChampionIconUrl, handleChampionIconError } from '../services/ChampionService.ts';
import { createSelectedTeam, filterGridSeries, getGridGameSides, groupGridGamesBySeries, resolveExplicitPlayerRoles } from '../services/MatchDataPresentation.ts';
import { CoachDrawer } from './CoachDrawer.tsx';
import { shouldAutoActivateLiveTab, type CoachSection } from './coachTabGuidance.ts';
import type { Champion } from '../types/Champion.ts';
import type { DraftState, SelectedTeam, TeamSide } from '../types/Draft.ts';
import type { DraftInsights } from '../services/DraftAnalysis.ts';
import type { GridDraftLineup, GridGame, GridSeries } from '../types/MatchData.ts';
import type { DraftMacroGame } from '../services/DraftTacticalAnalysis.ts';
import { TeamMark } from './TeamMark.tsx';
import { getMatchHubDataBoundary } from './draftFeedback.ts';
import { buildMatchHubCoachContext } from './matchHubCoachContext.ts';
import { resolveHubDraftActions, type HubDraftActionSummary } from './hubDraftActionSummary.ts';

export type { HubDraftActionSummary } from './hubDraftActionSummary.ts';
import { CURRENT_LIVE_PATCH, formatPatchLabel } from '../core/patchMeta.ts';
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

function GameLineup({ lineup, side, championById, team, draftActions = [] }: {
  lineup: GridDraftLineup;
  side: TeamSide;
  championById: Map<number, Champion>;
  team: SelectedTeam;
  draftActions?: HubDraftActionSummary[];
}) {
  const picks = resolveExplicitPlayerRoles(lineup[side]
    .filter((pick) => championById.has(pick.championId))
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
          if (!champion) return null;
          const role = pick.role;
          const pickOrder = pickOrderByChampion.get(pick.championId);
          return (
            <div className="hub-lineup-pick" key={`${pick.playerId}-${pick.championId}`}>
              <img src={getChampionIconUrl(champion)} alt="" onError={(event) => handleChampionIconError(event, champion)} />
              <div className="hub-lineup-copy">
                <span className="hub-lineup-champion">{champion.name}</span>
                {pick.playerName && <strong className="hub-lineup-player">{pick.playerName}</strong>}
                <small className={`hub-lineup-role${role ? '' : ' is-role-unassigned'}`} data-role-source={pick.roleSource} title={pick.roleSource === 'manual' ? 'Manual role override from curated roster file (not GRID API data)' : pick.roleSource === 'profile' ? 'Verified player-profile role from GRID Central Data (not a per-game lane assignment)' : role ? 'Explicit role from GRID data' : 'Warning: no explicit role in GRID data (missing-explicit-role)'}>{role || '⚠ ROLE UNASSIGNED'}{pickOrder !== undefined ? ` · PICK ${pickOrder}` : ''}</small>
              </div>
            </div>
          );
        })}
      <div className="hub-lineup-bans" aria-label={`${side} side bans`}>
        <span>{side === 'blue' ? 'BANS B1–B5' : 'BANS R1–R5'}</span>
        {bans.length > 0
          ? bans.map((ban, index) => {
            const champion = championById.get(ban.championId);
            return champion
              ? <span className="hub-lineup-ban" key={`${ban.championId}-${ban.sequenceNumber}`}><img src={getChampionIconUrl(champion)} alt="" onError={(event) => handleChampionIconError(event, champion)} /><small>{side === 'blue' ? 'B' : 'R'}{index + 1} · {champion.name}</small></span>
              : null;
          })
          : <small>Ban order not recorded for this game</small>}
      </div>
    </section>
  );
}

export function MatchDataHub({ series, games, champions, draftState, insights, loading = false, macroGames = [] }: MatchDataHubProps) {
  const [query, setQuery] = useState('');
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
  const championById = useMemo(() => new Map(champions.map((champion) => [champion.id, champion])), [champions]);
  const championIdByName = useMemo(
    () => new Map(champions.map((champion) => [champion.name.trim().toLowerCase(), champion.id] as const)),
    [champions],
  );
  const gamesBySeries = useMemo(() => groupGridGamesBySeries(games), [games]);
  const filteredSeries = useMemo(() => filterGridSeries(series, gamesBySeries, query), [gamesBySeries, query, series]);
  const selectedSeries = series.find((item) => item.seriesId === selectedSeriesId) || null;
  const selectedSeriesGames = selectedSeries ? gamesBySeries.get(selectedSeries.seriesId) || [] : [];
  const selectedGame = selectedSeriesGames.find((game) => gameKey(game.seriesId, game.gameNumber) === selectedGameKey) || null;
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
    return resolveHubDraftActions(scoutingGame?.actions ?? [], sides, championIdByName);
  }, [championIdByName, insights, replayData, selectedGame, selectedGameKey, selectedSides]);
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

  const requestReplay = (item: GridSeries, game: GridGame, key: string) => {
    if (loadingReplay[key]) return;
    setLoadingReplay((current) => ({ ...current, [key]: true }));
    setReplayErrors((current) => ({ ...current, [key]: '' }));
    void gridDataService.getReplayData(item.seriesId, game.gameId)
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
      void gridDataService.getDraftLineup(item.seriesId, game.gameNumber)
        .then((lineup) => setLineups((current) => ({ ...current, [key]: lineup })))
        .catch(() => setErrors((current) => ({ ...current, [key]: 'GRID roster data could not be loaded.' })))
        .finally(() => setLoadingGames((current) => ({ ...current, [key]: false })));
    }
    const replayUnavailable = replayData[key] === null || Boolean(replayErrors[key]);
    if ((!Object.prototype.hasOwnProperty.call(replayData, key) || replayUnavailable) && !loadingReplay[key]) {
      requestReplay(item, game, key);
    }
  };

  const retrySelectedReplay = () => {
    if (selectedSeries && selectedGame && selectedGameKey) {
      requestReplay(selectedSeries, selectedGame, selectedGameKey);
    }
  };

  return (
    <section className="hub-page">
      <header className="hub-heading">
        <div>
          <span className="eyebrow mono">RIFT DRAFT · RESEARCH</span>
          <h1>Match Data Hub</h1>
          <p>Inspect GRID game metadata and rosters, then open a time-scrubbable replay when a local replay bundle is available.</p>
        </div>
        <label className="search-wrap hub-search">
          <span className="visually-hidden">Search GRID series and games</span>
          <span className="search-icon" aria-hidden="true">⌕</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search teams, event, patch, or game" />
        </label>
      </header>

      {loading
        ? <section className="hub-empty" role="status"><h2>LOADING GRID DATA</h2></section>
        : series.length === 0
          ? <section className="hub-empty"><span className="hub-empty-mark" aria-hidden="true">R</span><h2>NO GRID MATCH DATA</h2><p>No series metadata is available from the configured GRID feed.</p></section>
          : <div className="hub-browser">
            <section className="hub-browser-pane hub-series-pane" aria-label="Pro series">
              <div className="hub-pane-heading"><h2>PRO SERIES</h2><span className="mono">{filteredSeries.length} / {series.length}</span></div>
              <div className="hub-pane-list">
                {filteredSeries.length === 0
                  ? <p className="hub-pane-empty">No matches found. Try another search.</p>
                  : filteredSeries.map((item) => {
                    const itemGames = gamesBySeries.get(item.seriesId) || [];
                    const latestGame = itemGames.reduce<GridGame | undefined>((latest, game) => !latest || game.startedAt > latest.startedAt ? game : latest, undefined);
                    return (
                      <button type="button" className={`hub-series-option${selectedSeriesId === item.seriesId ? ' is-selected' : ''}`} key={item.seriesId} onClick={() => selectSeries(item)}>
                        <span className="hub-series-topline mono"><span>{item.stage || item.event}</span><span>{itemGames.length} GAMES</span></span>
                        <strong>{item.teams}</strong>
                        <span className="hub-series-event">{item.event}</span>
                        <small className="mono">{[latestGame?.patch && `PATCH ${formatPatchLabel(latestGame.patch)}`, latestGame?.startedAt && Number.isFinite(Date.parse(latestGame.startedAt)) && new Date(latestGame.startedAt).toLocaleDateString()].filter(Boolean).join(' · ')}</small>
                      </button>
                    );
                  })}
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
                      const key = gameKey(game.seriesId, game.gameNumber);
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
                ? <div className="hub-details-empty"><span className="mono">GAME DETAILS</span><p>Select a game to inspect its GRID roster assignments.</p></div>
                : <>
                  <header className="hub-details-header">
                    <span className="eyebrow mono">GAME {selectedGame.gameNumber} · GRID RECORD</span>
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
                              <GameLineup lineup={selectedLineup} side="blue" championById={championById} team={selectedTeams.blue} draftActions={selectedDraftActions} />
                              <GameLineup lineup={selectedLineup} side="red" championById={championById} team={selectedTeams.red} draftActions={selectedDraftActions} />
                            </>}
                          </div>
                          <p className="hub-data-boundary">{getMatchHubDataBoundary()}</p>
                        </>
                        : <p className="hub-details-status">No roster data is available for this game.</p>}
                </>}
            </section>
          </div>}
      {selectedGame && selectedTeams && <ReplayStage
        game={selectedGame}
        teams={selectedTeams}
        lineup={selectedLineup || EMPTY_LINEUP}
        championById={championById}
        replayData={selectedReplay || null}
        replayLoading={selectedReplayLoading}
        replayError={selectedReplayError}
        onRetryReplay={retrySelectedReplay}
        macroGame={selectedMacroGame}
      />}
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