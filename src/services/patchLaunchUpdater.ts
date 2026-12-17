import { comparePatchChronology, CURRENT_LIVE_PATCH, formatPatchLabel, parsePatchKey } from '../core/patchMeta.ts';
import { parseRiotPatchVersions, RIOT_PATCH_VERSIONS_URL } from '../core/riotPatchCatalog.ts';

export const PATCH_LAUNCH_CACHE_KEY = 'rift-draft.patch-catalog.v1';

export interface PatchLaunchCache {
  latestPatch: string;
  ddragonVersion?: string;
  patches: string[];
  checkedAt: string;
}

export interface PatchLaunchResult {
  status: 'updated' | 'current' | 'offline';
  latestPatch?: string;
  previousPatch?: string;
  ddragonVersion?: string;
  patches: string[];
  isNewPatch: boolean;
}

export interface PatchCatalogStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Advance only a selector that is still tracking the previously seen latest patch. */
export function resolveLatestPatchSelection(
  currentSelection: string,
  latestPatch: string,
  previouslySeenPatch: string,
  followsLatestPatch: boolean,
): string {
  return followsLatestPatch && formatPatchLabel(currentSelection) === formatPatchLabel(previouslySeenPatch)
    ? formatPatchLabel(latestPatch)
    : currentSelection;
}

type PatchVersionFetcher = (input: string, init?: RequestInit) => Promise<Response>;

function safeBrowserStorage(): PatchCatalogStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function validDdragonVersion(version: unknown): version is string {
  return typeof version === 'string' && /^\d{1,2}\.\d+\.\d+(?:\.\d+)*$/.test(version);
}

export function readPatchLaunchCache(storage = safeBrowserStorage()): PatchLaunchCache | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PATCH_LAUNCH_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PatchLaunchCache>;
    const patches = Array.isArray(parsed.patches)
      ? [...new Set(parsed.patches.flatMap((patch) => {
        if (typeof patch !== 'string' || !parsePatchKey(patch)) return [];
        return [formatPatchLabel(patch)];
      }))].sort((left, right) => comparePatchChronology(right, left))
      : [];
    const latestPatch = typeof parsed.latestPatch === 'string' && parsePatchKey(parsed.latestPatch)
      ? formatPatchLabel(parsed.latestPatch)
      : patches[0];
    if (!latestPatch) return null;
    return {
      latestPatch,
      ...(validDdragonVersion(parsed.ddragonVersion) ? { ddragonVersion: parsed.ddragonVersion } : {}),
      patches: patches.length ? patches : [latestPatch],
      checkedAt: typeof parsed.checkedAt === 'string' ? parsed.checkedAt : '',
    };
  } catch {
    return null;
  }
}

function persistPatchLaunchCache(cache: PatchLaunchCache, storage = safeBrowserStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(PATCH_LAUNCH_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Storage is optional; the current launch still uses the fetched catalog.
  }
}

/** Fetches the patch catalog with a hard timeout and updates its optional local cache. */
export async function checkPatchLaunch(
  fetcher: PatchVersionFetcher = globalThis.fetch,
  storage = safeBrowserStorage(),
  timeoutMs = 2500,
): Promise<PatchLaunchResult> {
  const cached = readPatchLaunchCache(storage);
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timeoutId = setTimeout(() => {
        controller.abort();
        reject(new Error('Data Dragon patch lookup timed out'));
      }, Math.max(1, timeoutMs));
    });
    const payload = await Promise.race([
      fetcher(RIOT_PATCH_VERSIONS_URL, { signal: controller.signal }).then((response) => {
        if (!response.ok) throw new Error(`Data Dragon patch lookup returned ${response.status}`);
        return response.json() as Promise<unknown>;
      }),
      timeout,
    ]);
    const patches = parseRiotPatchVersions(payload);
    if (!patches.length) throw new Error('Data Dragon patch lookup returned no valid versions');
    const rawLatest = Array.isArray(payload) ? payload.find((version) => typeof version === 'string' && parseRiotPatchVersions([version]).includes(patches[0])) : undefined;
    const ddragonVersion = validDdragonVersion(rawLatest) ? rawLatest : undefined;
    const previousPatch = cached?.latestPatch;
    const comparisonPatch = previousPatch ?? CURRENT_LIVE_PATCH;
    const isNewPatch = comparePatchChronology(patches[0], comparisonPatch) > 0;
    const nextCache: PatchLaunchCache = {
      latestPatch: patches[0],
      ...(ddragonVersion ? { ddragonVersion } : cached?.ddragonVersion ? { ddragonVersion: cached.ddragonVersion } : {}),
      patches,
      checkedAt: new Date().toISOString(),
    };
    persistPatchLaunchCache(nextCache, storage);
    return {
      status: isNewPatch ? 'updated' : 'current',
      latestPatch: nextCache.latestPatch,
      ...(previousPatch ? { previousPatch } : {}),
      ...(nextCache.ddragonVersion ? { ddragonVersion: nextCache.ddragonVersion } : {}),
      patches,
      isNewPatch,
    };
  } catch {
    return {
      status: 'offline',
      ...(cached?.latestPatch ? { latestPatch: cached.latestPatch } : {}),
      ...(cached?.latestPatch ? { previousPatch: cached.latestPatch } : {}),
      ...(cached?.ddragonVersion ? { ddragonVersion: cached.ddragonVersion } : {}),
      patches: cached?.patches ?? [],
      isNewPatch: false,
    };
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}