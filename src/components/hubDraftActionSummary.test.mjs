import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveHubDraftActions } from './hubDraftActionSummary.ts';
import { isInternationalTournament, isRegionalTournament } from '../core/patchMeta.ts';

const championIdByName = new Map([
  ['varus', 360], ['poppy', 78], ['vi', 254], ['nocturne', 56], ['nautilus', 111],
  ['jayce', 126], ['rumble', 68], ['lee sin', 64], ['camille', 164], ['naafiri', 950],
  ['orianna', 61], ['galio', 3], ['rakan', 497], ['jhin', 202], ['lucian', 236],
  ['ziggs', 115], ['ambessa', 799], ['caitlyn', 51], ['bard', 432], ["kai'sa", 145],
]);

// INTL Series-State bundle shape: GRID UUID champion ids, recorded
// champion names, team ids mapped to sides, input deliberately shuffled.
function intlBundleActions() {
  const blue = '4117';
  const red = '53165';
  const ban = (sequenceNumber, teamId, name) => ({
    sequenceNumber, type: 'ban', teamId, championId: `uuid-ban-${sequenceNumber}`, championName: name,
  });
  const pick = (sequenceNumber, teamId, name, pickSlot) => ({
    sequenceNumber, type: 'pick', teamId, championId: `uuid-pick-${sequenceNumber}`, championName: name, pickSlot,
  });
  return [
    ban(1, red, 'Varus'), ban(2, blue, 'Poppy'), ban(3, red, 'Vi'), ban(4, blue, 'Nocturne'),
    ban(5, red, 'Nautilus'), ban(6, blue, 'Jayce'),
    pick(7, red, 'Rumble', 1), pick(8, blue, 'Lee Sin', 2), pick(9, blue, 'Camille', 3),
    pick(10, red, 'Naafiri', 4), pick(11, red, 'Orianna', 5), pick(12, blue, 'Galio', 6),
    ban(13, blue, 'Rakan'), ban(14, red, 'Jhin'), ban(15, blue, 'Lucian'), ban(16, red, 'Ziggs'),
    pick(17, blue, 'Ambessa', 7), pick(18, red, 'Caitlyn', 8), pick(19, red, 'Bard', 9),
    pick(20, blue, "Kai'Sa", 10),
  ];
}

test('international bundle actions resolve UUID champions by recorded name in exact ban order', () => {
  const shuffled = [...intlBundleActions()].reverse();
  const resolved = resolveHubDraftActions(shuffled, { blueTeamId: '4117', redTeamId: '53165' }, championIdByName);

  assert.deepEqual(resolved.map((action) => action.sequenceNumber), Array.from({ length: 20 }, (_, i) => i + 1));
  const bans = resolved.filter((action) => action.type === 'ban');
  assert.deepEqual(bans.map((action) => action.sequenceNumber), [1, 2, 3, 4, 5, 6, 13, 14, 15, 16], 'exact ban turn order 1..10 preserved');
  assert.deepEqual(bans.filter((action) => action.side === 'blue').map((action) => action.championId), [78, 56, 126, 497, 236], 'blue bans B1-B5 in turn order');
  assert.deepEqual(bans.filter((action) => action.side === 'red').map((action) => action.championId), [360, 254, 111, 202, 115], 'red bans R1-R5 in turn order');
  assert.equal(resolved.find((action) => action.sequenceNumber === 20).championId, 145, "Kai'Sa resolves case-insensitively from the recorded name");
  assert.deepEqual(resolved.filter((action) => action.type === 'pick').map((action) => action.pickSlot), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test('regional numeric-id actions still resolve directly, and unresolvable actions are dropped not guessed', () => {
  const resolved = resolveHubDraftActions([
    { sequenceNumber: 2, type: 'ban', teamId: 'blue-team', championId: '99' },
    { sequenceNumber: 1, type: 'ban', teamId: 'red-team', championId: 42, side: 'red' },
    { sequenceNumber: 3, type: 'ban', teamId: 'blue-team', championId: 'uuid-unknown', championName: 'Not A Champion' },
    { sequenceNumber: 4, type: 'ban', teamId: 'other-team', championId: 'uuid-x', championName: 'Varus' },
    { sequenceNumber: 5, type: 'pick', teamId: 'blue-team', championId: 'uuid-noname' },
  ], { blueTeamId: 'blue-team', redTeamId: 'red-team' }, championIdByName);

  assert.deepEqual(resolved, [
    { sequenceNumber: 1, type: 'ban', side: 'red', championId: 42 },
    { sequenceNumber: 2, type: 'ban', side: 'blue', championId: 99 },
  ], 'unknown champions and foreign teams are dropped; no slot or champion guessing');
});

test('international tournaments stay outside regional scouting and patch cohort predicates', () => {
  assert.equal(isInternationalTournament('Worlds - 2025 (Knockouts: Knockouts)'), true);
  assert.equal(isInternationalTournament('MSI - 2026 (Play-Ins: Play In Knockouts)'), true);
  assert.equal(isRegionalTournament('Worlds - 2025 (Knockouts: Knockouts)'), false);
  assert.equal(isRegionalTournament('MSI - 2026 (Play-Ins: Play In Knockouts)'), false);
  assert.equal(isRegionalTournament('LCK - Split 2 2025 (Regular Season: Regular Season)'), true);
  assert.equal(isRegionalTournament('LPL - Split 3 2026 (Playoffs: Playoffs)'), true);
  assert.equal(isInternationalTournament('LCK - Split 2 2025 (Regular Season: Regular Season)'), false);
});
