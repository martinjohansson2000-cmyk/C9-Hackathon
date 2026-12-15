import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createZstdDecompress } from 'node:zlib';
import { createInterface } from 'node:readline';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { orderReplayEnvelopes, ReplayBuilder } from '../src/domain/replay/ReplayBuilder.ts';
import { parseCsvRows } from '../src/core/csv.ts';
import { registerPipelineManifest } from './pipelineManifest.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataRoot = resolve(process.env.STL_DATA_DIR || join(projectRoot, 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main'));
const outputRoot = join(projectRoot, '.draft-lab', 'snapshots');
const SNAPSHOT_MINUTES = [10, 15, 20, 25, 30];

registerPipelineManifest({
  pipeline: 'data-snapshots',
  inputs: [
    { name: 'GRID archive file inventory', path: dataRoot, recursive: true },
    { name: 'GRID games metadata', path: join(dataRoot, 'meta', 'games.csv') },
    { name: 'GRID series metadata', path: join(dataRoot, 'lol', 'series.csv') },
  ],
  outputs: [
    { name: 'Snapshot coverage index', path: join(outputRoot, 'index.json') },
    { name: 'Per-game snapshots', path: outputRoot, recursive: true },
  ],
  sources: [
    resolve(projectRoot, 'src', 'domain', 'replay', 'ReplayBuilder.ts'),
    resolve(projectRoot, 'src', 'domain', 'replay', 'GameState.ts'),
    resolve(projectRoot, 'src', 'domain', 'replay', 'InventoryTracker.ts'),
    resolve(projectRoot, 'src', 'domain', 'replay', 'ObjectiveTracker.ts'),
  ],
});

const parseCsv = (text) => parseCsvRows(text);

async function replaySeries(path, seriesId) {
  const source = createReadStream(path);
  const input = path.endsWith('.zst') ? source.pipe(createZstdDecompress()) : source;
  const replay = new ReplayBuilder(seriesId);
  const envelopes = [];
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      const envelope = JSON.parse(line);
      if (envelope.seriesId != null && String(envelope.seriesId) !== String(seriesId)) throw Error(`Unexpected series in ${path}`);
      envelopes.push(envelope);
    }
  } finally {
    input.destroy();
    source.destroy();
  }
  for (const envelope of orderReplayEnvelopes(envelopes)) replay.push(envelope);
  return replay;
}

function teamSides(snapshot, game) {
  return snapshot.teams.map(team => {
    let side;
    if (team.teamId === game.team1_id) side = game.team1_side;
    else if (team.teamId === game.team2_id) side = game.team2_side;
    else side = team.side;
    return { ...team, side };
  });
}

function packSnapshot(snapshot, game) {
  const teams = teamSides(snapshot, game);
  const blue = teams.find(team => team.side === 'blue');
  const red = teams.find(team => team.side === 'red');
  return {
    gameId: game.game_id,
    seriesId: game.series_id,
    gameNumber: Number(game.game_number),
    patch: game.patch || null,
    startedAt: game.started_at || null,
    winnerTeamId: game.winner_team_id || null,
    minute: snapshot.minute,
    gameSeconds: snapshot.gameSeconds,
    sourceOccurredAt: snapshot.sourceOccurredAt,
    stateAgeSeconds: snapshot.stateAgeSeconds,
    teams,
    goldDiff: blue?.goldEarned != null && red?.goldEarned != null ? blue.goldEarned - red.goldEarned : null,
    netWorthDiff: blue?.netWorth != null && red?.netWorth != null ? blue.netWorth - red.netWorth : null,
    dragonsBlue: blue?.objectives.dragons ?? null,
    dragonsRed: red?.objectives.dragons ?? null,
    baronsBlue: blue?.objectives.barons ?? null,
    baronsRed: red?.objectives.barons ?? null,
    towersBlue: blue?.towers ?? null,
    towersRed: red?.towers ?? null,
    observed: {
      gold: blue?.goldEarned != null && red?.goldEarned != null,
      objectives: Boolean(blue?.objectivesObserved && red?.objectivesObserved),
      towers: Boolean(blue?.towersObserved && red?.towersObserved),
      inventory: teams.every(team => team.players.length > 0 && team.players.every(player => player.inventoryObserved)),
      inventoryCompleteness: 'partial',
    },
  };
}

