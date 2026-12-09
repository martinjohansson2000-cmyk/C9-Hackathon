import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildDraftApproaches, getDraftApproachStyles, getOpenPlans } from './DraftApproaches.ts';

const champions = [
  { id: 1, name: 'Aatrox', roles: ['Top'] },
  { id: 2, name: 'Gnar', roles: ['Top'] },
  { id: 3, name: 'Sejuani', roles: ['Jungle'] },
  { id: 4, name: 'Nocturne', roles: ['Jungle'] },
  { id: 5, name: 'Orianna', roles: ['Mid'] },
  { id: 6, name: 'Fizz', roles: ['Mid'] },
  { id: 7, name: 'Jinx', roles: ['ADC'] },
  { id: 8, name: 'Ezreal', roles: ['ADC'] },
  { id: 9, name: 'Braum', roles: ['Support'] },
  { id: 10, name: 'Lulu', roles: ['Support'] },
  { id: 11, name: 'Jayce', roles: ['Top', 'Mid'] },
  { id: 12, name: 'Lux', roles: ['Mid', 'Support'] },
  { id: 13, name: 'Leona', roles: ['Support'] },
  { id: 14, name: 'Ashe', roles: ['ADC'] },
  { id: 15, name: 'Amumu', roles: ['Jungle'] },
  { id: 16, name: 'Karma', roles: ['Mid', 'Support'] },
  { id: 17, name: 'Ivern', roles: ['Jungle'] },
  { id: 18, name: 'Morgana', roles: ['Mid', 'Support'] },
  { id: 19, name: 'Nautilus', roles: ['Support'] },
  { id: 20, name: 'Shen', roles: ['Top', 'Support'] },
  { id: 21, name: 'Taliyah', roles: ['Mid', 'Jungle'] },
];

const ownPlayers = [
  { playerId: 'own-top', name: 'Our Top', role: 'Top' },
  { playerId: 'own-jungle', name: 'Our Jungle', role: 'Jungle' },
  { playerId: 'own-mid', name: 'Our Mid', role: 'Mid' },
  { playerId: 'own-bot', name: 'Our Bot', role: 'ADC' },
  { playerId: 'own-support', name: 'Our Support', role: 'Support' },
];

const enemyPlayers = [
  { playerId: 'enemy-top', name: 'Enemy Top', role: 'Top' },
  { playerId: 'enemy-jungle', name: 'Enemy Jungle', role: 'Jungle' },
  { playerId: 'enemy-mid', name: 'Enemy Mid', role: 'Mid' },
  { playerId: 'enemy-bot', name: 'Enemy Bot', role: 'ADC' },
  { playerId: 'enemy-support', name: 'Enemy Support', role: 'Support' },
];

const relationship = (games, wins) => ({
  games,
  wins,
  weightedGames: games,
  weightedWins: wins,
  weightedGamesSquared: games,
});

const evidence = {
  championPairs: {},
  laneMatchups: {},
  playerChampions: {
    'own-top:1': relationship(9, 7),
    'own-top:2': relationship(10, 4),
  },
  players: { 'own-top': relationship(19, 11) },
  playerNames: { 'own-top': 'Our Top' },
};

function makeApproaches(overrides = {}) {
  return buildDraftApproaches({
    champions,
    unavailable: [],
    ownPlayers,
    enemyPlayers,
    enemyProfile: {
      matches: 20,
      sideRecord: { blue: { games: 10, wins: 5 }, red: { games: 10, wins: 5 } },
      championPicks: {},
      weightedPlayerChampionPicks: {
        'enemy-top': { 20: 8 },
        'enemy-jungle': { 17: 7 },
        'enemy-mid': { 6: 8, 16: 6, 18: 5 },
        'enemy-support': { 10: 12, 16: 5, 18: 4 },
      },
      playerChampionPicks: {
        'enemy-top': { 20: 8 },
        'enemy-jungle': { 17: 7 },
        'enemy-mid': { 6: 8, 16: 6, 18: 5 },
        'enemy-support': { 10: 12, 16: 5, 18: 4 },
      },
    },
    ...overrides,
  });
}

test('builds three hybrid approaches with picks in distinct roster roles', () => {
  const approaches = makeApproaches({ unavailable: [1, 10] });
  assert.equal(approaches.length, 3);

  approaches.forEach(({ picks, bans, pivot }) => {
    assert.ok(picks.length <= 3);
    assert.ok(bans.length <= 3);
    assert.equal(new Set(picks.map(({ role }) => role)).size, picks.length);
    assert.ok(picks.length >= 2);
    assert.ok(new Set(picks.map(({ style }) => style)).size >= 2);
    assert.ok(pivot.length > 0);
    [...picks, ...bans].forEach(({ champion }) => assert.ok(![1, 10].includes(champion.id)));
  });
});

