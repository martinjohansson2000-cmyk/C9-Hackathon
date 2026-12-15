import { Fragment, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import type { Champion } from '../types/Champion.ts';
import type { DraftState, SeriesGameState, TeamSide } from '../types/Draft.ts';
import type { GridGame } from '../types/MatchData.ts';
import type { DraftDecision } from '../services/DraftDecisionEngine.ts';
import type { DraftScenario } from '../services/DraftScenarioPlanner.ts';
import type { DraftInsights, TeamDraftProfile } from '../services/DraftAnalysis.ts';
import { gridDataService } from '../services/GridDataService.ts';
import type { ActiveRosterPlayer } from '../services/rosterResolver.ts';
import type { DraftScoutingAction } from '../services/DraftTurnHistory.ts';
import type { ReplayBundleDraftAction, ReplayGameMetadata } from '../domain/replay/ReplayBundle.ts';
import { useDraftStore } from '../store/useDraftStore.ts';
import type { TeamIdentity } from './TeamMark.tsx';
import { TeamMark } from './TeamMark.tsx';
import { getChampionIconUrl, getChampionSplashUrl } from '../services/ChampionService.ts';
import { buildTeamScoutingBrief, catalogueScoutingPicks, filterTrendEntriesByRole, laneGamesInSliceByChampion as restrictLaneGamesToSlice, listScoutingEvents, listScoutingPatches, listScoutingWindowYears, resolveCandidateRoles, scoutingRolePicksFromProfiles, selectScoutingPicksByRole, type ScoutingSideFilter, type ScoutingWindow, type TeamScoutingBrief } from '../core/teamScouting.ts';
import { DRAFT_ROLES, normalizeDraftRole } from '../core/draftCore.ts';
import { buildDraftApproach } from '../core/draftApproach.ts';
import { buildDraftApproachBoard } from '../core/draftApproachScouting.ts';
import { buildPatchMetaByChampion, buildPatchOverview, countPatchOverviewGamesByPatch, fitPatchImpactCalibration, formatPatchOverviewCauseDescription, formatPatchOverviewRoleFitNote, formatPatchLabel, formatPatchOptionLabel, isCurrentLivePatch, listPatchOverviewLeagues, listPatchOverviewPatches, normalizePatchKey, sortPatchOverviewMovers, sortPatchOverviewProjections, togglePatchOverviewMoverSort, togglePatchOverviewProjectionSort, togglePatchOverviewSort, type PatchMetaWindow, type PatchOverviewChampionMeta, type PatchOverviewMoverSort, type PatchOverviewMoverSortField, type PatchOverviewProjectionSort, type PatchOverviewProjectionSortField, type PatchOverviewSort, type PatchOverviewSortField } from '../core/patchMeta.ts';
import { loadPatchBalanceFeed } from '../core/patchBalanceFeed.ts';
import { isIntentPreservingAlternative } from '../services/DraftIntent.ts';
import { buildLiveDraftPreview } from './liveDraftPreview.ts';
import { COACH_TABS, getCoachTabGuidance, type CoachSection } from './coachTabGuidance.ts';
import {
  formatArchivePickCoverage,
  formatBanEvidence,
  formatCurrentPatchCoverage,
  getLookaheadLabel,
  getRecommendationOptionLabel,
  getRoleSlotPresentation,
  scenarioSideLabel,
} from './draftFeedback.ts';

type CoachTab = CoachSection;

interface CoachDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tab: CoachTab;
  onTabChange: (tab: CoachTab) => void;
  hasTeams: boolean;
  state: DraftState;
  game: SeriesGameState | null;
  reviewContext?: {
    game: GridGame;
    gameMetadata?: ReplayGameMetadata;
  };
  teams: { blue: TeamIdentity; red: TeamIdentity };
  insights: DraftInsights | null;
  selectedPatch: string;
  patchOptions?: string[];
  gridTeamIds: Partial<Record<TeamSide, string>>;
  lineups: Record<string, Array<{ playerId: string; name: string; role: string }>>;
  championById: Map<number, Champion>;
  contextLabel?: string;
  decision?: DraftDecision;
  scenarios: DraftScenario[];
  canLockRecommendation: boolean;
  policySnapshotStatus?: string;
  onLock: (championId: number) => void;
}

type CoachContentProps = CoachDrawerProps;

const TABS = COACH_TABS;
const PATCH_BALANCE_FEED = loadPatchBalanceFeed();

const drawerEase = [0.16, 1, 0.3, 1] as const;
const liveContentVariants: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.05, delayChildren: 0.1 } },
};
const liveSectionVariants: Variants = {
  hidden: { opacity: 0, y: 10 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.24 } },
};
const recommendationListVariants: Variants = {
  hidden: { opacity: 1 },
  visible: { opacity: 1, transition: { staggerChildren: 0.06 } },
};
const recommendationCardVariants: Variants = {
  hidden: { opacity: 0, y: 14 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.24 } },
};

function opposingSide(side: TeamSide): TeamSide {
  return side === 'blue' ? 'red' : 'blue';
}

function makeDraftApproachContext(
  { insights, gridTeamIds, teams, state, championById, lineups, selectedPatch }: CoachContentProps,
  options: { coachingSide?: TeamSide } = {},
) {
  const effectiveSide = options.coachingSide ?? state.userSide;
  const opponentSide = opposingSide(effectiveSide);
  const opponentTeam = teams[opponentSide];
  const coachedTeam = teams[effectiveSide];
  const opponentTeamId = gridTeamIds[opponentSide];
  const coachedTeamId = gridTeamIds[effectiveSide];
  const opponentProfile = opponentTeamId ? insights?.teams[opponentTeamId] : undefined;
  const coachedTeamProfile = coachedTeamId ? insights?.teams[coachedTeamId] : undefined;
  const opponentRosterIntelligence = opponentTeamId ? insights?.rosterIntelligence?.teams[opponentTeamId] : undefined;
  const opponentRoster = opponentRosterIntelligence
    ? opponentRosterIntelligence.activeRoster.map(({ playerId, role }) => ({ playerId, role }))
    : lineups[opponentTeamId || ''];
  const opponentBrief = buildTeamScoutingBrief(insights?.draftTurnIndex, opponentTeamId, { side: 'all', window: 'latest-patch', patch: selectedPatch });
  const coachedTeamBrief = buildTeamScoutingBrief(insights?.draftTurnIndex, coachedTeamId, { side: 'all', window: 'latest-patch', patch: selectedPatch });
  const indexedGames = insights?.draftTurnIndex?.scoutingGames ?? [];
  const selectedPatchLabel = formatPatchLabel(selectedPatch);
  const selectedPatchGames = indexedGames.filter((game) => formatPatchLabel(game.patch) === selectedPatchLabel);
  const emptySelectedPatchMeta = (leagues: readonly string[] = [], minimumPatchGames = 10): PatchMetaWindow => ({
    activePatch: selectedPatch,
    patches: [selectedPatchLabel],
    patchWindow: `Patch ${selectedPatchLabel} · no indexed drafts`,
    cohortLabel: `0 indexed Patch ${selectedPatchLabel} games${leagues.length ? ` across ${leagues.join('/')}` : ''}`,
    leagues: [...leagues],
    patchGamesTotal: 0,
    minimumPatchGames,
    usedFallback: false,
    champions: {},
  });
  const builtSelectedPatchMeta = insights?.draftTurnIndex?.scoutingGames
    ? buildPatchMetaByChampion(selectedPatchGames, insights.draftTurnIndex.patchesByRecency ?? [], {
      activePatch: selectedPatch,
      leagues: insights.patchMetaByChampion?.leagues,
      scope: 'current',
    })
    : undefined;
  const providedSelectedPatchMeta = insights?.patchMetaByChampion?.patches.length === 1
    && formatPatchLabel(insights.patchMetaByChampion.patches[0]) === selectedPatchLabel
    ? insights.patchMetaByChampion
    : undefined;
  const patchMetaByChampion = builtSelectedPatchMeta?.patches.length
    ? builtSelectedPatchMeta
    : providedSelectedPatchMeta
      ?? emptySelectedPatchMeta(
        builtSelectedPatchMeta?.leagues ?? insights?.patchMetaByChampion?.leagues ?? [],
        builtSelectedPatchMeta?.minimumPatchGames ?? insights?.patchMetaByChampion?.minimumPatchGames ?? 10,
      );
  const opponentScoutingGames = indexedGames.filter((scoutingGame) => scoutingGame.actions.some((action) => action.teamId === opponentTeamId)
    && formatPatchLabel(scoutingGame.patch) === selectedPatchLabel);
  const approach = buildDraftApproach({
    opponentBrief,
    coachedTeamBrief,
    opponentProfile,
    coachedTeamProfile,
    opponentRoster,
    opponentPlayerHistory: insights?.rosterIntelligence?.playersById,
    opponentScoutingGames,
    tacticalEvidence: insights?.draftTacticalEvidence,
    macroGames: insights?.macroGames,
    patchMetaByChampion,
    matchupMatrix: insights?.matchupMatrix,
    opponentTeamName: opponentTeam.name,
    coachedTeamName: coachedTeam.name,
    coachingSide: effectiveSide,
    championById,
  });
  return {
    opponentSide,
    opponentTeam,
    coachedTeam,
    opponentTeamId,
    coachedTeamId,
    opponentRoster,
    rosterContinuityBadge: opponentRosterIntelligence?.continuityBadge
      ?? (opponentRoster?.length ? `${opponentRoster.length} recorded roster players · active five unverified` : 'Active GRID roster unavailable'),
    approach,
    patchMetaByChampion,
  };
}

