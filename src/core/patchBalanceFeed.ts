import { formatPatchLabel, normalizePatchKey, parsePatchKey } from './patchMeta.ts';

export type PatchBalanceDirection = 'buff' | 'nerf' | 'rework' | 'system_buff' | 'system_nerf';
export type PatchChangeType = 'base' | 'cooldown' | 'mechanic' | 'system' | 'minor';

export interface ChampionPatchPrior {
  championId: number;
  direction: PatchBalanceDirection;
  /** Editorial impact estimate, normalized to [-1, 1]. */
  impactScore: number;
  /** Short, coach-facing note such as "Q CD BUFF". */
  coachTag: string;
  /** Relative change magnitude; omitted legacy entries retain full editorial weight. */
  changeType?: PatchChangeType;
}

export interface PatchSystemShift {
  direction: 'system_buff' | 'system_nerf' | 'rework';
  impactScore: number;
  coachTag: string;
  changeType?: PatchChangeType;
  itemName?: string;
  /** Optional documented scope; scouting drafts do not contain purchased-item records. */
  affectedChampionIds?: readonly number[];
  affectedRoles?: readonly string[];
}

export interface PatchBalanceEntry {
  champions: readonly ChampionPatchPrior[];
  systemShifts?: readonly PatchSystemShift[];
  sourceUrl?: string;
}

/** Keys use Riot's normalized patch labels (for example `26.24`). */
export type PatchBalanceFeed = Readonly<Record<string, PatchBalanceEntry>>;

const EMPTY_PATCH_BALANCE_FEED: PatchBalanceFeed = Object.freeze({});
const DIRECTION_SET = new Set<PatchBalanceDirection>(['buff', 'nerf', 'rework', 'system_buff', 'system_nerf']);
const CHANGE_TYPE_SET = new Set<PatchChangeType>(['base', 'cooldown', 'mechanic', 'system', 'minor']);
let cachedPatchBalanceFeed: PatchBalanceFeed = EMPTY_PATCH_BALANCE_FEED;

function finiteImpact(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(-1, Math.min(1, value));
  return clamped === 0 ? 0 : clamped;
}

function normalizeTag(tag: string): string {
  return tag.trim().replace(/\s+/g, ' ').slice(0, 40);
}

function normalizeChangeType(value: PatchChangeType | undefined): PatchChangeType | undefined {
  return value && CHANGE_TYPE_SET.has(value) ? value : undefined;
}

function normalizeChampionPrior(prior: ChampionPatchPrior): ChampionPatchPrior | null {
  if (!prior || typeof prior !== 'object' || !Number.isSafeInteger(prior.championId) || prior.championId <= 0
    || !DIRECTION_SET.has(prior.direction) || typeof prior.coachTag !== 'string'
    || !Number.isFinite(prior.impactScore)) return null;
  const coachTag = normalizeTag(prior.coachTag);
  if (!coachTag) return null;
  return { ...prior, impactScore: finiteImpact(prior.impactScore), coachTag, ...(normalizeChangeType(prior.changeType) ? { changeType: normalizeChangeType(prior.changeType) } : {}) };
}

function normalizeSystemShift(shift: PatchSystemShift): PatchSystemShift | null {
  if (!shift || typeof shift !== 'object' || !['system_buff', 'system_nerf', 'rework'].includes(shift.direction)
    || typeof shift.coachTag !== 'string' || !Number.isFinite(shift.impactScore)) return null;
  const coachTag = normalizeTag(shift.coachTag);
  if (!coachTag) return null;
  const affectedChampionIds = [...new Set((shift.affectedChampionIds ?? []).filter((id) => Number.isSafeInteger(id) && id > 0))];
  const affectedRoles = [...new Set((shift.affectedRoles ?? []).map((role) => role.trim()).filter(Boolean))];
  const itemName = shift.itemName?.trim().slice(0, 60) || undefined;
  const changeType = normalizeChangeType(shift.changeType);
  return {
    ...shift,
    impactScore: finiteImpact(shift.impactScore),
    coachTag,
    ...(changeType ? { changeType } : {}),
    ...(itemName ? { itemName } : {}),
    ...(affectedChampionIds.length ? { affectedChampionIds } : {}),
    ...(affectedRoles.length ? { affectedRoles } : {}),
  };
}

export interface PatchBalanceFeedValidationOptions {
  knownChampionIds?: ReadonlySet<number>;
  onWarning?: (message: string) => void;
}

