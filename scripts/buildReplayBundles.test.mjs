import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildReplayBundles, describeInvalidBundleReasons, resolveCliGridDiscover, shouldFailIngestionRun, toGameReplayBundle } from './buildReplayBundles.mjs';
import { createReplayBuilder, isGameReplayBundle } from '../src/domain/replay/ReplayBundle.ts';
import { getDraftSequence } from '../src/core/draftCore.ts';

test('GRID flags imply discovery mode when a GRID_API_KEY is available from env or .env.local', () => {
  assert.equal(resolveCliGridDiscover({ tournamentIds: ['LCK', 'LEC', 'LPL', 'LCS', 'LTA'], hasApiKey: true }), true);
  assert.equal(resolveCliGridDiscover({ from: '2025-01-01', hasApiKey: true }), true);
  assert.equal(resolveCliGridDiscover({ forceRefresh: true, hasApiKey: true }), true);
  assert.equal(resolveCliGridDiscover({ discover: true, hasApiKey: true }), true);
  assert.equal(resolveCliGridDiscover({ includeInternational: true, hasApiKey: true }), true, '--include-international implies discovery');
  assert.throws(
    () => resolveCliGridDiscover({ includeInternational: true, hasApiKey: false }),
    /GRID_API_KEY must be set in \.env\.local/,
  );
  assert.equal(resolveCliGridDiscover({ tournamentIds: ['LCK'], seriesId: 'series-a', hasApiKey: true }), false, 'an explicit series keeps Series State mode');
  assert.equal(resolveCliGridDiscover({ hasApiKey: false }), false, 'local archive mode needs no key');
  assert.throws(
    () => resolveCliGridDiscover({ tournamentIds: ['LCK', 'LEC', 'LPL', 'LCS', 'LTA'], hasApiKey: false }),
    /GRID_API_KEY must be set in \.env\.local or the environment/,
  );
  assert.throws(
    () => resolveCliGridDiscover({ discover: true, hasApiKey: false }),
    /GRID_API_KEY must be set in \.env\.local or the environment/,
  );
});

test('builds compact per-game bundles with absolute state and classified timestamped event records', () => {
  const envelopes = [{
    occurredAt: '2026-01-01T10:10:00Z',
    sequenceNumber: 8,
    events: [{
      type: 'player-killed-player',
      sequenceNumber: 8,
      actor: { id: 'player-a', state: { clock: { currentSeconds: 600 } } },
      target: { id: 'player-b' },
      seriesState: {
        id: 'series-a',
        teams: [{ id: 'blue', name: 'Blue', side: 'blue' }, { id: 'red', name: 'Red', side: 'red' }],
        games: [
          { id: 'game-a', clock: { currentSeconds: 600 }, teams: [{ id: 'blue', side: 'blue', netWorth: 1000 }] },
          { id: 'game-b', clock: { currentSeconds: 90 }, teams: [] },
        ],
      },
    }],
  }];
  const bundle = toGameReplayBundle('series-a', 'game-a', envelopes);
  assert.equal(isGameReplayBundle(bundle), true);
  assert.equal(bundle.envelopes[0].events[0].seriesState.games.length, 1);
  assert.deepEqual(bundle.events[0], {
    id: 'game-a:8:player-killed-player:player-a:player-b',
    gameSeconds: 600,
    occurredAt: '2026-01-01T10:10:00Z',
    type: 'player-killed-player',
    category: 'kill',
    actorId: 'player-a',
    targetId: 'player-b',
  });
  assert.equal(createReplayBuilder(bundle).atSeconds('game-a', 600).teams[0].netWorth, 1000);
});

test('omits unsupported, delta-only, and implausible-clock events without manufacturing timestamps', () => {
  const bundle = toGameReplayBundle('series-a', 'game-a', [{
    occurredAt: '2026-01-01T10:00:00Z',
    events: [
      { type: 'player-used-ability', seriesStateDelta: { games: [] } },
      { type: 'player-killed-player', seriesState: { games: [{ id: 'game-a', clock: { currentSeconds: 10801 } }] } },
      { type: 'game-event-without-clock', seriesState: { games: [{ id: 'game-a' }] } },
    ],
  }]);
  assert.equal(bundle.events.length, 0);
  assert.equal(bundle.envelopes.length, 1);
  assert.equal(bundle.envelopes[0].events.length, 2);
});

test('classifies objective events through the canonical GRID objective mapper', () => {
  const bundle = toGameReplayBundle('series-a', 'game-a', [{
    occurredAt: '2026-01-01T10:06:00Z',
    events: [{
      type: 'player-killed-ATierNPC',
      actor: { id: 'player-a', state: { clock: { currentSeconds: 360 } } },
      target: { id: 'SRU_Dragon_Water' },
      seriesState: { games: [{ id: 'game-a', clock: { currentSeconds: 360 } }] },
    }],
  }]);
  assert.equal(bundle.events[0].category, 'objective');
});

test('carries team-scoped kill identities and bound Match-v5 positions into a per-game bundle', () => {
  const bundle = toGameReplayBundle('series-a', 'game-a', [{
    occurredAt: '2026-01-01T10:10:00Z',
    sequenceNumber: 8,
    events: [{
      type: 'player-killed-player',
      actor: { id: 'same-player-id', state: { teamId: 'grid-blue', clock: { currentSeconds: 600 } } },
      target: { id: 'same-player-id', state: { teamId: 'grid-red' } },
      seriesState: { id: 'series-a', games: [{ id: 'game-a', clock: { currentSeconds: 600 }, teams: [] }] },
    }],
  }], {
    metadata: { matchId: 'KR_123' },
    participantBindings: [{ participantId: 1, playerId: 'same-player-id', teamId: 'grid-blue', side: 'blue' }],
    info: { frames: [{ timestamp: 600_000, participantFrames: {
      1: { participantId: 1, position: { x: 7_435, y: 7_490 } },
    } }] },
  });

  assert.equal(isGameReplayBundle(bundle), true);
  assert.equal(bundle.events[0].actorTeamId, 'grid-blue');
  assert.equal(bundle.events[0].targetTeamId, 'grid-red');
  assert.equal(bundle.matchV5Timeline.positions[0].xPct, 50);
  assert.equal(bundle.matchV5Timeline.positions[0].side, 'blue');
});