async function buildSnapshots() {
  const [gamesText, seriesText] = await Promise.all([
    readFile(join(dataRoot, 'meta', 'games.csv'), 'utf8'),
    readFile(join(dataRoot, 'lol', 'series.csv'), 'utf8'),
  ]);
  const games = parseCsv(gamesText).filter(game => game.title === 'lol' && game.finished === 'True');
  const gamesBySeries = new Map();
  for (const game of games) {
    const group = gamesBySeries.get(game.series_id) ?? [];
    group.push(game);
    gamesBySeries.set(game.series_id, group);
  }
  const seriesById = new Map(parseCsv(seriesText).map(series => [series.series_id, series]));
  const manifest = {
    version: 1,
    source: 'GRID League of Legends event feeds',
    targetMinutes: SNAPSHOT_MINUTES,
    coverageNotes: {
      sampleTiming: 'Milestone snapshots use the latest observed state at or before each target; sourceOccurredAt and stateAgeSeconds retain observation timing.',
      inventory: 'Inventory observations are partial; absence of an item is not evidence that the player did not own it.',
      clock: 'Replay clock anomalies are tracked and may invalidate a series or exclude a final snapshot.',
      objectives: 'Replay objective counters include dragons, elder dragons, Baron, Rift Herald, Void Grubs, and Atakhan when team objectives are observed; unobserved categories remain unrecorded via observed flags.',
    },
    gamesSeen: games.length,
    gamesWithSnapshots: 0,
    invalidatedSeries: 0,
    clockAnomalyUpdates: 0,
    clockAnomalyGames: 0,
    missingFeeds: 0,
    failedSeries: [],
    snapshots: [],
  };
  const outputFiles = [];

  for (const [seriesId, seriesGames] of gamesBySeries) {
    const series = seriesById.get(seriesId);
    if (!series) continue;
    const file = series.file || `lol/events_${seriesId}_grid.jsonl.zst`;
    let replay;
    try { replay = await replaySeries(resolve(dataRoot, file.replaceAll('\\', '/')), seriesId); }
    catch (error) {
      if (error.code === 'ENOENT') { manifest.missingFeeds += 1; continue; }
      manifest.failedSeries.push({ seriesId, reason: String(error.message ?? error) });
      continue;
    }
    if (!replay.isSeriesValid()) {
      manifest.invalidatedSeries += 1;
      for (const game of seriesGames) {
        manifest.snapshots.push({ gameId: game.game_id, seriesId, availableMinutes: [], durationSeconds: null, winnerTeamId: game.winner_team_id || null, patch: game.patch || null, hasFinal: false, excluded: 'series_invalidated' });
        outputFiles.push(writeFile(join(outputRoot, `${game.game_id}.json`), `${JSON.stringify({ gameId: game.game_id, snapshots: [], final: null, excluded: 'series_invalidated' }, null, 2)}\n`));
      }
      continue;
    }
    manifest.clockAnomalyUpdates += replay.clockAnomalyCount();
    for (const game of seriesGames) {
      const snapshots = [];
      const duration = replay.duration(game.game_id);
      let final = null;
      if (duration !== null) {
        for (const minute of SNAPSHOT_MINUTES) {
          const targetSeconds = minute * 60;
          if (targetSeconds > duration) continue;
          const snapshot = replay.at(game.game_id, minute);
          if (snapshot) snapshots.push(packSnapshot(snapshot, game));
        }
        const finalSnapshot = replay.at(game.game_id, duration / 60);
        if (finalSnapshot) final = packSnapshot(finalSnapshot, game);
      }
      const clockAnomaly = replay.hasClockAnomaly(game.game_id);
      if (clockAnomaly) manifest.clockAnomalyGames += 1;
      if (snapshots.length) manifest.gamesWithSnapshots += 1;
      const excluded = !final && clockAnomaly ? 'clock_outlier' : undefined;
      manifest.snapshots.push({ gameId: game.game_id, seriesId, availableMinutes: snapshots.map(snapshot => snapshot.minute), durationSeconds: duration, winnerTeamId: game.winner_team_id || null, patch: game.patch || null, hasFinal: Boolean(final), ...(excluded ? { excluded } : {}) });
      outputFiles.push(writeFile(join(outputRoot, `${game.game_id}.json`), `${JSON.stringify({ gameId: game.game_id, snapshots, final, ...(excluded ? { excluded } : {}) }, null, 2)}\n`));
    }
  }
  await Promise.all(outputFiles);
  await writeFile(join(outputRoot, 'index.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

const manifest = await (async () => {
  await mkdir(outputRoot, { recursive: true });
  return buildSnapshots();
})();
const totalSnapshots = manifest.snapshots.reduce((count, item) => count + item.availableMinutes.length, 0);
console.log(`Built ${totalSnapshots.toLocaleString()} snapshots for ${manifest.gamesWithSnapshots.toLocaleString()} of ${manifest.gamesSeen.toLocaleString()} finished games.`);
console.log(`Missing feeds: ${manifest.missingFeeds}; invalidated series: ${manifest.invalidatedSeries}; games with clock anomalies: ${manifest.clockAnomalyGames}; failed series: ${manifest.failedSeries.length}. Private output: ${outputRoot}`);
