import type { DraftState, GameNumber, SeriesGameState, SeriesLength, TeamSide } from '../types/Draft.ts';
import { DraftStateService } from './DraftStateService.ts';
import { fearlessDraftRules } from './FearlessDraftRules.ts';

export type DraftSetupValidationError = 'missing-blue-team' | 'missing-red-team' | 'teams-must-differ';

export function getDraftSetupValidationError(
  blueTeamId: string | null | undefined,
  redTeamId: string | null | undefined,
): DraftSetupValidationError | null {
  if (!blueTeamId) return 'missing-blue-team';
  if (!redTeamId) return 'missing-red-team';
  if (blueTeamId === redTeamId) return 'teams-must-differ';
  return null;
}

function cloneDraftState(state: DraftState): DraftState {
  return {
    ...state,
    bans: { blue: [...state.bans.blue], red: [...state.bans.red] },
    picks: {
      blue: state.picks.blue.map((pick) => ({ ...pick })),
      red: state.picks.red.map((pick) => ({ ...pick })),
    },
    fearlessPool: state.fearlessPool ? [...state.fearlessPool] : null,
    history: state.history.map((action) => ({ ...action })),
    redoStack: state.redoStack.map((action) => ({ ...action })),
    slotHistory: state.slotHistory.map((swap) => ({ ...swap })),
    slotRedoStack: state.slotRedoStack.map((swap) => ({ ...swap })),
  };
}

export function toSeriesGameState(
  draftState: DraftState,
  index: number,
  status: SeriesGameState['status'],
  winner?: TeamSide,
): SeriesGameState {
  const { firstSide, userSide: _userSide, ...snapshot } = cloneDraftState(draftState);
  return {
    ...snapshot,
    index,
    gameNumber: (index + 1) as GameNumber,
    firstPickSide: firstSide,
    status,
    ...(winner ? { winner } : {}),
  };
}

export function toDraftState(game: SeriesGameState, userSide: TeamSide): DraftState {
  const { index: _index, status: _status, winner: _winner, firstPickSide, ...snapshot } = game;
  return cloneDraftState({ ...snapshot, firstSide: firstPickSide, userSide });
}

export function getPreviousGamePicks(games: SeriesGameState[], activeGameIndex: number): number[][] {
  return games
    .filter((game) => game.index < activeGameIndex)
    .sort((left, right) => left.index - right.index)
    .map((game) => [
      ...game.picks.blue.map(({ championId }) => championId),
      ...game.picks.red.map(({ championId }) => championId),
    ]);
}

export function getFearlessLockedByChampion(games: SeriesGameState[], activeGameIndex: number): Map<number, number> {
  const locked = new Map<number, number>();
  games
    .filter((game) => game.index < activeGameIndex)
    .sort((left, right) => left.index - right.index)
    .forEach((game) => {
      [...game.picks.blue, ...game.picks.red].forEach(({ championId }) => {
        if (!locked.has(championId)) locked.set(championId, game.gameNumber);
      });
    });
  return locked;
}

export function createPendingSeriesGames(seriesLength: SeriesLength, firstPickSide: TeamSide): SeriesGameState[] {
  return Array.from({ length: seriesLength }, (_, index) => {
    const gameNumber = (index + 1) as GameNumber;
    const gameFirstSide = index % 2 === 0
      ? firstPickSide
      : firstPickSide === 'blue' ? 'red' : 'blue';
    const service = new DraftStateService(gameNumber);
    service.setFirstSide(gameFirstSide);
    return toSeriesGameState(service.getState(), index, 'pending');
  });
}

export function startSeriesGame(
  game: SeriesGameState,
  games: SeriesGameState[],
  championIds: number[],
  userSide: TeamSide,
): SeriesGameState {
  const previousPicks = getPreviousGamePicks(games, game.index);
  const availableIds = fearlessDraftRules.getAvailableChampions(game.gameNumber, previousPicks, championIds);
  const service = new DraftStateService(game.gameNumber);
  service.setState(toDraftState(game, userSide));
  service.setFearlessPool(availableIds);
  if (!service.startDraft()) return game;
  return {
    ...toSeriesGameState(service.getState(), game.index, 'drafting', game.winner),
    ...(game.teamSides ? { teamSides: game.teamSides } : {}),
    ...(game.completedRoleAssignments ? { completedRoleAssignments: game.completedRoleAssignments } : {}),
  };
}

export function createDraftSeries(
  seriesLength: SeriesLength,
  firstPickSide: TeamSide,
  userSide: TeamSide,
  championIds: number[],
): SeriesGameState[] {
  const games = createPendingSeriesGames(seriesLength, firstPickSide);
  if (!games.length) return games;
  games[0] = startSeriesGame(games[0], games, championIds, userSide);
  return games;
}

export function replaceSeriesGameDraft(
  games: SeriesGameState[],
  index: number,
  draftState: DraftState,
): SeriesGameState[] {
  const current = games[index];
  if (!current) return games;
  const next = [...games];
  next[index] = {
    ...toSeriesGameState(
      draftState,
      index,
      draftState.phase === 'complete' ? 'complete' : current.status,
      current.winner,
    ),
    ...(current.teamSides ? { teamSides: current.teamSides } : {}),
    ...(current.completedRoleAssignments ? { completedRoleAssignments: current.completedRoleAssignments } : {}),
  };
  return next;
}
