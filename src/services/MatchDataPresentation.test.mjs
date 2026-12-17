import assert from 'node:assert/strict';
import test from 'node:test';
import { createSelectedTeam, explicitLaneFromRoles, filterGridSeries, getGridGameSides, getMatchDataHubView, gridSeriesRegion, groupGridGamesBySeries, listGridSeriesFilterOptions, normalizeMatchHubSeries, orderPlayersByDraftRole, resolveExplicitPlayerRoles } from './MatchDataPresentation.ts';
import { normalizeExplicitRoleId } from '../core/draftCore.ts';
import { classifyLeagueTier } from '../core/leagueTier.ts';

test('hub game grouping deduplicates by canonical game identity', () => {
  const first = game(1);
  const duplicate = { ...game(1), startedAt: '2026-01-01T00:00:00Z' };
  const whitespaceDuplicate = { ...game(1), gameId: ` ${first.gameId} ` };
  const idless = { ...game(2), gameId: '' };
  const idlessDuplicate = { ...game(2), gameId: '  ' };
  const grouped = groupGridGamesBySeries([first, duplicate, whitespaceDuplicate, idless, idlessDuplicate, game(3, 'blue', 'series-2')]);
  assert.deepEqual(grouped.get('series-1').map((entry) => entry.gameNumber), [1, 2]);
  assert.equal(grouped.get('series-2').length, 1);
});

test('imported series normalize reversed team order, keep game sequence, and split distant rematches', () => {
  const firstId = 'oe:hll-2026-spring-team-phantasma-valerion';
  const reversedId = 'oe:hll-2026-spring-valerion-team-phantasma';
  const series = [
    { seriesId: firstId, event: 'HLL 2026', stage: 'HLL 2026 Spring', scheduledStart: '2026-11-29T12:00:00Z', teams: 'Team Phantasma vs Valerion', file: '' },
    { seriesId: reversedId, event: 'HLL 2026', stage: 'HLL 2026 Spring', scheduledStart: '2026-11-29T15:00:00Z', teams: 'Valerion vs Team Phantasma', file: '' },
    { seriesId: 'oe:hll-rematch', event: 'HLL 2026', stage: 'HLL 2026 Spring', scheduledStart: '2026-12-05T12:00:00Z', teams: 'Team Phantasma vs Valerion', file: '' },
  ];
  const importedGame = (seriesId, gameNumber, startedAt, team1Name, team2Name) => ({
    ...game(gameNumber, 'blue', seriesId),
    gameId: `${seriesId}-game-${gameNumber}`,
    startedAt,
    team1Name,
    team2Name,
  });
  const sourceGames = [
    importedGame(firstId, 2, '2026-11-29T13:00:00Z', 'Team Phantasma', 'Valerion'),
    importedGame(reversedId, 3, '2026-11-29T16:00:00Z', 'Valerion', 'Team Phantasma'),
    importedGame(firstId, 1, '2026-11-29T12:00:00Z', 'Team Phantasma', 'Valerion'),
    importedGame('oe:hll-rematch', 1, '2026-12-05T12:00:00Z', 'Team Phantasma', 'Valerion'),
  ];

  const normalized = normalizeMatchHubSeries(series, sourceGames);
  const groupedMatches = normalized.series.filter((entry) => entry.event === 'HLL 2026');
  assert.equal(groupedMatches.length, 2, 'a date-distant rematch remains a separate series');
  const set = groupedMatches.find((entry) => normalized.gamesBySeries.get(entry.seriesId)?.length === 3);
  assert.ok(set);
  const setGames = normalized.gamesBySeries.get(set.seriesId);
  assert.deepEqual(setGames.map(({ gameNumber }) => gameNumber), [1, 2, 3]);
  assert.equal(new Set(setGames.map(({ gameId }) => gameId)).size, 3, 'no imported games are duplicated or dropped');
  assert.equal(set.tier, 'tier2_plus');
});

