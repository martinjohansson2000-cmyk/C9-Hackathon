import { defaultGridSleep, gridRetryDelayMs, requestWithRetry } from './gridRetry.mjs';

export const GRID_SERIES_STATE_ENDPOINTS = Object.freeze({
  open: 'https://api-op.grid.gg/live-data-feed/series-state/graphql',
  commercial: 'https://api.grid.gg/live-data-feed/series-state/graphql',
});

/**
 * A series GRID will not serve Series State for: the GraphQL payload is a
 * successful HTTP 200 with `data.seriesState: null`, or the returned state
 * carries no games with IDs. These are permanent upstream absences (e.g.
 * placeholder `TBD` playoff series), distinct from transient HTTP/GraphQL
 * failures: batch ingestion quarantines them, caches the failure, and does
 * not fail the run or refetch them on every sweep.
 */
export class GridPermanentSeriesError extends Error {
  constructor(message, seriesId) {
    super(message);
    this.name = 'GridPermanentSeriesError';
    this.code = 'GRID_PERMANENT_SERIES_FAILURE';
    this.permanent = true;
    if (seriesId !== undefined) this.seriesId = String(seriesId);
  }
}

export function isPermanentGridSeriesFailure(error) {
  if (!error || typeof error !== 'object') return false;
  if (error.permanent === true || error.code === 'GRID_PERMANENT_SERIES_FAILURE') return true;
  const message = typeof error.message === 'string' ? error.message : '';
  return /returned no Series State/.test(message) || /contains no games with IDs/.test(message);
}

export const GRID_SERIES_STATE_BASE_QUERY = `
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
                money
                netWorth
                totalMoneyEarned
                position { x y }
                character { id name }
                roles { id }
                participationStatus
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

export const GRID_SERIES_STATE_WITH_DRAFT_QUERY = GRID_SERIES_STATE_BASE_QUERY.replace(
  '      games {\n        id',
  '      games {\n        draftActions { sequenceNumber type drafter { id type } draftable { id name } }\n        id',
);
export const GRID_SERIES_STATE_QUERY = GRID_SERIES_STATE_WITH_DRAFT_QUERY;

/**
 * Same full-with-draft selection minus `roles { id }`: requesting PlayerRole
 * ids is rejected with "Requested field is only available from version 3.43"
 * for series recorded before that schema version, which otherwise fails
 * every query variant. Participation status and all other telemetry are
 * unchanged, so gated series still ingest complete draft/telemetry data.
 */
export const GRID_SERIES_STATE_NO_ROLES_QUERY = GRID_SERIES_STATE_WITH_DRAFT_QUERY.replace('\n                roles { id }', '');

export const GRID_SERIES_STATE_REPLAY_QUERY = `
  query ReplaySeriesStateWithCoreTelemetry($id: ID!) {
    seriesState(id: $id) {
      id
      started
      finished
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
                money
                netWorth
                totalMoneyEarned
                position { x y }
                character { id name }
                roles { id }
                participationStatus
              }
            }
          }
        }
      }
    }
  }
