import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import type { Champion } from '../types/Champion.ts';
import type { DraftState, SeriesGameState, TeamSide } from '../types/Draft.ts';
import type { GridGame } from '../types/MatchData.ts';
import type { DraftDecision } from '../services/DraftDecisionEngine.ts';
import type { DraftScenario } from '../services/DraftScenarioPlanner.ts';
import type { DraftInsights, TeamDraftProfile } from '../services/DraftAnalysis.ts';
import type { DraftScoutingAction } from '../services/DraftTurnHistory.ts';
import type { ReplayBundleDraftAction, ReplayGameMetadata } from '../domain/replay/ReplayBundle.ts';
import { useDraftStore } from '../store/useDraftStore.ts';
import type { TeamIdentity } from './TeamMark.tsx';
import { TeamMark } from './TeamMark.tsx';
import { getChampionIconUrl, getChampionSplashUrl } from '../services/ChampionService.ts';
import { buildTeamScoutingBrief, catalogueScoutingPicks, selectScoutingPicksByRole, type ScoutingSideFilter, type ScoutingWindow, type TeamScoutingBrief } from '../core/teamScouting.ts';
import { DRAFT_ROLES } from '../core/draftCore.ts';
import { buildDraftApproach } from '../core/draftApproach.ts';
import { buildPatchMetaByChampion, CURRENT_LIVE_PATCH, formatPatchLabel, isCurrentLivePatch, type PatchCohortScope } from '../core/patchMeta.ts';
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
  { insights, gridTeamIds, teams, state, championById, lineups }: CoachContentProps,
  options: { coachingSide?: TeamSide; sideOverride?: boolean; cohortScope?: PatchCohortScope | null } = {},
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
  const opponentBrief = buildTeamScoutingBrief(insights?.draftTurnIndex, opponentTeamId, { side: options.sideOverride ? opponentSide : 'all', window: 'latest-patch' });
  const coachedTeamBrief = buildTeamScoutingBrief(insights?.draftTurnIndex, coachedTeamId, { side: options.sideOverride ? effectiveSide : 'all', window: 'latest-patch' });
  const indexedGames = insights?.draftTurnIndex?.scoutingGames ?? [];
  const patchMetaByChampion = options.cohortScope && insights?.draftTurnIndex?.scoutingGames?.length
    ? buildPatchMetaByChampion(insights.draftTurnIndex.scoutingGames, insights.draftTurnIndex.patchesByRecency ?? [], {
      activePatch: insights.patchMetaByChampion?.activePatch ?? insights.currentPatch,
      leagues: insights.patchMetaByChampion?.leagues,
      scope: options.cohortScope,
    })
    : insights?.patchMetaByChampion;
  const patches = patchMetaByChampion?.patches ?? [];
  const patch = opponentBrief.patchWindow.startsWith('Patch ') ? opponentBrief.patchWindow.slice('Patch '.length) : undefined;
  const opponentScoutingGames = indexedGames.filter((scoutingGame) => scoutingGame.actions.some((action) => action.teamId === opponentTeamId)
    && (patches.length > 0 ? patches.includes(scoutingGame.patch || '') : !patch || scoutingGame.patch === patch));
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
    const previousHeaderOffset = root.style.getPropertyValue('--coach-header-offset');
    const header = document.querySelector<HTMLElement>('.app-header');
    const updateHeaderOffset = () => {
      if (header) root.style.setProperty('--coach-header-offset', `${header.getBoundingClientRect().bottom}px`);
    };

    root.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    updateHeaderOffset();

    const observer = header && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(updateHeaderOffset)
      : null;
    if (header) observer?.observe(header);
    window.addEventListener('resize', updateHeaderOffset);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateHeaderOffset);
      root.style.overflow = previousRootOverflow;
      body.style.overflow = previousBodyOverflow;
      if (previousHeaderOffset) root.style.setProperty('--coach-header-offset', previousHeaderOffset);
      else root.style.removeProperty('--coach-header-offset');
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

type PreGameContentProps = CoachContentProps;