test('league tier classification keeps major circuits and internationals in Tier 1, excluding development leagues', () => {
  assert.equal(classifyLeagueTier('LCK Spring 2026'), 'tier1');
  assert.equal(classifyLeagueTier('Worlds 2026'), 'tier1');
  assert.equal(classifyLeagueTier('Mid-Season Invitational'), 'tier1');
  assert.equal(classifyLeagueTier('HLL 2026'), 'tier2_plus');
  assert.equal(classifyLeagueTier('LCK Challengers League'), 'tier2_plus');
  assert.equal(classifyLeagueTier('LCK CL'), 'tier2_plus');
  assert.equal(classifyLeagueTier('LEC EMEA Masters'), 'tier2_plus');
  assert.equal(classifyLeagueTier('LEC Academy / ERL'), 'tier2_plus');
  assert.equal(classifyLeagueTier('Regional Invitational'), 'tier2_plus', 'unrecognized leagues are not assumed Tier 1');
  assert.equal(classifyLeagueTier(''), 'tier2_plus', 'missing league metadata is not assumed Tier 1');
  assert.equal(classifyLeagueTier(undefined), 'tier2_plus');

  const unknownSeries = normalizeMatchHubSeries([{
    seriesId: 'unknown-tier', event: 'Regional Invitational', stage: 'Final',
    scheduledStart: '2026-01-01', teams: 'Alpha vs Beta', file: '', tier: 'tier1',
  }], []);
  assert.equal(unknownSeries.series[0].tier, 'tier2_plus', 'unrecognized event metadata cannot be promoted by a stale Tier 1 field');
});

test('series tier filtering composes with existing filters and keeps accurate game counts', () => {
  const allSeries = [
    { seriesId: 'tier1-lck', event: 'LCK Spring 2026', stage: 'Regular season', scheduledStart: '2026-03-01', teams: 'Alpha vs Beta', file: '' },
    { seriesId: 'tier2-hll', event: 'HLL 2026', stage: 'Spring', scheduledStart: '2026-03-02', teams: 'Gamma vs Delta', file: '' },
    { seriesId: 'tier1-worlds', event: 'Worlds 2026', stage: 'Final', scheduledStart: '2026-10-01', teams: 'Omega vs Sigma', file: '' },
  ];
  const gamesBySeries = new Map([
    ['tier1-lck', [game(1, 'blue', 'tier1-lck'), game(2, 'blue', 'tier1-lck')]],
    ['tier2-hll', [game(1, 'blue', 'tier2-hll'), game(2, 'blue', 'tier2-hll'), game(3, 'blue', 'tier2-hll')]],
    ['tier1-worlds', [game(1, 'blue', 'tier1-worlds')]],
  ]);
  const visibleGames = (tier) => filterGridSeries(allSeries, gamesBySeries, '', { tier })
    .reduce((total, item) => total + gamesBySeries.get(item.seriesId).length, 0);

  assert.deepEqual(filterGridSeries(allSeries, gamesBySeries, '', { tier: 'tier1' }).map(({ seriesId }) => seriesId), ['tier1-worlds', 'tier1-lck']);
  assert.deepEqual(filterGridSeries(allSeries, gamesBySeries, 'HLL', { tier: 'tier2_plus' }).map(({ seriesId }) => seriesId), ['tier2-hll']);
  assert.equal(visibleGames('all'), 6);
  assert.equal(visibleGames('tier1'), 3);
  assert.equal(visibleGames('tier2_plus'), 3, 'Tier 2+ archive games remain independently browseable');
});

