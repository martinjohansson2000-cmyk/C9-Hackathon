import type { Champion } from '../types/Champion';
import type { SyntheticEvent } from 'react';

const DEFAULT_DDRAGON_VERSION = '16.19.1';
const DDRAGON_VERSIONS_URL = 'https://ddragon.leagueoflegends.com/api/versions.json';
const ICON_ALIASES: Record<string, string> = {
  'Aurelion Sol': 'AurelionSol',
  "Bel'Veth": 'Belveth',
  "Cho'Gath": 'Chogath',
  'Dr. Mundo': 'DrMundo',
  Fiddlesticks: 'FiddleSticks',
  'Jarvan IV': 'JarvanIV',
  "Kai'Sa": 'Kaisa',
  "Kha'Zix": 'Khazix',
  "Kog'Maw": 'KogMaw',
  LeBlanc: 'Leblanc',
  'Lee Sin': 'LeeSin',
  'Master Yi': 'MasterYi',
  'Miss Fortune': 'MissFortune',
  'Nunu & Willump': 'Nunu',
  "Rek'Sai": 'RekSai',
  'Renata Glasc': 'Renata',
  'Tahm Kench': 'TahmKench',
  'Twisted Fate': 'TwistedFate',
  "Vel'Koz": 'Velkoz',
  Wukong: 'MonkeyKing',
  'Xin Zhao': 'XinZhao',
  "K'Sante": 'KSante',
};

let ddragonVersion = DEFAULT_DDRAGON_VERSION;

export function getDataDragonVersion(): string {
  return ddragonVersion;
}

// Cache for resolved champion image URLs to avoid repeated lookups
const imageCache = new Map<string, string>();

export function getChampionIconUrls(champion: Champion): string[] {
  const cacheKey = `${ddragonVersion}:${champion.id}:${champion.name}`;
  const cached = imageCache.get(cacheKey);
  if (cached) return [cached, ...getImageNames(champion).slice(1).map((name) => getIconUrl(name))];
  const urls = getImageNames(champion).map((name) => getIconUrl(name));
  if (urls[0]) imageCache.set(cacheKey, urls[0]);
  return urls;
}

function getImageNames(champion: Champion) {
  const imageField = champion.image?.replace(/\.png$/i, '');
  return [...new Set([getChampionImageKey(champion), champion.name, imageField].filter((value): value is string => !!value))];
}

export function getChampionImageKey(champion: Pick<Champion, 'name' | 'image'>): string {
  return ICON_ALIASES[champion.name] || champion.name;
}

function getIconUrl(imageName: string) {
  return `https://ddragon.leagueoflegends.com/cdn/${ddragonVersion}/img/champion/${imageName}.png`;
}

export function getChampionIconUrl(champion: Champion): string {
  return getChampionIconUrls(champion)[0] || '';
}

export function getChampionIconUrlForVersion(champion: Champion, version: string): string {
  const imageName = getChampionImageKey(champion);
  return version ? `https://ddragon.leagueoflegends.com/cdn/${version}/img/champion/${imageName}.png` : getChampionIconUrl(champion);
}

export function getChampionSplashUrl(champion: Champion): string {
  const imageName = getImageNames(champion)[0];
  return `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${imageName}_0.jpg`;
}

export function handleChampionIconError(event: SyntheticEvent<HTMLImageElement>, champion: Champion) {
  const image = event.currentTarget;
  const currentIndex = Number(image.dataset.fallbackIndex || 0);
  const candidates = getChampionIconUrls(champion);
  const nextIndex = currentIndex + 1;
  if (nextIndex < candidates.length) {
    image.dataset.fallbackIndex = String(nextIndex);
    image.src = candidates[nextIndex];
    return;
  }
  image.dataset.imageFailed = 'true';
  image.style.display = 'none';
  image.parentElement?.setAttribute('data-champion-initial', champion.name.charAt(0));
}

export class ChampionService {
  private data: Champion[] = [];

  async loadChampions(): Promise<Champion[]> {
    try {
      const response = await fetch('/data/champions.json');
      if (!response.ok) {
        throw new Error('Failed to load champions data');
      }
      this.data = await response.json();
      try {
        const versionsResponse = await fetch(DDRAGON_VERSIONS_URL, { signal: AbortSignal.timeout(2500) });
        if (versionsResponse.ok) {
          const versions = await versionsResponse.json() as string[];
          if (versions[0]) {
            ddragonVersion = versions[0];
            imageCache.clear();
          }
        }
      } catch {
        // Keep the bundled fallback version when the version service is unavailable.
      }
      return this.data;
    } catch (error) {
      console.error('Error loading champions:', error);
      return [];
    }
  }

  getChampions(): Champion[] {
    return this.data;
  }

  getChampionById(id: number): Champion | undefined {
    return this.data.find((c) => c.id === id);
  }

  getChampionByGridId(gridId: string): Champion | undefined {
    return this.data.find((c) => c.gridId === gridId);
  }

  getChampionsByIds(ids: number[]): Champion[] {
    return ids.map((id) => this.getChampionById(id)).filter((c): c is Champion => c !== undefined);
  }

  searchChampions(query: string): Champion[] {
    if (!query.trim()) return this.data;
    const lowerQuery = query.toLowerCase();
    return this.data.filter(
      (c) =>
        c.name.toLowerCase().includes(lowerQuery) ||
        c.title.toLowerCase().includes(lowerQuery)
    );
  }

  filterByRole(role: string): Champion[] {
    if (!role) return this.data;
    return this.data.filter((c) => c.roles.includes(role));
  }

  filterByRegion(region: string): Champion[] {
    if (!region) return this.data;
    return this.data.filter((c) => c.region === region);
  }

  searchAndFilter(query: string, role?: string, region?: string): Champion[] {
    let results = this.searchChampions(query);
    if (role) {
      results = results.filter((c) => c.roles.includes(role));
    }
    if (region) {
      results = results.filter((c) => c.region === region);
    }
    return results;
  }

  getAllRoles(): string[] {
    const roles = new Set<string>();
    for (const champion of this.data) {
      for (const role of champion.roles) {
        roles.add(role);
      }
    }
    return Array.from(roles).sort();
  }

  getAllRegions(): string[] {
    const regions = new Set<string>();
    for (const champion of this.data) {
      regions.add(champion.region);
    }
    return Array.from(regions).sort();
  }
}

export const championService = new ChampionService();