test('approach fragility reruns the search with the cornerstone removed and names its replacement', () => {
  const approach = makeApproaches({ evidence }).find(({ id }) => id === 'engage-dive');
  const fragility = approach?.fragility;

  assert.ok(fragility);
  assert.ok(approach.picks.some(({ champion }) => champion.id === fragility.champion.id));
  assert.ok(fragility.job.length > 0);
  assert.equal(fragility.jobKept, Boolean(fragility.replacement));
  assert.ok(fragility.replacement);
  assert.notEqual(fragility.replacement.id, fragility.champion.id);
  assert.ok(fragility.scoreDrop >= 0);
});

test('open approach plans respect existing role assignments and remaining slots', () => {
  assert.deepEqual(getOpenPlans([], champions, 5), ['Catch → engage', 'Frontline + peel', 'Poke → engage']);
  assert.deepEqual(getOpenPlans([1, 3, 5, 7, 9], champions, 0), ['Frontline + peel']);
});

test('open plans do not count banned champions as future options', () => {
  const narrowPool = [champions[0], champions[8], champions[6]];
  assert.ok(getOpenPlans([], narrowPool, 5).includes('Frontline + peel'));
  assert.ok(!getOpenPlans([], narrowPool, 5, [7]).includes('Frontline + peel'));
});

test('pick reasons use a qualified specialty only to strengthen the tactical plan', () => {
  const engage = makeApproaches({ evidence }).find(({ id }) => id === 'engage-dive');
  const aatrox = engage?.picks.find(({ champion }) => champion.id === 1);
  assert.ok(aatrox);
  assert.match(aatrox.stat, /Our Top \+\d+ pp vs same-role baseline/);
  assert.match(aatrox.stat, /Player-relative historical context only, not matchup win odds/);
  assert.match(aatrox.versus, /Next same-role option/);
  assert.match(aatrox.tool, /World Ender/);
  assert.equal(aatrox.playability, 'not-checked');
});

test('ban targets are counters that the opposing selected players actually use', () => {
  const engage = makeApproaches().find(({ id }) => id === 'engage-dive');
  const lulu = engage?.bans.find(({ champion }) => champion.id === 10);
  assert.ok(lulu);
  assert.match(lulu.stat, /Enemy Support has played it in 12 GRID games/);
  assert.match(lulu.versus, /not a measured replacement cost/);

  const protectedCarry = makeApproaches().find(({ id }) => id === 'protect-carry');
  assert.ok(protectedCarry?.bans.some(({ champion }) => champion.id === 6));
});

test('does not invent ban targets from champions the opposing roster has not used', () => {
  const approaches = makeApproaches({ enemyProfile: undefined, evidence: undefined });
  approaches.forEach(({ bans }) => assert.deepEqual(bans, []));
});

test('spreads bans across enemy roles before assigning a second ban to one role', () => {
  const meta = {
    currentPatch: 'latest-indexed',
    currentPatchPickCounts: { 6: 1, 10: 1, 16: 1, 17: 1, 18: 1, 20: 1 },
    currentPatchObservations: 6,
    weightedPickCounts: {},
  };
  const engage = makeApproaches({ meta, ownPlayers: [] }).find(({ id }) => id === 'engage-dive');
  assert.ok(engage);
  assert.equal(engage.bans.length, 3);
  assert.equal(new Set(engage.bans.map(({ role }) => role)).size, 3);
  assert.equal(new Set(engage.bans.map(({ champion }) => champion.id)).size, 3);
  assert.ok(engage.bans.every(({ playability }) => playability === 'current-patch'));
});

test('requires patch evidence or a qualified pocket pick when a patch meta gate is supplied', () => {
  const meta = {
    currentPatch: 'latest-indexed',
    currentPatchPickCounts: { 3: 1, 5: 1, 7: 1, 9: 1 },
    currentPatchObservations: 4,
    weightedPickCounts: { 2: 1.99, 8: 2 },
  };
  const approaches = makeApproaches({ meta });
  const ids = approaches.flatMap(({ picks, bans }) => [...picks, ...bans].map(({ champion }) => champion.id));
  assert.ok(!ids.includes(1));
  assert.ok(!ids.includes(2));
  assert.ok(ids.includes(8));

  const pocketMeta = { ...meta, weightedPickCounts: {}, currentPatchPickCounts: { 9: 1 } };
  const pocket = makeApproaches({ meta: pocketMeta, evidence }).find(({ id }) => id === 'engage-dive');
  assert.ok(pocket?.picks.some(({ champion, playability }) => champion.id === 1 && playability === 'pocket-pick'));
});