test('hub series filters combine year, event, and patch dropdown values', () => {
  const mkSeries = (seriesId, event, scheduledStart) => ({ seriesId, event, stage: 'Groups', scheduledStart, teams: `${seriesId} teams`, file: '' });
  const allSeries = [
    mkSeries('s-2025-lck', 'LCK Spring 2025', '2025-02-01T00:00:00Z'),
    mkSeries('s-2026-lck', 'LCK Spring 2026', '2026-02-01T00:00:00Z'),
    mkSeries('s-worlds', 'Worlds 2026', '2026-10-01T00:00:00Z'),
  ];
  const gamesBySeries = new Map([
    ['s-2025-lck', [game(1, 'blue', 's-2025-lck')]],
    ['s-2026-lck', [game(1, 'blue', 's-2026-lck'), game(2, 'blue', 's-2026-lck')]],
    ['s-worlds', [{ ...game(1, 'blue', 's-worlds'), patch: '16.20' }]],
  ]);
  gamesBySeries.get('s-2025-lck')[0].patch = '16.5';

  const options = listGridSeriesFilterOptions(allSeries, gamesBySeries);
  assert.deepEqual(options.years, ['2026', '2025']);
  assert.deepEqual(options.regions, ['Korea', 'International']);
  assert.equal(gridSeriesRegion({ event: 'LTA North · Split 2 2026' }), 'North America');
  assert.equal(gridSeriesRegion({ event: 'LTA South · Split 1 2026' }), 'South America');
  assert.equal(gridSeriesRegion({ event: 'LEC Spring 2026' }), 'EMEA');
  assert.equal(gridSeriesRegion({ event: 'LPL Split 1 2026' }), 'China');
  assert.equal(gridSeriesRegion({ event: 'LCS Lock In 2026' }), 'North America');
  assert.deepEqual(
    filterGridSeries(allSeries, gamesBySeries, '', { region: 'Korea' }).map((item) => item.seriesId),
    ['s-2026-lck', 's-2025-lck'],
    'region filter keeps only the mapped league region',
  );
  assert.deepEqual(options.events, ['International', 'LCK']);
  assert.deepEqual(options.patches, ['26.20', '26.05', '26.01']);

  assert.deepEqual(
    filterGridSeries(allSeries, gamesBySeries, '', { year: '2026' }).map((item) => item.seriesId),
    ['s-worlds', 's-2026-lck'],
    'year filter keeps newest first by default',
  );
  assert.deepEqual(
    filterGridSeries(allSeries, gamesBySeries, '', { event: 'International' }).map((item) => item.seriesId),
    ['s-worlds'],
  );
  assert.deepEqual(
    filterGridSeries(allSeries, gamesBySeries, '', { patch: '26.5' }).map((item) => item.seriesId),
    ['s-2025-lck'],
    'patch filter matches canonical labels across season formats',
  );
  assert.deepEqual(
    filterGridSeries(allSeries, gamesBySeries, '', { sort: 'oldest' }).map((item) => item.seriesId),
    ['s-2025-lck', 's-2026-lck', 's-worlds'],
  );
  assert.deepEqual(
    filterGridSeries(allSeries, gamesBySeries, '', { sort: 'most-games' }).map((item) => item.seriesId),
    ['s-2026-lck', 's-worlds', 's-2025-lck'],
    'most-games sorts by count, then newest',
  );
});

test('hub patch filters merge aliases and omit invalid historical identifiers', () => {
  const series = [
    { seriesId: 'legacy-2024', event: 'LCK 2024', stage: 'Final', scheduledStart: '2024-01-01', teams: 'Alpha vs Beta', file: '' },
    { seriesId: 'canonical-2024', event: 'LCK 2024', stage: 'Final', scheduledStart: '2024-01-02', teams: 'Gamma vs Delta', file: '' },
    { seriesId: 'invalid-2022', event: 'LCK 2022', stage: 'Final', scheduledStart: '2022-01-01', teams: 'Omega vs Sigma', file: '' },
  ];
  const gamesBySeries = new Map([
    ['legacy-2024', [{ ...game(1, 'blue', 'legacy-2024'), patch: '14.3' }]],
    ['canonical-2024', [{ ...game(1, 'blue', 'canonical-2024'), patch: '24.3' }]],
    ['invalid-2022', [{ ...game(1, 'blue', 'invalid-2022'), patch: '12.24' }]],
  ]);

  assert.deepEqual(listGridSeriesFilterOptions(series, gamesBySeries).patches, ['14.3']);
  assert.deepEqual(filterGridSeries(series, gamesBySeries, '', { patch: '24.3' }).map(({ seriesId }) => seriesId), [
    'canonical-2024', 'legacy-2024',
  ]);
  assert.deepEqual(filterGridSeries(series, gamesBySeries, '', { patch: '12.24' }), []);
});

