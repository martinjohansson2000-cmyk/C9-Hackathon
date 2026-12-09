import { useEffect } from 'react';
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

type CoachTab = 'pregame' | 'live' | 'review';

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
  decision?: DraftDecision;
  scenarios: DraftScenario[];
  canLockRecommendation: boolean;
  policySnapshotStatus?: string;
  onLock: (championId: number) => void;
}

type CoachContentProps = CoachDrawerProps;

const TABS: Array<{ id: CoachTab; label: string }> = [
  { id: 'pregame', label: 'PRE-GAME' },
  { id: 'live', label: 'LIVE DRAFT' },
  { id: 'review', label: 'REVIEW' },
];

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
  const { open, onOpenChange, tab, onTabChange, teams, hasTeams, state, game } = props;
  const setCoachingSide = useDraftStore((store) => store.setCoachingSide);

  useEffect(() => {
    if (!open || !hasTeams) return;
    if (state.phase === 'setup' && tab !== 'pregame') onTabChange('pregame');
    else if ((state.phase === 'ban' || state.phase === 'pick') && tab === 'pregame') onTabChange('live');
  }, [hasTeams, onTabChange, open, state.phase, tab]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onOpenChange(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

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
                  </> : <span className="eyebrow mono">COACHING · WAITING FOR TEAMS</span>}
                </div>
                {hasTeams && <>
                  <div className="coach-tabs" role="tablist" aria-label="Coach sections">
                    {TABS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={tab === item.id}
                        className={tab === item.id ? 'coach-tab is-active' : 'coach-tab'}
                        onClick={() => onTabChange(item.id)}
                      >{item.label}</button>
                    ))}
                  </div>
                  <div className="coaching-side-switch" aria-label="Coaching side">
                    {(['blue', 'red'] as const).map((side) => (
                      <button key={side} type="button" aria-pressed={state.userSide === side} className={state.userSide === side ? `side-switch ${side} is-active` : 'side-switch'} onClick={() => setCoachingSide(side)}>{side.toUpperCase()}</button>
                    ))}
                  </div>
                </>}
              </header>

              <div className="coach-content">
                {!hasTeams
                  ? <div className="coach-waiting"><h1>Waiting for teams</h1><p>Select Blue Side and Red Side teams in setup to unlock pre-game scouting and live draft recommendations.</p></div>
                  : <>
                    {tab === 'pregame' && <PreGameContent {...props} />}
                    {tab === 'live' && <LiveContent {...props} />}
                    {tab === 'review' && <ReviewContent {...props} />}
                  </>}
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function PreGameContent({ insights, gridTeamIds, teams, state, championById, lineups }: CoachContentProps) {
  const opponentSide = opposingSide(state.userSide);
  const team = teams[opponentSide];
  const teamId = gridTeamIds[opponentSide];
  const profile: TeamDraftProfile | undefined = teamId ? insights?.teams[teamId] : undefined;
  const entries = Object.entries(profile?.championPicks || {})
    .map(([id, count]) => ({ champion: Number(id), count }))
    .sort((left, right) => right.count - left.count)
    .slice(0, 8);
  const sideRecord = profile?.sideRecord;

  return (
    <div className="coach-page">
      <span className="eyebrow mono">OPPONENT SNAPSHOT</span>
      <div className="opponent-card">
        <TeamMark team={team} />
        <div><h1>{team.name}</h1><p className="mono">{team.region}</p></div>
      </div>
      {!profile
        ? <p className="empty-note">{insights ? 'No historical data for this team.' : 'GRID historical data is unavailable.'}</p>
        : <>
          <div className="insight-stats">
            <div><span className="eyebrow mono">GAMES</span><strong className="mono">{profile.matches}</strong></div>
            <div><span className="eyebrow mono">BLUE RECORD</span><strong className="mono">{sideRecord?.blue.wins ?? 0} / {sideRecord?.blue.games ?? 0}</strong></div>
            <div><span className="eyebrow mono">RED RECORD</span><strong className="mono">{sideRecord?.red.wins ?? 0} / {sideRecord?.red.games ?? 0}</strong></div>
          </div>
          <section className="coach-section">
            <div className="section-label"><span>RECORDED CHAMPION PICKS</span><span className="mono">{entries.length}</span></div>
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
          <p className="data-caveat">Counts reflect recorded GRID roster picks. They do not identify coach intent.</p>
        </>}
    </div>
  );
}

