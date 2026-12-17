import type { Champion } from '../types/Champion.ts';
import type { TeamDraftProfile } from '../services/DraftAnalysis.ts';
import type { DraftScoutingGame } from '../services/DraftTurnHistory.ts';
import type { TeamScoutingBrief, ScoutingChampionPair, ScoutingChampionRate, ScoutingPickTiming, ScoutingSupportLevel } from './teamScouting.ts';
import type { TeamSide } from '../types/Draft.ts';
import { reviewDraftMacroPlan, type DraftMacroGame, type DraftTacticalEvidence } from '../services/DraftTacticalAnalysis.ts';
import type { RosterPlayerHistory } from '../services/rosterResolver.ts';
import { DRAFT_ROLES, normalizeDraftRole } from './draftCore.ts';
import type { PatchChampionMeta, PatchMatchupMatrix, PatchMetaWindow } from './patchMeta.ts';
import { formatPatchLabel } from './patchMeta.ts';

export interface DraftApproachChampion {
  championId: number;
  count: number;
  roles: string[];
}

export interface DraftApproachComfortTarget extends DraftApproachChampion {
  playerId: string;
  playerName: string;
  role: string | null;
  playerGames: number | null;
  rawCount: number | null;
  sampleSupport: 'repeated' | 'low-sample';
  sampleWindow: 'recent-games' | 'recency-weighted' | 'all-history';
  weightedCount: number | null;
  currentTeamCount: number | null;
  priorTeamCount: number | null;
  currentTeamGames: number | null;
  priorTeamGames: number | null;
  careerGames: number | null;
  recentAcquisition: boolean;
}

export type DraftApproachConfidence = 'high' | 'medium' | 'low';

export interface DraftApproachKeyThreat {
  playerId: string;
  playerName: string;
  role: string | null;
  signatureChamps: DraftApproachChampion[];
  headline: string;
  actionSummary: string;
  proofMetrics: string[];
  sampleSize: number | null;
  confidence: DraftApproachConfidence;
  sampleWindow: string;
  overvaluedComfort?: {
    poolShare: number;
    cohortPresenceRate: number;
    delta: number;
  };
}

export interface DraftApproachBlindSpot {
  championId: number;
  headline: string;
  reason: string;
  proofMetrics: string[];
  sampleSize: number | null;
  confidence: DraftApproachConfidence;
  opponentPickCount: number;
  opponentDrafts: number;
  patchPresenceRate: number;
  patchWinRate: number | null;
}

export type DraftApproachLockRole = 'EARLY ANCHOR' | 'BAIT & COUNTER' | 'FLEX WEAPON' | 'COMP PAYOFF';

export interface DraftApproachBaitOpportunity {
  opponentChampionId: number;
  opponentPlayerId: string;
  opponentPlayerName: string;
  counterChampionId: number;
  role: string;
  turnSlot: string;
  matchupWinRate: number;
  gamesAgainst: number;
  opponentComfortCount: number | null;
}

export interface DraftApproachBanPriority {
  rank: 1 | 2 | 3;
  banType: 'COUNTER_PROTECTION' | 'COMFORT_DENIAL' | 'PATCH_POWER_DENIAL' | 'MUST_BAN';
  banChampionId: number;
  pairedTargetChampionId?: number;
  headline: string;
  reason: string;
  proofMetrics: string[];
  sampleSize: number | null;
  confidence: DraftApproachConfidence;
  conditionalMatchup?: {
    role: string;
    withTargetWinRate: number;
    withoutTargetWinRate: number;
    withTargetGames: number;
    withoutTargetGames: number;
    opponentWinRateVsTarget: number;
    winRateDrop: number;
  };
}

export interface DraftApproachPriorityLock {
  championId: number;
  roles: string[];
  roleGames: Array<{ role: string; games: number }>;
  recommendedPhase: string;
  headline: string;
  reason: string;
  proofMetrics: string[];
  sampleSize: number;
  confidence: DraftApproachConfidence;
  teamWinRate: number | null;
  teamWinGames: number;
  strategicRole: DraftApproachLockRole;
  turnSlot: string;
  baitCounter?: DraftApproachBaitOpportunity;
}

export interface DraftApproachPatchStrength {
  patchWindow: string;
  patchGamesTotal: number;
  leaders: PatchChampionMeta[];
}

export interface DraftApproachWinCondition {
  headline: string;
  executionNote: string;
  proofMetrics: string[];
  sampleSize: number;
  confidence: DraftApproachConfidence;
  outcomeBacked: boolean;
}

export interface DraftApproachPlan {
  keyThreat: DraftApproachKeyThreat | null;
  blindSpot: DraftApproachBlindSpot | null;
  baitAndCounterOpportunities: DraftApproachBaitOpportunity[];
  banPriorities: DraftApproachBanPriority[];
  priorityLocksAndFlex: DraftApproachPriorityLock[];
  winCondition: DraftApproachWinCondition;
  analyzedOpponentDrafts: number;
  analyzedCoachedDrafts: number;
}

export interface DraftApproachContestedPick extends DraftApproachChampion {
  opponentCount: number;
  coachedTeamCount: number;
}

export interface DraftApproachRoleEligibility {
  role: string;
  opponentChampionCount: number;
  opponentPoolSize: number;
  coachedChampionCount: number;
  coachedPoolSize: number;
}

export interface DraftApproachBanWindow {
  indexedDrafts: number;
  candidates: ScoutingChampionRate[];
}

export interface DraftApproachResult {
  status: 'ready' | 'limited' | 'unavailable';
  confidence: ScoutingSupportLevel;
  opponentDrafts: number;
  coachedTeamDrafts: number;
  patchWindow: string;
  forecastSummary: string;
  likelyBanPressure: ScoutingChampionRate[];
  phaseOneBanPressure: DraftApproachBanWindow;
  phaseTwoBanPressure: DraftApproachBanWindow;
  contestedPicks: DraftApproachContestedPick[];
  pickOrderSwingPoints: ScoutingPickTiming[];
  recurringDuos: ScoutingChampionPair[];
  comfortBanTargets: DraftApproachComfortTarget[];
  duoDisruptions: ScoutingChampionPair[];
  priorityPicks: DraftApproachChampion[];
  earlyPicks: ScoutingPickTiming[];
  flexOptions: DraftApproachChampion[];
  keyDenials: DraftApproachChampion[];
  roleEligibility: DraftApproachRoleEligibility[];
  keyDraftRisks: string[];
  plan: DraftApproachPlan;
  patchStrength: DraftApproachPatchStrength | null;
  counterEvidenceAvailable: boolean;
  winConditionEvidenceAvailable: boolean;
}

interface DraftApproachInput {
  opponentBrief: TeamScoutingBrief;
  coachedTeamBrief: TeamScoutingBrief;
  opponentProfile?: TeamDraftProfile;
  coachedTeamProfile?: TeamDraftProfile;
  opponentRoster?: Array<{ playerId: string; role?: string | null }>;
  opponentPlayerHistory?: Readonly<Record<string, RosterPlayerHistory>>;
  opponentScoutingGames?: readonly DraftScoutingGame[];
  tacticalEvidence?: DraftTacticalEvidence;
  macroGames?: DraftMacroGame[];
  patchMetaByChampion?: PatchMetaWindow;
  matchupMatrix?: PatchMatchupMatrix;
  opponentTeamName?: string;
  coachedTeamName?: string;
  coachingSide?: TeamSide;
  /** Champions locked by prior Fearless drafts in this series (context only). */
  lockedChampionIds?: readonly number[];
  /** Roles the coach set for champions in earlier drafts of this series (context only). */
  priorRoleByChampion?: Readonly<Record<number, string>>;
  championById: ReadonlyMap<number, Champion>;
}

function picksFromWindow(
  entries: ScoutingChampionRate[],
  championById: ReadonlyMap<number, Champion>,
  profile: TeamDraftProfile | undefined,
  gameIds?: readonly string[],
): DraftApproachChampion[] {
  // Roles are the lanes this team's players have actually played the
  // champion in (player-derived tallies only); catalog roles never fill in.
  return entries
    .map(({ championId, count }) => ({ championId, count, roles: observedRoleGames(profile, championId, gameIds).map(({ role }) => role) }))
    .filter((entry) => entry.count > 0 && championById.has(entry.championId))
    .sort((left, right) => right.count - left.count || left.championId - right.championId);
}

