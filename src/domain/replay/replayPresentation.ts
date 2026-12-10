import type { Champion } from '../../types/Champion.ts';
import type { SummonerSpellSnapshot } from './InventoryTracker.ts';
import { dataDragonVersionForPatch } from './itemIconCatalog.ts';

function normalizeChampionName(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function resolveReplayChampion(championId: string | undefined, championName: string | undefined, champions: Champion[]): Champion | undefined {
  if (championId) {
    const byGridId = champions.find((champion) => champion.gridId === championId || String(champion.id) === championId);
    if (byGridId) return byGridId;
  }
  if (!championName) return undefined;
  const normalizedName = normalizeChampionName(championName);
  return champions.find((champion) => normalizeChampionName(champion.name) === normalizedName);
}

const SUMMONER_SPELL_KEYS = new Map<string, string>([
  ['1', 'SummonerBoost'], ['3', 'SummonerExhaust'], ['4', 'SummonerFlash'], ['6', 'SummonerHaste'],
  ['7', 'SummonerHeal'], ['11', 'SummonerSmite'], ['12', 'SummonerTeleport'], ['13', 'SummonerMana'],
  ['14', 'SummonerDot'], ['21', 'SummonerBarrier'], ['32', 'SummonerSnowball'],
  ['barrier', 'SummonerBarrier'], ['cleanse', 'SummonerBoost'], ['exhaust', 'SummonerExhaust'],
  ['flash', 'SummonerFlash'], ['ghost', 'SummonerHaste'], ['heal', 'SummonerHeal'], ['ignite', 'SummonerDot'],
  ['clarity', 'SummonerMana'], ['smite', 'SummonerSmite'], ['teleport', 'SummonerTeleport'], ['mark', 'SummonerSnowball'],
]);

export function getSummonerSpellIconUrl(spell: SummonerSpellSnapshot, patch: string | undefined, fallbackVersion: string): string | null {
  const rawId = spell.id?.trim();
  const key = rawId && /^Summoner[A-Za-z0-9_]+$/.test(rawId)
    ? rawId
    : SUMMONER_SPELL_KEYS.get(rawId?.toLowerCase() || '')
      ?? SUMMONER_SPELL_KEYS.get(normalizeChampionName(spell.name || ''));
  if (!key) return null;
  const version = dataDragonVersionForPatch(patch, fallbackVersion);
  return `https://ddragon.leagueoflegends.com/cdn/${version}/img/spell/${key}.png`;
}