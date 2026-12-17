import { comparePatchChronology, formatPatchLabel, parsePatchKey } from './patchMeta.ts';

export const RIOT_PATCH_VERSIONS_URL = 'https://ddragon.leagueoflegends.com/api/versions.json';

// Historic patch-note releases and gaps as documented by the League Wiki's
// Patch History and linked annual archives; IDs are explicit, not generated.
export const HISTORICAL_PATCHES = [
  '0.8.21.110', '0.8.22.115', '0.9.22.4', '0.9.22.7', '0.9.22.9',
  '0.9.22.15', '0.9.22.16', '0.9.22.18', '0.9.25.21', '0.9.25.24', '0.9.25.34',
  '1.0.0.32', '1.0.0.52', '1.0.0.58', '1.0.0.61', '1.0.0.63',
  '1.0.0.70', '1.0.0.72', '1.0.0.74', '1.0.0.75', '1.0.0.79', '1.0.0.81',
  '1.0.0.82', '1.0.0.83', '1.0.0.85', '1.0.0.86', '1.0.0.87', '1.0.0.94', '1.0.0.94b',
  '1.0.0.96', '1.0.0.97', '1.0.0.98', '1.0.0.99', '1.0.0.100', '1.0.0.101',
  '1.0.0.102', '1.0.0.103', '1.0.0.104', '1.0.0.105', '1.0.0.106', '1.0.0.107',
  '1.0.0.108', '1.0.0.109', '1.0.0.110', '1.0.0.111', '1.0.0.112', '1.0.0.113',
  '1.0.0.114', '1.0.0.115', '1.0.0.116', '1.0.0.118', '1.0.0.118b', '1.0.0.119',
  '1.0.0.120', '1.0.0.121', '1.0.0.122', '1.0.0.123', '1.0.0.124', '1.0.0.125',
  '1.0.0.126', '1.0.0.127', '1.0.0.128', '1.0.0.129', '1.0.0.130', '1.0.0.131',
  '1.0.0.132', '1.0.0.133', '1.0.0.134', '1.0.0.135', '1.0.0.136', '1.0.0.138',
  '1.0.0.139', '1.0.0.140', '1.0.0.140b', '1.0.0.141', '1.0.0.142', '1.0.0.143',
  '1.0.0.144', '1.0.0.145', '1.0.0.146', '1.0.0.147', '1.0.0.147b', '1.0.0.148',
  '1.0.0.149', '1.0.0.150', '1.0.0.151', '1.0.0.152', '1.0.0.153', '1.0.0.154',
  '3.01', '3.02', '3.03', '3.04', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10',
  '3.10a', '3.11', '3.12', '3.13', '3.14', '3.15',
];

/** Normalize Riot Data Dragon's version index to distinct League patch labels. */
export function parseRiotPatchVersions(versions: unknown): string[] {
  if (!Array.isArray(versions)) return [];

  const patches = new Set<string>();
  for (const version of versions) {
    if (typeof version !== 'string') continue;

    const earlyBuild = version.match(/^v?0\.(151|152|153|154)\.\d+$/i);
    if (earlyBuild) {
      patches.add(`1.0.0.${earlyBuild[1]}`);
      continue;
    }

    const legacyPatch = version.match(/^v?lolpatch_(\d{1,2})\.(\d{1,2})$/i);
    if (legacyPatch) {
      const patch = formatPatchLabel(version);
      if (parsePatchKey(patch)) patches.add(patch);
      continue;
    }

    const release = version.match(/^v?(\d{1,2})\.(\d{1,2})\.\d+(?:\.\d+)*$/i);
    if (!release || Number(release[1]) < 3) continue;
    const patch = formatPatchLabel(`${release[1]}.${release[2]}`);
    if (parsePatchKey(patch)) patches.add(patch);
  }

  return [...patches].sort((left, right) => comparePatchChronology(right, left));
}

/** Merge patch sources into one canonical, deduplicated, newest-first setup catalog. */
export function mergePatchCatalogs(...sources: readonly (readonly string[])[]): string[] {
  const patches = new Set<string>();
  for (const source of sources) {
    for (const patch of source) {
      const label = formatPatchLabel(patch);
      if (label && parsePatchKey(label)) patches.add(label);
    }
  }
  return [...patches].sort((left, right) => comparePatchChronology(right, left));
}