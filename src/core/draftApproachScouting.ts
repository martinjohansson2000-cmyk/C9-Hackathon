import type { Champion } from '../types/Champion.ts';
import type { TeamSide } from '../types/Draft.ts';
import type { DraftScoutingGame, DraftTurnHistoryIndex } from '../services/DraftTurnHistory.ts';
import type { PatchBalanceFeed, ChampionPatchPrior, PatchSystemShift } from './patchBalanceFeed.ts';
import { loadPatchBalanceFeed, lookupChampionPatchPrior, lookupPatchBalanceEntry } from './patchBalanceFeed.ts';
import {
  buildPatchMatchupMatrix,
  buildPatchMetaByChampion,
  calculateCumulativePatchAdjustment,
  comparePatchChronology,
  calculateCumulativeSystemExposure,
  decayCumulativePatchAdjustment,
  fitPatchImpactCalibration,
  findMostRecentlyPopulatedPatch,
  formatPatchLabel,
  normalizeMatchupEdge,
  normalizePatchKey,
  parsePatchKey,
  projectPatchMatchupRipples,
  buildPatchExposureEvidence,
  buildPatchItemBuildRates,
  type PatchChampionMeta,
  type PatchImpactCalibration,
  type PatchMatchupMatrix,
  type PatchMetaWindow,
  type PatchSystemExposureProjection,
} from './patchMeta.ts';
import { DRAFT_ROLES, normalizeDraftRole } from './draftCore.ts';
import { tierOneScoutingGames } from './leagueTier.ts';
import { buildDraftApproachSampleLadder, buildTeamPoolSynergyIndex, isExactPickOrderGame, scoutingRolePicksFromProfiles, type DraftApproachSampleLadder, type TeamPoolSynergyEvidence, type WeightedScoutingGame } from './teamScouting.ts';

export type ContributionJob = 'Engage/Frontline' | 'Peel/Disengage' | 'DPS/Carry' | 'Dive/Pick' | 'Poke/Siege' | 'Utility';
export type ContributionDamage = 'AD' | 'AP' | 'Mixed';
export type ContributionPowerCurve = 'Early' | 'Mid' | 'Scaling';
export type ContributionEconomy = 'Blind-Safe' | 'Counter-Pick / Resource';

export interface ChampionContributionProfile {
  teamfightJob: ContributionJob;
  damageProfile: ContributionDamage;
  powerCurve: ContributionPowerCurve;
  draftEconomy: ContributionEconomy;
  contributionTag: string;
}

export interface DraftApproachTeamProfile {
  championRoleGames?: Record<number, Record<string, number>>;
  championRoleGamesByGame?: Record<string, Record<number, Record<string, number>>>;
}

export interface DraftApproachBoardInput {
  index?: DraftTurnHistoryIndex;
  selectedPatch: string;
  ourTeamId?: string;
  opponentTeamId?: string;
  ourTeamName: string;
  opponentTeamName: string;
  coachingSide: TeamSide;
  /** Actual first-pick side for the active game; defaults to the coaching side. Series context only — never scouting data. */
  firstPickSide?: TeamSide;
  /** Champions locked by prior Fearless drafts; excluded from picks/bans in this game. Series context only. */
  lockedChampionIds?: readonly number[];
  ourRegion?: string;
  opponentRegion?: string;
  teamProfiles?: Readonly<Record<string, DraftApproachTeamProfile>>;
  championById: ReadonlyMap<number, Champion>;
  patchBalanceFeed?: PatchBalanceFeed;
}

export interface DraftApproachBoardSample {
  selectedPatch: string;
  selectedPatchGames: number;
  baselinePatch: string;
  usedPatchFallback: boolean;
  ourCurrentPatchGames: number;
  opponentCurrentPatchGames: number;
  ourPreviousPatch: string;
  ourPreviousPatchGames: number;
  opponentPreviousPatch: string;
  opponentPreviousPatchGames: number;
  confidenceLabel: '0G Patch Fallback' | '1–2G Meta + Patch Prior' | '3–5G Early Signal' | '6–14G Actionable' | '15+G High Confidence';
  league: string;
  regionalGames: number;
  globalGames: number;
  patchGapFrom: string;
  patchGapTo: string;
  calibrationMode: PatchImpactCalibration['mode'];
  calibrationPairedPatches: number;
  firstPickSide: TeamSide;
  lockedChampionIds: number[];
}

export interface DraftApproachBanCall {
  rank: 1 | 2 | 3;
  championId: number;
  reasonTag: 'PATCH BUFF' | 'PINCHES POOL' | 'BREAKS DUO' | 'COUNTERS US' | 'GLOBAL META';
  score: number;
  reason: string;
}

export interface DraftApproachOpeningPick {
  championId: number;
  roles: string[];
  score: number;
  availabilityPercent: number;
  blindSafe: boolean;
  contribution: ChampionContributionProfile;
  matchupRipplePp: number;
  systemExposurePp: number;
  teamPoolFitPp: number;
  patchPrior?: ChampionPatchPrior;
}

export interface DraftApproachOpeningOption {
  rank: 1 | 2 | 3;
  score: number;
  label: string;
  picks: DraftApproachOpeningPick[];
  compositionTag: string;
  synergyDeltaPp: number;
}

export interface DraftApproachCounterPivot {
  role: string;
  enemyChampionId: number;
  counterChampionId: number;
  edgePp: number;
  contributionTag: string;
  comfortPicks: number;
}

export interface DraftApproachExpectedBan {
  championId: number;
  count: number;
  rate: number;
  planBPivots: Array<{ role: string; championIds: number[] }>;
}

export interface DraftApproachRoleBrief {
  role: string;
  comfortChampionIds: number[];
  comfortPicks: Array<{ championId: number; picks: number }>;
  /** The opponent's main comfort pick for this role when a prior Fearless draft locked it out. */
  lockedComfort?: { championId: number; picks: number };
  counter?: {
    ownChampionId: number;
    opponentChampionId: number;
    edgePp: number;
    outcomeGames: number;
  };
  pressure?: {
    ownChampionId: number;
    opponentChampionId: number;
    edgePp: number;
    outcomeGames: number;
  };
}

export interface DraftApproachDuoEvidence extends TeamPoolSynergyEvidence {
  lanePair: 'Bot + Support' | 'Mid + Jungle';
}

export interface DraftApproachGamePlan {
  title: string;
  sideLabel: 'Blue Side' | 'Red Side';
  phaseOneBanChampionIds: number[];
  priorityPickChampionIds: number[];
  phaseTwoTargets: Array<{
    ownChampionId: number;
    opponentChampionId: number;
    role: string;
    edgePp: number;
    outcomeGames: number;
  }>;
  rationale: string;
}

export interface DraftApproachBoard {
  thesis: { headline: string; detail: string };
  sample: DraftApproachBoardSample;
  standouts: string[];
  roleBriefs: DraftApproachRoleBrief[];
  ourDuoEvidence: DraftApproachDuoEvidence[];
  opponentDuoEvidence: DraftApproachDuoEvidence[];
  gamePlans: DraftApproachGamePlan[];
  guardrails: { compIdentity: string; damageSplit: string; winCondition: string };
  patchBalance: {
    championPriors: ChampionPatchPrior[];
    systemShifts: readonly PatchSystemShift[];
    priorInfluenceByChampion: Record<number, number>;
    systemExposureByChampion: Record<number, PatchSystemExposureProjection>;
    sourceUrl?: string;
  };
  phaseOneBans: DraftApproachBanCall[];
  expectedEnemyBans: DraftApproachExpectedBan[];
  opening: { side: TeamSide; slotLabel: string; options: DraftApproachOpeningOption[] };
  phaseTwo: { counters: DraftApproachCounterPivot[]; predictedEnemyBans: Array<{ championId: number; count: number; rate: number }> };
  patchMeta: { regional: PatchMetaWindow; global: PatchMetaWindow; matchupMatrix: PatchMatchupMatrix };
}

const ROLE_ORDER = new Map<string, number>(DRAFT_ROLES.map((role, index) => [role, index]));
const NO_PATCH_META: PatchMetaWindow = {
  patches: [], patchWindow: 'Patch data unavailable', cohortLabel: '0 indexed games', leagues: [],
  patchGamesTotal: 0, minimumPatchGames: 3, usedFallback: false, champions: {},
};

