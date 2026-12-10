import { useMemo, useState } from 'react';
import { gridDataService } from '../services/GridDataService.ts';
import { getChampionIconUrl, handleChampionIconError } from '../services/ChampionService.ts';
import { createSelectedTeam, filterGridSeries, getGridGameSides, groupGridGamesBySeries, orderPlayersByDraftRole } from '../services/MatchDataPresentation.ts';
import { CoachDrawer } from './CoachDrawer.tsx';
import type { CoachSection } from './coachTabGuidance.ts';
import type { Champion } from '../types/Champion.ts';
import type { DraftState, SelectedTeam, TeamSide } from '../types/Draft.ts';
import type { DraftInsights } from '../services/DraftAnalysis.ts';
import type { GridDraftLineup, GridGame, GridSeries } from '../types/MatchData.ts';
import type { DraftMacroGame } from '../services/DraftTacticalAnalysis.ts';
import { TeamMark } from './TeamMark.tsx';
import { getMatchHubDataBoundary } from './draftFeedback.ts';
import { buildMatchHubCoachContext } from './matchHubCoachContext.ts';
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

function GameLineup({ lineup, side, championById, team }: {
  lineup: GridDraftLineup;
  side: TeamSide;
  championById: Map<number, Champion>;
  team: SelectedTeam;
}) {
  const picks = orderPlayersByDraftRole(lineup[side]
    .filter((pick) => championById.has(pick.championId))
    .map((pick) => ({
      ...pick,
      role: (team.players || []).find((player) => player.playerId === pick.playerId)?.role || pick.role,
      roleCandidates: championById.get(pick.championId)?.roles,
    })));
  const teamName = team.name || `${side.toUpperCase()} SIDE`;

  return (
    <section className={`hub-lineup-side hub-lineup-${side}`} aria-label={`${side} side recorded roster picks`}>
      <header className="hub-lineup-heading">
        <TeamMark team={{ name: teamName, region: team.region || '' }} compact />
        <div><h4>{teamName}</h4>{team.region && <small>{team.region}</small>}</div>
      </header>
      {picks.length === 0
        ? <p>No roster picks are recorded.</p>
        : picks.map((pick) => {
          const champion = championById.get(pick.championId);
          if (!champion) return null;
          const role = pick.role;
          return (
            <div className="hub-lineup-pick" key={`${pick.playerId}-${pick.championId}`}>
              <img src={getChampionIconUrl(champion)} alt="" onError={(event) => handleChampionIconError(event, champion)} />
              <div className="hub-lineup-copy">
                <span className="hub-lineup-champion">{champion.name}</span>
                {pick.playerName && <strong className="hub-lineup-player">{pick.playerName}</strong>}
                {role && <small className="hub-lineup-role">{role}</small>}
              </div>
            </div>
          );
        })}
    </section>
  );
}

export function MatchDataHub({ series, games, champions, draftState, insights, loading = false, macroGames = [] }: MatchDataHubProps) {
  const [query, setQuery] = useState('');
  const [selectedSeriesId, setSelectedSeriesId] = useState<string | null>(null);
  const [selectedGameKey, setSelectedGameKey] = useState<string | null>(null);
  const [coachOpen, setCoachOpen] = useState(false);
  const [coachTab, setCoachTab] = useState<CoachSection>('opponent');
  const [lineups, setLineups] = useState<Record<string, GridDraftLineup>>({});
  const [loadingGames, setLoadingGames] = useState<Record<string, boolean>>({});
  const [replayData, setReplayData] = useState<Record<string, LoadedReplayData | null>>({});
  const [loadingReplay, setLoadingReplay] = useState<Record<string, boolean>>({});
  const [replayErrors, setReplayErrors] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const championById = useMemo(() => new Map(champions.map((champion) => [champion.id, champion])), [champions]);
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
      blue: createSelectedTeam(selectedGame, selectedLineup || EMPTY_LINEUP, 'blue', gridDataService.getTeamById(sides.blue.teamId), new Map(champions.map((champion) => [champion.id, champion.roles]))),
      red: createSelectedTeam(selectedGame, selectedLineup || EMPTY_LINEUP, 'red', gridDataService.getTeamById(sides.red.teamId), new Map(champions.map((champion) => [champion.id, champion.roles]))),
    };
  }, [champions, selectedGame, selectedLineup]);
  const coachContext = useMemo(() => selectedSeries && selectedGame && selectedTeams
    ? buildMatchHubCoachContext(selectedSeries, selectedGame, selectedTeams)
    : null, [selectedGame, selectedSeries, selectedTeams]);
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
          <p>I can inspect GRID game metadata and rosters, then open a time-scrubbable replay when a local replay bundle is available.</p>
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
                        <small className="mono">{[latestGame?.patch && `PATCH ${latestGame.patch}`, latestGame?.startedAt && Number.isFinite(Date.parse(latestGame.startedAt)) && new Date(latestGame.startedAt).toLocaleDateString()].filter(Boolean).join(' · ')}</small>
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
                          <span><strong>GAME {game.gameNumber}</strong><small>{game.patch ? `PATCH ${game.patch}` : 'PATCH UNRECORDED'}</small></span>
                          <span className="hub-game-option-teams">{sides.blue.name} <i>vs.</i> {sides.red.name}</span>
                          <small className="hub-game-option-meta mono">{[game.startedAt && Number.isFinite(Date.parse(game.startedAt)) && new Date(game.startedAt).toLocaleDateString(), game.finished && winner && `${winner} WON`].filter(Boolean).join(' · ')}</small>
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
                    <h2>{selectedSides.blue.name} <span>vs.</span> {selectedSides.red.name}</h2>
                    <p className="mono">{[selectedGame.patch && `PATCH ${selectedGame.patch}`, selectedGame.startedAt && Number.isFinite(Date.parse(selectedGame.startedAt)) && new Date(selectedGame.startedAt).toLocaleDateString(), selectedGame.finished && selectedWinner && `${selectedWinner} WON`].filter(Boolean).join(' · ')}</p>
                  </header>
                  {loadingGames[selectedGameKey || '']
                    ? <p className="hub-details-status" role="status">Loading recorded roster picks…</p>
                    : errors[selectedGameKey || '']
                      ? <p className="hub-details-status" role="alert">{errors[selectedGameKey || '']}</p>
                      : selectedLineup
                        ? <>
                          <div className="hub-lineup-teams">
                            {selectedTeams && <>
                              <GameLineup lineup={selectedLineup} side="blue" championById={championById} team={selectedTeams.blue} />
                              <GameLineup lineup={selectedLineup} side="red" championById={championById} team={selectedTeams.red} />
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
        teams={coachContext.teams}
        insights={insights}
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