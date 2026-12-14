import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fetchCentralPlayerRoles } from './gridPlayerRoles.mjs';
import { buildPlayerRoles, collectPlayerRoleUniverse, serializePlayerRolesCsv } from './buildPlayerRoles.mjs';

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

test('fetchCentralPlayerRoles paginates by team, keeps only needed players, and falls back to by-id verification', async () => {
  const calls = [];
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    if (body.query.includes('PlayerRoleCatalog')) {
      return jsonResponse({ data: { playerRoles: [
        { id: '2', name: 'bottom', private: false },
        { id: '5', name: 'mid', private: false },
        { id: '6', name: 'jungle', private: false },
        { id: '7', name: 'top', private: false },
      ] } });
    }
    if (body.query.includes('PlayerRolesByTeam')) {
      const { teamId, after } = body.variables;
      if (teamId === 'team-a' && after === null) {
        return jsonResponse({ data: { players: {
          edges: [
            { node: { id: '1', nickname: 'One', private: false, roles: [{ id: '7', name: 'top', private: false }], team: { id: 'team-a' } } },
            { node: { id: '99', nickname: 'Not Needed', private: false, roles: [{ id: '5', name: 'mid', private: false }], team: { id: 'team-a' } } },
          ],
          pageInfo: { hasNextPage: true, endCursor: 'cursor-2' },
        } } });
      }
      if (teamId === 'team-a' && after === 'cursor-2') {
        return jsonResponse({ data: { players: {
          edges: [{ node: { id: '2', nickname: 'Two', private: false, roles: [{ id: '9', name: 'coach', private: false }], team: { id: 'team-a' } } }],
          pageInfo: { hasNextPage: false, endCursor: null },
        } } });
      }
      return jsonResponse({ data: { players: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } } });
    }
    if (body.query.includes('PlayerRolesById')) {
      const { id } = body.variables;
      if (id === '3') {
        return jsonResponse({ data: { player: { id: '3', nickname: 'Three', private: false, roles: [{ id: '6', name: 'jungle', private: false }], team: null } } });
      }
      return jsonResponse({ data: { player: null } });
    }
    throw new Error('unexpected query');
  };

  const roles = await fetchCentralPlayerRoles({
    apiKey: 'test-key',
    fetchImpl,
    sleepImpl: async () => {},
    teamIds: ['team-a', 'team-b'],
    neededPlayerIds: ['1', '2', '3', '4'],
  });

  assert.deepEqual([...roles.keys()].sort(), ['1', '2', '3'], 'needed players on queried teams plus the by-id fallback are kept; unneeded and unknown ids stay absent');
  assert.deepEqual(roles.get('1').roles, [{ id: '7', name: 'top', private: false }]);
  assert.deepEqual(roles.get('2').roles, [], 'role names outside the playerRoles catalog are dropped, never published as lanes');
  assert.equal(roles.get('3').teamId, undefined, 'a team-less verified player keeps no invented team');
  assert.ok(calls.some((body) => body.query.includes('PlayerRolesById')), 'missing needed players are verified individually by id');
});

test('fetchCentralPlayerRoles retries GraphQL rate-limit errors with backoff', async () => {
  let attempts = 0;
  const sleeps = [];
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    if (body.query.includes('PlayerRoleCatalog')) {
      return jsonResponse({ data: { playerRoles: [{ id: '4', name: 'support', private: false }] } });
    }
    attempts += 1;
    if (attempts === 1) return jsonResponse({ errors: [{ message: 'You have exceeded your rate limit, please try again later' }] });
    return jsonResponse({ data: { players: {
      edges: [{ node: { id: '7', nickname: 'Seven', private: false, roles: [{ id: '4', name: 'support', private: false }], team: { id: 'team-a' } } }],
      pageInfo: { hasNextPage: false, endCursor: null },
    } } });
  };
  const roles = await fetchCentralPlayerRoles({
    apiKey: 'test-key',
    fetchImpl,
    sleepImpl: async (ms) => { sleeps.push(ms); },
    randomImpl: () => 0,
    teamIds: ['team-a'],
    neededPlayerIds: ['7'],
  });
  assert.equal(attempts, 2);
  assert.equal(sleeps.length, 1, 'the rate-limit retry waits via the injected sleep');
  assert.deepEqual(roles.get('7').roles, [{ id: '4', name: 'support', private: false }]);
});

