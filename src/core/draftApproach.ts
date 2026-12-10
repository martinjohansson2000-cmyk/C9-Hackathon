import type { Champion } from '../types/Champion.ts';
import type { TeamDraftProfile } from '../services/DraftAnalysis.ts';
import type { DraftScoutingGame } from '../services/DraftTurnHistory.ts';
import type { TeamScoutingBrief, ScoutingChampionPair, ScoutingChampionRate, ScoutingPickTiming, ScoutingSupportLevel } from './teamScouting.ts';
import { DRAFT_ROLES, normalizeDraftRole } from './draftCore.ts';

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
  sampleSupport: 'repeated' | 'low-sample';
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
  counterEvidenceAvailable: false;
  winConditionEvidenceAvailable: false;
}

interface DraftApproachInput {
  opponentBrief: TeamScoutingBrief;
  coachedTeamBrief: TeamScoutingBrief;
  opponentProfile?: TeamDraftProfile;
  coachedTeamProfile?: TeamDraftProfile;
  opponentRoster?: Array<{ playerId: string; role?: string | null }>;
  opponentScoutingGames?: readonly DraftScoutingGame[];
  championById: ReadonlyMap<number, Champion>;
}

function profilePicks(profile: TeamDraftProfile | undefined, championById: ReadonlyMap<number, Champion>): DraftApproachChampion[] {
  return Object.entries(profile?.championPicks ?? {})
    .map(([rawId, count]) => ({ championId: Number(rawId), count, roles: championById.get(Number(rawId))?.roles ?? [] }))
    .filter((entry) => Number.isSafeInteger(entry.championId) && entry.count > 0 && championById.has(entry.championId))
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
  championById: ReadonlyMap<number, Champion>,
): DraftApproachComfortTarget[] {
  const playerPicks = profile?.recentPlayerChampionPicks && Object.keys(profile.recentPlayerChampionPicks).length > 0
    ? profile.recentPlayerChampionPicks : profile?.playerChampionPicks;
  if (!playerPicks) return [];
  const roleByPlayer = new Map((roster ?? []).map((player) => [player.playerId, player.role || null]));
  return Object.entries(playerPicks).flatMap(([playerId, picks]) => {
    const top = Object.entries(picks)
      .map(([id, count]) => ({ championId: Number(id), count, roles: championById.get(Number(id))?.roles ?? [] }))
      .filter((entry) => Number.isSafeInteger(entry.championId) && entry.count > 0 && championById.has(entry.championId))
      .sort((left, right) => right.count - left.count || left.championId - right.championId)
      .slice(0, 2);
    const playerGames = profile?.playerGameCounts?.[playerId] ?? profile?.weightedPlayerGames?.[playerId] ?? null;
    const playerName = profile?.playerNames?.[playerId] || playerId;
    return top.map((entry) => ({
      ...entry,
      playerId,
      playerName,
      playerGames: typeof playerGames === 'number' ? playerGames : null,
      role: roleByPlayer.get(playerId) ?? null,
      sampleSupport: entry.count >= 3 ? 'repeated' as const : 'low-sample' as const,
    }));
  }).sort((left, right) => right.count - left.count || left.playerId.localeCompare(right.playerId) || left.championId - right.championId)
    .slice(0, 8);
}

