import type { BanOrderEntry, GameNumber, PickOrderEntry, TeamSide } from '../types/Draft.ts';
import { getDraftSequence, requireChampionCatalogIds } from '../core/draftCore.ts';

export interface DraftTurn {
  type: 'ban' | 'pick';
  side: TeamSide;
  first: boolean;
}

export class FearlessDraftRules {
  getAvailableChampions(gameNumber: number, previousPicks: number[][], championIds: number[]): number[] {
    const allIds = requireChampionCatalogIds(championIds);
    if (gameNumber <= 1) {
      return allIds;
    }

    const excluded = new Set<number>();

    for (const gamePicks of previousPicks) {
      for (const pick of gamePicks) {
        excluded.add(pick);
      }
    }

    return allIds.filter((id) => !excluded.has(id));
  }

  getBanOrder(gameNumber: number, firstSide: TeamSide = 'blue'): BanOrderEntry[] {
    void gameNumber;
    const otherSide: TeamSide = firstSide === 'blue' ? 'red' : 'blue';
    const side = (blueSide: string): TeamSide => blueSide === 'blue' ? firstSide : otherSide;
    return [
      { side: 'blue', count: 1 },
      { side: 'red', count: 1 },
      { side: 'blue', count: 1 },
      { side: 'red', count: 1 },
      { side: 'blue', count: 1 },
      { side: 'red', count: 1 },
      { side: 'red', count: 1 },
      { side: 'blue', count: 1 },
      { side: 'red', count: 1 },
      { side: 'blue', count: 1 },
    ].map(({ side: oldSide, count }) => ({ side: side(oldSide), count }));
  }

  getPickOrder(gameNumber: number, firstSide: TeamSide = 'blue'): PickOrderEntry[] {
    void gameNumber;
    const otherSide: TeamSide = firstSide === 'blue' ? 'red' : 'blue';
    const side = (blueSide: string): TeamSide => blueSide === 'blue' ? firstSide : otherSide;
    return [
      { side: 'blue', count: 1 },
      { side: 'red', count: 2 },
      { side: 'blue', count: 2 },
      { side: 'red', count: 1 },
      { side: 'red', count: 1 },
      { side: 'blue', count: 2 },
      { side: 'red', count: 1 },
    ].map(({ side: oldSide, count }) => ({ side: side(oldSide), count }));
  }

  getDraftOrder(gameNumber: number, firstSide: TeamSide = 'blue'): DraftTurn[] {
    void gameNumber;
    return getDraftSequence(firstSide).map(({ type, side, first }) => ({ type, side, first }));
  }

  getCurrentAction(gameNumber: number, actionIndex: number, firstSide: TeamSide = 'blue'): DraftTurn | null {
    return this.getDraftOrder(gameNumber, firstSide)[actionIndex] || null;
  }

  getTotalBans(gameNumber: number): number {
    const order = this.getBanOrder(gameNumber);
    return order.reduce((sum, entry) => sum + entry.count, 0);
  }

  getTotalPicks(gameNumber: number): number {
    const order = this.getPickOrder(gameNumber);
    return order.reduce((sum, entry) => sum + entry.count, 0);
  }

  getCurrentBanSide(gameNumber: number, banIndex: number, firstSide: TeamSide = 'blue'): TeamSide {
    const order = this.getBanOrder(gameNumber, firstSide);
    let accumulated = 0;
    for (const entry of order) {
      if (banIndex < accumulated + entry.count) {
        return entry.side;
      }
      accumulated += entry.count;
    }
    return 'blue';
  }

  getCurrentPickSide(gameNumber: number, pickIndex: number, firstSide: TeamSide = 'blue'): TeamSide {
    const order = this.getPickOrder(gameNumber, firstSide);
    let accumulated = 0;
    for (const entry of order) {
      if (pickIndex < accumulated + entry.count) {
        return entry.side;
      }
      accumulated += entry.count;
    }
    return 'blue';
  }
}

export const fearlessDraftRules = new FearlessDraftRules();