export function CoachDrawer(props: CoachDrawerProps) {
  const { open, onOpenChange, tab, onTabChange, teams, hasTeams, state, game, reviewContext, contextLabel } = props;
  const setCoachingSide = useDraftStore((store) => store.setCoachingSide);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onOpenChange(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) return;

    const root = document.documentElement;
    const body = document.body;
    const previousRootOverflow = root.style.overflow;
    const previousBodyOverflow = body.style.overflow;

    root.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    return () => {
      root.style.overflow = previousRootOverflow;
      body.style.overflow = previousBodyOverflow;
    };
  }, [open]);

  const tabGuidance = getCoachTabGuidance(tab, {
    hasTeams,
    gameStatus: reviewContext?.game.finished ? 'complete' : game?.status ?? null,
    actionCount: reviewContext?.game.finished
      ? reviewContext.gameMetadata?.draftActions?.length ?? 0
      : state.history.length,
  });

  return (
    <>
      {!open && <button className="coach-trigger mono" type="button" onClick={() => onOpenChange(true)} aria-label="Open coach drawer">OPEN <span aria-hidden="true">←</span></button>}
      <AnimatePresence>
        {open && (
          <motion.div
            className="coach-overlay"
            role="presentation"
            onMouseDown={(event) => event.target === event.currentTarget && onOpenChange(false)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3, ease: 'easeInOut' }}
          >
            <motion.aside
              className="coach-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Coach workspace"
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'tween', ease: drawerEase, duration: 0.5 }}
            >
              <button className="coach-close-tab mono" type="button" onClick={() => onOpenChange(false)} aria-label="Close coach drawer">
                CLOSE <span aria-hidden="true">→</span>
              </button>
              <header className="coach-header">
                <div className="coach-title">
                  {hasTeams ? <>
                    <span className={`coach-side-dot ${state.userSide}`} />
                    <span className="eyebrow mono">COACHING · {state.userSide.toUpperCase()} SIDE</span>
                    <strong>{teams[state.userSide].name}</strong>
                    {contextLabel && <small className="coach-match-context mono">{contextLabel}</small>}
                  </> : <span className="eyebrow mono">COACHING · WAITING FOR TEAMS</span>}
                </div>
                <div className="coach-tabs" role="tablist" aria-label="Coach sections">
                  {TABS.map((item) => (
                    <button
                      key={item.id}
                      id={`coach-tab-${item.id}`}
                      type="button"
                      role="tab"
                      aria-controls="coach-panel-content"
                      aria-selected={tab === item.id}
                      className={tab === item.id ? 'coach-tab is-active' : 'coach-tab'}
                      onClick={() => onTabChange(item.id)}
                    >{item.label}</button>
                  ))}
                </div>
                {hasTeams && <div className="coaching-side-switch" aria-label="Coaching side">
                  {(['blue', 'red'] as const).map((side) => (
                    <button key={side} type="button" aria-pressed={state.userSide === side} className={state.userSide === side ? `side-switch ${side} is-active` : 'side-switch'} onClick={() => setCoachingSide(side)}>{side.toUpperCase()}</button>
                  ))}
                </div>}
              </header>

              <div className="coach-content" id="coach-panel-content" role="tabpanel" aria-labelledby={`coach-tab-${tab}`}>
                {tabGuidance
                  ? <div className="coach-waiting" role="status"><h1>{tabGuidance.title}</h1><p>{tabGuidance.message}</p></div>
                  : tab === 'opponent' ? <PreGameContent {...props} />
                    : tab === 'patch-overview' ? <PatchOverviewContent {...props} />
                      : tab === 'approach' ? <DraftApproachContent {...props} />
                        : tab === 'live' ? <LiveContent {...props} />
                          : <ReviewContent {...props} />}
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function PatchOverviewContent({ insights, selectedPatch, patchOptions: knownPatchOptions, championById }: CoachContentProps) {
  const games = insights?.draftTurnIndex?.scoutingGames ?? [];
  const patchesByRecency = insights?.draftTurnIndex?.patchesByRecency ?? [];
  const gamesByPatch = useMemo(() => countPatchOverviewGamesByPatch(games), [games]);
  const rolePicks = useMemo(() => scoutingRolePicksFromProfiles(insights?.teams ?? {}), [insights?.teams]);
  const [patchFilter, setPatchFilter] = useState(() => formatPatchLabel(selectedPatch));
  const [leagueFilter, setLeagueFilter] = useState('GLOBAL');
  const [sideFilter, setSideFilter] = useState<'all' | 'blue' | 'red'>('all');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [sortMode, setSortMode] = useState<PatchOverviewSort>('presence');
  const [hasManuallySortedTable, setHasManuallySortedTable] = useState(false);
  const [projectionSortMode, setProjectionSortMode] = useState<PatchOverviewProjectionSort>('expected-impact');
  const [hasManuallySortedProjection, setHasManuallySortedProjection] = useState(false);
  const [moverSortMode, setMoverSortMode] = useState<PatchOverviewMoverSort>('magnitude');
  const [expandedMoverKey, setExpandedMoverKey] = useState<string | null>(null);
  const [expandedProjectionKey, setExpandedProjectionKey] = useState<string | null>(null);
  const patchOptions = useMemo(
    () => listPatchOverviewPatches(games, patchesByRecency, selectedPatch, [...Object.keys(PATCH_BALANCE_FEED), ...(knownPatchOptions ?? [])]),
    [games, knownPatchOptions, patchesByRecency, selectedPatch],
  );
  const leagueOptions = useMemo(() => listPatchOverviewLeagues(games), [games]);

  useEffect(() => setPatchFilter(formatPatchLabel(selectedPatch)), [selectedPatch]);
  useEffect(() => {
    if (patchFilter && !patchOptions.includes(patchFilter)) setPatchFilter(formatPatchLabel(selectedPatch) || patchOptions[0] || '');
  }, [patchFilter, patchOptions, selectedPatch]);
  useEffect(() => {
    if (leagueFilter !== 'GLOBAL' && !leagueOptions.includes(leagueFilter)) setLeagueFilter('GLOBAL');
  }, [leagueFilter, leagueOptions]);

  const patchCalibration = useMemo(() => fitPatchImpactCalibration(games, PATCH_BALANCE_FEED, { cohortLeague: leagueFilter }), [games, leagueFilter]);
  const overview = useMemo(() => buildPatchOverview(games, patchesByRecency, {
    patch: patchFilter || selectedPatch,
    league: leagueFilter,
    role: roleFilter,
    side: sideFilter,
    sort: sortMode,
    championById,
    patchBalanceFeed: PATCH_BALANCE_FEED,
    impactCalibration: patchCalibration,
    rolePicks,
  }), [championById, games, leagueFilter, patchCalibration, patchFilter, patchesByRecency, roleFilter, rolePicks, selectedPatch, sideFilter, sortMode]);
  const fallbackReferencePatch = overview.patchGamesTotal === 0 ? overview.previousPatch : undefined;

  const moverSortDirection = (mode: PatchOverviewMoverSort): 'asc' | 'desc' => mode.endsWith('-asc') ? 'asc' : 'desc';
  const renderMoverSortHeader = (field: PatchOverviewMoverSortField, label: string) => {
    const active = moverSortMode.startsWith(`${field}-`);
    const direction = moverSortDirection(moverSortMode);
    const directionLabel = direction === 'desc' ? 'descending' : 'ascending';
    return <th scope="col" aria-sort={active ? directionLabel : 'none'} key={field}>
      <button type="button" className={`patch-overview-sort-button type-table-header${active ? ' is-active' : ''}`} aria-label={`Sort meta movers by ${label} ${active ? directionLabel : 'descending'}`} onClick={() => setMoverSortMode((current) => togglePatchOverviewMoverSort(current, field))}>
        {label}<span aria-hidden="true">{active ? direction === 'desc' ? ' ↓' : ' ↑' : ' ↕'}</span>
      </button>
    </th>;
  };
  const projectionSortDirection = (mode: PatchOverviewProjectionSort): 'asc' | 'desc' => mode.endsWith('-asc') ? 'asc' : 'desc';
  const projectionSortField = (mode: PatchOverviewProjectionSort): PatchOverviewProjectionSortField =>
    (mode.endsWith('-asc') ? mode.slice(0, -4) : mode) as PatchOverviewProjectionSortField;
  const renderProjectionSortButton = (field: PatchOverviewProjectionSortField, label: string) => {
    const active = projectionSortField(projectionSortMode) === field;
    const direction = projectionSortDirection(projectionSortMode);
    const directionLabel = direction === 'desc' ? 'descending' : 'ascending';
    return <button key={field} type="button" className={`patch-overview-sort-button type-table-header${active ? ' is-active' : ''}`} aria-label={`Sort predicted patch effects by ${label} ${active ? directionLabel : 'descending'}`} onClick={() => {
        setProjectionSortMode((current) => togglePatchOverviewProjectionSort(current, field, hasManuallySortedProjection));
        setHasManuallySortedProjection(true);
      }}>
        {label}<span aria-hidden="true">{active ? direction === 'desc' ? ' ↓' : ' ↑' : ' ↕'}</span>
      </button>;
  };
  const renderMovers = (entries: PatchOverviewChampionMeta[], direction: 'rising' | 'falling') => <div className="patch-overview-mover-table-wrap"><table className="patch-overview-mover-table">
    <thead><tr><th scope="col">#</th>{renderMoverSortHeader('role', 'CHAMPION / ROLE')}{renderMoverSortHeader('projected-presence', 'PROJECTED PRESENCE %')}</tr></thead>
    <tbody>{entries.length === 0
      ? <tr><td colSpan={3} className="empty-note">{overview.previousPatch ? 'No presence movement in this slice.' : 'No prior indexed patch is available for comparison.'}</td></tr>
      : sortPatchOverviewMovers(entries, moverSortMode).slice(0, 10).flatMap((entry, index) => {
        const key = `${direction}-${entry.championId}`;
        const panelId = `patch-overview-mover-detail-${key}`;
        const isExpanded = expandedMoverKey === key;
        const projectedPresence = Number.isFinite(entry.projectedPresenceRate)
          ? Math.max(0, Math.min(100, entry.projectedPresenceRate))
          : 0;
        return [
          <tr key={`mover-${key}`}>
            <td className="mono">#{index + 1}</td>
            <td><button
              type="button"
              className="patch-overview-mover-champion-button"
              aria-label={`${isExpanded ? 'Hide' : 'Show'} expected presence details for ${entry.championName}`}
              aria-expanded={isExpanded}
              aria-controls={panelId}
              onClick={() => setExpandedMoverKey(isExpanded ? null : key)}
            ><span className="patch-overview-mover-champion"><ScoutingPortrait championId={entry.championId} championById={championById} /><span><strong title={entry.championName}>{entry.championName}</strong><span className="patch-overview-role-badges">{entry.roles.length
              ? entry.roles.map((role) => <b className="mono" key={role}>{role.toUpperCase()}</b>)
              : <b className="mono">ROLE UNASSIGNED</b>}</span></span></span><span className="patch-overview-mover-disclosure" aria-hidden="true">{isExpanded ? '−' : '+'}</span></button></td>
            <td><div className={`patch-overview-mover-presence ${direction}`}>
              <strong className="mono">{projectedPresence.toFixed(1)}%</strong>
              <span className="patch-overview-mover-presence-track" role="img" aria-label={`${entry.championName} expected presence ${projectedPresence.toFixed(1)} percent`}><i style={{ width: `${projectedPresence}%` }} /></span>
              <small className="mono">PATCH SAMPLE</small>
            </div></td>
          </tr>,
          <tr id={panelId} key={`detail-row-${key}`} className={`patch-overview-mover-detail-row${isExpanded ? ' is-open' : ''}`} aria-hidden={!isExpanded}>
            <td colSpan={3}><AnimatePresence initial={false}>{isExpanded && <motion.div
              className="patch-overview-mover-detail"
              role="region"
              aria-label={`${entry.championName} expected presence causes`}
              initial={{ height: 0, opacity: 0, y: -4 }}
              animate={{ height: 'auto', opacity: 1, y: 0 }}
              exit={{ height: 0, opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
            >
              <div className="patch-overview-mover-detail-heading"><strong>{entry.championName} · Expected presence</strong><span className="mono">{projectedPresence.toFixed(1)}%</span></div>
              <p className="patch-overview-detail-copy">{entry.patchGamesTotal > 0
                ? 'Presence is measured from indexed drafts on this patch. Balance-feed entries below are model signals, not proof of match causality.'
                : 'Presence is modeled from the last recorded pro baseline and tracked patch changes; it is not an observed result.'}</p>
              {entry.projectionCauses.length
                ? <ul>{entry.projectionCauses.map((cause, causeIndex) => <li key={`${cause.patch}-${cause.kind}-${cause.coachTag}-${causeIndex}`}>
                  <span className="mono whitespace-nowrap">Patch {formatPatchLabel(cause.patch)}</span>
                  <span>{formatPatchOverviewCauseDescription(cause, entry.championName)}</span>
                  {cause.estimatedShiftPp !== undefined && <strong className={`mono whitespace-nowrap ${cause.estimatedShiftPp > 0 ? 'rising' : cause.estimatedShiftPp < 0 ? 'falling' : ''}`}>{cause.estimatedShiftPp > 0 ? '+' : ''}{cause.estimatedShiftPp.toFixed(1)} pp estimated</strong>}
                </li>)}</ul>
                : <span className="patch-overview-mover-no-cause">No champion-specific balance-feed change is linked to this presence value.</span>}
              <p className="patch-overview-detail-copy">{entry.proImpactNote}</p>
            </motion.div>}</AnimatePresence></td>
          </tr>,
        ];
      })}</tbody>
  </table></div>;

  const sortHeaderField = (mode: PatchOverviewSort): string => mode === 'role-asc' || mode === 'role-desc'
    ? 'role'
    : mode.endsWith('-asc') ? mode.slice(0, -4) : mode;
  const sortHeaderDirection = (mode: PatchOverviewSort): 'asc' | 'desc' => mode === 'role-asc' || mode.endsWith('-asc') ? 'asc' : 'desc';
  const renderSortHeader = (field: PatchOverviewSortField, label: string) => {
    const active = sortHeaderField(sortMode) === field;
    const direction = sortHeaderDirection(sortMode);
    const directionLabel = direction === 'desc' ? 'descending' : 'ascending';
    return <th scope="col" aria-sort={active ? directionLabel : 'none'} key={field}>
      <button type="button" className={`patch-overview-sort-button type-table-header${active ? ' is-active' : ''}`} aria-label={`Sort by ${label} ${active ? directionLabel : 'descending'}`} onClick={() => {
        setSortMode((current) => togglePatchOverviewSort(current, field, hasManuallySortedTable));
        setHasManuallySortedTable(true);
      }}>
        {label}<span aria-hidden="true">{active ? direction === 'desc' ? ' ↓' : ' ↑' : ' ↕'}</span>
      </button>
    </th>;
  };

  return (
    <div className="coach-page patch-overview-page">
      <header className="patch-overview-heading">
        <div><span className="eyebrow mono">PATCH OVERVIEW · META PULSE</span><h1 className="type-page-title">{overview.patch ? `Patch ${formatPatchLabel(overview.patch)}` : 'Patch meta'}</h1>
          <p className="mono">{overview.patchGamesTotal} ELIGIBLE GAMES · {overview.league === 'GLOBAL' ? 'GLOBAL' : overview.league} COHORT</p></div>
        <span className="patch-overview-selected mono">SETUP PATCH · {formatPatchLabel(selectedPatch) || 'NO PATCH'}</span>
      </header>
      <p className="patch-overview-follow-note">Patch Overview starts on the Setup patch. Switching this local filter does not change Setup or Draft Approach.</p>

      <section className="patch-overview-filters" aria-label="Patch Overview filters">
        <label><span>PATCH</span><select aria-label="Patch overview patch filter" value={patchFilter} onChange={(event) => setPatchFilter(event.target.value)}>
          {patchOptions.length ? patchOptions.map((patch) => <option key={patch} value={patch}>PATCH {formatPatchOptionLabel(patch, gamesByPatch)}</option>) : <option value="">No indexed patches</option>}
        </select></label>
        <label><span>REGION / LEAGUE</span><select aria-label="Patch overview league filter" value={leagueFilter} onChange={(event) => setLeagueFilter(event.target.value)}>
          <option value="GLOBAL">Global</option>{leagueOptions.map((league) => <option key={league} value={league}>{league}</option>)}
        </select></label>
        <label><span>MAP SIDE</span><select aria-label="Patch overview map side filter" value={sideFilter} onChange={(event) => setSideFilter(event.target.value as 'all' | 'blue' | 'red')}>
          <option value="all">ALL</option><option value="blue">BLUE</option><option value="red">RED</option>
        </select></label>
      </section>

      <section className="patch-overview-pulse" aria-label="Patch pulse and balance indicators">
        <div className="patch-overview-pulse-main">
          <div className="patch-overview-pulse-title"><span className="eyebrow mono">PATCH PULSE</span><strong>{overview.patchGamesTotal} <small>GAMES</small></strong></div>
          <div className="patch-overview-side-rates">
            <span className="mono blue">BLUE {overview.blueWinRate.toFixed(1)}%</span>
            <div className="patch-overview-win-track" role="img" aria-label={`Blue side win rate ${overview.blueWinRate.toFixed(1)} percent; Red side win rate ${overview.redWinRate.toFixed(1)} percent`}>
              <i className="blue" style={{ width: `${overview.blueWinRate}%` }} /><i className="red" style={{ width: `${overview.redWinRate}%` }} />
            </div>
            <span className="mono red">RED {overview.redWinRate.toFixed(1)}%</span>
          </div>
          <small className="patch-overview-outcome-note">{overview.blueOutcomeGames ? `${overview.blueOutcomeGames} games with recorded winners` : 'No recorded outcomes in this slice'}</small>
        </div>
        <div className="patch-overview-balance" aria-label="Patch balance changes">
          <span className="eyebrow mono">BALANCE FEED · {formatPatchLabel(overview.patch) || 'NO PATCH'}</span>
          {overview.balanceChanges.length || overview.systemShifts.length
            ? <div className="patch-overview-badges">
              {overview.balanceChanges.map((change) => <span className={`patch-overview-badge ${change.direction}`} key={`champ-${change.championId}`}>
                <b>{change.direction.replace('_', ' ').toUpperCase()}</b> {championById.get(change.championId)?.name ?? `Champion ${change.championId}`} · {change.coachTag}
              </span>)}
              {overview.systemShifts.map((shift, index) => <span className="patch-overview-badge system" key={`system-${index}`}>
                <b>{shift.direction.replace('_', ' ').toUpperCase()}</b> {shift.coachTag}
              </span>)}
            </div>
            : <span className="patch-overview-no-balance">No verified champion or system changes loaded for this patch.</span>}
        </div>
      </section>

      {overview.patchGamesTotal === 0 && <aside className="patch-overview-fallback" role="status">
        <strong className="mono">0G PATCH FALLBACK</strong>
        <span>{fallbackReferencePatch
          ? `${formatPatchLabel(fallbackReferencePatch)} → ${formatPatchLabel(overview.patch)} · ${patchCalibration.mode}`
          : `NO POPULATED REFERENCE → ${formatPatchLabel(overview.patch)} · ${patchCalibration.mode}`}</span>
      </aside>}

      {overview.patchGamesTotal > 0 && <section className="patch-overview-movers-section" aria-label="Meta movers">
        <div className="patch-overview-movers-heading">
          <div className="patch-overview-section-heading"><span>META MOVERS</span><small className="mono">PICKS ONLY · {overview.previousPatch ? `VS ${formatPatchLabel(overview.previousPatch)}` : 'NO PRIOR PATCH'}</small></div>
        </div>
        <div className="patch-overview-mover-columns">
          <article><header><span>RISING PRESENCE</span><small className="mono">TOP +PP · PICKS ONLY</small></header>{renderMovers(overview.risers, 'rising')}</article>
          <article><header><span>FALLING PRESENCE</span><small className="mono">TOP −PP · PICKS ONLY</small></header>{renderMovers(overview.fallers, 'falling')}</article>
        </div>
      </section>}

      {overview.patchGamesTotal === 0 && <section className="patch-overview-projection-section" aria-label="Predicted patch effects">
        <div className="patch-overview-projection-heading">
          <div className="patch-overview-section-heading"><span>PREDICTED PATCH EFFECTS</span><small className="mono">CHAMPION-BY-CHAMPION · {overview.champions.length} CHAMPIONS · {patchCalibration.mode} · WALK-FORWARD {overview.projectionBacktest.confidenceTier.toUpperCase()} · {overview.projectionBacktest.forecastCount} FORECASTS</small></div>
        </div>
        <p className="patch-overview-projection-note type-helper">No professional games have been recorded on patch {formatPatchLabel(overview.patch)} yet, so these are pre-patch estimates—not observed match results. Duo-partner buffs, series-depth role demand, and walk-forward calibration inform the projections.</p>
        <div className="patch-overview-role-filter" role="group" aria-label="Patch Overview role filters; click the active role again to clear">
          {DRAFT_ROLES.map((role) => {
            const value = role.toUpperCase();
            return <button key={value} type="button" aria-pressed={roleFilter === value} className={`${roleFilter === value ? 'scouting-filter is-active' : 'scouting-filter'} type-badge`} onClick={() => setRoleFilter((current) => current === value ? 'ALL' : value)}>{value}</button>;
          })}
        </div>
        {overview.champions.length === 0
          ? <p className="empty-note">No champion catalog or historical pro entries are available for this slice.</p>
          : <div className="patch-overview-projection-table-wrap"><table className="patch-overview-projection-table">
            <thead><tr>
              <th scope="col" aria-sort={projectionSortField(projectionSortMode) === 'champion' ? projectionSortDirection(projectionSortMode) === 'desc' ? 'descending' : 'ascending' : 'none'}>{renderProjectionSortButton('champion', 'CHAMPION')}</th>
              <th scope="col" aria-sort={projectionSortField(projectionSortMode) === 'projected-presence' ? projectionSortDirection(projectionSortMode) === 'desc' ? 'descending' : 'ascending' : projectionSortField(projectionSortMode) === 'expected-impact' ? projectionSortDirection(projectionSortMode) === 'desc' ? 'descending' : 'ascending' : 'none'}>
                <div className="patch-overview-projection-metric-heading">
                  {renderProjectionSortButton('projected-presence', 'PROJECTED PRESENCE %')}
                  {renderProjectionSortButton('expected-impact', 'EST. CHANGE FROM LAST PRO')}
                </div>
              </th>
            </tr></thead>
            <tbody>{sortPatchOverviewProjections(overview.champions, projectionSortMode).map((entry) => {
              const key = `projection-${entry.championId}`;
              const panelId = `patch-overview-projection-detail-${entry.championId}`;
              const isExpanded = expandedProjectionKey === key;
              const projectedWidth = Math.max(0, Math.min(100, entry.projectedPresenceRate));
              const shift = entry.estimatedPresenceShiftPp;
              const shiftLabel = `${shift > 0 ? '+' : ''}${shift.toFixed(1)} pp`;
              return <Fragment key={entry.championId}>
                <tr>
                  <td><button
                    type="button"
                    className="patch-overview-projection-champion-button"
                    aria-label={`${isExpanded ? 'Hide' : 'Show'} estimated change explanation for ${entry.championName}`}
                    aria-expanded={isExpanded}
                    aria-controls={panelId}
                    onClick={() => setExpandedProjectionKey(isExpanded ? null : key)}
                  >
                    <span className="patch-overview-projection-champion">
                      <ScoutingPortrait championId={entry.championId} championById={championById} />
                      <strong title={entry.championName}>{entry.championName}</strong>
                    </span>
                    <span className={`patch-overview-projection-confidence confidence-${entry.projectionConfidence.toLowerCase()}`} title={`Walk-forward calibrated ${entry.projectionConfidence.toLowerCase()} confidence`}>{entry.projectionConfidence} confidence</span>
                    <span className="patch-overview-mover-disclosure" aria-hidden="true">{isExpanded ? '−' : '+'}</span>
                  </button></td>
                  <td><div className="patch-overview-projection-metrics">
                    <div className="patch-overview-projection-values">
                      <strong className="mono type-metric" title="Projected presence">{entry.projectedPresenceRate.toFixed(1)}%</strong>
                      <strong className={`mono type-metric ${shift > 0 ? 'rising' : shift < 0 ? 'falling' : ''}`} title={`Estimated change from last pro presence: ${shift > 0 ? '+' : ''}${shift.toFixed(1)} percentage points`}>{shiftLabel}</strong>
                    </div>
                    <span className="patch-overview-projection-track" role="img" aria-label={`${entry.championName} projected presence ${entry.projectedPresenceRate.toFixed(1)} percent`}><i style={{ width: `${projectedWidth}%` }} /></span>
                  </div></td>
                </tr>
                <tr id={panelId} className="patch-overview-projection-detail-row" aria-hidden={!isExpanded}>
                  <td colSpan={2}><AnimatePresence initial={false}>{isExpanded && <motion.div
                    className="patch-overview-projection-detail patch-overview-mover-detail"
                    role="region"
                    aria-label={`${entry.championName} estimated change explanation`}
                    initial={{ height: 0, opacity: 0, y: -4 }}
                    animate={{ height: 'auto', opacity: 1, y: 0 }}
                    exit={{ height: 0, opacity: 0, y: -4 }}
                    transition={{ duration: 0.22, ease: 'easeOut' }}
                  >
                    <div className="patch-overview-mover-detail-heading">
                      <strong>{entry.championName} · Estimated change from last pro</strong>
                      <span className="mono">{entry.lastProPresenceRate.toFixed(1)}% → {entry.projectedPresenceRate.toFixed(1)}% · {shiftLabel}</span>
                    </div>
                    <p className="patch-overview-detail-copy">{formatPatchOverviewRoleFitNote(entry.roleHistoryCounts, entry.roleShares, roleFilter === 'ALL' ? undefined : roleFilter)}</p>
                    <p className="patch-overview-detail-copy">{entry.proImpactNote}</p>
                    {entry.projectionCauses.length
                      ? <ul>{entry.projectionCauses.map((cause, causeIndex) => <li key={`${cause.patch}-${cause.kind}-${cause.coachTag}-${causeIndex}`}>
                        <span className="mono whitespace-nowrap">Patch {formatPatchLabel(cause.patch)}</span>
                        <span>{formatPatchOverviewCauseDescription(cause, entry.championName)}</span>
                        {cause.estimatedShiftPp !== undefined && <strong className={`mono whitespace-nowrap ${cause.estimatedShiftPp > 0 ? 'rising' : cause.estimatedShiftPp < 0 ? 'falling' : ''}`}>{cause.estimatedShiftPp > 0 ? '+' : ''}{cause.estimatedShiftPp.toFixed(1)} pp estimated</strong>}
                      </li>)}</ul>
                      : <span className="patch-overview-mover-no-cause">No direct champion or system balance change is linked to this estimate.</span>}
                  </motion.div>}</AnimatePresence></td>
                </tr>
              </Fragment>;
            })}</tbody>
          </table></div>}
      </section>}

      {overview.patchGamesTotal > 0 && <section className="patch-overview-table-section" aria-label="Sortable champion patch meta">
        <div className="patch-overview-section-heading"><span>CHAMPION META</span><small className="mono">{overview.patchGamesTotal} GAMES · {overview.champions.length} CHAMPIONS</small></div>
        {overview.champions.length === 0
          ? <p className="empty-note">No champion actions match this patch slice yet. Patch balance indicators remain available above when verified notes exist.</p>
          : <div className="patch-overview-table-wrap"><table className="patch-overview-table">
            <thead><tr>{renderSortHeader('role', 'CHAMPION / ROLE')}{renderSortHeader('presence', 'PRESENCE %')}{renderSortHeader('pick', 'PICK %')}{renderSortHeader('ban', 'BAN %')}{renderSortHeader('win-rate', 'WIN RATE %')}{renderSortHeader('games', 'GAMES')}{renderSortHeader('actions', 'PICKS / BANS')}{renderSortHeader('trend', 'TREND')}</tr></thead>
            <tbody>{overview.champions.map((entry) => {
              const presenceWidth = Math.max(0, Math.min(100, entry.patchPresenceRate));
              return <tr key={entry.championId}>
                <td><div className="patch-overview-champion">
                  <ScoutingPortrait championId={entry.championId} championById={championById} />
                  <div><strong title={entry.championName}>{entry.championName}</strong><span className="patch-overview-role-badges">{entry.roles.length
                    ? entry.roles.map((role) => <b className="mono" key={role}>{role.toUpperCase()}</b>)
                    : <b className="mono">ROLE UNASSIGNED</b>}</span></div>
                  {entry.balanceDirection && <span className={`patch-overview-row-balance ${entry.balanceDirection}`} title={entry.balanceTag}>{entry.balanceDirection.replace('_', ' ').toUpperCase()}</span>}
                </div></td>
                <td><div className="patch-overview-presence"><strong className="mono">{entry.patchPresenceRate.toFixed(1)}%</strong><span className="patch-overview-presence-track" role="img" aria-label={`${entry.patchPresenceRate.toFixed(1)} percent presence`}><i style={{ width: `${presenceWidth}%` }} /></span></div></td>
                <td className="mono">{entry.patchPickRate.toFixed(1)}%</td><td className="mono">{entry.patchBanRate.toFixed(1)}%</td>
                <td className="mono">{entry.patchOutcomePicks ? `${entry.patchWinRate.toFixed(1)}%` : '—'}</td>
                <td className="mono">{entry.patchGamesCount}</td>
                <td className="mono">{entry.patchPickCount} / {entry.patchBanCount}</td>
                <td className={`mono ${entry.patchTrendPp !== null && entry.patchTrendPp > 0 ? 'rising' : entry.patchTrendPp !== null && entry.patchTrendPp < 0 ? 'falling' : ''}`}>{entry.hasTrend && entry.patchTrendPp !== null ? `${entry.patchTrendPp > 0 ? '+' : ''}${entry.patchTrendPp.toFixed(1)} pp` : '—'}</td>
              </tr>;
            })}</tbody>
          </table></div>}
      </section>}
    </div>
  );
}

type PreGameContentProps = CoachContentProps;

function PreGameContent({
  insights,
  gridTeamIds,
  teams,
  state,
  championById,
  lineups,
  selectedPatch: setupSelectedPatch,
}: PreGameContentProps) {
  const opponentSide = opposingSide(state.userSide);
  const team = teams[opponentSide];
  const teamId = gridTeamIds[opponentSide];
  const profile: TeamDraftProfile | undefined = teamId ? insights?.teams[teamId] : undefined;
  const rosterIntelligence = teamId ? insights?.rosterIntelligence?.teams[teamId] : undefined;
  const [sideFilter, setSideFilter] = useState<ScoutingSideFilter>('all');
  const [windowMode, setWindowMode] = useState<'setup-patch' | 'recent-10' | 'all-patches' | 'year' | 'patch'>('setup-patch');
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [selectedPatch, setSelectedPatch] = useState<string | null>(null);
  const windowYears = useMemo(() => listScoutingWindowYears(insights?.draftTurnIndex, teamId), [insights?.draftTurnIndex, teamId]);
  const availablePatches = useMemo(() => listScoutingPatches(insights?.draftTurnIndex, teamId), [insights?.draftTurnIndex, teamId]);
  useEffect(() => {
    // Stale selections (team switch) fall back to the newest available
    // year/patch; entering a mode auto-selects its newest entry.
    if (windowMode === 'year' && (selectedYear === null || !windowYears.includes(selectedYear))) {
      setSelectedYear(windowYears[0] ?? null);
    }
    if (windowMode === 'patch' && (selectedPatch === null || !availablePatches.includes(selectedPatch))) {
      setSelectedPatch(availablePatches[0] ?? null);
    }
  }, [windowMode, selectedYear, selectedPatch, windowYears, availablePatches]);
  const [picksRoleFilter, setPicksRoleFilter] = useState<string>('All Roles');
  const [bansRoleFilter, setBansRoleFilter] = useState<string>('All Roles');
  const [eventFilter, setEventFilter] = useState<string>('All Events');
  const isYearWindow = windowMode === 'year';
  const availableEvents = useMemo(
    () => (isYearWindow && selectedYear !== null ? listScoutingEvents(insights?.draftTurnIndex, teamId, selectedYear) : []),
    [insights?.draftTurnIndex, teamId, isYearWindow, selectedYear],
  );
  useEffect(() => {
    // Events only exist inside a year selection; leaving year mode (or a
    // year/team without the chosen event) resets to All Events.
    if (!isYearWindow || (eventFilter !== 'All Events' && !availableEvents.includes(eventFilter))) {
      setEventFilter('All Events');
    }
  }, [isYearWindow, eventFilter, availableEvents]);
  const effectiveWindow: ScoutingWindow = windowMode === 'year' && selectedYear !== null
    ? `year-${selectedYear}`
    : windowMode === 'recent-10' ? windowMode : 'latest-patch';
  const brief = useMemo(() => buildTeamScoutingBrief(insights?.draftTurnIndex, teamId, {
    side: sideFilter,
    window: effectiveWindow,
    event: isYearWindow ? eventFilter : undefined,
    patch: windowMode === 'setup-patch' ? setupSelectedPatch : windowMode === 'patch' && selectedPatch ? selectedPatch : undefined,
  }), [insights?.draftTurnIndex, sideFilter, teamId, effectiveWindow, isYearWindow, eventFilter, windowMode, selectedPatch, setupSelectedPatch]);
  const sortedActiveRoster = rosterIntelligence
    ? rosterIntelligence.activeRoster
      .map((player) => ({ player, lane: scoutRosterLane(player) }))
      .sort((left, right) => {
        const laneRank = (lane: string | null) => (lane ? DRAFT_ROLES.indexOf(lane as typeof DRAFT_ROLES[number]) : DRAFT_ROLES.length);
        return laneRank(left.lane) - laneRank(right.lane)
          || left.player.playerName.localeCompare(right.player.playerName)
          || left.player.playerId.localeCompare(right.player.playerId);
      })
    : [];
  const handleWindowModeChange = (value: string) => {
    if (value === 'year') {
      setWindowMode('year');
      setSelectedPatch(null);
      setSelectedYear((current) => current ?? windowYears[0] ?? null);
    } else if (value === 'patch') {
      setWindowMode('patch');
      setSelectedYear(null);
      setEventFilter('All Events');
      setSelectedPatch((current) => current ?? availablePatches[0] ?? null);
    } else {
      setWindowMode(value as 'setup-patch' | 'recent-10' | 'all-patches');
      setSelectedYear(null);
      setSelectedPatch(null);
      setEventFilter('All Events');
    }
  };
  const entries = Object.entries(profile?.championPicks || {})
    .map(([id, count]) => ({ champion: Number(id), count }))
    .sort((left, right) => right.count - left.count)
    .slice(0, 8);
  const sideRecord = profile?.sideRecord;
  const formatSideRecord = (record: { wins: number; games: number } | undefined) => record
    ? `${record.wins} / ${record.games}`
    : 'UNAVAILABLE';

  return (
    <div className="coach-page coach-page-scouting">
      <header className="scouting-heading">
        <div>
          <span className="eyebrow mono">ENEMY SCOUTING BRIEFING</span>
          <h1>{team.name}</h1>
          <p className="mono">{team.region} · OBSERVED DRAFT ACTIONS</p>
          {sortedActiveRoster.length > 0 && (
            <div className="scouting-active-roster" role="group" aria-label="Active roster">
              {sortedActiveRoster.map(({ player, lane }) => (
                <ScoutRosterPlayer key={player.playerId} player={player} lane={lane} />
              ))}
            </div>
          )}
        </div>
        <TeamMark team={team} />
      </header>

      <div className="scouting-filter-bar">
        <div className="scouting-filter-group" role="group" aria-label="Filter scouting by map side">
          <span className="eyebrow mono">MAP SIDE</span>
          {(['all', 'blue', 'red'] as const).map((side) => (
            <button
              key={side}
              type="button"
              aria-pressed={sideFilter === side}
              className={sideFilter === side ? 'scouting-filter is-active' : 'scouting-filter'}
              onClick={() => setSideFilter(side)}
            >{side.toUpperCase()}</button>
          ))}
        </div>
        <div className={`scouting-sample-badge support-${brief.supportLevel}`}>
          <strong className="mono">BASED ON {brief.totalDrafts} DRAFTS</strong>
          <small>{brief.supportLevel.toUpperCase()} SUPPORT · {brief.patchWindow.toUpperCase()}</small>
        </div>
        <label className="scouting-window-select">
          <span className="eyebrow mono">DATA WINDOW</span>
          <select value={windowMode} onChange={(event) => handleWindowModeChange(event.currentTarget.value)}>
            <option value="setup-patch">Setup patch · {formatPatchLabel(setupSelectedPatch)}</option>
            <option value="recent-10">Latest 10 drafts</option>
            <option value="all-patches">All indexed patches</option>
            <option value="year" disabled={windowYears.length === 0}>Select a Year</option>
            <option value="patch" disabled={availablePatches.length === 0}>Select a Patch</option>
          </select>
        </label>
      </div>
      {isYearWindow && (
        <div className="scouting-year-subsection" role="group" aria-label="Filter scouting by year">
          <span className="eyebrow mono">YEAR</span>
          {windowYears.map((year) => (
            <button key={year} type="button" aria-pressed={selectedYear === year} className={selectedYear === year ? 'scouting-filter is-active' : 'scouting-filter'} onClick={() => setSelectedYear(year)}>{year}</button>
          ))}
          <label className="scouting-window-select">
            <span className="eyebrow mono">EVENT</span>
            <select value={eventFilter} onChange={(event) => setEventFilter(event.currentTarget.value)} aria-label="Filter scouting by event">
              <option value="All Events">All Events</option>
              {availableEvents.map((eventName) => <option key={eventName} value={eventName}>{eventName}</option>)}
            </select>
          </label>
        </div>
      )}
      {windowMode === 'patch' && (
        <div className="scouting-year-subsection" role="group" aria-label="Filter scouting by patch">
          <label className="scouting-window-select">
            <span className="eyebrow mono">PATCH</span>
            <select value={selectedPatch ?? ''} onChange={(event) => setSelectedPatch(event.currentTarget.value)} aria-label="Filter scouting by patch">
              {availablePatches.map((patch) => <option key={patch} value={patch}>{formatPatchLabel(patch)}</option>)}
            </select>
          </label>
        </div>
      )}

      {brief.status !== 'ready' && <p className="empty-note scouting-status" role="status">{scoutingStatusCopy(brief.status, teamId)}</p>}
      <div className="scouting-grid">
        <ScoutingRankCard title="TOP PICKS" action="pick" brief={brief} championById={championById} roleFilter={picksRoleFilter} onRoleFilterChange={setPicksRoleFilter} observedRoleGames={profile?.championRoleGames} roleGamesByGame={profile?.championRoleGamesByGame} />
        <ScoutingRankCard title="TOP BANS" action="ban" brief={brief} championById={championById} roleFilter={bansRoleFilter} onRoleFilterChange={setBansRoleFilter} observedRoleGames={profile?.championRoleGames} roleGamesByGame={profile?.championRoleGamesByGame} />
        <ScoutingTrendCard direction="up" brief={brief} championById={championById} observedRoleGames={profile?.championRoleGames} roleGamesByGame={profile?.championRoleGamesByGame} />
        <ScoutingTrendCard direction="down" brief={brief} championById={championById} observedRoleGames={profile?.championRoleGames} roleGamesByGame={profile?.championRoleGamesByGame} />
        <ScoutingTimingCard title="PRIORITY PICKS" entries={brief.priorityPicks} brief={brief} championById={championById} direction="early" observedRoleGames={profile?.championRoleGames} roleGamesByGame={profile?.championRoleGamesByGame} />
        <ScoutingTimingCard title="SAVED FOR LAST" entries={brief.savedForLast} brief={brief} championById={championById} direction="late" observedRoleGames={profile?.championRoleGames} roleGamesByGame={profile?.championRoleGamesByGame} />
        <ScoutingPairCard title="MOST COMMON DUOS" entries={brief.commonDuos} totalDrafts={brief.totalDrafts} championById={championById} backToBack={false} />
        <ScoutingPairCard title="MOST COMMON BACK-TO-BACK PICKS" entries={brief.backToBackPicks} totalDrafts={brief.totalDrafts} championById={championById} backToBack />
      </div>
      <p className="data-caveat scouting-caveat">These are observed GRID draft-action frequencies, not coach intent, champion strength, selection probabilities, or win odds. Pick-slot averages use the team's own pick order (1–5); back-to-back pairs are consecutive picks by this team within one pick phase.</p>

      <details className="scouting-history-details">
        <summary>SUPPLEMENTAL · ALL-HISTORY TEAM PROFILE</summary>
        {!profile
          ? <p className="empty-note">{!insights
            ? 'GRID historical data is unavailable.'
            : !teamId
              ? 'This team is not mapped to a GRID team ID; no profile lookup was possible.'
              : 'No historical data for this team.'}</p>
          : <>
          <div className="opponent-card">
            <TeamMark team={team} />
            <div><h2>{team.name}</h2><p className="mono">{team.region} · OPPONENT SNAPSHOT</p></div>
          </div>
          <div className="insight-stats">
            <div><span className="eyebrow mono">GAMES</span><strong className="mono">{profile.matches}</strong></div>
            <div><span className="eyebrow mono">BLUE RECORD</span><strong className="mono">{formatSideRecord(sideRecord?.blue)}</strong></div>
            <div><span className="eyebrow mono">RED RECORD</span><strong className="mono">{formatSideRecord(sideRecord?.red)}</strong></div>
          </div>
          {profile.weightedSideRecord && <div className="insight-stats roster-weighted-record">
            <div><span className="eyebrow mono">BLUE · ROSTER-WEIGHTED</span><strong className="mono">{formatSideRecord(profile.weightedSideRecord.blue)}</strong></div>
            <div><span className="eyebrow mono">RED · ROSTER-WEIGHTED</span><strong className="mono">{formatSideRecord(profile.weightedSideRecord.red)}</strong></div>
            <div><span className="eyebrow mono">WEIGHT RULE</span><strong className="mono">5/5 1.0× · 3–4/5 0.6× · ≤2/5 0.2×</strong></div>
          </div>}
          <section className="coach-section">
            <div className="section-label"><span>ROSTER PROFILE PICK COUNTS · ALL PATCHES</span><span className="mono">{entries.length}</span></div>
            {entries.length === 0
              ? <p className="empty-note">No champion-pick history is available.</p>
              : <ul className="tendency-list">
                {entries.map(({ champion: id, count }) => {
                  const champion = championById.get(id);
                  return champion
                    ? <li key={id}><span>{champion.name}</span><b className="mono">{count}</b></li>
                    : null;
                })}
              </ul>}
          </section>
          {(lineups[teamId || ''] || []).length > 0 && (
            <section className="coach-section">
              <div className="section-label"><span>AVAILABLE ROSTER DATA</span></div>
              <ul className="tendency-list">
                {lineups[teamId || ''].map((player) => <li key={player.playerId}><span>{player.name}{player.role ? ` · ${player.role}` : ''}</span></li>)}
              </ul>
            </section>
          )}
          <p className="data-caveat">This roster profile is an all-history aggregate, separate from the chronological action-window briefing above. Recorded picks and lineups are shown, not a coach-stated draft plan.</p>
        </>}
      </details>
    </div>
  );
}

function LegacyDraftApproachContent(props: CoachContentProps) {
  const { championById, gridTeamIds, insights, lineups, selectedPatch, state, teams } = props;
  const [selectedApproachCardKey, setSelectedApproachCardKey] = useState<string | null>(null);
  const effectiveSide = state.userSide;
  const { opponentSide, opponentTeam, coachedTeam, opponentTeamId, coachedTeamId, approach, rosterContinuityBadge, patchMetaByChampion } = useMemo(
    () => makeDraftApproachContext(props, { coachingSide: effectiveSide }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [championById, gridTeamIds, insights, lineups, selectedPatch, state.userSide, teams, effectiveSide],
  );

  const plan = approach.plan;
  const strategyBoard = useMemo(() => buildDraftApproachBoard({
    index: insights?.draftTurnIndex,
    selectedPatch,
    ourTeamId: gridTeamIds[effectiveSide],
    opponentTeamId: gridTeamIds[opponentSide],
    ourTeamName: coachedTeam.name,
    opponentTeamName: opponentTeam.name,
    coachingSide: effectiveSide,
    ourRegion: coachedTeam.region,
    opponentRegion: opponentTeam.region,
    teamProfiles: insights?.teams,
    championById,
    patchBalanceFeed: PATCH_BALANCE_FEED,
  }), [championById, coachedTeam.name, coachedTeam.region, effectiveSide, gridTeamIds, insights?.draftTurnIndex, insights?.teams, opponentSide, opponentTeam.name, opponentTeam.region, selectedPatch]);

  const renderChampionRows = (entries: Array<{ championId: number; count: number; roles: string[] }>, emptyText: string) => entries.length === 0
    ? <p className="empty-note">{emptyText}</p>
    : <ul className="draft-approach-list">{entries.map((entry, index) => {
      const champion = championById.get(entry.championId);
      if (!champion) return null;
      return <li key={`${entry.championId}:${index}`}>
        <ScoutingPortrait championId={entry.championId} championById={championById} />
        <span><strong>{champion.name}</strong><small>{entry.roles.length ? entry.roles.join(' / ') : 'Role not recorded'}</small></span>
        <b className="mono">{entry.count}</b>
      </li>;
    })}</ul>;

  const renderRates = (entries: Array<{ championId: number; count: number; rate: number }>, emptyText: string) => entries.length === 0
    ? <p className="empty-note">{emptyText}</p>
    : <ul className="draft-approach-list">{entries.map((entry) => {
      const champion = championById.get(entry.championId);
      if (!champion) return null;
      return <li key={entry.championId}>
        <ScoutingPortrait championId={entry.championId} championById={championById} />
        <span><strong>{champion.name}</strong><small>{entry.rate.toFixed(1)}% of indexed drafts</small></span>
        <b className="mono">{entry.count}</b>
      </li>;
    })}</ul>;

  return (
    <div className="coach-page draft-approach-page">
      <header className="draft-approach-heading">
        <div><span className="eyebrow mono">DRAFT APPROACH · SCOUTING & PATCH POWER</span><h1>{coachedTeam.name} vs. {opponentTeam.name}</h1>
          <p className="mono">GLOBAL COHORT · {approach.patchWindow} · {approach.opponentDrafts} OPPONENT DRAFTS</p>
          <p className="draft-approach-roster-badge mono">{opponentTeam.name} ACTIVE ROSTER · {rosterContinuityBadge}</p>
        </div>
        <div className="draft-approach-heading-status">
          <span className={`draft-approach-confidence support-${approach.confidence}`}>{approach.confidence.toUpperCase()} SUPPORT</span>
          <span className="mono">SELECTED PATCH {formatPatchLabel(selectedPatch)} · {isCurrentLivePatch(selectedPatch) ? 'CURRENT' : 'EARLIER'}</span>
          <span className="mono">COACHING {effectiveSide.toUpperCase()} · {coachedTeam.name}</span>
        </div>
      </header>

      <section className="draft-board-thesis" aria-label="Matchup thesis and scouting provenance">
        <div className="draft-board-thesis-copy">
          <span className="eyebrow mono">MATCHUP THESIS · {strategyBoard.opening.slotLabel}</span>
          <h2>{strategyBoard.thesis.headline}</h2>
          <p>{strategyBoard.thesis.detail}</p>
        </div>
        <div className="draft-board-provenance mono" aria-label="Read-only scouting provenance">
          <span>PATCH {formatPatchLabel(strategyBoard.sample.selectedPatch)} · {strategyBoard.sample.confidenceLabel}</span>
          <span>PATCH GAP {formatPatchLabel(strategyBoard.sample.patchGapFrom)} → {formatPatchLabel(strategyBoard.sample.patchGapTo)} · {strategyBoard.sample.calibrationMode}{strategyBoard.sample.calibrationPairedPatches ? ` · ${strategyBoard.sample.calibrationPairedPatches} PAIRED` : ''}</span>
          <span>OUR {strategyBoard.sample.ourCurrentPatchGames}G + {strategyBoard.sample.ourPreviousPatchGames} HALF-WEIGHT · {strategyBoard.sample.ourPreviousPatch ? formatPatchLabel(strategyBoard.sample.ourPreviousPatch) : 'NO PRIOR PATCH'}</span>
          <span>THEM {strategyBoard.sample.opponentCurrentPatchGames}G · PATCH TOTAL {strategyBoard.sample.selectedPatchGames}G</span>
          <span>{strategyBoard.sample.usedPatchFallback ? `PATCH FALLBACK · ${formatPatchLabel(strategyBoard.sample.baselinePatch)}` : `PATCH META · ${strategyBoard.sample.globalGames} GLOBAL / ${strategyBoard.sample.regionalGames} ${strategyBoard.sample.league || 'REGIONAL'} GAMES`}</span>
          <span>{strategyBoard.patchBalance.championPriors.length
            ? `BALANCE PRIOR · ${strategyBoard.patchBalance.championPriors.map((prior) => prior.coachTag).join(' · ')}`
            : 'BALANCE PRIOR · NO VERIFIED CHAMPION ENTRIES'}</span>
          <span>{strategyBoard.patchBalance.systemShifts.length
            ? `SYSTEM SHIFT · ${strategyBoard.patchBalance.systemShifts.map((shift) => shift.coachTag).join(' · ')}`
            : 'SYSTEM SHIFT · NONE LOADED'}</span>
          <span>{Object.keys(strategyBoard.patchBalance.systemExposureByChampion).length
            ? 'PROJECTED ITEM/SYSTEM EXPOSURE · HISTORICAL PICK/ROLE PROXY · NOT ITEM PURCHASE DATA'
            : 'PROJECTED ITEM/SYSTEM EXPOSURE · NO MATCHING PICK/ROLE HISTORY'}</span>
          {strategyBoard.patchBalance.sourceUrl && <a className="draft-board-source mono" href={strategyBoard.patchBalance.sourceUrl} target="_blank" rel="noreferrer">RIOT PATCH NOTES ↗</a>}
        </div>
      </section>

      <section className="draft-board-guardrails" aria-label="Composition guardrails">
        <header className="draft-board-section-heading"><span>COMPOSITION GUARDRAILS</span><small className="mono">AUTOMATIC · {strategyBoard.opening.side.toUpperCase()} SIDE</small></header>
        <div className="draft-board-guardrail-pills">
          <article><span className="eyebrow mono">RECOMMENDED COMP IDENTITY</span><strong>{strategyBoard.guardrails.compIdentity}</strong></article>
          <article><span className="eyebrow mono">TARGET DAMAGE SPLIT</span><strong>{strategyBoard.guardrails.damageSplit}</strong></article>
          <article><span className="eyebrow mono">KEY WIN CONDITION</span><strong>{strategyBoard.guardrails.winCondition}</strong></article>
        </div>
      </section>

      <section className="draft-board-phase" aria-label="Phase 1 ban exchange">
        <header className="draft-board-section-heading"><span>PHASE 1 BAN EXCHANGE · US / THEM</span><small className="mono">FIRST BAN WINDOW</small></header>
        <div className="draft-board-columns">
          <article className="draft-board-card">
            <header><span>OUR PRIORITY BANS</span><small className="mono">TOP 3 · EVIDENCE RANKED</small></header>
            {strategyBoard.phaseOneBans.length
              ? <ol className="draft-board-ban-list">{strategyBoard.phaseOneBans.map((entry) => <li key={entry.championId}>
                <span className="draft-board-rank mono">#{entry.rank}</span>
                <ScoutingPortrait championId={entry.championId} championById={championById} />
                <span className="draft-board-row-copy"><strong className="draft-board-nowrap">{championById.get(entry.championId)?.name ?? `Champion ${entry.championId}`}</strong><small>{entry.reason}</small></span>
                <span className="draft-board-tag mono">{entry.reasonTag}</span>
              </li>)}</ol>
              : <p className="empty-note">No opponent pick or balance evidence is available for a supported priority ban.</p>}
          </article>
          <article className="draft-board-card">
            <header><span>EXPECTED ENEMY BANS AGAINST US</span><small className="mono">OUR PLAN B · SAME ROLE</small></header>
            {strategyBoard.expectedEnemyBans.length
              ? <ol className="draft-board-ban-list">{strategyBoard.expectedEnemyBans.map((entry) => <li key={entry.championId}>
                <ScoutingPortrait championId={entry.championId} championById={championById} />
                <span className="draft-board-row-copy"><strong className="draft-board-nowrap">{championById.get(entry.championId)?.name ?? `Champion ${entry.championId}`}</strong><small>{entry.count} recorded enemy bans · {entry.rate.toFixed(1)}% of indexed drafts</small>
                  {entry.planBPivots.map((pivot) => <small className="draft-board-nowrap" key={pivot.role}>PLAN B · {pivot.role.toUpperCase()} · {pivot.championIds.map((id) => championById.get(id)?.name ?? id).join(' / ')}</small>)}
                </span>
                <span className="draft-board-tag mono">{entry.rate.toFixed(1)}%</span>
              </li>)}</ol>
              : <p className="empty-note">No repeat enemy ban pattern is indexed for this roster.</p>}
          </article>
        </div>
      </section>

      <section className="draft-board-phase" aria-label="Ban-adjusted opening blueprint">
        <header className="draft-board-section-heading"><span>BAN-ADJUSTED OPENING BLUEPRINT · {strategyBoard.opening.slotLabel}</span><small className="mono">POST-BAN AVAILABILITY · BLIND SAFETY · COMPOSITION</small></header>
        {strategyBoard.opening.options.length
          ? <ol className="draft-board-opening-list">{strategyBoard.opening.options.map((option) => <li className="draft-board-opening-card" key={`${option.rank}:${option.picks.map(({ championId }) => championId).join(':')}`}>
            <header><span className="draft-board-rank mono">#{option.rank} · {option.label}</span><strong className="mono">{option.score.toFixed(1)}%</strong></header>
            <div className="draft-board-score-track" aria-label={`${option.score.toFixed(1)} percent recommendation score`}><i style={{ width: `${option.score.toFixed(1)}%` }} /></div>
            <div className="draft-board-opening-picks">{option.picks.map((pick) => <div key={pick.championId}>
              <ScoutingPortrait championId={pick.championId} championById={championById} className="draft-board-portrait" />
              <span className="draft-board-row-copy"><strong className="draft-board-nowrap">{championById.get(pick.championId)?.name ?? `Champion ${pick.championId}`}</strong>
                <small className="draft-board-nowrap">{pick.roles.length ? pick.roles.map((role) => role.toUpperCase()).join(' / ') : 'ROLE UNVERIFIED'} · {pick.blindSafe ? 'BLIND-SAFE' : 'COUNTER / RESOURCE'}</small>
                <small className="draft-board-nowrap">{pick.contribution.contributionTag}</small>
                {pick.matchupRipplePp !== 0 && <small className="draft-board-nowrap mono">PROJECTED MATCHUP RIPPLE · {pick.matchupRipplePp > 0 ? '+' : ''}{pick.matchupRipplePp.toFixed(1)} PP</small>}
                {pick.systemExposurePp !== 0 && <small className="draft-board-nowrap mono">PROJECTED SYSTEM EXPOSURE · {pick.systemExposurePp > 0 ? '+' : ''}{pick.systemExposurePp.toFixed(1)} PP · PICK/ROLE PROXY, NOT ITEM PURCHASE DATA</small>}
                {pick.teamPoolFitPp !== 0 && <small className="draft-board-nowrap mono">PROJECTED TEAM-POOL FIT · {pick.teamPoolFitPp > 0 ? '+' : ''}{pick.teamPoolFitPp.toFixed(1)} PP</small>}</span>
              <span className="draft-board-tag mono">{pick.availabilityPercent.toFixed(1)}% AVAILABLE</span>
            </div>)}</div>
            <p className="draft-board-composition-tag">{option.compositionTag}</p>
          </li>)}</ol>
          : <p className="empty-note">No mapped team-pick or patch-meta candidates are available for this opening.</p>}
      </section>

      <section className="draft-board-phase" aria-label="Phase 2 pivot and last-pick counter matrix">
        <header className="draft-board-section-heading"><span>PHASE 2 PIVOT &amp; LAST-PICK COUNTER MATRIX · {effectiveSide === 'blue' ? 'B4–B5' : 'R4–R5'}</span><small className="mono">ENEMY EARLY BLINDS · PREDICTED PHASE 2 BANS</small></header>
        <div className="draft-board-columns">
          <article className="draft-board-card">
            <header><span>OUR SAME-ROLE COMFORT COUNTERS</span><small className="mono">TOP → SUPPORT</small></header>
            {strategyBoard.phaseTwo.counters.length
              ? <ol className="draft-board-counter-list">{strategyBoard.phaseTwo.counters.map((entry) => <li key={`${entry.role}:${entry.enemyChampionId}`}>
                <span className="draft-board-role mono">{entry.role.toUpperCase()}</span>
                <ScoutingPortrait championId={entry.enemyChampionId} championById={championById} />
                <span className="draft-board-row-copy"><strong>{championById.get(entry.counterChampionId)?.name ?? `Champion ${entry.counterChampionId}`}</strong><small>{entry.contributionTag} · {entry.comfortPicks} team comfort picks</small></span>
                <b className="draft-board-edge mono">{entry.edgePp > 0 ? '+' : ''}{entry.edgePp.toFixed(1)}% EDGE</b>
              </li>)}</ol>
              : <p className="empty-note">No role-attributed enemy early picks are available for a counter matrix.</p>}
          </article>
          <article className="draft-board-card">
            <header><span>PREDICTED ENEMY PHASE 2 BANS</span><small className="mono">TURNS 13–16</small></header>
            {strategyBoard.phaseTwo.predictedEnemyBans.length
              ? <ol className="draft-board-ban-list">{strategyBoard.phaseTwo.predictedEnemyBans.map((entry) => <li key={entry.championId}>
                <ScoutingPortrait championId={entry.championId} championById={championById} />
                <span className="draft-board-row-copy"><strong className="draft-board-nowrap">{championById.get(entry.championId)?.name ?? `Champion ${entry.championId}`}</strong><small>{entry.count} recorded Phase 2 bans</small></span>
                <span className="draft-board-tag mono">{entry.rate.toFixed(1)}%</span>
              </li>)}</ol>
              : <p className="empty-note">No indexed Phase 2 ban pattern is available.</p>}
          </article>
        </div>
      </section>

      <p className="data-caveat">Set the opening plan from recorded player pools, patch strength, same-role results, and objective history. Confirm the call against the live draft.</p>

      <section className="draft-approach-threat" aria-label="Key opponent threat">
        <div className="draft-approach-threat-copy">
          <span className="eyebrow mono">KEY THREAT · {opponentTeam.name}</span>
          {plan.keyThreat ? <>
            <h2>{plan.keyThreat.headline}</h2>
            <p>{plan.keyThreat.actionSummary}</p>
            <div className="draft-approach-proof">{plan.keyThreat.proofMetrics.map((metric) => <span className="mono" key={metric}>{metric}</span>)}
              {plan.keyThreat.overvaluedComfort && <span className="mono">OVERVALUED COMFORT · +{(plan.keyThreat.overvaluedComfort.delta * 100).toFixed(0)} PTS VS PATCH PRESENCE</span>}
            </div>
          </> : <p className="empty-note">No player-level champion pool is available for {opponentTeam.name}.</p>}
        </div>
        {plan.keyThreat && <div className="draft-approach-threat-signatures">
          {plan.keyThreat.signatureChamps.map((entry) => <div key={entry.championId}>
            <ScoutingPortrait championId={entry.championId} championById={championById} className="draft-approach-signature" />
            <span>{championById.get(entry.championId)?.name}</span>
          </div>)}
          <span className={`draft-approach-confidence confidence-${plan.keyThreat.confidence}`}>{plan.keyThreat.confidence.toUpperCase()} · N={plan.keyThreat.sampleSize ?? '—'} GAMES</span>
        </div>}
      </section>

      {plan.blindSpot && (
        <section className="draft-approach-execution draft-approach-blindspot" aria-label="Patch blind spot">
          <div>
            <span className="eyebrow mono">BLIND SPOT · {opponentTeam.name}</span>
            <h2>{plan.blindSpot.headline}</h2>
            <p>{plan.blindSpot.reason}</p>
            <div className="draft-approach-proof">{plan.blindSpot.proofMetrics.map((metric) => <span className="mono" key={metric}>{metric}</span>)}</div>
          </div>
          <span className={`draft-approach-confidence confidence-${plan.blindSpot.confidence}`}>{plan.blindSpot.confidence.toUpperCase()} · N={plan.blindSpot.sampleSize ?? '—'} GAMES</span>
        </section>
      )}

      <section className="draft-approach-patch-strength" aria-label="Global champion strength on the patch">
        <header>
          <div><span className="eyebrow mono">GLOBAL PATCH POWER</span><strong>{approach.patchStrength?.patchWindow ?? 'Patch strength unavailable'}</strong></div>
          <span className="mono">{approach.patchStrength?.patchGamesTotal ?? 0} INDEXED GAMES</span>
        </header>
        {approach.patchStrength?.leaders.length ? <div className="draft-approach-patch-list">
          {approach.patchStrength.leaders.map((entry) => {
            const champion = championById.get(entry.championId);
            if (!champion) return null;
            return <article key={entry.championId}>
              <ScoutingPortrait championId={entry.championId} championById={championById} />
              <div><strong>{champion.name}</strong><small>{entry.patchTierLabel} · {entry.patchPickCount} picks · {entry.patchBanCount} bans</small></div>
              <span className="mono">{entry.patchWinRate === null ? 'WR —' : `${(entry.patchWinRate * 100).toFixed(1)}% WR`}</span>
              <span className="mono">{(entry.patchPresenceRate * 100).toFixed(1)}% · {entry.patchGamesTotal}G</span>
              <span className="mono">{entry.patchAvgPickOrder === null ? 'PICK SLOT —' : `PICK ${entry.patchAvgPickOrder.toFixed(1)}/10`}</span>
            </article>;
          })}
        </div> : <p className="empty-note">No indexed patch draft games are available. Team-specific history remains below.</p>}
      </section>

      <div className="draft-approach-action-grid">
        <section className="draft-approach-card">
          <header><span>WHO TO BAN · AND WHY</span><small>TOP 3 BAN CALLS</small></header>
          {plan.banPriorities.length === 0 ? <p className="empty-note">No comfort or patch-priority ban clears the available evidence threshold for {opponentTeam.name}.</p>
            : <ol className="draft-approach-action-list">{plan.banPriorities.map((entry) => {
              const champion = championById.get(entry.banChampionId);
              if (!champion) return null;
              const banTypeLabel = entry.banType === 'COUNTER_PROTECTION'
                ? `PROTECTS ${championById.get(entry.pairedTargetChampionId || -1)?.name ?? coachedTeam.name}`
                : entry.banType === 'MUST_BAN' ? 'MUST BAN'
                  : entry.banType === 'COMFORT_DENIAL' ? 'COMFORT DENIAL' : 'PATCH POWER DENIAL';
              const cardKey = `ban:${entry.banChampionId}:${entry.banType}`;
              return <li key={entry.banChampionId} className={selectedApproachCardKey === cardKey ? 'is-selected' : undefined} aria-pressed={selectedApproachCardKey === cardKey} onClick={() => setSelectedApproachCardKey(cardKey)}>
                <ScoutingPortrait championId={entry.banChampionId} championById={championById} className="draft-approach-action-portrait" />
                <div className="draft-approach-action-copy">
                  <div className="draft-approach-action-title"><span className="mono">BAN #{entry.rank} · {banTypeLabel}</span><strong>{entry.headline}</strong></div>
                  <p>{entry.reason}</p>
                  <div className="draft-approach-proof">{entry.proofMetrics.map((metric) => <span className="mono" key={metric}>{metric}</span>)}</div>
                </div>
                <span className={`draft-approach-confidence confidence-${entry.confidence}`}>{entry.confidence.toUpperCase()} · N={entry.sampleSize ?? '—'}</span>
              </li>;
            })}</ol>}
        </section>

        <section className="draft-approach-card">
          <header><span>WHO TO LOCK & FLEX · {coachedTeam.name}</span><small>RECORDED TEAM GAMES</small></header>
          {plan.priorityLocksAndFlex.length === 0 ? <p className="empty-note">No coached-team priority pick is available in the selected window.</p>
            : <ol className="draft-approach-action-list">{plan.priorityLocksAndFlex.map((entry, index) => {
              const champion = championById.get(entry.championId);
              if (!champion) return null;
              const cardKey = `lock:${entry.championId}:${entry.strategicRole}`;
              return <li key={entry.championId} className={selectedApproachCardKey === cardKey ? 'is-selected' : undefined} aria-pressed={selectedApproachCardKey === cardKey} onClick={() => setSelectedApproachCardKey(cardKey)}>
                <ScoutingPortrait championId={entry.championId} championById={championById} className="draft-approach-action-portrait" />
                <div className="draft-approach-action-copy">
                  <div className="draft-approach-action-title"><span className="mono">{entry.strategicRole} · {entry.turnSlot} · #{index + 1}</span><strong>{entry.headline}</strong></div>
                  <div className="draft-approach-role-badges">{entry.roleGames.map(({ role, games }) => <span key={role}>{role} · {games}G</span>)}<small>{entry.recommendedPhase}</small></div>
                  <p>{entry.reason}</p>
                  <div className="draft-approach-proof">{entry.proofMetrics.map((metric) => <span className="mono" key={metric}>{metric}</span>)}</div>
                </div>
                <span className={`draft-approach-confidence confidence-${entry.confidence}`}>{entry.confidence.toUpperCase()} · N={entry.sampleSize}</span>
              </li>;
            })}</ol>}
        </section>
      </div>

      <section className="draft-approach-execution" aria-label="Win condition and draft summary">
        <div>
          <span className="eyebrow mono">WIN CONDITION · {coachedTeam.name} · {plan.winCondition.outcomeBacked ? 'MATCHED GAME RECORDS' : 'DRAFT HISTORY'}</span>
          <h2>{plan.winCondition.headline}</h2>
          <p>{plan.winCondition.executionNote}</p>
          <div className="draft-approach-proof">{plan.winCondition.proofMetrics.map((metric) => <span className="mono" key={metric}>{metric}</span>)}</div>
        </div>
        <span className={`draft-approach-confidence confidence-${plan.winCondition.confidence}`}>{plan.winCondition.confidence.toUpperCase()} · N={plan.winCondition.sampleSize} GAMES</span>
      </section>
      <p className="draft-approach-total-sample mono">{opponentTeam.name}: {plan.analyzedOpponentDrafts} DRAFTS · {coachedTeam.name}: {plan.analyzedCoachedDrafts} DRAFTS · {approach.patchWindow}</p>

      <details className="draft-approach-underlying">
        <summary>VIEW UNDERLYING MATCH STATS ({approach.opponentDrafts} OPPONENT DRAFTS)</summary>
        <div className="draft-approach-grid">
          <section className="draft-approach-card">
            <header><span>OPPONENT DRAFT TENDENCIES · {opponentTeam.name}</span><small>{approach.status.toUpperCase()}</small></header>
            <p className="draft-approach-forecast">{approach.forecastSummary}</p>
            <h3>Recorded ban pressure</h3>
            {renderRates(approach.likelyBanPressure, opponentTeamId ? 'No historical ban rows are available in this patch window.' : 'Opponent is not mapped to a GRID team ID.')}
            <h3>Phase 1 ban pressure · turns 1–6</h3>
            {approach.phaseOneBanPressure.indexedDrafts > 0 && <p className="draft-approach-phase-sample mono">BASED ON {approach.phaseOneBanPressure.indexedDrafts} DRAFTS · {approach.phaseOneBanPressure.indexedDrafts >= 8 ? 'REPEATED SAMPLE' : 'LIMITED SAMPLE'}</p>}
            {renderRates(approach.phaseOneBanPressure.candidates, approach.phaseOneBanPressure.indexedDrafts ? 'No repeated Phase 1 ban target is available.' : 'Chronological Phase 1 ban actions are unavailable.')}
            <h3>Phase 2 ban pressure · turns 13–16</h3>
            {approach.phaseTwoBanPressure.indexedDrafts > 0 && <p className="draft-approach-phase-sample mono">BASED ON {approach.phaseTwoBanPressure.indexedDrafts} DRAFTS · {approach.phaseTwoBanPressure.indexedDrafts >= 8 ? 'REPEATED SAMPLE' : 'LIMITED SAMPLE'}</p>}
            {renderRates(approach.phaseTwoBanPressure.candidates, approach.phaseTwoBanPressure.indexedDrafts ? 'No repeated Phase 2 ban target is available.' : 'Chronological Phase 2 ban actions are unavailable.')}
            <h3>Pick-order swing points</h3>
            {approach.pickOrderSwingPoints.length === 0 ? <p className="empty-note">Pick-position history is unavailable for this opponent.</p>
              : <ul className="draft-approach-list">{approach.pickOrderSwingPoints.map((entry) => <li key={entry.championId}>
                <ScoutingPortrait championId={entry.championId} championById={championById} />
                <span><strong>{championById.get(entry.championId)?.name}</strong><small>Average team pick {entry.averagePickSlot.toFixed(1)} of 5</small></span><b className="mono">{entry.count}</b>
              </li>)}</ul>}
            <h3>Contested pick history</h3>
            {approach.contestedPicks.length === 0 ? <p className="empty-note">No shared high-frequency picks are recorded for these teams.</p>
              : <ul className="draft-approach-list">{approach.contestedPicks.slice(0, 4).map((entry) => <li key={entry.championId}>
                <ScoutingPortrait championId={entry.championId} championById={championById} />
                <span><strong>{championById.get(entry.championId)?.name}</strong><small>Recorded picks · opponent {entry.opponentCount} · coached team {entry.coachedTeamCount}</small></span>
              </li>)}</ul>}
            <h3>Composition role eligibility</h3>
            {approach.roleEligibility.every((entry) => entry.opponentPoolSize === 0 && entry.coachedPoolSize === 0)
              ? <p className="empty-note">No role tags are available for the recorded team pools.</p>
              : <ul className="draft-approach-role-list">{approach.roleEligibility.map((entry) => <li key={entry.role}>
                <strong>{entry.role}</strong><span>Opponent {entry.opponentChampionCount}/{entry.opponentPoolSize} · coached {entry.coachedChampionCount}/{entry.coachedPoolSize}</span>
              </li>)}</ul>}
          </section>

          <section className="draft-approach-card">
            <header><span>PLAYER PICK RECORDS · {opponentTeam.name}</span><small>RECENT WINDOW AND ALL-TIME COUNTS</small></header>
            <h3>Player pool candidates</h3>
            {approach.comfortBanTargets.length === 0 ? <p className="empty-note">No player-level champion pool is available for this opponent.</p>
              : <ul className="draft-approach-list">{approach.comfortBanTargets.map((entry) => <li key={`${entry.playerId}:${entry.championId}`}>
                <ScoutingPortrait championId={entry.championId} championById={championById} />
                <span><strong>{championById.get(entry.championId)?.name}</strong><small>{entry.playerName}{entry.role ? ` · ${entry.role}` : ''} · {entry.sampleWindow === 'recent-games' ? 'recent player-pick window' : entry.sampleWindow === 'recency-weighted' ? 'recency-weighted, all-history pool' : 'all-history pool'} · {entry.playerGames === null ? 'denominator unavailable' : `${entry.playerGames} ${entry.sampleWindow === 'recent-games' ? 'recent' : 'all-history'} games`}</small></span>
                <b className="mono">{entry.rawCount === null ? 'RAW N/A' : `${entry.rawCount} RAW`}{entry.weightedCount === null ? '' : ` · W ${entry.weightedCount.toFixed(1)}`}</b>
              </li>)}</ul>}
            <h3>Most common opponent duos</h3>
            {approach.duoDisruptions.length === 0 ? <p className="empty-note">No recurring same-team duo evidence is available.</p>
              : <ul className="draft-approach-list">{approach.duoDisruptions.map((pair) => <li key={pair.championIds.join(':')}>
                <span><strong>{pair.championIds.map((id) => championById.get(id)?.name).filter(Boolean).join(' + ')}</strong><small>Recorded together · {pair.count} drafts · {pair.rate.toFixed(1)}%</small></span><b className="mono">DUO</b>
              </li>)}</ul>}
            <h3>PRIORITY PICKS &amp; FLEX OPTIONS · selected window</h3>
            {renderChampionRows(approach.priorityPicks, coachedTeamId ? 'No pick history is available for this team.' : 'Coached team is not mapped to a GRID team ID.')}
            <h3>Early pick history · average slot</h3>
            {approach.earlyPicks.length === 0 ? <p className="empty-note">No early-pick slot evidence is available.</p>
              : <ul className="draft-approach-list">{approach.earlyPicks.map((entry) => <li key={entry.championId}>
                <ScoutingPortrait championId={entry.championId} championById={championById} />
                <span><strong>{championById.get(entry.championId)?.name}</strong><small>Average team slot {entry.averagePickSlot.toFixed(1)} of 5</small></span><b className="mono">{entry.count}</b>
              </li>)}</ul>}
            <h3>Multi-role flex options</h3>
            {renderChampionRows(approach.flexOptions, 'No frequently recorded multi-role picks are identified in the team profile.')}
            <h3>Opponent picks to prepare for</h3>
            <h3>Key picks recorded for the opponent</h3>
            {renderChampionRows(approach.keyDenials, 'No opponent pick-history rows are available.')}
            <h3>Previously banned champions</h3>
            {renderRates(approach.likelyBanPressure, 'No indexed ban records are available in this window.')}
            <h3>Key draft risks</h3>
            <ul className="draft-approach-risk-list">{approach.keyDraftRisks.map((risk) => <li key={risk}>{risk}</li>)}</ul>
            <p className="data-caveat">The cards use recorded draft and game outcomes. They do not include in-game combat telemetry.</p>
          </section>
        </div>
      </details>
    </div>
  );
}

function DraftApproachContent(props: CoachContentProps) {
  const { championById, gridTeamIds, insights, selectedPatch, state, teams } = props;
  const coachingSide = state.userSide;
  const opponentSide = opposingSide(coachingSide);
  const coachedTeam = teams[coachingSide];
  const opponentTeam = teams[opponentSide];
  const board = useMemo(() => buildDraftApproachBoard({
    index: insights?.draftTurnIndex,
    selectedPatch,
    ourTeamId: gridTeamIds[coachingSide],
    opponentTeamId: gridTeamIds[opponentSide],
    ourTeamName: coachedTeam.name,
    opponentTeamName: opponentTeam.name,
    coachingSide,
    ourRegion: coachedTeam.region,
    opponentRegion: opponentTeam.region,
    teamProfiles: insights?.teams,
    championById,
    patchBalanceFeed: PATCH_BALANCE_FEED,
  }), [championById, coachedTeam.name, coachedTeam.region, coachingSide, gridTeamIds, insights?.draftTurnIndex, insights?.teams, opponentSide, opponentTeam.name, opponentTeam.region, selectedPatch]);
  const championName = (championId: number) => championById.get(championId)?.name ?? 'Champion unavailable';
  const names = (championIds: readonly number[], empty: string) => championIds.length
    ? championIds.map(championName).join(', ')
    : empty;
  const sideLabel = coachingSide === 'blue' ? 'Blue Side' : 'Red Side';
  const patchLabel = formatPatchLabel(board.sample.selectedPatch);
  const lanePairText = (teamName: string, entries: typeof board.ourDuoEvidence) => entries.slice(0, 2).map((entry) => {
    const pairNames = entry.championIds.map(championName).join(' + ');
    return `${teamName}'s ${entry.lanePair} pair ${pairNames} was co-picked in ${entry.games.toFixed(0)} completed games, with a sample-shrunk win rate of ${(entry.winRate * 100).toFixed(1)}%.`;
  });
  const lanePairNotes = [
    ...lanePairText(coachedTeam.name, board.ourDuoEvidence),
    ...lanePairText(opponentTeam.name, board.opponentDuoEvidence),
  ];

  return (
    <div className="coach-page draft-approach-page draft-approach-briefing">
      <header className="briefing-summary" aria-label="Pre-draft summary">
        <div className="briefing-summary-copy">
          <span className="eyebrow mono">Pre-draft summary</span>
          <h1>{coachedTeam.name} vs. {opponentTeam.name}</h1>
          <p className="tabular-nums">Prepare for {opponentTeam.name} as {coachedTeam.name}. This briefing uses {board.sample.selectedPatchGames} confirmed indexed professional games on patch <span className="mono tabular-nums">{patchLabel}</span>.</p>
        </div>
        <span className={`briefing-side-badge ${coachingSide}`} aria-label={`Selected side: ${sideLabel}`}>{sideLabel}</span>
        {board.sample.selectedPatchGames === 0 && <aside className="briefing-new-patch-watch">
          <strong>New-patch watch</strong>
          <span>No professional games are indexed on patch <span className="mono tabular-nums">{patchLabel}</span>{board.sample.baselinePatch ? <> yet; <span className="mono tabular-nums">{formatPatchLabel(board.sample.baselinePatch)}</span> is the latest populated patch and only provides older context.</> : ' yet, so there is not enough confirmed patch data for a patch-specific read.'}</span>
        </aside>}
      </header>

      <section className="briefing-section briefing-ban-priority" aria-label="Phase 1 ban priority">
        <header className="briefing-section-heading"><div><span className="eyebrow mono">Phase 1 ban priority</span><h2>Three targets for the opening ban window</h2></div><span className="briefing-side-badge subtle">Based on recorded picks</span></header>
        {board.phaseOneBans.length
          ? <ol className="briefing-ban-list">{board.phaseOneBans.map((ban) => <li key={ban.championId}>
            <span className="briefing-rank mono tabular-nums">{ban.rank}</span>
            <ScoutingPortrait championId={ban.championId} championById={championById} className="briefing-portrait" />
            <div><strong>{championName(ban.championId)}</strong><p>{ban.reason}</p></div>
          </li>)}</ol>
          : <p className="briefing-empty">There are not enough confirmed opponent picks yet to name three priority bans.</p>}
      </section>

      <section className="briefing-section" aria-label="What stands out and roster edge">
        <header className="briefing-section-heading"><div><span className="eyebrow mono">What stands out</span><h2>Opponent habits and your roster edge</h2></div><span className="briefing-side-badge subtle">{sideLabel}</span></header>
        <ul className="briefing-callouts">{board.standouts.map((callout, index) => <li key={`${index}:${callout}`}><span className="briefing-callout-mark" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><p className="tabular-nums">{callout}</p></li>)}</ul>
        <div className="briefing-duo-notes" aria-label="Confirmed duo evidence">
          <strong>Confirmed lane pairings</strong>
          {lanePairNotes.length
            ? lanePairNotes.map((note) => <p className="tabular-nums" key={note}>{note}</p>)
            : <p>No recurring Bot–Support or Mid–Jungle pairing meets the minimum completed-game threshold in indexed history.</p>}
          <small>Co-picks and win rates describe indexed history; they do not establish that the pairing caused those results.</small>
        </div>
      </section>

      <section className="briefing-section" aria-label="Opponent roster weaknesses and how to punish">
        <header className="briefing-section-heading"><div><span className="eyebrow mono">Opponent roster weaknesses &amp; how to punish</span><h2>Read the lanes from Top through Support</h2></div></header>
        <div className="briefing-role-grid">{board.roleBriefs.map((entry) => {
          const roleLabel = entry.role.toUpperCase();
          const laneSlot = coachingSide === 'red' ? 'R5' : 'B4/B5';
          const matchupRead = entry.counter
            ? `${championName(entry.counter.ownChampionId)} has a sample-damped +${entry.counter.edgePp.toFixed(1)} pp same-role edge into ${championName(entry.counter.opponentChampionId)} across ${entry.counter.outcomeGames} outcomes. Keep ${laneSlot} available to answer this lane.`
            : entry.pressure
              ? `${championName(entry.pressure.opponentChampionId)} has a sample-damped ${entry.pressure.edgePp.toFixed(1)} pp edge into your ${championName(entry.pressure.ownChampionId)} across ${entry.pressure.outcomeGames} outcomes. Avoid forcing that matchup and keep another ${entry.role} option open.`
              : `No same-role weakness is confirmed by enough completed outcomes. Use ${coachingSide === 'blue' ? 'B1 to secure a proven comfort' : 'R5 to respond once the matchup is visible'} rather than assuming an edge.`;
          return <article className="briefing-role-card" key={entry.role}>
            <span className="briefing-role-badge mono whitespace-nowrap">{roleLabel}</span>
            <div><h3>{entry.role} comfort</h3>
              <p className="tabular-nums">{entry.comfortPicks.length
                ? entry.comfortPicks.map((pick) => `${championName(pick.championId)} (${pick.picks} recorded ${pick.picks === 1 ? 'pick' : 'picks'})`).join(' · ')
                : 'No confirmed role-attributed comfort pick in this sample.'}</p>
              <p className="briefing-role-read tabular-nums">{matchupRead}</p>
            </div>
          </article>;
        })}</div>
        <p className="briefing-lane-coupling">Bot and Support are one lane decision: check both role cards together before committing to a pairing. Mid and Jungle links are secondary and appear only when recorded pair history supports them.</p>
      </section>

      <section className="briefing-section" aria-label="Draft game plans">
        <header className="briefing-section-heading"><div><span className="eyebrow mono">Draft game plans</span><h2>Three ways to enter the draft</h2></div><span className="briefing-side-badge subtle">No live-draft controls</span></header>
        <div className="briefing-plan-grid">{board.gamePlans.map((plan, index) => <article className="briefing-plan-card" key={plan.title}>
          <header><span className="briefing-plan-index mono tabular-nums">Plan {index + 1}</span><span className={`briefing-side-badge ${coachingSide}`}>{plan.sideLabel}</span></header>
          <h3>{plan.title.replace(/^Plan \d+: /, '')}</h3>
          <dl>
            <div><dt>Phase 1 bans</dt><dd className="tabular-nums">{names(plan.phaseOneBanChampionIds, 'No confirmed ban target yet.')}</dd></div>
            <div><dt>Priority picks</dt><dd>{names(plan.priorityPickChampionIds, 'No mapped team comfort pick is available yet.')}</dd></div>
            <div><dt>Phase 2 targets</dt><dd className="tabular-nums">{plan.phaseTwoTargets.length
              ? plan.phaseTwoTargets.map((target) => `${target.role}: ${championName(target.ownChampionId)} into ${championName(target.opponentChampionId)} (${target.edgePp > 0 ? '+' : ''}${target.edgePp.toFixed(1)} pp, ${target.outcomeGames} outcomes)`).join('; ')
              : 'No same-role counter target clears the evidence threshold yet.'}</dd></div>
          </dl>
          <p className="briefing-plan-rationale tabular-nums">{plan.rationale}</p>
        </article>)}</div>
      </section>
      <p className="briefing-footnote">All tendencies and matchup notes come from indexed professional drafts and recorded outcomes. Small samples are described as uncertain; no draft result is guaranteed.</p>
    </div>
  );
}

function scoutingStatusCopy(status: TeamScoutingBrief['status'], teamId?: string): string {
  if (status === 'missing-index') return 'The GRID draft-turn index is unavailable.';
  if (status === 'unmapped-team' || !teamId) return 'This opponent is not mapped to a GRID team ID.';
  if (status === 'refresh-required') return 'The loaded index has no per-game action log yet. Refresh the public draft-turn index to enable chronological scouting.';
  if (status === 'window-unavailable') return 'This recency view needs dated GRID games; no valid timestamps are indexed for this opponent.';
  if (status === 'no-drafts') return 'No indexed complete drafts are available for this opponent and filter.';
  return '';
}

function ScoutingPortrait({
  championId,
  championById,
  className = 'scouting-portrait',
}: {
  championId: number;
  championById: Map<number, Champion>;
  className?: string;
}) {
  const champion = championById.get(championId);
  if (!champion) return <span className={`${className} scouting-portrait-missing`} aria-hidden="true">—</span>;
  return <img className={className} src={getChampionIconUrl(champion)} alt="" title={champion.name} />;
}

function scoutRosterLane(player: ActiveRosterPlayer): string | null {
  const rawRole = player.role
    ?? (player as { position?: unknown }).position
    ?? (player as { lane?: unknown }).lane;
  const direct = typeof rawRole === 'string' ? normalizeDraftRole(rawRole) : null;
  if (direct) return direct;
  // Live verified-lane lookup (single-lane profile, else single manual
  // override) covers insights built before those maps were populated.
  const singleLane = (roles: readonly string[]): string | null => {
    const lanes = new Set(roles.flatMap((role) => {
      const normalized = normalizeDraftRole(role);
      return normalized ? [normalized] : [];
    }));
    return lanes.size === 1 ? [...lanes][0] : null;
  };
  return singleLane(gridDataService.getPlayerProfileRoles(player.playerId))
    ?? singleLane(gridDataService.getPlayerManualRoles(player.playerId));
}

function ScoutRosterPlayer({ player, lane: resolvedLane }: { player: ActiveRosterPlayer; lane?: string | null }) {
  const lane = resolvedLane ?? scoutRosterLane(player);
  return (
    <span className="scouting-roster-player">
      <span className="scouting-roster-copy">
        <strong>{player.playerName}</strong>
        <small>{lane ? lane.toUpperCase() : 'ROLE UNASSIGNED'}</small>
      </span>
    </span>
  );
}

function ScoutingRankCard({
  title,
  action,
  brief,
  championById,
  roleFilter = 'All Roles',
  onRoleFilterChange,
  observedRoleGames,
  roleGamesByGame,
}: {
  title: string;
  action: 'pick' | 'ban';
  brief: TeamScoutingBrief;
  championById: Map<number, Champion>;
  roleFilter?: string;
  onRoleFilterChange?: (role: string) => void;
  observedRoleGames?: Record<number, Record<string, number>>;
  roleGamesByGame?: Record<string, Record<number, Record<string, number>>>;
}) {
  const entries = action === 'pick' ? brief.topPicks : brief.topBans;
  // Restrict lane tallies to this brief's game slice so filtered counts and
  // rates share the slice denominator (never all-time games over window drafts).
  // Contract: an absent or empty per-game map means no slice tallies are
  // available, so attribution falls back to the aggregate championRoleGames.
  // A populated map restricts attribution to brief.gameIds even when the
  // overlap is zero (genuinely no attributed appearances in the slice).
  // Ban attribution (Option A): a ban has no playing player, so a banned
  // champion's candidate lanes are (1) lanes this team's players have played
  // it in at the active slice/aggregate precedence, else (2) its normalized
  // catalog roles, else (3) unassigned. Membership/filtering only — ban
  // counts and rates always stay the window ban counts from the brief.
  const sliceLaneGamesByChampion = restrictLaneGamesToSlice(roleGamesByGame, brief.gameIds);
  const roleSortedEntries = selectScoutingPicksByRole(entries, {
    filter: roleFilter,
    observedRoleGamesByChampion: observedRoleGames,
    laneGamesInSliceByChampion: sliceLaneGamesByChampion,
    sortFilteredByCount: action === 'ban',
    // Catalog is the last tier (sentinel games 0) for champions with no
    // observed lanes at either precedence level; counts/rates stay
    // window-bound below.
    useCatalogFallback: true,
    catalogRolesByChampion: new Map([...championById.values()].map((champion) => [champion.id, champion.roles])),
  });
  // Picks in a single-role view display that lane's own slice appearances;
  // bans keep their window ban count/rate (lane tallies only place them).
  // Catalog-attributed picks (all lane games sentinel 0) keep their window
  // pick count/rate, so filtered rates stay slice-bound and <= 100%.
  const isFiltered = roleFilter !== 'All Roles';
  const displayPicks = action === 'pick'
    ? roleSortedEntries.map((entry) => {
      if (!isFiltered) return entry.pick;
      if (entry.resolvedRoles.length > 0 && entry.resolvedRoles.every(({ games }) => games === 0)) return entry.pick;
      const laneGames = entry.resolvedRoles.find(({ role }) => role === roleFilter)?.games ?? 0;
      return { ...entry.pick, count: laneGames, rate: brief.totalDrafts > 0 ? laneGames / brief.totalDrafts * 100 : 0 };
    })
    : roleSortedEntries.map((entry) => entry.pick);
  const displayEntries = catalogueScoutingPicks(
    displayPicks,
    new Map([...championById.values()].map((champion) => [champion.id, champion.name])),
  );
  const resolvedRolesByChampion = new Map(roleSortedEntries.map((entry) => [entry.pick.championId, entry.resolvedRoles]));
  const roleLabelFor = (championId: number) => {
    const roles = resolvedRolesByChampion.get(championId);
    if (!roles?.length) return 'ROLE NOT RECORDED';
    // In a single-lane view the badge names only that lane (BOT for Bot) —
    // the count/rate beside it are that lane's slice appearances for picks,
    // or the window ban count for bans. All Roles shows every lane observed.
    if (isFiltered) {
      return roles.some(({ role }) => role === roleFilter)
        ? roleFilter.toUpperCase()
        : 'ROLE NOT RECORDED';
    }
    return roles.map(({ role }) => role.toUpperCase()).join(' / ');
  };
  // Explicit podium mapping over the descending-sorted entries: #1 center,
  // #2 left, #3 right (DOM order below); #4+ render as list rows after it.
  const podium = [
    { entry: displayEntries[1], rank: 2 },
    { entry: displayEntries[0], rank: 1 },
    { entry: displayEntries[2], rank: 3 },
  ].filter((slot): slot is { entry: (typeof displayEntries)[number]; rank: number } => slot.entry !== undefined);
  const emptyCopy = brief.status === 'ready'
    ? `No ${action} actions are recorded in this window.`
    : scoutingStatusCopy(brief.status, brief.teamId);
  const filteredEmptyCopy = `No ${roleFilter.toUpperCase()} ${action}s in this MAP SIDE / DATA WINDOW slice.`;
  return (
    <section className={`scouting-card scouting-rank-card ${action === 'ban' ? 'is-ban' : 'is-pick'}`}>
      <header className="scouting-card-header"><span>{title}</span><small>RATE · COUNT</small></header>
      {onRoleFilterChange && (
        <div className="scouting-role-filter" role="group" aria-label={`Filter top ${action}s by role`}>
          {(['All Roles', ...DRAFT_ROLES] as const).map((role) => (
            <button key={role} type="button" aria-pressed={roleFilter === role} className={roleFilter === role ? 'scouting-filter is-active' : 'scouting-filter'} onClick={() => onRoleFilterChange(role)}>{role === 'All Roles' ? 'All Roles' : role.toUpperCase()}</button>
          ))}
        </div>
      )}
      {entries.length === 0
        ? <p className="scouting-empty">{emptyCopy}</p>
        : displayEntries.length === 0
          ? <p className="scouting-empty">{roleFilter !== 'All Roles' ? filteredEmptyCopy : emptyCopy}</p>
          : <>
          <div className="scouting-podium">
            {podium.map(({ entry, rank }) => {
              const champion = championById.get(entry.championId);
              if (!champion) return null;
              return (
                <article className={`scouting-podium-item podium-${rank}`} key={entry.championId}>
                  <span className="scouting-rank mono">#{rank}</span>
                  <div
                    className={`scouting-podium-art${rank === 1 ? ' has-splash' : ''}`}
                    style={rank === 1 ? { backgroundImage: `linear-gradient(180deg, rgba(10,10,12,.08), rgba(10,10,12,.92)), url("${getChampionSplashUrl(champion)}")` } : undefined}
                  >
                    <ScoutingPortrait championId={entry.championId} championById={championById} className="scouting-podium-icon" />
                  </div>
                  <strong title={champion.name}>{champion.name}</strong>
                  <small>{roleLabelFor(entry.championId)}</small>
                  <b className="mono">{entry.rate.toFixed(1)}%</b>
                  <small>{entry.count} {action}{entry.count === 1 ? '' : 's'}</small>
                </article>
              );
            })}
          </div>
          {displayEntries.length > 3 && (
            <ol className="scouting-rank-list" start={4}>
              {displayEntries.slice(3, 6).map((entry, index) => {
                const champion = championById.get(entry.championId);
                if (!champion) return null;
                return (
                  <li key={entry.championId}>
                    <span className="scouting-rank mono">#{index + 4}</span>
                    <ScoutingPortrait championId={entry.championId} championById={championById} />
                    <strong title={champion.name}>{champion.name}</strong>
                    <span className="scouting-rate-bar"><i style={{ width: `${Math.max(0, Math.min(100, entry.rate))}%` }} /></span>
                    <b className="mono">{entry.rate.toFixed(1)}%</b>
                    <small>{entry.count}</small>
                  </li>
                );
              })}
            </ol>
          )}
        </>}
    </section>
  );
}

function ScoutingTrendCard({
  brief,
  championById,
  direction,
  observedRoleGames,
  roleGamesByGame,
}: {
  brief: TeamScoutingBrief;
  championById: Map<number, Champion>;
  direction: 'up' | 'down';
  observedRoleGames?: Record<number, Record<string, number>>;
  roleGamesByGame?: Record<string, Record<number, Record<string, number>>>;
}) {
  const [roleFilter, setRoleFilter] = useState<string>('All Roles');
  const trends = brief.trends;
  const isRising = direction === 'up';
  const entries = isRising ? trends.rising : trends.falling;
  // Same fallback chain as bans for lane membership only: slice observed
  // lanes -> aggregate observed lanes -> catalog -> unassigned. Rates and
  // pp deltas come untouched from the brief's picks-only trend computation.
  const sliceLaneGamesByChampion = restrictLaneGamesToSlice(roleGamesByGame, brief.gameIds);
  const catalogRolesByChampion = new Map([...championById.values()].map((champion) => [champion.id, champion.roles]));
  const candidateRolesByChampion = new Map(entries.map((entry) => [entry.championId, resolveCandidateRoles(entry.championId, {
    observedRoleGamesByChampion: observedRoleGames,
    laneGamesInSliceByChampion: sliceLaneGamesByChampion,
    catalogRolesByChampion,
    useCatalogFallback: true,
  })]));
  const visibleEntries = filterTrendEntriesByRole(entries, roleFilter, candidateRolesByChampion);
  const isFiltered = roleFilter !== 'All Roles';
  const leader = visibleEntries[0];
  const leaderChampion = leader ? championById.get(leader.championId) : undefined;
  const callout = leaderChampion && leader
    ? `${leaderChampion.name}'s pick priority ${isRising ? 'rose' : 'fell'} the most, from ${leader.beforeRate.toFixed(1)}% pick rate in ${trends.beforeLabel} to ${leader.afterRate.toFixed(1)}% in ${trends.afterLabel}.`
    : `No ${isRising ? 'rising' : 'declining'} pick-priority change is available in this comparison.`;
  const roleLabelFor = (championId: number) => {
    const roles = candidateRolesByChampion.get(championId);
    if (!roles?.length) return 'ROLE NOT RECORDED';
    if (isFiltered) return roleFilter.toUpperCase();
    return roles.map(({ role }) => role.toUpperCase()).join(' / ');
  };

  return (
    <section className={`scouting-card scouting-trend-card trend-${direction}`}>
      <header className="scouting-card-header">
        <span>{isRising ? 'RISING PICK PRIORITY' : 'DECLINING PICK PRIORITY'}</span>
        <small>{trends.beforeLabel} → {trends.afterLabel}</small>
      </header>
      <div className="scouting-role-filter" role="group" aria-label={`Filter ${isRising ? 'rising' : 'declining'} pick priority by role`}>
        {(['All Roles', ...DRAFT_ROLES] as const).map((role) => (
          <button key={role} type="button" aria-pressed={roleFilter === role} className={roleFilter === role ? 'scouting-filter is-active' : 'scouting-filter'} onClick={() => setRoleFilter(role)}>{role === 'All Roles' ? 'All Roles' : role.toUpperCase()}</button>
        ))}
      </div>
      {trends.status !== 'ready'
        ? <div className="scouting-trend-notice">
          <strong>{trends.status === 'limited' ? 'LOW SAMPLE' : 'COMPARISON UNAVAILABLE'}</strong>
          <p>{trends.note || scoutingStatusCopy(brief.status, brief.teamId)}</p>
          {trends.beforeDrafts + trends.afterDrafts > 0 && <small>{trends.comparisonMode === 'patch'
            ? `${trends.beforeDrafts} prior-patch · ${trends.afterDrafts} latest-patch drafts`
            : trends.comparisonMode === 'year' || trends.comparisonMode === 'event'
              ? `${trends.beforeDrafts} prior · ${trends.afterDrafts} selected drafts`
              : `${trends.beforeDrafts} prior · ${trends.afterDrafts} recent drafts`}</small>}
        </div>
        : <>
          <p className="scouting-card-callout">{callout}</p>
          {trends.note && <p className="scouting-trend-window-note">{trends.note}</p>}
          {entries.length === 0
            ? <p className="scouting-empty">No champion changed pick priority in this direction.</p>
            : visibleEntries.length === 0
              ? <p className="scouting-empty">No {roleFilter.toUpperCase()} pick-priority change in this comparison.</p>
              : <div className="scouting-trend-list">
              {visibleEntries.map((entry) => {
                const champion = championById.get(entry.championId);
                if (!champion) return null;
                const beforePosition = Math.max(0, Math.min(100, entry.beforeRate));
                const afterPosition = Math.max(0, Math.min(100, entry.afterRate));
                const lineStart = Math.min(beforePosition, afterPosition);
                const lineWidth = Math.abs(afterPosition - beforePosition);
                return (
                  <div className="scouting-trend-row" key={entry.championId}>
                    <ScoutingPortrait championId={entry.championId} championById={championById} />
                    <strong title={champion.name}>{champion.name}</strong>
                    <small className="scouting-trend-role">{roleLabelFor(entry.championId)}</small>
                    <b className="scouting-trend-delta mono">{entry.deltaPp > 0 ? '+' : ''}{entry.deltaPp.toFixed(1)} pp</b>
                    <span className="scouting-trend-values mono">{entry.beforeRate.toFixed(1)}% → {entry.afterRate.toFixed(1)}%</span>
                    <div className="scouting-trend-track" aria-label={`${entry.beforeRate.toFixed(1)} percent to ${entry.afterRate.toFixed(1)} percent pick rate`}>
                      <i style={{ left: `${lineStart}%`, width: `${lineWidth}%` }} />
                      <span className="previous" style={{ left: `${beforePosition}%` }} />
                      <span className="current" style={{ left: `${afterPosition}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>}
          <p className="scouting-card-footnote">{trends.comparisonMode && trends.comparisonMode !== 'games'
            ? `${trends.beforeDrafts} ${trends.beforeLabel} · ${trends.afterDrafts} ${trends.afterLabel} drafts; pick-rate delta in percentage points.`
            : `${trends.beforeDrafts} prior · ${trends.afterDrafts} recent drafts; pick-rate delta in percentage points.`}</p>
        </>}
    </section>
  );
}

function ScoutingTimingCard({
  title,
  entries,
  brief,
  championById,
  direction,
  observedRoleGames,
  roleGamesByGame,
}: {
  title: string;
  entries: TeamScoutingBrief['priorityPicks'];
  brief: TeamScoutingBrief;
  championById: Map<number, Champion>;
  direction: 'early' | 'late';
  observedRoleGames?: Record<number, Record<string, number>>;
  roleGamesByGame?: Record<string, Record<number, Record<string, number>>>;
}) {
  const [roleFilter, setRoleFilter] = useState<string>('All Roles');
  const isFiltered = roleFilter !== 'All Roles';
  const sliceLaneGamesByChampion = restrictLaneGamesToSlice(roleGamesByGame, brief.gameIds);
  const catalogRolesByChampion = new Map([...championById.values()].map((entry) => [entry.id, entry.roles]));
  const candidateRolesFor = (championId: number) => resolveCandidateRoles(championId, {
    observedRoleGamesByChampion: observedRoleGames,
    laneGamesInSliceByChampion: sliceLaneGamesByChampion,
    catalogRolesByChampion,
    useCatalogFallback: true,
  });
  const visibleEntries = isFiltered
    ? entries.filter((entry) => candidateRolesFor(entry.championId).some(({ role }) => role === roleFilter))
    : entries;
  const leader = visibleEntries[0];
  const champion = leader ? championById.get(leader.championId) : undefined;
  const callout = champion && leader
    ? `${champion.name} goes ${direction === 'early' ? 'earliest' : 'latest'}, on average as team pick ${leader.averagePickSlot.toFixed(1)} of 5.`
    : `No repeat-pick timing meets the sample threshold for ${title.toLowerCase()}.`;
  const showPatch = brief.window === 'all-patches';
  return (
    <section className={`scouting-card scouting-timing-card timing-${direction}`}>
      <header className="scouting-card-header"><span>{title}</span><small>AVERAGE PICK SLOT</small></header>
      <div className="scouting-role-filter" role="group" aria-label={`Filter ${title.toLowerCase()} by role`}>
        {(['All Roles', ...DRAFT_ROLES] as const).map((role) => (
          <button key={role} type="button" aria-pressed={roleFilter === role} className={roleFilter === role ? 'scouting-filter is-active' : 'scouting-filter'} onClick={() => setRoleFilter(role)}>{role === 'All Roles' ? 'All Roles' : role.toUpperCase()}</button>
        ))}
      </div>
      <p className="scouting-card-callout">{callout}</p>
      <div className="scouting-track-labels mono"><span>1ST PICK</span><span>5TH PICK</span></div>
      {entries.length === 0
        ? <p className="scouting-empty">{brief.status === 'ready'
          ? 'No champion meets the repeat-pick sample threshold in this window.'
          : scoutingStatusCopy(brief.status, brief.teamId)}</p>
        : visibleEntries.length === 0
          ? <p className="scouting-empty">No {roleFilter.toUpperCase()} repeat picks in this window.</p>
          : <div className="scouting-timing-list">
          {visibleEntries.slice(0, 5).map((entry) => {
            const timingChampion = championById.get(entry.championId);
            if (!timingChampion) return null;
            const position = Math.max(0, Math.min(100, (entry.averagePickSlot - 1) / 4 * 100));
            return (
              <div className="scouting-timing-row" key={entry.championId}>
                <ScoutingPortrait championId={entry.championId} championById={championById} />
                <strong title={timingChampion.name}>{timingChampion.name}{showPatch && entry.patch ? <span className="scouting-timing-patch">{` · ${formatPatchLabel(entry.patch)}`}</span> : null}</strong>
                <div className="scouting-timing-track" aria-label={`Average team pick ${entry.averagePickSlot.toFixed(1)} of 5`}>
                  <i style={{ left: `${position}%` }} />
                </div>
                <b className="mono">PICK {entry.averagePickSlot.toFixed(1)}</b>
              </div>
            );
          })}
        </div>}
      <p className="scouting-card-footnote">Includes champions picked in this window.</p>
    </section>
  );
}

function ScoutingPairCard({
  title,
  entries,
  totalDrafts,
  championById,
  backToBack,
}: {
  title: string;
  entries: TeamScoutingBrief['commonDuos'];
  totalDrafts: number;
  championById: Map<number, Champion>;
  backToBack: boolean;
}) {
  const renderPairName = (championIds: [number, number]) => championIds
    .map((id) => championById.get(id)?.name)
    .filter((name): name is string => !!name);
  const leader = entries[0];
  const leaderNames = leader ? renderPairName(leader.championIds) : [];
  const emptyCopy = totalDrafts === 0
    ? 'No indexed drafts are available for this team and filter.'
    : 'No pair observations are available in this window.';
  const pairName = leaderNames.length > 0 ? leaderNames.join(' + ') : 'This pair';
  const callout = leader
    ? `${pairName} is the most common ${backToBack ? 'back-to-back pair' : 'duo'}, on one team in ${leader.rate.toFixed(1)}% of drafts.`
    : '';
  return (
    <section className={`scouting-card scouting-pair-card${backToBack ? ' is-back-to-back' : ''}`}>
      <header className="scouting-card-header"><span>{title}</span><small>{totalDrafts} drafts</small></header>
      {!leader
        ? <p className="scouting-empty">{emptyCopy}</p>
        : <>
          <p className="scouting-card-callout">{callout}</p>
          <article className="scouting-pair-feature">
            <span className="eyebrow mono">TOP PAIR · {backToBack ? 'CONSECUTIVE TEAM PICKS' : 'SAME DRAFT'}</span>
            <div className="scouting-pair-art">
              {leader.championIds.map((id) => <ScoutingPortrait key={id} championId={id} championById={championById} />)}
            </div>
            <strong>{leaderNames.join(' + ') || 'Champion unavailable'}</strong>
            <b className="mono">{leader.rate.toFixed(1)}%</b>
            <small>{leader.count} drafts</small>
          </article>
          {entries.length > 1 && (
            <ol className="scouting-pair-list" start={2}>
              {entries.slice(1, 4).map((entry, index) => (
                <li key={`${entry.championIds[0]}-${entry.championIds[1]}`}>
                  <span className="mono scouting-pair-rank">#{index + 2}</span>
                  <span className="scouting-pair-bar-art">
                    {entry.championIds.map((id) => <ScoutingPortrait key={id} championId={id} championById={championById} />)}
                  </span>
                  <strong title={renderPairName(entry.championIds).join(' + ')}>{renderPairName(entry.championIds).join(' + ') || 'Champion unavailable'}</strong>
                  <span className="scouting-pair-rate-bar"><i style={{ width: `${Math.max(0, Math.min(100, entry.rate))}%` }} /></span>
                  <b className="mono">{entry.rate.toFixed(1)}%</b>
                </li>
              ))}
            </ol>
          )}
        </>}
      {leader && <p className="scouting-card-footnote">{backToBack ? 'These are consecutive picks for this team within one pick phase; intervening opponent picks do not break the pair.' : 'Both champions were picked by this team in the same indexed game.'}</p>}
    </section>
  );
}

function LiveContent(props: CoachContentProps) {
  const { state, game, decision, scenarios, teams, insights, gridTeamIds, canLockRecommendation, policySnapshotStatus, onLock, championById, lineups, selectedPatch } = props;
  const liveApproach = useMemo(
    () => makeDraftApproachContext(props).approach,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [championById, gridTeamIds, insights, lineups, selectedPatch, state.userSide, teams],
  );
  const [previewMode, setPreviewMode] = useState(false);
  const [previewChampionId, setPreviewChampionId] = useState<number | null>(null);
  const [selectedEvidenceKey, setSelectedEvidenceKey] = useState<string | null>(null);
  useEffect(() => { setPreviewChampionId(null); setSelectedEvidenceKey(null); }, [state.history.length]);
  const opponent = opposingSide(state.userSide);
  const currentAction = state.phase === 'ban' || state.phase === 'pick'
    ? `${state.side.toUpperCase()} ${state.phase.toUpperCase()}`
    : state.phase === 'complete' ? 'DRAFT COMPLETE' : 'SETUP';
  const roleProbabilityEntries = Object.entries(decision?.openRoleProbabilities || {})
    .sort(([left], [right]) => ['Top', 'Jungle', 'Mid', 'Bot', 'Support'].indexOf(left) - ['Top', 'Jungle', 'Mid', 'Bot', 'Support'].indexOf(right));
  const teamSupport = (['blue', 'red'] as const).map((side) => {
    const teamId = gridTeamIds[side];
    const profile = teamId ? insights?.teams[teamId] : undefined;
    return {
      side,
      name: teams[side].name,
      status: !teamId ? 'UNMAPPED · PROFILE UNAVAILABLE' : profile ? `${profile.matches} recorded games` : 'MAPPED · PROFILE UNAVAILABLE',
    };
  });
  const turnIndex = insights?.draftTurnIndex;
  const takenChampionIds = new Set([
    ...state.bans.blue, ...state.bans.red,
    ...state.picks.blue.map((pick) => pick.championId),
    ...state.picks.red.map((pick) => pick.championId),
  ]);
  const lockedChampionIds = new Set(state.picks[state.userSide].map((pick) => pick.championId));
  const inPhaseTwo = state.history.length >= 12;
  const phaseTwoAlerts = inPhaseTwo
    ? liveApproach.plan.banPriorities.filter((entry) => !takenChampionIds.has(entry.banChampionId)
      && (entry.banType !== 'COUNTER_PROTECTION' || !entry.pairedTargetChampionId || lockedChampionIds.has(entry.pairedTargetChampionId)))
    : [];
  const opponentGridTeamId = gridTeamIds[opponent];
  const opponentChampionRoleGames = opponentGridTeamId ? insights?.teams[opponentGridTeamId]?.championRoleGames : undefined;
  const opponentFlexAlerts = state.picks[opponent].flatMap((pick) => {
    // Flex means the opponent's players have actually played this champion
    // in multiple lanes; catalog roles alone never raise an alert.
    const observed = opponentChampionRoleGames?.[pick.championId];
    const roles = observed
      ? Object.entries(observed).filter(([, games]) => games > 0).sort((left, right) => right[1] - left[1]).map(([role]) => role)
      : [];
    return roles.length > 1 ? [{ championId: pick.championId, roles }] : [];
  });
  const livePreview = previewChampionId !== null
    ? buildLiveDraftPreview(state, previewChampionId, championById.size, liveApproach.plan.banPriorities)
    : null;

  if (!game) return <div className="coach-page"><span className="eyebrow mono">LIVE DRAFT</span><p className="empty-note">Draft hasn't started.</p></div>;
  if (game.status === 'complete') return <div className="coach-page"><span className="eyebrow mono">LIVE DRAFT</span><p className="empty-note">Game complete — see Review.</p></div>;
  if (!decision || scenarios.length === 0) {
    const openingBan = liveApproach.plan.banPriorities[0];
    const openingLock = liveApproach.plan.priorityLocksAndFlex[0];
    if (openingBan || openingLock) {
      const openingChampion = openingBan
        ? championById.get(openingBan.banChampionId)
        : championById.get(openingLock!.championId);
      const openingEntry = openingBan ?? openingLock!;
      return (
        <div className="coach-page coach-page-live">
          <span className="eyebrow mono">{currentAction} · TURN 0 · GAME {game.gameNumber}</span>
          <h1>{openingBan ? `OPENING BAN · ${openingChampion?.name ?? openingBan.banChampionId}` : `OPENING LOCK · ${openingChampion?.name ?? openingLock!.championId}`}</h1>
          <p>{teams[state.userSide].name} opens on the {state.userSide.toUpperCase()} side: {openingEntry.headline}. Live turn-by-turn recommendations populate from the first action; this opening call comes directly from the Draft Approach plan.</p>
          <div className="draft-approach-proof">{openingEntry.proofMetrics.map((metric) => <span className="mono" key={metric}>{metric}</span>)}</div>
          <p className="data-caveat">{openingEntry.reason}</p>
        </div>
      );
    }
    return <div className="coach-page"><span className="eyebrow mono">{currentAction} · GAME {game.gameNumber}</span><p className="empty-note">No recommendations are available for this position.</p></div>;
  }

  const evidenceKeyForScenario = (scenario: DraftScenario) => `${scenario.recommendation.champion.id}:${decision.actionType}:${scenario.recommendation.champion.roles[0] ?? ''}`;
  const selectedScenarioIndex = Math.max(0, decision.candidates.findIndex((scenario) => evidenceKeyForScenario(scenario) === selectedEvidenceKey));
  const selectedScenario = decision.candidates[selectedScenarioIndex] ?? decision.candidates[0];
  const selectedChampion = selectedScenario?.recommendation.champion;
  const selectedTierLabel = selectedScenario && selectedChampion
    ? getRecommendationOptionLabel(selectedScenarioIndex, decision.actionType, false, selectedChampion.roles.length)
    : '';

  return (
    <motion.div className="coach-page coach-page-live" initial="hidden" animate="visible" variants={liveContentVariants}>
      <motion.div className="live-context" variants={liveSectionVariants}>
        <span className="eyebrow mono">NEXT COACHED ACTION</span>
        <h1>{decision.actionType.toUpperCase()} · {decision.roleNeeded || decision.roleOptions.join(' / ') || 'ROLE UNRESOLVED'}</h1>
        <p>{state.side === state.userSide
          ? 'Current action evaluated from the locked board and attached evidence.'
          : `${teams[opponent].name} is on the clock; I am holding recommendations for ${teams[state.userSide].name}'s next action.`}</p>
        <p className="recommendation-score-note">Options are ranked from weighted draft-fit signals. Scores compare these candidates; they are not win odds or a verdict on pro actions.</p>
        <button className="quiet-button mono" type="button" aria-pressed={previewMode} onClick={() => { setPreviewMode((value) => !value); setPreviewChampionId(null); }}>
          {previewMode ? 'PREVIEW MODE ON — BOARD UNCHANGED' : 'PREVIEW MODE'}
        </button>
      </motion.div>

      <motion.div className="intent-strip" variants={liveSectionVariants}>
        {decision.roleOptions.length > 0 && <span className="intent-chip">ROLE · {decision.roleOptions.join(' / ')}</span>}
        {decision.styleOptions.length > 0 && <span className="intent-chip">STYLE · {decision.styleOptions.join(' / ')}</span>}
        {decision.openResponsibilities.length > 0 && <span className="intent-chip">OPEN · {decision.openResponsibilities.join(' / ')}</span>}
      </motion.div>

      {(phaseTwoAlerts.length > 0 || opponentFlexAlerts.length > 0) && (
        <motion.section className="coach-section" variants={liveSectionVariants} aria-label="Live draft alerts">
          <div className="section-label"><span>{inPhaseTwo ? 'PHASE 2 · STILL OPEN' : 'LIVE ALERTS'}</span><span className="mono">{state.history.length} ACTIONS</span></div>
          {phaseTwoAlerts.map((entry) => (
            <div className="review-audit-row" key={`phase2-${entry.banChampionId}`}>
              <span className="eyebrow mono">{entry.banType.replace(/_/g, ' ')} · STILL AVAILABLE</span>
              <strong>{entry.headline}</strong>
              <span>{entry.reason}</span>
            </div>
          ))}
          {opponentFlexAlerts.map((alert) => (
            <div className="review-audit-row" key={`flex-${alert.championId}`}>
              <span className="eyebrow mono">OPPONENT FLEX ALERT</span>
              <strong>{championById.get(alert.championId)?.name ?? alert.championId} — {alert.roles.join(' / ')}</strong>
              <span>{teams[opponent].name} has recorded this champion in multiple roles; keep the remaining counterpick plan flexible.</span>
            </div>
          ))}
        </motion.section>
      )}

      {livePreview && (
        <motion.section className="coach-section" variants={liveSectionVariants} aria-label="Live draft preview">
          <div className="section-label"><span>PREVIEW · {livePreview.actionType.toUpperCase()} {championById.get(livePreview.championId)?.name ?? livePreview.championId}</span><span className="mono">{livePreview.availableChampionCount} CHAMPIONS LEFT IN POOL</span></div>
          <strong>{teams[state.userSide].name} {livePreview.actionType === 'pick' ? 'locks' : 'bans'} {championById.get(livePreview.championId)?.name ?? livePreview.championId} on the {state.userSide.toUpperCase()} side — preview only</strong>
          <p className="data-caveat">Nothing on the board has changed: no pick or ban is committed, and Undo, Reset and side swap still work on the real draft. Phase-2 alerts still open after this preview: {livePreview.phaseTwoAlertChampionIds.length ? livePreview.phaseTwoAlertChampionIds.map((id) => championById.get(id)?.name ?? id).join(', ') : 'none'}.</p>
          <div className="draft-approach-scopes">
            <button className="recommendation-lock" type="button" disabled={!canLockRecommendation} onClick={() => { onLock(livePreview.championId); setPreviewChampionId(null); setPreviewMode(false); }}>COMMIT {championById.get(livePreview.championId)?.name ?? livePreview.championId}</button>
            <button className="quiet-button mono" type="button" onClick={() => setPreviewChampionId(null)}>CLEAR PREVIEW</button>
          </div>
        </motion.section>
      )}

      {decision.actionType === 'pick' && roleProbabilityEntries.length > 0 && (
        <section className="coach-section role-probability-section">
          <div className="section-label"><span>ROLE SLOT RESOLUTION</span><span className="mono">{decision.openRoleCount} unfilled</span></div>
          <div className="role-probability-grid">
            {roleProbabilityEntries.map(([role, probability]) => (
              <div className="role-probability-chip" key={role}>
                <strong>{role}</strong>
                <span>{getRoleSlotPresentation(role, probability).label}</span>
              </div>
            ))}
          </div>
          <p className="data-caveat">These are solver shares across equally weighted maximum-coverage assignments—not calibrated lane probabilities. No live pick is bound to a player slot.</p>
        </section>
      )}

      <section className="coach-section live-data-support">
        <div className="section-label"><span>DATA SUPPORT ATTACHED TO THIS VIEW</span></div>
        <div className="live-data-support-grid">
          {teamSupport.map(({ side, name, status }) => (
            <div key={side}>
              <span>{name} · GRID TEAM MAP</span>
              <strong>{status}</strong>
            </div>
          ))}
          <div>
            <span>ALL-PATCH PICK COVERAGE</span>
            <strong>{formatArchivePickCoverage(insights)}</strong>
          </div>
          <div>
            <span>PATCH PICK HISTORY</span>
            <strong>{formatCurrentPatchCoverage(insights)}</strong>
          </div>
          <div>
            <span>TURN HISTORY INDEX</span>
            <strong>{turnIndex
              ? `${turnIndex.indexedGames}/${turnIndex.completedGames} games · ${Object.keys(turnIndex.turns).length} turn keys`
              : 'MISSING OR INVALID · TURN PRIORITY OMITTED'}</strong>
          </div>
        </div>
        <p className="data-caveat">Counts report archive coverage, not recommendation probabilities or coach intent. Missing mappings and histories are unavailable evidence, not proof of zero player or team preference.</p>
      </section>

      {policySnapshotStatus && (
        <section className="coach-section optional-source-status">
          <div className="section-label"><span>HISTORICAL POLICY SNAPSHOT</span></div>
          <p className="data-caveat">{policySnapshotStatus}</p>
        </section>
      )}

      <motion.div className="recommendation-list" variants={recommendationListVariants}>
        {decision.candidates.map((scenario, index) => {
          const champion = scenario.recommendation.champion;
          const lead = decision.candidates[0]?.recommendation.champion;
          const preservesIntent = decision.actionType === 'pick' && !!lead && index > 0
            && isIntentPreservingAlternative(champion, lead, {
              roleOptions: decision.roleOptions,
              styleNeeded: decision.styleNeeded,
              styleOptions: decision.styleOptions,
            });
          const optionLabel = getRecommendationOptionLabel(index, decision.actionType, preservesIntent, champion.roles.length);
          const policyActions = [...new Map(
            [...scenario.prefix, ...scenario.opponentReply]
              .filter((action) => action.modelProbability !== undefined && action.leagueProbability !== undefined)
              .map((action) => [`${action.type}-${action.side}-${action.champion.id}`, action]),
          ).values()].filter((action) => action.side === opponent);
          return (
            <motion.article key={champion.id} variants={recommendationCardVariants} className={`recommendation-card${index === 0 ? ' recommendation-primary' : ''}${evidenceKeyForScenario(scenario) === selectedEvidenceKey ? ' is-selected' : ''} min-w-0`} aria-pressed={evidenceKeyForScenario(scenario) === selectedEvidenceKey} onClick={() => setSelectedEvidenceKey(evidenceKeyForScenario(scenario))}>
              <div className="recommendation-artwork">
                <img
                  className="recommendation-art"
                  src={getChampionSplashUrl(champion)}
                  alt=""
                  onError={(event) => {
                    event.currentTarget.onerror = null;
                    event.currentTarget.src = getChampionIconUrl(champion);
                  }}
                />
                <div className="recommendation-art-shade" />
                <div className="recommendation-art-copy">
                  <span className="recommendation-rank mono">{String(index + 1).padStart(2, '0')} · {optionLabel}</span>
                  <h2>{champion.name}</h2>
                </div>
                <div className="recommendation-score mono"><strong>{scenario.score.toFixed(2)}</strong><small>WEIGHTED SCORE</small></div>
              </div>
              <div className="recommendation-main">
                <div className="recommendation-role mono">
                  <span>ELIGIBLE ROLES</span>
                  <strong>{champion.roles.join(' / ')}</strong>
                </div>
                <p className="recommendation-reason">{scenario.whyNow}</p>
                <div className="recommendation-tradeoff">
                  <span className="eyebrow mono">TRADE-OFF</span>
                  <p>{scenario.tradeoff}</p>
                </div>
                <div className="recommendation-meta mono">
                  <span>{scenario.confidence.toUpperCase()} SUPPORT</span>
                  <span>{scenario.confidenceSampleCount} · {scenario.confidenceSampleSource}</span>
                </div>
                {scenario.evidence.length > 0
                  ? <ul className="evidence-list">{scenario.evidence.slice(0, 3).map((item, evidenceIndex) => <li key={`${champion.id}-${evidenceIndex}`}>{item}</li>)}</ul>
                  : <p className="recommendation-no-evidence">No supporting evidence is available.</p>}
                {scenario.lookaheadLine.length > 0 && (
                  <div className="lookahead-line">
                    <span className="eyebrow mono">{getLookaheadLabel(scenario.lookaheadLine.length)}</span>
                    <p>{scenario.lookaheadLine.map((action) => `${scenarioSideLabel(action.side, state.userSide)} ${action.type.toUpperCase()} ${action.champion.name}`).join(' → ')}</p>
                  </div>
                )}
                {policyActions.length > 0 && (
                  <div className="lookahead-line policy-probabilities">
                    <span className="eyebrow mono">HISTORICAL OPPONENT ACTION SHARE · UNCALIBRATED</span>
                    {policyActions
                      .map((action) => (
                        <p key={`${action.type}-${action.side}-${action.champion.id}`}>
                          {action.type.toUpperCase()} {action.champion.name} · MODEL {((action.modelProbability || 0) * 100).toFixed(1)}% · LEAGUE {((action.leagueProbability || 0) * 100).toFixed(1)}%
                        </p>
                      ))}
                  </div>
                )}
                {scenario.banIntent && <p className="data-caveat">{scenario.banIntent.explanation}</p>}
                <button className="recommendation-lock" type="button" disabled={!canLockRecommendation} onClick={(event) => { event.stopPropagation(); if (previewMode) setPreviewChampionId(champion.id); else onLock(champion.id); }}>
                  {canLockRecommendation ? (previewMode ? `PREVIEW ${champion.name}` : `LOCK IN ${champion.name}`) : 'AVAILABLE ON YOUR TURN'}
                </button>
              </div>
            </motion.article>
          );
        })}
      </motion.div>

      <motion.section className="coach-section" variants={liveSectionVariants}>
        <div className="section-label"><span>EVIDENCE CONTRIBUTIONS{selectedChampion ? ` · ${selectedChampion.name} (${(selectedChampion.roles.join(' / ') || decision.roleNeeded || 'ROLE UNRESOLVED').toUpperCase()} · ${selectedTierLabel.toUpperCase()})` : ''}</span><span className="mono">{selectedScenarioIndex === 0 ? decision.evidence.length : selectedScenario?.evidence.length ?? 0}</span></div>
        <div className="draft-approach-scopes" aria-label="Inspect recommendation evidence">
          {decision.candidates.map((scenario) => {
            const candidate = scenario.recommendation.champion;
            const key = evidenceKeyForScenario(scenario);
            return <button key={key} type="button" aria-pressed={selectedScenario ? key === evidenceKeyForScenario(selectedScenario) : false} className={selectedScenario && key === evidenceKeyForScenario(selectedScenario) ? 'quiet-button mono is-active' : 'quiet-button mono'} onClick={() => setSelectedEvidenceKey(key)}>{candidate.name}</button>;
          })}
        </div>
        {selectedScenarioIndex === 0 && decision.evidence.length > 0
          ? <ul className="contribution-list">{decision.evidence.map((item) => <li key={item.id}><span>{item.label}</span><b className="mono">{item.scorePoints > 0 ? '+' : ''}{item.scorePoints.toFixed(2)}</b><small>{item.supportCount} · {item.supportSource}</small></li>)}</ul>
          : selectedScenario && selectedScenario.evidence.length > 0
            ? <ul className="contribution-list">{selectedScenario.evidence.map((text, evidenceIndex) => <li key={`${selectedChampion?.id}:${evidenceIndex}`}><span>{selectedChampion?.name}: {text}</span></li>)}</ul>
            : <p className="empty-note">No supporting contributions are available{selectedChampion ? ` for ${selectedChampion.name}` : ''}.</p>}
        <p className="empty-note">Contribution values are heuristic ranking points, not win or pick probabilities.</p>
        <div className="stability-note"><span className="eyebrow mono">ALTERNATIVE STABILITY</span><strong>{decision.stability.label.toUpperCase()}</strong></div>
      </motion.section>
      {decision.banIntent && (() => {
        const evidence = formatBanEvidence(decision.banIntent.observableSignals);
        return <motion.section className="coach-section ban-boundary" variants={liveSectionVariants}>
          <div className="section-label"><span>OBSERVABLE BAN EVIDENCE</span></div>
          <p>{evidence.summary}</p>
          <small>{evidence.boundary}</small>
        </motion.section>;
      })()}
    </motion.div>
  );
}

function ReviewContent(props: CoachContentProps) {
  const { state, game, championById, teams, reviewContext, gridTeamIds, insights, lineups, selectedPatch } = props;
  const reviewApproach = useMemo(
    () => makeDraftApproachContext(props).approach,
    [championById, gridTeamIds, insights, lineups, selectedPatch, state.userSide, teams],
  );
  if (reviewContext) {
    const recordedActions = [...(reviewContext.gameMetadata?.draftActions ?? [])]
      .sort((left, right) => left.sequenceNumber - right.sequenceNumber);
    const completeDraftRecord = recordedActions.length === 20;
    const coachedTeamId = gridTeamIds[state.userSide];
    const opponentTeamId = gridTeamIds[opposingSide(state.userSide)];
    const plan = reviewApproach.plan;
    const actionFor = (type: 'pick' | 'ban', championId: number) => recordedActions.find((action) =>
      action.teamId === coachedTeamId && action.type === type
      && (Number(action.championId) === championId
        || (Boolean(action.championName) && action.championName === championById.get(championId)?.name)));
    const formatResult = (action: ReplayBundleDraftAction | undefined, type: 'pick' | 'ban', championId: number) => {
      const championName = championById.get(championId)?.name ?? String(championId);
      if (action) return `${championName} · TURN ${action.sequenceNumber}`;
      return completeDraftRecord ? `${championName} · NOT ${type === 'ban' ? 'BANNED' : 'PICKED'}` : `${championName} · INCOMPLETE ACTION RECORD`;
    };
    const threatPlayer = plan.keyThreat && opponentTeamId
      ? reviewContext.gameMetadata?.teams?.find((team) => team.id === opponentTeamId)?.players?.find((player) => player.id === plan.keyThreat?.playerId)
      : undefined;
    const threatMetrics = threatPlayer ? [
      ...(threatPlayer.kills !== undefined && threatPlayer.deaths !== undefined && threatPlayer.assists !== undefined
        ? [`K/D/A ${threatPlayer.kills}/${threatPlayer.deaths}/${threatPlayer.assists}`] : []),
      ...(threatPlayer.netWorth !== undefined ? [`NET WORTH ${threatPlayer.netWorth.toLocaleString()}`] : []),
      ...(threatPlayer.level !== undefined ? [`LEVEL ${threatPlayer.level}`] : []),
      ...(threatPlayer.cs !== undefined ? [`CS ${threatPlayer.cs}`] : []),
    ] : [];
    const nextGame = insights?.draftTurnIndex?.scoutingGames?.find((entry) =>
      entry.seriesId === reviewContext.game.seriesId && entry.gameNumber === reviewContext.game.gameNumber + 1);
    const nextGameActions = [...(nextGame?.actions ?? [])].sort((left, right) => left.sequenceNumber - right.sequenceNumber).slice(0, 6);
    const winnerTeamId = reviewContext.gameMetadata?.winnerTeamId || reviewContext.game.winnerTeamId;
    const winnerName = winnerTeamId === gridTeamIds.blue ? teams.blue.name
      : winnerTeamId === gridTeamIds.red ? teams.red.name : null;
    const threatBaselineChampionId = plan.keyThreat?.signatureChamps[0]?.championId;
    const threatBaseline = plan.keyThreat && threatBaselineChampionId !== undefined
      ? insights?.rosterIntelligence?.playersById[plan.keyThreat.playerId]?.championOutcomes[threatBaselineChampionId]
      : undefined;
    const checkpointTexts = [
      reviewContext.gameMetadata?.checkpoints?.at10m ? { label: '10:00', checkpoint: reviewContext.gameMetadata.checkpoints.at10m } : null,
      reviewContext.gameMetadata?.checkpoints?.at15m ? { label: '15:00', checkpoint: reviewContext.gameMetadata.checkpoints.at15m } : null,
    ].flatMap((entry) => entry ? [entry] : []).map(({ label, checkpoint }) => {
      const coachedGoldDiff = checkpoint.goldDiff !== undefined
        ? (state.userSide === 'blue' ? checkpoint.goldDiff : -checkpoint.goldDiff)
        : undefined;
      const goldText = coachedGoldDiff === undefined
        ? 'gold gap not recorded'
        : coachedGoldDiff > 0 ? `${teams[state.userSide].name} led by ${coachedGoldDiff.toLocaleString()} gold`
          : coachedGoldDiff < 0 ? `${teams[state.userSide].name} trailed by ${Math.abs(coachedGoldDiff).toLocaleString()} gold`
            : 'gold level';
      const killText = checkpoint.blueKills !== undefined && checkpoint.redKills !== undefined
        ? ` · kills ${state.userSide === 'blue' ? checkpoint.blueKills : checkpoint.redKills}–${state.userSide === 'blue' ? checkpoint.redKills : checkpoint.blueKills}`
        : '';
      return { label, text: `${goldText}${killText} · ${winnerName ? `${winnerName} won the game` : 'no winner recorded'}` };
    });

    return (
      <div className="coach-page review-audit-page">
        <span className="eyebrow mono">REPLAY REVIEW · {teams[state.userSide].name}</span>
        <h1>{teams.blue.name} vs. {teams.red.name} · Game {reviewContext.game.gameNumber}</h1>
        <p className="review-caption">{winnerName ? `${winnerName} recorded as winner` : 'Match winner not recorded'} · comparison uses the same deterministic Draft Approach plan.</p>
        <section className="coach-section">
          <div className="section-label"><span>DRAFT EXECUTION SCORECARD</span><span className="mono">{recordedActions.length} / 20 ACTIONS</span></div>
          {!recordedActions.length
            ? <p className="empty-note">This replay bundle has no ordered draft actions. The GRID roster can still be inspected, but plan execution cannot be scored.</p>
            : <>
              {!completeDraftRecord && <p className="data-caveat">This bundle contains a partial action record; missing actions are not counted as missed targets.</p>}
              {plan.banPriorities.map((priority) => {
                const actual = actionFor('ban', priority.banChampionId);
                return <div className="review-audit-row" key={`ban-${priority.banChampionId}`}>
                  <span className="eyebrow mono">TARGET BAN · {priority.banType.replace(/_/g, ' ')}</span>
                  <strong>{formatResult(actual, 'ban', priority.banChampionId)}</strong>
                </div>;
              })}
              {plan.priorityLocksAndFlex.map((priority) => {
                const actual = actionFor('pick', priority.championId);
                return <div className="review-audit-row" key={`pick-${priority.championId}`}>
                  <span className="eyebrow mono">PRIORITY LOCK · {priority.recommendedPhase}</span>
                  <strong>{formatResult(actual, 'pick', priority.championId)}</strong>
                </div>;
              })}
              {plan.banPriorities.length === 0 && plan.priorityLocksAndFlex.length === 0 && <p className="empty-note">No supported ban or priority-lock targets were available for this plan.</p>}
            </>}
        </section>
        <section className="coach-section">
          <div className="section-label"><span>KEY THREAT · RECORDED GAME STATS</span></div>
          {plan.keyThreat && threatPlayer
            ? <>
              <strong>{threatPlayer.name || plan.keyThreat.playerName}{threatPlayer.role ? ` · ${threatPlayer.role}` : ''}</strong>
              <div className="draft-approach-proof">{threatMetrics.length
                ? threatMetrics.map((metric) => <span className="mono" key={metric}>{metric}</span>)
                : <span className="mono">PLAYER TELEMETRY NOT RECORDED</span>}
                {threatBaseline && threatBaseline.games > 0 && threatBaselineChampionId !== undefined && (
                  <span className="mono">BASELINE · {championById.get(threatBaselineChampionId)?.name ?? 'Champion'} {threatBaseline.wins}/{threatBaseline.games}G ({(threatBaseline.wins / threatBaseline.games * 100).toFixed(1)}%)</span>
                )}
              </div>
            </>
            : <p className="empty-note">The selected bundle does not contain a player-ID match and recorded K/D/A or economy fields for the active threat.</p>}
        </section>
        <section className="coach-section">
          <div className="section-label"><span>WIN CONDITION VERIFICATION</span><span className="mono">{plan.winCondition.confidence.toUpperCase()} · N={plan.winCondition.sampleSize} GAMES</span></div>
          <strong>{plan.winCondition.headline}</strong>
          {checkpointTexts.length
            ? checkpointTexts.map((row) => (
              <div className="review-audit-row" key={row.label}>
                <span className="eyebrow mono">{row.label} CHECKPOINT</span>
                <strong>{row.text}</strong>
              </div>
            ))
            : <p className="empty-note">No 10m/15m checkpoints are recorded in this bundle, so the early-game condition cannot be verified.</p>}
          <p className="data-caveat">Next-game adjustment: carry the plan above into Game {reviewContext.game.gameNumber + 1} and re-check the 10:00 and 15:00 gold state after the opening rotation.</p>
        </section>
        <section className="coach-section">
          <div className="section-label"><span>NEXT-GAME SERIES EVIDENCE</span></div>
          {nextGameActions.length
            ? <>
              <p className="data-caveat">Recorded opening actions from Game {nextGame?.gameNumber}; these are observed actions, not inferred reasons.</p>
              <ul className="review-next-game-actions">{nextGameActions.map((action) => {
                const side = action.teamId === gridTeamIds.blue ? 'blue' : action.teamId === gridTeamIds.red ? 'red' : action.side;
                const teamName = side ? teams[side].name : action.teamId;
                const championName = championById.get(action.championId)?.name ?? String(action.championId);
                return <li key={`${action.sequenceNumber}-${action.teamId}`}><span className="mono">{String(action.sequenceNumber).padStart(2, '0')}</span><strong>{teamName}</strong><span>{action.type.toUpperCase()} {championName}</span></li>;
              })}</ul>
            </>
            : <p className="empty-note">No following game with indexed draft actions is available for this series.</p>}
        </section>
        {recordedActions.length > 0 && <section className="coach-section">
          <div className="section-label"><span>RECORDED DRAFT SEQUENCE</span><span className="mono">{recordedActions.length}</span></div>
          <div className="review-table-wrap"><table className="review-table"><thead><tr><th>TURN</th><th>SIDE</th><th>ACTION</th><th>CHAMPION</th><th>PLAYER</th></tr></thead><tbody>
            {recordedActions.map((action) => {
              const side = action.side ?? (action.teamId === gridTeamIds.blue ? 'blue' : action.teamId === gridTeamIds.red ? 'red' : undefined);
              return <tr key={`${action.sequenceNumber}-${action.teamId}`}>
                <td className="mono">{String(action.sequenceNumber).padStart(2, '0')}</td>
                <td className="mono">{side?.toUpperCase() ?? '—'}</td>
                <td className="mono">{action.type.toUpperCase()}</td>
                <td>{championById.get(Number(action.championId))?.name ?? action.championName ?? '—'}</td>
                <td>{action.playerName || '—'}</td>
              </tr>;
            })}
          </tbody></table></div>
        </section>}
      </div>
    );
  }
  const actions = state.history;
  return (
    <div className="coach-page">
      <span className="eyebrow mono">DRAFT REVIEW · {teams[state.userSide].name}</span>
      <h1>{!game ? "Draft hasn't started." : game.status === 'complete' ? 'Recorded draft actions' : 'Draft in progress'}</h1>
      <p className="review-caption">{actions.length} actions recorded. This view does not estimate match win probability.</p>
      {actions.length === 0
        ? <p className="empty-note">No draft actions yet.</p>
        : <div className="review-table-wrap"><table className="review-table"><thead><tr><th>TURN</th><th>SIDE</th><th>ACTION</th><th>CHAMPION</th></tr></thead><tbody>
          {actions.map((action, index) => (
            <tr key={`${action.timestamp}-${index}`} className={action.side === state.userSide ? 'review-user-action' : 'review-opponent-action'}>
              <td className="mono">{String(index + 1).padStart(2, '0')}</td>
              <td className="mono">{action.side.toUpperCase()}</td>
              <td className="mono">{action.type.toUpperCase()}</td>
              <td>{championById.get(action.championId)?.name || '—'}</td>
            </tr>
          ))}
        </tbody></table></div>}
    </div>
  );
}