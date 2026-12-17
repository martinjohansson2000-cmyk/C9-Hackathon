import { create } from 'zustand';
import type { Team } from '../data/teams.ts';
import type { DraftState, SeriesGameState, SeriesGameTeamSides, SeriesLength, TeamSide } from '../types/Draft.ts';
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
  setGameFirstPickSide: (index: number, side: TeamSide) => void;
  setGameTeamSides: (index: number, teamSides: SeriesGameTeamSides) => void;
  setGameRoleAssignment: (index: number, side: TeamSide, assignment: Record<string, number | null>) => void;
  openGame: (index: number, championIds: number[]) => boolean;
  openGameInNewTab: (index: number) => boolean;
  setCoachingSide: (side: TeamSide) => void;
  setTeam: (side: TeamSide, team: Team | null) => void;
  start: (championIds: number[]) => boolean;
  applyAction: (type: 'pick' | 'ban', championId: number, championIds: number[]) => boolean;
  undo: () => boolean;
  reset: () => void;
  chooseGame: (index: number) => void;
}

export const OPEN_GAME_INTENT_KEY = 'rift-draft-open-game';

/** First-pick and team-side setup may change before a game has any draft action. */
function canConfigurePreDraft(game: SeriesGameState): boolean {
  return game.status === 'pending' || (game.status === 'drafting' && game.history.length === 0);
}

/** Distinct URL per series game so each game (tab) loads and refreshes on its own draft state. */
export function gameUrlFor(href: string, gameNumber: number): string {
  const url = new URL(href);
  url.searchParams.set('game', String(gameNumber));
  return url.toString();
}

const PERSIST_KEY = 'rift-draft-store-v1';

type PersistedDraftStore = Pick<DraftStore, 'series' | 'activeGameIndex' | 'seriesLength' | 'firstPickSide' | 'coachingSide' | 'blueTeam' | 'redTeam'>;

export function isReloadNavigation(entries: readonly { type?: string }[] | null | undefined): boolean {
  return entries?.[0]?.type === 'reload';
}

function loadPersistedDraftStore(): Partial<PersistedDraftStore> {
  try {
    if (typeof localStorage === 'undefined') return {};
    // A manual refresh (F5 / location.reload) starts clean: no teams
    // selected and no series carried over. New-tab opens are 'navigate'
    // loads and keep the persisted series via their session intent.
    let navigationEntries: readonly { type?: string }[] = [];
    try {
      navigationEntries = typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function'
        ? performance.getEntriesByType('navigation') as unknown as readonly { type?: string }[]
        : [];
    } catch {
      navigationEntries = [];
    }
    if (isReloadNavigation(navigationEntries)) {
      try { localStorage.removeItem(PERSIST_KEY); } catch { /* best effort */ }
      try { sessionStorage.removeItem(OPEN_GAME_INTENT_KEY); } catch { /* best effort */ }
      return {};
    }
    const raw = localStorage.getItem(PERSIST_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedDraftStore>;
    if (!parsed || typeof parsed !== 'object') return {};
    const persisted: Partial<PersistedDraftStore> = {};
    if (parsed.series === null || Array.isArray(parsed.series)) persisted.series = parsed.series;
    if (typeof parsed.activeGameIndex === 'number' && Number.isFinite(parsed.activeGameIndex)) persisted.activeGameIndex = parsed.activeGameIndex;
    if (parsed.seriesLength === 1 || parsed.seriesLength === 3 || parsed.seriesLength === 5) persisted.seriesLength = parsed.seriesLength;
    if (parsed.firstPickSide === 'blue' || parsed.firstPickSide === 'red') persisted.firstPickSide = parsed.firstPickSide;
    if (parsed.coachingSide === 'blue' || parsed.coachingSide === 'red') persisted.coachingSide = parsed.coachingSide;
    if (parsed.blueTeam && typeof parsed.blueTeam === 'object') persisted.blueTeam = parsed.blueTeam;
    if (parsed.redTeam && typeof parsed.redTeam === 'object') persisted.redTeam = parsed.redTeam;
    return persisted;
  } catch {
    return {};
  }
}

function persistDraftStore(state: DraftStore): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const persisted: PersistedDraftStore = {
      series: state.series,
      activeGameIndex: state.activeGameIndex,
      seriesLength: state.seriesLength,
      firstPickSide: state.firstPickSide,
      coachingSide: state.coachingSide,
      blueTeam: state.blueTeam,
      redTeam: state.redTeam,
    };
    localStorage.setItem(PERSIST_KEY, JSON.stringify(persisted));
  } catch {
    // Storage can be unavailable (private mode, quota) — the draft still works in-memory.
  }
}

export const useDraftStore = create<DraftStore>((set, get) => ({
  series: null,
  activeGameIndex: 0,
  seriesLength: 1,
  firstPickSide: 'blue',
  coachingSide: 'blue',
  blueTeam: null,
  redTeam: null,
  ...loadPersistedDraftStore(),

  setSeriesLength: (seriesLength) => set({ seriesLength }),
  setFirstPickSide: (firstPickSide) => set({ firstPickSide }),
  setGameFirstPickSide: (index, side) => set((state) => state.series ? {
    series: state.series.map((game) => game.index === index && canConfigurePreDraft(game) ? { ...game, firstPickSide: side } : game),
  } : state),
  setGameTeamSides: (index, teamSides) => set((state) => state.series ? {
    series: state.series.map((game) => game.index === index && canConfigurePreDraft(game) ? { ...game, teamSides } : game),
  } : state),
  setGameRoleAssignment: (index, side, assignment) => set((state) => state.series ? {
    series: state.series.map((game) => {
      if (game.index !== index || game.status !== 'complete') return game;
      const current = game.completedRoleAssignments ?? { blue: {}, red: {} };
      return { ...game, completedRoleAssignments: { ...current, [side]: assignment } };
    }),
  } : state),
  openGame: (index, championIds) => {
    const { series, coachingSide } = get();
    const game = series?.[index];
    if (!series || !game || game.status !== 'pending' || championIds.length === 0) return false;
    const started = startSeriesGame(game, series, championIds, coachingSide);
    if (started.status !== 'drafting') return false;
    set({
      series: series.map((candidate) => candidate.index === index ? started : candidate),
      activeGameIndex: index,
    });
    return true;
  },
  openGameInNewTab: (index) => {
    const { series } = get();
    const game = series?.[index];
    if (!series || !game || game.status !== 'pending' || typeof window === 'undefined') return false;
    try {
      // The new tab clones sessionStorage and consumes this intent on load,
      // starting the game there with the persisted series (prior Fearless
      // memory intact). This tab stays on the completed game. If session
      // storage is unavailable the ?game=N URL still opens the right game.
      window.sessionStorage.setItem(OPEN_GAME_INTENT_KEY, String(index));
    } catch {
      // Fall through: the distinct game URL alone selects/starts the game.
    }
    try {
      const opened = window.open(gameUrlFor(window.location.href, game.gameNumber), '_blank');
      return opened !== null;
    } catch {
      return false;
    }
  },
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

    // On completion the next game stays pending until the coach opens it:
    // first-pick for that game can still be changed, and prior drafts stay
    // in memory on their own tabs.
    const updated = replaceSeriesGameDraft(series, activeGameIndex, service.getState());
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

// Persist series state so a game opened in a new browser tab (or a refresh)
// keeps full prior-draft Fearless memory.
useDraftStore.subscribe((state) => persistDraftStore(state));

export type { DraftState };