const ENGAGE_CHAMPIONS = new Set(['Amumu', 'Alistar', 'Braum', 'Galio', 'Leona', 'Malphite', 'Maokai', 'Nautilus', 'Ornn', 'Rell', 'Sejuani', 'Sion', 'Tahm Kench', 'Zac']);
const PEEL_CHAMPIONS = new Set(['Janna', 'Lulu', 'Milio', 'Renata Glasc', 'Soraka', 'Sona', 'Taric', 'Thresh', 'Braum']);
const CARRY_CHAMPIONS = new Set(['Aphelios', 'Caitlyn', 'Jinx', 'Kai\'Sa', 'Kog\'Maw', 'Sivir', 'Twitch', 'Vayne', 'Veigar', 'Xayah']);
const DIVE_CHAMPIONS = new Set(['Akali', 'Diana', 'Irelia', 'Jarvan IV', 'Katarina', 'Lee Sin', 'Nocturne', 'Rengar', 'Sylas', 'Vi', 'Wukong', 'Yone', 'Zed']);
const POKE_CHAMPIONS = new Set(['Jayce', 'Lux', 'Nidalee', 'Varus', 'Xerath', 'Ziggs', 'Zoe']);
const UTILITY_CHAMPIONS = new Set(['Bard', 'Ivern', 'Nami', 'Rakan', 'Seraphine', 'Yuumi']);
const AP_CHAMPIONS = new Set(['Ahri', 'Annie', 'Aurelion Sol', 'Brand', 'Cassiopeia', 'Evelynn', 'Karthus', 'Kassadin', 'LeBlanc', 'Lillia', 'Morgana', 'Orianna', 'Syndra', 'Taliyah', 'Viktor', 'Vladimir', 'Zoe']);
const AD_CHAMPIONS = new Set(['Aphelios', 'Caitlyn', 'Draven', 'Ezreal', 'Jinx', 'Kalista', 'Lucian', 'Miss Fortune', 'Samira', 'Senna', 'Sivir', 'Tristana', 'Twitch', 'Vayne', 'Xayah']);
const MIXED_CHAMPIONS = new Set(['Akali', 'Corki', 'Gwen', 'Jax', 'Kai\'Sa', 'Kog\'Maw', 'Katarina', 'Varus', 'Yone']);
const SCALING_CHAMPIONS = new Set(['Aphelios', 'Aurelion Sol', 'Jinx', 'Kassadin', 'Kayle', 'Kog\'Maw', 'Senna', 'Sona', 'Veigar', 'Vayne', 'Vladimir']);
const EARLY_CHAMPIONS = new Set(['Draven', 'Elise', 'Jayce', 'Lee Sin', 'Renekton', 'Rek\'Sai', 'Pantheon', 'Talon']);
const BLIND_SAFE_CHAMPIONS = new Set(['Ahri', 'Gnar', 'Gragas', 'Kennen', 'Nautilus', 'Ornn', 'Poppy', 'Rakan', 'Renekton', 'Sejuani', 'Sion', 'Varus']);

function finiteClamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
}

function percentage(value: number): number {
  return finiteClamp(value, 0, 100);
}

function canonicalRoles(roles: readonly string[]): string[] {
  return [...new Set(roles.flatMap((role) => {
    const normalized = normalizeDraftRole(role);
    return normalized ? [normalized] : [];
  }))].sort((left, right) => (ROLE_ORDER.get(left) ?? 99) - (ROLE_ORDER.get(right) ?? 99));
}

export function classifyChampionContribution(champion: Champion, preferredRole?: string): ChampionContributionProfile {
  const name = champion.name;
  const roles = canonicalRoles(preferredRole ? [preferredRole] : champion.roles);
  const primaryRole = roles[0] ?? '';
  const teamfightJob: ContributionJob = ENGAGE_CHAMPIONS.has(name) ? 'Engage/Frontline'
    : PEEL_CHAMPIONS.has(name) ? 'Peel/Disengage'
      : CARRY_CHAMPIONS.has(name) ? 'DPS/Carry'
        : DIVE_CHAMPIONS.has(name) ? 'Dive/Pick'
          : POKE_CHAMPIONS.has(name) ? 'Poke/Siege'
            : UTILITY_CHAMPIONS.has(name) || primaryRole === 'Support' ? 'Utility'
              : primaryRole === 'Top' || primaryRole === 'Jungle' ? 'Engage/Frontline'
                : primaryRole === 'Bot' ? 'DPS/Carry' : 'Dive/Pick';
  const damageProfile: ContributionDamage = MIXED_CHAMPIONS.has(name) ? 'Mixed'
    : AP_CHAMPIONS.has(name) ? 'AP'
      : AD_CHAMPIONS.has(name) ? 'AD'
        : primaryRole === 'Mid' ? 'AP'
          : primaryRole === 'Bot' ? 'AD' : 'Mixed';
  const powerCurve: ContributionPowerCurve = SCALING_CHAMPIONS.has(name) ? 'Scaling'
    : EARLY_CHAMPIONS.has(name) ? 'Early' : 'Mid';
  const draftEconomy: ContributionEconomy = BLIND_SAFE_CHAMPIONS.has(name)
    || (teamfightJob === 'Engage/Frontline' && primaryRole === 'Support')
    ? 'Blind-Safe' : 'Counter-Pick / Resource';
  return {
    teamfightJob,
    damageProfile,
    powerCurve,
    draftEconomy,
    contributionTag: `${teamfightJob.toUpperCase()} · ${damageProfile} · ${powerCurve.toUpperCase()}`,
  };
}

function leagueCode(region?: string): string {
  if (!region) return '';
  const normalized = region.trim().toUpperCase();
  const known = normalized.match(/\b(LCK|LEC|LPL|LCS|LTA)\b/);
  if (known) return known[1];
  if (/KOREA|SOUTH KOREA/.test(normalized)) return 'LCK';
  if (/EUROPE/.test(normalized)) return 'LEC';
  if (/CHINA/.test(normalized)) return 'LPL';
  if (/NORTH AMERICA|UNITED STATES|CANADA/.test(normalized)) return 'LCS';
  if (/BRAZIL|LATIN AMERICA/.test(normalized)) return 'LTA';
  return '';
}

function uniqueGames(games: readonly DraftScoutingGame[]): DraftScoutingGame[] {
  return [...new Map(games.map((game) => [game.gameId, game])).values()];
}

function patchMetaForCohort(
  games: readonly DraftScoutingGame[],
  patchesByRecency: readonly string[],
  patch: string | undefined,
  leagues: readonly string[] = [],
): PatchMetaWindow {
  if (!patch) return NO_PATCH_META;
  const cohort = uniqueGames(games.filter((game) => normalizePatchKey(game.patch) === normalizePatchKey(patch)));
  if (!cohort.length) return { ...NO_PATCH_META, activePatch: patch, patches: [formatPatchLabel(patch)], patchWindow: `Patch ${formatPatchLabel(patch)} · no indexed drafts`, leagues: [...leagues] };
  return buildPatchMetaByChampion(cohort, patchesByRecency, { activePatch: patch, scope: 'current', leagues, minimumPatchGames: 3 });
}

function normalizedRoleCounts(profile: DraftApproachTeamProfile | undefined, championId: number): Array<{ role: string; games: number }> {
  return Object.entries(profile?.championRoleGames?.[championId] ?? {})
    .flatMap(([role, games]) => {
      const canonical = normalizeDraftRole(role);
      return canonical && games > 0 ? [{ role: canonical, games }] : [];
    })
    .sort((left, right) => (ROLE_ORDER.get(left.role) ?? 99) - (ROLE_ORDER.get(right.role) ?? 99) || right.games - left.games);
}

function rolesForChampion(profile: DraftApproachTeamProfile | undefined, champion: Champion): string[] {
  const observed = canonicalRoles(normalizedRoleCounts(profile, champion.id).map(({ role }) => role));
  return observed.length ? observed : canonicalRoles(champion.roles);
}

function gameRoleForChampion(
  profile: DraftApproachTeamProfile | undefined,
  gameId: string,
  championId: number,
): string[] {
  return canonicalRoles(Object.entries(profile?.championRoleGamesByGame?.[gameId]?.[championId] ?? {})
    .filter(([, games]) => games > 0)
    .map(([role]) => role));
}

interface WeightedPickCount {
  championId: number;
  count: number;
  currentCount: number;
  previousCount: number;
  firstSlots: number[];
}

interface TeamSignals {
  teamId?: string;
  ladder: DraftApproachSampleLadder;
  weightedGames: number;
  picks: Map<number, WeightedPickCount>;
}

