import type { SelectedTeam, TeamSide } from '../types/Draft.ts';
import type { GridGame, GridSeries } from '../types/MatchData.ts';
import { getGridGameSides } from '../services/MatchDataPresentation.ts';
import { formatPatchLabel } from '../core/patchMeta.ts';
import type { TeamIdentity } from './TeamMark.tsx';

export interface MatchHubCoachContext {
  teams: Record<TeamSide, TeamIdentity>;
  gridTeamIds: Record<TeamSide, string>;
  lineups: Record<string, Array<{ playerId: string; name: string; role: string }>>;
  label: string;
}

export function buildMatchHubCoachContext(
  series: GridSeries,
  game: GridGame,
  selectedTeams: Record<TeamSide, SelectedTeam>,
): MatchHubCoachContext {
  const sides = getGridGameSides(game);
  const teams = {
    blue: {
      name: selectedTeams.blue.name || sides.blue.name,
      region: selectedTeams.blue.region || '',
    },
    red: {
      name: selectedTeams.red.name || sides.red.name,
      region: selectedTeams.red.region || '',
    },
  };
  const gridTeamIds = { blue: sides.blue.teamId, red: sides.red.teamId };
  const lineups = Object.fromEntries(([['blue', selectedTeams.blue], ['red', selectedTeams.red]] as const)
    .map(([side, team]) => [gridTeamIds[side], (team.players || []).map(({ playerId, name, role }) => ({ playerId, name, role }))]));
  const label = [
    series.event || series.stage,
    `${teams.blue.name} vs. ${teams.red.name}`,
    `GAME ${game.gameNumber}`,
    game.patch ? `PATCH ${formatPatchLabel(game.patch)}` : 'PATCH UNRECORDED',
  ].filter(Boolean).join(' · ');

  return { teams, gridTeamIds, lineups, label };
}