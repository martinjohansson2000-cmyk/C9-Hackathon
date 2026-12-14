import assert from 'node:assert/strict';
import test from 'node:test';
import { createGridPacer, GRID_RATE_TIERS, parseRetryAfterMs, requestWithRetry, resolveGridRateTier } from './gridRetry.mjs';

function fakeClock() {
  let now = 0;
  const delays = [];
  return {
    delays,
    nowImpl: () => now,
    sleepImpl: async (ms) => { delays.push(ms); now += ms; },
    advance: (ms) => { now += ms; },
  };
}

test('retries 429 responses honoring Retry-After before succeeding', async () => {
  const delays = [];
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls <= 2) return new Response('rate limited', { status: 429, headers: { 'Retry-After': '2' } });
    return Response.json({ ok: true });
  };
  const response = await requestWithRetry(fetchImpl, 'https://example.test/graphql', () => ({ method: 'POST' }), {
    baseDelayMs: 100,
    randomImpl: () => 0,
    sleepImpl: async (ms) => { delays.push(ms); },
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [2000, 2000]);
});

test('backs off exponentially with jitter on transient 5xx and network errors', async () => {
  const delays = [];
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) return new Response('unavailable', { status: 503 });
    if (calls === 2) throw new Error('socket reset');
    return Response.json({ ok: true });
  };
  const response = await requestWithRetry(fetchImpl, 'https://example.test/graphql', () => ({ method: 'POST' }), {
    baseDelayMs: 100,
    randomImpl: () => 0.5,
    sleepImpl: async (ms) => { delays.push(ms); },
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [150, 250]);
});

test('does not retry non-retryable statuses and rethrows after exhausting retries', async () => {
  let unauthorizedCalls = 0;
  const unauthorized = await requestWithRetry(async () => {
    unauthorizedCalls += 1;
    return new Response('', { status: 401 });
  }, 'https://example.test/graphql', () => ({ method: 'POST' }), { sleepImpl: async () => {} });
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorizedCalls, 1);

  let calls = 0;
  await assert.rejects(() => requestWithRetry(async () => {
    calls += 1;
    throw new Error('network down');
  }, 'https://example.test/graphql', () => ({ method: 'POST' }), {
    maxRetries: 2,
    sleepImpl: async () => {},
  }), /network down/);
  assert.equal(calls, 3);
});

test('defines exact open and closed GRID rate-tier presets', () => {
  assert.deepEqual(GRID_RATE_TIERS.open.centralData, { requestsPerMinute: 20, minIntervalMs: 3100 });
  assert.deepEqual(GRID_RATE_TIERS.open.seriesState, { requestsPerMinute: 180, minIntervalMs: 350, perSeriesRequestsPerMinute: 6, perSeriesMinIntervalMs: 10100 });
  assert.deepEqual(GRID_RATE_TIERS.open.fileDownload, { requestsPerMinute: 20, minIntervalMs: 3100 });
  assert.deepEqual(GRID_RATE_TIERS.closed.centralData, { requestsPerMinute: 40, minIntervalMs: 1550 });
  assert.deepEqual(GRID_RATE_TIERS.closed.seriesState, { requestsPerMinute: 1200, minIntervalMs: 60, perSeriesRequestsPerMinute: 75, perSeriesMinIntervalMs: 850 });
  assert.deepEqual(GRID_RATE_TIERS.closed.fileDownload, { requestsPerMinute: 20, minIntervalMs: 3100 });
  assert.equal(resolveGridRateTier(), GRID_RATE_TIERS.open);
  assert.throws(() => resolveGridRateTier('turbo'), /rate tier must be "open" or "closed"/);
});

test('paces Central Data and File Download buckets by tier with no wait on the first request', async () => {
  const clock = fakeClock();
  const pacer = createGridPacer({ tier: 'open', nowImpl: clock.nowImpl, sleepImpl: clock.sleepImpl });
  await pacer.waitForSlot('centralData');
  await pacer.waitForSlot('centralData');
  await pacer.waitForSlot('fileDownload');
  await pacer.waitForSlot('fileDownload');
  assert.deepEqual(clock.delays, [3100, 3100]);

  const closedClock = fakeClock();
  const closedPacer = createGridPacer({ tier: 'closed', nowImpl: closedClock.nowImpl, sleepImpl: closedClock.sleepImpl });
  await closedPacer.waitForSlot('centralData');
  await closedPacer.waitForSlot('centralData');
  assert.deepEqual(closedClock.delays, [1550]);

  // After time passes beyond the interval, no sleep is needed.
  clock.advance(5000);
  await pacer.waitForSlot('centralData');
  assert.deepEqual(clock.delays, [3100, 3100]);
});

test('paces Series State overall and per-series windows independently', async () => {
  const clock = fakeClock();
  const pacer = createGridPacer({ tier: 'open', nowImpl: clock.nowImpl, sleepImpl: clock.sleepImpl });
  await pacer.waitForSlot('seriesState', 'series-a');
  await pacer.waitForSlot('seriesState', 'series-a');
  assert.deepEqual(clock.delays, [350, 9750], 'same series is governed by the 6 req/min per-series window after overall spacing');

  const otherClock = fakeClock();
  const otherPacer = createGridPacer({ tier: 'open', nowImpl: otherClock.nowImpl, sleepImpl: otherClock.sleepImpl });
  await otherPacer.waitForSlot('seriesState', 'series-a');
  await otherPacer.waitForSlot('seriesState', 'series-b');
  assert.deepEqual(otherClock.delays, [350], 'a different series is governed by the overall 180 req/min spacing');
});

test('invokes paceImpl before every retry attempt', async () => {
  const paces = [];
  let calls = 0;
  const response = await requestWithRetry(async () => {
    calls += 1;
    return calls === 1 ? new Response('limited', { status: 429 }) : Response.json({ ok: true });
  }, 'https://example.test/graphql', () => ({ method: 'POST' }), {
    sleepImpl: async () => {},
    paceImpl: async (attempt) => { paces.push(attempt); },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(paces, [0, 1]);
});

test('parses Retry-After seconds and HTTP-date forms', () => {
  assert.equal(parseRetryAfterMs('3'), 3000);
  const now = Date.parse('2026-12-10T00:00:00Z');
  assert.equal(parseRetryAfterMs('Thu, 10 Dec 2026 00:00:05 GMT', now), 5000);
  assert.equal(parseRetryAfterMs('not-a-date', now), undefined);
  assert.equal(parseRetryAfterMs(undefined, now), undefined);
});
