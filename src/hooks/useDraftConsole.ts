import { useMemo } from 'react';
import type { DraftState, SeriesGameState, SeriesLength, TeamSide } from '../types/Draft.ts';
import { DraftStateService } from '../services/DraftStateService.ts';
import { fearlessDraftRules } from '../services/FearlessDraftRules.ts';
import { toDraftState } from '../services/DraftSeriesState.ts';
import { useDraftStore } from '../store/useDraftStore.ts';

export function useDraftConsole(championIds: number[]) {
  const store = useDraftStore();
  const { series, activeGameIndex, seriesLength, firstPickSide, coachingSide } = store;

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
    isChampionAvailable: (championId: number) => availability.isChampionAvailable(championId),
    isChampionBanned: (championId: number) => availability.isChampionBanned(championId),
    isChampionPicked: (championId: number) => availability.isChampionPicked(championId),
  };
}