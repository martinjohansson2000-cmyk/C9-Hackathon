import type { GridTeam, SelectedTeam, TeamSide } from '../types/Draft.ts';
import type { GridDraftLineup, GridGame, GridSeries } from '../types/MatchData.ts';
import { DRAFT_ROLES, normalizeDraftRole } from '../core/draftCore.ts';

export function getMatchDataHubView(loading: boolean, seriesCount: number): 'loading' | 'empty' | 'populated' {
  if (loading) return 'loading';
  return seriesCount > 0 ? 'populated' : 'empty';
}

export function getGridGameSides(game: GridGame) {
  return game.team1Side === 'blue'
    ? { blue: { teamId: game.team1Id, name: game.team1Name }, red: { teamId: game.team2Id, name: game.team2Name } }
    : { blue: { teamId: game.team2Id, name: game.team2Name }, red: { teamId: game.team1Id, name: game.team1Name } };
}

export function groupGridGamesBySeries(games: GridGame[]): Map<string, GridGame[]> {
  const grouped = new Map<string, GridGame[]>();
  games.forEach((game) => grouped.set(game.seriesId, [...(grouped.get(game.seriesId) || []), game]));
  grouped.forEach((items) => items.sort((left, right) => left.gameNumber - right.gameNumber));
  return grouped;
}

export function filterGridSeries(series: GridSeries[], gamesBySeries: Map<string, GridGame[]>, query: string): GridSeries[] {
  const normalized = query.trim().toLowerCase();
  return series
    .filter((item) => {
      if (!normalized) return true;
      const itemGames = gamesBySeries.get(item.seriesId) || [];
      return `${item.teams} ${item.event} ${item.stage} ${itemGames.map((game) => `${game.patch} ${game.startedAt} ${game.team1Name} ${game.team2Name} ${game.gameNumber}`).join(' ')}`
        .toLowerCase().includes(normalized);
    })
    .sort((left, right) => right.scheduledStart.localeCompare(left.scheduledStart));
}

export function getPlayerRoleSlots(team: SelectedTeam | null) {
  return Array.from({ length: DRAFT_ROLES.length }, (_, index) => team?.players?.[index]?.role || 'Unassigned');
}

export function createSelectedTeam(
  game: GridGame,
  lineup: GridDraftLineup,
  side: TeamSide,
  metadata?: GridTeam,
): SelectedTeam {
  const isTeam1 = game.team1Side === side;
  const teamId = isTeam1 ? game.team1Id : game.team2Id;
  const gameName = isTeam1 ? game.team1Name : game.team2Name;
  const name = gameName.trim() || metadata?.name;
  const rows = lineup[side];
  const hasCompleteRoster = rows.length === DRAFT_ROLES.length
    && rows.every((pick) => pick.playerId && pick.playerName && pick.role && normalizeDraftRole(pick.role));
  return {
    teamId,
    ...(name ? { name } : {}),
    region: metadata?.region,
    logoUrl: metadata?.logoUrl,
    lastSeen: metadata?.lastSeen,
    players: hasCompleteRoster
      ? rows.map((pick) => ({ playerId: pick.playerId, name: pick.playerName, role: normalizeDraftRole(pick.role) || pick.role }))
      : [],
  };
}