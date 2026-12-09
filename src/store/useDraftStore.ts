import { create } from 'zustand';
import type { Team } from '../data/teams.ts';
import type { DraftState, SeriesGameState, SeriesLength, TeamSide } from '../types/Draft.ts';
import { DraftStateService } from '../services/DraftStateService.ts';
import {
  createDraftSeries,
  getDraftSetupValidationError,
  replaceSeriesGameDraft,
  startSeriesGame,
  toDraftState,
} from '../services/DraftSeriesState.ts';

interface DraftStore {
  series: SeriesGameState[] | null;
  activeGameIndex: number;
  seriesLength: SeriesLength;
  firstPickSide: TeamSide;
  coachingSide: TeamSide;
  blueTeam: Team | null;
  redTeam: Team | null;
  setSeriesLength: (length: SeriesLength) => void;
  setFirstPickSide: (side: TeamSide) => void;
  setCoachingSide: (side: TeamSide) => void;
  setTeam: (side: TeamSide, team: Team | null) => void;
  start: (championIds: number[]) => boolean;
  applyAction: (type: 'pick' | 'ban', championId: number, championIds: number[]) => boolean;
  undo: () => boolean;
  reset: () => void;
  chooseGame: (index: number) => void;
}

export const useDraftStore = create<DraftStore>((set, get) => ({
  series: null,
  activeGameIndex: 0,
  seriesLength: 1,
  firstPickSide: 'blue',
  coachingSide: 'blue',
  blueTeam: null,
  redTeam: null,

  setSeriesLength: (seriesLength) => set({ seriesLength }),
  setFirstPickSide: (firstPickSide) => set({ firstPickSide }),
  setCoachingSide: (coachingSide) => set({ coachingSide }),
  setTeam: (side, team) => set((state) => state.series ? state : {
    blueTeam: side === 'blue' ? team : state.blueTeam,
    redTeam: side === 'red' ? team : state.redTeam,
  }),

  start: (championIds) => {
    const state = get();
    if (getDraftSetupValidationError(state.blueTeam?.id, state.redTeam?.id) || championIds.length === 0) return false;
    set({
      series: createDraftSeries(state.seriesLength, state.firstPickSide, state.coachingSide, championIds),
      activeGameIndex: 0,
    });
    return true;
  },

  applyAction: (type, championId, championIds) => {
    const { series, activeGameIndex, coachingSide } = get();
    const game = series?.[activeGameIndex];
    if (!series || !game || game.status !== 'drafting') return false;

    const service = new DraftStateService(game.gameNumber);
    service.setState(toDraftState(game, coachingSide));
    const accepted = type === 'pick'
      ? service.pickChampion(championId)
      : service.banChampion(championId);
    if (!accepted) return false;

    let updated = replaceSeriesGameDraft(series, activeGameIndex, service.getState());
    if (service.getState().phase === 'complete') {
      const nextGame = updated.find((candidate) => candidate.status === 'pending');
      if (nextGame) {
        const started = startSeriesGame(nextGame, updated, championIds, coachingSide);
        updated = updated.map((candidate) => candidate.index === nextGame.index ? started : candidate);
      }
    }
    set({ series: updated });
    return true;
  },

  undo: () => {
    const { series, activeGameIndex, coachingSide } = get();
    const game = series?.[activeGameIndex];
    if (!series || !game || game.status !== 'drafting') return false;

    const service = new DraftStateService(game.gameNumber);
    service.setState(toDraftState(game, coachingSide));
    if (!service.undo()) return false;
    set({ series: replaceSeriesGameDraft(series, activeGameIndex, service.getState()) });
    return true;
  },

  reset: () => set({ series: null, activeGameIndex: 0, blueTeam: null, redTeam: null }),

  chooseGame: (index) => {
    const game = get().series?.[index];
    if (game && game.status !== 'pending') set({ activeGameIndex: index });
  },
}));

export type { DraftState };