function mappedRates(entries: ScoutingChampionRate[], championById: ReadonlyMap<number, Champion>): ScoutingChampionRate[] {
  return entries.filter((entry) => championById.has(entry.championId));
}

function roleEligibility(entries: DraftApproachChampion[]): Map<string, number> {
  const topPicks = entries.slice(0, 6);
  return new Map(DRAFT_ROLES.map((role) => [role, topPicks.filter((entry) =>
    entry.roles.some((candidate) => normalizeDraftRole(candidate) === role)).length]));
}

function banPressureByPhase(
  games: readonly DraftScoutingGame[],
  teamId: string | undefined,
  firstTurn: number,
  lastTurn: number,
  championById: ReadonlyMap<number, Champion>,
): DraftApproachBanWindow {
  if (!teamId) return { indexedDrafts: 0, candidates: [] };
  const gamesWithPhase = games.flatMap((game) => {
    const bans = game.actions.filter((action) => action.teamId === teamId && action.type === 'ban'
      && action.sequenceNumber >= firstTurn && action.sequenceNumber <= lastTurn);
    return bans.length > 0 ? [{ game, bans }] : [];
  });
  const countByChampion = new Map<number, number>();
  for (const { bans } of gamesWithPhase) {
    for (const championId of new Set(bans.map(({ championId }) => championId))) {
      countByChampion.set(championId, (countByChampion.get(championId) ?? 0) + 1);
    }
  }
  const denominator = gamesWithPhase.length;
  return {
    indexedDrafts: denominator,
    candidates: [...countByChampion.entries()]
      .filter(([championId]) => championById.has(championId))
      .map(([championId, count]) => ({ championId, count, rate: denominator ? count / denominator * 100 : 0 }))
      .sort((left, right) => right.count - left.count || right.rate - left.rate || left.championId - right.championId)
      .slice(0, 5),
  };
}

function comfortTargets(
  profile: TeamDraftProfile | undefined,
  roster: DraftApproachInput['opponentRoster'],
  playerHistory: DraftApproachInput['opponentPlayerHistory'],
  championById: ReadonlyMap<number, Champion>,
): DraftApproachComfortTarget[] {
  const recentPlayerPicks = profile?.recentPlayerChampionPicks;
  const weightedPlayerPicks = profile?.weightedPlayerChampionPicks;
  const allHistoryPlayerPicks = profile?.playerChampionPicks;
  const roleByPlayer = new Map((roster ?? []).map((player) => [player.playerId, player.role || null]));
  const playerIds = roster
    ? new Set(roster.map(({ playerId }) => playerId))
    : new Set([
      ...Object.keys(recentPlayerPicks ?? {}),
      ...Object.keys(weightedPlayerPicks ?? {}),
      ...Object.keys(allHistoryPlayerPicks ?? {}),
    ]);
  return [...playerIds].flatMap((playerId) => {
    const history = playerHistory?.[playerId];
    const careerRecentPicks = history && Object.keys(history.recentChampionPicks).length > 0
      ? history.recentChampionPicks : undefined;
    const recentGames = history?.recentGames ?? profile?.recentPlayerGameCounts?.[playerId];
    const recentPicks = careerRecentPicks ?? recentPlayerPicks?.[playerId];
    const weightedPicks = history?.weightedChampionPicks ?? weightedPlayerPicks?.[playerId];
    const rawPicks = history?.championPicks ?? allHistoryPlayerPicks?.[playerId];
    const sampleWindow: DraftApproachComfortTarget['sampleWindow'] = recentPicks && typeof recentGames === 'number'
      ? 'recent-games' : weightedPicks ? 'recency-weighted' : 'all-history';
    const rankingPicks = sampleWindow === 'recent-games' ? recentPicks
      : sampleWindow === 'recency-weighted' ? weightedPicks : rawPicks;
    if (!rankingPicks) return [];
    const playerGames = sampleWindow === 'recent-games' ? recentGames ?? null
      : history?.gamesPlayed ?? profile?.playerGameCounts?.[playerId] ?? null;
    const top = Object.entries(rankingPicks)
      .map(([id, rankingCount]) => ({ championId: Number(id), rankingCount, roles: championById.get(Number(id))?.roles ?? [] }))
      .filter((entry) => Number.isSafeInteger(entry.championId) && entry.rankingCount > 0 && championById.has(entry.championId))
      .sort((left, right) => right.rankingCount - left.rankingCount || left.championId - right.championId)
      .slice(0, 2);
    const playerName = history?.playerName || profile?.playerNames?.[playerId] || playerId;
    return top.map((entry) => ({
      championId: entry.championId,
      count: sampleWindow === 'recent-games' ? entry.rankingCount : rawPicks?.[entry.championId] ?? 0,
      roles: entry.roles,
      playerId,
      playerName,
      playerGames: typeof playerGames === 'number' ? playerGames : null,
      rawCount: typeof rawPicks?.[entry.championId] === 'number' ? rawPicks[entry.championId] : null,
      role: roleByPlayer.get(playerId) ?? null,
      sampleSupport: typeof playerGames === 'number' && playerGames >= 4 ? 'repeated' as const : 'low-sample' as const,
      sampleWindow,
      weightedCount: typeof weightedPicks?.[entry.championId] === 'number' ? weightedPicks[entry.championId] : null,
      currentTeamCount: typeof history?.currentTeamChampionPicks[entry.championId] === 'number'
        ? history.currentTeamChampionPicks[entry.championId] : null,
      priorTeamCount: typeof history?.priorTeamChampionPicks[entry.championId] === 'number'
        ? history.priorTeamChampionPicks[entry.championId] : null,
      currentTeamGames: history?.currentTeamGames ?? null,
      priorTeamGames: history?.priorTeamGames ?? null,
      careerGames: history?.gamesPlayed ?? null,
      recentAcquisition: history?.recentAcquisition ?? false,
    }));
  }).sort((left, right) => (right.sampleWindow === 'recent-games' ? right.count : right.weightedCount ?? right.count)
      - (left.sampleWindow === 'recent-games' ? left.count : left.weightedCount ?? left.count)
    || left.playerId.localeCompare(right.playerId) || left.championId - right.championId)
    .slice(0, 8);
}

function confidenceForSample(sampleSize: number | null): DraftApproachConfidence {
  if (sampleSize === null || sampleSize < 4) return 'low';
  if (sampleSize < 10) return 'medium';
  return 'high';
}

function normalizedRoles(roles: readonly string[]): string[] {
  const normalized: string[] = [];
  for (const role of roles) {
    const candidate = normalizeDraftRole(role);
    if (candidate && DRAFT_ROLES.includes(candidate)) normalized.push(candidate);
  }
  return [...new Set(normalized)];
}

function observedRoleGames(
  profile: TeamDraftProfile | undefined,
  championId: number,
  gameIds?: readonly string[],
): Array<{ role: string; games: number }> {
  // Restrict to the brief's game slice when per-game tallies are available,
  // so window-scoped reads (role pools, denials) never borrow lanes or
  // counts from outside the window being displayed.
  const byGame = profile?.championRoleGamesByGame;
  const counts: Record<string, number> = {};
  // Contract: absent/empty per-game tallies fall back to the aggregate
  // championRoleGames; a populated map restricts to the slice games even
  // when the overlap is zero (genuinely unassigned in this window).
  if (byGame && Object.keys(byGame).length > 0 && gameIds?.length) {
    for (const gameId of gameIds) {
      for (const [role, games] of Object.entries(byGame[gameId]?.[championId] ?? {})) {
        counts[role] = (counts[role] ?? 0) + games;
      }
    }
  } else {
    Object.assign(counts, profile?.championRoleGames?.[championId] ?? {});
  }
  return DRAFT_ROLES.flatMap((role) => {
    const games = counts[role] ?? 0;
    return games > 0 ? [{ role, games }] : [];
  }).sort((left, right) => right.games - left.games
    || DRAFT_ROLES.indexOf(left.role as typeof DRAFT_ROLES[number]) - DRAFT_ROLES.indexOf(right.role as typeof DRAFT_ROLES[number]));
}

