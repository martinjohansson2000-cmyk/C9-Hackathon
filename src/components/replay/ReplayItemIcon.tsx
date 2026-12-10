import { useEffect, useState } from 'react';
import { getItemIconUrl, getReplayItemPresentation, type ItemIconCatalog } from '../../domain/replay/itemIconCatalog.ts';
import type { ItemSnapshot } from '../../domain/replay/InventoryTracker.ts';

export function ReplayItemIcon({ item, catalog }: { item: ItemSnapshot; catalog: ItemIconCatalog }) {
  const [imageFailed, setImageFailed] = useState(false);
  const iconUrl = getItemIconUrl(item, catalog);
  const presentation = getReplayItemPresentation(item, catalog, imageFailed);

  useEffect(() => setImageFailed(false), [iconUrl]);

  return (
    <span className={`replay-item-icon${presentation.isStashed ? ' is-stashed' : ''}`} title={presentation.title} aria-label={presentation.title}>
      {presentation.iconUrl
        ? <img src={presentation.iconUrl} alt={presentation.itemName} onError={() => setImageFailed(true)} />
        : <span className="replay-item-fallback" aria-hidden="true">{presentation.fallbackLabel}</span>}
      {presentation.quantityBadge && <b>{presentation.quantityBadge}</b>}
      {presentation.isStashed && <small>STASH</small>}
    </span>
  );
}