test('Match Data Hub waits for the GRID request before choosing an empty or populated view', () => {
  assert.equal(getMatchDataHubView(true, 0), 'loading');
  assert.equal(getMatchDataHubView(false, 0), 'empty');
  assert.equal(getMatchDataHubView(false, 1), 'populated');
  assert.equal(getMatchDataHubView(false, 744), 'populated');
});

const game = (gameNumber, team1Side = 'blue', seriesId = 'series-1') => ({
  seriesId,
  gameId: `${seriesId}-game-${gameNumber}`,
  gameNumber,
  map: '',
  patch: '16.1',
  startedAt: '2026-01-01T00:00:00Z',
  finished: true,
  winnerTeamId: 'team-1',
  team1Id: 'team-1',
  team1Name: 'Team One',
  team1Side,
  team1Score: 1,
  team2Id: 'team-2',
  team2Name: 'Team Two',
  team2Side: team1Side === 'blue' ? 'red' : 'blue',
  team2Score: 0,
});

test('GRID game side labels follow the recorded map-side assignment', () => {
  assert.deepEqual(getGridGameSides(game(1)), {
    blue: { teamId: 'team-1', name: 'Team One' },
    red: { teamId: 'team-2', name: 'Team Two' },
  });
  assert.deepEqual(getGridGameSides(game(2, 'red')), {
    blue: { teamId: 'team-2', name: 'Team Two' },
    red: { teamId: 'team-1', name: 'Team One' },
  });
});

test('selected team context maps GRID roster identities and roles to the recorded game side', () => {
  const selectedGame = game(1, 'red');
  const lineup = {
    blue: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'].map((role, index) => ({
      championId: 99,
      playerId: `blue-player-${index}`,
      playerName: `Blue Player ${index}`,
      role,
    })),
    red: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'].map((role, index) => ({
      championId: 99,
      playerId: `red-player-${index}`,
      playerName: `Red Player ${index}`,
      role,
    })),
  };
  const blue = createSelectedTeam(selectedGame, lineup, 'blue', { teamId: 'team-2', name: 'Team Two', region: 'LCK' });
  const red = createSelectedTeam(selectedGame, lineup, 'red', { teamId: 'team-1', name: 'Team One', region: 'LEC' });

  assert.equal(blue.teamId, 'team-2');
  assert.equal(blue.name, 'Team Two');
  assert.equal(blue.region, 'LCK');
  assert.equal(blue.players.length, 5);
  assert.deepEqual(blue.players[0], { playerId: 'blue-player-0', name: 'Blue Player 0', role: 'Top' });
  assert.equal(red.teamId, 'team-1');
  assert.equal(red.name, 'Team One');
  assert.equal(red.players.length, 5);
  assert.deepEqual(red.players[1], { playerId: 'red-player-1', name: 'Red Player 1', role: 'Jungle' });
});

test('team player ordering preserves unique players and resolves duplicate roles through valid flex roles', () => {
  const players = [
    { playerId: 'adc', name: 'ADC', role: 'Bot', roleCandidates: ['Bot'] },
    { playerId: 'top', name: 'Top', role: 'Top' },
    { playerId: 'duplicate-adc', name: 'Duplicate ADC', role: 'Bot', roleCandidates: ['Bot', 'Support'] },
    { playerId: 'jungle', name: 'Jungle', role: 'Jungle' },
    { playerId: 'mid', name: 'Mid', role: 'Mid' },
    { playerId: 'mid', name: 'Duplicate player', role: 'Support' },
  ];

  const ordered = orderPlayersByDraftRole(players);
  assert.deepEqual(ordered.map(({ playerId }) => playerId), [
    'top', 'jungle', 'mid', 'adc', 'duplicate-adc',
  ]);
  assert.deepEqual(ordered.map(({ role }) => role), ['Top', 'Jungle', 'Mid', 'Bot', 'Support']);
  assert.equal(new Set(ordered.map(({ role }) => role)).size, 5);
});

