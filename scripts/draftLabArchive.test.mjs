import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import { loadArchive } from './draftLabArchive.mjs';

async function fixture(t, complete, duplicateChampion = false) {
  const dataRoot = await mkdtemp(join(import.meta.dirname, 'archive-test-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  for (const dir of ['lol', 'meta']) await mkdir(join(dataRoot, dir));
  const write = (name, data) => writeFile(join(dataRoot, name), data);
  const championPath = join(dataRoot, 'catalog.json');
  const priority = 'RBRBRBRBBRRBBRBRBRRB';
  const champs = Array.from(priority, (_, i) => ({ id: i + 1, gridId: `c${i}`, name: `champ${i}`, roles: ['Mid'] }));
  await writeFile(championPath, JSON.stringify(champs));
  const draftActions = Array.from(priority, (team, i) => ({ sequenceNumber: i + 1, drafter: { id: team },
    draftable: { id: duplicateChampion && i === 19 ? 'c0' : `c${i}` }, type: i < 6 || (i >= 12 && i < 16) ? 'ban' : 'pick' })).reverse();
  await write('lol/series.csv', `series_id,event,file,stage,winner_team_id\ns,Test Event,lol/s.zst,"Cup, Final",${complete ? 'B' : ''}\nmissing,,,Other,`);
  await write('meta/games.csv', 'title,series_id,game_id,game_number,patch,started_at,finished,winner_team_id,team1_id,team1_side,team2_id,team2_side\n' +
    ['s,g,1','s,h,2','missing,i,1'].map((key,i) => `lol,${key},1.0,2025-01-0${i+1}T00:00Z,True,R,B,blue,R,red`).join('\n'));
  await write('meta/rosters.csv', 'title,game_id,team_id,player_id,character_id,participation_status\nlol,g,R,p,c6,active');
  await write('meta/teams.csv', 'title,team_id,name\nlol,B,Blue team\nlol,R,Red team');
  const hit = (seconds, type, team, target) => ({ type, actor: { state: { teamId: team } }, target: { id: target },
    seriesStateDelta: { games: [{ id: 'g', clock: { currentSeconds: seconds } }] } });
  const events = [hit(599,'player-killed-player','B'), hit(600,'player-killed-player','B'),
    hit(700,'player-completed-destroyTower','R'), hit(899,'player-killed-ATierNPC','R','voidGrub3'),
    hit(800,'player-killed-BTierNPC','R','SRU_Blue')];
  if (complete) events.push(hit(900,'player-killed-player','R'));
  events.push({ type: 'snapshot', seriesState: { games: [{ id: 'g', draftActions },
    { id: 'h', draftActions: draftActions.map((a,i) => i ? a : { ...a, drafter: { id: 'R' } }) }] } });
  if (complete) events.push({ type: 'tournament-ended-series', target: { id: 's' } });
  await write('lol/s.zst', zstdCompressSync(Buffer.from(JSON.stringify({ seriesId: 's', occurredAt: '2025-01-02T02:00Z', events }))));
  return { dataRoot, championPath };
}

test('verified red-priority draft, bounded game-clock labels and official series metadata', async t => {
  const options = await fixture(t, true);
  const { games, catalog, teamNames, diagnostics } = await loadArchive({ ...options, limitSeries: 1 });
  assert.equal(games.length, 1);
  const [game] = games;
  assert.deepEqual(game.actions[6], { team: 'R', kind: 'pick', champion: 7 });
  assert.equal(game.actions.length, 20);
  assert.equal(game.blue, 'B');
  assert.equal(game.game_id, 'g');
  assert.equal(game.stage, 'Cup, Final');
  assert.equal(game.event, 'Test Event');
  assert.deepEqual(game.early, { B: [1,0,0], R: [0,1,1] });
  assert.deepEqual(game.players.R, [{ id: 'p', champion: 7 }]);
  assert.deepEqual(catalog[7], { name: 'champ6', roles: ['Mid'] });
  assert.equal(game.winner, 'R');
  assert.equal(game.series_winner, 'B');
  assert.deepEqual(teamNames, { B: 'Blue team', R: 'Red team' });
  assert.equal(game.end, '2025-01-02T02:00:00.000Z');
  assert.deepEqual(diagnostics.skipped, { teamOrder: 1 });
});

test('absent official winner, completion event, window coverage and feed are reported', async t => {
  const { games, diagnostics } = await loadArchive(await fixture(t, false));
  assert.equal(games[0].series_winner, null);
  assert.equal(games[0].end, null);
  assert.equal(games[0].early, null);
  assert.equal(diagnostics.missingSeriesWinner, 1);
  assert.equal(diagnostics.missingSeriesEnd, 1);
  assert.equal(diagnostics.missingEarly, 1);
  assert.equal(diagnostics.skipped.missingFeed, 1);
});

test('archive loader rejects repeated champions using the shared draft sequence rules', async t => {
  const { games, diagnostics } = await loadArchive(await fixture(t, true, true));

  assert.equal(games.length, 0);
  assert.equal(diagnostics.skipped.duplicateChampion, 1);
});