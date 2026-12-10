export const GRID_SERIES_STATE_ENDPOINTS = Object.freeze({
  open: 'https://api-op.grid.gg/live-data-feed/series-state/graphql',
  commercial: 'https://api.grid.gg/live-data-feed/series-state/graphql',
});

export const GRID_SERIES_STATE_QUERY = `
  query ReplaySeriesState($id: ID!) {
    seriesState(id: $id) {
      id
      startedAt
      started
      finished
      teams {
        id
        name
        won
        score
        kills
        deaths
        players { id name kills deaths }
      }
      games {
        id
        sequenceNumber
        started
        finished
        clock { currentSeconds }
        teams {
          id
          name
          side
          won
          score
          ... on GameTeamStateLol {
            kills
            deaths
            money
            netWorth
            totalMoneyEarned
            objectives { id type }
            players {
              id
              name
              ... on GamePlayerStateLol {
                kills
                deaths
                assists
                level
                money
                netWorth
                totalMoneyEarned
                position { x y }
                character { id name }
                inventory {
                  items { id name quantity equipped stashed }
                }
              }
            }
          }
        }
        structures { id type teamId destroyed }
      }
    }
  }
`;

export function createSeriesStateEnvelope(seriesState) {
  if (!seriesState || typeof seriesState !== 'object' || Array.isArray(seriesState)) {
    throw new TypeError('GRID Series State response did not contain a series object');
  }
  return [{ events: [{ type: 'grid-series-state-snapshot', seriesState }] }];
}

export async function fetchGridSeriesState(seriesId, {
  apiKey = process.env.GRID_API_KEY,
  apiTier = 'open',
  fetchImpl = globalThis.fetch,
  timeoutMs = 30_000,
} = {}) {
  const normalizedId = typeof seriesId === 'string' ? seriesId.trim() : '';
  if (!normalizedId) throw new TypeError('A GRID series ID is required');
  if (!Object.hasOwn(GRID_SERIES_STATE_ENDPOINTS, apiTier)) {
    throw new RangeError('GRID API tier must be "open" or "commercial"');
  }
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new Error('GRID_API_KEY is required for GRID Series State requests');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required');

  let response;
  try {
    response = await fetchImpl(GRID_SERIES_STATE_ENDPOINTS[apiTier], {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey.trim() },
      body: JSON.stringify({ query: GRID_SERIES_STATE_QUERY, variables: { id: normalizedId } }),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error('GRID Series State request failed before a response was received');
  }

  if (!response.ok) {
    throw new Error(`GRID Series State request failed with HTTP ${response.status}; confirm API tier and series coverage`);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('GRID Series State returned an invalid JSON response');
  }
  if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
    const messages = payload.errors.map((error) => typeof error?.message === 'string' ? error.message : 'GraphQL error');
    throw new Error(`GRID Series State GraphQL error: ${messages.join('; ')}`);
  }

  const state = payload?.data?.seriesState;
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    throw new Error(`GRID returned no Series State for series ${normalizedId}`);
  }
  if (state.id !== undefined && String(state.id) !== normalizedId) {
    throw new Error(`GRID returned series ${String(state.id)} for requested series ${normalizedId}`);
  }
  if (!Array.isArray(state.games)) throw new Error('GRID Series State did not include a games list');
  return state;
}