test('team player ordering keeps unassigned players after known roles without assigning a lane', () => {
  const players = [
    { playerId: 'unknown', role: 'Unassigned' },
    { playerId: 'support', role: 'Support' },
    { playerId: 'adc', role: 'ADC' },
    { playerId: 'top', role: 'Top' },
    { playerId: 'mid', role: 'Mid' },
    { playerId: 'jungle', role: 'Jungle' },
  ];

  assert.deepEqual(orderPlayersByDraftRole(players).map(({ playerId }) => playerId), [
    'top', 'jungle', 'mid', 'adc', 'support', 'unknown',
  ]);
  assert.equal(orderPlayersByDraftRole(players.slice(0, 3)).at(-1)?.role, 'Unassigned');
});

test('explicit-only resolution keeps missing roles missing instead of slot guessing', () => {
  const display = resolveExplicitPlayerRoles([
    { playerId: 'support', role: 'Support' },
    { playerId: 'mystery-1', role: null },
    { playerId: 'mid', role: 'Mid' },
    { playerId: 'mystery-2', role: 'Unassigned' },
    { playerId: 'top', role: 'Top' },
  ]);
  assert.deepEqual(display.map(({ playerId }) => playerId), ['top', 'mid', 'support', 'mystery-1', 'mystery-2'], 'known lanes sort canonically; unknowns keep order at the end');
  assert.deepEqual(display.map(({ role }) => role), ['Top', 'Mid', 'Support', null, null], 'missing roles stay null instead of taking the next free slot');
});

test('GRID PlayerRole ids resolve only when they deterministically name a lane', () => {
  assert.equal(normalizeExplicitRoleId({ id: 'top' }), 'Top');
  assert.equal(normalizeExplicitRoleId('TOP_LANE'), 'Top');
  assert.equal(normalizeExplicitRoleId({ id: 'mid-lane' }), 'Mid');
  assert.equal(normalizeExplicitRoleId('support role'), 'Support');
  assert.equal(normalizeExplicitRoleId('ADC'), 'Bot');
  assert.equal(normalizeExplicitRoleId('jungle'), 'Jungle');
  assert.equal(normalizeExplicitRoleId({ id: '9d8f7e6c-1234-4abc-9def-0123456789ab' }), null, 'opaque role ids never guess a lane');
  assert.equal(normalizeExplicitRoleId(''), null);
  assert.equal(normalizeExplicitRoleId({}), null);
  assert.equal(normalizeExplicitRoleId(null), null);
  assert.equal(normalizeExplicitRoleId(42), null);
});

test('GRID roles lists resolve only as a single-lane assignment, labeled explicit vs unassigned', () => {
  assert.equal(explicitLaneFromRoles([{ id: 'jungle' }]), 'Jungle');
  assert.equal(explicitLaneFromRoles(['top', 'Top']), 'Top', 'duplicate ids for one lane still name one lane');
  assert.equal(explicitLaneFromRoles([]), null, 'the empty Open Access roles list assigns nothing');
  assert.equal(explicitLaneFromRoles(['Top', 'Jungle']), null, 'a multi-lane flex list is eligibility, not an assignment');
  assert.equal(explicitLaneFromRoles(undefined), null);

  const [fromRoles] = resolveExplicitPlayerRoles([{ playerId: 'kryra', role: null, roles: [{ id: 'jungle-lane' }] }]);
  assert.equal(fromRoles?.role, 'Jungle');
  assert.equal(fromRoles?.roleSource, 'explicit');

  const [emptyRoles] = resolveExplicitPlayerRoles([{ playerId: 'kryra', role: null, roles: [] }]);
  assert.equal(emptyRoles?.role, null, 'empty roles stay ROLE UNASSIGNED instead of guessing Top');
  assert.equal(emptyRoles?.roleSource, 'unassigned');

  const [flexList] = resolveExplicitPlayerRoles([{ playerId: 'flex', role: null, roles: ['Top', 'Jungle'] }]);
  assert.equal(flexList?.role, null, 'ambiguous flex roles do not fabricate a lane');
  assert.equal(flexList?.roleSource, 'unassigned');

  const [opaque] = resolveExplicitPlayerRoles([{ playerId: 'mystery', role: null, roles: [{ id: '9d8f7e6c-1234-4abc-9def-0123456789ab' }] }]);
  assert.equal(opaque?.role, null);
  assert.equal(opaque?.roleSource, 'unassigned');

  const [recordedWins] = resolveExplicitPlayerRoles([{ playerId: 'mid', role: 'Mid', roles: ['top'] }]);
  assert.equal(recordedWins?.role, 'Mid', 'a recorded role string takes precedence over the roles list');
  assert.equal(recordedWins?.roleSource, 'explicit');

  const [rosterMapped] = resolveExplicitPlayerRoles([{ playerId: 'roster', role: null, recordedRole: 'Bot' }]);
  assert.equal(rosterMapped?.role, 'Bot');
  assert.equal(rosterMapped?.roleSource, 'explicit');
});