export function buildDraftApproach(input: DraftApproachInput): DraftApproachResult {
  const { opponentBrief, coachedTeamBrief, opponentProfile, coachedTeamProfile, championById } = input;
  const opponentPicks = profilePicks(opponentProfile, championById);
  const ownPicks = profilePicks(coachedTeamProfile, championById);
  const ownPickById = new Map(ownPicks.map((entry) => [entry.championId, entry]));
  const contestedPicks = opponentPicks.flatMap((opponent) => {
    const own = ownPickById.get(opponent.championId);
    return own ? [{ ...opponent, opponentCount: opponent.count, coachedTeamCount: own.count }] : [];
  }).sort((left, right) => Math.min(right.opponentCount, right.coachedTeamCount) - Math.min(left.opponentCount, left.coachedTeamCount)
    || left.championId - right.championId).slice(0, 6);
  const confidence = opponentBrief.supportLevel;
  const hasOpponentEvidence = opponentBrief.totalDrafts > 0 || opponentPicks.length > 0;
  const hasOwnEvidence = coachedTeamBrief.totalDrafts > 0 || ownPicks.length > 0;
  const status = hasOpponentEvidence && hasOwnEvidence ? 'ready' : hasOpponentEvidence || hasOwnEvidence ? 'limited' : 'unavailable';
  const earlyPicks = [...coachedTeamBrief.priorityPicks].sort((left, right) => left.averagePickSlot - right.averagePickSlot || right.count - left.count).slice(0, 5);
  const priorityPicks = ownPicks.slice(0, 6);
  const flexOptions = ownPicks.filter((entry) => entry.roles.length > 1).slice(0, 6);
  const comfortBanTargets = comfortTargets(opponentProfile, input.opponentRoster, championById);
  const likelyBanPressure = mappedRates(opponentBrief.topBans, championById).slice(0, 5);
  const phaseOneBanPressure = banPressureByPhase(input.opponentScoutingGames ?? [], opponentBrief.teamId, 1, 6, championById);
  const phaseTwoBanPressure = banPressureByPhase(input.opponentScoutingGames ?? [], opponentBrief.teamId, 13, 16, championById);
  const keyDenials = mappedRates(opponentBrief.topPicks, championById).slice(0, 6)
    .map((entry) => ({ championId: entry.championId, count: entry.count, roles: championById.get(entry.championId)?.roles ?? [] }));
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
    .sort((left, right) => left.averagePickSlot - right.averagePickSlot || right.count - left.count)[0];
  const lateOpponentPick = [...opponentBrief.savedForLast]
    .sort((left, right) => right.averagePickSlot - left.averagePickSlot || right.count - left.count)[0];
  const sharedPriority = contestedPicks[0];
  const phaseOneLeader = phaseOneBanPressure.candidates[0];
  const phaseTwoLeader = phaseTwoBanPressure.candidates[0];
  const forecastEvidence = [
    banLeader && `recorded ban pressure includes ${championById.get(banLeader.championId)?.name} (${banLeader.count} bans)`,
    phaseOneLeader && `Phase 1 ban history includes ${championById.get(phaseOneLeader.championId)?.name} in ${phaseOneLeader.count} of ${phaseOneBanPressure.indexedDrafts} drafts`,
    phaseTwoLeader && `Phase 2 ban history includes ${championById.get(phaseTwoLeader.championId)?.name} in ${phaseTwoLeader.count} of ${phaseTwoBanPressure.indexedDrafts} drafts`,
    earlyOpponentPick && `early pick history centers on ${championById.get(earlyOpponentPick.championId)?.name} at pick ${earlyOpponentPick.averagePickSlot.toFixed(1)} of 10`,
    lateOpponentPick && `late pick history includes ${championById.get(lateOpponentPick.championId)?.name} at pick ${lateOpponentPick.averagePickSlot.toFixed(1)} of 10`,
    sharedPriority && `both teams have recorded priority on ${championById.get(sharedPriority.championId)?.name}`,
  ].filter((entry): entry is string => Boolean(entry));
  const forecastSummary = opponentBrief.totalDrafts === 0
    ? 'No indexed opponent drafts are available in this window, so I cannot summarize phase-specific ban pressure or pick-order tendencies.'
    : `Across ${opponentBrief.totalDrafts} indexed opponent drafts (${opponentBrief.patchWindow}), ${forecastEvidence.length > 0 ? forecastEvidence.join('; ') : 'no repeated ban or pick-slot tendency meets the sample threshold'}. These are historical signals, not forecasts of the next action.`;
  const keyDraftRisks = [
    ...(status !== 'ready' ? [`Coverage is ${status}; treat the available history as limited support.`] : []),
    ...(comfortBanTargets.length === 0
      ? ['Player-level comfort targets are unavailable for the selected opponent roster.']
      : []),
    'Phase splits describe when bans were recorded, not coach-stated motives or intent.',
    'Champion counter matchups, blind-pick safety, and draft win conditions are not validated by these frequency tables.',
  ];

  return {
    status,
    confidence,
    opponentDrafts: opponentBrief.totalDrafts,
    coachedTeamDrafts: coachedTeamBrief.totalDrafts,
    patchWindow: opponentBrief.patchWindow,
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
    counterEvidenceAvailable: false,
    winConditionEvidenceAvailable: false,
  };
}