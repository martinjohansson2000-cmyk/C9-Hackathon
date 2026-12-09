import type { DraftAction, DraftPhase, DraftSlotSwap, DraftState, GameNumber, TeamSide } from '../types/Draft.ts';
import { fearlessDraftRules } from './FearlessDraftRules.ts';
import { applyDraftTurnAction } from '../core/draftCore.ts';

function createInitialState(gameNumber: GameNumber = 1): DraftState {
  return {
    gameNumber,
    phase: 'setup',
    side: 'blue',
    userSide: 'blue',
    firstSide: 'blue',
    bans: { blue: [], red: [] },
    picks: {
      blue: [],
      red: [],
    },
    fearlessPool: null,
    history: [],
    redoStack: [],
    slotHistory: [],
    slotRedoStack: [],
    currentBanIndex: 0,
    currentPickIndex: 0,
  };
}

function cloneDraftState(state: DraftState): DraftState {
  return {
    ...state,
    firstSide: state.firstSide || 'blue',
    bans: { blue: [...state.bans.blue], red: [...state.bans.red] },
    picks: {
      blue: state.picks.blue.map((pick) => ({ ...pick })),
      red: state.picks.red.map((pick) => ({ ...pick })),
    },
    fearlessPool: state.fearlessPool ? [...state.fearlessPool] : null,
    history: state.history.map((action) => ({ ...action })),
    redoStack: state.redoStack.map((action) => ({ ...action })),
    slotHistory: (state.slotHistory || []).map((swap) => ({ ...swap })),
    slotRedoStack: (state.slotRedoStack || []).map((swap) => ({ ...swap })),
  };
}

export class DraftStateService {
  private state: DraftState;

  constructor(initialGameNumber?: GameNumber) {
    this.state = createInitialState(initialGameNumber);
  }

  getState(): DraftState {
    return cloneDraftState(this.state);
  }

  setState(state: DraftState) {
    this.state = cloneDraftState(state);
  }

  setGameNumber(gameNumber: GameNumber) {
    const { userSide, firstSide, fearlessPool } = this.state;
    this.state = createInitialState(gameNumber);
    this.state.userSide = userSide;
    this.state.firstSide = firstSide;
    this.state.fearlessPool = fearlessPool;
  }

  startDraft(): boolean {
    if (this.state.phase !== 'setup') return false;
    const gameNumber = this.state.gameNumber;
    const userSide = this.state.userSide;
    const firstSide = this.state.firstSide;
    const fearlessPool = this.state.fearlessPool;
    this.state = createInitialState(gameNumber);
    this.state.phase = 'ban';
    this.state.userSide = userSide;
    this.state.firstSide = firstSide;
    this.state.fearlessPool = fearlessPool;
    this.state.side = fearlessDraftRules.getCurrentAction(gameNumber, 0, firstSide)?.side || userSide;
    return true;
  }

  setUserSide(side: TeamSide) {
    this.state.userSide = side;
  }

  setFirstSide(side: TeamSide) {
    if (this.state.phase !== 'setup') return;
    this.state.firstSide = side;
  }

  setFearlessPool(pool: number[] | null) {
    this.state.fearlessPool = pool;
  }

  banChampion(championId: number): boolean {
    if (this.state.phase !== 'ban') return false;
    if (!Number.isInteger(championId) || championId <= 0) return false;

    const currentTurn = fearlessDraftRules.getCurrentAction(this.state.gameNumber, this.state.history.length, this.state.firstSide);
    if (currentTurn?.type !== 'ban' || currentTurn.side !== this.state.side) return false;

    const transition = this.applyCoreTransition({ type: 'ban', side: currentTurn.side, championId });
    if (!transition.ok) return false;

    const action: DraftAction = {
      type: 'ban',
      side: currentTurn.side,
      championId,
      timestamp: Date.now(),
    };

    this.state.bans = transition.state.bans;
    this.state.history = [...this.state.history, action];
    this.state.redoStack = [];
    this.updateProgress();
    return true;
  }

  pickChampion(championId: number): boolean {
    if (this.state.phase !== 'pick') return false;
    if (!Number.isInteger(championId) || championId <= 0) return false;

    const currentTurn = fearlessDraftRules.getCurrentAction(this.state.gameNumber, this.state.history.length, this.state.firstSide);
    if (currentTurn?.type !== 'pick' || currentTurn.side !== this.state.side) return false;

    const transition = this.applyCoreTransition({ type: 'pick', side: currentTurn.side, championId });
    if (!transition.ok) return false;

    const slot = this.state.picks[currentTurn.side].length;
    const action: DraftAction = {
      type: 'pick',
      side: currentTurn.side,
      championId,
      slot,
      timestamp: Date.now(),
    };

    const oldPicks = this.state.picks[currentTurn.side];
    this.state.picks[currentTurn.side] = transition.state.picks[currentTurn.side].map((id, index) => {
      const existing = oldPicks.find((pick) => pick.championId === id);
      return existing || { order: this.state.currentPickIndex, championId: id, slot: index };
    });
    this.state.history = [...this.state.history, action];
    this.state.redoStack = [];
    this.updateProgress();
    return true;
  }

