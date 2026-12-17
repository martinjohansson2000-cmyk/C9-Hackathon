import { useEffect, useMemo } from 'react';
import type { DraftState, SeriesGameState, SeriesLength, TeamSide } from '../types/Draft.ts';
import { DraftStateService } from '../services/DraftStateService.ts';
import { fearlessDraftRules } from '../services/FearlessDraftRules.ts';
import { toDraftState } from '../services/DraftSeriesState.ts';
import { OPEN_GAME_INTENT_KEY, useDraftStore } from '../store/useDraftStore.ts';

export function useDraftConsole(championIds: number[]) {
  const store = useDraftStore();
  const { series, activeGameIndex, seriesLength, firstPickSide, coachingSide } = store;

  // Distinct URL per game (?game=N): a tab opened for a specific game starts
  // that pending game (fresh draft, persisted series keeps Fearless memory)
  // or selects it if already started. The session intent is only consumed
  // once champions are ready, so it cannot be lost on the first render.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let intent: string | null = null;
    try {
      intent = window.sessionStorage.getItem(OPEN_GAME_INTENT_KEY);
    } catch {
      return;
    }
    const gameParam = new URLSearchParams(window.location.search).get('game');
    const paramIndex = gameParam !== null ? (series?.findIndex((candidate) => candidate.gameNumber === Number(gameParam)) ?? -1) : -1;
    const intentIndex = intent !== null ? Number(intent) : -1;
    // The opener tab keeps its completed-game URL, so a mismatched intent
    // belongs to the new tab — clear it here instead of opening locally.
    const intentMatchesUrl = intentIndex >= 0 && (gameParam === null || series?.[intentIndex]?.gameNumber === Number(gameParam));
    const index = intentMatchesUrl ? intentIndex : paramIndex;
    if (index < 0 || championIds.length === 0 || !series?.[index]) return;
    if (intent !== null) {
      try { window.sessionStorage.removeItem(OPEN_GAME_INTENT_KEY); } catch { /* already consumed */ }
    }
    const target = series[index];
    if (target.status === 'pending') {
      store.openGame(index, championIds);
    } else if (store.activeGameIndex !== index) {
      store.chooseGame(index);
    }
    // Intent is consumed once ready; later runs only re-select the URL game.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [championIds.length, series]);

  // Keep the URL in sync with the active game so refresh/share/new-tab all
  // land on the same reset draft state for that game.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const activeNumber = series?.[activeGameIndex]?.gameNumber;
    if (!activeNumber) return;
    // Never clobber the target game's URL while a new-tab intent for a
    // different game is still unconsumed (champions not loaded yet).
    try {
      const intent = window.sessionStorage.getItem(OPEN_GAME_INTENT_KEY);
      if (intent !== null && series?.[Number(intent)]?.gameNumber !== activeNumber) return;
    } catch {
      return;
    }
    const url = new URL(window.location.href);
    if (url.searchParams.get('game') !== String(activeNumber)) {
      url.searchParams.set('game', String(activeNumber));
      window.history.replaceState(null, '', url);
    }
  }, [activeGameIndex, series]);

  const activeGame = series?.[activeGameIndex];
  const draftState = useMemo<DraftState>(() => {
    if (activeGame) return toDraftState(activeGame, coachingSide);
    const setup = new DraftStateService();
    setup.setUserSide(coachingSide);
    setup.setFirstSide(firstPickSide);
    return setup.getState();
  }, [activeGame, coachingSide, firstPickSide]);

  const order = useMemo(
    () => fearlessDraftRules.getDraftOrder(draftState.gameNumber, draftState.firstSide),
    [draftState.gameNumber, draftState.firstSide],
  );
  const activeAction = draftState.phase === 'ban' || draftState.phase === 'pick'
    ? fearlessDraftRules.getCurrentAction(draftState.gameNumber, draftState.history.length, draftState.firstSide)
    : null;

  const availability = useMemo(() => {
    const service = new DraftStateService(draftState.gameNumber);
    service.setState(draftState);
    return service;
  }, [draftState]);

  return {
    ...store,
    series,
    activeGame,
    activeGameIndex,
    seriesLength,
    setSeriesLength: (length: SeriesLength) => store.setSeriesLength(length),
    firstPickSide,
    setFirstPickSide: (side: TeamSide) => store.setFirstPickSide(side),
    coachingSide,
    setCoachingSide: (side: TeamSide) => store.setCoachingSide(side),
    draftState,
    activeAction,
    order,
    start: store.start,
    applyAction: (type: 'pick' | 'ban', championId: number) => store.applyAction(type, championId, championIds),
    undo: store.undo,
    reset: store.reset,
    chooseGame: store.chooseGame,
    setGameFirstPickSide: store.setGameFirstPickSide,
    setGameTeamSides: store.setGameTeamSides,
    setGameRoleAssignment: store.setGameRoleAssignment,
    openGame: (index: number) => store.openGame(index, championIds),
    openGameInNewTab: store.openGameInNewTab,
    isChampionAvailable: (championId: number) => availability.isChampionAvailable(championId),
    isChampionBanned: (championId: number) => availability.isChampionBanned(championId),
    isChampionPicked: (championId: number) => availability.isChampionPicked(championId),
  };
}