function PreGameContent({
  insights,
  gridTeamIds,
  teams,
  state,
  championById,
  lineups,
}: PreGameContentProps) {
  const opponentSide = opposingSide(state.userSide);
  const team = teams[opponentSide];
  const teamId = gridTeamIds[opponentSide];
  const profile: TeamDraftProfile | undefined = teamId ? insights?.teams[teamId] : undefined;
  const rosterIntelligence = teamId ? insights?.rosterIntelligence?.teams[teamId] : undefined;
  const [sideFilter, setSideFilter] = useState<ScoutingSideFilter>('all');
  const [window, setWindow] = useState<ScoutingWindow>('latest-patch');
  const [picksRoleFilter, setPicksRoleFilter] = useState<string>('All Roles');
  const brief = useMemo(() => buildTeamScoutingBrief(insights?.draftTurnIndex, teamId, { side: sideFilter, window }), [insights?.draftTurnIndex, sideFilter, teamId, window]);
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
          {rosterIntelligence && <p className="mono scouting-roster-badge">{rosterIntelligence.continuityBadge}</p>}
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
          <select value={window} onChange={(event) => setWindow(event.currentTarget.value as ScoutingWindow)}>
            <option value="latest-patch">Latest patch</option>
            <option value="recent-10">Latest 10 drafts</option>
            <option value="all-patches">All indexed patches</option>
          </select>
        </label>
      </div>

      {brief.status !== 'ready' && <p className="empty-note scouting-status" role="status">{scoutingStatusCopy(brief.status, teamId)}</p>}
      <div className="scouting-grid">
        <ScoutingRankCard title="TOP PICKS" action="pick" brief={brief} championById={championById} roleFilter={picksRoleFilter} onRoleFilterChange={setPicksRoleFilter} observedRoleGames={profile?.championRoleGames} />
        <ScoutingRankCard title="TOP BANS" action="ban" brief={brief} championById={championById} />
        <ScoutingTrendCard direction="up" brief={brief} championById={championById} />
        <ScoutingTrendCard direction="down" brief={brief} championById={championById} />
        <ScoutingTimingCard title="PRIORITY PICKS" entries={brief.priorityPicks} brief={brief} championById={championById} direction="early" />
        <ScoutingTimingCard title="SAVED FOR LAST" entries={brief.savedForLast} brief={brief} championById={championById} direction="late" />
        <ScoutingPairCard title="MOST COMMON DUOS" entries={brief.commonDuos} totalDrafts={brief.totalDrafts} championById={championById} backToBack={false} />
        <ScoutingPairCard title="MOST COMMON BACK-TO-BACK PICKS" entries={brief.backToBackPicks} totalDrafts={brief.totalDrafts} championById={championById} backToBack />
      </div>
      <p className="data-caveat scouting-caveat">These are observed GRID draft-action frequencies, not coach intent, champion strength, selection probabilities, or win odds. Pick-slot averages use the canonical first-to-tenth pick sequence; back-to-back pairs are consecutive picks by this team within one pick phase.</p>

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
  const { championById, gridTeamIds, insights, lineups, state, teams } = props;
  const [sideOverride, setSideOverride] = useState<TeamSide | null>(null);
  const [cohortScope, setCohortScope] = useState<PatchCohortScope | null>(null);
  const [selectedApproachCardKey, setSelectedApproachCardKey] = useState<string | null>(null);
  useEffect(() => { setSideOverride(null); }, [state.userSide]);
  const effectiveSide = sideOverride ?? state.userSide;
  const { opponentSide, opponentTeam, coachedTeam, opponentTeamId, coachedTeamId, approach, rosterContinuityBadge, patchMetaByChampion } = useMemo(
    () => makeDraftApproachContext(props, { coachingSide: effectiveSide, sideOverride: sideOverride !== null, cohortScope }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [championById, gridTeamIds, insights, lineups, state.userSide, teams, effectiveSide, sideOverride !== null, cohortScope],
  );
  const scopeCounts = useMemo(() => {
    const turnIndex = insights?.draftTurnIndex;
    const games = turnIndex?.scoutingGames;
    if (!insights || !turnIndex || !games?.length) return null;
    const recency = turnIndex.patchesByRecency ?? [];
    const base = {
      activePatch: insights.patchMetaByChampion?.activePatch ?? insights.currentPatch,
      leagues: insights.patchMetaByChampion?.leagues,
    };
    return {
      current: buildPatchMetaByChampion(games, recency, { ...base, scope: 'current' }).patchGamesTotal,
      'last-two': buildPatchMetaByChampion(games, recency, { ...base, scope: 'last-two' }).patchGamesTotal,
      all: buildPatchMetaByChampion(games, recency, { ...base, scope: 'all' }).patchGamesTotal,
    };
  }, [insights]);

  const plan = approach.plan;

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
          <div className="draft-approach-controls">
            <div className="side-switch" aria-label="Side for this plan">
              {(['blue', 'red'] as const).map((side) => (
                <button key={side} type="button" aria-pressed={effectiveSide === side} className={effectiveSide === side ? `side-switch ${side} is-active` : 'side-switch'} onClick={() => setSideOverride(side)}>{side === 'blue' ? 'Blue Side' : 'Red Side'}</button>
              ))}
            </div>
            <div className="draft-approach-scopes" aria-label="Patch cohort scope">
              {([
                ['current', `Current Patch (${scopeCounts?.current ?? '—'} games)`],
                ['last-two', `Last 2 Patches (${scopeCounts?.['last-two'] ?? '—'} games)`],
                ['all', `All Indexed (${scopeCounts?.all ?? '—'} games)`],
              ] as const).map(([scope, label]) => (
                <button key={scope} type="button" aria-pressed={(cohortScope ?? 'current') === scope} className={(cohortScope ?? 'current') === scope ? 'quiet-button mono is-active' : 'quiet-button mono'} onClick={() => setCohortScope(scope)}>{label}</button>
              ))}
            </div>
          </div></div>
        <div className="draft-approach-heading-status">
          <span className={`draft-approach-confidence support-${approach.confidence}`}>{approach.confidence.toUpperCase()} SUPPORT</span>
          <span className="mono">LIVE PATCH {CURRENT_LIVE_PATCH} · COHORT {patchMetaByChampion?.activePatch ? formatPatchLabel(patchMetaByChampion.activePatch) : 'ALL INDEXED'} · {isCurrentLivePatch(patchMetaByChampion?.activePatch) ? 'CURRENT' : 'EARLIER'}</span>
          <span className="mono">COACHING {effectiveSide.toUpperCase()} · {coachedTeam.name}</span>
        </div>
      </header>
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
                <span><strong>{championById.get(entry.championId)?.name}</strong><small>Average pick {entry.averagePickSlot.toFixed(1)} of 10</small></span><b className="mono">{entry.count}</b>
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
                <span><strong>{championById.get(entry.championId)?.name}</strong><small>Average slot {entry.averagePickSlot.toFixed(1)} of 10</small></span><b className="mono">{entry.count}</b>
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

function ScoutingRankCard({
  title,
  action,
  brief,
  championById,
  roleFilter = 'All Roles',
  onRoleFilterChange,
  observedRoleGames,
}: {
  title: string;
  action: 'pick' | 'ban';
  brief: TeamScoutingBrief;
  championById: Map<number, Champion>;
  roleFilter?: string;
  onRoleFilterChange?: (role: string) => void;
  observedRoleGames?: Record<number, Record<string, number>>;
}) {
  const entries = action === 'pick' ? brief.topPicks : brief.topBans;
  const roleSortedPicks = action === 'pick'
    ? selectScoutingPicksByRole(entries, {
      filter: roleFilter,
      championRolesById: new Map([...championById.values()].map((champion) => [champion.id, champion.roles])),
      observedRoleGamesByChampion: observedRoleGames,
    })
    : [];
  const displayEntries = catalogueScoutingPicks(
    action === 'pick' ? roleSortedPicks.map((entry) => entry.pick) : entries,
    new Map([...championById.values()].map((champion) => [champion.id, champion.name])),
  );
  const resolvedRoleByChampion = new Map(roleSortedPicks.map((entry) => [entry.pick.championId, entry.resolvedRole]));
  const roleLabelFor = (championId: number) => {
    const role = resolvedRoleByChampion.get(championId);
    return role ? (role === 'Bot' ? 'ADC/BOT' : role.toUpperCase()) : 'ROLE NOT RECORDED';
  };
  const maximumRate = Math.max(...displayEntries.map((entry) => entry.rate), 1);
  const podium = [1, 0, 2].flatMap((index) => displayEntries[index] ? [{ entry: displayEntries[index], rank: index + 1 }] : []);
  const emptyCopy = brief.status === 'ready'
    ? `No ${action} actions are recorded in this window.`
    : scoutingStatusCopy(brief.status, brief.teamId);
  const filteredEmptyCopy = `No ${roleFilter === 'Bot' ? 'ADC/BOT' : roleFilter.toUpperCase()} picks in this MAP SIDE / DATA WINDOW slice.`;
  return (
    <section className={`scouting-card scouting-rank-card ${action === 'ban' ? 'is-ban' : 'is-pick'}`}>
      <header className="scouting-card-header"><span>{title}</span><small>RATE · COUNT</small></header>
      {action === 'pick' && onRoleFilterChange && (
        <div className="scouting-role-filter" role="group" aria-label="Filter top picks by role">
          {(['All Roles', ...DRAFT_ROLES] as const).map((role) => (
            <button key={role} type="button" aria-pressed={roleFilter === role} className={roleFilter === role ? 'scouting-filter is-active' : 'scouting-filter'} onClick={() => onRoleFilterChange(role)}>{role === 'Bot' ? 'ADC/BOT' : role === 'All Roles' ? 'All Roles' : role.toUpperCase()}</button>
          ))}
        </div>
      )}
      {entries.length === 0
        ? <p className="scouting-empty">{emptyCopy}</p>
        : displayEntries.length === 0
          ? <p className="scouting-empty">{action === 'pick' && roleFilter !== 'All Roles' ? filteredEmptyCopy : emptyCopy}</p>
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
                  {action === 'pick' && <small>{roleLabelFor(entry.championId)}</small>}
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
                    {action === 'pick' && <small>{roleLabelFor(entry.championId)}</small>}
                    <span className="scouting-rate-bar"><i style={{ width: `${entry.rate / maximumRate * 100}%` }} /></span>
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
}: {
  brief: TeamScoutingBrief;
  championById: Map<number, Champion>;
  direction: 'up' | 'down';
}) {
  const trends = brief.trends;
  const isRising = direction === 'up';
  const entries = isRising ? trends.rising : trends.falling;
  const leader = entries[0];
  const leaderChampion = leader ? championById.get(leader.championId) : undefined;
  const callout = leaderChampion && leader
    ? `${leaderChampion.name} ${isRising ? 'climbed' : 'fell'} the most, from ${leader.beforeRate.toFixed(1)}% in ${trends.beforeLabel} to ${leader.afterRate.toFixed(1)}% in ${trends.afterLabel}.`
    : `No ${isRising ? 'rising' : 'falling'} champion presence change is available in this comparison.`;

  return (
    <section className={`scouting-card scouting-trend-card trend-${direction}`}>
      <header className="scouting-card-header">
        <span>{isRising ? 'RISING' : 'FALLING'}</span>
        <button
          className="scouting-info"
          type="button"
          title="Presence is the share of indexed team drafts containing a pick. Percentage-point changes are descriptive, not selection probabilities."
          aria-label={`About ${isRising ? 'rising' : 'falling'} pick presence`}
        >i</button>
        <small>{trends.beforeLabel} → {trends.afterLabel}</small>
      </header>
      {trends.status !== 'ready'
        ? <div className="scouting-trend-notice">
          <strong>{trends.status === 'limited' ? 'LOW SAMPLE' : 'COMPARISON UNAVAILABLE'}</strong>
          <p>{trends.note || scoutingStatusCopy(brief.status, brief.teamId)}</p>
          {trends.beforeDrafts + trends.afterDrafts > 0 && <small>{trends.beforeDrafts} prior · {trends.afterDrafts} recent drafts</small>}
        </div>
        : <>
          <p className="scouting-card-callout">{callout}</p>
          {trends.note && <p className="scouting-trend-window-note">{trends.note}</p>}
          {entries.length === 0
            ? <p className="scouting-empty">No champion changed presence in this direction.</p>
            : <div className="scouting-trend-list">
              {entries.map((entry) => {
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
                    <b className="scouting-trend-delta mono">{entry.deltaPp > 0 ? '+' : ''}{entry.deltaPp.toFixed(1)} pp</b>
                    <span className="scouting-trend-values mono">{entry.beforeRate.toFixed(1)}% → {entry.afterRate.toFixed(1)}%</span>
                    <div className="scouting-trend-track" aria-label={`${entry.beforeRate.toFixed(1)} percent to ${entry.afterRate.toFixed(1)} percent presence`}>
                      <i style={{ left: `${lineStart}%`, width: `${lineWidth}%` }} />
                      <span className="previous" style={{ left: `${beforePosition}%` }} />
                      <span className="current" style={{ left: `${afterPosition}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>}
          <p className="scouting-card-footnote">{trends.beforeDrafts} prior · {trends.afterDrafts} recent drafts; presence delta in percentage points.</p>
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
}: {
  title: string;
  entries: TeamScoutingBrief['priorityPicks'];
  brief: TeamScoutingBrief;
  championById: Map<number, Champion>;
  direction: 'early' | 'late';
}) {
  const leader = entries[0];
  const champion = leader ? championById.get(leader.championId) : undefined;
  const callout = champion && leader
    ? `${champion.name} goes ${direction === 'early' ? 'earliest' : 'latest'}, on average as pick ${leader.averagePickSlot.toFixed(1)} of 10.`
    : `No repeat-pick timing meets the sample threshold for ${title.toLowerCase()}.`;
  return (
    <section className={`scouting-card scouting-timing-card timing-${direction}`}>
      <header className="scouting-card-header"><span>{title}</span><small>AVERAGE PICK SLOT</small></header>
      <p className="scouting-card-callout">{callout}</p>
      <div className="scouting-track-labels mono"><span>1ST PICK</span><span>10TH PICK</span></div>
      {entries.length === 0
        ? <p className="scouting-empty">{brief.status === 'ready'
          ? 'No champion meets the repeat-pick sample threshold in this window.'
          : scoutingStatusCopy(brief.status, brief.teamId)}</p>
        : <div className="scouting-timing-list">
          {entries.slice(0, 5).map((entry) => {
            const timingChampion = championById.get(entry.championId);
            if (!timingChampion) return null;
            const position = Math.max(0, Math.min(100, (entry.averagePickSlot - 1) / 9 * 100));
            return (
              <div className="scouting-timing-row" key={entry.championId}>
                <ScoutingPortrait championId={entry.championId} championById={championById} />
                <strong title={timingChampion.name}>{timingChampion.name}</strong>
                <div className="scouting-timing-track" aria-label={`Average pick ${entry.averagePickSlot.toFixed(1)} of 10`}>
                  <i style={{ left: `${position}%` }} />
                </div>
                <b className="mono">PICK {entry.averagePickSlot.toFixed(1)}</b>
              </div>
            );
          })}
        </div>}
      <p className="scouting-card-footnote">Includes champions picked at least twice in this window. These are observed historical slots, not a forecast.</p>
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
  const maximumRate = Math.max(...entries.map((entry) => entry.rate), 1);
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
                  <span className="scouting-pair-rate-bar"><i style={{ width: `${entry.rate / maximumRate * 100}%` }} /></span>
                  <b className="mono">{entry.rate.toFixed(1)}%</b>
                </li>
              ))}
            </ol>
          )}
        </>}
      {leader && <p className="scouting-card-footnote">{backToBack ? 'These are consecutive picks for this team within one pick phase; intervening opponent picks do not break the pair.' : 'Both champions were picked by this team in the same indexed game.'} Rates use indexed team drafts as the denominator.</p>}
    </section>
  );
}

function LiveContent(props: CoachContentProps) {
  const { state, game, decision, scenarios, teams, insights, gridTeamIds, canLockRecommendation, policySnapshotStatus, onLock, championById, lineups } = props;
  const liveApproach = useMemo(
    () => makeDraftApproachContext(props).approach,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [championById, gridTeamIds, insights, lineups, state.userSide, teams],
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
    const observed = opponentChampionRoleGames?.[pick.championId];
    const roles = observed
      ? Object.entries(observed).filter(([, games]) => games > 0).sort((left, right) => right[1] - left[1]).map(([role]) => role)
      : [...(championById.get(pick.championId)?.roles ?? [])];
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
  const { state, game, championById, teams, reviewContext, gridTeamIds, insights, lineups } = props;
  const reviewApproach = useMemo(
    () => makeDraftApproachContext(props).approach,
    [championById, gridTeamIds, insights, lineups, state.userSide, teams],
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