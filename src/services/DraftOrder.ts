import type { GameNumber } from '../types/Draft.ts';

export const SUPPORTED_GAME_NUMBERS = [1, 2, 3, 4, 5] as const satisfies readonly GameNumber[];

export function isSupportedGameNumber(value: number): value is GameNumber {
  return Number.isInteger(value) && SUPPORTED_GAME_NUMBERS.includes(value as GameNumber);
}

export {
  DRAFT_PRIORITY,
  getDraftSequence,
  validateDraftActionSequence,
} from '../core/draftCore.ts';
export type {
  DraftActionValidationError,
  DraftActionValidationInput,
  DraftCoreActionType as DraftActionType,
  DraftTurn,
  DraftTurnDefinition,
} from '../core/draftCore.ts';