function matchupSummary(matrix: PatchMatchupMatrix | undefined, ownChampionId: number, opponentChampionId: number, role: string): NonNullable<DraftApproachBanPriority['conditionalMatchup']> | undefined {
  return matchupSplit(ownChampionId, opponentChampionId, role, matrix);
}

function matchupSplit(
  ownChampionId: number,
  opponentChampionId: number,
  role: string,
  matrix: PatchMatchupMatrix | undefined,
): DraftApproachBanPriority['conditionalMatchup'] | undefined {
  if (!matrix) return undefined;
  const selected = matrix.sameRole[`${role}:${ownChampionId}:${opponentChampionId}`];
  if (!selected || selected.outcomeGames < 4 || selected.championWinRate === null || selected.opponentWinRate === null) return undefined;

  let withoutGames = 0;
  let withoutWins = 0;
  for (const row of Object.values(matrix.sameRole)) {
    if (row.role !== role || row.championId !== ownChampionId || row.opponentChampionId === opponentChampionId) continue;
    withoutGames += row.outcomeGames;
    withoutWins += row.championWins;
  }
  if (withoutGames < 4) return undefined;
  const withoutWinRate = withoutWins / withoutGames;
  const winRateDrop = withoutWinRate - selected.championWinRate;
  if (winRateDrop < 0.08 && selected.opponentWinRate < 0.55) return undefined;
  return {
    role,
    withTargetWinRate: selected.championWinRate,
    withoutTargetWinRate: withoutWinRate,
    withTargetGames: selected.outcomeGames,
    withoutTargetGames: withoutGames,
    opponentWinRateVsTarget: selected.opponentWinRate,
    winRateDrop,
  };
}

