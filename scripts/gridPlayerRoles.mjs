import { GRID_CENTRAL_DATA_ENDPOINTS, GRID_LOL_TITLE_ID } from './gridCentralData.mjs';
import { defaultGridSleep, gridRetryDelayMs, parseRetryAfterMs, requestWithRetry } from './gridRetry.mjs';

/**
 * Verified player-profile roles from GRID Central Data (`Player.roles`).
 * This is profile/registration metadata — a player's verified role(s) —
 * distinct from per-game Series State lanes. Fetching is by team because
 * the Central Data `players` connection has no id filter; callers pass the
 * player/team universe they actually need and results are joined locally.
 */
export const GRID_PLAYER_ROLE_CATALOG_QUERY = `
  query PlayerRoleCatalog {
    playerRoles { id name private }
  }
`;

export const GRID_PLAYER_ROLES_QUERY = `
  query PlayerRolesByTeam($teamId: ID!, $first: Int!, $after: String) {
    players(first: $first, after: $after, filter: { titleId: "${GRID_LOL_TITLE_ID}", teamIdFilter: { id: $teamId } }) {
      edges { node { id nickname private roles { id name private } team { id name } } }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const GRID_PLAYER_BY_ID_QUERY = `
  query PlayerRolesById($id: ID!) {
    player(id: $id) { id nickname private roles { id name private } team { id name } }
  }
