import type { Champion } from '../types/Champion.ts';
import type { TeamSide } from '../types/Draft.ts';
import type { DraftScenario, DraftScenarioAction } from './DraftScenarioPlanner.ts';
import { getDraftPolicyRoleState, getDraftSequence, scoreDraftPolicySnapshot } from '../core/draftCore.ts';
import type { DraftPolicySnapshot } from '../core/draftCore.ts';
import { getOpenPlans } from './DraftApproaches.ts';
import { effectiveSampleSize, estimatePlayerChampion, getPlayerSpecialty } from './DraftTacticalAnalysis.ts';
import type { DraftMacroChampionStateComparison, DraftMacroHandoff, DraftTacticalEvidence, DraftTacticalReview } from './DraftTacticalAnalysis.ts';

export type DraftKeyPointLabel = 'Observed' | 'Projected' | 'Coach judgment';

export interface DraftKeyPoint {
  id: string;
  headline: string;
  why: string;
  action: string;
  label: DraftKeyPointLabel;
  impact: number;
  quality: number;
  score: number;
  championId?: number;
}

export type DraftKeyPointCandidate = Omit<DraftKeyPoint, 'score'> & { score?: number };

export interface DraftKeyPointPlayer {
  id: string;
  name: string;
  role: string;
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const normalizeRole = (role: string) => ({ adc: 'bot', bottom: 'bot', middle: 'mid' }[role.toLowerCase()] || role.toLowerCase());

export function evidenceQuality(sampleSize: number, priorStrength: number) {
  if (!Number.isFinite(sampleSize) || !Number.isFinite(priorStrength) || sampleSize <= 0 || priorStrength <= 0) return 0;
  return sampleSize / (sampleSize + priorStrength);
}

function makePoint(candidate: Omit<DraftKeyPointCandidate, 'score'>): DraftKeyPointCandidate {
  return { ...candidate, impact: clamp(candidate.impact), quality: clamp(candidate.quality) };
}

export function rankKeyPoints(points: DraftKeyPointCandidate[], limit = 3): DraftKeyPoint[] {
  const sorted = points
    .map((point) => ({
      ...point,
      impact: clamp(point.impact),
      quality: clamp(point.quality),
      score: Number((clamp(point.impact) * clamp(point.quality)).toFixed(3)),
    }))
    .filter((point) => point.score >= 0.08)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const selected: DraftKeyPoint[] = [];
  const seenChampions = new Set<number>();
  for (const point of sorted) {
    if (point.championId !== undefined && seenChampions.has(point.championId)) continue;
    selected.push(point);
    if (point.championId !== undefined) seenChampions.add(point.championId);
    if (selected.length >= Math.max(0, limit)) break;
  }
  return selected;
}

export interface OpponentPrepInput {
  snapshot?: DraftPolicySnapshot | null;
  champions: Champion[];
  firstSide: TeamSide;
  enemySide: TeamSide;
  enemyTeamId?: string;
  ownTeamId?: string;
  enemyName?: string;
  gameNumber: number;
  unavailable: number[];
  picks: Record<TeamSide, number[]>;
  rosters: Record<TeamSide, string[]>;
}

export function findOpponentPrep(input: OpponentPrepInput): DraftKeyPointCandidate[] {
  const { snapshot, enemyTeamId, ownTeamId } = input;
  if (!snapshot || !enemyTeamId || snapshot.schemaVersion !== 1) return [];
  const firstEnemyPick = getDraftSequence(input.firstSide).find(({ type, side }) => type === 'pick' && side === input.enemySide);
  if (!firstEnemyPick) return [];

  const teamBySide: Record<TeamSide, string> = {
    blue: input.firstSide === input.enemySide ? enemyTeamId : ownTeamId || '',
    red: input.firstSide === input.enemySide ? ownTeamId || '' : enemyTeamId,
  };
  const catalog = Object.fromEntries(input.champions.map(({ id, roles }) => [id, { roles }]));
  const openRoleSlots: Record<string, string[]> = {};
  const flexCount: Record<string, number> = {};
  const rosters: Record<string, string[]> = {};
  (['blue', 'red'] as const).forEach((side) => {
    const teamId = teamBySide[side];
    if (!teamId) return;
    const roleState = getDraftPolicyRoleState(input.picks[side], catalog);
    openRoleSlots[teamId] = roleState.open;
    flexCount[teamId] = roleState.flex;
    rosters[teamId] = input.rosters[side];
  });
  const row = {
    action_type: 'pick' as const,
    step_index: firstEnemyPick.index,
    game_number: input.gameNumber,
    patch: snapshot.latestPatch,
    date: new Date().toISOString(),
    acting_team_id: enemyTeamId,
    opposing_team_id: ownTeamId || '',
    side: input.enemySide,
    first_pick: firstEnemyPick.first,
    unavailable_champs: input.unavailable,
    picks: {
      [teamBySide.blue]: input.picks.blue,
      [teamBySide.red]: input.picks.red,
    },
    open_role_slots: openRoleSlots,
    flex_count: flexCount,
    rosters,
  };
  const teamRank = scoreDraftPolicySnapshot(row, snapshot).sort((a, b) => b.p - a.p || a.champion - b.champion);
  const leagueByChampion = new Map(scoreDraftPolicySnapshot(row, snapshot, true).map(({ champion, p }) => [champion, p]));
  const queryDay = Math.floor(Date.now() / 86400000);
  const decay = 2 ** (-Math.max(0, queryDay - snapshot.cutoffDay - 1) / 60);
  const count = (snapshot.counts[`teamtotal:${enemyTeamId}:pick`] || 0) * decay;
  const quality = evidenceQuality(count, 24);
  const championById = new Map(input.champions.map((champion) => [champion.id, champion]));
  const points: DraftKeyPointCandidate[] = [];

  teamRank.forEach(({ champion: championId, p: teamShare }) => {
    const champion = championById.get(championId);
    const leagueShare = leagueByChampion.get(championId) || 0;
    const delta = teamShare - leagueShare;
    const ratio = teamShare / Math.max(leagueShare, 0.01);
    if (!champion || delta < 0.06 || ratio < 1.5) return;
    points.push(makePoint({
      id: `prep-${championId}`,
      championId,
      headline: `${champion.name} stands out in ${input.enemyName || 'their'} opening prep`,
      why: `The historical policy ranks this pick at ${Math.round(teamShare * 100)}% for this team and turn versus ${Math.round(leagueShare * 100)}% for the league baseline. These are uncalibrated next-action shares, and GRID does not confirm historical legal availability.`,
      action: `Keep ${champion.name} in the ban discussion only if denying it supports our planned draft; the signal is not a win-rate advantage by itself.`,
      label: 'Projected',
      impact: Math.min(0.9, delta * 2.2),
      quality,
    }));
  });
  return points;
}

export interface PlayerOutlierInput {
  evidence?: DraftTacticalEvidence;
  players: DraftKeyPointPlayer[];
  champions: Champion[];
  unavailable: number[];
  side: TeamSide;
  userSide: TeamSide;
}

export function findPlayerOutliers(input: PlayerOutlierInput): DraftKeyPointCandidate[] {
  const unavailable = new Set(input.unavailable);
  const points: DraftKeyPointCandidate[] = [];
  input.players.forEach((player) => {
    const role = normalizeRole(player.role);
    if (!role || role === 'unassigned') return;
    const roleChampionIds = input.champions
      .filter((roleChampion) => roleChampion.roles.some((championRole) => normalizeRole(championRole) === role))
      .map(({ id }) => id);
    input.champions.forEach((champion) => {
      if (unavailable.has(champion.id) || !champion.roles.some((championRole) => normalizeRole(championRole) === role)) return;
      const specialty = getPlayerSpecialty(player.id, champion.id, input.evidence, roleChampionIds);
      if (!specialty) return;
      const own = input.side === input.userSide;
      const championRate = Math.round(specialty.wins / specialty.games * 100);
      const baselineRate = specialty.baselineGames > 0
        ? Math.round(specialty.baselineWins / specialty.baselineGames * 100)
        : undefined;
      const uncertainty = Math.round(specialty.posteriorSd * 1280) / 10;
      const baselineObservation = baselineRate !== undefined
        ? `${specialty.baselineWins}/${specialty.baselineGames} (${baselineRate}%) on other role-compatible picks`
        : 'no other role-compatible results are available, so the baseline falls back to 50%';
      points.push(makePoint({
        id: `specialty-${input.side}-${player.id}-${champion.id}`,
        championId: champion.id,
        headline: own
          ? `${champion.name} is a standout option for ${player.name}`
          : `Respect ${player.name}'s ${champion.name}`,
        why: `${player.name}'s estimated record is ${Math.round(specialty.posteriorRate * 100)}% ± ${uncertainty} pp on ${champion.name}, versus a ${Math.round(specialty.priorRate * 100)}% ${role} baseline; the observed record is ${specialty.wins}/${specialty.games} wins (${championRate}%) against ${baselineObservation}. Estimates weight recent patches more heavily and describe player-associated team results, not champion-caused win odds.`,
        action: own
          ? `Preserve ${champion.name} for ${player.name} if it fits the composition and draft sequence.`
          : `Consider denying ${champion.name} only if it disrupts the opponent's plan; the record alone does not make it an automatic ban.`,
        label: 'Observed',
        impact: Math.min(0.95, specialty.adjustedAdvantage * 2.2),
        quality: evidenceQuality(specialty.nEff, 8) * evidenceQuality(specialty.baselineNEff, 12),
      }));
    });
  });
  return points;
}

export interface OpponentDependencyInput {
  evidence?: DraftTacticalEvidence;
  players: DraftKeyPointPlayer[];
  champions: Champion[];
  unavailable: number[];
}

function estimateUncertainty(sd: number) {
  return Math.round(sd * 1280) / 10;
}

export function findOpponentDependency(input: OpponentDependencyInput): DraftKeyPointCandidate[] {
  if (!input.evidence) return [];
  const unavailable = new Set(input.unavailable);
  const points: DraftKeyPointCandidate[] = [];
  input.players.forEach((player) => {
    const role = normalizeRole(player.role);
    const roleChampionIds = input.champions
      .filter((champion) => champion.roles.some((championRole) => normalizeRole(championRole) === role))
      .map(({ id }) => id);
    const estimates = input.champions
      .filter((champion) => !unavailable.has(champion.id) && champion.roles.some((championRole) => normalizeRole(championRole) === role))
      .flatMap((champion) => {
        const estimate = estimatePlayerChampion(player.id, champion.id, input.evidence, roleChampionIds);
        return estimate ? [{ champion, estimate }] : [];
      })
      .sort((a, b) => b.estimate.posterior - a.estimate.posterior);
    const best = estimates[0];
    if (!best) return;
    const next = estimates[1];
    const nextRate = next?.estimate.posterior ?? best.estimate.prior;
    const nextSd = next?.estimate.sd ?? best.estimate.priorSd;
    const gap = best.estimate.posterior - nextRate;
    const combinedSd = Math.sqrt(best.estimate.sd ** 2 + nextSd ** 2);
    if (gap < 0.06 || combinedSd === 0 || gap / combinedSd < 0.84) return;
    const nextName = next?.champion.name || `${player.role} baseline`;
    const bestRate = Math.round(best.estimate.posterior * 100);
    const fallbackRate = Math.round(nextRate * 100);
    const bestUncertainty = estimateUncertainty(best.estimate.sd);
    const nextUncertainty = estimateUncertainty(nextSd);
    const sampleSize = Math.min(best.estimate.nEff, next?.estimate.nEff ?? best.estimate.baselineNEff);
    points.push(makePoint({
      id: `dependency-${player.id}-${best.champion.id}`,
      championId: best.champion.id,
      headline: `${player.name}'s recorded ${role} pool centers on ${best.champion.name}`,
      why: `The player's estimated team-win record is ${bestRate}% ± ${bestUncertainty} pp on ${best.champion.name}, versus ${fallbackRate}% ± ${nextUncertainty} pp on ${nextName} (n_eff ${sampleSize.toFixed(1)} for the thinner side). This is a player-associated result, not a ban effect or a guaranteed matchup outcome.`,
      action: `Keep ${best.champion.name} in mind as a draft dependency; compare the remaining role options before spending a ban.`,
      label: 'Observed',
      impact: Math.min(0.9, 0.45 + gap * 1.8),
      quality: evidenceQuality(sampleSize, 8),
    }));
  });
  return points;
}

export interface FearlessSqueezeInput {
  evidence?: DraftTacticalEvidence;
  players: DraftKeyPointPlayer[];
  champions: Champion[];
  unavailable: number[];
  gameNumber: number;
}

export function findPoolSqueeze(input: Omit<FearlessSqueezeInput, 'gameNumber'>): DraftKeyPointCandidate[] {
  if (!input.evidence) return [];
  const unavailable = new Set(input.unavailable);
  const points: DraftKeyPointCandidate[] = [];
  input.players.forEach((player) => {
    const role = normalizeRole(player.role);
    if (!role || role === 'unassigned') return;
    const rolePool = input.champions.flatMap((champion) => {
      if (!champion.roles.some((championRole) => normalizeRole(championRole) === role)) return [];
      const sample = input.evidence?.playerChampions[`${player.id}:${champion.id}`];
      const nEff = effectiveSampleSize(sample);
      return nEff > 0 ? [{ champion, nEff, depth: nEff / (nEff + 4) }] : [];
    }).sort((a, b) => b.depth - a.depth || a.champion.name.localeCompare(b.champion.name));
    if (!rolePool.length) return;
    const remaining = rolePool.filter(({ champion }) => !unavailable.has(champion.id));
    const bestBefore = rolePool[0];
    const bestRemaining = remaining[0];
    const secondRemaining = remaining[1];
    const pinch = bestRemaining && secondRemaining ? bestRemaining.depth - secondRemaining.depth : 0;
    const lockoutLoss = bestBefore.depth - (bestRemaining?.depth || 0);
    const practicedRemain = remaining.filter(({ nEff }) => nEff >= 3).length;
    const pinchPoint = pinch >= 0.2;
    const lockoutPinch = lockoutLoss >= 0.08 && practicedRemain <= 2;
    if (!pinchPoint && !lockoutPinch) return;

    const availableOptions = remaining.slice(0, 3).map(({ champion }) => champion.name);
    const remainingDescription = availableOptions.length
      ? `${practicedRemain} practiced options remain; the strongest recorded available picks are ${availableOptions.join(', ')}.`
      : 'No recorded role-compatible options remain available.';
    const difference = pinchPoint ? pinch : lockoutLoss;
    const sampleSize = (bestRemaining?.nEff || bestBefore.nEff) + (secondRemaining?.nEff || 0);
    points.push(makePoint({
      id: `pool-squeeze-${player.id}`,
      headline: pinchPoint
        ? `${player.name}'s remaining ${role} pool has a clear comfort gap`
        : `${player.name}'s strongest recorded ${role} option is unavailable`,
      why: `The comparison uses the player's role-specific history with recent and patch evidence weighted more heavily. ${remainingDescription} The gap describes pool depth, not which champion is stronger or a prediction of the next pick.`,
      action: `Check whether a ban or pick should exploit this pool pinch; if the opponent can shift roles or use an unrecorded pick, treat the signal as incomplete.`,
      label: 'Observed',
      impact: Math.min(0.95, 0.35 + difference * 2.2 + (practicedRemain <= 1 ? 0.12 : 0)),
      quality: evidenceQuality(sampleSize, 8) * evidenceQuality(bestBefore.nEff, 4),
    }));
  });
  return points;
}

export function findFearlessSqueeze(input: FearlessSqueezeInput): DraftKeyPointCandidate[] {
  if (input.gameNumber < 2) return [];
  return findPoolSqueeze(input);
}

const DRAFT_ROLES = ['top', 'jungle', 'mid', 'bot', 'support'];

function getRoleAssignments(championIds: number[], champions: Champion[]) {
  const championById = new Map(champions.map((champion) => [champion.id, champion]));
  if (championIds.length > DRAFT_ROLES.length) return { count: 0, rolesByChampion: new Map<number, Set<string>>(), assignments: [] as string[][] };
  const roleOptions = championIds.map((id) => {
    const champion = championById.get(id);
    return [...new Set((champion?.roles || []).map(normalizeRole).filter((role) => DRAFT_ROLES.includes(role)))];
  });
  if (roleOptions.some((roles) => roles.length === 0)) return { count: 0, rolesByChampion: new Map<number, Set<string>>() };

  const rolesByChampion = new Map<number, Set<string>>();
  const assignments: string[][] = [];
  let count = 0;
  const assigned: string[] = [];
  const visit = (index: number, usedRoles: Set<string>) => {
    if (index === championIds.length) {
      count += 1;
      assignments.push([...assigned]);
      championIds.forEach((id, pickIndex) => {
        const roles = rolesByChampion.get(id) || new Set<string>();
        roles.add(assigned[pickIndex]);
        rolesByChampion.set(id, roles);
      });
      return;
    }
    roleOptions[index].forEach((role) => {
      if (usedRoles.has(role)) return;
      assigned[index] = role;
      const nextRoles = new Set(usedRoles);
      nextRoles.add(role);
      visit(index + 1, nextRoles);
    });
  };
  visit(0, new Set());
  return { count, rolesByChampion, assignments };
}

export interface DraftFlexibility {
  lanes: string[];
  plans: string[];
}

export function describeFlexibility(
  championId: number,
  ownPicks: number[],
  champions: Champion[],
  openSlots: number,
  unavailable: number[] = [],
): DraftFlexibility {
  const championIds = [...new Set([...ownPicks, championId])];
  const assignments = getRoleAssignments(championIds, champions);
  const lanes = [...(assignments.rolesByChampion.get(championId) || [])]
    .sort((a, b) => DRAFT_ROLES.indexOf(a) - DRAFT_ROLES.indexOf(b))
    .map((role) => `${role[0].toUpperCase()}${role.slice(1)}`);
  return {
    lanes,
    plans: assignments.count ? getOpenPlans(championIds, champions, openSlots, unavailable) : [],
  };
}

export interface FlexCollapseInput {
  scenarios: DraftScenario[];
  ownPicks: number[];
  ownSide: TeamSide;
  champions: Champion[];
}

export function findFlexCollapse(input: FlexCollapseInput): DraftKeyPointCandidate[] {
  const ownPicks = [...new Set(input.ownPicks)];
  const scenarios = [...input.scenarios].sort((a, b) => a.rank - b.rank).slice(0, 3);
  const points: DraftKeyPointCandidate[] = [];
  scenarios.forEach((scenario) => {
    const action = scenario.recommendation;
    if (action.type !== 'pick' || action.side !== input.ownSide || ownPicks.includes(action.champion.id)) return;
    const before = getRoleAssignments(ownPicks, input.champions);
    const after = getRoleAssignments([...ownPicks, action.champion.id], input.champions);
    if (before.count < 1 || after.count < 1) return;
    const collapsed = ownPicks.find((championId) => {
      const beforeRoles = before.rolesByChampion.get(championId)?.size || 0;
      const afterRoles = after.rolesByChampion.get(championId)?.size || 0;
      return beforeRoles >= 2 && afterRoles === 1;
    });
    const assignmentCollapse = before.count >= 2 && after.count === 1;
    if (!collapsed && !assignmentCollapse) return;
    const flexChampion = input.champions.find(({ id }) => id === collapsed);
    const gainedLaneInfo = flexChampion ? `That narrows ${flexChampion.name}'s possible lane from ${[...(before.rolesByChampion.get(collapsed!) || [])].join(' or ')} to ${[...(after.rolesByChampion.get(collapsed!) || [])].join(' or ')}.` : '';
    points.push(makePoint({
      id: `flex-collapse-${action.champion.id}`,
      championId: action.champion.id,
      headline: flexChampion
        ? `Picking ${action.champion.name} reveals more about ${flexChampion.name}'s lane`
        : `Picking ${action.champion.name} sharply narrows our lane assignments`,
      why: `Role-tag matching falls from ${before.count} possible lineup assignments to ${after.count}. ${gainedLaneInfo} Champion role tags describe possible roles, not verified in-game assignments.`,
      action: `Take this line only if you are comfortable revealing the narrowed role picture; otherwise preserve the flex and compare another pick.`,
      label: 'Coach judgment',
      impact: Math.min(0.9, 0.58 + (before.count - after.count) * 0.08),
      quality: 0.62,
    }));
  });
  return points;
}

function confidenceQuality(confidence: DraftScenario['confidence']) {
  return confidence === 'strong' ? 0.8 : confidence === 'moderate' ? 0.58 : 0.38;
}

function actionKey(action: DraftScenarioAction) {
  return `${action.type}:${action.champion.id}`;
}

export function fromScenarios(scenarios: DraftScenario[]): DraftKeyPointCandidate[] {
  if (!scenarios.length) return [];
  const ordered = [...scenarios].sort((a, b) => a.rank - b.rank);
  const top = ordered[0];
  const next = ordered[1];
  const points: DraftKeyPointCandidate[] = [];
  if (next) {
    const gap = Math.max(0, top.score - next.score);
    const clear = gap >= 12;
    points.push(makePoint({
      id: 'scenario-line-separation',
      championId: top.recommendation.champion.id,
      headline: clear
        ? `${top.recommendation.champion.name} is the planner's clear lead`
        : `The top two lines are close: ${top.recommendation.champion.name} or ${next.recommendation.champion.name}`,
      why: clear
        ? `The planner's fit score separates its first line from the next option by ${Math.round(gap)} points. That score is a ranking aid, not a win-probability estimate.`
        : `The planner scores the first two options within ${Math.round(gap)} points, so the ranking is not decisive. Their different replies and role assignments matter more than this small score gap.`,
      action: clear
        ? `Use the lead only if its role assignment and composition plan hold; change course if they do not.`
        : `Choose between these lines on the intended matchup and role flex rather than treating rank 1 as a certainty.`,
      label: 'Coach judgment',
      impact: clear ? Math.min(0.9, 0.35 + gap / 70) : 0.38,
      quality: confidenceQuality(top.confidence),
    }));
  }

  const reply = top.opponentReply.find((action) => action.modelProbability !== undefined && action.leagueProbability !== undefined
    && action.modelProbability - action.leagueProbability >= 0.08
    && action.modelProbability / Math.max(action.leagueProbability, 0.01) >= 1.5);
  if (reply) {
    const leagueRate = reply.leagueProbability || 0;
    points.push(makePoint({
      id: `likely-reply-${reply.champion.id}`,
      championId: reply.champion.id,
      headline: `Prepare for ${reply.champion.name} as their next reply`,
      why: `The team-specific policy gives this action ${Math.round((reply.modelProbability || 0) * 100)}% of its next-action share versus ${Math.round(leagueRate * 100)}% for the league baseline. The shares are uncalibrated and describe draft choices, not win chances.`,
      action: `Check whether our line still works into ${reply.champion.name}; treat this as a branch to prepare for, not a promised pick.`,
      label: 'Projected',
      impact: Math.min(0.85, (reply.modelProbability! - leagueRate) * 2),
      quality: 0.48,
    }));
  }

  const likelyActions = new Set(top.opponentReply.map(actionKey));
  const adverseReply = top.worstReply.find((action) => !likelyActions.has(actionKey(action)));
  if (adverseReply) {
    points.push(makePoint({
      id: `worst-reply-${adverseReply.champion.id}`,
      championId: adverseReply.champion.id,
      headline: `The adverse branch changes if they take ${adverseReply.champion.name}`,
      why: `The planner's strongest-reply test selects ${adverseReply.champion.name}, which differs from its likely reply. This exposes a possible denial line; it is not a forecast of what the opponent will do.`,
      action: `Check whether the fallback in your line survives this reply before committing to a delayed pick.`,
      label: 'Projected',
      impact: 0.58,
      quality: 0.38,
    }));
  }
  return points;
}

export function fromMacroComparisons(
  comparisons: DraftMacroChampionStateComparison[],
  champions: Champion[],
  side: TeamSide,
): DraftKeyPointCandidate[] {
  const championById = new Map(champions.map((champion) => [champion.id, champion]));
  return comparisons.flatMap((comparison) => {
    if (comparison.seriesConsistency !== 'champion-a' && comparison.seriesConsistency !== 'champion-b') return [];
    const winnerIndex: 0 | 1 = comparison.seriesConsistency === 'champion-a' ? 0 : 1;
    const winner = comparison.champions[winnerIndex];
    const alternative = comparison.champions[winnerIndex === 0 ? 1 : 0];
    const champion = championById.get(winner.championId);
    const alternativeChampion = championById.get(alternative.championId);
    if (!champion || !alternativeChampion) return [];
    const stateLabel = comparison.state === 'first-dragon'
      ? 'first Dragon'
      : 'a Dragon-for-Void-Grubs split';
    const accessGap = Math.abs(winner.reachRate - alternative.reachRate);
    const reachedGames = winner.gamesReached + alternative.gamesReached;
    const reachedWinRecord = (summary: typeof winner) => summary.gamesReached
      ? `${summary.winsAfterReached}/${summary.gamesReached} wins`
      : 'no recorded games reached the state';
    const allies = comparison.lockedAllyChampionIds
      .map((id) => championById.get(id)?.name)
      .filter((name): name is string => Boolean(name));
    const allyContext = allies.length ? ` alongside ${allies.join(' and ')}` : '';

    return [makePoint({
      id: `macro-state-${comparison.state}-${champion.id}-${alternativeChampion.id}`,
      championId: champion.id,
      headline: `${champion.name} has the steadier ${stateLabel} access signal`,
      why: `In ${side === 'blue' ? 'blue' : 'red'}-side GRID games${allyContext}, ${champion.name} reached ${stateLabel} in ${winner.gamesReached}/${winner.games} games (${formatRate(winner.reachRate)}), versus ${alternativeChampion.name} in ${alternative.gamesReached}/${alternative.games} (${formatRate(alternative.reachRate)}). The direction repeated across earlier and later series. Among games that reached the state, the teams recorded ${reachedWinRecord(winner)} with ${champion.name} and ${reachedWinRecord(alternative)} with ${alternativeChampion.name}; these are team outcomes, not a champion-caused effect.`,
      action: `If ${stateLabel} is part of the planned win condition, review ${champion.name} ahead of ${alternativeChampion.name}; confirm the actual lineup and opponent context before treating this as a draft edge.`,
      label: 'Observed',
      impact: Math.min(0.9, 0.35 + accessGap * 1.8),
      quality: evidenceQuality(reachedGames, 12),
    })];
  });
}

function formatRate(rate: number) {
  return `${Math.round(rate * 100)}%`;
}

export function fromFinal(
  review: DraftTacticalReview,
  handoff: DraftMacroHandoff,
  userSide: TeamSide,
): DraftKeyPointCandidate[] {
  const points: DraftKeyPointCandidate[] = [];
  review.laneMatchups.forEach((matchup) => {
    if (!matchup.blueChampionId || !matchup.redChampionId || matchup.games < 5) return;
    const ownRate = userSide === 'blue' ? matchup.blueWins / matchup.games : (matchup.games - matchup.blueWins) / matchup.games;
    if (ownRate < 0.6 && ownRate > 0.4) return;
    const championId = userSide === 'blue' ? matchup.blueChampionId : matchup.redChampionId;
    points.push(makePoint({
      id: `final-matchup-${matchup.role}-${championId}`,
      championId,
      headline: `${matchup.role} shows a notable full-game matchup signal`,
      why: `${matchup.explanation} The archive does not verify lane assignments, so this is not a lane-win rate.`,
      action: ownRate >= 0.6
        ? `Use the record as a reason to review this lane's draft plan, not as proof the matchup is won.`
        : `Prepare a lane plan around this adverse historical signal; do not treat it as a guaranteed counter result.`,
      label: 'Observed',
      impact: Math.min(0.85, Math.abs(ownRate - 0.5) * 1.7),
      quality: evidenceQuality(effectiveSampleSize({
        games: matchup.games,
        weightedGames: matchup.weightedGames,
        weightedGamesSquared: matchup.weightedGamesSquared,
      }), 6),
    }));
  });

  review.playerSpecialties.filter(({ side }) => side === userSide).forEach((specialty) => {
    points.push(makePoint({
      id: `final-specialty-${specialty.championId}`,
      championId: specialty.championId,
      headline: `${specialty.playerName}'s ${specialty.role} pick is a standout`,
      why: specialty.explanation,
      action: `Keep the specialty in the game plan if the final assignment and composition still make sense.`,
      label: 'Observed',
      impact: 0.7,
      quality: evidenceQuality(specialty.nEff, 8) * evidenceQuality(specialty.baselineNEff, 12),
    }));
  });

  if (handoff.primary?.supported) {
    points.push(makePoint({
      id: `final-river-${handoff.primary.kind}`,
      headline: `First river look: ${handoff.primary.label}`,
      why: `This is the strongest supported objective pattern in ${review.macroPlan.draftMatchedGames} completed games overlapping the draft. It is an association with historical capture results, not evidence that the objective caused wins.`,
      action: `${handoff.goCondition} ${handoff.abortCondition}`,
      label: 'Coach judgment',
      impact: Math.min(0.8, 0.38 + Math.abs(handoff.primary.weightedWinRateWhenSecured - handoff.primary.weightedWinRateWhenNotSecured)),
      quality: evidenceQuality(handoff.primary.weightedGamesWhenSecured + handoff.primary.weightedGamesWhenNotSecured, 12),
    }));
  }
  return points;
}