/** Build a normalized, validated registry without mutating its source. */
export function createPatchBalanceFeed(
  entries: Readonly<Record<string, PatchBalanceEntry>>,
  options: PatchBalanceFeedValidationOptions = {},
): PatchBalanceFeed {
  const normalized: Record<string, PatchBalanceEntry> = {};
  const warn = (message: string) => (options.onWarning ?? console.warn)(`Patch balance feed: ${message}`);
  for (const [rawPatch, entry] of Object.entries(entries)) {
    const patch = normalizePatchKey(rawPatch);
    if (!patch || !parsePatchKey(patch)) {
      warn(`excluded unrecognized patch key ${JSON.stringify(rawPatch)}.`);
      continue;
    }
    if (!entry || !Array.isArray(entry.champions)) {
      warn(`excluded malformed entry for ${formatPatchLabel(rawPatch)}.`);
      continue;
    }
    const champions = entry.champions.flatMap((prior) => {
      const clean = normalizeChampionPrior(prior);
      if (!clean) {
        warn(`excluded an invalid champion change in ${patch}.`);
        return [];
      }
      if (options.knownChampionIds && !options.knownChampionIds.has(clean.championId)) {
        warn(`excluded unmapped champion id ${clean.championId} in ${patch}.`);
        return [];
      }
      return [clean];
    });
    const systemShiftRows: readonly PatchSystemShift[] = Array.isArray(entry.systemShifts) ? entry.systemShifts : [];
    if (entry.systemShifts !== undefined && !Array.isArray(entry.systemShifts)) {
      warn(`ignored malformed system changes in ${patch}.`);
    }
    const systemShifts = systemShiftRows.flatMap((shift) => {
      const clean = normalizeSystemShift(shift);
      if (!clean) {
        warn(`excluded an invalid system change in ${patch}.`);
        return [];
      }
      const requestedChampionIds = shift.affectedChampionIds ?? [];
      if (options.knownChampionIds && requestedChampionIds.length) {
        const mappedChampionIds = requestedChampionIds.filter((championId) => options.knownChampionIds!.has(championId));
        if (mappedChampionIds.length !== requestedChampionIds.length) {
          warn(`removed unmapped champion ids from a system change in ${patch}.`);
        }
        if (!mappedChampionIds.length) {
          warn(`excluded a system change with no mapped champions in ${patch}.`);
          return [];
        }
        clean.affectedChampionIds = [...new Set(mappedChampionIds)];
      }
      return [clean];
    });
    const sourceUrl = entry?.sourceUrl?.startsWith('https://') ? entry.sourceUrl : undefined;
    normalized[patch] = {
      champions,
      ...(systemShifts.length ? { systemShifts } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
    };
  }
  return Object.freeze(normalized);
}

const BUILT_IN_PATCH_BALANCE_FEED = createPatchBalanceFeed({
  '26.24': {
    sourceUrl: 'https://www.leagueoflegends.com/en-us/news/game-updates/league-of-legends-patch-26-24-notes',
    champions: [
      { championId: 23, direction: 'nerf', impactScore: -0.45, coachTag: 'PASSIVE AD NERF', changeType: 'mechanic' },
      { championId: 27, direction: 'nerf', impactScore: -0.35, coachTag: 'BASE STAT NERF', changeType: 'base' },
      { championId: 41, direction: 'buff', impactScore: 0.5, coachTag: 'AP RATIO BUFF', changeType: 'mechanic' },
      { championId: 49, direction: 'nerf', impactScore: -0.35, coachTag: 'Q DMG NERF', changeType: 'mechanic' },
      { championId: 54, direction: 'buff', impactScore: 0.5, coachTag: 'E/R TEAMFIGHT BUFF', changeType: 'mechanic' },
      { championId: 61, direction: 'nerf', impactScore: -0.4, coachTag: 'BASE ARMOR NERF', changeType: 'base' },
      { championId: 80, direction: 'buff', impactScore: 0.45, coachTag: 'E ROOT BUFF', changeType: 'mechanic' },
      { championId: 83, direction: 'buff', impactScore: 0.4, coachTag: 'BASE STAT BUFF', changeType: 'base' },
      { championId: 99, direction: 'buff', impactScore: 0.5, coachTag: 'R AP RATIO BUFF', changeType: 'mechanic' },
      { championId: 100, direction: 'buff', impactScore: 0.55, coachTag: 'Q/E AP RATIO BUFF', changeType: 'mechanic' },
      { championId: 130, direction: 'buff', impactScore: 0.6, coachTag: 'Q DMG BUFF', changeType: 'mechanic' },
      { championId: 139, direction: 'nerf', impactScore: -0.5, coachTag: 'W/R COOLDOWN NERF', changeType: 'cooldown' },
      { championId: 140, direction: 'nerf', impactScore: -0.4, coachTag: 'BASE AD NERF', changeType: 'base' },
      { championId: 152, direction: 'buff', impactScore: 0.4, coachTag: 'MID LANE BUFF', changeType: 'base' },
    ],
    systemShifts: [
      { direction: 'system_buff', impactScore: 0.25, coachTag: 'ICEBORN +5 AH', changeType: 'system', itemName: 'Iceborn Gauntlet' },
    ],
  },
});

cachedPatchBalanceFeed = BUILT_IN_PATCH_BALANCE_FEED;

/** Cached registry access; it intentionally has no unverified built-in claims. */
export function loadPatchBalanceFeed(): PatchBalanceFeed {
  return cachedPatchBalanceFeed;
}

/** Add verified feed entries to the in-memory registry for the current app session. */
export function registerPatchBalanceFeed(entries: Readonly<Record<string, PatchBalanceEntry>>): PatchBalanceFeed {
  cachedPatchBalanceFeed = createPatchBalanceFeed({ ...cachedPatchBalanceFeed, ...entries });
  return cachedPatchBalanceFeed;
}

export function lookupPatchBalanceEntry(feed: PatchBalanceFeed, patch: string | undefined | null): PatchBalanceEntry | undefined {
  if (!patch) return undefined;
  const normalizedPatch = formatPatchLabel(patch);
  const entry = Object.entries(feed).find(([key]) => formatPatchLabel(key) === normalizedPatch)?.[1];
  return entry;
}

export function lookupChampionPatchPrior(
  feed: PatchBalanceFeed,
  patch: string | undefined | null,
  championId: number,
): ChampionPatchPrior | undefined {
  return lookupPatchBalanceEntry(feed, patch)?.champions.find((prior) => prior.championId === championId);
}

/** Maximum absolute influence is eight percentage points and fades linearly to zero at 8 games. */
export function calculatePatchPriorInfluence(prior: ChampionPatchPrior | undefined, currentPatchGames: number): number {
  if (!prior || !Number.isFinite(currentPatchGames)) return 0;
  const games = Math.max(0, currentPatchGames);
  const decay = Math.max(0, 1 - games / 8);
  const influence = finiteImpact(prior.impactScore) * 8 * decay;
  return influence === 0 ? 0 : influence;
}