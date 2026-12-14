export const GRID_RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

export const defaultGridSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function headerValue(headers, name) {
  if (!headers) return undefined;
  try {
    if (typeof headers.get === 'function') return headers.get(name) ?? undefined;
  } catch { return undefined; }
  if (typeof headers === 'object') {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === name) return value;
    }
  }
  return undefined;
}

export function parseRetryAfterMs(value, now = Date.now()) {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  if (!text) return undefined;
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? Math.max(0, parsed - now) : undefined;
}

export function gridRetryDelayMs({ attempt, baseDelayMs = 500, maxDelayMs = 30_000, retryAfterMs, randomImpl = Math.random }) {
  if (Number.isFinite(retryAfterMs)) return Math.max(0, Math.min(maxDelayMs, retryAfterMs));
  const exponential = Math.max(0, baseDelayMs) * 2 ** Math.max(0, attempt);
  const jitter = Math.max(0, baseDelayMs) * Math.max(0, Math.min(1, randomImpl()));
  return Math.min(maxDelayMs, exponential + jitter);
}

export function isRetryableGridStatus(status) {
  return GRID_RETRYABLE_STATUSES.has(status);
}

export const GRID_RATE_TIERS = Object.freeze({
  open: Object.freeze({
    centralData: Object.freeze({ requestsPerMinute: 20, minIntervalMs: 3100 }),
    seriesState: Object.freeze({ requestsPerMinute: 180, minIntervalMs: 350, perSeriesRequestsPerMinute: 6, perSeriesMinIntervalMs: 10100 }),
    fileDownload: Object.freeze({ requestsPerMinute: 20, minIntervalMs: 3100 }),
  }),
  closed: Object.freeze({
    centralData: Object.freeze({ requestsPerMinute: 40, minIntervalMs: 1550 }),
    seriesState: Object.freeze({ requestsPerMinute: 1200, minIntervalMs: 60, perSeriesRequestsPerMinute: 75, perSeriesMinIntervalMs: 850 }),
    fileDownload: Object.freeze({ requestsPerMinute: 20, minIntervalMs: 3100 }),
  }),
});

export function resolveGridRateTier(tier = 'open') {
  const preset = GRID_RATE_TIERS[tier];
  if (!preset) throw new RangeError(`GRID rate tier must be "open" or "closed" (received ${String(tier)})`);
  return preset;
}

/**
 * Deterministic per-endpoint pacing scheduler. A single pacer shared by a
 * sequential pipeline enforces minimum spacing between network requests per
 * endpoint bucket (and per seriesId for Series State). Cached hits never
 * reach the network layer, so they never pace. `nowImpl`/`sleepImpl` are
 * injectable so tests can advance a fake clock without real waiting.
 */
export function createGridPacer({ tier = 'open', nowImpl = Date.now, sleepImpl = defaultGridSleep } = {}) {
  const preset = resolveGridRateTier(tier);
  if (typeof nowImpl !== 'function') throw new TypeError('A now implementation is required');
  if (typeof sleepImpl !== 'function') throw new TypeError('A sleep implementation is required');
  const lastRequestAtByKey = new Map();

  const enforceSpacing = async (key, minIntervalMs) => {
    const last = lastRequestAtByKey.get(key);
    if (last !== undefined) {
      const remaining = last + minIntervalMs - nowImpl();
      if (remaining > 0) await sleepImpl(remaining);
    }
    lastRequestAtByKey.set(key, nowImpl());
  };

  return Object.freeze({
    tier,
    intervals: preset,
    async waitForSlot(bucket, seriesId) {
      if (bucket === 'seriesState') {
        await enforceSpacing('endpoint:seriesState', preset.seriesState.minIntervalMs);
        if (seriesId !== undefined && seriesId !== null && String(seriesId)) {
          await enforceSpacing(`series:${String(seriesId)}`, preset.seriesState.perSeriesMinIntervalMs);
        }
        return;
      }
      const config = preset[bucket];
      if (!config) throw new RangeError(`Unknown GRID endpoint bucket "${String(bucket)}"`);
      await enforceSpacing(`endpoint:${bucket}`, config.minIntervalMs);
    },
  });
}

/**
 * POSTs through `makeInit(attempt)` with exponential backoff + jitter on
 * retryable HTTP statuses (429/502/503/504) and transient network errors.
 * Honors Retry-After. Non-retryable responses are returned untouched so
 * callers keep their existing error handling.
 */
export async function requestWithRetry(fetchImpl, url, makeInit, {
  maxRetries = 3,
  baseDelayMs = 500,
  maxDelayMs = 30_000,
  sleepImpl = defaultGridSleep,
  randomImpl = Math.random,
  paceImpl,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required');
  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) throw new RangeError('maxRetries must be a non-negative integer');
  if (!Number.isFinite(baseDelayMs) || baseDelayMs < 0) throw new RangeError('baseDelayMs must be a finite non-negative number');
  if (typeof sleepImpl !== 'function') throw new TypeError('A sleep implementation is required');
  if (paceImpl !== undefined && typeof paceImpl !== 'function') throw new TypeError('A pacing implementation is required');

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (paceImpl) await paceImpl(attempt);
    let response;
    try {
      response = await fetchImpl(url, makeInit(attempt));
    } catch (error) {
      lastError = error;
      if (attempt === maxRetries) throw error;
      await sleepImpl(gridRetryDelayMs({ attempt, baseDelayMs, maxDelayMs, randomImpl }));
      continue;
    }
    if (!isRetryableGridStatus(response?.status) || attempt === maxRetries) return response;
    const retryAfterMs = parseRetryAfterMs(headerValue(response.headers, 'retry-after'));
    await sleepImpl(gridRetryDelayMs({ attempt, baseDelayMs, maxDelayMs, retryAfterMs, randomImpl }));
  }
  throw lastError ?? new Error('GRID request failed');
}
