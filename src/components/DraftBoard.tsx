import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { Champion } from '../types/Champion.ts';
import type { DraftState, SelectedPlayer, SeriesGameState, TeamSide } from '../types/Draft.ts';
import type { DraftTurn } from '../services/FearlessDraftRules.ts';
import type { DraftRoleState } from '../core/draftCore.ts';
import { getChampionIconUrl, getChampionSplashUrl } from '../services/ChampionService.ts';
import { getRoleSlotPresentation } from './draftFeedback.ts';
import { TeamMark } from './TeamMark.tsx';
import type { TeamIdentity } from './TeamMark.tsx';
import { orderPlayersByDraftRole } from '../services/MatchDataPresentation.ts';

interface DraftBoardProps {
  state: DraftState;
  order: DraftTurn[];
  currentAction: DraftTurn | null;
  championById: Map<number, Champion>;
  teams: { blue: TeamIdentity; red: TeamIdentity };
  game?: SeriesGameState;
  series?: SeriesGameState[] | null;
  playersBySide?: Partial<Record<TeamSide, SelectedPlayer[]>>;
  roleStates: Record<TeamSide, DraftRoleState>;
  activeGameIndex?: number;
  onChooseGame?: (index: number) => void;
}

function DraftArtwork({ champion, pick }: { champion: Champion; pick?: boolean }) {
  const [failed, setFailed] = useState(false);
  const reducedMotion = useReducedMotion();
  const icon = getChampionIconUrl(champion);
  const src = pick && !failed ? getChampionSplashUrl(champion) : icon;

  return (
    <motion.img
      src={src}
      alt={champion.name}
      className={pick ? 'draft-pick-artwork' : 'draft-ban-artwork'}
      onError={() => setFailed(true)}
      initial={reducedMotion ? false : { opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 26 }}
    />
  );
}

