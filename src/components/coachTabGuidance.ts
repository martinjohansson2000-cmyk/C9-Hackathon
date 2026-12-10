export const COACH_TABS = [
  { id: 'opponent', label: 'OPPONENT' },
  { id: 'approach', label: 'DRAFT APPROACH' },
  { id: 'live', label: 'LIVE DRAFT' },
  { id: 'review', label: 'REVIEW' },
] as const;

export type CoachSection = (typeof COACH_TABS)[number]['id'];

export interface CoachTabReadiness {
  hasTeams: boolean;
  gameStatus: 'pending' | 'drafting' | 'complete' | null;
  actionCount: number;
}

export interface CoachTabGuidance {
  title: string;
  message: string;
}

export function getCoachTabGuidance(tab: CoachSection, readiness: CoachTabReadiness): CoachTabGuidance | null {
  if (!readiness.hasTeams) {
    if (tab === 'opponent') {
      return { title: 'Select both teams', message: 'Choose Blue Side and Red Side in setup to load opponent scouting.' };
    }
    if (tab === 'approach') {
      return { title: 'Select both teams', message: 'Choose Blue Side and Red Side so the approach can compare each team’s recorded draft history.' };
    }
    if (tab === 'live') {
      return { title: 'Choose a matchup', message: 'Select both teams, start the draft, and lock in its first action to unlock live recommendations.' };
    }
    return { title: 'Choose a matchup', message: 'Select both teams, then complete a draft game to unlock its review.' };
  }

  if (tab === 'opponent' || tab === 'approach') return null;

  if (tab === 'live') {
    if (readiness.gameStatus !== 'drafting') {
      const message = readiness.gameStatus === 'complete'
        ? 'This game is complete. Select a drafting game to view live analysis.'
        : 'Start a draft game, then lock in its opening pick or ban to unlock live recommendations.';
      return { title: 'Live analysis is not ready', message };
    }
    if (readiness.actionCount === 0) {
      return { title: 'Live analysis is not ready', message: 'Lock in the opening pick or ban to unlock live recommendations.' };
    }
    return null;
  }

  if (readiness.gameStatus === 'complete') return null;
  return {
    title: 'Review is not ready',
    message: readiness.gameStatus === 'drafting'
      ? 'Complete this game to unlock its recorded-action review.'
      : 'Start and complete a draft game to unlock its recorded-action review.',
  };
}