test('keeps GRID money and raw player positions in the validated per-game snapshot', () => {
  const bundle = toGameReplayBundle('series-a', 'game-a', [{
    events: [{
      type: 'grid-series-state-snapshot',
      seriesState: {
        id: 'series-a',
        startedAt: '2026-01-01T10:00:00Z',
        started: true,
        finished: false,
        games: [{
          id: 'game-a',
          sequenceNumber: 2,
          started: true,
          clock: { currentSeconds: 360 },
          teams: [{ id: 'blue-team', side: 'blue', money: 850, netWorth: 12_500, players: [{
            id: 'player-a', money: 150, netWorth: 4_300, position: { x: 7_435, y: 7_490 },
          }] }],
        }],
      },
    }],
  }], undefined, 'grid-series-state');

  assert.equal(isGameReplayBundle(bundle), true);
  assert.equal(bundle.source, 'grid-series-state');
  const seriesState = bundle.envelopes[0].events[0].seriesState;
  assert.equal(seriesState.startedAt, '2026-01-01T10:00:00Z');
  assert.equal(seriesState.started, true);
  assert.equal(seriesState.finished, false);
  const game = seriesState.games[0];
  assert.equal(game.sequenceNumber, 2);
  assert.equal(game.started, true);
  assert.equal(game.teams[0].money, 850);
  assert.equal(game.teams[0].players[0].money, 150);
  assert.deepEqual(game.teams[0].players[0].position, { x: 7_435, y: 7_490 });
});