function buildActionPlan(input: DraftApproachInput, values: {
  opponentPicks: DraftApproachChampion[];
  ownPicks: DraftApproachChampion[];
  priorityPicks: DraftApproachChampion[];
  earlyPicks: ScoutingPickTiming[];
  comfortBanTargets: DraftApproachComfortTarget[];
  likelyBanPressure: ScoutingChampionRate[];
}): DraftApproachPlan {
  const { opponentBrief, coachedTeamBrief, opponentProfile, coachedTeamProfile, championById } = input;
  const opponentName = input.opponentTeamName || 'Opponent';
  const coachedName = input.coachedTeamName || 'Our side';
  const patchWindow = input.patchMetaByChampion;
  const patchByChampion = patchWindow?.champions ?? {};
  const opponentPickCounts = new Map(opponentBrief.topPicks.map((entry) => [entry.championId, entry]));
  const coachingSide = input.coachingSide ?? 'blue';
  const baitTurnSlot = coachingSide === 'red' ? 'R3 / R5' : 'B4/B5';
  const findVerifiedCounter = (opponentChampionId: number, opponentRoles: readonly string[]) => {
    const matrix = input.matchupMatrix;
    if (!matrix) return undefined;
    const opponentRoleSet = new Set(normalizedRoles(opponentRoles));
    let best: { championId: number; role: string; winRate: number; games: number; delta: number } | undefined;
    for (const own of values.priorityPicks) {
      if (own.championId === opponentChampionId) continue;
      for (const role of normalizedRoles(own.roles)) {
        if (!opponentRoleSet.has(role)) continue;
        const row = matrix.sameRole[`${role}:${own.championId}:${opponentChampionId}`];
        if (!row || row.outcomeGames < 4 || row.championWinRate === null) continue;
        let baseGames = 0;
        let baseWins = 0;
        for (const other of Object.values(matrix.sameRole)) {
          if (other.role !== role || other.championId !== own.championId || other.opponentChampionId === opponentChampionId) continue;
          baseGames += other.outcomeGames;
          baseWins += other.championWins;
        }
        const delta = baseGames > 0 ? row.championWinRate - baseWins / baseGames : 0;
        if (row.championWinRate < 0.55 && delta < 0.08) continue;
        if (!best || row.championWinRate > best.winRate || (row.championWinRate === best.winRate && row.outcomeGames > best.games)) {
          best = { championId: own.championId, role, winRate: row.championWinRate, games: row.outcomeGames, delta };
        }
      }
    }
    return best;
  };
  const baitAndCounterOpportunities: DraftApproachBaitOpportunity[] = [];
  const baitSuppressedChampionIds = new Set<number>();
  for (const comfort of values.comfortBanTargets) {
    if (baitAndCounterOpportunities.length >= 2) break;
    if (normalizedRoles(comfort.roles).length >= 2) continue;
    const patch = patchByChampion[comfort.championId];
    if (patch && patch.patchWinRate !== null && patch.patchWinRate >= 0.56 && patch.patchPresenceRate >= 0.65) continue;
    const counter = findVerifiedCounter(comfort.championId, comfort.roles);
    if (!counter) continue;
    if (baitAndCounterOpportunities.some((entry) => entry.counterChampionId === counter.championId)) continue;
    baitAndCounterOpportunities.push({
      opponentChampionId: comfort.championId,
      opponentPlayerId: comfort.playerId,
      opponentPlayerName: comfort.playerName,
      counterChampionId: counter.championId,
      role: counter.role,
      turnSlot: baitTurnSlot,
      matchupWinRate: counter.winRate,
      gamesAgainst: counter.games,
      opponentComfortCount: comfort.sampleWindow === 'recent-games' ? comfort.count : comfort.rawCount,
    });
    baitSuppressedChampionIds.add(comfort.championId);
  }
  const mostUsed = values.comfortBanTargets[0];
  const threatPicks = mostUsed
    ? values.comfortBanTargets.filter((entry) => entry.playerId === mostUsed.playerId).slice(0, 3)
    : [];
  const threatPlayerHistory = mostUsed ? input.opponentPlayerHistory?.[mostUsed.playerId] : undefined;
  const threatPlayerCounts = mostUsed
    ? (mostUsed.sampleWindow === 'recent-games' ? threatPlayerHistory?.recentChampionPicks ?? opponentProfile?.recentPlayerChampionPicks?.[mostUsed.playerId]
      : mostUsed.sampleWindow === 'recency-weighted' ? threatPlayerHistory?.weightedChampionPicks ?? opponentProfile?.weightedPlayerChampionPicks?.[mostUsed.playerId]
        : threatPlayerHistory?.championPicks ?? opponentProfile?.playerChampionPicks?.[mostUsed.playerId])
    : undefined;
  const threatTotalPicks = Object.values(threatPlayerCounts ?? {}).reduce((sum, count) => sum + count, 0);
  const threatShareCount = mostUsed?.sampleWindow === 'recent-games'
    ? mostUsed.count
    : mostUsed?.sampleWindow === 'recency-weighted' ? mostUsed.weightedCount : mostUsed?.rawCount;
  const threatShare = threatShareCount !== null && threatShareCount !== undefined && threatTotalPicks > 0
    ? threatShareCount / threatTotalPicks : null;
  const careerThreatOutcome = mostUsed ? input.opponentPlayerHistory?.[mostUsed.playerId]?.championOutcomes[mostUsed.championId] : undefined;
  const threatChampionEvidence = mostUsed
    ? input.tacticalEvidence?.playerChampions[`${mostUsed.playerId}:${mostUsed.championId}`] ?? careerThreatOutcome
    : undefined;
  const threatPlayerEvidence = mostUsed ? input.tacticalEvidence?.players[mostUsed.playerId] : undefined;
  const threatChampion = mostUsed ? championById.get(mostUsed.championId) : undefined;
  const threatMeta = mostUsed ? patchByChampion[mostUsed.championId] : undefined;
  const threatOutcome = threatChampionEvidence && threatChampionEvidence.games > 0
    ? `${(threatChampionEvidence.wins / threatChampionEvidence.games * 100).toFixed(1)}% player WR (${threatChampionEvidence.wins}/${threatChampionEvidence.games}G)`
    : threatPlayerEvidence && threatPlayerEvidence.games > 0
      ? `${(threatPlayerEvidence.wins / threatPlayerEvidence.games * 100).toFixed(1)}% overall player WR (${threatPlayerEvidence.wins}/${threatPlayerEvidence.games}G)`
      : null;
  const threatRecentProof = mostUsed?.sampleWindow === 'recent-games'
    ? `${mostUsed.count} ${threatChampion?.name ?? 'champion'} picks in ${mostUsed.playerGames ?? '—'} recent games`
    : mostUsed?.sampleWindow === 'recency-weighted'
      ? `${mostUsed.weightedCount?.toFixed(1) ?? '—'} weighted ${threatChampion?.name ?? 'champion'} picks · ${mostUsed.rawCount ?? 'all-history count unavailable'} total`
      : `${mostUsed?.rawCount ?? '—'} ${threatChampion?.name ?? 'champion'} picks in all history`;
  const rosterSplitProof = mostUsed && (mostUsed.currentTeamCount !== null || mostUsed.priorTeamCount !== null)
    ? `${mostUsed.currentTeamCount ?? 0} ${opponentName} picks · ${mostUsed.priorTeamCount ?? 0} prior-team picks (${mostUsed.currentTeamGames ?? 0}G + ${mostUsed.priorTeamGames ?? 0}G)`
    : null;
  const threatProof = mostUsed ? [
    threatRecentProof,
    rosterSplitProof ?? (threatShare === null ? (mostUsed.playerGames === null ? 'Player-game sample unavailable' : `${mostUsed.playerGames} player games`)
      : `${mostUsed.playerGames ?? '—'} ${mostUsed.sampleWindow === 'recent-games' ? 'recent' : 'all-history'} player games · ${(threatShare * 100).toFixed(1)}% of ${threatTotalPicks.toFixed(threatShareCount === mostUsed.weightedCount ? 1 : 0)} tracked picks`),
    threatOutcome ?? (threatMeta ? `Patch ${patchWindow?.activePatch ? formatPatchLabel(patchWindow.activePatch) : 'window'}: ${(threatMeta.patchPresenceRate * 100).toFixed(1)}% presence · ${threatMeta.patchGamesTotal}G`
      : `${mostUsed.playerGames ?? 0} player games recorded`),
  ].slice(0, 3) : [];
  const keyThreat: DraftApproachKeyThreat | null = mostUsed ? {
    playerId: mostUsed.playerId,
    playerName: mostUsed.playerName,
    role: mostUsed.role,
    signatureChamps: threatPicks.map(({ championId, count, roles }) => ({ championId, count, roles })),
    headline: `Key Threat: ${mostUsed.playerName}${mostUsed.role ? ` (${mostUsed.role})` : ''} on ${threatChampion?.name ?? 'recorded comfort'}`,
    actionSummary: `${opponentName} has its strongest recorded player-pool focus on ${threatChampion?.name ?? 'this champion'}; ${coachedName} should account for it in the first ban phase or early pick rotation.`,
    proofMetrics: threatProof,
    sampleSize: mostUsed.playerGames ?? threatChampionEvidence?.games ?? threatPlayerEvidence?.games ?? null,
    confidence: confidenceForSample(mostUsed.playerGames ?? threatChampionEvidence?.games ?? threatPlayerEvidence?.games ?? null),
    sampleWindow: mostUsed.sampleWindow,
    ...(threatShare !== null && threatMeta && threatShare - threatMeta.patchPresenceRate >= 0.20
      ? {
        overvaluedComfort: {
          poolShare: threatShare,
          cohortPresenceRate: threatMeta.patchPresenceRate,
          delta: threatShare - threatMeta.patchPresenceRate,
        },
      }
      : {}),
  } : null;

  const ownPriority = values.priorityPicks.slice(0, 3);
  const candidates = new Map<number, {
    comfort?: DraftApproachComfortTarget;
    ban?: ScoutingChampionRate;
    patch?: PatchChampionMeta;
  }>();
  for (const comfort of values.comfortBanTargets) {
    candidates.set(comfort.championId, { ...candidates.get(comfort.championId), comfort });
  }
  for (const ban of values.likelyBanPressure) {
    candidates.set(ban.championId, { ...candidates.get(ban.championId), ban });
  }
  const globalPatchPicks = Object.values(patchByChampion)
    .filter((entry) => entry.patchTierLabel === 'Patch Power Pick' || entry.patchTierLabel === 'Meta Priority')
    .filter((entry) => (opponentPickCounts.get(entry.championId)?.count ?? 0) > 0)
    .sort((left, right) => (right.patchPresenceRate * (right.patchWinRate ?? 0)) - (left.patchPresenceRate * (left.patchWinRate ?? 0))
      || left.championId - right.championId)
    .slice(0, 12);
  for (const patch of globalPatchPicks) {
    candidates.set(patch.championId, { ...candidates.get(patch.championId), patch });
  }

  const rankedBanCandidates = [...candidates.entries()].flatMap(([banChampionId, support]) => {
    const banChampion = championById.get(banChampionId);
    if (!banChampion) return [];
    if (baitSuppressedChampionIds.has(banChampionId)) return [];
    const opponentPicks = opponentPickCounts.get(banChampionId);
    const patch = support.patch ?? patchByChampion[banChampionId];
    const playerChampionEvidence = support.comfort
      ? input.tacticalEvidence?.playerChampions[`${support.comfort.playerId}:${banChampionId}`]
        ?? input.opponentPlayerHistory?.[support.comfort.playerId]?.championOutcomes[banChampionId]
      : undefined;
    const playerWinRate = playerChampionEvidence && playerChampionEvidence.games > 0
      ? playerChampionEvidence.wins / playerChampionEvidence.games : null;
    const rankingCounts = support.comfort
      ? (support.comfort.sampleWindow === 'recent-games'
        ? input.opponentPlayerHistory?.[support.comfort.playerId]?.recentChampionPicks ?? opponentProfile?.recentPlayerChampionPicks?.[support.comfort.playerId]
        : support.comfort.sampleWindow === 'recency-weighted'
          ? input.opponentPlayerHistory?.[support.comfort.playerId]?.weightedChampionPicks ?? opponentProfile?.weightedPlayerChampionPicks?.[support.comfort.playerId]
          : input.opponentPlayerHistory?.[support.comfort.playerId]?.championPicks ?? opponentProfile?.playerChampionPicks?.[support.comfort.playerId])
      : undefined;
    const rankingTotal = Object.values(rankingCounts ?? {}).reduce((sum, count) => sum + count, 0);
    const rankingNumerator = support.comfort?.sampleWindow === 'recent-games'
      ? support.comfort.count
      : support.comfort?.sampleWindow === 'recency-weighted'
        ? support.comfort.weightedCount
        : support.comfort?.rawCount;
    const poolShare = rankingNumerator !== null && rankingNumerator !== undefined && rankingTotal > 0
      ? rankingNumerator / rankingTotal : null;
    const comfortDenial = Boolean(support.comfort && (
      (support.comfort.playerGames !== null && support.comfort.playerGames >= 4 && poolShare !== null && poolShare >= 0.25)
      || (playerChampionEvidence && playerChampionEvidence.games >= 4 && playerWinRate !== null && playerWinRate >= 0.55)
    ));
    const patchPower = Boolean(patch && patch.patchPickCount > 0
      && (patch.patchTierLabel === 'Patch Power Pick' || patch.patchTierLabel === 'Meta Priority'));
    const hasOpponentIntent = comfortDenial || (patchPower && (opponentPicks?.count ?? 0) > 0);
    let bestConditional: { target: DraftApproachChampion; role: string; split: NonNullable<DraftApproachBanPriority['conditionalMatchup']> } | undefined;
    if (hasOpponentIntent && input.matchupMatrix) {
      for (const target of ownPriority) {
        for (const role of DRAFT_ROLES) {
          const split = matchupSummary(input.matchupMatrix, target.championId, banChampionId, role);
          if (!split) continue;
          if (!bestConditional || split.winRateDrop > bestConditional.split.winRateDrop
            || (split.winRateDrop === bestConditional.split.winRateDrop && split.withTargetGames > bestConditional.split.withTargetGames)) {
            bestConditional = { target, role, split };
          }
        }
      }
    }
    const comfortRolesForBan = support.comfort ? normalizedRoles(support.comfort.roles) : [];
    const isMultiRoleFlex = comfortRolesForBan.length >= 2;
    const verifiedCounterForBan = support.comfort ? findVerifiedCounter(banChampionId, support.comfort.roles) : undefined;
    const patchOverwhelming = Boolean(patch && patch.patchWinRate !== null && patch.patchWinRate >= 0.56 && patch.patchPresenceRate >= 0.65);
    const mustBan = comfortDenial && !bestConditional && (!verifiedCounterForBan || isMultiRoleFlex || patchOverwhelming);
    const banType: DraftApproachBanPriority['banType'] | undefined = bestConditional
      ? 'COUNTER_PROTECTION'
      : mustBan ? 'MUST_BAN'
        : comfortDenial ? 'COMFORT_DENIAL'
          : patchPower && (opponentPicks?.count ?? 0) > 0 ? 'PATCH_POWER_DENIAL' : undefined;
    if (!banType) return [];

    const sampleSize = banType === 'COUNTER_PROTECTION' && bestConditional
      ? Math.min(bestConditional.split.withTargetGames, bestConditional.split.withoutTargetGames)
      : banType === 'COMFORT_DENIAL' || banType === 'MUST_BAN'
        ? Math.max(support.comfort?.playerGames ?? 0, playerChampionEvidence?.games ?? 0)
        : patch?.patchGamesTotal ?? null;
    const comfortCount = support.comfort?.sampleWindow === 'recent-games'
      ? support.comfort.count
      : support.comfort?.sampleWindow === 'recency-weighted'
        ? support.comfort.weightedCount ?? support.comfort.rawCount
        : support.comfort?.rawCount;
    const comfortWindowLabel = support.comfort?.sampleWindow === 'recent-games' ? 'recent'
      : support.comfort?.sampleWindow === 'recency-weighted' ? 'recency-weighted' : 'all-history';
    const playerPickProof = support.comfort
      ? `${support.comfort.playerName}: ${comfortCount ?? '—'} ${comfortWindowLabel} ${banChampion.name} picks · ${support.comfort.playerGames ?? '—'} player games`
      : `${opponentName}: ${opponentPicks?.count ?? 0} ${banChampion.name} picks in ${opponentBrief.totalDrafts} drafts`;
    const patchProof = patch && patch.patchGamesTotal > 0
      ? `Patch ${patchWindow?.activePatch ? formatPatchLabel(patchWindow.activePatch) : patchWindow?.patches.map(formatPatchLabel).join(' + ') || 'window'}: ${(patch.patchPresenceRate * 100).toFixed(1)}% presence · ${patch.patchGamesTotal}G`
      : null;
    let headline: string;
    let reason: string;
    let proofMetrics: string[];
    let impactScore: number;
    if (banType === 'COUNTER_PROTECTION' && bestConditional) {
      const targetName = championById.get(bestConditional.target.championId)?.name ?? 'our priority pick';
      const matchup = bestConditional.split;
      headline = `Ban ${banChampion.name} — protects ${coachedName}'s ${targetName} lock`;
      reason = `Across ${matchup.withTargetGames} same-role games, ${banChampion.name} won ${(matchup.opponentWinRateVsTarget * 100).toFixed(1)}% into ${targetName}; ${targetName} won ${(matchup.withTargetWinRate * 100).toFixed(1)}% in those games versus ${(matchup.withoutTargetWinRate * 100).toFixed(1)}% against other recorded opponents. Keep this ban tied to a ${targetName} plan.`;
      proofMetrics = [
        `${(matchup.opponentWinRateVsTarget * 100).toFixed(1)}% ${banChampion.name} WR into ${targetName} (${matchup.withTargetGames}G)`,
        `${(matchup.withTargetWinRate * 100).toFixed(1)}% ${targetName} WR into ${banChampion.name} · ${(matchup.winRateDrop * 100).toFixed(1)} pp below comparison`,
        playerPickProof,
      ];
      impactScore = 200 + matchup.winRateDrop * 100 + matchup.opponentWinRateVsTarget * 25;
    } else if ((banType === 'COMFORT_DENIAL' || banType === 'MUST_BAN') && support.comfort) {
      const player = support.comfort.playerName;
      headline = banType === 'MUST_BAN'
        ? `Must Ban ${banChampion.name} — ${coachedName} has no proven answer in ${support.comfort.role ?? comfortRolesForBan[0] ?? 'its role'}`
        : `Ban ${banChampion.name} — strips ${player}'s primary comfort`;
      const winProof = playerChampionEvidence && playerChampionEvidence.games > 0
        ? `${(playerWinRate! * 100).toFixed(1)}% player WR (${playerChampionEvidence.wins}/${playerChampionEvidence.games}G)`
        : `${support.comfort.playerGames ?? 0} player games in the recorded pool`;
      reason = `${opponentName}'s ${player} has the largest ${comfortWindowLabel} share on ${banChampion.name} (${comfortCount ?? '—'} picks across ${support.comfort.playerGames ?? '—'} games); removing it takes away their most-used option.`;
      if (support.comfort.currentTeamCount !== null || support.comfort.priorTeamCount !== null) {
        const acquisitionLabel = support.comfort.recentAcquisition ? ' Recent acquisition.' : '';
        reason = `${opponentName}'s active starter ${player} has ${support.comfort.currentTeamCount ?? 0} ${banChampion.name} picks with the current team and ${support.comfort.priorTeamCount ?? 0} with prior teams; this makes it a direct pool-denial target.${acquisitionLabel}`;
      }
      if (banType === 'MUST_BAN') {
        reason = `${reason} ${coachedName} has no matchup-verified answer into ${banChampion.name} on a later ${coachingSide === 'red' ? 'R3 / R5' : 'B4/B5'} slot, so leaving it open hands ${player} a free win condition.${isMultiRoleFlex ? ` It also flexes across ${comfortRolesForBan.join(' / ')}, so one held counter cannot be guaranteed against it.` : ''}`;
      }
      proofMetrics = [
        `${player}: ${poolShare === null ? `${comfortCount ?? '—'} ${comfortWindowLabel} picks` : `${(poolShare * 100).toFixed(1)}% of ${rankingTotal.toFixed(poolShare === rankingNumerator ? 1 : 0)} picks`}`,
        winProof,
        patchProof ?? `${opponentName}: ${opponentPicks?.count ?? 0} ${banChampion.name} picks in ${opponentBrief.totalDrafts} drafts`,
      ];
      impactScore = 100 + (poolShare ?? 0) * 100 + Math.max(0, (playerWinRate ?? 0.5) - 0.5) * 100 + (banType === 'MUST_BAN' ? 40 : 0);
    } else {
      headline = `Ban ${banChampion.name} — denies a Patch ${patchWindow?.activePatch ? formatPatchLabel(patchWindow.activePatch) : 'meta'} power pick`;
      reason = `${banChampion.name} has ${(patch!.patchPresenceRate * 100).toFixed(1)}% presence and ${(patch!.patchWinRate! * 100).toFixed(1)}% win rate across ${patch!.patchGamesTotal} patch games; ${opponentName} has already picked it ${opponentPicks?.count ?? 0} times in this window.`;
      proofMetrics = [
        `${(patch!.patchWinRate! * 100).toFixed(1)}% Patch WR (${patch!.patchOutcomePicks} picks)`,
        `${(patch!.patchPresenceRate * 100).toFixed(1)}% presence (${patch!.patchGamesTotal}G)`,
        `${opponentName}: ${opponentPicks?.count ?? 0} picks / ${opponentBrief.totalDrafts} drafts`,
      ];
      impactScore = 50 + patch!.patchPresenceRate * 100 + (patch!.patchWinRate! - 0.5) * 100;
    }

    return [{
      banChampionId,
      banType,
      comfort: support.comfort,
      patch,
      bestConditional,
      headline,
      reason,
      proofMetrics: proofMetrics.slice(0, 3),
      sampleSize: sampleSize || null,
      confidence: confidenceForSample(sampleSize || null),
      impactScore,
    }];
  }).sort((left, right) => right.impactScore - left.impactScore || left.banChampionId - right.banChampionId);
  const hasCounterOrPatchBan = rankedBanCandidates.some((entry) => entry.banType === 'COUNTER_PROTECTION' || entry.banType === 'PATCH_POWER_DENIAL');
  let comfortDenialKept = 0;
  const diversifiedBans = hasCounterOrPatchBan
    ? rankedBanCandidates.filter((entry) => {
      if (entry.banType !== 'COMFORT_DENIAL') return true;
      comfortDenialKept += 1;
      return comfortDenialKept <= 2;
    })
    : rankedBanCandidates;
  const rankedBansFinal = diversifiedBans
    .slice(0, 3)
    .map((entry, index) => ({
      rank: (index + 1) as 1 | 2 | 3,
      banType: entry.banType,
      banChampionId: entry.banChampionId,
      ...(entry.bestConditional ? { pairedTargetChampionId: entry.bestConditional.target.championId } : {}),
      headline: entry.headline,
      reason: entry.reason,
      proofMetrics: entry.proofMetrics,
      sampleSize: entry.sampleSize,
      confidence: entry.confidence,
      ...(entry.bestConditional ? { conditionalMatchup: entry.bestConditional.split } : {}),
    }));
  const banPriorities = rankedBansFinal;

  const bannedChampionIds = new Set(banPriorities.map((entry) => entry.banChampionId));
  const blindSpotEntry = patchWindow
    ? Object.values(patchByChampion)
      .filter((entry) => championById.has(entry.championId) && !bannedChampionIds.has(entry.championId))
      .filter((entry) => entry.patchTierLabel === 'Patch Power Pick' || entry.patchTierLabel === 'Meta Priority')
      .filter((entry) => !(input.lockedChampionIds ?? []).includes(entry.championId))
      .filter((entry) => {
        const opponentCount = opponentPickCounts.get(entry.championId)?.count ?? 0;
        return opponentBrief.totalDrafts > 0 && opponentCount / opponentBrief.totalDrafts < 0.10;
      })
      .sort((left, right) => right.patchPresenceRate * (right.patchWinRate ?? 0) - left.patchPresenceRate * (left.patchWinRate ?? 0)
        || left.championId - right.championId)[0]
    : undefined;
  const blindSpot: DraftApproachBlindSpot | null = blindSpotEntry ? (() => {
    const championName = championById.get(blindSpotEntry.championId)?.name ?? 'this champion';
    const opponentCount = opponentPickCounts.get(blindSpotEntry.championId)?.count ?? 0;
    return {
      championId: blindSpotEntry.championId,
      headline: `Blind Spot: ${opponentName} has not solved ${championName}`,
      reason: `${championName} carries ${(blindSpotEntry.patchPresenceRate * 100).toFixed(1)}% presence${blindSpotEntry.patchWinRate === null ? '' : ` and ${(blindSpotEntry.patchWinRate * 100).toFixed(1)}% win rate`} across ${blindSpotEntry.patchGamesTotal} games in ${patchWindow?.cohortLabel}, but ${opponentName} has picked it ${opponentCount} time${opponentCount === 1 ? '' : 's'} in ${opponentBrief.totalDrafts} drafts. ${coachedName} should have the answer ready instead of conceding the pick.`,
      proofMetrics: [
        `${(blindSpotEntry.patchPresenceRate * 100).toFixed(1)}% presence · ${blindSpotEntry.patchWinRate === null ? 'WR unavailable' : `${(blindSpotEntry.patchWinRate * 100).toFixed(1)}% patch WR`} (${blindSpotEntry.patchGamesTotal}G)`,
        `${opponentName}: ${opponentCount} picks in ${opponentBrief.totalDrafts} drafts`,
        patchWindow?.cohortLabel ?? 'Patch cohort unavailable',
      ],
      sampleSize: blindSpotEntry.patchGamesTotal,
      confidence: confidenceForSample(blindSpotEntry.patchGamesTotal),
      opponentPickCount: opponentCount,
      opponentDrafts: opponentBrief.totalDrafts,
      patchPresenceRate: blindSpotEntry.patchPresenceRate,
      patchWinRate: blindSpotEntry.patchWinRate,
    };
  })() : null;

  const timingByChampion = new Map(values.earlyPicks.map((entry) => [entry.championId, entry]));
  const makePriorityLock = (entry: DraftApproachChampion): DraftApproachPriorityLock => {
    const champion = championById.get(entry.championId);
    const timing = timingByChampion.get(entry.championId);
    const roleGames = observedRoleGames(coachedTeamProfile, entry.championId, input.coachedTeamBrief.gameIds);
    const roles = roleGames.map(({ role }) => role);
    const outcome = coachedTeamProfile?.championOutcomes?.[entry.championId];
    const teamWinRate = outcome && outcome.weightedGames > 0
      ? outcome.weightedWins / outcome.weightedGames
      : outcome && outcome.games > 0 ? outcome.wins / outcome.games : null;
    const patch = patchByChampion[entry.championId];
    const recommendedPhase = timing
      ? `Historical average team pick ${timing.averagePickSlot.toFixed(1)} / 5 (${timing.count}G)`
      : 'Early pick from the selected team pool';
    const roleLine = roleGames.length > 1
      ? `Flex ${champion?.name ?? 'this champion'} across ${roleGames.map(({ role, games }) => `${role} (${games}G)`).join(' and ')}`
      : roleGames.length === 1 ? `${champion?.name ?? 'This champion'} has appeared in ${roleGames[0].role} (${roleGames[0].games}G)` : null;
    const patchLine = patch
      ? `Patch ${patchWindow?.activePatch ? formatPatchLabel(patchWindow.activePatch) : patchWindow?.patches.map(formatPatchLabel).join(' + ') || 'window'}: ${patch.patchWinRate === null ? 'WR unavailable' : `${(patch.patchWinRate * 100).toFixed(1)}% WR`} · ${(patch.patchPresenceRate * 100).toFixed(1)}% presence (${patch.patchGamesTotal}G)`
      : null;
    const teamLine = teamWinRate === null
      ? `${coachedName}: ${entry.count} picks in ${coachedTeamBrief.totalDrafts} selected-window drafts`
      : `${coachedName}: ${(teamWinRate * 100).toFixed(1)}% recency-weighted WR · ${outcome!.wins}/${outcome!.games} raw games`;
    const proofMetrics = [
      teamLine,
      timing ? `Average team pick ${timing.averagePickSlot.toFixed(1)} / 5 (${timing.count}G)` : `${entry.count} picks · ${coachedTeamBrief.totalDrafts} selected-window drafts`,
      patchLine ?? (roleGames.length ? roleGames.map(({ role, games }) => `${role} ${games}G`).join(' · ') : `${coachedName}: patch strength unavailable`),
    ].slice(0, 3);
    const sampleSize = outcome?.games ?? timing?.count ?? coachedTeamBrief.totalDrafts;
    return {
      championId: entry.championId,
      roles,
      roleGames,
      recommendedPhase,
      headline: roles.length > 1
        ? `${coachedName} should flex ${champion?.name ?? 'this champion'} across ${roles.join(' / ')}`
        : `${coachedName} should lock ${champion?.name ?? 'this champion'} early`,
      reason: `${roleLine ? `${roleLine}. ` : `${coachedName} has recorded ${entry.count} picks of ${champion?.name ?? 'this champion'} in the selected patch window. `}${patchLine ?? 'No global patch-strength row is available for this champion.'}`,
      proofMetrics,
      sampleSize,
      confidence: confidenceForSample(sampleSize),
      teamWinRate,
      teamWinGames: outcome?.games ?? 0,
      strategicRole: roles.length > 1 ? 'FLEX WEAPON' : 'EARLY ANCHOR',
      turnSlot: coachingSide === 'red' ? 'R1/R2' : 'B1',
    };
  };

  let priorityLocksAndFlex: DraftApproachPriorityLock[] = values.priorityPicks.slice(0, 3).map(makePriorityLock);
  for (const opportunity of baitAndCounterOpportunities) {
    const yEntry = values.priorityPicks.find((entry) => entry.championId === opportunity.counterChampionId);
    if (!yEntry) continue;
    const yChampion = championById.get(yEntry.championId);
    const xChampion = championById.get(opportunity.opponentChampionId);
    const yOutcome = coachedTeamProfile?.championOutcomes?.[yEntry.championId];
    const yTeamLine = yOutcome && yOutcome.games > 0
      ? `${coachedName} on ${yChampion?.name ?? 'the counter'}: ${(yOutcome.wins / yOutcome.games * 100).toFixed(1)}% WR (${yOutcome.wins}/${yOutcome.games}G)`
      : `${coachedName}: ${yEntry.count} recorded picks of ${yChampion?.name ?? 'the counter'}`;
    const baitLock: DraftApproachPriorityLock = {
      ...makePriorityLock(yEntry),
      headline: `Leave ${opportunity.opponentPlayerName}'s ${xChampion?.name ?? 'comfort pick'} open — counter on ${opportunity.turnSlot} with ${yChampion?.name ?? 'the counter'}`,
      reason: `${opponentName}'s ${opportunity.opponentPlayerName} has made ${xChampion?.name ?? 'this champion'} a ${opportunity.role} comfort pick (${opportunity.opponentComfortCount ?? '—'} recorded picks). ${coachedName} does not need to spend a ban on it: ${yChampion?.name ?? 'Our counter'} answers it in the same ${opportunity.role} lane on ${opportunity.turnSlot}, after ${opponentName} has committed the pick.`,
      proofMetrics: [
        `${yChampion?.name ?? 'Counter'} ${(opportunity.matchupWinRate * 100).toFixed(1)}% WR into ${xChampion?.name ?? 'comfort pick'} (${opportunity.gamesAgainst}G)`,
        yTeamLine,
        `${opportunity.opponentPlayerName}: ${opportunity.opponentComfortCount ?? '—'} picks on ${xChampion?.name ?? 'this champion'}`,
      ],
      sampleSize: opportunity.gamesAgainst,
      confidence: confidenceForSample(opportunity.gamesAgainst),
      strategicRole: 'BAIT & COUNTER',
      turnSlot: opportunity.turnSlot,
      baitCounter: opportunity,
    };
    const existingIndex = priorityLocksAndFlex.findIndex((entry) => entry.championId === baitLock.championId);
    if (existingIndex >= 0) priorityLocksAndFlex[existingIndex] = baitLock;
    else priorityLocksAndFlex.splice(1, 0, baitLock);
    priorityLocksAndFlex = priorityLocksAndFlex.slice(0, 3);
  }
  priorityLocksAndFlex = priorityLocksAndFlex.map((lock, index) => lock.baitCounter ? lock : {
    ...lock,
    strategicRole: index === 0 ? 'EARLY ANCHOR' : lock.roles.length > 1 ? 'FLEX WEAPON' : 'COMP PAYOFF',
    turnSlot: index === 0
      ? (coachingSide === 'red' ? 'R1/R2' : 'B1')
      : index === 2
        ? (coachingSide === 'red' ? 'R4/R5' : 'B4/B5')
        : (coachingSide === 'red' ? 'R3' : 'B2/B3'),
  });

  const macroPlan = input.coachingSide && input.macroGames
    ? reviewDraftMacroPlan(input.coachingSide, values.priorityPicks.map(({ championId }) => ({ championId, role: '' })), input.macroGames)
    : undefined;
  const objective = macroPlan?.basis === 'draft-champions' ? macroPlan.primary : undefined;
  const winCondition: DraftApproachWinCondition = objective ? {
    headline: `${coachedName} should prioritize ${objective.label.toLowerCase()}`,
    executionNote: `With ${priorityLocksAndFlex[0] ? championById.get(priorityLocksAndFlex[0].championId)?.name : 'the selected priority picks'} in the draft, games securing this objective recorded ${(objective.winRateWhenSecured * 100).toFixed(1)}% wins versus ${(objective.winRateWhenNotSecured * 100).toFixed(1)}% when it was not secured.`,
    proofMetrics: [
      `${objective.winsWhenSecured}/${objective.gamesWhenSecured} wins when secured (${(objective.winRateWhenSecured * 100).toFixed(1)}%)`,
      `${objective.winsWhenNotSecured}/${objective.gamesWhenNotSecured} wins otherwise (${(objective.winRateWhenNotSecured * 100).toFixed(1)}%)`,
      `${macroPlan?.draftMatchedGames ?? 0} games with the selected draft picks`,
    ],
    sampleSize: objective.gamesWhenSecured + objective.gamesWhenNotSecured,
    confidence: confidenceForSample(Math.min(objective.gamesWhenSecured, objective.gamesWhenNotSecured)),
    outcomeBacked: true,
  } : {
    headline: `${coachedName} game plan: keep role options open through the final pick`,
    executionNote: priorityLocksAndFlex[0]
      ? `${coachedName} can open with ${championById.get(priorityLocksAndFlex[0].championId)?.name}; its recorded pick timing and patch results support the early call. Set the final lane and team-fight plan after seeing the opponent's last picks.`
      : `Keep ${coachedName}'s options open until the opponent's composition is visible; no objective comparison is loaded for this draft window.`,
    proofMetrics: [
      `${coachedTeamBrief.totalDrafts} ${coachedName} drafts in ${coachedTeamBrief.patchWindow}`,
      `${priorityLocksAndFlex.length} supported early-lock options`,
      macroPlan ? `${macroPlan.games} games with objective records` : 'Objective game records unavailable',
    ],
    sampleSize: macroPlan?.games ?? coachedTeamBrief.totalDrafts,
    confidence: 'low',
    outcomeBacked: false,
  };

  return {
    keyThreat,
    blindSpot,
    baitAndCounterOpportunities,
    banPriorities,
    priorityLocksAndFlex,
    winCondition,
    analyzedOpponentDrafts: opponentBrief.totalDrafts,
    analyzedCoachedDrafts: coachedTeamBrief.totalDrafts,
  };
}

