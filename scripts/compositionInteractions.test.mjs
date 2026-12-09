import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCompositionInteractionRows, groupCompositionInteractions } from './compositionInteractions.mjs';

test('composition interactions distinguish ally pairs from directed same-role matchups and retain archetypes', () => {
  const rows = buildCompositionInteractionRows([
    {
      gameId: 'g1', teamId: 'blue', opponentTeamId: 'red', won: true,
      baselineApproaches: ['engage-dive'], outcomes: { goldDiff15: 1200 },
      players: [
        { champion: 'Rakan', role: 'Support' },
        { champion: 'Xayah', role: 'Bot' },
      ],
    },
    {
      gameId: 'g1', teamId: 'red', opponentTeamId: 'blue', won: false,
      baselineApproaches: [], outcomes: { goldDiff15: -1200 },
      players: [
        { champion: 'Leona', role: 'Support' },
        { champion: 'Jinx', role: 'Bot' },
      ],
    },
  ]);
  const ally = rows.find(({ signalType, championA, championB, metric }) =>
    signalType === 'ally-pair' && championA === 'Rakan' && championB === 'Xayah' && metric === 'winRate');
  const matchup = rows.find(({ signalType, championA, championB, role, metric }) =>
    signalType === 'same-role-matchup' && championA === 'Rakan' && championB === 'Leona' && role === 'Support' && metric === 'winRate');
  const reverseMatchup = rows.find(({ signalType, championA, championB, role, metric }) =>
    signalType === 'same-role-matchup' && championA === 'Leona' && championB === 'Rakan' && role === 'Support' && metric === 'winRate');

  assert.deepEqual(ally, {
    signalType: 'ally-pair', approach: 'engage-dive', role: 'Support+Bot', championA: 'Rakan', championB: 'Xayah', metric: 'winRate', value: 1,
  });
  assert.equal(matchup.value, 1);
  assert.equal(reverseMatchup.value, 0);
  assert.ok(rows.some(({ approach }) => approach === 'unclassified'));

  const grouped = groupCompositionInteractions([
    { ...ally, sampleCount: 3, meanValue: 0.67, sampleVariance: 0.33 },
  ]);
  assert.equal(grouped[0].metrics.winRate.sampleCount, 3);
  assert.equal(grouped[0].metrics.winRate.mean, 0.67);
});