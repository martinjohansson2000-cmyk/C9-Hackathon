import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyCompletedRoleDrop, predictCompletedRoleAssignments } from './completedDraftRoles.ts';

const champion = (id, name, roles) => ({ id, name, title: '', roles, region: '', image: `${name}.png` });
const champions = new Map([
  [10, champion(10, 'Topper', ['Top'])],
  [11, champion(11, 'Jungler', ['Jungle'])],
  [12, champion(12, 'Midlaner', ['Mid'])],
  [13, champion(13, 'Carry', ['ADC'])],
  [14, champion(14, 'Guardian', ['Support'])],
  [15, champion(15, 'Flexer', ['Top', 'Mid'])],
  [16, champion(16, 'Mystery', [])],
]);

test('predicts catalog roles in canonical order and normalizes ADC to BOT', () => {
  const assignment = predictCompletedRoleAssignments([10, 11, 12, 13, 14], champions);
  assert.deepEqual(assignment, { Top: 10, Jungle: 11, Mid: 12, Bot: 13, Support: 14 });
});

test('flex champions take the covered lane and unknown champions fill remaining roles', () => {
  const flex = predictCompletedRoleAssignments([15, 11, 12, 13, 14], champions);
  assert.equal(flex.Top, 15, 'flex champion takes Top when Mid is covered by the dedicated mid laner');
  assert.equal(flex.Mid, 12);

  const withUnknown = predictCompletedRoleAssignments([10, 11, 12, 13, 16], champions);
  assert.equal(withUnknown.Support, 16, 'champion without catalog roles fills the remaining role');
  assert.equal(withUnknown.Bot, 13);
  assert.ok(Object.values(withUnknown).every((championId) => championId !== null), 'every role is filled when five champions were picked');
});

test('dropping a champion onto another role swaps the two champions', () => {
  const assignment = { Top: 10, Jungle: 11, Mid: 12, Bot: 13, Support: 14 };
  const swapped = applyCompletedRoleDrop(assignment, 'Top', 'Mid');
  assert.deepEqual(swapped, { Top: 12, Jungle: 11, Mid: 10, Bot: 13, Support: 14 });
  assert.equal(applyCompletedRoleDrop(assignment, 'Top', 'Top'), assignment, 'dropping on the same role is a no-op');
  const moved = applyCompletedRoleDrop({ ...assignment, Support: null }, 'Mid', 'Support');
  assert.equal(moved.Support, 12);
  assert.equal(moved.Mid, null);
});

test('role drop returns a new assignment without mutating its input', () => {
  const assignment = { Top: 10, Jungle: 11, Mid: 12, Bot: 13, Support: 14 };
  const moved = applyCompletedRoleDrop(assignment, 'Top', 'Mid');
  assert.notEqual(moved, assignment);
  assert.equal(assignment.Top, 10);
  assert.equal(assignment.Mid, 12);
});