import assert from 'node:assert/strict';
import test from 'node:test';
import { addEnvelope, createEventInventory, finalizeEventInventory } from './eventCatalog.mjs';

test('catalog counts event types, nested paths, timestamp range, and missingness without raw values', () => {
  const inventory = createEventInventory();
  addEnvelope(inventory, { occurredAt: '2025-01-02T00:00:00Z', events: [
    { type: 'player-killed-player', actor: { id: 'secret-player', state: { teamId: 'secret-team' } }, target: { id: 'victim' } },
    { type: 'team-won-game', actor: { id: 'secret-team' } },
  ] });
  addEnvelope(inventory, { occurredAt: '2025-01-01T00:00:00Z', events: [
    { type: 'player-killed-player', actor: { id: 'other-player' }, target: { id: 'other-victim' }, details: [{ item: 'private-value' }] },
  ] });
  addEnvelope(inventory, { events: [{ type: 'player-killed-player', actor: null }] });

  const result = finalizeEventInventory(inventory, { scannedSeries: 2, missingFeeds: 1 });
  assert.equal(result.events, 4);
  assert.equal(result.eventTypeCount, 2);
  const kills = result.eventTypes.find(event => event.type === 'player-killed-player');
  assert.equal(kills.count, 3);
  assert.equal(kills.firstAppearance, '2025-01-01T00:00:00.000Z');
  assert.equal(kills.lastAppearance, '2025-01-02T00:00:00.000Z');
  assert.equal(kills.missingTimestamp, 1);
  assert.deepEqual(kills.fields.find(field => field.path === 'actor.state.teamId'), {
    path: 'actor.state.teamId', present: 1, missing: 2, coverage: 1 / 3,
  });
  assert.equal(kills.fields.some(field => field.path === 'details[].item'), true);
  assert.equal(JSON.stringify(result).includes('secret-player'), false);
  assert.equal(JSON.stringify(result).includes('private-value'), false);
});

test('empty arrays count as present but do not claim child-field coverage', () => {
  const inventory = createEventInventory();
  addEnvelope(inventory, { occurredAt: '2025-01-01', events: [{ type: 'snapshot', games: [] }] });
  addEnvelope(inventory, { occurredAt: '2025-01-02', events: [{ type: 'snapshot', games: [{ id: 'g' }] }] });
  const snapshot = finalizeEventInventory(inventory).eventTypes[0];
  assert.equal(snapshot.fields.find(field => field.path === 'games').present, 2);
  assert.equal(snapshot.fields.find(field => field.path === 'games[].id').present, 1);
});