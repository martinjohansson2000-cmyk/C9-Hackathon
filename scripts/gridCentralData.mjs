import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { defaultGridSleep, gridRetryDelayMs, parseRetryAfterMs, requestWithRetry } from './gridRetry.mjs';
import { isInternationalTournament } from '../src/core/patchMeta.ts';

export { isInternationalTournament };

export const GRID_CENTRAL_DATA_ENDPOINTS = Object.freeze({
  open: 'https://api-op.grid.gg/central-data/graphql',
  commercial: 'https://api.grid.gg/central-data/graphql',
});

export const GRID_LOL_TITLE_ID = '3';
export const GRID_ALLOWED_LEAGUE_NAMES = Object.freeze(['LCS', 'LEC', 'LCK', 'LPL', 'LTA']);
export const GRID_TOURNAMENT_QUERY = `
  query HackathonLoLTournaments($first: Int!, $after: String) {
    tournaments(first: $first, after: $after, filter: { title: { id: { in: ["${GRID_LOL_TITLE_ID}"] } } }) {
      edges { node { id name } }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const GRID_SERIES_DISCOVERY_QUERY = `
  query HackathonEligibleSeries($tournamentIds: [ID!]!, $from: String!, $to: String!, $first: Int!, $after: String) {
    allSeries(
      first: $first
      after: $after
      orderBy: StartTimeScheduled
      filter: {
        tournament: { id: { in: $tournamentIds }, includeChildren: { equals: true } }
        startTimeScheduled: { gte: $from, lte: $to }
      }
    ) {
      totalCount
      edges {
        node {
          id
          startTimeScheduled
          tournament { id name }
          title { id nameShortened }
          format { nameShortened }
          teams { baseInfo { id name logoUrl colorPrimary colorSecondary } }
        }
      }
      pageInfo { endCursor hasNextPage }
    }
  }
`;

export const GRID_SERIES_DISCOVERY_CORE_QUERY = GRID_SERIES_DISCOVERY_QUERY.replace(
  'teams { baseInfo { id name logoUrl colorPrimary colorSecondary } }',
  'teams { baseInfo { id name logoUrl } }',
);

function parseDate(value, name) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new RangeError(`${name} must be a valid date`);
  return date;
}

/** Earliest season GRID Central Data can plausibly hold (LoL esports began 2015 internationally). */
export const GRID_DISCOVERY_EARLIEST = '2015-01-01T00:00:00.000Z';

export function getDefaultGridDateWindow(now = new Date()) {
  const to = new Date(now);
  return { from: GRID_DISCOVERY_EARLIEST, to: to.toISOString() };
}

export function isAllowedGridTournament(name) {
  if (typeof name !== 'string') return false;
  return /(?:^|[^a-z0-9])(LCS|LEC|LCK|LPL|LTA)(?:$|[^a-z0-9])/i.test(name);
}

export function extractGridLeagueCode(name) {
  if (typeof name !== 'string') return undefined;
  if (isInternationalTournament(name)) return 'INTL';
  const match = name.match(/(?:^|[^a-z0-9])(LCS|LEC|LCK|LPL|LTA)(?:$|[^a-z0-9])/i);
  return match ? match[1].toUpperCase() : undefined;
}

function graphQLErrors(payload) {
  if (!Array.isArray(payload?.errors) || payload.errors.length === 0) return '';
  return payload.errors.map((error) => typeof error?.message === 'string' ? error.message : 'GraphQL error').join('; ');
}

async function postGraphQL(query, variables, {
  apiKey, apiTier, fetchImpl, timeoutMs, maxRetries, baseDelayMs, sleepImpl, randomImpl, pacer,
}) {
  const endpoint = GRID_CENTRAL_DATA_ENDPOINTS[apiTier];
  if (!endpoint) throw new RangeError('GRID API tier must be "open" or "commercial"');
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('GRID_API_KEY is required for Central Data discovery');
  const retryOptions = {
    maxRetries,
    baseDelayMs,
    sleepImpl,
    randomImpl,
    paceImpl: pacer ? () => pacer.waitForSlot('centralData') : undefined,
  };
  const retryLimit = maxRetries ?? 3;
  const sleep = sleepImpl ?? defaultGridSleep;
  for (let attempt = 0; ; attempt += 1) {
    let response;
    try {
      response = await requestWithRetry(fetchImpl, endpoint, () => ({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey.trim() },
        body: JSON.stringify({ query, variables }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      }), retryOptions);
    } catch {
      throw new Error('GRID Central Data request failed before a response was received');
    }
    if (!response.ok) throw new Error(`GRID Central Data request failed with HTTP ${response.status}`);
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error('GRID Central Data returned invalid JSON');
    }
    const errors = graphQLErrors(payload);
    if (errors) {
      if (/rate|throttl|too many/i.test(errors) && attempt < retryLimit) {
        const retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after'));
        await sleep(gridRetryDelayMs({ attempt, baseDelayMs: baseDelayMs ?? 500, retryAfterMs, randomImpl }));
        continue;
      }
      throw new Error(`GRID Central Data GraphQL error: ${errors}`);
    }
    if (!payload?.data || typeof payload.data !== 'object') throw new Error('GRID Central Data response did not contain data');
    return payload.data;
  }
}

async function readJsonCache(path) {
  try {
    const value = JSON.parse(await readFile(path, 'utf8'));
    return value && typeof value === 'object' && value.data ? value.data : undefined;
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return undefined;
    return undefined;
  }
}

async function writeJsonCache(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify({ cachedAt: new Date().toISOString(), data })}\n`);
  await rename(temporaryPath, path);
}