function aggregateTeamSignals(ladder: DraftApproachSampleLadder, teamId?: string): TeamSignals {
  const picks = new Map<number, WeightedPickCount>();
  const layers: WeightedScoutingGame[] = [...ladder.currentTeamGames, ...ladder.previousTeamGames];
  let weightedGames = 0;
  for (const { game, weight, layer } of layers) {
    if (!teamId) continue;
    const teamPicks = game.actions
      .filter((action) => action.teamId === teamId && action.type === 'pick')
      .sort((left, right) => left.sequenceNumber - right.sequenceNumber)
      .filter((action, index, entries) => entries.findIndex((entry) => entry.championId === action.championId) === index)
      .slice(0, 5);
    if (!teamPicks.length) continue;
    weightedGames += weight;
    teamPicks.forEach((action, index) => {
      const entry = picks.get(action.championId) ?? { championId: action.championId, count: 0, currentCount: 0, previousCount: 0, firstSlots: [] };
      entry.count += weight;
      if (layer === 'current-patch') entry.currentCount += 1;
      else entry.previousCount += 1;
      if (index < 5) entry.firstSlots.push(index + 1);
      picks.set(action.championId, entry);
    });
  }
  return { ladder, teamId, weightedGames, picks };
}

function championPatchRate(meta: PatchMetaWindow, championId: number): number {
  const row = meta.champions[championId];
  return row && meta.patchGamesTotal > 0 ? finiteClamp(row.patchPickCount / (meta.patchGamesTotal * 2), 0, 1) : 0;
}

interface RankedChampion extends DraftApproachOpeningPick {
  weightedCount: number;
  comfortPicks: number;
  weightedRate: number;
  baselineRate: number;
  patchMeta?: PatchChampionMeta;
  priorInfluence: number;
}

function rankedTeamChampions(
  signals: TeamSignals,
  profile: DraftApproachTeamProfile | undefined,
  championById: ReadonlyMap<number, Champion>,
  regionalMeta: PatchMetaWindow,
  globalMeta: PatchMetaWindow,
  patch: string,
  feed: PatchBalanceFeed,
  calibration: PatchImpactCalibration,
  priorReferencePatch: string,
  opponentSignals: TeamSignals,
  opponentProfile: DraftApproachTeamProfile | undefined,
  matchupMatrix: PatchMatchupMatrix,
  matchupRipples: ReadonlyMap<number, { deltaPp: number }>,
  systemExposure: ReadonlyMap<number, PatchSystemExposureProjection>,
  synergyIndex: ReadonlyMap<string, TeamPoolSynergyEvidence>,
  currentPatchTeamGames: number,
): RankedChampion[] {
  const ids = new Set<number>([
    ...signals.picks.keys(),
    ...Object.keys(regionalMeta.champions).map(Number),
    ...Object.keys(globalMeta.champions).map(Number),
    ...Object.entries(feed).filter(([feedPatch]) => comparePatchChronology(normalizePatchKey(feedPatch), patch) <= 0)
      .flatMap(([, entry]) => entry.champions.map(({ championId }) => championId)),
  ]);
  return [...ids].flatMap((championId) => {
    const champion = championById.get(championId);
    if (!champion) return [];
    const row = signals.picks.get(championId);
    const globalAdjustment = decayCumulativePatchAdjustment(calculateCumulativePatchAdjustment(
      feed, calibration, globalMeta.activePatch ?? globalMeta.patches[0] ?? priorReferencePatch, patch, championId,
    ).deltaPp, currentPatchTeamGames);
    const regionalAdjustment = decayCumulativePatchAdjustment(calculateCumulativePatchAdjustment(
      feed, calibration, regionalMeta.activePatch ?? regionalMeta.patches[0] ?? priorReferencePatch, patch, championId,
    ).deltaPp, currentPatchTeamGames);
    const globalRate = finiteClamp(championPatchRate(globalMeta, championId) + globalAdjustment / 100, 0, 1);
    const regionalRate = finiteClamp(championPatchRate(regionalMeta, championId) + regionalAdjustment / 100, 0, 1);
    const regionalGames = regionalMeta.patchGamesTotal > 0 ? 3 : 0;
    const teamProjection = [...signals.ladder.currentTeamGames, ...signals.ladder.previousTeamGames]
      .reduce((sum, sample) => sum + calculateCumulativePatchAdjustment(
        feed, calibration, sample.sourcePatch || normalizePatchKey(sample.game.patch), patch, championId,
      ).deltaPp * sample.weight / 100, 0);
    const weightedGames = signals.weightedGames + regionalGames;
    const weightedCount = finiteClamp((row?.count ?? 0) + teamProjection + regionalRate * regionalGames, 0, weightedGames);
    const weightedRate = finiteClamp((weightedCount + 2 * globalRate) / (weightedGames + 2), 0, 1);
    const prior = lookupChampionPatchPrior(feed, patch, championId);
    const priorInfluence = decayCumulativePatchAdjustment(calculateCumulativePatchAdjustment(
      feed, calibration, priorReferencePatch, patch, championId,
    ).deltaPp, currentPatchTeamGames);
    const patchMeta = globalMeta.champions[championId];
    const roles = rolesForChampion(profile, champion);
    const contribution = classifyChampionContribution(champion, roles[0]);
    const blindSafe = contribution.draftEconomy === 'Blind-Safe';
    const matchupRipplePp = matchupRipples.get(championId)?.deltaPp ?? 0;
    const systemExposurePp = decayCumulativePatchAdjustment(systemExposure.get(championId)?.deltaPp ?? 0, currentPatchTeamGames);
    const relatedPool = [...signals.picks.values()].filter((entry) => entry.championId !== championId && entry.count > 0);
    const poolFitWeight = relatedPool.reduce((sum, entry) => sum + entry.count, 0);
    const teamPoolFitPp = poolFitWeight > 0
      ? finiteClamp(relatedPool.reduce((sum, entry) => {
        const key = [championId, entry.championId].sort((left, right) => left - right).join(':');
        return sum + (synergyIndex.get(key)?.deltaPp ?? 0) * entry.count;
      }, 0) / poolFitWeight, -3, 3)
      : 0;
    const opponentComfort = [...opponentSignals.picks.values()]
      .filter((entry) => entry.count > 0)
      .sort((left, right) => right.count - left.count || left.championId - right.championId)
      .slice(0, 8);
    let counterPenalty = 0;
    for (const enemy of opponentComfort) {
      const enemyChampion = championById.get(enemy.championId);
      if (!enemyChampion) continue;
      const sharedRoles = roles.filter((role) => rolesForChampion(opponentProfile, enemyChampion).includes(role));
      for (const role of sharedRoles) {
        const evidence = matchupMatrix.sameRole[`${role}:${championId}:${enemy.championId}`];
        const ourRate = globalMeta.champions[championId]?.patchWinRate;
        const enemyRate = globalMeta.champions[enemy.championId]?.patchWinRate;
        const edge = normalizeMatchupEdge(evidence?.championWinRate, ourRate, enemyRate, evidence?.outcomeGames ?? 0);
        counterPenalty = Math.max(counterPenalty, -edge);
      }
    }
    const availabilityPercent = percentage(100 - enemyBanRate(championId, opponentSignals.ladder, opponentSignals.teamId));
    const score = percentage(28 + weightedRate * 38 + (patchMeta?.patchPresenceRate ?? 0) * 16
      + (patchMeta?.patchWinRate === null || patchMeta?.patchWinRate === undefined ? 0 : (patchMeta.patchWinRate - 0.5) * 24)
      + (blindSafe ? 7 : 0) + priorInfluence + systemExposurePp + matchupRipplePp + teamPoolFitPp * 0.5
      - Math.min(20, counterPenalty * 1.4)
      - (100 - availabilityPercent) * 0.22);
    return [{
      championId, roles, score, availabilityPercent, blindSafe, contribution, matchupRipplePp, systemExposurePp, teamPoolFitPp,
      ...(prior ? { patchPrior: prior } : {}), weightedCount, comfortPicks: row?.currentCount ?? 0,
      weightedRate, baselineRate: globalRate, ...(patchMeta ? { patchMeta } : {}), priorInfluence,
    }];
  }).sort((left, right) => right.score - left.score || right.weightedCount - left.weightedCount || left.championId - right.championId);
}

function enemyBanRate(championId: number, ladder: DraftApproachSampleLadder, enemyTeamId?: string): number {
  const games = [...ladder.currentTeamGames, ...ladder.previousTeamGames];
  if (!games.length || !enemyTeamId) return 0;
  const denominator = new Set(games.map(({ game }) => game.gameId)).size;
  const banned = new Set(games.filter(({ game }) => game.actions.some((action) => action.teamId === enemyTeamId && action.type === 'ban' && action.championId === championId))
    .map(({ game }) => game.gameId)).size;
  return denominator ? percentage(banned / denominator * 100) : 0;
}

function phaseBanCounts(games: readonly DraftScoutingGame[], teamId: string | undefined, min: number, max: number) {
  if (!teamId) return [] as Array<{ championId: number; count: number; rate: number }>;
  const eligible = uniqueGames(games.filter((game) => isExactPickOrderGame(game) && game.actions.some((action) => action.teamId === teamId)));
  const counts = new Map<number, number>();
  for (const game of eligible) {
    const banned = new Set(game.actions.filter((action) => action.teamId === teamId && action.type === 'ban' && action.sequenceNumber >= min && action.sequenceNumber <= max).map(({ championId }) => championId));
    for (const championId of banned) counts.set(championId, (counts.get(championId) ?? 0) + 1);
  }
  return [...counts.entries()].map(([championId, count]) => ({ championId, count, rate: percentage(count / eligible.length * 100) }))
    .sort((left, right) => right.count - left.count || left.championId - right.championId);
}