export function buildDraftApproach(input: DraftApproachInput): DraftApproachResult {
  const { opponentBrief, coachedTeamBrief, opponentProfile, coachedTeamProfile, championById } = input;
  const locked = new Set(input.lockedChampionIds ?? []);
  const opponentPicks = picksFromWindow(opponentBrief.topPicks, championById, opponentProfile, opponentBrief.gameIds)
    .filter((entry) => !locked.has(entry.championId));
  const ownPicks = picksFromWindow(coachedTeamBrief.topPicks, championById, coachedTeamProfile, coachedTeamBrief.gameIds)
    .filter((entry) => !locked.has(entry.championId));
  const ownPickById = new Map(ownPicks.map((entry) => [entry.championId, entry]));
  const contestedPicks = opponentPicks.flatMap((opponent) => {
    const own = ownPickById.get(opponent.championId);
    return own ? [{ ...opponent, opponentCount: opponent.count, coachedTeamCount: own.count }] : [];
  }).sort((left, right) => Math.min(right.opponentCount, right.coachedTeamCount) - Math.min(left.opponentCount, left.coachedTeamCount)
    || left.championId - right.championId).slice(0, 6);
  const hasOpponentEvidence = opponentBrief.totalDrafts > 0 || opponentPicks.length > 0;
  const hasOwnEvidence = coachedTeamBrief.totalDrafts > 0 || ownPicks.length > 0;
  const supportRank: Record<ScoutingSupportLevel, number> = { limited: 0, moderate: 1, strong: 2 };
  const confidence = supportRank[opponentBrief.supportLevel] <= supportRank[coachedTeamBrief.supportLevel]
    ? opponentBrief.supportLevel : coachedTeamBrief.supportLevel;
  const status = hasOpponentEvidence && hasOwnEvidence ? 'ready' : hasOpponentEvidence || hasOwnEvidence ? 'limited' : 'unavailable';
  const earlyPicks = [...coachedTeamBrief.priorityPicks].sort((left, right) => left.averagePickSlot - right.averagePickSlot || right.count - left.count).slice(0, 5);
  const priorityPicks = ownPicks.slice(0, 6).map((entry) => ({
    ...entry,
    roles: observedRoleGames(coachedTeamProfile, entry.championId, coachedTeamBrief.gameIds).map(({ role }) => role),
  }));
  const flexOptions = priorityPicks.filter((entry) => entry.roles.length > 1).slice(0, 6);
  const comfortBanTargets = comfortTargets(opponentProfile, input.opponentRoster, input.opponentPlayerHistory, championById)
    .filter((entry) => !locked.has(entry.championId))
    .map((entry) => {
      const priorRole = input.priorRoleByChampion?.[entry.championId];
      return priorRole ? { ...entry, roles: [priorRole] } : entry;
    });
  const likelyBanPressure = mappedRates(opponentBrief.topBans, championById).filter((entry) => !locked.has(entry.championId)).slice(0, 5);
  const phaseOneBanPressure = banPressureByPhase(input.opponentScoutingGames ?? [], opponentBrief.teamId, 1, 6, championById);
  const phaseTwoBanPressure = banPressureByPhase(input.opponentScoutingGames ?? [], opponentBrief.teamId, 13, 16, championById);
  const keyDenials = mappedRates(opponentBrief.topPicks, championById).filter((entry) => !locked.has(entry.championId)).slice(0, 6)
    .map((entry) => ({ championId: entry.championId, count: entry.count, roles: observedRoleGames(opponentProfile, entry.championId, opponentBrief.gameIds).map(({ role }) => role) }));
  const recurringDuos = opponentBrief.commonDuos.filter((pair) => pair.championIds.every((id) => championById.has(id))).slice(0, 5);
  const opponentRoleEligibility = roleEligibility(opponentPicks);
  const coachedRoleEligibility = roleEligibility(ownPicks);
  const roleEligibilitySummary = DRAFT_ROLES.map((role) => ({
    role,
    opponentChampionCount: opponentRoleEligibility.get(role) || 0,
    opponentPoolSize: Math.min(opponentPicks.length, 6),
    coachedChampionCount: coachedRoleEligibility.get(role) || 0,
    coachedPoolSize: Math.min(ownPicks.length, 6),
  }));
  const banLeader = likelyBanPressure[0];
  const earlyOpponentPick = [...opponentBrief.priorityPicks]
    .filter((entry) => championById.has(entry.championId))
    .sort((left, right) => left.averagePickSlot - right.averagePickSlot || right.count - left.count)[0];
  const lateOpponentPick = [...opponentBrief.savedForLast]
    .filter((entry) => championById.has(entry.championId))
    .sort((left, right) => right.averagePickSlot - left.averagePickSlot || right.count - left.count)[0];
  const sharedPriority = contestedPicks[0];
  const phaseOneLeader = phaseOneBanPressure.candidates[0];
  const phaseTwoLeader = phaseTwoBanPressure.candidates[0];
  const forecastEvidence = [
    banLeader && `recorded ban pressure includes ${championById.get(banLeader.championId)?.name} (${banLeader.count} bans)`,
    phaseOneLeader && `Phase 1 ban history includes ${championById.get(phaseOneLeader.championId)?.name} in ${phaseOneLeader.count} of ${phaseOneBanPressure.indexedDrafts} drafts`,
    phaseTwoLeader && `Phase 2 ban history includes ${championById.get(phaseTwoLeader.championId)?.name} in ${phaseTwoLeader.count} of ${phaseTwoBanPressure.indexedDrafts} drafts`,
    earlyOpponentPick && `early pick history centers on ${championById.get(earlyOpponentPick.championId)?.name} as team pick ${earlyOpponentPick.averagePickSlot.toFixed(1)} of 5`,
    lateOpponentPick && `late pick history includes ${championById.get(lateOpponentPick.championId)?.name} as team pick ${lateOpponentPick.averagePickSlot.toFixed(1)} of 5`,
    sharedPriority && `both teams have recorded priority on ${championById.get(sharedPriority.championId)?.name}`,
  ].filter((entry): entry is string => Boolean(entry));
  const forecastSummary = opponentBrief.totalDrafts === 0
    ? `${input.opponentTeamName || 'The opponent'} has no indexed draft record in this window; use the role and patch reads below to set the opening plan.`
    : `${input.opponentTeamName || 'The opponent'}'s ${opponentBrief.totalDrafts} drafts (${opponentBrief.patchWindow}) show ${forecastEvidence.length > 0 ? forecastEvidence.join('; ') : 'no repeated phase-ban or pick-slot pattern'}. Use these patterns to set the first rotation.`;
  const keyDraftRisks = [
    ...(status !== 'ready' ? [`Only ${opponentBrief.totalDrafts} opponent drafts and ${coachedTeamBrief.totalDrafts} ${input.coachedTeamName || 'team'} drafts are available in this view.`] : []),
    ...(comfortBanTargets.length === 0
      ? [`${input.opponentTeamName || 'The opponent'} has no mapped player-pool record for this roster.`]
      : []),
    ...(Object.keys(input.matchupMatrix?.sameRole ?? {}).length === 0
      ? ['No explicit same-role matchup records are loaded, so no ban is linked to a pick as a counter-protection call.']
      : []),
    ...(!input.macroGames?.length ? ['No objective timeline is loaded for a specific game plan.'] : []),
  ];
  const plan = buildActionPlan(input, { opponentPicks, ownPicks, priorityPicks, earlyPicks, comfortBanTargets, likelyBanPressure });
  const patchStrengthLeaders = input.patchMetaByChampion
    ? Object.values(input.patchMetaByChampion.champions)
      .filter((entry) => entry.patchPickCount + entry.patchBanCount > 0 && !locked.has(entry.championId))
      .sort((left, right) => {
        const tierOrder: Record<PatchChampionMeta['patchTierLabel'], number> = {
          'Patch Power Pick': 0, 'Meta Priority': 1, 'Contested Staple': 2,
          'High Presence · WR unavailable': 3, 'Pocket / Comfort Pick': 4, 'Situational Pick': 5,
        };
        return tierOrder[left.patchTierLabel] - tierOrder[right.patchTierLabel]
          || right.patchPresenceRate - left.patchPresenceRate
          || (right.patchWinRate ?? -1) - (left.patchWinRate ?? -1)
          || left.championId - right.championId;
      })
      .slice(0, 5)
    : [];

  return {
    status,
    confidence,
    opponentDrafts: opponentBrief.totalDrafts,
    coachedTeamDrafts: coachedTeamBrief.totalDrafts,
    patchWindow: input.patchMetaByChampion?.patchWindow ?? opponentBrief.patchWindow,
    forecastSummary,
    likelyBanPressure,
    phaseOneBanPressure,
    phaseTwoBanPressure,
    contestedPicks,
    pickOrderSwingPoints: [...opponentBrief.priorityPicks, ...opponentBrief.savedForLast]
      .filter((entry) => championById.has(entry.championId))
      .sort((left, right) => left.averagePickSlot - right.averagePickSlot || right.count - left.count)
      .slice(0, 8),
    recurringDuos,
    comfortBanTargets,
    duoDisruptions: recurringDuos.slice(0, 3),
    priorityPicks,
    earlyPicks,
    flexOptions,
    keyDenials,
    roleEligibility: roleEligibilitySummary,
    keyDraftRisks,
    plan,
    patchStrength: input.patchMetaByChampion ? {
      patchWindow: input.patchMetaByChampion.patchWindow,
      patchGamesTotal: input.patchMetaByChampion.patchGamesTotal,
      leaders: patchStrengthLeaders,
    } : null,
    counterEvidenceAvailable: plan.banPriorities.some((entry) => entry.banType === 'COUNTER_PROTECTION'),
    winConditionEvidenceAvailable: plan.winCondition.outcomeBacked,
  };
}