`;

export const GRID_SERIES_STATE_CORE_QUERY = `
  query ReplaySeriesStateCore($id: ID!) {
    seriesState(id: $id) {
      id
      started
      finished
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
          score
          players { id name participationStatus }
        }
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

function present(value) {
  return value !== undefined && value !== null;
}

function coverageFields(record, fields) {
  return {
    present: fields.filter((field) => present(record?.[field])),
    missing: fields.filter((field) => !present(record?.[field])),
  };
}

export function summarizeSeriesStateCoverage(seriesState, queryVariant = 'full') {
  const seriesFields = coverageFields(seriesState, ['startedAt', 'started', 'finished', 'teams', 'games']);
  const games = Array.isArray(seriesState?.games) ? seriesState.games : [];
  return {
    seriesId: seriesState?.id === undefined ? undefined : String(seriesState.id),
    queryVariant,
    series: seriesFields,
    games: games.map((game) => {
      const fields = coverageFields(game, ['sequenceNumber', 'started', 'finished', 'clock', 'teams', 'structures']);
      const teams = Array.isArray(game?.teams) ? game.teams : [];
      const players = teams.flatMap((team) => Array.isArray(team?.players) ? team.players : []);
      const optionalValues = {
        teamNetWorth: teams.filter((team) => present(team?.netWorth)).length,
        teamMoney: teams.filter((team) => present(team?.money) || present(team?.totalMoneyEarned)).length,
        playerKills: players.filter((player) => present(player?.kills)).length,
        playerDeaths: players.filter((player) => present(player?.deaths)).length,
        playerAssists: players.filter((player) => present(player?.assists)).length,
        playerLevel: players.filter((player) => present(player?.level)).length,
        playerPosition: players.filter((player) => present(player?.position?.x) && present(player?.position?.y)).length,
        playerCharacter: players.filter((player) => present(player?.character?.id) || present(player?.character?.name)).length,
        playerRole: players.filter((player) => present(player?.role)
          || (Array.isArray(player?.roles) && player.roles.length > 0)).length,
        playerParticipationStatus: players.filter((player) => present(player?.participationStatus)).length,
        playerInventory: players.filter((player) => Array.isArray(player?.inventory?.items)).length,
        structures: Array.isArray(game?.structures) ? game.structures.length : 0,
      };
      return {
        gameId: game?.id === undefined ? undefined : String(game.id),
        fields,
        teamCount: teams.length,
        playerCount: players.length,
        optionalValues,
      };
    }),
  };
}

export async function fetchGridSeriesState(seriesId, {
  apiKey = process.env.GRID_API_KEY,
  apiTier = 'open',
  fetchImpl = globalThis.fetch,
  timeoutMs = 30_000,
  onDiagnostics,
  maxRetries,
  baseDelayMs,
  sleepImpl,
  randomImpl,
  pacer,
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

  const queries = [
    { name: 'full-with-draft-actions', query: GRID_SERIES_STATE_QUERY },
    { name: 'full-with-draft-actions-no-roles', query: GRID_SERIES_STATE_NO_ROLES_QUERY },
    { name: 'full', query: GRID_SERIES_STATE_BASE_QUERY },
    { name: 'replay-telemetry-fallback', query: GRID_SERIES_STATE_REPLAY_QUERY },
    { name: 'core-fallback', query: GRID_SERIES_STATE_CORE_QUERY },
  ];
  const errors = [];
  const retryLimit = maxRetries ?? 3;
  const sleep = sleepImpl ?? defaultGridSleep;
  for (const { name, query } of queries) {
    for (let attempt = 0; ; attempt += 1) {
    let response;
    try {
      response = await requestWithRetry(fetchImpl, GRID_SERIES_STATE_ENDPOINTS[apiTier], () => ({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey.trim() },
        body: JSON.stringify({ query, variables: { id: normalizedId } }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      }), {
        maxRetries,
        baseDelayMs,
        sleepImpl,
        randomImpl,
        paceImpl: pacer ? () => pacer.waitForSlot('seriesState', normalizedId) : undefined,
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
      if (/rate|throttl|too many/i.test(messages.join('; '))) {
        if (attempt < retryLimit) {
          await sleep(gridRetryDelayMs({ attempt, baseDelayMs: baseDelayMs ?? 500, randomImpl }));
          continue;
        }
        throw new Error(`GRID Series State GraphQL error for series ${normalizedId}: ${messages.join('; ')}`);
      }
      errors.push(...messages);
      break;
    }

    const state = payload?.data?.seriesState;
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new GridPermanentSeriesError(`GRID returned no Series State for series ${normalizedId}`, normalizedId);
    }
    if (state.id !== undefined && String(state.id) !== normalizedId) {
      throw new Error(`GRID returned series ${String(state.id)} for requested series ${normalizedId}`);
    }
    if (!Array.isArray(state.games)) throw new Error('GRID Series State did not include a games list');
    onDiagnostics?.(summarizeSeriesStateCoverage(state, name));
    return state;
    }
  }
  throw new Error(`GRID Series State GraphQL error for series ${normalizedId}: ${errors.join('; ')}`);
}