function cacheFile(cacheRoot, key) {
  const digest = createHash('sha256').update(key).digest('hex');
  return join(cacheRoot, `${digest}.json`);
}

async function fetchCached(query, variables, cacheKey, options) {
  const path = cacheFile(options.cacheRoot, cacheKey);
  if (!options.forceRefresh) {
    const cached = await readJsonCache(path);
    if (cached !== undefined) return { data: cached, cached: true };
  }
  const data = await postGraphQL(query, variables, options);
  await writeJsonCache(path, data);
  return { data, cached: false };
}

async function fetchSeriesPage(variables, cacheKey, options) {
  try {
    return await fetchCached(GRID_SERIES_DISCOVERY_QUERY, variables, `${cacheKey}:optional-team-colors`, options);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith('GRID Central Data GraphQL error:')) throw error;
    return fetchCached(GRID_SERIES_DISCOVERY_CORE_QUERY, variables, `${cacheKey}:core`, options);
  }
}

function connectionNodes(connection) {
  if (!Array.isArray(connection?.edges)) return [];
  return connection.edges.flatMap((edge) => edge?.node && typeof edge.node === 'object' ? [edge.node] : []);
}

export async function discoverGridLoLSeries({
  apiKey = process.env.GRID_API_KEY,
  apiTier = 'open',
  fetchImpl = globalThis.fetch,
  timeoutMs = 30_000,
  cacheRoot = join(process.cwd(), '.draft-lab', 'cache', 'central-data'),
  forceRefresh = false,
  tournamentIds: requestedTournamentIds,
  from,
  to,
  now = new Date(),
  first = 50,
  seriesLimit,
  includeInternational = false,
  maxRetries,
  baseDelayMs,
  sleepImpl,
  randomImpl,
  pacer,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required');
  if (!Number.isSafeInteger(first) || first < 1 || first > 50) throw new RangeError('Central Data page size must be from 1 to 50');
  if (seriesLimit !== undefined && (!Number.isSafeInteger(seriesLimit) || seriesLimit < 1)) throw new RangeError('seriesLimit must be a positive integer');
  const fallbackWindow = getDefaultGridDateWindow(now);
  const fromDate = parseDate(from ?? fallbackWindow.from, 'from');
  const toDate = parseDate(to ?? fallbackWindow.to, 'to');
  if (fromDate > toDate) throw new RangeError('from must be earlier than or equal to to');
  if (fromDate < new Date(GRID_DISCOVERY_EARLIEST) || toDate > new Date(now.getTime() + 86_400_000)) {
    throw new RangeError('Central Data discovery window must start on or after 2015-01-01 and end by tomorrow');
  }
  const range = { from: fromDate.toISOString(), to: toDate.toISOString() };
  const options = { apiKey, apiTier, fetchImpl, timeoutMs, cacheRoot, forceRefresh, maxRetries, baseDelayMs, sleepImpl, randomImpl, pacer };
  const requestedIds = Array.isArray(requestedTournamentIds)
    ? [...new Set(requestedTournamentIds.map((id) => String(id).trim()).filter(Boolean))]
    : [];
  const requestedSet = new Set(requestedIds);
  const requestedLeagueCodes = new Set(
    requestedIds.map((entry) => entry.toUpperCase()).filter((entry) => GRID_ALLOWED_LEAGUE_NAMES.includes(entry)
      || (includeInternational && entry === 'INTL')),
  );

  const tournaments = [];
  let tournamentsCached = true;
  let tournamentAfter;
  do {
    const variables = { first: 50, after: tournamentAfter ?? null };
    const page = await fetchCached(
      GRID_TOURNAMENT_QUERY,
      variables,
      `tournaments:lol:3:${apiTier}:${tournamentAfter ?? ''}`,
      options,
    );
    if (!page.cached) tournamentsCached = false;
    tournaments.push(...connectionNodes(page.data.tournaments));
    const pageInfo = page.data.tournaments?.pageInfo;
    if (!pageInfo || pageInfo.hasNextPage !== true) break;
    if (!pageInfo.endCursor || pageInfo.endCursor === tournamentAfter) {
      throw new Error('GRID Central Data tournament pagination reported another page without a new cursor');
    }
    tournamentAfter = pageInfo.endCursor;
  } while (true);
  const allowedTournaments = tournaments.filter((tournament) => {
    if (tournament.id === undefined || tournament.id === null) return false;
    const leagueCode = extractGridLeagueCode(tournament.name);
    // The flag adds international tournaments on top of any regional
    // league filter instead of being silently overridden by it.
    const isInternational = includeInternational && leagueCode === 'INTL';
    if (!isAllowedGridTournament(tournament.name) && !isInternational) return false;
    return requestedSet.size === 0
      || requestedSet.has(String(tournament.id))
      || requestedLeagueCodes.has(leagueCode)
      || isInternational;
  });
  const explicitChildIds = requestedIds.filter((id) => !allowedTournaments.some((tournament) => String(tournament.id) === id)
    && !requestedLeagueCodes.has(id.toUpperCase()));
  const queryTournamentIds = [
    ...new Set([
      ...allowedTournaments.map((tournament) => String(tournament.id)),
      ...explicitChildIds,
    ]),
  ].sort();

  if (queryTournamentIds.length === 0) {
    return { ...range, tournaments: [], series: [], cache: { tournaments: tournamentsCached, pages: 0 } };
  }

  const tournamentById = new Map(allowedTournaments.map((tournament) => [String(tournament.id), tournament]));
  const allSeries = [];
  const seenSeries = new Set();
  let after;
  let pages = 0;
  let cachedPages = 0;
  do {
    const variables = { tournamentIds: queryTournamentIds, from: range.from, to: range.to, first, after: after ?? null };
    // Day-granular cache keys: exact-millisecond windows would never hit
    // across runs, forcing a full re-page on every launch sweep.
    const pageKey = `series:${apiTier}:${range.from.slice(0, 10)}:${range.to.slice(0, 10)}:${queryTournamentIds.join(',')}:${first}:${after ?? ''}`;
    const page = await fetchSeriesPage(variables, pageKey, options);
    pages += 1;
    if (page.cached) cachedPages += 1;
    const connection = page.data.allSeries;
    for (const series of connectionNodes(connection)) {
      const tournamentId = series.tournament?.id;
      const nameMatchesFilter = (isAllowedGridTournament(series.tournament?.name)
        || (includeInternational && isInternationalTournament(series.tournament?.name))) && requestedSet.size > 0;
      const tournament = tournamentById.get(String(tournamentId))
        ?? allowedTournaments.find((candidate) => String(candidate.id) === String(tournamentId))
        ?? (explicitChildIds.includes(String(tournamentId ?? '')) || nameMatchesFilter
          ? { id: String(tournamentId ?? explicitChildIds[0]), name: series.tournament?.name ?? '' }
          : undefined);
      const scheduledTime = Date.parse(series.startTimeScheduled ?? '');
      if (!series.id || !tournament || !Number.isFinite(scheduledTime)
        || scheduledTime < fromDate.getTime() || scheduledTime > toDate.getTime()) continue;
      const id = String(series.id);
      if (seenSeries.has(id)) continue;
      seenSeries.add(id);
      allSeries.push({
        ...series,
        tournament: series.tournament ?? { id: tournament.id, name: tournament.name },
      });
    }
    if (seriesLimit !== undefined && allSeries.length >= seriesLimit) break;
    const pageInfo = connection?.pageInfo;
    if (!pageInfo || pageInfo.hasNextPage !== true) break;
    if (typeof pageInfo.endCursor !== 'string' || !pageInfo.endCursor || pageInfo.endCursor === after) {
      throw new Error('GRID Central Data pagination reported another page without a new cursor');
    }
    after = pageInfo.endCursor;
  } while (true);

  allSeries.sort((left, right) => Date.parse(left.startTimeScheduled) - Date.parse(right.startTimeScheduled)
    || String(left.id).localeCompare(String(right.id)));
  const resolvedTournaments = allowedTournaments.length > 0
    ? allowedTournaments.map(({ id, name }) => ({ id: String(id), name }))
    : explicitChildIds.map((id) => ({ id, name: allSeries.find((s) => String(s.tournament?.id) === id)?.tournament?.name ?? '' }));
  return {
    ...range,
    tournaments: resolvedTournaments,
    series: allSeries,
    cache: { tournaments: tournamentsCached, pages, pagesHit: cachedPages },
  };
}