function TeamPanel({
  side,
  team,
  state,
  currentAction,
  championById,
  players,
  roleState,
}: {
  side: TeamSide;
  team: TeamIdentity;
  state: DraftState;
  currentAction: DraftTurn | null;
  championById: Map<number, Champion>;
  players: SelectedPlayer[];
  roleState: DraftRoleState;
}) {
  const bans = state.bans[side];
  const picks = state.picks[side];
  const orderedPlayers = orderPlayersByDraftRole(players);
  const isActive = currentAction?.side === side;

  return (
    <section className={`team-panel team-panel-${side}`} aria-label={`${team.name} ${side} side`}>
      <header className={`team-header team-header-${side}${isActive ? ' team-header-active' : ''}`}>
        <TeamMark team={team} />
        <div className="team-heading-copy">
          <strong>{team.name}</strong>
          <span>{side === 'blue' ? 'BLUE SIDE · FIRST PICK' : 'RED SIDE · COUNTERPICK'}</span>
          {orderedPlayers.length > 0 && (
            <span className="team-roster-tags" aria-label="GRID roster">
              {orderedPlayers.map((player) => (
                <span key={player.playerId} title={player.role ? `${player.name} · ${player.role}` : player.name}>
                  {player.name}{player.role && <small>{player.role}</small>}
                </span>
              ))}
            </span>
          )}
        </div>
        <span className="team-region mono">{team.region}</span>
      </header>

      <section className="team-role-map" aria-label={`${team.name} role assignment summary`}>
        <div className="section-label"><span>ROLE SLOTS</span><span className="mono">{roleState.assignmentCount} SOLVER {roleState.assignmentCount === 1 ? 'ASSIGNMENT' : 'ASSIGNMENTS'}</span></div>
        <div className="team-role-chips">
          {['Top', 'Jungle', 'Mid', 'Bot', 'Support'].map((role) => {
            const openShare = roleState.openProbabilities[role] ?? Number.NaN;
            const presentation = getRoleSlotPresentation(role, openShare);
            return (
              <span
                className={`team-role-chip role-${presentation.status}`}
                key={role}
                title={presentation.description}
              >
                <strong>{role}</strong><small>{presentation.label}</small>
              </span>
            );
          })}
        </div>
        <details className="team-role-help">
          <summary>HOW TO READ ROLE SHARES</summary>
          <p>Settled means occupied in every equally weighted maximum-coverage solver assignment; Open means unfilled in every assignment; Flex shows the share of assignments where the role remains open. These are not calibrated lane probabilities, and live picks are not bound to player slots.</p>
        </details>
      </section>

      <div className="team-section team-ban-section">
        <div className="section-label"><span>BAN PHASES</span><span className="mono">P1 {Math.min(bans.length, 3)}/3 · P2 {Math.max(0, bans.length - 3)}/2</span></div>
        <div className="slots-row ban-slots-row">
          {Array.from({ length: 5 }, (_, index) => {
            const champion = championById.get(bans[index]);
            const next = currentAction?.type === 'ban' && currentAction.side === side && index === bans.length;
            return (
              <div key={`${side}-ban-${index}`} className={`draft-slot ban-slot${champion ? ' filled' : ''}${next ? ` active-slot active-${side}` : ''}`}>
                {champion && <DraftArtwork key={champion.id} champion={champion} />}
                {next && <OrbitBorder />}
                {next ? <span className="slot-next-label mono">NEXT BAN</span> : !champion && <span className="slot-placeholder mono">BAN {index + 1}</span>}
                {champion && <span className="slot-name">{champion.name}</span>}
              </div>
            );
          })}
        </div>
      </div>

      <div className="team-section team-pick-section">
        <div className="section-label"><span>LOCKED PICKS</span><span>{picks.length}/5</span></div>
        <div className="slots-row pick-slots-row">
          {Array.from({ length: 5 }, (_, index) => {
            const pick = picks.find((item) => item.slot === index);
            const champion = pick ? championById.get(pick.championId) : undefined;
            const next = currentAction?.type === 'pick' && currentAction.side === side && index === picks.length;
            return (
              <div key={`${side}-pick-${index}`} className={`draft-slot pick-slot${champion ? ' filled' : ''}${next ? ` active-slot active-${side}` : ''}`}>
                {champion && <DraftArtwork key={champion.id} champion={champion} pick />}
                {next && <OrbitBorder />}
                {champion
                  ? <><span className="pick-index mono">PICK {index + 1}</span><span className="slot-name">{champion.name}</span></>
                  : next
                    ? <span className="slot-next-label mono">NEXT PICK</span>
                    : <span className="slot-placeholder mono">PICK {index + 1}</span>}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function OrbitBorder() {
  return (
    <svg className="orbit-border" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <rect x="1" y="1" width="98" height="98" rx="3" pathLength="100" />
      <rect className="orbit-second" x="1" y="1" width="98" height="98" rx="3" pathLength="100" />
    </svg>
  );
}

function SeriesTabs({
  games,
  activeIndex,
  totalTurns,
  onChoose,
}: {
  games: SeriesGameState[];
  activeIndex: number;
  totalTurns: number;
  onChoose: (index: number) => void;
}) {
  if (games.length <= 1) return null;
  return (
    <nav className="series-tabs" aria-label="Series games">
      {games.map((game) => (
        <button
          key={game.index}
          className={`series-game-tab${game.index === activeIndex ? ' is-active' : ''}`}
          disabled={game.status === 'pending'}
          onClick={() => onChoose(game.index)}
          aria-current={game.index === activeIndex ? 'page' : undefined}
        >
          <span className="mono">GAME {game.gameNumber}</span>
          <strong>{game.status === 'pending' ? 'PENDING' : game.status === 'complete' ? 'COMPLETE' : 'DRAFTING'}</strong>
          <small className="mono">{game.status === 'drafting' ? `TURN ${String(game.history.length + 1).padStart(2, '0')} / ${totalTurns}` : `${game.history.length} ACTIONS`}</small>
          {game.fearlessPool && <small className="mono">{game.fearlessPool.length} AVAILABLE</small>}
        </button>
      ))}
    </nav>
  );
}

export function DraftBoard({
  state,
  order,
  currentAction,
  championById,
  teams,
  roleStates,
  game,
  series,
  playersBySide,
  activeGameIndex = 0,
  onChooseGame,
}: DraftBoardProps) {
  const complete = state.phase === 'complete';
  const nextTurn = Math.min(state.history.length + 1, order.length);
  const currentLabel = complete
    ? 'DRAFT COMPLETE'
    : `${currentAction?.side.toUpperCase() ?? state.side.toUpperCase()} ${currentAction?.type.toUpperCase() ?? state.phase.toUpperCase()} ${String(nextTurn).padStart(2, '0')}`;

  return (
    <>
      <div className="draft-toolbar">
        <div className={`phase-badge${currentAction ? ` phase-${currentAction.side}` : ' phase-complete'}`}>
          <span className="phase-eyebrow mono">CURRENT ACTION</span>
          <strong>{currentLabel}</strong>
        </div>
        <div className="toolbar-meta mono">
          <span>TURN <b>{String(nextTurn).padStart(2, '0')}</b><i>/</i>{order.length}</span>
          {game && <span>GAME {game.gameNumber}{series && ` / ${series.length}`}</span>}
        </div>
      </div>

      {series && onChooseGame && <SeriesTabs games={series} activeIndex={activeGameIndex} totalTurns={order.length} onChoose={onChooseGame} />}

      <main className="board-container" aria-label="Draft board">
        <TeamPanel side="blue" team={teams.blue} state={state} currentAction={currentAction} championById={championById} players={playersBySide?.blue || []} roleState={roleStates.blue} />
        <div className="center-column">
          <span className="center-vs mono">VS</span>
          <div className="turn-dots" aria-label={`Turn ${nextTurn} of ${order.length}`}>
            {order.map((turn, index) => (
              <span
                key={`${turn.side}-${turn.type}-${index}`}
                className={`turn-dot ${turn.type}${index < state.history.length ? ` complete ${turn.side}` : ''}${index === state.history.length && !complete ? ' is-current' : ''}`}
                title={`Turn ${index + 1}: ${turn.side} ${turn.type}`}
              />
            ))}
          </div>
          <div className="center-action mono" data-side={currentAction?.side}>
            <span>{complete ? 'ALL ACTIONS LOCKED' : currentAction?.type.toUpperCase()}</span>
            <strong>{complete ? `${state.history.length} / ${order.length}` : `TURN ${String(nextTurn).padStart(2, '0')}`}</strong>
          </div>
          <span className="first-pick-note mono">{state.firstSide.toUpperCase()} FIRST PICK</span>
        </div>
        <TeamPanel side="red" team={teams.red} state={state} currentAction={currentAction} championById={championById} players={playersBySide?.red || []} roleState={roleStates.red} />
      </main>
    </>
  );
}