import type { CompletedSeriesGame, GameNumber } from '../types/Draft.ts';
import { fearlessDraftRules } from './FearlessDraftRules.ts';

export function getSeriesMatchupId(
  blueTeam: { teamId: string } | null,
  redTeam: { teamId: string } | null,
) {
  if (!blueTeam || !redTeam) return null;
  return [blueTeam.teamId, redTeam.teamId].sort().join('::');
}

export function recordCompletedSeriesGame(
  games: CompletedSeriesGame[],
  matchupId: string,
  gameNumber: GameNumber,
  picks: number[],
  sidePicks?: { blue: number[]; red: number[] },
  teamNames?: { blue: string; red: string },
): CompletedSeriesGame[] {
  const updated = games.filter((game) => game.matchupId !== matchupId || game.gameNumber !== gameNumber);
  updated.push({
    matchupId,
    gameNumber,
    picks: [...picks],
    ...(sidePicks ? { sidePicks: { blue: [...sidePicks.blue], red: [...sidePicks.red] } } : {}),
    ...(teamNames ? { teamNames: { ...teamNames } } : {}),
  });
  return updated;
}

export function getSeriesFearlessPool(
  games: CompletedSeriesGame[],
  matchupId: string | null,
  gameNumber: GameNumber,
  championIds: number[],
) {
  if (!matchupId) return null;
  const previousPicks = games
    .filter((game) => game.matchupId === matchupId && game.gameNumber < gameNumber)
    .map((game) => game.picks);
  return previousPicks.length
    ? fearlessDraftRules.getAvailableChampions(gameNumber, previousPicks, championIds)
    : null;
}