function earlyPickRoleCounts(
  games: readonly DraftScoutingGame[],
  teamId: string | undefined,
  profile: DraftApproachTeamProfile | undefined,
): Map<string, Map<number, number>> {
  const counts = new Map<string, Map<number, number>>();
  if (!teamId) return counts;
  for (const game of games) {
    if (!isExactPickOrderGame(game)) continue;
    const picks = game.actions.filter((action) => action.teamId === teamId && action.type === 'pick')
      .sort((left, right) => left.sequenceNumber - right.sequenceNumber).slice(0, 2);
    for (const action of picks) {
      const roles = gameRoleForChampion(profile, game.gameId, action.championId);
      for (const role of roles) {
        const roleCounts = counts.get(role) ?? new Map<number, number>();
        roleCounts.set(action.championId, (roleCounts.get(action.championId) ?? 0) + 1);
        counts.set(role, roleCounts);
      }
    }
  }
  return counts;
}

function countOpponentDuos(games: readonly DraftScoutingGame[], teamId?: string): Map<string, number> {
  const duos = new Map<string, number>();
  if (!teamId) return duos;
  for (const game of games) {
    const picks = [...new Set(game.actions.filter((action) => action.teamId === teamId && action.type === 'pick').map(({ championId }) => championId))];
    if (picks.length < 2) continue;
    for (let left = 0; left < picks.length; left += 1) {
      for (let right = left + 1; right < picks.length; right += 1) {
        const key = [picks[left], picks[right]].sort((a, b) => a - b).join(':');
        duos.set(key, (duos.get(key) ?? 0) + 1);
      }
    }
  }
  return duos;
}

function buildBanCalls(
  opponentSignals: TeamSignals,
  ourChampions: readonly RankedChampion[],
  opponentProfile: DraftApproachTeamProfile | undefined,
  championById: ReadonlyMap<number, Champion>,
  globalMeta: PatchMetaWindow,
  patch: string,
  feed: PatchBalanceFeed,
  matrix: PatchMatchupMatrix,
  duoKeys: ReadonlyMap<string, number>,
  ourTeamName: string,
  lockedChampionIds: ReadonlySet<number> = new Set(),
): DraftApproachBanCall[] {
  const candidates = [...opponentSignals.picks.values()].flatMap((entry) => {
    if (lockedChampionIds.has(entry.championId)) return [];
    const champion = championById.get(entry.championId);
    if (!champion) return [];
    const prior = lookupChampionPatchPrior(feed, patch, entry.championId);
    const meta = globalMeta.champions[entry.championId];
    const roles = rolesForChampion(opponentProfile, champion);
    const breaksDuo = [...duoKeys.entries()].some(([duo, count]) => count >= 2 && duo.split(':').includes(String(entry.championId)));
    let counterThreat = 0;
    for (const own of ourChampions.slice(0, 10)) {
      const ownChampion = championById.get(own.championId);
      if (!ownChampion) continue;
      for (const role of roles.filter((item) => own.roles.includes(item))) {
        const evidence = matrix.sameRole[`${role}:${entry.championId}:${own.championId}`];
        const enemyRate = globalMeta.champions[entry.championId]?.patchWinRate;
        const ourRate = globalMeta.champions[own.championId]?.patchWinRate;
        counterThreat = Math.max(counterThreat, normalizeMatchupEdge(evidence?.championWinRate, enemyRate, ourRate, evidence?.outcomeGames ?? 0));
      }
    }
    const reasonTag: DraftApproachBanCall['reasonTag'] = prior && prior.impactScore > 0.15 ? 'PATCH BUFF'
      : breaksDuo ? 'BREAKS DUO'
        : counterThreat >= 3 ? 'COUNTERS US'
          : entry.count >= 2 ? 'PINCHES POOL'
            : meta && (meta.patchPresenceRate >= 0.35 || (meta.patchWinRate ?? 0) >= 0.54) ? 'GLOBAL META' : 'PINCHES POOL';
    const score = percentage(entry.count * 8 + (prior ? Math.max(0, prior.impactScore) * 20 : 0)
      + (meta?.patchPresenceRate ?? 0) * 28 + Math.max(0, counterThreat) * 1.2 + (breaksDuo ? 9 : 0));
    const reason = reasonTag === 'PATCH BUFF' ? `${champion.name} has a selected-patch ${prior?.coachTag ?? 'balance buff'} prior; treat it as a cold-start signal, not a match result.`
      : reasonTag === 'BREAKS DUO' ? `${champion.name} appears in the opponent's recurring pick pairs; removing it disrupts that recorded pairing.`
        : reasonTag === 'COUNTERS US' ? `${champion.name} has a positive smoothed same-role edge into one of ${ourTeamName}'s recorded options.`
          : reasonTag === 'GLOBAL META' ? `${champion.name} has elevated selected-patch presence or win rate in the indexed global cohort.`
            : `${champion.name} is one of the opponent's repeated picks and can narrow its recorded champion pool.`;
    return [{ championId: champion.id, reasonTag, score, reason }];
  }).sort((left, right) => right.score - left.score || left.championId - right.championId).slice(0, 3);
  return candidates.map((entry, index) => ({ ...entry, rank: (index + 1) as 1 | 2 | 3 }));
}

function makeOpeningOptions(
  candidates: readonly RankedChampion[],
  side: TeamSide,
  synergyIndex: ReadonlyMap<string, TeamPoolSynergyEvidence>,
  firstPickSide: TeamSide = side,
): DraftApproachOpeningOption[] {
  if (side === 'blue') {
    const slot = firstPickSide === 'blue' ? 'B1' : 'B2/B3';
    return candidates.slice(0, 3).map((pick, index) => ({
      rank: (index + 1) as 1 | 2 | 3,
      score: percentage(pick.score),
      label: `${slot} · ${pick.contribution.teamfightJob}`,
      picks: [pick],
      compositionTag: pick.contribution.contributionTag,
      synergyDeltaPp: pick.teamPoolFitPp,
    }));
  }
  const pairs: Array<{ picks: [RankedChampion, RankedChampion]; score: number; compositionTag: string; synergyDeltaPp: number }> = [];
  const pool = candidates.slice(0, 10);
  for (let left = 0; left < pool.length; left += 1) {
    for (let right = left + 1; right < pool.length; right += 1) {
      const one = pool[left];
      const two = pool[right];
      const mixedDamage = one.contribution.damageProfile !== two.contribution.damageProfile
        || one.contribution.damageProfile === 'Mixed' || two.contribution.damageProfile === 'Mixed';
      const frontlineCarry = [one.contribution.teamfightJob, two.contribution.teamfightJob].includes('Engage/Frontline')
        && [one.contribution.teamfightJob, two.contribution.teamfightJob].includes('DPS/Carry');
      const synergyDeltaPp = synergyIndex.get([one.championId, two.championId].sort((leftId, rightId) => leftId - rightId).join(':'))?.deltaPp ?? 0;
      const score = percentage((one.score + two.score) / 2 + (mixedDamage ? 8 : -7) + (frontlineCarry ? 8 : 0) + synergyDeltaPp * 0.5);
      const synergyTag = synergyDeltaPp ? ` · TEAM-POOL FIT ${synergyDeltaPp > 0 ? '+' : ''}${synergyDeltaPp.toFixed(1)} PP` : '';
      const compositionTag = `${one.contribution.teamfightJob} + ${two.contribution.teamfightJob} · ${one.contribution.damageProfile}/${two.contribution.damageProfile}${synergyTag}`;
      pairs.push({ picks: [one, two], score, compositionTag, synergyDeltaPp });
    }
  }
  return pairs.sort((left, right) => right.score - left.score
    || left.picks[0].championId - right.picks[0].championId
    || left.picks[1].championId - right.picks[1].championId)
    .slice(0, 3)
    .map((pair, index) => ({ rank: (index + 1) as 1 | 2 | 3, score: pair.score, label: 'R1 + R2', picks: pair.picks, compositionTag: pair.compositionTag, synergyDeltaPp: pair.synergyDeltaPp }));
}

