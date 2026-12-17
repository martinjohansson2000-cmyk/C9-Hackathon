import { Fragment, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import type { Champion } from '../types/Champion.ts';
import type { DraftState, SeriesGameState, TeamSide } from '../types/Draft.ts';
import type { GridGame } from '../types/MatchData.ts';
import type { DraftDecision } from '../services/DraftDecisionEngine.ts';
import type { DraftScenario } from '../services/DraftScenarioPlanner.ts';
import type { DraftInsights, TeamDraftProfile } from '../services/DraftAnalysis.ts';
import { gridDataService } from '../services/GridDataService.ts';
import { getYearlyRosterContinuity, prioritizeActiveRoster, type ActiveRosterPlayer } from '../services/rosterResolver.ts';
import type { DraftScoutingAction } from '../services/DraftTurnHistory.ts';
import type { ReplayBundleDraftAction, ReplayGameMetadata } from '../domain/replay/ReplayBundle.ts';
import type { TeamIdentity } from './TeamMark.tsx';
import { TeamMark } from './TeamMark.tsx';
import { getChampionIconUrl, getChampionSplashUrl } from '../services/ChampionService.ts';
import { buildTeamScoutingBrief, catalogueScoutingPicks, filterTrendEntriesByRole, laneGamesInSliceByChampion as restrictLaneGamesToSlice, listScoutingEvents, listScoutingPatches, listScoutingWindowYears, normalizeScoutingTeamAliases, resolveCandidateRoles, scoutingRolePicksFromProfiles, selectScoutingPicksByRole, type ScoutingSideFilter, type ScoutingWindow, type TeamScoutingBrief } from '../core/teamScouting.ts';
import { DRAFT_ROLES, normalizeDraftRole } from '../core/draftCore.ts';
import { buildDraftApproach } from '../core/draftApproach.ts';
import { buildDraftApproachBoard } from '../core/draftApproachScouting.ts';
import { tierOneScoutingGames } from '../core/leagueTier.ts';
import { buildPatchMetaByChampion, buildPatchOverview, countPatchOverviewGamesByPatch, formatPatchOverviewCauseDescription, formatPatchOverviewRoleFitNote, formatPatchPresenceSplitShift, formatPatchLabel, formatPatchOptionLabel, getRoleScopedPatchOverviewMovers, isCurrentLivePatch, listPatchOverviewLeagues, listPatchOverviewPatches, normalizePatchKey, sortPatchOverviewMovers, sortPatchOverviewProjections, tierOnePatchOverviewGames, togglePatchOverviewMoverSort, togglePatchOverviewProjectionSort, togglePatchOverviewSort, type PatchMetaWindow, type PatchOverviewChampionMeta, type PatchOverviewMoverSort, type PatchOverviewMoverSortField, type PatchOverviewProjectionSort, type PatchOverviewProjectionSortField, type PatchOverviewSort, type PatchOverviewSortField } from '../core/patchMeta.ts';
import { loadPatchBalanceFeed } from '../core/patchBalanceFeed.ts';
import { isIntentPreservingAlternative } from '../services/DraftIntent.ts';
import { buildLiveDraftPreview } from './liveDraftPreview.ts';
import { getFearlessLockedByChampion } from '../services/DraftSeriesState.ts';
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
  showTrigger?: boolean;
  tab: CoachTab;
  onTabChange: (tab: CoachTab) => void;
  hasTeams: boolean;
  state: DraftState;
  game: SeriesGameState | null;
  /** Live series games, when opened from the draft room. Series context only — never scouting data. */
  series?: SeriesGameState[] | null;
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
  decisionLoading?: boolean;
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

interface SeriesRoleContext {
  lockedChampionIds: number[];
  priorRoleByChampion: Record<number, string>;
  priorRoleSummary: string | null;
}

/**
 * Series context for coach advice: champions locked by prior Fearless drafts
 * plus the roles the coach set for them on the finished-draft board. This is
 * context only — it never feeds scouting datasets, match data, or replay.
 */
function seriesRoleContext(
  series: SeriesGameState[] | null | undefined,
  game: SeriesGameState | null | undefined,
  state: DraftState,
  championById: ReadonlyMap<number, Champion>,
  teams: CoachContentProps['teams'],
): SeriesRoleContext {
  const activeIndex = game?.index ?? Math.max(0, state.gameNumber - 1);
  const lockedFromSeries = series?.length ? [...getFearlessLockedByChampion(series, activeIndex).keys()] : [];
  const hasPriorGames = Boolean(series?.some((candidate) => candidate.index < activeIndex));
  const lockedChampionIds = lockedFromSeries.length > 0 || hasPriorGames
    ? lockedFromSeries
    : state.gameNumber > 1 && state.fearlessPool
      ? [...championById.keys()].filter((championId) => !state.fearlessPool?.includes(championId))
      : lockedFromSeries;

  const priorRoleByChampion: Record<number, string> = {};
  let latestPriorWithRoles: SeriesGameState | undefined;
  for (const priorGame of [...(series ?? [])].filter((candidate) => candidate.index < activeIndex).sort((l, r) => l.index - r.index)) {
    if (!priorGame.completedRoleAssignments) continue;
    latestPriorWithRoles = priorGame;
    for (const side of ['blue', 'red'] as const) {
      for (const [role, championId] of Object.entries(priorGame.completedRoleAssignments[side] ?? {})) {
        if (typeof championId === 'number') priorRoleByChampion[championId] = role;
      }
    }
  }

  let priorRoleSummary: string | null = null;
  if (latestPriorWithRoles?.completedRoleAssignments) {
    const sides = [state.userSide, opposingSide(state.userSide)] as const;
    const parts = sides.flatMap((side) => {
      const assignment = latestPriorWithRoles.completedRoleAssignments?.[side];
      if (!assignment) return [];
      const entries = DRAFT_ROLES.flatMap((role) => {
        const championId = assignment[role];
        const champion = championId !== null && championId !== undefined ? championById.get(championId) : undefined;
        return champion ? [`${champion.name} (${role})`] : [];
      });
      return entries.length ? [`${teams[side].name}: ${entries.join(', ')}`] : [];
    });
    priorRoleSummary = parts.length ? `Game ${latestPriorWithRoles.gameNumber} roles you set — ${parts.join(' · ')}` : null;
  }

  return { lockedChampionIds: [...lockedChampionIds].sort((l, r) => l - r), priorRoleByChampion, priorRoleSummary };
}

function makeDraftApproachContext(
  { insights, gridTeamIds, teams, state, championById, lineups, selectedPatch, series, game }: CoachContentProps,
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
    ? prioritizeActiveRoster(opponentRosterIntelligence.activeRoster).map(({ playerId, role }) => ({ playerId, role }))
    : lineups[opponentTeamId || ''];
  const opponentBrief = buildTeamScoutingBrief(insights?.draftTurnIndex, opponentTeamId, { side: 'all', window: 'latest-patch', patch: selectedPatch });
  const coachedTeamBrief = buildTeamScoutingBrief(insights?.draftTurnIndex, coachedTeamId, { side: 'all', window: 'latest-patch', patch: selectedPatch });
  const indexedGames = tierOneScoutingGames(insights?.draftTurnIndex?.scoutingGames);
  const tierOnePatchSet = new Set(indexedGames.flatMap((scoutingGame) => scoutingGame.patch ? [normalizePatchKey(scoutingGame.patch)] : []));
  const patchesByRecency = (insights?.draftTurnIndex?.patchesByRecency ?? [])
    .filter((patch) => tierOnePatchSet.has(normalizePatchKey(patch)));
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
    ? buildPatchMetaByChampion(selectedPatchGames, patchesByRecency, {
      activePatch: selectedPatch,
      leagues: insights.patchMetaByChampion?.leagues,
      scope: 'current',
    })
    : undefined;
  const patchMetaByChampion = builtSelectedPatchMeta?.patches.length
    ? builtSelectedPatchMeta
    : emptySelectedPatchMeta(
      builtSelectedPatchMeta?.leagues ?? [],
      builtSelectedPatchMeta?.minimumPatchGames ?? 10,
    );
  const opponentScoutingGames = indexedGames.filter((scoutingGame) => scoutingGame.actions.some((action) => action.teamId === opponentTeamId)
    && formatPatchLabel(scoutingGame.patch) === selectedPatchLabel);
  const seriesContext = seriesRoleContext(series, game, state, championById, teams);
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
    lockedChampionIds: seriesContext.lockedChampionIds,
    priorRoleByChampion: seriesContext.priorRoleByChampion,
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
  const { open, onOpenChange, showTrigger = true, tab, onTabChange, teams, hasTeams, state, game, reviewContext, contextLabel } = props;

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
      {showTrigger && !open && <button className="coach-trigger mono" type="button" onClick={() => onOpenChange(true)} aria-label="Open coach drawer">OPEN <span aria-hidden="true">←</span></button>}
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
  const [moverRoleFilter, setMoverRoleFilter] = useState('ALL');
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

  const hasCompleteChampionCatalog = championById.size >= 100;
  const overview = useMemo(() => buildPatchOverview(games, patchesByRecency, {
    patch: patchFilter || selectedPatch,
    league: leagueFilter,
    role: roleFilter,
    side: sideFilter,
    sort: sortMode,
    championById,
    patchBalanceFeed: PATCH_BALANCE_FEED,
    validatePatchBalanceFeedChampionIds: hasCompleteChampionCatalog,
    rolePicks,
  }), [championById, games, hasCompleteChampionCatalog, leagueFilter, patchFilter, patchesByRecency, roleFilter, rolePicks, selectedPatch, sideFilter, sortMode]);
  const fallbackReferencePatch = overview.projectionEligible
    ? overview.projectionReferencePatches[overview.projectionReferencePatches.length - 1]
    : undefined;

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
  const renderMovers = (direction: 'rising' | 'falling') => {
    const entries = getRoleScopedPatchOverviewMovers(overview.champions, direction, moverRoleFilter);
    return <div className="patch-overview-mover-table-wrap"><table className="patch-overview-mover-table">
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
              <div className="patch-overview-detail-copy">
                <strong>Item build evidence · 2025+ Tier 1</strong>
                {entry.itemBuildEvidence?.length
                  ? <ul>{entry.itemBuildEvidence.map((item, itemIndex) => {
                    const referencePatches = item.referencePatches.length
                      ? item.referencePatches
                      : overview.projectionReferencePatches;
                    const referenceLabel = referencePatches.map(formatPatchLabel).join(', ');
                    return <li key={`${item.patch}-${item.itemName}-${itemIndex}`}>
                      <span className="mono whitespace-nowrap">Patch {formatPatchLabel(item.patch)}</span>
                      <span>{item.buildRatePercent === null
                        ? `${item.itemName}: build data unavailable for this champion in the selected reference patches${referenceLabel ? ` (${referenceLabel})` : ''}; no item rate was applied.`
                        : `${item.itemName}: observed in ${item.buildCount}/${item.gameCount} inventoried games (${item.buildRatePercent.toFixed(1)}%); the model uses ${item.effectiveBuildRatePercent?.toFixed(1) ?? '0.0'}% after sample shrinkage (reliability ${item.sampleReliability === null ? 'unavailable' : `${(item.sampleReliability * 100).toFixed(0)}%`}${item.sampleReliability !== null && item.sampleReliability < 0.7 ? ', small sample; damped' : ''})${referenceLabel ? ` on ${referenceLabel}` : ''}.`}</span>
                    </li>;
                  })}</ul>
                  : <span>No item-specific balance-feed changes are linked to this projection window.</span>}
                {overview.itemBuildCoverage && <p>
                  Inventory snapshots were available in {overview.itemBuildCoverage.gamesWithItemData}/{overview.itemBuildCoverage.referenceGames} reference games
                  (GRID {overview.itemBuildCoverage.sourceCoverage.grid.gamesWithItemData}/{overview.itemBuildCoverage.sourceCoverage.grid.games}; Oracle&apos;s Elixir {overview.itemBuildCoverage.sourceCoverage.oracles_elixir.gamesWithItemData}/{overview.itemBuildCoverage.sourceCoverage.oracles_elixir.games}).
                  Games without inventory fields are not treated as item purchases.
                </p>}
                {overview.itemBuildReferencePatches.length
                  ? <p>
                    Item rates use the latest inventory-bearing reference patches: {overview.itemBuildReferencePatches.map(formatPatchLabel).join(', ')}
                    ({overview.itemBuildReferenceCoverage.gamesWithItemData}/{overview.itemBuildReferenceCoverage.referenceGames} games with inventory data;
                    GRID {overview.itemBuildReferenceCoverage.sourceCoverage.grid.gamesWithItemData}/{overview.itemBuildReferenceCoverage.sourceCoverage.grid.games};
                    Oracle&apos;s Elixir {overview.itemBuildReferenceCoverage.sourceCoverage.oracles_elixir.gamesWithItemData}/{overview.itemBuildReferenceCoverage.sourceCoverage.oracles_elixir.games}).
                  </p>
                  : <p>No 2025+ Tier 1 reference games contain participant inventories; item-specific effects were omitted.</p>}
              </div>
              <p className="patch-overview-detail-copy">{entry.proImpactNote}</p>
            </motion.div>}</AnimatePresence></td>
          </tr>,
        ];
      })}</tbody>
  </table></div>;
  };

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
            <span className="mono blue">{overview.blueOutcomeGames ? `BLUE ${overview.blueWinRate.toFixed(1)}%` : 'BLUE —'}</span>
            <div className="patch-overview-win-track" role="img" aria-label={overview.blueOutcomeGames
              ? `Blue side win rate ${overview.blueWinRate.toFixed(1)} percent; Red side win rate ${overview.redWinRate.toFixed(1)} percent`
              : 'Blue and Red side win rates unavailable; no recorded outcomes'}>
              <i className="blue" style={{ width: `${overview.blueWinRate}%` }} /><i className="red" style={{ width: `${overview.redWinRate}%` }} />
            </div>
            <span className="mono red">{overview.redOutcomeGames ? `RED ${overview.redWinRate.toFixed(1)}%` : 'RED —'}</span>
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
        <strong className="mono">{overview.projectionEligible ? '0G PATCH FALLBACK' : 'NO MODERN BASELINE'}</strong>
        <span>{fallbackReferencePatch
          ? `${formatPatchLabel(fallbackReferencePatch)} → ${formatPatchLabel(overview.patch)} · ${overview.calibrationMode}`
          : `No earlier 2025+ Tier 1 reference patch for ${formatPatchLabel(overview.patch)} · historical rates are not carried forward`}</span>
      </aside>}

      {overview.patchGamesTotal > 0 && <section className="patch-overview-movers-section" aria-label="Meta movers">
        <div className="patch-overview-movers-heading">
          <div className="patch-overview-section-heading"><span>META MOVERS</span><small className="mono">PICKS ONLY · {overview.previousPatch ? `VS ${formatPatchLabel(overview.previousPatch)}` : 'NO PRIOR PATCH'}</small></div>
        </div>
        <div className="patch-overview-role-filter" role="group" aria-label="Meta Movers role filter">
          <button type="button" aria-pressed={moverRoleFilter === 'ALL'} className={`${moverRoleFilter === 'ALL' ? 'scouting-filter is-active' : 'scouting-filter'} type-badge`} onClick={() => setMoverRoleFilter('ALL')}>All Roles</button>
          {DRAFT_ROLES.map((role) => {
            const value = role.toUpperCase();
            return <button key={value} type="button" aria-pressed={moverRoleFilter === value} className={`${moverRoleFilter === value ? 'scouting-filter is-active' : 'scouting-filter'} type-badge`} onClick={() => setMoverRoleFilter((current) => current === value ? 'ALL' : value)}>{value}</button>;
          })}
        </div>
        <div className="patch-overview-mover-columns">
          <article><header><span>RISING PRESENCE</span><small className="mono">TOP +PP · PICKS ONLY</small></header>{renderMovers('rising')}</article>
          <article><header><span>FALLING PRESENCE</span><small className="mono">TOP −PP · PICKS ONLY</small></header>{renderMovers('falling')}</article>
        </div>
      </section>}

      {overview.patchGamesTotal <= 10 && overview.projectionEligible && <section className="patch-overview-projection-section" aria-label="Predicted patch effects">
        <div className="patch-overview-projection-heading">
          <div className="patch-overview-section-heading"><span>PREDICTED PATCH EFFECTS</span><small className="mono">PROJECTED · {overview.patchGamesTotal}G · {overview.champions.length} CHAMPIONS · {overview.calibrationMode} · WALK-FORWARD {overview.projectionBacktest.confidenceTier.toUpperCase()} · SPEARMAN {overview.projectionBacktest.spearmanRankCorrelation === null ? '—' : overview.projectionBacktest.spearmanRankCorrelation.toFixed(2)} · TOP-10 R/F {overview.projectionBacktest.top10RiserHitRate === null ? '—' : `${(overview.projectionBacktest.top10RiserHitRate * 100).toFixed(0)}%`}/{overview.projectionBacktest.top10FallerHitRate === null ? '—' : `${(overview.projectionBacktest.top10FallerHitRate * 100).toFixed(0)}%`}</small></div>
        </div>
        <p className="patch-overview-projection-note type-helper">{overview.patchGamesTotal === 0
          ? `No professional games have been recorded on patch ${formatPatchLabel(overview.patch)} yet. These pre-series estimates use the recent 2025+ Tier 1 baseline from ${overview.projectionReferencePatches.map(formatPatchLabel).join(', ')}.`
          : `This patch has ${overview.patchGamesTotal} confirmed Tier 1 games. The estimates use the recent 2025+ baseline from ${overview.projectionReferencePatches.map(formatPatchLabel).join(', ')}; early patch results are shown separately and do not replace the projection.`} Predictions are not observed match results. Historical pre-2025 pairs are used only for patch-delta calibration ({overview.historicalDeltaTrainingPairs} transitions). Evidence tiers are not probabilities; they reflect walk-forward results, baseline sample size and variability, estimate size, and early-patch agreement when available.</p>
        <p className="patch-overview-projection-note type-helper">Walk-forward confidence-tier diagnostics (MAE in pp; forecast counts): {(['High', 'Medium', 'Low'] as const).map((tier) => {
          const metrics = overview.projectionBacktest.confidenceTierMetrics[tier];
          const rank = metrics.spearmanRankCorrelation === null ? '—' : metrics.spearmanRankCorrelation.toFixed(2);
          const risers = metrics.top10RiserHitRate === null ? '—' : `${(metrics.top10RiserHitRate * 100).toFixed(0)}%`;
          const fallers = metrics.top10FallerHitRate === null ? '—' : `${(metrics.top10FallerHitRate * 100).toFixed(0)}%`;
          return `${tier} n=${metrics.forecastCount}, ${metrics.meanAbsoluteErrorPp.toFixed(1)} pp, ρ ${rank}, top-10 +/− ${risers}/${fallers}`;
        }).join(' · ')}. High-tier MAE {overview.projectionBacktest.confidenceTierOrderingValidated === null
          ? 'ordering is not validated yet (fewer than four forecasts in one or more tiers)'
          : overview.projectionBacktest.confidenceTierOrderingValidated
            ? 'is lower than both Medium and Low in this walk-forward sample'
            : 'has not outperformed both Medium and Low in this walk-forward sample'}.</p>
        <p className="patch-overview-projection-note type-helper">Baseline comparison (presence MAE; calibration for presence ≥5%). {overview.projectionBacktest.baselineComparison.predictionTiming} Modern 2025+ forecasts: {([
          ['Last patch', overview.projectionBacktest.baselineComparison.modern.lastPatch],
          ['Rolling recent patches', overview.projectionBacktest.baselineComparison.modern.rollingRecentPatches],
          ['Current signal model', overview.projectionBacktest.baselineComparison.modern.currentSignalModel],
        ] as const).map(([label, metrics]) => `${label} n=${metrics.forecastCount}, MAE ${metrics.meanAbsoluteErrorPp === null ? '—' : `${metrics.meanAbsoluteErrorPp.toFixed(1)} pp`}, Brier ${metrics.brierScoreAtFivePercent === null ? '—' : metrics.brierScoreAtFivePercent.toFixed(3)}, log loss ${metrics.logLossAtFivePercent === null ? '—' : metrics.logLossAtFivePercent.toFixed(3)}`).join(' · ')}. Patch-note signals support {overview.projectionBacktest.baselineComparison.modern.currentSignalModel.signalSupportedForecastCount} forecasts; {overview.projectionBacktest.baselineComparison.modern.currentSignalModel.baselineFallbackForecastCount} use the rolling fallback. Historical structural checks (not used to promote modern confidence): last patch MAE {overview.projectionBacktest.baselineComparison.historicalStructural.lastPatch.meanAbsoluteErrorPp === null ? '—' : `${overview.projectionBacktest.baselineComparison.historicalStructural.lastPatch.meanAbsoluteErrorPp.toFixed(1)} pp`}, rolling MAE {overview.projectionBacktest.baselineComparison.historicalStructural.rollingRecentPatches.meanAbsoluteErrorPp === null ? '—' : `${overview.projectionBacktest.baselineComparison.historicalStructural.rollingRecentPatches.meanAbsoluteErrorPp.toFixed(1)} pp`} across {overview.projectionBacktest.baselineComparison.historicalTransitionCount} transitions.</p>
        <div className="patch-overview-role-filter" role="group" aria-label="Patch Overview role filters; click the active role again to clear">
          <button type="button" aria-label="Show all champions" aria-pressed={roleFilter === 'ALL'} className={`${roleFilter === 'ALL' ? 'scouting-filter is-active' : 'scouting-filter'} type-badge`} onClick={() => setRoleFilter('ALL')}>All champions</button>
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
              const splitShiftNote = formatPatchPresenceSplitShift(
                entry.baselinePickRate,
                entry.baselineBanRate,
                entry.projectedPickRate,
                entry.projectedBanRate,
              );
              const confidenceLabel = entry.projectionConfidence === 'Medium' ? 'Med' : entry.projectionConfidence;
              const signalLabel = entry.earlyDivergenceTag
                ? entry.earlyDivergenceTag.startsWith('Unchanged, surging early — counter to ')
                  ? 'Counter/system pick'
                  : entry.earlyDivergenceTag.startsWith('Unchanged, surging early')
                    ? 'System/meta shift'
                    : entry.earlyDivergenceTag
                : entry.projectionCauses.some((cause) => cause.kind === 'system') ? 'Item/system' : null;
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
                    <span className={`patch-overview-projection-confidence confidence-${entry.projectionConfidence.toLowerCase()}`} title="Evidence tier based on walk-forward results, baseline sample and variability, estimate size, and early-patch agreement; not a probability.">{confidenceLabel}</span>
                    {signalLabel && <span className="patch-overview-projection-confidence projection-early-tag" title={entry.earlyDivergenceTag ?? 'Indirect item/system exposure estimate'}>{signalLabel}</span>}
                    <span className="patch-overview-mover-disclosure" aria-hidden="true">{isExpanded ? '−' : '+'}</span>
                  </button></td>
                  <td><div className="patch-overview-projection-metrics">
                    <div className="patch-overview-projection-values">
                      <strong className="mono type-metric" title="Projected presence">{entry.projectedPresenceRate.toFixed(1)}%</strong>
                      <strong className={`mono type-metric ${shift > 0 ? 'rising' : shift < 0 ? 'falling' : ''}`} title={`Estimated change from last pro presence: ${shift > 0 ? '+' : ''}${shift.toFixed(1)} percentage points`}>{shiftLabel}</strong>
                      <small className="mono patch-overview-projection-uncertainty" title="Approximate planning range based on sample size and evidence; not a calibrated probability interval">±{entry.uncertaintyBandPp.toFixed(1)} pp</small>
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
                    <p className="patch-overview-detail-copy">Weighted last-pro baseline across {overview.projectionReferencePatches.map(formatPatchLabel).join(', ')} ({entry.baselineAnchorGames} Tier 1 games; {entry.lastProPresenceRate.toFixed(1)}%). Projected split: {entry.projectedPickRate.toFixed(1)}% pick presence and {entry.projectedBanRate.toFixed(1)}% ban presence, totaling {entry.projectedPresenceRate.toFixed(1)}%. patch-to-patch variation ±{entry.baselinePresenceStdDevPp.toFixed(1)} pp; the planning range is ±{entry.uncertaintyBandPp.toFixed(1)} pp and is not a calibrated probability interval. {formatPatchOverviewRoleFitNote(entry.roleHistoryCounts, entry.roleShares, roleFilter === 'ALL' ? undefined : roleFilter)}</p>
                    {splitShiftNote && <p className="patch-overview-detail-copy">{splitShiftNote}</p>}
                    <p className="patch-overview-detail-copy">Primary role: {entry.primaryRole ?? 'Unassigned'} · recency-weighted 2025+ Tier 1 role profile.</p>
                    <p className="patch-overview-detail-copy">{entry.proImpactNote}</p>
                    {entry.earlyObservedPresenceRate !== null && <p className="patch-overview-detail-copy">Early divergence check: {entry.earlyObservedPresenceRate.toFixed(1)}% observed presence in {overview.patchGamesTotal} games{entry.earlyDivergenceTag ? `; ${entry.earlyDivergenceTag}.` : '; no divergence tag is supported yet.'}</p>}
                    <p className="patch-overview-detail-copy">{entry.earlyCounterChampionId !== null
                      ? `Measured same-role answer to ${championById.get(entry.earlyCounterChampionId)?.name ?? `Champion ${entry.earlyCounterChampionId}`}: ${(entry.earlyCounterWinRate ?? 0).toFixed(1)}% win rate across ${entry.earlyCounterGames} Tier 1 matchups.`
                      : 'No measured same-role counter sample met the minimum threshold.'} Game 1 presence: {entry.gameOneBaselinePresenceRate === null ? '—' : `${entry.gameOneBaselinePresenceRate.toFixed(1)}%`} ({entry.gameOneBaselineGames} games); deeper Fearless games (G2–G5): {entry.deeperFearlessBaselinePresenceRate === null ? '—' : `${entry.deeperFearlessBaselinePresenceRate.toFixed(1)}%`} ({entry.deeperFearlessBaselineGames} games). Oracle’s Elixir records are excluded from turn-order and Fearless-depth inference.</p>
                    {entry.emergingRoles.length > 0 && <div className="patch-overview-detail-copy patch-overview-role-emergence">
                      <strong>Emerging role / flex candidates</strong>
                      <p>These observational signals require a rising recent share with non-overlapping 95% Wilson intervals; they are not proof that a champion is established in that role.</p>
                      <ul>{entry.emergingRoles.map((candidate) => <li key={candidate.role}>
                        <strong>{candidate.role}</strong>: {candidate.recentSharePercent.toFixed(1)}% recent vs. {candidate.olderSharePercent === null ? 'no older comparison' : `${candidate.olderSharePercent.toFixed(1)}% older`} role share ({candidate.shareChangePp === null ? '—' : `+${candidate.shareChangePp.toFixed(1)} pp`}); {candidate.recentGames} recent and {candidate.olderGames} older role assignments.
                        {candidate.directPatchNotes.length > 0
                          ? <> Direct patch notes explicitly scoped to this role: {candidate.directPatchNotes.join('; ')}.</>
                          : ' No direct role-scoped champion patch note was found in the feed.'}
                        {candidate.itemBuildEvidence.length > 0
                          ? <> Matching role-scoped items observed in champion inventories: {candidate.itemBuildEvidence.map((item) => `${item.itemName} (${item.buildRatePercent.toFixed(1)}% across ${item.gameCount} games)`).join(', ')}. These are end-game inventory snapshots, not purchase-timing or role-specific build proof.</>
                          : ' No role-scoped item/build evidence was available.'}
                        {candidate.sameRoleMatchupGames > 0 && candidate.sameRoleMatchupExample
                          ? <> Recent {candidate.role} draft context includes {candidate.sameRoleMatchupGames} same-role matchups; the largest sample was vs. {championById.get(candidate.sameRoleMatchupExample.opponentChampionId)?.name ?? `Champion ${candidate.sameRoleMatchupExample.opponentChampionId}`} ({candidate.sameRoleMatchupExample.winRatePercent === null ? 'win rate unavailable' : `${candidate.sameRoleMatchupExample.winRatePercent.toFixed(1)}% win rate`} across {candidate.sameRoleMatchupExample.outcomeGames} outcomes).</>
                          : ' No measured same-role matchup context was available.'}
                      </li>)}</ul>
                    </div>}
                    {entry.projectionCauses.length
                      ? <ul>{entry.projectionCauses.map((cause, causeIndex) => <li key={`${cause.patch}-${cause.kind}-${cause.coachTag}-${causeIndex}`}>
                        <span className="mono whitespace-nowrap">Patch {formatPatchLabel(cause.patch)}</span>
                        <span>{formatPatchOverviewCauseDescription(cause, entry.championName)}</span>
                        {cause.itemBuildRate !== undefined && cause.itemBuildGameCount !== undefined && <small className="patch-overview-detail-copy">Observed in {(Math.max(0, Math.min(1, cause.itemBuildRate)) * 100).toFixed(1)}% of {cause.itemBuildGameCount} Tier 1 champion-inventory snapshots{cause.itemBuildReferencePatches?.length ? ` from ${cause.itemBuildReferencePatches.map(formatPatchLabel).join(', ')}` : ''}. These are end-game inventory records, not purchase-timing data.</small>}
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
                    ? entry.roles.map((role, roleIndex) => <b className={`mono${roleIndex === 0 && entry.primaryRole === role ? ' patch-overview-primary-role' : ''}`} title={roleIndex === 0 && entry.primaryRole === role ? 'Dominant recency-weighted role in 2025+ Tier 1 games' : undefined} key={role}>{role.toUpperCase()}</b>)
                    : <b className="mono">ROLE UNASSIGNED</b>}{entry.primaryRole && <b className="mono patch-overview-primary-role" title="Dominant recency-weighted role in 2025+ Tier 1 games">Primary {entry.primaryRole.toUpperCase()}</b>}</span></div>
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
  const scoutingIndex = useMemo(() => normalizeScoutingTeamAliases(
    insights?.draftTurnIndex,
    teamId,
    [team.name, ...(team.aliases ?? [])],
  ), [insights?.draftTurnIndex, team.aliases, team.name, teamId]);
  const [sideFilter, setSideFilter] = useState<ScoutingSideFilter>('all');
  const [windowMode, setWindowMode] = useState<'setup-patch' | 'recent-10' | 'all-patches' | 'year' | 'patch'>('setup-patch');
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [selectedPatch, setSelectedPatch] = useState<string | null>(null);
  const windowYears = useMemo(() => listScoutingWindowYears(scoutingIndex, teamId), [scoutingIndex, teamId]);
  const availablePatches = useMemo(() => listScoutingPatches(scoutingIndex, teamId), [scoutingIndex, teamId]);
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
    () => (isYearWindow && selectedYear !== null ? listScoutingEvents(scoutingIndex, teamId, selectedYear) : []),
    [scoutingIndex, teamId, isYearWindow, selectedYear],
  );
  const yearRosterContinuity = isYearWindow && selectedYear !== null && rosterIntelligence
    ? getYearlyRosterContinuity(rosterIntelligence.yearlyRosters, selectedYear)
    : null;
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
  const brief = useMemo(() => buildTeamScoutingBrief(scoutingIndex, teamId, {
    side: sideFilter,
    window: effectiveWindow,
    event: isYearWindow ? eventFilter : undefined,
    patch: windowMode === 'setup-patch' ? setupSelectedPatch : windowMode === 'patch' && selectedPatch ? selectedPatch : undefined,
  }), [scoutingIndex, sideFilter, teamId, effectiveWindow, isYearWindow, eventFilter, windowMode, selectedPatch, setupSelectedPatch]);
  const sortedActiveRoster = rosterIntelligence
    ? prioritizeActiveRoster(rosterIntelligence.activeRoster.map((player) => ({
      player,
      playerId: player.playerId,
      playerName: player.playerName,
      role: scoutRosterLane(player),
    }))).map(({ player, role }) => ({ player, lane: role }))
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
          {yearRosterContinuity && selectedYear !== null && <span className="scouting-roster-continuity" role="status">
            <span className="mono whitespace-nowrap">{yearRosterContinuity.matchedPlayers === null
              ? 'Roster continuity unavailable'
              : yearRosterContinuity.matchedPlayers === 5
                ? 'Same roster · 5/5 players match current lineup'
                : `Different roster · ${yearRosterContinuity.matchedPlayers}/5 players match current lineup`}</span>
            {selectedYear < 2025 && <small className="scouting-pre-fearless-note">Pre-Fearless era · turn-order inference excluded</small>}
          </span>}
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

function DraftApproachContent(props: CoachContentProps) {
  const { championById, gridTeamIds, insights, selectedPatch, state, teams } = props;
  const coachingSide = state.userSide;
  const opponentSide = opposingSide(coachingSide);
  const coachedTeam = teams[coachingSide];
  const opponentTeam = teams[opponentSide];
  // Series context only: actual first-pick order plus champions locked by
  // prior Fearless drafts. These shape the plan; they are never data for
  // scouting, match records, or replay.
  const seriesContext = useMemo(
    () => seriesRoleContext(props.series, props.game, state, championById, teams),
    [championById, props.game?.index, props.series, state, teams],
  );
  const lockedChampionIds = seriesContext.lockedChampionIds;
  const firstPickSide = state.firstSide ?? coachingSide;
  const board = useMemo(() => buildDraftApproachBoard({
    index: insights?.draftTurnIndex,
    selectedPatch,
    ourTeamId: gridTeamIds[coachingSide],
    opponentTeamId: gridTeamIds[opponentSide],
    ourTeamName: coachedTeam.name,
    opponentTeamName: opponentTeam.name,
    coachingSide,
    firstPickSide,
    lockedChampionIds,
    ourRegion: coachedTeam.region,
    opponentRegion: opponentTeam.region,
    teamProfiles: insights?.teams,
    championById,
    patchBalanceFeed: PATCH_BALANCE_FEED,
  }), [championById, coachedTeam.name, coachedTeam.region, coachingSide, firstPickSide, gridTeamIds, insights?.draftTurnIndex, insights?.teams, lockedChampionIds, opponentSide, opponentTeam.name, opponentTeam.region, selectedPatch]);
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
          <p className="tabular-nums">Prepare for {opponentTeam.name} as {coachedTeam.name}. This briefing uses {board.sample.selectedPatchGames} confirmed indexed professional games on patch <span className="mono tabular-nums">{patchLabel}</span> — {board.sample.ourCurrentPatchGames} involving {coachedTeam.name} and {board.sample.opponentCurrentPatchGames} involving {opponentTeam.name}. Index updated {(() => { const generatedAt = insights?.draftTurnIndex?.generatedAt; const time = generatedAt ? Date.parse(generatedAt) : Number.NaN; return Number.isFinite(time) ? new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'date unavailable'; })()}.</p>
          <p className="tabular-nums">{firstPickSide === 'blue' ? 'Blue Side' : 'Red Side'} picks first{lockedChampionIds.length ? ` · ${lockedChampionIds.length} champion${lockedChampionIds.length === 1 ? '' : 's'} locked from earlier drafts ${lockedChampionIds.length === 1 ? 'is' : 'are'} out of this game’s pool` : ''}.</p>
          {seriesContext.priorRoleSummary && <p className="tabular-nums">Roles you set earlier are reflected below — {seriesContext.priorRoleSummary}.</p>}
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
          : <p className="briefing-empty">No opponent pick repeats often enough to name a ban yet — protect your highest-comfort lane in the first ban phase and adjust once the opening bans reveal their focus.</p>}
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
              {entry.lockedComfort && <p className="briefing-role-read tabular-nums">{championName(entry.lockedComfort.championId)} is locked from an earlier game in this series, so it is out of this pool.</p>}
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
            <div><dt>Phase 1 bans</dt><dd className="tabular-nums">{names(plan.phaseOneBanChampionIds, 'Protect your first-pick comfort, then ban the opponent’s most flexible threat once it shows.')}</dd></div>
            <div><dt>Priority picks</dt><dd className="tabular-nums">{names(plan.priorityPickChampionIds, 'Take the most flexible available champion early and keep later slots open for the revealed lanes.')}</dd></div>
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
  const { state, game, decision, scenarios, decisionLoading, teams, insights, gridTeamIds, canLockRecommendation, policySnapshotStatus, onLock, championById, lineups, selectedPatch } = props;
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
  if (decisionLoading) return <div className="coach-page"><span className="eyebrow mono">LIVE DRAFT</span><p className="empty-note" role="status">Calculating draft recommendations…</p></div>;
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