test('verified profile roles resolve as profile provenance only when single-lane and uncontested', () => {
  const [kryra] = resolveExplicitPlayerRoles([{ playerId: 'kryra', role: null, roles: [], profileRoles: ['jungle'] }]);
  assert.equal(kryra?.role, 'Jungle', 'single-lane Central Data profile role resolves where match data carries none');
  assert.equal(kryra?.roleSource, 'profile', 'profile provenance stays distinct from in-game explicit');

  const [flex] = resolveExplicitPlayerRoles([{ playerId: 'flex', role: null, roles: [], profileRoles: ['jungle', 'top'] }]);
  assert.equal(flex?.role, null, 'a multi-lane profile is registration flexibility, not a per-game lane');
  assert.equal(flex?.roleSource, 'unassigned');

  const [noneProfile] = resolveExplicitPlayerRoles([{ playerId: 'none', role: null, roles: [], profileRoles: ['none'] }]);
  assert.equal(noneProfile?.role, null);
  assert.equal(noneProfile?.roleSource, 'unassigned');

  const contested = resolveExplicitPlayerRoles([
    { playerId: 'explicit-top', role: 'Top', roles: [], profileRoles: ['top'] },
    { playerId: 'profile-top', role: null, roles: [], profileRoles: ['top'] },
  ]);
  assert.equal(contested.find((p) => p.playerId === 'explicit-top')?.role, 'Top');
  assert.equal(contested.find((p) => p.playerId === 'explicit-top')?.roleSource, 'explicit');
  assert.equal(contested.find((p) => p.playerId === 'profile-top')?.role, null, 'a profile claim colliding with an explicit lane is withheld instead of duplicating the lane');
  assert.equal(contested.find((p) => p.playerId === 'profile-top')?.roleSource, 'unassigned');

  const bothProfile = resolveExplicitPlayerRoles([
    { playerId: 'a', role: null, roles: [], profileRoles: ['mid'] },
    { playerId: 'b', role: null, roles: [], profileRoles: ['mid'] },
  ]);
  assert.deepEqual(bothProfile.map(({ role }) => role), [null, null], 'two identical profile claims never pick a winner');

  const [inGameWins] = resolveExplicitPlayerRoles([{ playerId: 'p', role: null, roles: [{ id: 'mid' }], profileRoles: ['top'] }]);
  assert.equal(inGameWins?.role, 'Mid', 'in-game explicit roles outrank profile roles');
  assert.equal(inGameWins?.roleSource, 'explicit');
});