function buildCounterPivots(
  earlyRoles: Map<string, Map<number, number>>,
  ourCandidates: readonly RankedChampion[],
  championById: ReadonlyMap<number, Champion>,
  globalMeta: PatchMetaWindow,
  matrix: PatchMatchupMatrix,
  lockedChampionIds: ReadonlySet<number> = new Set(),
): DraftApproachCounterPivot[] {
  const pivots: DraftApproachCounterPivot[] = [];
  const earlyBlindPicks = [...earlyRoles.entries()].flatMap(([role, byChampion]) => [...byChampion.entries()].map(([championId, count]) => ({ role, championId, count })))
    .sort((left, right) => right.count - left.count || (ROLE_ORDER.get(left.role) ?? 99) - (ROLE_ORDER.get(right.role) ?? 99) || left.championId - right.championId);
  for (const early of earlyBlindPicks.filter((entry) => !lockedChampionIds.has(entry.championId)).slice(0, 5)) {
    const candidates = ourCandidates.filter((candidate) => candidate.roles.includes(early.role));
    const ranked = candidates.map((candidate) => {
      const evidence = matrix.sameRole[`${early.role}:${candidate.championId}:${early.championId}`];
      const edgePp = normalizeMatchupEdge(
        evidence?.championWinRate,
        globalMeta.champions[candidate.championId]?.patchWinRate,
        globalMeta.champions[early.championId]?.patchWinRate,
        evidence?.outcomeGames ?? 0,
      );
      const champion = championById.get(candidate.championId);
      return { candidate, edgePp, contribution: champion ? classifyChampionContribution(champion, early.role).contributionTag : 'UTILITY · MIXED · MID' };
    }).sort((left, right) => right.edgePp - left.edgePp || right.candidate.score - left.candidate.score || left.candidate.championId - right.candidate.championId);
    const best = ranked[0];
    if (best) pivots.push({
      role: early.role,
      enemyChampionId: early.championId,
      counterChampionId: best.candidate.championId,
      edgePp: finiteClamp(best.edgePp, -100, 100),
      contributionTag: best.contribution,
      comfortPicks: best.candidate.comfortPicks,
    });
  }
  return pivots;
}

function enemyExpectedBans(
  phaseOneBans: ReturnType<typeof phaseBanCounts>,
  ourCandidates: readonly RankedChampion[],
): DraftApproachExpectedBan[] {
  return phaseOneBans.slice(0, 3).map((entry) => {
    const target = ourCandidates.find((candidate) => candidate.championId === entry.championId);
    const planBPivots = (target?.roles ?? []).map((role) => ({
      role,
      championIds: ourCandidates.filter((candidate) => candidate.championId !== entry.championId && candidate.roles.includes(role))
        .slice(0, 2).map(({ championId }) => championId),
    })).filter((pivot) => pivot.championIds.length > 0);
    return { ...entry, planBPivots };
  });
}

function roleEvidenceCount(
  profile: DraftApproachTeamProfile | undefined,
  championId: number,
  role: string,
  signals?: TeamSignals,
): number {
  const normalizedRole = normalizeDraftRole(role);
  if (!normalizedRole) return 0;
  const byGame = profile?.championRoleGamesByGame;
  if (byGame && Object.keys(byGame).length) {
    const gameIds = signals
      ? [...signals.ladder.currentTeamGames, ...signals.ladder.previousTeamGames].map(({ game }) => game.gameId)
      : Object.keys(byGame);
    return gameIds.reduce((total, gameId) => {
      const count = Object.entries(byGame[gameId]?.[championId] ?? {})
        .reduce((sum, [rawRole, games]) => normalizeDraftRole(rawRole) === normalizedRole && Number.isFinite(games)
          ? sum + Math.max(0, games)
          : sum, 0);
      return total + count;
    }, 0);
  }
  return normalizedRoleCounts(profile, championId)
    .find((entry) => entry.role === normalizedRole)?.games ?? 0;
}

function rankedRolePicks(signals: TeamSignals, profile: DraftApproachTeamProfile | undefined, role: string) {
  return [...signals.picks.values()].flatMap((entry) => {
    const roleGames = roleEvidenceCount(profile, entry.championId, role, signals);
    return roleGames > 0 ? [{
      championId: entry.championId,
      picks: entry.currentCount + entry.previousCount,
      weightedPicks: entry.count,
      roleGames,
    }] : [];
  }).sort((left, right) => right.weightedPicks - left.weightedPicks
    || right.roleGames - left.roleGames
    || left.championId - right.championId);
}

function buildRoleBriefs(
  ownSignals: TeamSignals,
  opponentSignals: TeamSignals,
  ownProfile: DraftApproachTeamProfile | undefined,
  opponentProfile: DraftApproachTeamProfile | undefined,
  matrix: PatchMatchupMatrix,
  meta: PatchMetaWindow,
  lockedChampionIds: ReadonlySet<number> = new Set(),
): DraftApproachRoleBrief[] {
  return DRAFT_ROLES.map((role) => {
    const ownPicks = rankedRolePicks(ownSignals, ownProfile, role).filter((entry) => !lockedChampionIds.has(entry.championId));
    const rankedOpponentPicks = rankedRolePicks(opponentSignals, opponentProfile, role);
    const opponentPicks = rankedOpponentPicks.filter((entry) => !lockedChampionIds.has(entry.championId));
    const primaryOpponentPick = rankedOpponentPicks[0];
    const lockedComfort = primaryOpponentPick && lockedChampionIds.has(primaryOpponentPick.championId)
      ? { championId: primaryOpponentPick.championId, picks: primaryOpponentPick.picks }
      : undefined;
    const comparisons = opponentPicks.slice(0, 3).flatMap((opponentPick) => ownPicks.slice(0, 3).flatMap((ownPick) => {
      const evidence = matrix.sameRole[`${role}:${ownPick.championId}:${opponentPick.championId}`];
      if (!evidence || evidence.outcomeGames < 4 || evidence.championWinRate === null) return [];
      const edgePp = normalizeMatchupEdge(
        evidence.championWinRate,
        meta.champions[ownPick.championId]?.patchWinRate,
        meta.champions[opponentPick.championId]?.patchWinRate,
        evidence.outcomeGames,
      );
      if (Math.abs(edgePp) < 2) return [];
      return [{ ownChampionId: ownPick.championId, opponentChampionId: opponentPick.championId, edgePp, outcomeGames: evidence.outcomeGames }];
    }));
    const counter = comparisons.filter((entry) => entry.edgePp > 0)
      .sort((left, right) => right.edgePp - left.edgePp || right.outcomeGames - left.outcomeGames
        || left.ownChampionId - right.ownChampionId || left.opponentChampionId - right.opponentChampionId)[0];
    const pressure = comparisons.filter((entry) => entry.edgePp < 0)
      .sort((left, right) => left.edgePp - right.edgePp || right.outcomeGames - left.outcomeGames
        || left.ownChampionId - right.ownChampionId || left.opponentChampionId - right.opponentChampionId)[0];
    return {
      role,
      comfortChampionIds: opponentPicks.slice(0, 2).map(({ championId }) => championId),
      comfortPicks: opponentPicks.slice(0, 2).map(({ championId, picks }) => ({ championId, picks })),
      ...(lockedComfort ? { lockedComfort } : {}),
      ...(counter ? { counter } : {}),
      ...(pressure ? { pressure } : {}),
    };
  });
}

function buildDuoEvidence(
  games: readonly DraftScoutingGame[],
  teamId: string | undefined,
  profile: DraftApproachTeamProfile | undefined,
  lockedChampionIds: ReadonlySet<number> = new Set(),
): DraftApproachDuoEvidence[] {
  if (!teamId) return [];
  return [...buildTeamPoolSynergyIndex(games, teamId).values()]
    .filter((pair) => pair.championIds.every((championId) => !lockedChampionIds.has(championId)))
    .flatMap((pair) => {
    const leftRoles = DRAFT_ROLES.filter((role) => roleEvidenceCount(profile, pair.championIds[0], role) > 0);
    const rightRoles = DRAFT_ROLES.filter((role) => roleEvidenceCount(profile, pair.championIds[1], role) > 0);
    const botSupport = leftRoles.includes('Bot') && rightRoles.includes('Support')
      || leftRoles.includes('Support') && rightRoles.includes('Bot');
    const midJungle = leftRoles.includes('Mid') && rightRoles.includes('Jungle')
      || leftRoles.includes('Jungle') && rightRoles.includes('Mid');
    const lanePair: DraftApproachDuoEvidence['lanePair'] | undefined = botSupport ? 'Bot + Support' : midJungle ? 'Mid + Jungle' : undefined;
    return lanePair ? [{ ...pair, lanePair }] : [];
  }).sort((left, right) => right.games - left.games || right.deltaPp - left.deltaPp
    || left.championIds[0] - right.championIds[0] || left.championIds[1] - right.championIds[1]).slice(0, 3);
}