test('gives each option a champion-specific reason and does not repeat copy within an approach', () => {
  const approaches = makeApproaches({ meta: {
    currentPatch: 'latest-indexed',
    currentPatchPickCounts: Object.fromEntries(champions.map(({ id }) => [id, 1])),
    currentPatchObservations: champions.length,
    weightedPickCounts: {},
  } });
  const engage = approaches.find(({ id }) => id === 'engage-dive');
  assert.ok(engage);
  assert.match(engage.picks.find(({ champion }) => champion.id === 15)?.reason || '', /Bandage Toss|Curse of the Sad Mummy/);
  assert.match(engage.picks.find(({ champion }) => champion.id === 14)?.reason || '', /Crystal Arrow|Hawkshot/);
  const reasons = [...engage.picks, ...engage.bans].map(({ reason }) => reason);
  assert.equal(new Set(reasons).size, reasons.length);
});

test('league champion results do not alter recommendations while meta fails the series gate', () => {
  const baseEvidence = { championPairs: {}, laneMatchups: {}, playerChampions: {}, players: {}, playerNames: {} };
  const championEvidence = { ...baseEvidence, champions: { '1': relationship(12, 9), '2': relationship(12, 5) } };
  const baseline = makeApproaches({ evidence: baseEvidence });
  const withMeta = makeApproaches({ evidence: championEvidence });

  assert.deepEqual(
    withMeta.map(({ id, picks }) => [id, picks.map(({ champion }) => champion.id)]),
    baseline.map(({ id, picks }) => [id, picks.map(({ champion }) => champion.id)]),
  );
});

test('latest-patch presence is eligibility evidence, not an additive value bonus', () => {
  const patchMeta = {
    currentPatch: '16.23',
    currentPatchGames: 10,
    currentPatchPickCounts: Object.fromEntries(champions.map(({ id }) => [id, id === 1 ? 4 : 1])),
    currentPatchObservations: 24,
    weightedPickCounts: {},
  };
  const allSeen = { ...patchMeta, currentPatchPickCounts: Object.fromEntries(champions.map(({ id }) => [id, 1])) };
  const first = makeApproaches({ meta: patchMeta }).find(({ id }) => id === 'engage-dive');
  const second = makeApproaches({ meta: allSeen }).find(({ id }) => id === 'engage-dive');
  const secondById = new Map(second.picks.map(({ champion, value }) => [champion.id, value.rate]));

  assert.ok(first.picks.length > 0);
  first.picks.forEach(({ champion, value, playability }) => {
    assert.equal(playability, 'current-patch');
    if (secondById.has(champion.id)) assert.equal(value.rate, secondById.get(champion.id));
  });
});

test('ban value follows comfort removed versus the best remaining legal same-role option', () => {
  const buildBan = (morganaWins) => {
    const enemyEvidence = {
      ...evidence,
      playerChampions: {
        ...evidence.playerChampions,
        'enemy-support:10': relationship(8, 7),
        'enemy-support:16': relationship(8, 2),
        'enemy-support:18': relationship(8, morganaWins),
      },
      players: {
        ...evidence.players,
        'enemy-support': relationship(24, 9 + morganaWins),
      },
    };
    const approach = makeApproaches({ evidence: enemyEvidence, ownPlayers: [] }).find(({ id }) => id === 'engage-dive');
    return approach?.bans.find(({ champion }) => champion.id === 10);
  };

  const weakFallbackBan = buildBan(1);
  const strongFallbackBan = buildBan(6);
  assert.ok(weakFallbackBan);
  assert.ok(strongFallbackBan);
  assert.equal(weakFallbackBan.replacement.toChampion.name, 'Karma');
  assert.ok(weakFallbackBan.replacement.fromRate > weakFallbackBan.replacement.toRate);
  assert.match(weakFallbackBan.stat, /league champion result unavailable/);
  assert.match(weakFallbackBan.versus, /Best supported same-role fallback: Karma/);
  assert.match(weakFallbackBan.versus, /Difference: \+\d+ pp/);
  assert.ok(weakFallbackBan.replacement.fromRate > weakFallbackBan.replacement.toRate);
  assert.ok(weakFallbackBan.replacement.fromRate - weakFallbackBan.replacement.toRate
    > strongFallbackBan.replacement.fromRate - strongFallbackBan.replacement.toRate);
});

test('playstyle tags cover the bundled champion catalog', async () => {
  const rawCatalog = await readFile(new URL('../../public/data/champions.json', import.meta.url), 'utf8');
  const catalog = JSON.parse(rawCatalog);
  const untagged = catalog.filter((champion) => getDraftApproachStyles(champion).length === 0).map(({ name }) => name);
  assert.deepEqual(untagged, []);
});