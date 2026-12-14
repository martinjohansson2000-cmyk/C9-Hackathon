import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  discoverGridLoLSeries,
  extractGridLeagueCode,
  getDefaultGridDateWindow,
  GRID_CENTRAL_DATA_ENDPOINTS,
  isAllowedGridTournament,
} from './gridCentralData.mjs';

function response(data) {
  return Response.json({ data });
}

test('discovers and pages only allowed regional LoL series inside the requested date window', async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options, body: JSON.parse(options.body) });
    if (requests.length === 1) {
      return response({ tournaments: { edges: [
        { node: { id: 'lck-id', name: 'LCK · Spring' } },
        { node: { id: 'lpl-id', name: 'LPL Summer' } },
        { node: { id: 'worlds-id', name: 'World Championship' } },
      ] } });
    }
    const cursor = requests.at(-1).body.variables.after;
    if (!cursor) {
      return response({ allSeries: {
        edges: [
          { node: { id: 'series-in-range', startTimeScheduled: '2025-06-01T10:00:00Z', tournament: { id: 'lck-id', name: 'LCK · Spring' }, title: { id: '3', nameShortened: 'LoL' }, teams: [{ baseInfo: { id: 'team-a', name: 'A', logoUrl: 'https://example.test/a.png' } }] } },
          { node: { id: 'series-too-old', startTimeScheduled: '2023-06-01T10:00:00Z', tournament: { id: 'lck-id', name: 'LCK · Spring' } } },
          { node: { id: 'worlds-series', startTimeScheduled: '2025-06-01T10:00:00Z', tournament: { id: 'worlds-id', name: 'World Championship' } } },
        ],
        pageInfo: { hasNextPage: true, endCursor: 'cursor-1' },
      } });
    }
    return response({ allSeries: {
      edges: [{ node: { id: 'series-second-page', startTimeScheduled: '2026-01-02T00:00:00Z', tournament: { id: 'lpl-id', name: 'LPL Summer' } } }],
      pageInfo: { hasNextPage: false, endCursor: 'cursor-2' },
    } });
  };

  const cacheRoot = await mkdtemp(join(tmpdir(), 'rift-grid-central-'));
  try {
    const result = await discoverGridLoLSeries({
      apiKey: 'unit-test-key',
      apiTier: 'open',
      fetchImpl,
      cacheRoot,
      now: new Date('2026-12-10T00:00:00Z'),
      from: '2024-12-10T00:00:00Z',
      to: '2026-12-10T00:00:00Z',
      first: 1,
    });

    assert.deepEqual(result.series.map((series) => series.id), ['series-in-range', 'series-second-page']);
    assert.deepEqual(result.tournaments.map(({ id }) => id), ['lck-id', 'lpl-id']);
    assert.equal(result.cache.pages, 2);
    assert.equal(requests.length, 3);
    assert.ok(requests.every(({ url, options }) => url === GRID_CENTRAL_DATA_ENDPOINTS.open
      && options.method === 'POST'
      && options.headers['Content-Type'] === 'application/json'
      && options.headers['x-api-key'] === 'unit-test-key'));
    assert.match(requests[1].body.query, /title \{ id nameShortened \}/);
    assert.match(requests[1].body.query, /teams \{ baseInfo \{ id name logoUrl colorPrimary colorSecondary \} \}/);
    assert.deepEqual(requests[1].body.variables.tournamentIds, ['lck-id', 'lpl-id']);
    assert.equal(requests[1].body.variables.after, null);
    assert.equal(requests[2].body.variables.after, 'cursor-1');
    assert.equal(requests[1].body.variables.first, 1);
    assert.equal(requests[1].body.variables.from, '2024-12-10T00:00:00.000Z');
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test('falls back to the basic Central Data selection when optional team colors are absent from schema', async () => {
  const cacheRoot = await mkdtemp(join(tmpdir(), 'rift-grid-central-schema-'));
  const queries = [];
  try {
    const result = await discoverGridLoLSeries({
      apiKey: 'key',
      fetchImpl: async (_url, options) => {
        const { query } = JSON.parse(options.body);
        queries.push(query);
        if (query.includes('HackathonLoLTournaments')) {
          return response({ tournaments: { edges: [{ node: { id: 'lec-id', name: 'LEC' } }] } });
        }
        if (query.includes('colorPrimary')) return Response.json({ errors: [{ message: 'Cannot query field colorPrimary' }] });
        return response({ allSeries: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } });
      },
      cacheRoot,
      from: '2025-01-01',
      to: '2025-12-31',
      now: new Date('2026-01-01T00:00:00Z'),
    });

    assert.equal(result.series.length, 0);
    assert.equal(queries.length, 3);
    assert.match(queries[1], /colorPrimary/);
    assert.doesNotMatch(queries[2], /colorPrimary/);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test('reuses cached Central Data and refreshes it only when requested', async () => {
  const cacheRoot = await mkdtemp(join(tmpdir(), 'rift-grid-central-cache-'));
  let calls = 0;
  const fetchImpl = async (_url, options) => {
    calls += 1;
    const { query } = JSON.parse(options.body);
    return query.includes('HackathonLoLTournaments')
      ? response({ tournaments: { edges: [{ node: { id: 'lec-id', name: 'LEC Summer' } }] } })
      : response({ allSeries: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } });
  };
  try {
    const options = { apiKey: 'test-key', fetchImpl, cacheRoot, from: '2025-01-01', to: '2026-01-01' };
    await discoverGridLoLSeries(options);
    assert.equal(calls, 2);
    const cached = await discoverGridLoLSeries(options);
    assert.equal(calls, 2);
    assert.equal(cached.cache.tournaments, true);
    assert.equal(cached.cache.pagesHit, 1);
    await discoverGridLoLSeries({ ...options, forceRefresh: true });
    assert.equal(calls, 4);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test('validates API credentials, dates, tournament names, and the default two-year window', async () => {
  assert.equal(isAllowedGridTournament('LTA North · Split 2'), true);
  assert.equal(isAllowedGridTournament('Worlds'), false);
  assert.deepEqual(getDefaultGridDateWindow(new Date('2026-12-10T06:45:00Z')), {
    from: '2024-12-10T06:45:00.000Z',
    to: '2026-12-10T06:45:00.000Z',
  });
  await assert.rejects(() => discoverGridLoLSeries({ apiKey: '', fetchImpl: async () => assert.fail('must not fetch') }), /GRID_API_KEY/);
  await assert.rejects(() => discoverGridLoLSeries({ apiKey: 'key', from: 'invalid', fetchImpl: async () => assert.fail('must not fetch') }), /from must be a valid date/);
  await assert.rejects(() => discoverGridLoLSeries({ apiKey: 'key', from: '2026-01-01', to: '2025-01-01', fetchImpl: async () => assert.fail('must not fetch') }), /from must be earlier/);
  await assert.rejects(() => discoverGridLoLSeries({ apiKey: 'key', now: new Date('2026-12-10'), from: '2020-01-01', fetchImpl: async () => assert.fail('must not fetch') }), /past-two-year window/);
});

test('reports GraphQL and HTTP failures without including credential material', async () => {
  await assert.rejects(() => discoverGridLoLSeries({
    apiKey: 'never-echo-this',
    fetchImpl: async () => Response.json({ errors: [{ message: 'schema denied' }] }),
  }), (error) => error.message.includes('schema denied') && !error.message.includes('never-echo-this'));
  await assert.rejects(() => discoverGridLoLSeries({
    apiKey: 'never-echo-this',
    fetchImpl: async () => new Response('', { status: 401 }),
  }), (error) => error.message.includes('HTTP 401') && !error.message.includes('never-echo-this'));
});

test('retries throttled Central Data responses and stops paging once seriesLimit is met', async () => {
  const cacheRoot = await mkdtemp(join(tmpdir(), 'rift-grid-central-retry-'));
  const delays = [];
  let seriesCalls = 0;
  try {
    const result = await discoverGridLoLSeries({
      apiKey: 'key',
      seriesLimit: 2,
      baseDelayMs: 100,
      randomImpl: () => 0,
      sleepImpl: async (ms) => { delays.push(ms); },
      fetchImpl: async (_url, options) => {
        const body = JSON.parse(options.body);
        if (body.query.includes('HackathonLoLTournaments')) {
          return response({ tournaments: { edges: [{ node: { id: 'lck-id', name: 'LCK' } }] } });
        }
        seriesCalls += 1;
        if (seriesCalls === 1) return new Response('rate limited', { status: 429, headers: { 'Retry-After': '1' } });
        return response({ allSeries: {
          edges: [
            { node: { id: 's-1', startTimeScheduled: '2026-01-01T00:00:00Z', tournament: { id: 'lck-id', name: 'LCK' } } },
            { node: { id: 's-2', startTimeScheduled: '2026-01-02T00:00:00Z', tournament: { id: 'lck-id', name: 'LCK' } } },
          ],
          pageInfo: { hasNextPage: true, endCursor: 'cursor-1' },
        } });
      },
      cacheRoot,
      now: new Date('2026-06-01T00:00:00Z'),
      from: '2025-06-01',
      to: '2026-06-01',
    });
    assert.deepEqual(delays, [1000]);
    assert.equal(seriesCalls, 2, 'paging stops at the series cap instead of fetching the next page');
    assert.deepEqual(result.series.map((series) => series.id), ['s-1', 's-2']);
    assert.equal(result.cache.pages, 1);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test('paces network pages through the injected pacer and never paces cached pages', async () => {
  const waits = [];
  let fetches = 0;
  const pacer = { waitForSlot: async (bucket) => { waits.push(bucket); } };
  const cacheRoot = await mkdtemp(join(tmpdir(), 'rift-grid-central-pacing-'));
  try {
    const options = {
      apiKey: 'key',
      pacer,
      fetchImpl: async (_url, requestOptions) => {
        fetches += 1;
        const body = JSON.parse(requestOptions.body);
        if (body.query.includes('HackathonLoLTournaments')) {
          return response({ tournaments: {
            edges: [{ node: { id: 'lck-id', name: 'LCK' } }],
            pageInfo: { hasNextPage: false, endCursor: null },
          } });
        }
        if (!body.variables.after) {
          return response({ allSeries: {
            edges: [{ node: { id: 's-1', startTimeScheduled: '2026-01-01T00:00:00Z', tournament: { id: 'lck-id', name: 'LCK' } } }],
            pageInfo: { hasNextPage: true, endCursor: 'cursor-1' },
          } });
        }
        return response({ allSeries: {
          edges: [{ node: { id: 's-2', startTimeScheduled: '2026-01-02T00:00:00Z', tournament: { id: 'lck-id', name: 'LCK' } } }],
          pageInfo: { hasNextPage: false, endCursor: 'cursor-2' },
        } });
      },
      cacheRoot,
      now: new Date('2026-06-01T00:00:00Z'),
      from: '2025-06-01',
      to: '2026-06-01',
    };
    await discoverGridLoLSeries(options);
    assert.equal(fetches, 3);
    assert.deepEqual(waits, ['centralData', 'centralData', 'centralData']);

    await discoverGridLoLSeries(options);
    assert.equal(fetches, 3, 'cached pages make no network calls');
    assert.equal(waits.length, 3, 'cached pages trigger no pacing waits');
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test('paginates the tournaments connection instead of only reading its first page', async () => {
  const requests = [];
  const cacheRoot = await mkdtemp(join(tmpdir(), 'rift-grid-central-tournament-pages-'));
  try {
    const result = await discoverGridLoLSeries({
      apiKey: 'key',
      tournamentIds: ['LCK'],
      fetchImpl: async (_url, options) => {
        const body = JSON.parse(options.body);
        requests.push(body);
        if (body.query.includes('HackathonLoLTournaments')) {
          if (!body.variables.after) {
            return response({ tournaments: {
              edges: [{ node: { id: '900', name: 'LCK 2020 Spring' } }],
              pageInfo: { hasNextPage: true, endCursor: 't-cursor-1' },
            } });
          }
          return response({ tournaments: {
            edges: [{ node: { id: '901', name: 'LCK 2026 Spring' } }],
            pageInfo: { hasNextPage: false, endCursor: 't-cursor-2' },
          } });
        }
        return response({ allSeries: {
          edges: [{ node: { id: 's-2026', startTimeScheduled: '2026-01-01T00:00:00Z', tournament: { id: '901', name: 'LCK 2026 Spring' } } }],
          pageInfo: { hasNextPage: false, endCursor: null },
        } });
      },
      cacheRoot,
      now: new Date('2026-06-01T00:00:00Z'),
      from: '2025-06-01',
      to: '2026-06-01',
    });
    const tournamentRequests = requests.filter((body) => body.query.includes('HackathonLoLTournaments'));
    assert.equal(tournamentRequests.length, 2);
    assert.equal(tournamentRequests[1].variables.after, 't-cursor-1');
    const seriesRequest = requests.find((body) => body.query.includes('HackathonEligibleSeries'));
    assert.deepEqual(seriesRequest.variables.tournamentIds, ['900', '901']);
    assert.deepEqual(result.series.map((series) => series.id), ['s-2026']);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test('discovers international tournaments only when includeInternational is enabled', async () => {
  const makeFetch = () => async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.query.includes('HackathonLoLTournaments')) {
      return response({ tournaments: { edges: [
        { node: { id: '101', name: 'LCK 2026 Spring' } },
        { node: { id: '999', name: 'Worlds 2026' } },
      ] } });
    }
    return response({ allSeries: {
      edges: [
        { node: { id: 's-lck', startTimeScheduled: '2026-01-01T00:00:00Z', tournament: { id: '101', name: 'LCK 2026 Spring' } } },
        { node: { id: 's-worlds', startTimeScheduled: '2026-10-01T00:00:00Z', tournament: { id: '999', name: 'Worlds 2026' } } },
      ],
      pageInfo: { hasNextPage: false, endCursor: null },
    } });
  };
  const base = {
    apiKey: 'key',
    now: new Date('2026-12-01T00:00:00Z'),
    from: '2025-12-01',
    to: '2026-12-01',
  };
  const regionalRoot = await mkdtemp(join(tmpdir(), 'rift-grid-regional-'));
  const intlRoot = await mkdtemp(join(tmpdir(), 'rift-grid-intl-'));
  try {
    const regional = await discoverGridLoLSeries({ ...base, fetchImpl: makeFetch(), cacheRoot: regionalRoot });
    assert.deepEqual(regional.series.map((s) => s.id), ['s-lck'], 'international series stay out of regional discovery by default');

    const withIntl = await discoverGridLoLSeries({ ...base, fetchImpl: makeFetch(), cacheRoot: intlRoot, includeInternational: true });
    assert.deepEqual(withIntl.series.map((s) => s.id).sort(), ['s-lck', 's-worlds']);
    assert.ok(withIntl.tournaments.some((t) => t.id === '999'));
    assert.equal(extractGridLeagueCode('Worlds 2026'), 'INTL');
    assert.equal(extractGridLeagueCode('Mid-Season Invitational 2026'), 'INTL');
  } finally {
    await rm(regionalRoot, { recursive: true, force: true });
    await rm(intlRoot, { recursive: true, force: true });
  }
});

test('includeInternational adds international tournaments on top of a regional league filter', async () => {
  const makeFetch = () => async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.query.includes('HackathonLoLTournaments')) {
      return response({ tournaments: { edges: [
        { node: { id: '101', name: 'LCK 2026 Spring' } },
        { node: { id: '102', name: 'LCS 2026 Spring' } },
        { node: { id: '999', name: 'Worlds 2026' } },
      ] } });
    }
    const requestedTournamentIds = new Set(body.variables?.tournamentIds ?? []);
    const edges = [
      { node: { id: 's-lck', startTimeScheduled: '2026-01-01T00:00:00Z', tournament: { id: '101', name: 'LCK 2026 Spring' } } },
      { node: { id: 's-lcs', startTimeScheduled: '2026-02-01T00:00:00Z', tournament: { id: '102', name: 'LCS 2026 Spring' } } },
      { node: { id: 's-worlds', startTimeScheduled: '2026-10-01T00:00:00Z', tournament: { id: '999', name: 'Worlds 2026' } } },
    ].filter(({ node }) => requestedTournamentIds.has(node.tournament.id));
    return response({ allSeries: {
      edges,
      pageInfo: { hasNextPage: false, endCursor: null },
    } });
  };
  const base = {
    apiKey: 'key',
    now: new Date('2026-12-01T00:00:00Z'),
    from: '2025-12-01',
    to: '2026-12-01',
  };
  const roots = [];
  const freshRoot = async () => {
    const root = await mkdtemp(join(tmpdir(), 'rift-grid-intl-filter-'));
    roots.push(root);
    return root;
  };
  try {
    const regionalOnly = await discoverGridLoLSeries({ ...base, fetchImpl: makeFetch(), cacheRoot: await freshRoot(), tournamentIds: ['LCK'] });
    assert.deepEqual(regionalOnly.series.map((s) => s.id), ['s-lck'], 'a league filter without the flag stays regional-only');

    const withIntl = await discoverGridLoLSeries({ ...base, fetchImpl: makeFetch(), cacheRoot: await freshRoot(), tournamentIds: ['LCK'], includeInternational: true });
    assert.deepEqual(withIntl.series.map((s) => s.id).sort(), ['s-lck', 's-worlds'], 'the flag adds INTL on top of the league filter instead of being overridden by it');

    const intlOnly = await discoverGridLoLSeries({ ...base, fetchImpl: makeFetch(), cacheRoot: await freshRoot(), tournamentIds: ['INTL'], includeInternational: true });
    assert.deepEqual(intlOnly.series.map((s) => s.id), ['s-worlds'], 'an explicit INTL league filter resolves to international tournaments only');
  } finally {
    for (const root of roots) await rm(root, { recursive: true, force: true });
  }
});

test('accepts league names in tournamentIds and resolves them to numeric tournament IDs', async () => {
  const requests = [];
  const cacheRoot = await mkdtemp(join(tmpdir(), 'rift-grid-central-leagues-'));
  try {
    const result = await discoverGridLoLSeries({
      apiKey: 'key',
      tournamentIds: ['LCK', 'LPL'],
      fetchImpl: async (_url, options) => {
        const body = JSON.parse(options.body);
        requests.push(body);
        if (body.query.includes('HackathonLoLTournaments')) {
          return response({ tournaments: { edges: [
            { node: { id: '101', name: 'LCK · Spring' } },
            { node: { id: '102', name: 'LEC · Summer' } },
            { node: { id: '103', name: 'LPL · Spring' } },
          ] } });
        }
        return response({ allSeries: {
          edges: [{ node: { id: 's-lck', startTimeScheduled: '2026-01-01T00:00:00Z', tournament: { id: '101', name: 'LCK · Spring' } } }],
          pageInfo: { hasNextPage: false, endCursor: null },
        } });
      },
      cacheRoot,
      now: new Date('2026-06-01T00:00:00Z'),
      from: '2025-06-01',
      to: '2026-06-01',
    });
    assert.deepEqual(requests[1].variables.tournamentIds, ['101', '103']);
    assert.deepEqual(result.series.map((series) => series.id), ['s-lck']);
    assert.deepEqual(result.tournaments.map((tournament) => tournament.id), ['101', '103']);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});

test('filters Central Data discovery by explicit tournamentIds and extracts league codes', async () => {
  assert.equal(extractGridLeagueCode('LCK · Spring Split'), 'LCK');
  assert.equal(extractGridLeagueCode('World Championship'), 'INTL');
  const requests = [];
  const cacheRoot = await mkdtemp(join(tmpdir(), 'rift-grid-central-filter-'));
  try {
    const result = await discoverGridLoLSeries({
      apiKey: 'key',
      tournamentIds: ['lpl-id'],
      fetchImpl: async (_url, options) => {
        const body = JSON.parse(options.body);
        requests.push(body);
        if (body.query.includes('HackathonLoLTournaments')) {
          return response({ tournaments: { edges: [
            { node: { id: 'lck-id', name: 'LCK' } },
            { node: { id: 'lpl-id', name: 'LPL' } },
          ] } });
        }
        return response({ allSeries: {
          edges: [{ node: { id: 's-lpl', startTimeScheduled: '2026-01-01T00:00:00Z', tournament: { id: 'lpl-id', name: 'LPL' } } }],
          pageInfo: { hasNextPage: false, endCursor: null },
        } });
      },
      cacheRoot,
      now: new Date('2026-12-10T00:00:00Z'),
    });
    assert.deepEqual(requests[1].variables.tournamentIds, ['lpl-id']);
    assert.deepEqual(result.series.map((s) => s.id), ['s-lpl']);
    assert.deepEqual(result.tournaments.map((t) => t.id), ['lpl-id']);
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }
});