function buildGamePlans(input: {
  coachingSide: TeamSide;
  firstPickSide?: TeamSide;
  lockedChampionIds?: ReadonlySet<number>;
  phaseOneBans: readonly DraftApproachBanCall[];
  ownSignals: TeamSignals;
  roleBriefs: readonly DraftApproachRoleBrief[];
  ownDuoEvidence: readonly DraftApproachDuoEvidence[];
  opponentDuoEvidence: readonly DraftApproachDuoEvidence[];
  championById: ReadonlyMap<number, Champion>;
}): DraftApproachGamePlan[] {
  const { coachingSide, phaseOneBans, ownSignals, roleBriefs, ownDuoEvidence, opponentDuoEvidence, championById } = input;
  const firstPickSide = input.firstPickSide ?? coachingSide;
  const hasFirstPick = firstPickSide === coachingSide;
  const locked = input.lockedChampionIds ?? new Set<number>();
  const sideLabel = coachingSide === 'blue' ? 'Blue Side' : 'Red Side';
  const ownPicks = [...ownSignals.picks.values()]
    .filter((entry) => entry.currentCount + entry.previousCount > 0 && championById.has(entry.championId) && !locked.has(entry.championId))
    .sort((left, right) => right.count - left.count || right.currentCount - left.currentCount || left.championId - right.championId);
  const ownComfort = ownPicks.slice(0, 3).map(({ championId }) => championId);
  const priorityBans = phaseOneBans.slice(0, 2).map(({ championId }) => championId);
  const counterTargets = roleBriefs.flatMap((entry) => entry.counter ? [{ role: entry.role, ...entry.counter }] : [])
    .sort((left, right) => right.edgePp - left.edgePp || right.outcomeGames - left.outcomeGames
      || DRAFT_ROLES.indexOf(left.role as typeof DRAFT_ROLES[number]) - DRAFT_ROLES.indexOf(right.role as typeof DRAFT_ROLES[number]))
    .slice(0, 3);
  const selectedDuo = ownDuoEvidence[0];
  const opponentDuo = opponentDuoEvidence[0];
  const bestCounter = counterTargets[0];
  const bestComfort = roleBriefs.find((entry) => entry.comfortChampionIds.length > 0);
  const firstPlanPicks = coachingSide === 'red' && selectedDuo
    ? [...selectedDuo.championIds]
    : [selectedDuo?.championIds[0] ?? ownComfort[0]].filter((championId): championId is number => championId !== undefined);
  const duoBanIds = opponentDuo ? [...opponentDuo.championIds] : priorityBans;
  const matchupPickIds = bestCounter ? [bestCounter.ownChampionId] : ownComfort.slice(0, coachingSide === 'red' ? 2 : 1);
  const slotPlanRationale = coachingSide === 'blue'
    ? hasFirstPick
      ? 'Blue Side has first-pick control at B1. Start with a recorded comfort pick, then keep B4/B5 available for a same-role answer.'
      : 'Red Side picks first, so expect the opening comfort to be taken. Answer with a flexible B2/B3 pair and keep B4/B5 available for a same-role counter.'
    : hasFirstPick
      ? 'Red Side can answer with the R1/R2 pair. Secure recorded comfort there and preserve R5 for a confirmed lane counter.'
      : 'Blue Side picks first, so expect the opening comfort to be gone. Answer with the R1/R2 pair and preserve R5 for a confirmed lane counter.';
  const firstPickClause = coachingSide === 'blue'
    ? hasFirstPick ? 'Take B1 for a recorded comfort before splitting your later lane answers.' : 'Let the first pick reveal a lane, then secure a flexible pair at B2/B3.'
    : hasFirstPick ? 'Use R1/R2 to secure your own proven pairing and keep R5 open.' : 'Answer the B1 opener with a flexible R1/R2 pair and keep R5 open.';
  const poolPlanRationale = opponentDuo
    ? `Their recorded ${opponentDuo.lanePair} pair, ${opponentDuo.championIds.map((id) => championById.get(id)?.name ?? 'an unmapped pick').join(' and ')}, was co-picked in ${opponentDuo.games.toFixed(1)} weighted completed games. Treat it as a preparation signal, not a causal result. ${firstPickClause}`
    : `No repeated Bot–Support or Mid–Jungle pair clears the evidence threshold. Keep bans tied to individually repeated opponent picks instead. ${firstPickClause}`;
  const matchupPlanRationale = bestCounter
    ? `Your ${championById.get(bestCounter.ownChampionId)?.name ?? 'recorded pick'} has a normalized ${bestCounter.edgePp > 0 ? '+' : ''}${bestCounter.edgePp.toFixed(1)} percentage-point edge into ${championById.get(bestCounter.opponentChampionId)?.name ?? 'their comfort'} across ${bestCounter.outcomeGames} same-role outcomes.${coachingSide === 'red' ? ' Keep R5 open to secure that lane answer.' : ' Preserve a late pick slot if the draft allows it.'}`
    : bestComfort
      ? `No same-role matchup has enough completed outcomes to support a counter claim. Build around your recorded ${bestComfort.role} comfort, then ${coachingSide === 'red' ? 'use R1/R2 to answer the revealed lanes and save R5 for a confirmed edge.' : hasFirstPick ? 'use B1 for the proven comfort and preserve a later pick for the revealed lanes.' : 'use B2/B3 for a flexible answer and preserve a later pick for the revealed lanes.'}`
      : `No team pick history is available yet, so draft for flexibility instead of a named comfort: ${coachingSide === 'blue' ? hasFirstPick ? 'use B1 on the most flexible available champion and keep later slots open for the revealed lanes.' : 'let the first pick reveal a lane, then take a flexible B2/B3 pair and keep B4/B5 open.' : hasFirstPick ? 'secure a flexible R1/R2 pair and keep R5 open for the confirmed lane answer.' : 'answer the opener with a flexible R1/R2 pair and keep R5 open for the confirmed lane answer.'}`;
  return [
    {
      title: coachingSide === 'blue'
        ? hasFirstPick ? 'Plan 1: Use first-pick control' : 'Plan 1: Answer the first pick at B2/B3'
        : hasFirstPick ? 'Plan 1: Build the R1/R2 answer pair' : 'Plan 1: Answer B1 with the R1/R2 pair',
      sideLabel,
      phaseOneBanChampionIds: priorityBans,
      priorityPickChampionIds: firstPlanPicks,
      phaseTwoTargets: counterTargets.slice(0, 2),
      rationale: slotPlanRationale,
    },
    {
      title: 'Plan 2: Pinch a narrow pool and disrupt a duo',
      sideLabel,
      phaseOneBanChampionIds: duoBanIds.slice(0, 2),
      priorityPickChampionIds: selectedDuo ? [...selectedDuo.championIds] : ownComfort.slice(0, 2),
      phaseTwoTargets: counterTargets.slice(0, 2),
      rationale: poolPlanRationale,
    },
    {
      title: coachingSide === 'red' ? 'Plan 3: Hold R5 for the lane answer' : 'Plan 3: Protect comfort and punish a lane',
      sideLabel,
      phaseOneBanChampionIds: priorityBans,
      priorityPickChampionIds: matchupPickIds,
      phaseTwoTargets: bestCounter ? [bestCounter] : counterTargets.slice(0, 1),
      rationale: matchupPlanRationale,
    },
  ];
}

