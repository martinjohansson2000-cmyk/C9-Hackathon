export const COACH_TABS = [
  { id: 'opponent', label: 'OPPONENT' },
  { id: 'patch-overview', label: 'PATCH OVERVIEW' },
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

/**
 * Edge-triggered draft-start detection: fires only on the
 * inactive → active transition, so the first new draft auto-activates the
 * Live tab while manual tab switches mid-draft are never overridden.
 */
export function shouldAutoActivateLiveTab(previousActive: boolean, nextActive: boolean): boolean {
  return !previousActive && nextActive;
}

export function getCoachTabGuidance(tab: CoachSection, readiness: CoachTabReadiness): CoachTabGuidance | null {
  if (tab === 'patch-overview') return null;

  if (!readiness.hasTeams) {
    if (tab === 'opponent') {
      return { title: 'Select both teams', message: 'Choose Blue Side and Red Side in setup to load opponent scouting.' };
    }
    if (tab === 'approach') {
      return { title: 'Select both teams', message: 'Choose Blue Side and Red Side so the approach can compare each team’s recorded draft history.' };
    }
    if (tab === 'live') {
      return { title: 'Choose a matchup', message: 'Select both teams and start the draft to activate live recommendations from the opening ban.' };
    }
    return { title: 'Choose a matchup', message: 'Select both teams, then complete a draft game to unlock its review.' };
  }

  if (tab === 'opponent' || tab === 'approach') return null;

  if (tab === 'live') {
    if (readiness.gameStatus !== 'drafting') {
      const message = readiness.gameStatus === 'complete'
        ? 'This game is complete. Select a drafting game to view live analysis.'
        : 'Start a draft game to activate live recommendations from the opening ban.';
      return { title: 'Live analysis is not ready', message };
    }
    // Turn 0 (B1 opening ban) is live immediately: no action needs to be
    // recorded first for the Live tab to render recommendations.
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