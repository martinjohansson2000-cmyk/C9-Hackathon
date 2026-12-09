import assert from 'node:assert/strict';
import test from 'node:test';
import { assignLatestLineup, resolvePickRoleAssignments } from './roleAssignment.ts';

const player = (playerId, name) => ({ playerId, name, role: '' });
const history = (playerId, gameId, roles, playedAt = gameId) => ({ playerId, gameId, roles, playedAt });

test('places a shuffled latest roster into lanes using player champion history', () => {
  const players = [
    player('support', 'Support'),
    player('bot', 'Bot laner'),
    player('top', 'Top laner'),
    player('jungle', 'Jungler'),
    player('mid', 'Mid laner'),
  ];
  const rosterHistory = [
    history('support', 'g1', ['Support']),
    history('bot', 'g2', ['ADC']),
    history('top', 'g3', ['Top']),
    history('jungle', 'g4', ['Jungle']),
    history('mid', 'g5', ['Mid']),
  ];

  assert.deepEqual(
    assignLatestLineup(players, rosterHistory).map(({ role, name }) => [role, name]),
    [
      ['Top', 'Top laner'],
      ['Jungle', 'Jungler'],
      ['Mid', 'Mid laner'],
      ['Bot', 'Bot laner'],
      ['Support', 'Support'],
    ],
  );
});

test('uses the joint lineup to resolve a flex player and normalizes ADC to Bot', () => {
  const players = [
    player('flex', 'Flex'),
    player('top', 'Top'),
    player('jungle', 'Jungle'),
    player('bot', 'Bot'),
    player('support', 'Support'),
  ];
  const rosterHistory = [
    history('flex', 'f1', ['Top', 'Mid'], '2026-01-02'),
    history('flex', 'f2', ['Top', 'Mid'], '2026-01-01'),
    history('top', 't1', ['Top'], '2026-01-03'),
    history('top', 't2', ['Top'], '2026-01-02'),
    history('top', 't3', ['Top'], '2026-01-01'),
    history('jungle', 'j1', ['Jungle']),
    history('bot', 'b1', ['ADC']),
    history('support', 's1', ['Support']),
  ];

  assert.deepEqual(
    assignLatestLineup(players, rosterHistory).map(({ role, name }) => [role, name]),
    [
      ['Top', 'Top'],
      ['Jungle', 'Jungle'],
      ['Mid', 'Flex'],
      ['Bot', 'Bot'],
      ['Support', 'Support'],
    ],
  );
});

test('does not guess roles for players without enough lane evidence', () => {
  const players = [player('unknown', 'Unknown'), player('top', 'Top'), player('support', 'Support')];
  const rosterHistory = [
    history('top', 't1', ['Top']),
    history('top', 't2', ['Top']),
    history('support', 's1', ['Support']),
    history('support', 's2', ['Support']),
  ];

  assert.deepEqual(
    assignLatestLineup(players, rosterHistory).map(({ role, name }) => [role, name]),
    [
      ['Top', 'Top'],
      ['Support', 'Support'],
      ['Unassigned', 'Unknown'],
    ],
  );
});

test('keeps equally supported flex roles unassigned instead of guessing', () => {
  const players = [player('flex', 'Flex')];
  const rosterHistory = [
    history('flex', 'f1', ['Top', 'Mid'], '2026-01-02'),
    history('flex', 'f2', ['Top', 'Mid'], '2026-01-01'),
  ];

  assert.deepEqual(assignLatestLineup(players, rosterHistory).map(({ role }) => role), ['Unassigned']);
});

test('resolves flex picks from the assigned roster slot and recomputes when a pick is undone', () => {
  const picks = [
    { championId: 1, slot: 0 },
    { championId: 2, slot: 1 },
  ];
  const rolesBySlot = ['Top', 'Mid', 'Unassigned'];

  assert.deepEqual(resolvePickRoleAssignments(picks, rolesBySlot), {
    1: 'Top',
    2: 'Mid',
  });
  assert.deepEqual(resolvePickRoleAssignments(picks.slice(0, 1), rolesBySlot), {
    1: 'Top',
  });
});

test('preserves explicit role labels and omits missing or unassigned roster roles', () => {
  assert.deepEqual(resolvePickRoleAssignments([
    { championId: 10, slot: 0 },
    { championId: 11, slot: 1 },
    { championId: 12, slot: 2 },
  ], ['ADC', 'Unassigned']), {
    10: 'ADC',
  });
});