function buildStandouts(input: {
  side: TeamSide;
  opponentName: string;
  selectedPatch: string;
  sample: DraftApproachBoardSample;
  ownSignals: TeamSignals;
  opponentSignals: TeamSignals;
  phaseOneBans: readonly DraftApproachBanCall[];
  expectedEnemyBans: readonly DraftApproachExpectedBan[];
  opponentDuoEvidence: readonly DraftApproachDuoEvidence[];
  roleBriefs: readonly DraftApproachRoleBrief[];
  championById: ReadonlyMap<number, Champion>;
}): string[] {
  const { side, opponentName, selectedPatch, sample, ownSignals, opponentSignals, phaseOneBans, expectedEnemyBans, opponentDuoEvidence, roleBriefs, championById } = input;
  const callouts = [side === 'blue'
    ? 'Blue Side has B1 first-pick control; prioritize a confirmed comfort or flexible pick before planning a later counter.'
    : 'Red Side can pair R1/R2 and hold R5 for a confirmed counter; avoid spending the last pick before the lane is clear.'];
  const mostPicked = [...opponentSignals.picks.values()]
    .sort((left, right) => right.count - left.count || left.championId - right.championId)[0];
  if (mostPicked) {
    const count = mostPicked.currentCount + mostPicked.previousCount;
    const source = sample.opponentCurrentPatchGames > 0 ? `the selected-patch sample` : `the latest populated patch sample`;
    callouts.push(`${opponentName}'s most repeated recorded pick in ${source} is ${championById.get(mostPicked.championId)?.name ?? 'an unmapped champion'} (${count} picks).`);
  }
  const edge = roleBriefs.flatMap((entry) => entry.counter ? [{ role: entry.role, ...entry.counter }] : [])
    .sort((left, right) => right.edgePp - left.edgePp || right.outcomeGames - left.outcomeGames)[0];
  if (edge) {
    callouts.push(`Your ${championById.get(edge.ownChampionId)?.name ?? 'recorded pick'} has a sample-damped ${edge.edgePp > 0 ? '+' : ''}${edge.edgePp.toFixed(1)} pp same-role edge into ${championById.get(edge.opponentChampionId)?.name ?? 'their comfort'} (${edge.outcomeGames} outcomes).`);
  }
  const ownChampionIds = new Set(ownSignals.picks.keys());
  const ownThreat = expectedEnemyBans.find(({ championId }) => ownChampionIds.has(championId));
  if (ownThreat) {
    callouts.push(`${championById.get(ownThreat.championId)?.name ?? 'One of your recorded picks'} appears in ${opponentName}'s historical first-phase bans (${ownThreat.count} times); this is a protection watch, not proof of target intent.`);
  }
  const duo = opponentDuoEvidence[0];
  if (duo) {
    callouts.push(`${opponentName}'s ${duo.lanePair} pair ${duo.championIds.map((id) => championById.get(id)?.name ?? 'an unmapped pick').join(' + ')} was recorded together in ${duo.games.toFixed(1)} completed games.`);
  }
  const targetBan = phaseOneBans[0];
  if (targetBan) callouts.push(`The strongest current ban target is ${championById.get(targetBan.championId)?.name ?? 'an unmapped champion'}: ${targetBan.reason}`);
  if (callouts.length < 3) {
    callouts.push(sample.selectedPatchGames === 0
      ? `There are no indexed pro games on patch ${formatPatchLabel(selectedPatch)}; older-patch signals should be treated as limited context.`
      : 'No same-role matchup or recurring duo has enough completed results to support a stronger claim.');
  }
  if (callouts.length < 3) callouts.push('Use the confirmed pick and ban history as preparation, then update the plan as the lobby draft unfolds.');
  return callouts.slice(0, 4);
}

function confidenceLabel(patchGames: number, currentTeamGames: number): DraftApproachBoardSample['confidenceLabel'] {
  if (patchGames === 0) return '0G Patch Fallback';
  if (currentTeamGames <= 2) return '1–2G Meta + Patch Prior';
  if (currentTeamGames <= 5) return '3–5G Early Signal';
  if (currentTeamGames <= 14) return '6–14G Actionable';
  return '15+G High Confidence';
}

function regionGames(games: readonly DraftScoutingGame[], league: string): DraftScoutingGame[] {
  if (!league) return [];
  return games.filter((game) => game.event && new RegExp(`(?:^|[^A-Z0-9])${league}(?:$|[^A-Z0-9])`, 'i').test(game.event));
}

function tierOneTeamProfiles(
  profiles: Readonly<Record<string, DraftApproachTeamProfile>> | undefined,
  eligibleGameIds: ReadonlySet<string>,
): Readonly<Record<string, DraftApproachTeamProfile>> {
  return Object.fromEntries(Object.entries(profiles ?? {}).map(([teamId, profile]) => {
    const championRoleGamesByGame = Object.fromEntries(Object.entries(profile.championRoleGamesByGame ?? {})
      .filter(([gameId]) => eligibleGameIds.has(gameId)));
    const championRoleGames: NonNullable<DraftApproachTeamProfile['championRoleGames']> = {};
    for (const gameRoles of Object.values(championRoleGamesByGame)) {
      for (const [rawChampionId, roles] of Object.entries(gameRoles)) {
        const championId = Number(rawChampionId);
        if (!Number.isSafeInteger(championId) || championId <= 0) continue;
        const totals = championRoleGames[championId] ??= {};
        for (const [role, count] of Object.entries(roles)) {
          if (Number.isFinite(count) && count > 0) totals[role] = (totals[role] ?? 0) + count;
        }
      }
    }
    return [teamId, { championRoleGames, championRoleGamesByGame }];
  }));
}