function LiveContent(props: CoachContentProps) {
  const { state, game, decision, scenarios, teams, canLockRecommendation, policySnapshotStatus, onLock } = props;
  const opponent = opposingSide(state.userSide);
  const currentAction = state.phase === 'ban' || state.phase === 'pick'
    ? `${state.side.toUpperCase()} ${state.phase.toUpperCase()}`
    : state.phase === 'complete' ? 'DRAFT COMPLETE' : 'SETUP';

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
        <p>{state.side === state.userSide ? 'Your side is on the clock.' : `${teams[opponent].name} is on the clock; recommendations target your next action.`}</p>
      </motion.div>

      <motion.div className="intent-strip" variants={liveSectionVariants}>
        {decision.roleOptions.length > 0 && <span className="intent-chip">ROLE · {decision.roleOptions.join(' / ')}</span>}
        {decision.styleOptions.length > 0 && <span className="intent-chip">STYLE · {decision.styleOptions.join(' / ')}</span>}
        {decision.openResponsibilities.length > 0 && <span className="intent-chip">OPEN · {decision.openResponsibilities.join(' / ')}</span>}
      </motion.div>

      {policySnapshotStatus && (
        <section className="coach-section optional-source-status">
          <div className="section-label"><span>HISTORICAL POLICY SNAPSHOT</span></div>
          <p className="data-caveat">{policySnapshotStatus}</p>
        </section>
      )}

      <motion.div className="recommendation-list" variants={recommendationListVariants}>
        {decision.candidates.map((scenario, index) => {
          const champion = scenario.recommendation.champion;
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
                  <span className="recommendation-rank mono">{index === 0 ? 'PRIMARY' : `ALTERNATIVE 0${index + 1}`}</span>
                  <h2>{champion.name}</h2>
                </div>
                <div className="recommendation-score mono"><strong>{scenario.score.toFixed(2)}</strong><small>ENGINE SCORE</small></div>
              </div>
              <div className="recommendation-main">
                <div className="recommendation-role mono">
                  <span>ELIGIBLE ROLES</span>
                  <strong>{champion.roles.join(' / ')}</strong>
                </div>
                <p className="recommendation-reason">{scenario.whyNow}</p>
                <div className="recommendation-meta mono">
                  <span>{scenario.confidence.toUpperCase()} SUPPORT</span>
                  <span>{scenario.confidenceSampleCount} · {scenario.confidenceSampleSource}</span>
                </div>
                {scenario.evidence.length > 0
                  ? <ul className="evidence-list">{scenario.evidence.slice(0, 3).map((item, evidenceIndex) => <li key={`${champion.id}-${evidenceIndex}`}>{item}</li>)}</ul>
                  : <p className="recommendation-no-evidence">No supporting evidence is available.</p>}
                {scenario.lookaheadLine.length > 0 && (
                  <div className="lookahead-line">
                    <span className="eyebrow mono">PROJECTED LINE · NOT A PROBABILITY</span>
                    <p>{scenario.lookaheadLine.map((action) => `${action.side === state.userSide ? 'YOU' : 'OPPONENT'} ${action.type.toUpperCase()} ${action.champion.name}`).join(' → ')}</p>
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
      {decision.banIntent && <motion.section className="coach-section ban-boundary" variants={liveSectionVariants}><div className="section-label"><span>OBSERVABLE BAN SIGNALS</span></div><p>{decision.banIntent.observableSignals.join(' · ') || 'No observable signal is available.'}</p><small>Coach-stated motive is not observed.</small></motion.section>}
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