test('manual overrides resolve below API profile with the same collision withholding', () => {
  const [manualOnly] = resolveExplicitPlayerRoles([{ playerId: 'canyon', role: null, roles: [], profileRoles: [], manualRoles: ['jungle'] }]);
  assert.equal(manualOnly?.role, 'Jungle');
  assert.equal(manualOnly?.roleSource, 'manual', 'manual provenance is distinct from GRID API data');

  const [profileWins] = resolveExplicitPlayerRoles([{ playerId: 'p', role: null, roles: [], profileRoles: ['mid'], manualRoles: ['top'] }]);
  assert.equal(profileWins?.role, 'Mid', 'verified API profile outranks the manual override');
  assert.equal(profileWins?.roleSource, 'profile');

  const [explicitWins] = resolveExplicitPlayerRoles([{ playerId: 'p', role: 'Support', roles: [], profileRoles: ['mid'], manualRoles: ['top'] }]);
  assert.equal(explicitWins?.role, 'Support');
  assert.equal(explicitWins?.roleSource, 'explicit');

  const [blankManual] = resolveExplicitPlayerRoles([{ playerId: 'p', role: null, roles: [], profileRoles: [], manualRoles: [] }]);
  assert.equal(blankManual?.role, null, 'blank manual rows are ignored safely');
  assert.equal(blankManual?.roleSource, 'unassigned');

  const [flexManual] = resolveExplicitPlayerRoles([{ playerId: 'p', role: null, roles: [], profileRoles: [], manualRoles: ['top', 'mid'] }]);
  assert.equal(flexManual?.role, null, 'a multi-lane manual entry never picks a game lane');

  const vsExplicit = resolveExplicitPlayerRoles([
    { playerId: 'exp', role: 'Top', roles: [], profileRoles: [], manualRoles: [] },
    { playerId: 'man', role: null, roles: [], profileRoles: [], manualRoles: ['top'] },
  ]);
  assert.equal(vsExplicit.find((p) => p.playerId === 'man')?.role, null, 'manual claim colliding with an explicit lane is withheld');
  assert.equal(vsExplicit.find((p) => p.playerId === 'man')?.roleSource, 'unassigned');

  const vsProfile = resolveExplicitPlayerRoles([
    { playerId: 'pro', role: null, roles: [], profileRoles: ['mid'], manualRoles: [] },
    { playerId: 'man', role: null, roles: [], profileRoles: [], manualRoles: ['mid'] },
  ]);
  assert.equal(vsProfile.find((p) => p.playerId === 'pro')?.role, 'Mid');
  assert.equal(vsProfile.find((p) => p.playerId === 'pro')?.roleSource, 'profile', 'the higher-precedence profile claim stands');
  assert.equal(vsProfile.find((p) => p.playerId === 'man')?.role, null, 'manual claim colliding with a kept profile lane is withheld');

  const bothManual = resolveExplicitPlayerRoles([
    { playerId: 'a', role: null, roles: [], profileRoles: [], manualRoles: ['bot'] },
    { playerId: 'b', role: null, roles: [], profileRoles: [], manualRoles: ['bottom'] },
  ]);
  assert.deepEqual(bothManual.map(({ role }) => role), [null, null], 'two identical manual claims never pick a winner');
});

test('known jungler keeps explicit Jungle and missing roles are never guessed as Top', () => {
  const display = resolveExplicitPlayerRoles([
    { playerId: 'kryra', role: 'Jungle' },
    { playerId: 'mystery', role: null },
    { playerId: 'top-laner', role: 'Top' },
  ]);
  assert.equal(display.find(({ playerId }) => playerId === 'kryra')?.role, 'Jungle');
  assert.equal(display.find(({ playerId }) => playerId === 'mystery')?.role, null);
});

test('explicit roster roles take precedence over champion role metadata', () => {
  const [player] = orderPlayersByDraftRole([{
    playerId: 'player-1',
    role: 'Bot',
    roleCandidates: ['Top', 'Mid', 'Bot'],
  }]);
  assert.equal(player.role, 'Bot');
  assert.equal(player.roleSource, 'recorded');
});

test('player identity and role assignment state are scoped to each team independently', () => {
  const blue = orderPlayersByDraftRole([{ playerId: 'shared', name: 'Blue', role: 'Top' }]);
  const red = orderPlayersByDraftRole([{ playerId: 'shared', name: 'Red', role: 'Support' }]);
  assert.deepEqual([blue[0]?.name, blue[0]?.role], ['Blue', 'Top']);
  assert.deepEqual([red[0]?.name, red[0]?.role], ['Red', 'Support']);
});