export function buildDraftApproachBoard(input: DraftApproachBoardInput): DraftApproachBoard {
  const { championById, coachingSide, selectedPatch, ourTeamId, opponentTeamId } = input;
  const firstPickSide = input.firstPickSide ?? coachingSide;
  const lockedChampionIds = [...new Set((input.lockedChampionIds ?? []).filter((championId) => championById.has(championId)))].sort((l, r) => l - r);
  const locked = new Set(lockedChampionIds);
  const sourceIndex = input.index;
  const games = uniqueGames(tierOneScoutingGames(sourceIndex?.scoutingGames));
  const tierOnePatches = new Set(games.flatMap((game) => game.patch ? [normalizePatchKey(game.patch)] : []));
  const index = sourceIndex ? {
    ...sourceIndex,
    scoutingGames: games,
    patchesByRecency: sourceIndex.patchesByRecency.filter((patch) => tierOnePatches.has(normalizePatchKey(patch))),
  } : undefined;
  const eligibleGameIds = new Set(games.map((game) => game.gameId));
  const teamProfiles = tierOneTeamProfiles(input.teamProfiles, eligibleGameIds);
  const selectedPatchLabel = normalizePatchKey(selectedPatch);
  const opponentSide: TeamSide = coachingSide === 'blue' ? 'red' : 'blue';
  const ownProfile = ourTeamId ? teamProfiles[ourTeamId] : undefined;
  const opponentProfile = opponentTeamId ? teamProfiles[opponentTeamId] : undefined;
  const ownLadder = buildDraftApproachSampleLadder(index, ourTeamId, selectedPatchLabel, coachingSide, coachingSide);
  const opponentLadder = buildDraftApproachSampleLadder(index, opponentTeamId, selectedPatchLabel, opponentSide, opponentSide);
  const ownSignals = aggregateTeamSignals(ownLadder, ourTeamId);
  const opponentSignals = aggregateTeamSignals(opponentLadder, opponentTeamId);
  const selectedPatchGames = games.filter((game) => normalizePatchKey(game.patch) === selectedPatchLabel).length;
  const baselinePatch = findMostRecentlyPopulatedPatch(games, selectedPatchLabel) ?? selectedPatchLabel;
  const baselineGames = baselinePatch
    ? games.filter((game) => normalizePatchKey(game.patch) === normalizePatchKey(baselinePatch))
    : [];
  const league = leagueCode(input.ourRegion) || leagueCode(input.opponentRegion);
  const regionalGames = regionGames(games, league);
  const regionalPatch = findMostRecentlyPopulatedPatch(regionalGames, selectedPatchLabel) ?? baselinePatch;
  const regionalMeta = patchMetaForCohort(regionalGames, index?.patchesByRecency ?? [], regionalPatch, league ? [league] : []);
  const globalMeta = patchMetaForCohort(games, index?.patchesByRecency ?? [], baselinePatch);
  const rolePicks = scoutingRolePicksFromProfiles(teamProfiles);
  const matchupMatrix = buildPatchMatchupMatrix(games, rolePicks);
  const feed = input.patchBalanceFeed ?? loadPatchBalanceFeed();
  const calibration = fitPatchImpactCalibration(games, feed);
  const selectedFeedEntry = lookupPatchBalanceEntry(feed, selectedPatchLabel);
  const earlierGames = games.filter((game) => comparePatchChronology(normalizePatchKey(game.patch), selectedPatchLabel) < 0);
  const priorReferencePatch = findMostRecentlyPopulatedPatch(earlierGames) ?? baselinePatch ?? selectedPatchLabel;
  const exposureReferencePatches = [...new Set(games
    .filter((game) => (parsePatchKey(normalizePatchKey(game.patch))?.year ?? 0) >= 2025
      && comparePatchChronology(normalizePatchKey(game.patch), priorReferencePatch) <= 0)
    .map((game) => normalizePatchKey(game.patch)))]
    .filter(Boolean)
    .sort(comparePatchChronology)
    .slice(-3);
  const itemBuildRates = buildPatchItemBuildRates(games, exposureReferencePatches);
  const cumulativePriorIds = new Set(Object.entries(feed)
    .filter(([feedPatch]) => comparePatchChronology(normalizePatchKey(feedPatch), selectedPatchLabel) <= 0
      && comparePatchChronology(normalizePatchKey(feedPatch), priorReferencePatch) > 0)
    .flatMap(([, entry]) => entry.champions.map(({ championId }) => championId)));
  const priorInfluenceByChampion = Object.fromEntries([...cumulativePriorIds]
    .filter((championId) => championById.has(championId))
    .map((championId) => [championId, decayCumulativePatchAdjustment(calculateCumulativePatchAdjustment(
      feed, calibration, priorReferencePatch, selectedPatchLabel, championId,
    ).deltaPp, ownLadder.currentTeamGames.length)]));
  const systemExposureByChampion = calculateCumulativeSystemExposure(
    feed,
    calibration,
    priorReferencePatch,
    selectedPatchLabel,
    buildPatchExposureEvidence(baselineGames, rolePicks, itemBuildRates),
  );
  const directPatchImpacts = new Map<number, number>(Object.entries(priorInfluenceByChampion).map(([id, delta]) => [Number(id), delta]));
  for (const [championId, projection] of systemExposureByChampion) {
    directPatchImpacts.set(championId, (directPatchImpacts.get(championId) ?? 0)
      + decayCumulativePatchAdjustment(projection.deltaPp, ownLadder.currentTeamGames.length));
  }
  const matchupRipples = projectPatchMatchupRipples(games, rolePicks, directPatchImpacts);
  const ownSynergyIndex = buildTeamPoolSynergyIndex(
    [...ownLadder.currentTeamGames, ...ownLadder.previousTeamGames],
    ourTeamId,
  );
  const ourDuoEvidence = buildDuoEvidence(games, ourTeamId, ownProfile, locked);
  const opponentDuoEvidence = buildDuoEvidence(games, opponentTeamId, opponentProfile, locked);
  const ownCandidates = rankedTeamChampions(
    ownSignals, ownProfile, championById, regionalMeta, globalMeta, selectedPatchLabel, feed, calibration, priorReferencePatch,
    opponentSignals, opponentProfile, matchupMatrix, matchupRipples, systemExposureByChampion, ownSynergyIndex, ownLadder.currentTeamGames.length,
  ).filter((candidate) => !locked.has(candidate.championId));
  const duoKeys = countOpponentDuos(baselineGames, opponentTeamId);
  const phaseOneBans = buildBanCalls(opponentSignals, ownCandidates, opponentProfile, championById, globalMeta, selectedPatchLabel, feed, matchupMatrix, duoKeys, input.ourTeamName, locked);
  const openingOptions = makeOpeningOptions(ownCandidates, coachingSide, ownSynergyIndex, firstPickSide);
  const actualGameIds = new Set([...ownLadder.currentTeamGames, ...ownLadder.previousTeamGames].map(({ game }) => game.gameId));
  const selectedGames = games.filter((game) => actualGameIds.has(game.gameId));
  const ownBanHistory = phaseBanCounts(baselineGames, opponentTeamId, 1, 6);
  const phaseTwoBanHistory = phaseBanCounts(baselineGames, opponentTeamId, 13, 16);
  const earlyRoles = earlyPickRoleCounts(selectedGames.length ? selectedGames : baselineGames, opponentTeamId, opponentProfile);
  const counters = buildCounterPivots(earlyRoles, ownCandidates, championById, globalMeta, matchupMatrix, locked);
  const roleBriefs = buildRoleBriefs(ownSignals, opponentSignals, ownProfile, opponentProfile, matchupMatrix, globalMeta, locked);
  const sample: DraftApproachBoardSample = {
    selectedPatch: selectedPatchLabel,
    selectedPatchGames,
    baselinePatch,
    usedPatchFallback: selectedPatchGames === 0 && Boolean(baselinePatch),
    ourCurrentPatchGames: ownLadder.currentTeamGames.length,
    opponentCurrentPatchGames: opponentLadder.currentTeamGames.length,
    ourPreviousPatch: ownLadder.previousPatch ?? '',
    ourPreviousPatchGames: ownLadder.previousTeamGames.length,
    opponentPreviousPatch: opponentLadder.previousPatch ?? '',
    opponentPreviousPatchGames: opponentLadder.previousTeamGames.length,
    confidenceLabel: confidenceLabel(selectedPatchGames, ownLadder.currentTeamGames.length),
    league,
    regionalGames: regionalMeta.patchGamesTotal,
    globalGames: globalMeta.patchGamesTotal,
    patchGapFrom: priorReferencePatch,
    patchGapTo: selectedPatchLabel,
    calibrationMode: calibration.mode,
    calibrationPairedPatches: calibration.pairedPatchCount,
    firstPickSide,
    lockedChampionIds,
  };
  const topPicks = openingOptions[0]?.picks ?? [];
  const pairDamage = topPicks.map(({ contribution }) => contribution.damageProfile);
  const hasAd = pairDamage.includes('AD');
  const hasAp = pairDamage.includes('AP');
  const damageSplit = hasAd && hasAp ? 'AD/AP BALANCED'
    : hasAd ? 'AD LEAN · ADD AP DAMAGE'
      : hasAp ? 'AP LEAN · ADD AD DAMAGE' : 'MIXED DAMAGE · VERIFY DRAFT';
  const compIdentity = topPicks.length > 1
    ? openingOptions[0].compositionTag
    : topPicks[0]?.contribution.teamfightJob === 'DPS/Carry' ? 'FRONTLINE + SCALING CARRY'
      : topPicks[0]?.contribution.teamfightJob === 'Engage/Frontline' ? 'ENGAGE + FOLLOW-UP DAMAGE'
        : 'FLEXIBLE TEAMFIGHT CORE';
  const winCondition = topPicks.some(({ contribution }) => contribution.teamfightJob === 'Engage/Frontline')
    && topPicks.some(({ contribution }) => contribution.teamfightJob === 'DPS/Carry')
    ? 'START FIGHTS ON OUR TERMS · PLAY FRONT TO BACK'
    : counters.length ? `HOLD ${counters[0].role.toUpperCase()} COUNTER FOR PHASE 2`
      : 'KEEP ROLE OPTIONS OPEN THROUGH THE FINAL PICK';
  const bestOption = openingOptions[0];
  const expectedEnemyBans = enemyExpectedBans(ownBanHistory, ownCandidates);
  const gamePlans = buildGamePlans({
    coachingSide,
    firstPickSide,
    lockedChampionIds: locked,
    phaseOneBans,
    ownSignals,
    roleBriefs,
    ownDuoEvidence: ourDuoEvidence,
    opponentDuoEvidence,
    championById,
  });
  const standouts = buildStandouts({
    side: coachingSide,
    opponentName: input.opponentTeamName,
    selectedPatch: selectedPatchLabel,
    sample,
    ownSignals,
    opponentSignals,
    phaseOneBans,
    expectedEnemyBans,
    opponentDuoEvidence,
    roleBriefs,
    championById,
  });
  const thesisHeadline = bestOption
    ? `${input.ourTeamName}: ${bestOption.label} leads with ${bestOption.picks.map(({ championId }) => championById.get(championId)?.name ?? championId).join(' + ')}`
    : `${input.ourTeamName}: preserve role flexibility until draft evidence arrives`;
  const detail = selectedPatchGames === 0
    ? `No indexed games are tagged ${selectedPatchLabel}; using ${baselinePatch || 'no available patch'} as the newest populated patch baseline and showing patch-prior tags only when present.`
    : `${input.ourTeamName} has ${ownLadder.currentTeamGames.length} selected-patch games and ${ownLadder.previousTeamGames.length} half-weight games from ${ownLadder.previousPatch || 'no prior patch'}; ${input.opponentTeamName} has ${opponentLadder.currentTeamGames.length} selected-patch games.`;
  const championPriors = (selectedFeedEntry?.champions ?? []).filter((prior) => championById.has(prior.championId));
  return {
    thesis: { headline: thesisHeadline, detail },
    sample,
    standouts,
    roleBriefs,
    ourDuoEvidence,
    opponentDuoEvidence,
    gamePlans,
    guardrails: { compIdentity, damageSplit, winCondition },
    patchBalance: {
      championPriors,
      systemShifts: selectedFeedEntry?.systemShifts ?? [],
      priorInfluenceByChampion,
      systemExposureByChampion: Object.fromEntries([...systemExposureByChampion]
        .filter(([championId]) => championById.has(championId))
        .map(([championId, projection]) => [championId, {
          ...projection,
          deltaPp: decayCumulativePatchAdjustment(projection.deltaPp, ownLadder.currentTeamGames.length),
        }])),
      ...(selectedFeedEntry?.sourceUrl ? { sourceUrl: selectedFeedEntry.sourceUrl } : {}),
    },
    phaseOneBans,
    expectedEnemyBans,
    opening: { side: coachingSide, slotLabel: coachingSide === 'blue' ? (firstPickSide === 'blue' ? 'BLUE B1' : 'BLUE B2/B3') : 'RED R1 + R2', options: openingOptions },
    phaseTwo: {
      counters,
      predictedEnemyBans: phaseTwoBanHistory.slice(0, 5),
    },
    patchMeta: { regional: regionalMeta, global: globalMeta, matchupMatrix },
  };
}