test('player-roles CSV serialization drops private and none roles and sorts by numeric id', () => {
  const csv = serializePlayerRolesCsv(new Map([
    ['20', { playerId: '20', nickname: 'Twenty', teamId: 'team-a', roles: [{ id: '6', name: 'jungle', private: false }, { id: '3', name: 'none', private: false }] }],
    ['3', { playerId: '3', nickname: 'Comma, Name', teamId: 'team-b', roles: [{ id: '7', name: 'top', private: true }, { id: '5', name: 'mid', private: false }] }],
  ]));
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'player_id,nickname,roles,team_id,source');
  assert.equal(lines[1], '3,"Comma, Name",mid,team-b,grid-central-player-profile');
  assert.equal(lines[2], '20,Twenty,jungle,team-a,grid-central-player-profile', 'the none placeholder role is never published as a lane');
});

test('buildPlayerRoles writes the served CSV once and cache-skips while fresh', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rift-player-roles-'));
  try {
    const outputPath = join(root, 'meta', 'player-roles.csv');
    let fetches = 0;
    const fetchRolesImpl = async () => {
      fetches += 1;
      return new Map([
        ['1', { playerId: '1', nickname: 'One', teamId: 'team-a', roles: [{ id: '7', name: 'top', private: false }] }],
        ['2', { playerId: '2', nickname: 'Two', teamId: 'team-a', roles: [] }],
      ]);
    };
    const universe = { playerIds: new Set(['1', '2']), teamIds: new Set(['team-a']) };

    const first = await buildPlayerRoles({ outputPath, universe, fetchRolesImpl });
    assert.equal(first.skipped, false);
    assert.equal(first.playersWritten, 2);
    assert.equal(first.playersWithSingleUsableRole, 1);
    const written = await readFile(outputPath, 'utf8');
    assert.ok(written.includes('1,One,top,team-a,grid-central-player-profile'));

    const second = await buildPlayerRoles({ outputPath, universe, fetchRolesImpl });
    assert.equal(second.skipped, true, 'a fresh CSV is reused instead of re-querying Central Data');
    assert.equal(fetches, 1);

    const refreshed = await buildPlayerRoles({ outputPath, universe, fetchRolesImpl, forceRefresh: true });
    assert.equal(refreshed.skipped, false);
    assert.equal(fetches, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('player-role universe unions served LoL roster/player metadata', async () => {
  const universe = await collectPlayerRoleUniverse({
    rostersText: [
      'title,series_id,game_id,game_number,team_id,team_name,side,player_id,player_name,character_id,character_name,participation_status',
      'lol,s1,g1,1,team-a,Team A,blue,1,One,c1,Champ,active',
      'val,s2,g2,1,team-x,Team X,blue,9,Nine,c1,Champ,active',
    ].join('\n'),
    playersText: [
      'title,player_id,name,other_names,latest_team_id,latest_team_name,team_ids,series_count,first_seen,last_seen',
      'lol,2,Two,,team-b,Team B,team-b;team-c,3,2025-01-01T00:00:00Z,2025-02-01T00:00:00Z',
    ].join('\n'),
    bundleDir: join(tmpdir(), 'rift-player-roles-no-bundles'),
  });
  assert.deepEqual([...universe.playerIds].sort(), ['1', '2'], 'only LoL player ids enter the verified-role universe');
  assert.deepEqual([...universe.teamIds].sort(), ['team-a', 'team-b', 'team-c']);
});