test('selected team roster refuses duplicate role collisions rather than presenting a false five-lane lineup', () => {
  const lineup = {
    blue: ['Top', 'Jungle', 'Mid', 'Bot', 'ADC'].map((role, index) => ({
      championId: 99,
      playerId: `blue-player-${index}`,
      playerName: `Blue Player ${index}`,
      role,
    })),
    red: [],
  };
  assert.deepEqual(createSelectedTeam(game(1), lineup, 'blue').players, []);
});

test('selected team roster requires explicit unique lanes and never infers a flex lane', () => {
  const lineup = {
    blue: ['Top', 'Jungle', 'Mid', 'Bot', 'Bot'].map((role, index) => ({
      championId: index + 1,
      playerId: `blue-player-${index}`,
      playerName: `Blue Player ${index}`,
      role,
    })),
    red: [],
  };
  const team = createSelectedTeam(game(1), lineup, 'blue');
  assert.deepEqual(team.players, [], 'duplicate explicit Bot lanes stay incomplete instead of guessing Support');
});

test('known jungler on an off-meta pick is explicit-only: Jungle when recorded, missing otherwise — never Top', () => {
  const lineupWithExplicitJungle = {
    blue: [
      { championId: 1, playerId: 'top-laner', playerName: 'Top Laner', role: 'Top' },
      { championId: 5, playerId: 'kryra', playerName: 'KryRa', role: 'Jungle' },
      { championId: 3, playerId: 'mid-laner', playerName: 'Mid Laner', role: 'Mid' },
      { championId: 4, playerId: 'adc', playerName: 'ADC', role: 'Bot' },
      { championId: 6, playerId: 'support', playerName: 'Support', role: 'Support' },
    ],
    red: [],
  };
  const team = createSelectedTeam(game(1), lineupWithExplicitJungle, 'blue');
  assert.deepEqual(team.players.map(({ role }) => role), ['Top', 'Jungle', 'Mid', 'Bot', 'Support']);
  assert.equal(team.players.find(({ playerId }) => playerId === 'kryra')?.role, 'Jungle');

  const lineupMissingRole = {
    blue: lineupWithExplicitJungle.blue.map((pick) => pick.playerId === 'kryra' ? { ...pick, role: '' } : pick),
    red: [],
  };
  const incomplete = createSelectedTeam(game(1), lineupMissingRole, 'blue');
  assert.deepEqual(incomplete.players, [], 'missing explicit lane keeps the roster incomplete instead of guessing Top');
});

test('GRID game navigation is ordered by game number and scoped to the selected series', () => {
  const games = [game(3), game(1), game(2), game(1, 'blue', 'series-2')];
  const grouped = groupGridGamesBySeries(games);
  assert.deepEqual(grouped.get('series-1').map(({ gameNumber }) => gameNumber), [1, 2, 3]);
  assert.deepEqual(grouped.get('series-2').map(({ gameNumber }) => gameNumber), [1]);
});

test('series search matches real game patch and sorts newest series first without mutating input', () => {
  const series = [
    { seriesId: 'older', event: 'Regional', stage: 'Final', scheduledStart: '2025-01-01', teams: 'Alpha vs Beta', file: '' },
    { seriesId: 'newer', event: 'International', stage: 'Final', scheduledStart: '2026-01-01', teams: 'Gamma vs Delta', file: '' },
  ];
  const games = [game(1, 'blue', 'older'), { ...game(1, 'blue', 'newer'), patch: '16.4' }];
  const gamesBySeries = groupGridGamesBySeries(games);
  assert.deepEqual(filterGridSeries(series, gamesBySeries, '16.4').map(({ seriesId }) => seriesId), ['newer']);
  assert.deepEqual(filterGridSeries(series, gamesBySeries, '').map(({ seriesId }) => seriesId), ['newer', 'older']);
  assert.deepEqual(series.map(({ seriesId }) => seriesId), ['older', 'newer']);
});