  swapPickSlots(side: TeamSide, firstSlot: number, secondSlot: number): boolean {
    if (this.state.phase !== 'complete'
      || !Number.isInteger(firstSlot)
      || !Number.isInteger(secondSlot)
      || firstSlot === secondSlot
      || firstSlot < 0
      || secondSlot < 0) return false;
    const picks = this.state.picks[side];
    if (!picks.some((pick) => pick.slot === firstSlot) || !picks.some((pick) => pick.slot === secondSlot)) return false;

    this.applySlotSwap({ side, firstSlot, secondSlot });
    this.state.slotHistory = [...this.state.slotHistory, { side, firstSlot, secondSlot }];
    this.state.slotRedoStack = [];
    return true;
  }

  undo(): boolean {
    if (this.state.phase === 'complete' && this.state.slotHistory.length > 0) {
      const swap = this.state.slotHistory[this.state.slotHistory.length - 1];
      this.applySlotSwap(swap);
      this.state.slotHistory = this.state.slotHistory.slice(0, -1);
      this.state.slotRedoStack = [...this.state.slotRedoStack, swap];
      return true;
    }
    if (this.state.history.length === 0) return false;

    const lastAction = this.state.history[this.state.history.length - 1];
    this.state.history = this.state.history.slice(0, -1);
    this.state.redoStack = [...this.state.redoStack, lastAction];

    if (lastAction.type === 'ban') {
      this.state.bans[lastAction.side] = this.state.bans[lastAction.side].filter((id) => id !== lastAction.championId);
    } else if (lastAction.type === 'pick') {
      const side = lastAction.side;
      this.state.picks[side] = this.state.picks[side].filter(
        (p) => p.championId !== lastAction.championId
      );
    }
    this.updateProgress();
    return true;
  }

  redo(): boolean {
    if (this.state.phase === 'complete' && this.state.slotRedoStack.length > 0) {
      const swap = this.state.slotRedoStack[this.state.slotRedoStack.length - 1];
      this.applySlotSwap(swap);
      this.state.slotRedoStack = this.state.slotRedoStack.slice(0, -1);
      this.state.slotHistory = [...this.state.slotHistory, swap];
      return true;
    }
    if (this.state.redoStack.length === 0) return false;

    const action = this.state.redoStack[this.state.redoStack.length - 1];
    this.state.redoStack = this.state.redoStack.slice(0, -1);

    const transition = this.applyCoreTransition(action);
    if (!transition.ok) {
      this.state.redoStack = [...this.state.redoStack, action];
      return false;
    }

    this.state.bans = transition.state.bans;
    this.state.picks[action.side] = transition.state.picks[action.side].map((id, index) => {
      const existing = this.state.picks[action.side].find((pick) => pick.championId === id);
      return existing || { order: this.state.currentPickIndex, championId: id, slot: index };
    });
    this.state.history = [...this.state.history, action];
    this.updateProgress();
    return true;
  }

  reset() {
    const { gameNumber, userSide, firstSide, fearlessPool } = this.state;
    this.state = createInitialState(gameNumber);
    this.state.userSide = userSide;
    this.state.firstSide = firstSide;
    this.state.side = userSide;
    this.state.fearlessPool = fearlessPool ? [...fearlessPool] : null;
  }

  isChampionAvailable(championId: number): boolean {
    if (!Number.isInteger(championId) || championId <= 0) return false;
    if (this.state.fearlessPool !== null && !this.state.fearlessPool.includes(championId)) {
      return false;
    }
    if (this.state.bans.blue.includes(championId)) return false;
    if (this.state.bans.red.includes(championId)) return false;
    if (this.state.picks.blue.some((p) => p.championId === championId)) return false;
    if (this.state.picks.red.some((p) => p.championId === championId)) return false;
    return true;
  }

  isChampionBanned(championId: number): boolean {
    return this.state.bans.blue.includes(championId) || this.state.bans.red.includes(championId);
  }

  isChampionPicked(championId: number): boolean {
    return (
      this.state.picks.blue.some((p) => p.championId === championId) ||
      this.state.picks.red.some((p) => p.championId === championId)
    );
  }

  private applySlotSwap({ side, firstSlot, secondSlot }: DraftSlotSwap) {
    this.state.picks[side] = this.state.picks[side].map((pick) => {
      if (pick.slot === firstSlot) return { ...pick, slot: secondSlot };
      if (pick.slot === secondSlot) return { ...pick, slot: firstSlot };
      return pick;
    });
  }

  private applyCoreTransition(action: Pick<DraftAction, 'type' | 'side' | 'championId'>) {
    return applyDraftTurnAction({
      stepIndex: this.state.history.length,
      firstSide: this.state.firstSide,
      picks: {
        blue: this.state.picks.blue.map(({ championId }) => championId),
        red: this.state.picks.red.map(({ championId }) => championId),
      },
      bans: { blue: [...this.state.bans.blue], red: [...this.state.bans.red] },
      fearlessPool: this.state.fearlessPool,
    }, action);
  }

  private updateProgress() {
    this.state.currentBanIndex = this.state.history.filter((action) => action.type === 'ban').length;
    this.state.currentPickIndex = this.state.history.filter((action) => action.type === 'pick').length;
    if (this.state.phase === 'setup') return;

    const currentTurn = fearlessDraftRules.getCurrentAction(this.state.gameNumber, this.state.history.length, this.state.firstSide);
    if (currentTurn) {
      this.state.phase = currentTurn.type;
      this.state.side = currentTurn.side;
      return;
    }
    this.state.phase = 'complete';
    this.state.side = this.state.userSide;
  }
}
