import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import type { Champion } from '../types/Champion.ts';
import type { DraftState, SeriesGameState, TeamSide } from '../types/Draft.ts';
import type { DraftDecision } from '../services/DraftDecisionEngine.ts';
import type { DraftScenario } from '../services/DraftScenarioPlanner.ts';
import type { DraftInsights, TeamDraftProfile } from '../services/DraftAnalysis.ts';
import { useDraftStore } from '../store/useDraftStore.ts';
import type { TeamIdentity } from './TeamMark.tsx';
import { TeamMark } from './TeamMark.tsx';
import { getChampionIconUrl, getChampionSplashUrl } from '../services/ChampionService.ts';
import { buildTeamScoutingBrief, type ScoutingSideFilter, type ScoutingWindow, type TeamScoutingBrief } from '../core/teamScouting.ts';
import { buildDraftApproach } from '../core/draftApproach.ts';
import { isIntentPreservingAlternative } from '../services/DraftIntent.ts';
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

export function CoachDrawer(props: CoachDrawerProps) {
  const { open, onOpenChange, tab, onTabChange, teams, hasTeams, state, game, contextLabel } = props;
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
    gameStatus: game?.status ?? null,
    actionCount: state.history.length,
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
  const [sideFilter, setSideFilter] = useState<ScoutingSideFilter>('all');
  const [window, setWindow] = useState<ScoutingWindow>('latest-patch');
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
        <ScoutingRankCard title="TOP PICKS" action="pick" brief={brief} championById={championById} />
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
          <p className="data-caveat">This roster profile is an all-history aggregate, separate from the chronological action-window briefing above. I can see recorded picks and lineups, not a coach-stated draft plan.</p>
        </>}
      </details>
    </div>
  );
}