test('preserves patch, result, complete ordered draft actions and available game metrics as optional metadata', () => {
  const teams = ['blue', 'red'].map((side) => ({
    id: `${side}-team`, name: `${side} name`, side, won: side === 'blue', kills: side === 'blue' ? 18 : 12,
    netWorth: side === 'blue' ? 42_000 : 37_000,
    players: Array.from({ length: 5 }, (_, index) => ({
      id: `${side}-player-${index + 1}`, name: `${side} player ${index + 1}`,
      role: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'][index], kills: index, deaths: 0, assists: 3,
      netWorth: 8_000 + index, character: { id: `${side}-pick-${index + 1}`, name: `${side} champion ${index + 1}` },
    })),
  }));
  const pickSlots = { blue: 0, red: 0 };
  const draftActions = getDraftSequence('blue').map(({ side, type }, index) => {
    if (type === 'pick') pickSlots[side] += 1;
    const championId = type === 'pick' ? `${side}-pick-${pickSlots[side]}` : `${side}-ban-${index + 1}`;
    return {
      sequenceNumber: index + 1,
      type,
      drafter: { id: `${side}-team`, name: `${side} name` },
      draftable: { id: championId, name: `${side} champion ${pickSlots[side] || index + 1}` },
    };
  });
  const bundle = toGameReplayBundle('series-meta', 'game-meta', [{ events: [{
    type: 'grid-series-state-snapshot',
    seriesState: {
      id: 'series-meta',
      games: [{ id: 'game-meta', sequenceNumber: 3, finished: true, teams, draftActions }],
    },
  }] }], undefined, 'grid-series-state', [], {
    patch: '16.2', gameNumber: 3, startedAt: '2026-01-01T10:00:00Z', finished: true, winnerTeamId: 'blue-team',
    teams: teams.map(({ id, name, side }) => ({ id, name, side })),
  });

  assert.equal(isGameReplayBundle(bundle), true);
  assert.equal(bundle.envelopes[0].events[0].seriesState.games[0].draftActions?.length, 20, 'the chronological source sequence survives compaction');
  assert.equal(bundle.gameMetadata.patch, '16.2');
  assert.equal(bundle.gameMetadata.gameNumber, 3);
  assert.equal(bundle.gameMetadata.winnerTeamId, 'blue-team');
  assert.equal(bundle.gameMetadata.draftActions.length, 20);
  assert.deepEqual(bundle.gameMetadata.draftActions.filter((action) => action.type === 'pick').map((action) => action.pickSlot), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(bundle.gameMetadata.draftActions[6].role, 'Top');
  assert.equal(bundle.gameMetadata.draftActions[6].playerName, 'blue player 1');
  assert.equal(bundle.gameMetadata.draftActions[6].championName, 'blue champion 1');
  assert.equal(bundle.gameMetadata.teams[0].kills, 18);
  assert.equal(bundle.gameMetadata.teams[0].players[0].netWorth, 8_000);
  assert.equal(bundle.gameMetadata.teams[0].players[0].characterName, 'blue champion 1');

  const duplicateSequence = {
    ...bundle,
    gameMetadata: { ...bundle.gameMetadata, draftActions: [bundle.gameMetadata.draftActions[0], bundle.gameMetadata.draftActions[0]] },
  };
  assert.equal(isGameReplayBundle(duplicateSequence), false);
  const oldBundle = { ...bundle };
  delete oldBundle.gameMetadata;
  assert.equal(isGameReplayBundle(oldBundle), true, 'bundles created before optional game metadata remain valid');
});

test('international bundles preserve exact sequenceNumber ban order from shuffled Series State draftActions', () => {
  const teams = ['blue', 'red'].map((side) => ({
    id: `${side}-team`, name: `${side} name`, side, won: side === 'blue',
    players: Array.from({ length: 5 }, (_, index) => ({
      id: `${side}-player-${index + 1}`, name: `${side} player ${index + 1}`,
      character: { id: `uuid-${side}-pick-${index + 1}`, name: `${side} champion ${index + 1}` },
    })),
  }));
  const pickSlots = { blue: 0, red: 0 };
  // Raw INTL Series State shape: string sequenceNumbers, drafter carries
  // the entity type discriminator, draftable ids are GRID UUIDs.
  const rawActions = getDraftSequence('blue').map(({ side, type }, index) => {
    if (type === 'pick') pickSlots[side] += 1;
    return {
      sequenceNumber: String(index + 1),
      type,
      drafter: { id: `${side}-team`, type: 'team' },
      draftable: { id: `uuid-${side}-${type}-${index + 1}`, name: `${side} ${type} champion ${index + 1}` },
    };
  });
  const shuffled = [...rawActions].reverse();
  const bundle = toGameReplayBundle('series-intl', 'game-intl', [{ events: [{
    type: 'grid-series-state-snapshot',
    seriesState: { id: 'series-intl', games: [{ id: 'game-intl', teams, draftActions: shuffled }] },
  }] }], undefined, 'grid-series-state', [], {
    tournamentName: 'Worlds - 2025 (Knockouts: Knockouts)',
  });

  assert.equal(isGameReplayBundle(bundle), true);
  assert.equal(bundle.gameMetadata.leagueCode, 'INTL');
  const actions = bundle.gameMetadata.draftActions;
  assert.deepEqual(actions.map((action) => action.sequenceNumber), Array.from({ length: 20 }, (_, i) => i + 1), 'actions are sorted numerically by sequenceNumber');
  assert.deepEqual(
    actions.filter((action) => action.type === 'ban').map((action) => action.sequenceNumber),
    [1, 2, 3, 4, 5, 6, 13, 14, 15, 16],
    'exact ban turn order 1..10 is preserved',
  );
  assert.ok(actions.every((action) => action.side === 'blue' || action.side === 'red'), 'every action is mapped to Blue/Red');
  assert.equal(actions[0].side, 'blue');
  assert.equal(actions[1].side, 'red');
  assert.deepEqual(actions.filter((action) => action.type === 'pick').map((action) => action.pickSlot), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test('overflow draft picks beyond slot 10 drop the pickSlot instead of invalidating the bundle', () => {
  const teams = ['blue', 'red'].map((side) => ({
    id: `${side}-team`, name: `${side} name`, side,
    players: Array.from({ length: 5 }, (_, index) => ({
      id: `${side}-player-${index + 1}`, name: `${side} player ${index + 1}`,
      character: { id: `${side}-pick-${index + 1}`, name: `${side} champion ${index + 1}` },
    })),
  }));
  const draftActions = getDraftSequence('blue').map(({ side, type }, index) => ({
    sequenceNumber: index + 1,
    type,
    drafter: { id: `${side}-team` },
    draftable: { id: `${side}-champion-${index + 1}`, name: `${side} champion ${index + 1}` },
  }));
  draftActions.push({
    sequenceNumber: 21,
    type: 'pick',
    drafter: { id: 'blue-team' },
    draftable: { id: 'blue-extra-pick', name: 'Extra Pick' },
  });
  const bundle = toGameReplayBundle('series-overflow', 'game-overflow', [{ events: [{
    type: 'grid-series-state-snapshot',
    seriesState: { id: 'series-overflow', games: [{ id: 'game-overflow', teams, draftActions }] },
  }] }], undefined, 'grid-series-state', [], {});
  assert.equal(isGameReplayBundle(bundle), true);
  const picks = bundle.gameMetadata.draftActions.filter((action) => action.type === 'pick');
  assert.equal(picks.length, 11);
  assert.deepEqual(picks.slice(0, 10).map((action) => action.pickSlot), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(picks.at(-1).pickSlot, undefined, 'the 21st upstream action keeps its sequence without an out-of-range pickSlot');
});

test('bundle slimming preserves explicit GRID roles and participation status', () => {
  const teams = [{
    id: 'blue-team', name: 'Blue', side: 'blue',
    players: [
      { id: 'player-1', name: 'One', roles: [{ id: 'top-lane' }], participationStatus: 'active', character: { id: 'champ-1', name: 'Champion One' } },
      { id: 'player-2', name: 'Two', roles: [], participationStatus: 'inactive' },
      { id: 'player-3', name: 'Three', roles: ['opaque-uuid'], participationStatus: 'active', character: { id: 'champ-3', name: 'Champion Three' } },
    ],
  }];
  const bundle = toGameReplayBundle('series-roles', 'game-roles', [{ events: [{
    type: 'grid-series-state-snapshot',
    seriesState: { id: 'series-roles', games: [{ id: 'game-roles', teams }] },
  }] }], undefined, 'grid-series-state', [], {});
  assert.equal(isGameReplayBundle(bundle), true, 'preserved explicit role fields keep the bundle schema-valid');
  const envelopePlayers = bundle.envelopes[0].events[0].seriesState.games[0].teams[0].players;
  assert.deepEqual(envelopePlayers[0].roles, [{ id: 'top-lane' }]);
  assert.equal(envelopePlayers[0].participationStatus, 'active');
  assert.equal(envelopePlayers[1].roles, undefined, 'empty roles lists are slimmed away instead of inventing a lane');
  assert.equal(envelopePlayers[1].participationStatus, 'inactive');
  assert.deepEqual(envelopePlayers[2].roles, [{ id: 'opaque-uuid' }], 'opaque ids are preserved verbatim for the resolver to refuse');
  const metadataPlayers = bundle.gameMetadata.teams[0].players;
  assert.deepEqual(metadataPlayers[0].roles, ['top-lane']);
  assert.equal(metadataPlayers[0].participationStatus, 'active');
  assert.equal(metadataPlayers[2].participationStatus, 'active');
});

test('invalid bundle diagnostics name the failing draft-action checks', () => {
  const reasons = describeInvalidBundleReasons({
    version: 1,
    seriesId: 's',
    gameId: 'g',
    envelopes: [],
    events: [],
    gameMetadata: {
      draftActions: [
        { sequenceNumber: 1, type: 'pick', teamId: 'a', championId: 'c1', pickSlot: 11 },
        { sequenceNumber: 1, type: 'ban', teamId: 'b', championId: 'c2' },
      ],
    },
  });
  assert.ok(reasons.some((r) => r.includes('pickSlot out of range: 11')));
  assert.ok(reasons.some((r) => r.includes('duplicate draftAction sequenceNumber 1')));
});

test('ingestion runs only fail loudly when nothing was written or skipped', () => {
  assert.equal(shouldFailIngestionRun({ seriesFailed: 5, bundlesWritten: 0, bundlesSkipped: 3992 }), false);
  assert.equal(shouldFailIngestionRun({ seriesFailed: 5, bundlesWritten: 12, bundlesSkipped: 0 }), false);
  assert.equal(shouldFailIngestionRun({ seriesFailed: 5, bundlesWritten: 0, bundlesSkipped: 0 }), true);
  assert.equal(shouldFailIngestionRun({ seriesFailed: 0, bundlesWritten: 0, bundlesSkipped: 0 }), false);
  // Permanent upstream quarantines are diagnostics and never fail a run alone.
  assert.equal(shouldFailIngestionRun({ seriesFailed: 0, seriesQuarantined: 5, bundlesWritten: 0, bundlesSkipped: 0 }), false);
  assert.equal(shouldFailIngestionRun({ seriesFailed: 0, seriesQuarantined: 5, bundlesWritten: 0, bundlesSkipped: 3992 }), false);
  assert.equal(shouldFailIngestionRun({ seriesFailed: 1, seriesQuarantined: 5, bundlesWritten: 0, bundlesSkipped: 0 }), true, 'a transient failure with no progress still fails');
});

test('permanent upstream series failures are quarantined, cached, and reported without failing discovery', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-grid-quarantine-series-'));
  const outputRoot = join(root, 'private');
  const seriesStateCacheRoot = join(root, 'series-cache');
  let deadFetches = 0;
  let summary;
  const options = {
    discover: true,
    apiTier: 'open',
    apiKey: 'secret-test-key',
    outputRoot,
    centralCacheRoot: join(root, 'cache'),
    seriesStateCacheRoot,
    diagnostics: () => {},
    onSummary: (value) => { summary = value; },
    seriesDiscoveryFetcher: async () => ({
      from: '2024-12-10T00:00:00.000Z',
      to: '2026-12-10T00:00:00.000Z',
      tournaments: [{ id: 'lpl-1', name: 'LPL' }],
      cache: { tournaments: false, pages: 1, pagesHit: 0 },
      series: [{ id: 'series-dead' }, { id: 'series-empty' }, { id: 'series-good' }],
    }),
    seriesStateFetcher: async (id) => {
      if (id === 'series-dead') {
        deadFetches += 1;
        throw Object.assign(new Error('GRID returned no Series State for series series-dead'), { permanent: true, code: 'GRID_PERMANENT_SERIES_FAILURE', seriesId: 'series-dead' });
      }
      if (id === 'series-empty') {
        // Live shape of series 2979664: a state with no games at all.
        return { id, games: [] };
      }
      return { id, games: [{ id: 'game-good', clock: { currentSeconds: 60 }, teams: [{ id: 'blue', side: 'blue', netWorth: 10 }] }] };
    },
  };
  try {
    const first = await buildReplayBundles(options);
    assert.equal(first.bundlesWritten, 1);
    assert.equal(first.seriesFailed, 0, 'permanent failures are not transient series failures');
    assert.equal(first.seriesQuarantined, 2);
    assert.deepEqual(first.errors.map((entry) => entry.seriesId).sort(), ['series-dead', 'series-empty']);
    assert.ok(first.errors.every((entry) => entry.permanent === true));
    assert.equal(summary.seriesQuarantined, 2);
    assert.equal(shouldFailIngestionRun({ seriesFailed: first.seriesFailed, seriesQuarantined: first.seriesQuarantined, bundlesWritten: first.bundlesWritten, bundlesSkipped: summary.bundlesSkipped }), false);

    // The dead series is cached as a permanent failure: a second sweep must
    // not refetch it, while still reporting the same quarantine diagnostics.
    const second = await buildReplayBundles(options);
    assert.equal(deadFetches, 1, 'permanent failure marker prevents refetching the dead series');
    assert.equal(second.seriesFailed, 0);
    assert.equal(second.seriesQuarantined, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a single permanent upstream series resolves to a quarantined result instead of throwing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-grid-quarantine-single-'));
  let summary;
  try {
    const result = await buildReplayBundles({
      seriesId: 'series-dead',
      outputRoot: join(root, 'private'),
      seriesStateCacheRoot: join(root, 'cache'),
      apiTier: 'open',
      apiKey: 'test-key',
      onSummary: (value) => { summary = value; },
      seriesStateFetcher: async () => {
        throw Object.assign(new Error('GRID returned no Series State for series series-dead'), { permanent: true, code: 'GRID_PERMANENT_SERIES_FAILURE', seriesId: 'series-dead' });
      },
    });
    assert.deepEqual(
      { gamesSeen: result.gamesSeen, bundlesWritten: result.bundlesWritten, seriesFailed: result.seriesFailed, seriesQuarantined: result.seriesQuarantined },
      { gamesSeen: 0, bundlesWritten: 0, seriesFailed: 0, seriesQuarantined: 1 },
    );
    assert.equal(result.errors[0].permanent, true);
    assert.equal(summary.seriesQuarantined, 1);
    assert.equal(shouldFailIngestionRun({ seriesFailed: result.seriesFailed, seriesQuarantined: result.seriesQuarantined, bundlesWritten: result.bundlesWritten, bundlesSkipped: summary.bundlesSkipped }), false);

    // Transient failures still throw for a targeted single-series build.
    await assert.rejects(
      () => buildReplayBundles({
        seriesId: 'series-flaky',
        outputRoot: join(root, 'private-2'),
        seriesStateCacheRoot: join(root, 'cache-2'),
        apiTier: 'open',
        apiKey: 'test-key',
        seriesStateFetcher: async () => { throw new Error('GRID Series State request failed with HTTP 503'); },
      }),
      /HTTP 503/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('an invalid game bundle is quarantined without aborting its series', async () => {
  const outputRoot = await mkdtemp(join(tmpdir(), 'rift-grid-quarantine-'));
  let summary;
  try {
    const duplicateActions = [
      { sequenceNumber: 1, type: 'pick', drafter: { id: 'blue-team' }, draftable: { id: 'champ-1', name: 'One' } },
      { sequenceNumber: 1, type: 'ban', drafter: { id: 'red-team' }, draftable: { id: 'champ-2', name: 'Two' } },
    ];
    const result = await buildReplayBundles({
      seriesId: 'series-q',
      outputRoot,
      seriesStateCacheRoot: join(outputRoot, 'cache'),
      apiTier: 'open',
      apiKey: 'test-key',
      onSummary: (value) => { summary = value; },
      seriesStateFetcher: async () => ({
        id: 'series-q',
        games: [
          { id: 'game-good', clock: { currentSeconds: 60 }, teams: [{ id: 'blue-team', side: 'blue', netWorth: 10 }] },
          { id: 'game-bad', clock: { currentSeconds: 60 }, teams: [{ id: 'blue-team', side: 'blue', netWorth: 10 }], draftActions: duplicateActions },
        ],
      }),
    });
    assert.equal(result.bundlesWritten, 1);
    assert.equal(summary.quarantinedGames, 1);
  } finally {
    await rm(outputRoot, { recursive: true, force: true });
  }
});

test('builds private replay bundle files from a fetched GRID Series State without inventing timestamps', async () => {
  const outputRoot = await mkdtemp(join(tmpdir(), 'rift-grid-series-state-'));
  try {
    const result = await buildReplayBundles({
      seriesId: 'series-a',
      gameId: 'game-a',
      outputRoot,
      apiTier: 'open',
      apiKey: 'test-key',
      seriesStateFetcher: async (id, options) => {
        assert.equal(id, 'series-a');
        assert.equal(options.apiKey, 'test-key');
        return {
          id: 'series-a',
          games: [{ id: 'game-a', clock: { currentSeconds: 240 }, teams: [{ id: 'blue', side: 'blue', players: [{ id: 'player-a', position: { x: 1, y: 2 } }] }] }],
        };
      },
    });
    const bundle = JSON.parse(await readFile(join(outputRoot, 'game-a.json'), 'utf8'));
    assert.deepEqual(result, { gamesSeen: 1, bundlesWritten: 1, matchV5TimelinesIncluded: 0, source: 'grid-series-state' });
    assert.equal(isGameReplayBundle(bundle), true);
    assert.equal(bundle.source, 'grid-series-state');
    assert.equal(bundle.envelopes[0].occurredAt, undefined);
    assert.deepEqual(bundle.envelopes[0].events[0].seriesState.games[0].teams[0].players[0].position, { x: 1, y: 2 });
  } finally {
    await rm(outputRoot, { recursive: true, force: true });
  }
});

test('Central Data discovery writes privately by default and adds public output only with explicit permission', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-grid-discovery-'));
  const outputRoot = join(root, 'private');
  const publicOutputRoot = join(root, 'public');
  const cacheRoot = join(root, 'cache');
  let stateFetches = 0;
  try {
    const result = await buildReplayBundles({
      discover: true,
      apiTier: 'open',
      apiKey: 'secret-test-key',
      outputRoot,
      publicOutputRoot,
      publicExport: true,
      centralCacheRoot: cacheRoot,
      seriesStateCacheRoot: join(root, 'series-cache'),
      diagnostics: () => {},
      seriesDiscoveryFetcher: async ({ apiKey, apiTier }) => {
        assert.equal(apiKey, 'secret-test-key');
        assert.equal(apiTier, 'open');
        return {
          from: '2024-12-10T00:00:00.000Z',
          to: '2026-12-10T00:00:00.000Z',
          tournaments: [{ id: 'lck-1', name: 'LCK' }],
          cache: { tournaments: false, pages: 1, pagesHit: 0 },
          series: [{ id: 'series-a' }],
        };
      },
      seriesStateFetcher: async (id) => {
        stateFetches += 1;
        return {
          id,
          games: [{ id: 'game-a', clock: { currentSeconds: 60 }, teams: [{ id: 'blue', side: 'blue', netWorth: 10 }] }],
        };
      },
    });

    const privateBundle = JSON.parse(await readFile(join(outputRoot, 'game-a.json'), 'utf8'));
    const publicBundle = JSON.parse(await readFile(join(publicOutputRoot, 'game-a.json'), 'utf8'));
    assert.equal(stateFetches, 1);
    assert.equal(result.seriesSeen, 1);
    assert.equal(result.gamesSeen, 1);
    assert.equal(result.bundlesWritten, 1);
    assert.equal(isGameReplayBundle(privateBundle), true);
    assert.equal(isGameReplayBundle(publicBundle), true);
    assert.equal(privateBundle.source, 'grid-series-state');
    assert.deepEqual(privateBundle.sources, ['grid-series-state']);
    assert.equal(JSON.stringify(privateBundle).includes('secret-test-key'), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('discovery writes a merged hub index so MSI/Worlds series surface in the Match Data Hub', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-grid-hub-index-'));
  const hubIndexRoot = join(root, 'hub-meta');
  try {
    await mkdir(hubIndexRoot, { recursive: true });
    await writeFile(join(hubIndexRoot, 'discovered-series.csv'), [
      'series_id,event,stage,scheduled_start,teams,file',
      'series-legacy,Legacy Event,Groups,2025-01-01T00:00:00Z,Legacy A vs Legacy B,discovered/series-legacy',
    ].join('\n') + '\n');

    const buildOptions = {
      discover: true,
      apiTier: 'open',
      apiKey: 'secret-test-key',
      outputRoot: join(root, 'private'),
      centralCacheRoot: join(root, 'cache'),
      seriesStateCacheRoot: join(root, 'series-cache'),
      hubIndexRoot,
      includeInternational: true,
      diagnostics: () => {},
      seriesDiscoveryFetcher: async ({ includeInternational }) => {
        assert.equal(includeInternational, true);
        return {
          from: '2025-06-01T00:00:00.000Z',
          to: '2025-12-31T00:00:00.000Z',
          tournaments: [{ id: 'w25', name: 'Worlds - 2025 (Swiss: Swiss)' }],
          cache: { tournaments: false, pages: 1, pagesHit: 0 },
          series: [{
            id: 'worlds-1',
            startTimeScheduled: '2025-10-15T00:00:00Z',
            tournament: { id: 'w25', name: 'Worlds - 2025 (Swiss: Swiss)' },
            format: { nameShortened: 'Swiss' },
            teams: [{ baseInfo: { id: 't1', name: 'Team One' } }, { baseInfo: { id: 't2', name: 'Team Two' } }],
          }],
        };
      },
      seriesStateFetcher: async (id) => ({
        id,
        startedAt: '2025-10-15T00:00:00Z',
        finished: true,
        teams: [
          { id: 't1', name: 'Team One', side: 'blue', won: true, score: 1 },
          { id: 't2', name: 'Team Two', side: 'red', won: false, score: 0 },
        ],
        games: [{
          id: 'worlds-g1',
          sequenceNumber: 1,
          finished: true,
          clock: { currentSeconds: 1800 },
          teams: [
            { id: 't1', name: 'Team One', side: 'blue', won: true, score: 15, players: [{ id: 'p1', name: 'Alpha', participationStatus: 'active', character: { id: 'c1', name: 'Ahri' } }] },
            { id: 't2', name: 'Team Two', side: 'red', won: false, score: 9, players: [{ id: 'p2', name: 'Bravo', participationStatus: 'active', character: { id: 'c2', name: 'Vi' } }] },
          ],
        }],
      }),
    };

    const first = await buildReplayBundles(buildOptions);
    assert.deepEqual(first.hubIndex, { seriesRows: 2, gameRows: 1, rosterRows: 2 });
    const seriesIndex = await readFile(join(hubIndexRoot, 'discovered-series.csv'), 'utf8');
    assert.ok(seriesIndex.includes('series-legacy'), 'pre-existing index rows survive the merge');
    assert.ok(seriesIndex.includes('worlds-1,Worlds - 2025 (Swiss: Swiss),Swiss,2025-10-15T00:00:00Z,Team One vs Team Two,discovered/worlds-1'));
    const gamesIndex = await readFile(join(hubIndexRoot, 'discovered-games.csv'), 'utf8');
    assert.ok(gamesIndex.includes('lol,worlds-1,worlds-g1,,1,,'));
    assert.ok(gamesIndex.includes('True,t1,t1,Team One,blue'));
    const rostersIndex = await readFile(join(hubIndexRoot, 'discovered-rosters.csv'), 'utf8');
    assert.ok(rostersIndex.includes('lol,worlds-1,worlds-g1,1,t1,Team One,blue,p1,Alpha,c1,Ahri,active'));
    assert.ok(rostersIndex.includes('lol,worlds-1,worlds-g1,1,t2,Team Two,red,p2,Bravo,c2,Vi,active'));

    const second = await buildReplayBundles(buildOptions);
    assert.deepEqual(second.hubIndex, { seriesRows: 2, gameRows: 1, rosterRows: 2 }, 're-running merges by key instead of duplicating rows');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('stops discovery batch processing once the target cohort size is reached', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-grid-cohort-'));
  let stateFetches = 0;
  try {
    const result = await buildReplayBundles({
      discover: true,
      apiTier: 'open',
      apiKey: 'secret-test-key',
      outputRoot: join(root, 'private'),
      centralCacheRoot: join(root, 'cache'),
      seriesStateCacheRoot: join(root, 'series-cache'),
      targetCohortSize: 3,
      diagnostics: () => {},
      seriesDiscoveryFetcher: async () => ({
        from: '2024-12-10T00:00:00.000Z',
        to: '2026-12-10T00:00:00.000Z',
        tournaments: [{ id: 'lck-1', name: 'LCK' }],
        cache: { tournaments: false, pages: 1, pagesHit: 0 },
        series: [{ id: 'series-a' }, { id: 'series-b' }, { id: 'series-c' }],
      }),
      seriesStateFetcher: async (id) => {
        stateFetches += 1;
        return {
          id,
          games: [1, 2].map((index) => ({
            id: `${id}-game-${index}`,
            clock: { currentSeconds: 60 },
            teams: [{ id: 'blue', side: 'blue', netWorth: 10 }],
          })),
        };
      },
    });
    assert.equal(stateFetches, 2, 'the third discovered series is never fetched once the cohort target is met');
    assert.equal(result.seriesSeen, 3);
    assert.equal(result.seriesProcessed, 2);
    assert.equal(result.gamesSeen, 4);
    assert.equal(result.targetCohortSize, 3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('validates the GRID rate tier and shares one pacer with both fetchers', async () => {
  await assert.rejects(
    () => buildReplayBundles({ seriesId: 'series-a', rateTier: 'turbo' }),
    /rate tier must be "open" or "closed"/,
  );

  const root = await mkdtemp(join(tmpdir(), 'rift-grid-pacer-'));
  const seenPacers = [];
  try {
    await buildReplayBundles({
      seriesId: 'series-a',
      apiTier: 'open',
      apiKey: 'secret-test-key',
      outputRoot: join(root, 'bundles'),
      seriesStateCacheRoot: join(root, 'series-cache'),
      diagnostics: () => {},
      seriesStateFetcher: async (_id, options) => {
        seenPacers.push(options.pacer);
        return { id: 'series-a', games: [{ id: 'game-a', clock: { currentSeconds: 60 }, teams: [{ id: 'blue', side: 'blue', netWorth: 10 }] }] };
      },
    });
    assert.equal(seenPacers.length, 1);
    assert.equal(typeof seenPacers[0]?.waitForSlot, 'function');
    assert.equal(seenPacers[0].tier, 'open');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('second run without refresh reuses cache and skips already-built bundles', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-grid-resume-'));
  const outputRoot = join(root, 'private');
  let stateFetches = 0;
  let summary;
  const options = {
    discover: true,
    apiTier: 'open',
    apiKey: 'secret-test-key',
    outputRoot,
    centralCacheRoot: join(root, 'cache'),
    seriesStateCacheRoot: join(root, 'series-cache'),
    diagnostics: () => {},
    onSummary: (value) => { summary = value; },
    seriesDiscoveryFetcher: async () => ({
      from: '2024-12-10T00:00:00.000Z',
      to: '2026-12-10T00:00:00.000Z',
      tournaments: [{ id: 'lck-1', name: 'LCK' }],
      cache: { tournaments: false, pages: 1, pagesHit: 0 },
      series: [{ id: 'series-a', tournament: { id: 'lck-1', name: 'LCK' } }],
    }),
    seriesStateFetcher: async (id) => {
      stateFetches += 1;
      return {
        id,
        games: [1, 2].map((index) => ({
          id: `game-${index}`,
          clock: { currentSeconds: 60 },
          teams: [{ id: 'blue', side: 'blue', netWorth: 10, players: [{ id: 'player-1' }] }],
        })),
      };
    },
  };
  try {
    const first = await buildReplayBundles(options);
    assert.equal(first.bundlesWritten, 2);
    assert.equal(summary.fieldCoverage.withPlayerIds, 2);
    assert.equal(summary.leagues.LCK, 2);
    const contentsBefore = await readFile(join(outputRoot, 'game-1.json'), 'utf8');

    const second = await buildReplayBundles(options);
    assert.equal(stateFetches, 1, 'cached Series State is reused instead of refetching');
    assert.equal(second.bundlesWritten, 0);
    assert.equal(second.gamesSeen, 2);
    assert.equal(summary.bundlesSkipped, 2);
    assert.equal(summary.cacheHits, 1);
    assert.equal(await readFile(join(outputRoot, 'game-1.json'), 'utf8'), contentsBefore, 'existing valid bundles are not rewritten');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('skips the Series State fetch entirely when local metadata maps the series to already-built bundles', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-grid-prefetch-skip-'));
  const outputRoot = join(root, 'bundles');
  const dataRoot = join(root, 'data');
  let summary;
  try {
    await mkdir(join(dataRoot, 'meta'), { recursive: true });
    await writeFile(join(dataRoot, 'meta', 'games.csv'), 'title,series_id,game_id,finished,patch,game_number\nlol,series-a,game-a,true,16.1,1\n');
    const existing = toGameReplayBundle('series-a', 'game-a', [{ events: [{
      type: 'grid-series-state-snapshot',
      seriesState: { id: 'series-a', games: [{ id: 'game-a', clock: { currentSeconds: 100 }, teams: [{ id: 'blue', netWorth: 100 }] }] },
    }] }], undefined, 'grid-series-state');
    await mkdir(outputRoot, { recursive: true });
    const bundlePath = join(outputRoot, 'game-a.json');
    const originalContents = `${JSON.stringify(existing)}\n`;
    await writeFile(bundlePath, originalContents);

    const result = await buildReplayBundles({
      seriesId: 'series-a',
      dataRoot,
      outputRoot,
      seriesStateCacheRoot: join(root, 'series-cache'),
      diagnostics: () => {},
      onSummary: (value) => { summary = value; },
      seriesStateFetcher: async () => { throw new Error('must not fetch a series with a valid existing bundle'); },
    });
    assert.equal(result.bundlesWritten, 0);
    assert.equal(result.gamesSeen, 1);
    assert.equal(summary.seriesSkipped, 1);
    assert.equal(summary.bundlesSkipped, 1);
    assert.equal(await readFile(bundlePath, 'utf8'), originalContents);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('does not replace a useful bundle when a fresh Series State has no usable game observation', async () => {
  const outputRoot = await mkdtemp(join(tmpdir(), 'rift-grid-preserve-'));
  try {
    const existing = toGameReplayBundle('series-a', 'game-a', [{ events: [{
      type: 'grid-series-state-snapshot',
      seriesState: { id: 'series-a', games: [{ id: 'game-a', clock: { currentSeconds: 100 }, teams: [{ id: 'blue', netWorth: 100 }] }] },
    }] }], undefined, 'grid-series-state');
    const path = join(outputRoot, 'game-a.json');
    const originalContents = `${JSON.stringify(existing)}\n`;
    await writeFile(path, originalContents);

    const result = await buildReplayBundles({
      seriesId: 'series-a',
      outputRoot,
      diagnostics: () => {},
      seriesStateFetcher: async () => ({ id: 'series-a', games: [{ id: 'game-a' }] }),
    });

    assert.equal(result.bundlesWritten, 0);
    assert.equal(await readFile(path, 'utf8'), originalContents);
  } finally {
    await rm(outputRoot, { recursive: true, force: true });
  }
});

test('reuses the private Series State cache on a repeated build', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-grid-state-cache-'));
  let stateFetches = 0;
  try {
    const options = {
      seriesId: 'series-a',
      outputRoot: join(root, 'bundles'),
      seriesStateCacheRoot: join(root, 'cache'),
      diagnostics: () => {},
      seriesStateFetcher: async () => {
        stateFetches += 1;
        return { id: 'series-a', games: [{ id: 'game-a', clock: { currentSeconds: 60 }, teams: [{ id: 'blue' }] }] };
      },
    };
    await buildReplayBundles(options);
    await buildReplayBundles(options);
    assert.equal(stateFetches, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('derives 10m and 15m checkpoints and preserves items, positions, tournamentName, and leagueCode when observed', () => {
  const envelopes = [
    {
      occurredAt: '2026-03-01T12:10:00Z',
      sequenceNumber: 1,
      events: [{
        type: 'grid-series-state-snapshot',
        seriesState: {
          id: 'series-chk',
          startedAt: '2026-03-01T12:00:00Z',
          games: [{
            id: 'game-chk',
            sequenceNumber: 1,
            patch: '16.17',
            clock: { currentSeconds: 600 },
            teams: [
              { id: 'blue-team', side: 'blue', kills: 4, netWorth: 18500, totalMoneyEarned: 19200, objectives: [{ id: 'd1', type: 'slayInfernalDrake' }, { id: 'h1', type: 'slayRiftHerald' }, { id: 'g1', type: 'slayVoidGrub' }, { id: 'a1', type: 'slayVoraciousAtakhan' }], players: [{ id: 'p1', position: { x: 1000, y: 2000 }, inventory: { items: [{ id: '3031', name: 'Infinity Edge', slotIndex: 0 }] } }] },
              { id: 'red-team', side: 'red', kills: 2, netWorth: 16200, totalMoneyEarned: 16800, players: [{ id: 'p2', position: { x: 11000, y: 12000 } }] },
            ],
          }],
        },
      }],
    },
    {
      occurredAt: '2026-03-01T12:15:00Z',
      sequenceNumber: 2,
      events: [{
        type: 'grid-series-state-snapshot',
        seriesState: {
          id: 'series-chk',
          startedAt: '2026-03-01T12:00:00Z',
          games: [{
            id: 'game-chk',
            sequenceNumber: 1,
            patch: '16.17',
            clock: { currentSeconds: 900 },
            teams: [
              { id: 'blue-team', side: 'blue', kills: 8, netWorth: 28500, totalMoneyEarned: 29500, players: [{ id: 'p1', position: { x: 7000, y: 7000 }, inventory: { items: [{ id: '3031', name: 'Infinity Edge', slotIndex: 0 }] } }] },
              { id: 'red-team', side: 'red', kills: 4, netWorth: 24500, totalMoneyEarned: 25100, players: [{ id: 'p2', position: { x: 9000, y: 9000 } }] },
            ],
          }],
        },
      }],
    },
  ];
  const bundle = toGameReplayBundle('series-chk', 'game-chk', envelopes, undefined, 'grid-series-state', [], {
    tournamentName: 'LCK · 2026 Spring Split',
  });
  assert.equal(isGameReplayBundle(bundle), true);
  assert.equal(bundle.gameMetadata.leagueCode, 'LCK');
  assert.equal(bundle.gameMetadata.tournamentName, 'LCK · 2026 Spring Split');
  assert.equal(bundle.gameMetadata.seriesStartTime, '2026-03-01T12:00:00Z');
  assert.deepEqual(bundle.gameMetadata.teams[0].players[0].position, { x: 7000, y: 7000 });
  assert.equal(bundle.gameMetadata.teams[0].players[0].items[0].name, 'Infinity Edge');
  assert.equal(bundle.gameMetadata.checkpoints.at10m.goldDiff, 2400);
  assert.equal(bundle.gameMetadata.checkpoints.at10m.killDiff, 2);
  assert.deepEqual(
    bundle.gameMetadata.checkpoints.at10m.objectives.filter((entry) => entry.teamId === 'blue-team'),
    [
      { teamId: 'blue-team', kind: 'dragons', count: 1 },
      { teamId: 'blue-team', kind: 'heralds', count: 1 },
      { teamId: 'blue-team', kind: 'voidGrubs', count: 1 },
      { teamId: 'blue-team', kind: 'atakhans', count: 1 },
    ],
    'checkpoint objectives carry Herald, Void Grubs, and Atakhan counts alongside dragons when observed',
  );
  assert.equal(bundle.gameMetadata.checkpoints.at15m.goldDiff, 4400);
  assert.equal(bundle.gameMetadata.checkpoints.at15m.killDiff, 4);
});

test('tracks cacheHits, patches, and field coverage via onSummary without changing series-state return shape', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-grid-summary-'));
  let capturedSummary;
  try {
    await buildReplayBundles({
      discover: true,
      tournamentIds: ['lck-1'],
      apiTier: 'open',
      apiKey: 'secret-test-key',
      outputRoot: join(root, 'bundles'),
      centralCacheRoot: join(root, 'central'),
      seriesStateCacheRoot: join(root, 'state'),
      onSummary: (summary) => { capturedSummary = summary; },
      seriesDiscoveryFetcher: async ({ tournamentIds }) => {
        assert.deepEqual(tournamentIds, ['lck-1']);
        return {
          from: '2024-12-10T00:00:00.000Z',
          to: '2026-12-10T00:00:00.000Z',
          tournaments: [{ id: 'lck-1', name: 'LCK Spring' }],
          cache: { tournaments: false, pages: 1, pagesHit: 0 },
          series: [{ id: 'series-a', startTimeScheduled: '2026-02-01T10:00:00Z', tournament: { id: 'lck-1', name: 'LCK Spring' } }],
        };
      },
      seriesStateFetcher: async (id) => ({
        id,
        games: [{ id: 'game-a', patch: '16.17', clock: { currentSeconds: 600 }, teams: [{ id: 'blue', side: 'blue', netWorth: 10000 }, { id: 'red', side: 'red', netWorth: 9000 }] }],
      }),
    });
    assert.equal(capturedSummary.bundles, 1);
    assert.equal(capturedSummary.cacheMisses, 1);
    assert.equal(capturedSummary.patches['16.17'], 1);
    assert.equal(capturedSummary.fieldCoverage.withCheckpoints, 1);
    const bundle = JSON.parse(await readFile(join(root, 'bundles', 'game-a.json'), 'utf8'));
    assert.equal(bundle.gameMetadata.leagueCode, 'LCK');
    assert.equal(bundle.gameMetadata.tournamentName, 'LCK Spring');
    assert.equal(bundle.gameMetadata.seriesStartTime, '2026-02-01T10:00:00Z');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});