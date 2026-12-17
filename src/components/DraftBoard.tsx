import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { Champion } from '../types/Champion.ts';
import type { DraftState, SelectedPlayer, SeriesGameState, TeamSide } from '../types/Draft.ts';
import type { DraftTurn } from '../services/FearlessDraftRules.ts';
import { getChampionIconUrl, getChampionSplashUrl } from '../services/ChampionService.ts';
import { TeamMark } from './TeamMark.tsx';
import type { TeamIdentity } from './TeamMark.tsx';
import { orderPlayersByDraftRole } from '../services/MatchDataPresentation.ts';
import { DRAFT_ROLES, type DraftRole } from '../core/draftCore.ts';
import { applyCompletedRoleDrop, predictCompletedRoleAssignments, type CompletedRoleAssignment } from './completedDraftRoles.ts';

interface DraftBoardProps {
  state: DraftState;
  order: DraftTurn[];
  currentAction: DraftTurn | null;
  championById: Map<number, Champion>;
  teams: { blue: TeamIdentity; red: TeamIdentity };
  game?: SeriesGameState;
  series?: SeriesGameState[] | null;
  playersBySide?: Partial<Record<TeamSide, SelectedPlayer[]>>;
  activeGameIndex?: number;
  onChooseGame?: (index: number) => void;
  onOpenNextGame?: () => void;
  nextGameNumber?: number;
  onSetCompletedRoleAssignment?: (side: TeamSide, assignment: CompletedRoleAssignment) => void;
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
  completedAssignment,
  onCompletedRoleSwap,
}: {
  side: TeamSide;
  team: TeamIdentity;
  state: DraftState;
  currentAction: DraftTurn | null;
  championById: Map<number, Champion>;
  players: SelectedPlayer[];
  completedAssignment?: CompletedRoleAssignment;
  onCompletedRoleSwap?: (fromRole: DraftRole, toRole: DraftRole) => void;
}) {
  const [dragRole, setDragRole] = useState<DraftRole | null>(null);
  const [hoverRole, setHoverRole] = useState<DraftRole | null>(null);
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
          <span>{state.firstSide === side
            ? `${side.toUpperCase()} SIDE · FIRST PICK`
            : side === 'blue' ? 'BLUE SIDE' : 'RED SIDE · COUNTERPICK'}</span>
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
        <div className="section-label"><span>{completedAssignment ? 'LOCKED PICKS · DRAG TO SWAP ROLES' : 'LOCKED PICKS'}</span><span>{picks.length}/5</span></div>
        <div className="slots-row pick-slots-row">
          {completedAssignment ? DRAFT_ROLES.map((role) => {
            const championId = completedAssignment[role];
            const champion = championId !== null ? championById.get(championId) : undefined;
            return (
              <div
                key={`${side}-role-${role}`}
                className={`draft-slot pick-slot${champion ? ' filled' : ''}${hoverRole === role && dragRole ? ' is-drop-target' : ''}`}
                draggable={Boolean(champion)}
                title={champion ? `${champion.name} — drag onto another role to swap` : role.toUpperCase()}
                onDragStart={(event) => {
                  setDragRole(role);
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', `${side}:${role}:${championId ?? ''}`);
                }}
                onDragEnd={() => { setDragRole(null); setHoverRole(null); }}
                onDragOver={(event) => { if (dragRole) { event.preventDefault(); setHoverRole(role); } }}
                onDragLeave={() => setHoverRole((current) => (current === role ? null : current))}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragRole) onCompletedRoleSwap?.(dragRole, role);
                  setDragRole(null);
                  setHoverRole(null);
                }}
              >
                {champion && <DraftArtwork key={champion.id} champion={champion} pick />}
                {champion
                  ? <><span className="pick-index mono">{role.toUpperCase()}</span><span className="slot-name">{champion.name}</span></>
                  : <span className="slot-placeholder mono">{role.toUpperCase()}</span>}
              </div>
            );
          }) : Array.from({ length: 5 }, (_, index) => {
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
        <div key={game.index} className={`series-game-tab${game.index === activeIndex ? ' is-active' : ''}${game.status === 'pending' ? ' is-pending' : ''}`}>
          <button
            type="button"
            className="series-game-tab-main"
            disabled={game.status === 'pending'}
            onClick={() => onChoose(game.index)}
            aria-current={game.index === activeIndex ? 'page' : undefined}
          >
            <span className="mono">GAME {game.gameNumber}</span>
            <strong>{game.status === 'pending' ? 'PENDING' : game.status === 'complete' ? 'COMPLETE' : 'DRAFTING'}</strong>
            {game.status === 'drafting' && <small className="mono">{`TURN ${String(game.history.length + 1).padStart(2, '0')} / ${totalTurns}`}</small>}
          </button>
        </div>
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
  game,
  series,
  playersBySide,
  activeGameIndex = 0,
  onChooseGame,
  onOpenNextGame,
  nextGameNumber,
  onSetCompletedRoleAssignment,
}: DraftBoardProps) {
  const complete = state.phase === 'complete';
  const sortedPickIds = (side: TeamSide) => [...state.picks[side]].sort((l, r) => l.slot - r.slot).map((pick) => pick.championId);
  const assignmentFor = (side: TeamSide): CompletedRoleAssignment => {
    const stored = game?.completedRoleAssignments?.[side];
    return stored ? { ...(stored as CompletedRoleAssignment) } : predictCompletedRoleAssignments(sortedPickIds(side), championById);
  };
  const [completedAssignments, setCompletedAssignments] = useState(() => ({
    blue: assignmentFor('blue'),
    red: assignmentFor('red'),
  }));
  const picksSignature = `${state.picks.blue.map((pick) => pick.championId).join(',')}|${state.picks.red.map((pick) => pick.championId).join(',')}`;
  useEffect(() => {
    setCompletedAssignments({
      blue: assignmentFor('blue'),
      red: assignmentFor('red'),
    });
    // Reload the stored (user-adjusted) assignment only when the game or its
    // picked champions change — swaps persist through the store callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game?.index, picksSignature]);
  const handleCompletedRoleSwap = (side: TeamSide, fromRole: DraftRole, toRole: DraftRole) => {
    const next = applyCompletedRoleDrop(completedAssignments[side], fromRole, toRole);
    setCompletedAssignments((current) => ({ ...current, [side]: next }));
    onSetCompletedRoleAssignment?.(side, next);
  };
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
        {complete && onOpenNextGame && nextGameNumber && (
          <button type="button" className="quiet-button mono draft-next-game-button" onClick={onOpenNextGame}>OPEN GAME {nextGameNumber} IN NEW TAB</button>
        )}
        <div className="toolbar-meta mono">
          <span>TURN <b>{String(nextTurn).padStart(2, '0')}</b><i>/</i>{order.length}</span>
          {game && <span>GAME {game.gameNumber}{series && ` / ${series.length}`}</span>}
        </div>
      </div>

      {series && onChooseGame && <SeriesTabs games={series} activeIndex={activeGameIndex} totalTurns={order.length} onChoose={onChooseGame} />}

      <main className="board-container" aria-label="Draft board">
        <TeamPanel side="blue" team={teams.blue} state={state} currentAction={currentAction} championById={championById} players={playersBySide?.blue || []} completedAssignment={complete ? completedAssignments.blue : undefined} onCompletedRoleSwap={(fromRole, toRole) => handleCompletedRoleSwap('blue', fromRole, toRole)} />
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
        <TeamPanel side="red" team={teams.red} state={state} currentAction={currentAction} championById={championById} players={playersBySide?.red || []} completedAssignment={complete ? completedAssignments.red : undefined} onCompletedRoleSwap={(fromRole, toRole) => handleCompletedRoleSwap('red', fromRole, toRole)} />
      </main>
    </>
  );
}