function DraftApproachContent({ insights, gridTeamIds, teams, state, championById, lineups }: CoachContentProps) {
  const opponentSide = opposingSide(state.userSide);
  const opponentTeam = teams[opponentSide];
  const coachedTeam = teams[state.userSide];
  const opponentTeamId = gridTeamIds[opponentSide];
  const coachedTeamId = gridTeamIds[state.userSide];
  const opponentProfile = opponentTeamId ? insights?.teams[opponentTeamId] : undefined;
  const coachedTeamProfile = coachedTeamId ? insights?.teams[coachedTeamId] : undefined;
  const opponentRoster = lineups[opponentTeamId || ''];
  const opponentBrief = useMemo(() => buildTeamScoutingBrief(insights?.draftTurnIndex, opponentTeamId, { side: 'all', window: 'latest-patch' }), [insights?.draftTurnIndex, opponentTeamId]);
  const coachedTeamBrief = useMemo(() => buildTeamScoutingBrief(insights?.draftTurnIndex, coachedTeamId, { side: 'all', window: 'latest-patch' }), [coachedTeamId, insights?.draftTurnIndex]);
  const opponentScoutingGames = useMemo(() => {
    const indexedGames = insights?.draftTurnIndex?.scoutingGames ?? [];
    const patch = opponentBrief.patchWindow.startsWith('Patch ') ? opponentBrief.patchWindow.slice('Patch '.length) : undefined;
    return indexedGames.filter((game) => game.actions.some((action) => action.teamId === opponentTeamId)
      && (!patch || game.patch === patch));
  }, [insights?.draftTurnIndex?.scoutingGames, opponentBrief.patchWindow, opponentTeamId]);
  const approach = useMemo(() => buildDraftApproach({
    opponentBrief,
    coachedTeamBrief,
    opponentProfile,
    coachedTeamProfile,
    opponentRoster,
    opponentScoutingGames,
    championById,
  }), [championById, coachedTeamBrief, coachedTeamProfile, lineups, opponentBrief, opponentProfile, opponentRoster, opponentScoutingGames]);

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
        <div><span className="eyebrow mono">DRAFT APPROACH · HISTORY-BASED</span><h1>{coachedTeam.name} vs. {opponentTeam.name}</h1>
          <p className="mono">LATEST PATCH WINDOW · {approach.patchWindow} · {approach.opponentDrafts} OPPONENT DRAFTS</p></div>
        <span className={`draft-approach-confidence support-${approach.confidence}`}>{approach.confidence.toUpperCase()} SUPPORT</span>
      </header>
      <p className="data-caveat">This is a deterministic synthesis of recorded pick/ban frequencies and team/player pools, not a probability forecast. Rankings are history summaries; they do not establish coach intent, champion strength, or match outcome.</p>

      <div className="draft-approach-grid">
        <section className="draft-approach-card">
          <header><span>LIVE DRAFT FORECAST</span><small>{approach.status === 'ready' ? 'BOTH TEAM PROFILES' : approach.status.toUpperCase()}</small></header>
          <p className="draft-approach-forecast">{approach.forecastSummary}</p>
          <h3>Recorded ban pressure</h3>
          {renderRates(approach.likelyBanPressure, opponentTeamId ? 'No historical ban rows are available in this patch window.' : 'Opponent is not mapped to a GRID team ID.')}
          <h3>Phase 1 ban pressure · turns 1–6</h3>
          {approach.phaseOneBanPressure.indexedDrafts > 0 && <p className="draft-approach-phase-sample mono">BASED ON {approach.phaseOneBanPressure.indexedDrafts} DRAFTS · {approach.phaseOneBanPressure.indexedDrafts >= 8 ? 'REPEATED SAMPLE' : 'LIMITED SAMPLE'}</p>}
          {renderRates(approach.phaseOneBanPressure.candidates, approach.phaseOneBanPressure.indexedDrafts
            ? 'No repeated Phase 1 ban target is available.' : 'Chronological Phase 1 ban actions are unavailable.')}
          <h3>Phase 2 ban pressure · turns 13–16</h3>
          {approach.phaseTwoBanPressure.indexedDrafts > 0 && <p className="draft-approach-phase-sample mono">BASED ON {approach.phaseTwoBanPressure.indexedDrafts} DRAFTS · {approach.phaseTwoBanPressure.indexedDrafts >= 8 ? 'REPEATED SAMPLE' : 'LIMITED SAMPLE'}</p>}
          {renderRates(approach.phaseTwoBanPressure.candidates, approach.phaseTwoBanPressure.indexedDrafts
            ? 'No repeated Phase 2 ban target is available.' : 'Chronological Phase 2 ban actions are unavailable.')}
          <h3>Pick-order swing points</h3>
          {approach.pickOrderSwingPoints.length === 0
            ? <p className="empty-note">Pick-position history is unavailable for this opponent.</p>
            : <ul className="draft-approach-list">{approach.pickOrderSwingPoints.map((entry) => <li key={entry.championId}>
              <ScoutingPortrait championId={entry.championId} championById={championById} />
              <span><strong>{championById.get(entry.championId)?.name}</strong><small>Average pick {entry.averagePickSlot.toFixed(1)} of 10</small></span>
              <b className="mono">{entry.count}</b>
            </li>)}</ul>}
          <h3>Contested pick history</h3>
          {approach.contestedPicks.length === 0
            ? <p className="empty-note">No shared high-frequency picks are recorded for these teams.</p>
            : <ul className="draft-approach-list">{approach.contestedPicks.slice(0, 4).map((entry) => <li key={entry.championId}>
              <ScoutingPortrait championId={entry.championId} championById={championById} />
              <span><strong>{championById.get(entry.championId)?.name}</strong><small>Recorded picks · opponent {entry.opponentCount} · coached team {entry.coachedTeamCount}</small></span>
            </li>)}</ul>}
          <h3>Composition matchup cues · role eligibility</h3>
          {approach.roleEligibility.every((entry) => entry.opponentPoolSize === 0 && entry.coachedPoolSize === 0)
            ? <p className="empty-note">Champion role metadata is unavailable for the teams’ recorded pools.</p>
            : <ul className="draft-approach-role-list">{approach.roleEligibility.map((entry) => <li key={entry.role}>
              <strong>{entry.role}</strong>
              <span>Opponent {entry.opponentChampionCount}/{entry.opponentPoolSize} · coached {entry.coachedChampionCount}/{entry.coachedPoolSize} top picks role-eligible</span>
            </li>)}</ul>}
          <p className="data-caveat">Pick-order swing points describe when this team picked a champion in historical drafts; they are not predictions of the next action.</p>
        </section>

        <section className="draft-approach-card">
          <header><span>RECOMMENDED BANS</span><small>OBSERVABLE POOL SIGNALS</small></header>
          <h3>Target / comfort ban candidates</h3>
          {approach.comfortBanTargets.length === 0
            ? <p className="empty-note">No player-level champion pool is available for this opponent.</p>
            : <ul className="draft-approach-list">{approach.comfortBanTargets.map((entry) => <li key={`${entry.playerId}:${entry.championId}`}>
              <ScoutingPortrait championId={entry.championId} championById={championById} />
              <span><strong>{championById.get(entry.championId)?.name}</strong><small>{entry.playerName}{entry.role ? ` · ${entry.role}` : ''} · {entry.playerGames ?? '—'} player games</small></span>
              <b className={`mono sample-${entry.sampleSupport}`}>{entry.count} {entry.sampleSupport === 'repeated' ? 'REPEATED' : 'LOW N'}</b>
            </li>)}</ul>}
          <h3>Synergy / archetype disruption candidates</h3>
          {approach.duoDisruptions.length === 0
            ? <p className="empty-note">No recurring same-team duo evidence is available for disruption candidates.</p>
            : <ul className="draft-approach-list">{approach.duoDisruptions.slice(0, 3).map((pair) => <li key={pair.championIds.join(':')}>
              <span><strong>{pair.championIds.map((id) => championById.get(id)?.name).filter(Boolean).join(' + ')}</strong><small>Recorded together · {pair.count} drafts · {pair.rate.toFixed(1)}%</small></span>
              <b className="mono">DUO</b>
            </li>)}</ul>}
          <p className="data-caveat">Duo frequency is not proof of synergy or a ban motive; treat these as review candidates only.</p>
          <h3>Historical ban priorities</h3>
          {renderRates(approach.likelyBanPressure, 'No ban history is available in this window.')}
          <p className="data-caveat">These are candidate denials from recorded usage and ban history. The data does not reveal the coach’s reason for any ban.</p>
        </section>

        <section className="draft-approach-card">
          <header><span>PRIORITY PICKS & FLEX OPTIONS</span><small>{approach.coachedTeamDrafts} OWN DRAFTS</small></header>
          <h3>Most frequent recorded picks</h3>
          {renderChampionRows(approach.priorityPicks, coachedTeamId ? 'No pick history is available for this team.' : 'Coached team is not mapped to a GRID team ID.')}
          <h3>Early pick history · average slot</h3>
          {approach.earlyPicks.length === 0
            ? <p className="empty-note">No early-pick slot evidence is available.</p>
            : <ul className="draft-approach-list">{approach.earlyPicks.map((entry) => <li key={entry.championId}>
              <ScoutingPortrait championId={entry.championId} championById={championById} />
              <span><strong>{championById.get(entry.championId)?.name}</strong><small>Average slot {entry.averagePickSlot.toFixed(1)} of 10</small></span>
              <b className="mono">{entry.count}</b>
            </li>)}</ul>}
          <p className="data-caveat">Safe blind-pick quality is not measured; early slots are historical timing only.</p>
          <h3>Multi-role flex options</h3>
          {renderChampionRows(approach.flexOptions, 'No frequently recorded multi-role picks are identified in the team profile.')}
        </section>

        <section className="draft-approach-card">
          <header><span>DENIALS, COUNTERS & WIN CONDITIONS</span><small>DATA BOUNDARIES</small></header>
          <h3>Key picks recorded for the opponent</h3>
          {renderChampionRows(approach.keyDenials, 'No opponent pick-history rows are available.')}
          <h3>Recurring same-team duos</h3>
          {approach.duoDisruptions.length === 0
            ? <p className="empty-note">No repeated duo rows are available in the indexed drafts.</p>
            : <ul className="draft-approach-list">{approach.duoDisruptions.map((pair) => <li key={pair.championIds.join(':')}>
              <span><strong>{pair.championIds.map((id) => championById.get(id)?.name).filter(Boolean).join(' + ')}</strong><small>Recorded together in {pair.count} drafts · {pair.rate.toFixed(1)}%</small></span>
            </li>)}</ul>}
          <p className="data-caveat">Champion-vs-champion counter evidence is not provided by this scouting input. Counter angles and win conditions are unavailable; no outcome-profile or scrim conclusion is inferred.</p>
          <h3>Key draft risks</h3>
          <ul className="draft-approach-risk-list">{approach.keyDraftRisks.map((risk) => <li key={risk}>{risk}</li>)}</ul>
        </section>
      </div>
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
}: {
  title: string;
  action: 'pick' | 'ban';
  brief: TeamScoutingBrief;
  championById: Map<number, Champion>;
}) {
  const entries = action === 'pick' ? brief.topPicks : brief.topBans;
  const maximumRate = Math.max(...entries.map((entry) => entry.rate), 1);
  const podium = [1, 0, 2].flatMap((index) => entries[index] ? [{ entry: entries[index], rank: index + 1 }] : []);
  const emptyCopy = brief.status === 'ready'
    ? `No ${action} actions are recorded in this window.`
    : scoutingStatusCopy(brief.status, brief.teamId);
  return (
    <section className={`scouting-card scouting-rank-card ${action === 'ban' ? 'is-ban' : 'is-pick'}`}>
      <header className="scouting-card-header"><span>{title}</span><small>RATE · COUNT</small></header>
      {entries.length === 0
        ? <p className="scouting-empty">{emptyCopy}</p>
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
                  <b className="mono">{entry.rate.toFixed(1)}%</b>
                  <small>{entry.count} {action}{entry.count === 1 ? '' : 's'}</small>
                </article>
              );
            })}
          </div>
          {entries.length > 3 && (
            <ol className="scouting-rank-list" start={4}>
              {entries.slice(3, 6).map((entry, index) => {
                const champion = championById.get(entry.championId);
                if (!champion) return null;
                return (
                  <li key={entry.championId}>
                    <span className="scouting-rank mono">#{index + 4}</span>
                    <ScoutingPortrait championId={entry.championId} championById={championById} />
                    <strong title={champion.name}>{champion.name}</strong>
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
  const { state, game, decision, scenarios, teams, insights, gridTeamIds, canLockRecommendation, policySnapshotStatus, onLock } = props;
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

  if (!game) return <div className="coach-page"><span className="eyebrow mono">LIVE DRAFT</span><p className="empty-note">Draft hasn't started.</p></div>;
  if (game.status === 'complete') return <div className="coach-page"><span className="eyebrow mono">LIVE DRAFT</span><p className="empty-note">Game complete — see Review.</p></div>;
  if (!decision || scenarios.length === 0) {
    return <div className="coach-page"><span className="eyebrow mono">{currentAction} · GAME {game.gameNumber}</span><p className="empty-note">No recommendations are available for this position.</p></div>;
  }

  return (
    <motion.div className="coach-page coach-page-live" initial="hidden" animate="visible" variants={liveContentVariants}>
      <motion.div className="live-context" variants={liveSectionVariants}>
        <span className="eyebrow mono">NEXT COACHED ACTION</span>
        <h1>{decision.actionType.toUpperCase()} · {decision.roleNeeded || decision.roleOptions.join(' / ') || 'ROLE UNRESOLVED'}</h1>
        <p>{state.side === state.userSide
          ? 'I can evaluate your current action from the locked board and attached evidence.'
          : `${teams[opponent].name} is on the clock; I am holding recommendations for ${teams[state.userSide].name}'s next action.`}</p>
        <p className="recommendation-score-note">I rank options from weighted draft-fit signals. Scores compare these candidates; they are not win odds or a verdict on pro actions.</p>
      </motion.div>

      <motion.div className="intent-strip" variants={liveSectionVariants}>
        {decision.roleOptions.length > 0 && <span className="intent-chip">ROLE · {decision.roleOptions.join(' / ')}</span>}
        {decision.styleOptions.length > 0 && <span className="intent-chip">STYLE · {decision.styleOptions.join(' / ')}</span>}
        {decision.openResponsibilities.length > 0 && <span className="intent-chip">OPEN · {decision.openResponsibilities.join(' / ')}</span>}
      </motion.div>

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
          <p className="data-caveat">I treat these as solver shares across equally weighted maximum-coverage assignments—not calibrated lane probabilities. No live pick is bound to a player slot.</p>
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
            <motion.article key={champion.id} variants={recommendationCardVariants} className={`recommendation-card${index === 0 ? ' recommendation-primary' : ''} min-w-0`}>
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
                <button className="recommendation-lock" type="button" disabled={!canLockRecommendation} onClick={() => onLock(champion.id)}>
                  {canLockRecommendation ? `LOCK IN ${champion.name}` : 'AVAILABLE ON YOUR TURN'}
                </button>
              </div>
            </motion.article>
          );
        })}
      </motion.div>

      <motion.section className="coach-section" variants={liveSectionVariants}>
        <div className="section-label"><span>EVIDENCE CONTRIBUTIONS</span><span className="mono">{decision.evidence.length}</span></div>
        {decision.evidence.length === 0
          ? <p className="empty-note">No supporting contributions are available.</p>
          : <ul className="contribution-list">{decision.evidence.map((item) => <li key={item.id}><span>{item.label}</span><b className="mono">{item.scorePoints > 0 ? '+' : ''}{item.scorePoints.toFixed(2)}</b><small>{item.supportCount} · {item.supportSource}</small></li>)}</ul>}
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

function ReviewContent({ state, game, championById, teams }: CoachContentProps) {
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