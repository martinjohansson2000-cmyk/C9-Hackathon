export interface ItemIconCatalog {
  version: string;
  itemIdsByName: Map<string, number>;
}

const ITEM_NAME_ALIASES = new Map<string, string>([
  ['worldatlas', 'worldatlas'],
  ['worldatlasstack', 'worldatlas'],
  ['worldatlasstacks', 'worldatlas'],
  ['worldatlascharge', 'worldatlas'],
  ['worldatlascharges', 'worldatlas'],
  ['worldatlasquest', 'worldatlas'],
  ['worldatlasupgrade', 'worldatlas'],
  ['kalistasblackspear', 'blackspear'],
  ['kalistablackspear', 'blackspear'],
]);

const itemCatalogRequests = new Map<string, Promise<ItemIconCatalog>>();

export function normalizeItemName(name: string): string {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function itemLookupName(name: string): string {
  const withoutStackSuffix = name.replace(/\s*(?:\(|\[)?\s*\d+\s*(?:charges?|stacks?|uses?)\s*(?:\)|\])?\s*$/i, '');
  const normalized = normalizeItemName(withoutStackSuffix);
  return ITEM_NAME_ALIASES.get(normalized) ?? normalized;
}

export function dataDragonVersionForPatch(patch: string | undefined, fallbackVersion: string): string {
  const normalized = patch?.trim();
  if (!normalized) return fallbackVersion;
  const twoPart = normalized.match(/^(\d{1,2})\.(\d{1,2})$/);
  if (twoPart) {
    const prefix = Number(twoPart[1]);
    // Canonical year-format patches (26.17) map back to Data Dragon's
    // season-format versions (16.17.1); legacy season strings pass through.
    const season = prefix >= 20 && prefix <= 29 ? prefix - 10 : prefix;
    return `${season}.${twoPart[2]}.1`;
  }
  if (/^\d+\.\d+\.\d+$/.test(normalized)) return normalized;
  return fallbackVersion;
}

export function buildItemIconCatalog(payload: unknown, version: string): ItemIconCatalog {
  const data = payload && typeof payload === 'object' && 'data' in payload
    ? (payload as { data?: unknown }).data
    : undefined;
  const itemIdsByName = new Map<string, number>();
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { version, itemIdsByName };

  for (const [id, value] of Object.entries(data)) {
    const numericId = Number(id);
    if (!Number.isSafeInteger(numericId) || numericId <= 0 || !value || typeof value !== 'object') continue;
    const name = (value as { name?: unknown }).name;
    if (typeof name !== 'string' || !name.trim()) continue;
    const key = normalizeItemName(name);
    if (key && !itemIdsByName.has(key)) itemIdsByName.set(key, numericId);
  }
  return { version, itemIdsByName };
}

export function getItemNumericId(item: { id: string; name?: string; numericId?: number }, catalog: ItemIconCatalog): number | undefined {
  const mappedId = item.name ? catalog.itemIdsByName.get(itemLookupName(item.name)) : undefined;
  const directId = item.numericId ?? (/^\d{1,8}$/.test(item.id) ? Number(item.id) : undefined);
  const itemId = mappedId ?? directId;
  return itemId && Number.isSafeInteger(itemId) && itemId > 0 ? itemId : undefined;
}

export function getItemIconUrl(item: { id: string; name?: string; numericId?: number }, catalog: ItemIconCatalog): string | null {
  const itemId = getItemNumericId(item, catalog);
  return itemId ? `https://ddragon.leagueoflegends.com/cdn/${catalog.version}/img/item/${itemId}.png` : null;
}

export interface ReplayItemPresentation {
  iconUrl: string | null;
  itemName: string;
  fallbackLabel: string;
  title: string;
  quantityBadge: number | null;
  isStashed: boolean;
}

export function getReplayItemPresentation(
  item: { id: string; name?: string; numericId?: number; quantity: number; charges?: number; equipped: boolean; stashed: boolean },
  catalog: ItemIconCatalog,
  imageFailed = false,
): ReplayItemPresentation {
  const itemName = item.name?.trim() || `Item ${item.id}`;
  const chargeBadge = Number.isSafeInteger(item.charges) && (item.charges ?? 0) > 1 ? item.charges : null;
  const quantityBadge = chargeBadge ?? (Number.isSafeInteger(item.quantity) && item.quantity > 1 ? item.quantity : null);
  return {
    iconUrl: imageFailed ? null : getItemIconUrl(item, catalog),
    itemName,
    fallbackLabel: itemName.slice(0, 2).toUpperCase(),
    title: [itemName, item.equipped ? 'equipped' : undefined, item.stashed ? 'stashed' : undefined,
      quantityBadge ? `${chargeBadge ? 'charges' : 'quantity'} ${quantityBadge}` : undefined]
      .filter(Boolean).join(' · '),
    quantityBadge,
    isStashed: item.stashed,
  };
}

export function loadItemIconCatalog(
  patch: string | undefined,
  fallbackVersion: string,
  fetcher: typeof fetch = globalThis.fetch,
): Promise<ItemIconCatalog> {
  const preferredVersion = dataDragonVersionForPatch(patch, fallbackVersion);
  const versions = [...new Set([preferredVersion, fallbackVersion])];
  const cacheKey = versions.join('|');
  const cached = itemCatalogRequests.get(cacheKey);
  if (cached) return cached;

  const request = (async () => {
    for (const version of versions) {
      try {
        const response = await fetcher(`https://ddragon.leagueoflegends.com/cdn/${version}/data/en_US/item.json`);
        if (response.ok) return buildItemIconCatalog(await response.json(), version);
      } catch {
        // Continue to the latest known Data Dragon version when an archived patch is unavailable.
      }
    }
    return { version: fallbackVersion, itemIdsByName: new Map<string, number>() };
  })();
  itemCatalogRequests.set(cacheKey, request);
  return request;
}