`;

function graphQLErrors(payload) {
  if (!Array.isArray(payload?.errors) || payload.errors.length === 0) return '';
  return payload.errors.map((error) => typeof error?.message === 'string' ? error.message : 'GraphQL error').join('; ');
}

async function postCentralRolesPage({ endpoint, apiKey, teamId, first, after }, {
  fetchImpl, timeoutMs, maxRetries, baseDelayMs, sleepImpl, randomImpl, pacer,
}) {
  return postCentralQuery(
    { endpoint, apiKey, query: GRID_PLAYER_ROLES_QUERY, variables: { teamId: String(teamId), first, after: after ?? null } },
    { fetchImpl, timeoutMs, maxRetries, baseDelayMs, sleepImpl, randomImpl, pacer },
  );
}

async function postCentralQuery({ endpoint, apiKey, query, variables }, {
  fetchImpl, timeoutMs, maxRetries, baseDelayMs, sleepImpl, randomImpl, pacer,
}) {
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
      }), {
        maxRetries,
        baseDelayMs,
        sleepImpl,
        randomImpl,
        paceImpl: pacer ? () => pacer.waitForSlot('centralData') : undefined,
      });
    } catch {
      throw new Error('GRID Central Data player-roles request failed before a response was received');
    }
    if (!response.ok) throw new Error(`GRID Central Data player-roles request failed with HTTP ${response.status}`);
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error('GRID Central Data player-roles returned invalid JSON');
    }
    const errors = graphQLErrors(payload);
    if (errors) {
      if (/rate|throttl|too many|exceeded your rate limit/i.test(errors) && attempt < retryLimit) {
        const retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after'));
        await sleep(gridRetryDelayMs({ attempt, baseDelayMs: baseDelayMs ?? 3000, retryAfterMs, randomImpl }));
        continue;
      }
      throw new Error(`GRID Central Data player-roles GraphQL error: ${errors}`);
    }
    if (!payload?.data || typeof payload.data !== 'object') {
      throw new Error('GRID Central Data player-roles response did not contain data');
    }
    return payload.data;
  }
}

function normalizePlayerNode(node, fallbackTeamId, validRoleNames = null) {
  if (!node || node.id === undefined) return null;
  return {
    playerId: String(node.id),
    nickname: typeof node.nickname === 'string' ? node.nickname : '',
    private: node.private === true,
    teamId: node.team?.id === undefined ? fallbackTeamId : String(node.team.id),
    roles: (Array.isArray(node.roles) ? node.roles : [])
      .filter((role) => role && role.id !== undefined && typeof role.name === 'string')
      // When the playerRoles catalog answered, only catalog-backed role
      // names survive; unknown names are never published as lanes.
      .filter((role) => !validRoleNames || validRoleNames.has(role.name))
      .map((role) => ({ id: String(role.id), name: role.name, private: role.private === true })),
  };
}

/**
 * Fetches verified profile roles for every needed player currently listed
 * under one of `teamIds`. Returns a Map keyed by playerId with raw role
 * entries ({id, name, private}) — normalization/provenance decisions stay
 * with the consumer. Players not found stay absent (never guessed).
 */
export async function fetchCentralPlayerRoles({
  apiKey = process.env.GRID_API_KEY,
  apiTier = 'open',
  fetchImpl = globalThis.fetch,
  timeoutMs = 30_000,
  teamIds = [],
  neededPlayerIds = null,
  pacer,
  maxRetries,
  baseDelayMs,
  sleepImpl,
  randomImpl,
  pageSize = 50,
  onProgress,
} = {}) {
  const endpoint = GRID_CENTRAL_DATA_ENDPOINTS[apiTier];
  if (!endpoint) throw new RangeError('GRID API tier must be "open" or "commercial"');
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('GRID_API_KEY is required for Central Data player-roles requests');
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required');
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 50) throw new RangeError('Central Data page size must be from 1 to 50');

  const needed = neededPlayerIds == null ? null : new Set([...neededPlayerIds].map(String));
  const results = new Map();
  const uniqueTeamIds = [...new Set(teamIds.map(String).filter(Boolean))];
  const requestOptions = { fetchImpl, timeoutMs, maxRetries, baseDelayMs, sleepImpl, randomImpl, pacer };
  // Back every published role name by the Central Data playerRoles
  // catalog. If the catalog cannot be read, fall back to accepting the
  // role names carried on player records themselves.
  let validRoleNames = null;
  try {
    const catalogData = await postCentralQuery(
      { endpoint, apiKey, query: GRID_PLAYER_ROLE_CATALOG_QUERY, variables: {} },
      requestOptions,
    );
    const catalogRoles = Array.isArray(catalogData.playerRoles) ? catalogData.playerRoles : [];
    if (catalogRoles.length > 0) {
      validRoleNames = new Set(
        catalogRoles.filter((role) => role && typeof role.name === 'string' && role.private !== true).map((role) => role.name),
      );
    }
  } catch { validRoleNames = null; }
  for (const teamId of uniqueTeamIds) {
    let after = null;
    for (;;) {
      const data = await postCentralRolesPage(
        { endpoint, apiKey, teamId, first: pageSize, after },
        requestOptions,
      );
      const connection = data.players;
      if (!connection || typeof connection !== 'object') {
        throw new Error('GRID Central Data player-roles response did not contain a players connection');
      }
      for (const edge of connection.edges ?? []) {
        const record = normalizePlayerNode(edge?.node, teamId, validRoleNames);
        if (!record) continue;
        if (needed && !needed.has(record.playerId)) continue;
        results.set(record.playerId, record);
      }
      onProgress?.({ teamId, found: results.size });
      const pageInfo = connection.pageInfo;
      if (!pageInfo || pageInfo.hasNextPage !== true || !pageInfo.endCursor || pageInfo.endCursor === after) break;
      after = pageInfo.endCursor;
    }
  }
  // Team listings only surface players currently attached to those teams;
  // free agents and players who moved outside the queried set are verified
  // individually by id. Anyone still missing afterwards stays absent.
  if (needed) {
    for (const playerId of needed) {
      if (results.has(playerId)) continue;
      const data = await postCentralQuery(
        { endpoint, apiKey, query: GRID_PLAYER_BY_ID_QUERY, variables: { id: playerId } },
        requestOptions,
      );
      const record = normalizePlayerNode(data.player, undefined, validRoleNames);
      if (record) results.set(record.playerId, record);
      onProgress?.({ teamId: null, found: results.size });
    }
  }
  return results;
}
