import type { DraftInsights } from '../services/DraftAnalysis.ts';
import type { TeamSide } from '../types/Draft.ts';

export type RoleSlotStatus = 'settled' | 'open' | 'flex' | 'unknown';

function countLabel(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function getRoleSlotPresentation(role: string, openShare: number) {
  if (!Number.isFinite(openShare)) {
    return {
      status: 'unknown' as RoleSlotStatus,
      label: 'UNKNOWN',
      description: `${role} open-role share is unavailable. No lane assignment is inferred.`,
    };
  }

  const share = Math.max(0, Math.min(1, openShare));
  const percent = Math.round(share * 100);
  if (share <= 1e-9) {
    return {
      status: 'settled' as RoleSlotStatus,
      label: 'SETTLED',
      description: `${role} is occupied in every equally weighted maximum-coverage assignment; this does not bind a champion to a player.`,
    };
  }
  if (share >= 1 - 1e-9) {
    return {
      status: 'open' as RoleSlotStatus,
      label: 'OPEN',
      description: `${role} remains open in every equally weighted maximum-coverage assignment.`,
    };
  }
  return {
    status: 'flex' as RoleSlotStatus,
    label: `FLEX ${percent}%`,
    description: `${role} remains open in ${percent}% of equally weighted maximum-coverage assignments; this is not a calibrated lane probability.`,
  };
}

export function getRecommendationOptionLabel(
  rank: number,
  actionType: 'pick' | 'ban',
  preservesIntent: boolean,
  flexibleRoleCount: number,
): string {
  if (rank === 0) return actionType === 'ban' ? 'TOP-WEIGHTED BAN' : 'TOP-WEIGHTED PICK';
  if (actionType === 'ban') return 'ALTERNATIVE BAN TARGET';
  if (preservesIntent) return 'ROLE + STYLE OPTION';
  if (flexibleRoleCount > 1) return 'FLEX-ROLE TRADE-OFF';
  return 'ROLE / STYLE TRADE-OFF';
}

export function getLookaheadLabel(actionCount: number): string {
  const count = Number.isFinite(actionCount) ? Math.max(0, Math.floor(actionCount)) : 0;
  const actionWord = count === 1 ? 'ACTION' : 'ACTIONS';
  return `BOUNDED SCENARIO · NEXT ${count} LEGAL ${actionWord} · NOT A FORECAST`;
}

export function formatArchivePickCoverage(insights: DraftInsights | null): string {
  if (!insights) return 'UNAVAILABLE';
  const observations = typeof insights.observations === 'number'
    ? `${insights.observations} recorded picks`
    : 'pick count unavailable';
  const weighted = typeof insights.weightedObservations === 'number'
    ? `${insights.weightedObservations.toFixed(1)} recency-weighted`
    : 'recency-weighted count unavailable';
  const patches = Object.keys(insights.patchGames || {}).length;
  return [countLabel(insights.games, 'game'), observations, weighted, countLabel(patches, 'patch')].join(' · ');
}

export function formatCurrentPatchCoverage(insights: DraftInsights | null): string {
  if (!insights?.currentPatch || !insights.currentPatchPickCounts) return 'UNAVAILABLE · NO PATCH COUNTS';
  const picks = Object.values(insights.currentPatchPickCounts).reduce((total, count) => total + count, 0);
  const observations = typeof insights.currentPatchObservations === 'number'
    ? countLabel(insights.currentPatchObservations, 'observation')
    : 'observation count unavailable';
  return `${insights.currentPatch} · ${picks} recorded picks · ${observations}`;
}

const BAN_SIGNAL_LABELS: Record<string, string> = {
  'opponent-player-pool': 'opponent-player pick history',
  'opponent-role-eligibility-proxy': 'opponent role-eligibility proxy',
  'patch-ban-history': 'patch ban history',
  'coached-team-ban-history': 'coached-team ban history',
  'fearless-draft-context': 'Fearless restrictions',
};

export function formatBanEvidence(signals: string[]): { summary: string; boundary: string } {
  const labels = [...new Set(signals.map((signal) => BAN_SIGNAL_LABELS[signal] || 'another recorded signal'))];
  return {
    summary: labels.length
      ? `I can see these recorded signals: ${labels.join(' · ')}.`
      : 'I have no matched recorded ban signal for this target.',
    boundary: 'I cannot observe a coach-stated motive or verify counter-removal intent from these records.',
  };
}

export function getMatchHubDataBoundary(): string {
  return 'I can inspect recorded GRID roster assignments here. This view has no chronological pick/ban log or replay event/inventory stream, so I cannot verify draft order or telemetry completeness.';
}

export function scenarioSideLabel(actionSide: TeamSide, coachingSide: TeamSide): string {
  return actionSide === coachingSide ? 'OUR SIDE' : 'OPPONENT';
}