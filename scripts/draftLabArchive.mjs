import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';
import { getObjectiveKind } from './buildDraftTurnIndex.mjs';
import { validateDraftActionSequence } from '../src/core/draftCore.ts';

const root = resolve(import.meta.dirname, '..');
const starter = 'stl-hackathon-2026-grid-starter-main';
const iso = value => Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const count = (counts, key) => { counts[key] = (counts[key] || 0) + 1; };
// The archive exposes league/event names, not an authoritative region field.
// Map only the explicitly recognized competition prefixes; leave all others unknown.
export function regionFromEvent(event = '') {
  if (/^LCK\b/i.test(event)) return 'LCK';
  if (/^LEC\b/i.test(event)) return 'LEC';
  if (/^(?:LCS|LTA)\b/i.test(event)) return 'Americas';
  return 'unknown';
}

async function csv(path) {
  const [header, ...lines] = (await readFile(path, 'utf8')).trim().split(/\r?\n/);
  const cells = line => (line.match(/(?:"(?:[^"]|"")*"|[^,]+|(?<=,|^)(?=,|$))/g) || [])
    .map(s => s.trim().replace(/^"(.*)"$/, '$1').replaceAll('""', '"'));
  const keys = cells(header);
  return lines.filter(Boolean).map(line => {
    const values = cells(line);
    return Object.fromEntries(keys.map((key, i) => [key, values[i] || '']));
  });
}

function draft(raw, blue, red, championIds) {
  if (raw?.length !== 20) return 'actionCount';
  const sorted = [...raw].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  const normalized = sorted.map(action => {
    const team = String(action.drafter?.id);
    return {
      sequenceNumber: Number(action.sequenceNumber),
      type: action.type,
      side: team === blue ? 'blue' : team === red ? 'red' : undefined,
      championId: championIds.get(action.draftable?.id),
    };
  });
  const validation = validateDraftActionSequence(normalized);
  if (validation) return validation.reason === 'sideOrder' ? 'teamOrder' : validation.reason;
  return sorted.map((action, index) => ({
    team: String(action.drafter.id),
    kind: action.type,
    champion: normalized[index].championId,
  }));
}

function eventSlot(event) {
  if (event.type === 'player-killed-player') return 0;
  if (event.type === 'team-completed-destroyTower') return 1;
  const kind = getObjectiveKind(event.type, event.target?.id);
  return kind === 'tower' ? 1 : kind ? 2 : -1;
}

async function readSeries(path, rows, seriesId) {
  const byGame = new Map(rows.map(row => [row.game_id, {
    counts: { [row.team1_id]: [0,0,0], [row.team2_id]: [0,0,0] },
    before: false, after: false, invalid: false,
  }]));
  let end = null, finalGames = [];
  const file = createReadStream(path);
  const input = path.endsWith('.zst') ? createZstdDecompress() : file;
  if (input !== file) file.on('error', error => input.destroy(error)).pipe(input);
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!line.trim()) continue;
      const envelope = JSON.parse(line);
      if (envelope.seriesId != null && String(envelope.seriesId) !== seriesId) throw Error(`Unexpected series in ${path}`);
      for (const event of envelope.events || []) {
        if (event.seriesState?.games) finalGames = event.seriesState.games;
        if (event.type === 'tournament-ended-series' && (!event.target?.id || String(event.target.id) === seriesId)) {
          end = iso(envelope.occurredAt) || end;
        }
        // Snapshots can include old games. Only attribute events to the changed game.
        const deltas = event.seriesStateDelta?.games || [];
        const delta = deltas.length === 1 ? deltas[0] : null;
        const track = byGame.get(String(delta?.id));
        const slot = eventSlot(event);
        if (!track) {
          if (slot >= 0) for (const t of byGame.values()) t.invalid = true;
          continue;
        }
        const state = event.seriesState?.games?.find(g => g.id === delta.id);
        const seconds = state?.clock?.currentSeconds ?? delta.clock?.currentSeconds;
        if (Number.isFinite(seconds)) {
          if (seconds <= 600) track.before = true;
          if (seconds >= 900) track.after = true;
        }
        if (slot < 0) continue;
        if (!Number.isFinite(seconds)) { track.invalid = true; continue; }
        if (seconds < 600 || seconds >= 900) continue;
        const team = event.type.startsWith('team-') ? event.actor?.id : event.actor?.state?.teamId;
        if (Object.hasOwn(track.counts, team)) track.counts[team][slot]++;
        else track.invalid = true;
      }
    }
  } finally { input.destroy(); file.destroy(); }
  return { end, byGame, states: new Map(finalGames.map(g => [String(g.id), g])) };
}

/** Private, in-memory loader. Early labels count observed events in [10:00,15:00)
 * of game clock; window bracketing cannot prove the provider recorded every event.
 * Missing series winner/end are never inferred from the subset of verified drafts.
 */
export async function loadArchive(options = {}) {
  const dataRoot = options.dataRoot ?? process.env.STL_DATA_DIR ?? join(root, 'src', starter, starter);
  const limit = options.limitSeries ?? Infinity;
  if (limit !== Infinity && (!Number.isSafeInteger(limit) || limit < 0)) throw RangeError('Invalid limitSeries');
  const [seriesRows, gameRows, rosterRows, teamRows, championText] = await Promise.all([
    csv(join(dataRoot, 'lol', 'series.csv')), csv(join(dataRoot, 'meta', 'games.csv')),
    csv(join(dataRoot, 'meta', 'rosters.csv')), csv(join(dataRoot, 'meta', 'teams.csv')),
    readFile(options.championPath ?? join(root, 'public', 'data', 'champions.json'), 'utf8'),
  ]);
  const teamNames = Object.fromEntries(teamRows.filter(row => row.title?.toLowerCase() === 'lol').map(row => [row.team_id, row.name]));
  const catalog = {}, ids = new Map();
  for (const { id, gridId, name, roles } of JSON.parse(championText)) {
    catalog[id] = { name, roles };
    if (gridId && Number.isInteger(id)) ids.set(gridId, id);
  }
  const groups = new Map(), rosters = new Map();
  for (const row of gameRows.filter(r => r.title === 'lol' && r.finished.toLowerCase() === 'true')) {
    if (!groups.has(row.series_id)) groups.set(row.series_id, []);
    groups.get(row.series_id).push(row);
  }
  for (const row of rosterRows.filter(r => r.title === 'lol' && (!r.participation_status || r.participation_status === 'active'))) {
    if (!rosters.has(row.game_id)) rosters.set(row.game_id, []);
    rosters.get(row.game_id).push(row);
  }
  const games = [], diagnostics = { seriesRead: 0, skipped: {}, missingEarly: 0, incompleteRosters: 0, missingSeriesEnd: 0, missingSeriesWinner: 0 };
  const selected = seriesRows.filter(s => groups.has(s.series_id)).slice(0, limit);
  for (const series of selected) {
    const rows = groups.get(series.series_id);
    const path = resolve(dataRoot, (series.file || `lol/events_${series.series_id}_grid.jsonl.zst`).replaceAll('\\', '/'));
    let feed;
    try { feed = await readSeries(path, rows, series.series_id); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      diagnostics.skipped.missingFeed = (diagnostics.skipped.missingFeed || 0) + rows.length;
      continue;
    }
    diagnostics.seriesRead++;
    // If official completion sources disagree, use the later bound, never a
    // game start or the end of just the last accepted draft.
    let end = [iso(series.ended_at), feed.end].filter(Boolean).sort().at(-1) ?? null;
    if (end && rows.some(r => iso(r.started_at) > end)) end = null;
    const teams = [rows[0].team1_id, rows[0].team2_id];
    const winner = series.winner_team_id || series.series_winner_team_id || series.series_winner;
    const series_winner = teams.includes(winner) ? winner : null;
    if (!end) diagnostics.missingSeriesEnd++;
    if (!series_winner) diagnostics.missingSeriesWinner++;
    for (const row of rows) {
      const blue = row.team1_side === 'blue' ? row.team1_id : row.team2_id;
      const red = blue === row.team1_id ? row.team2_id : row.team1_id;
      const date = iso(row.started_at), game_number = Number(row.game_number);
      if (!date || !blue || !red || blue === red || ![blue,red].includes(row.winner_team_id) ||
          !Number.isSafeInteger(game_number) || game_number < 1 || [row.team1_side,row.team2_side].sort().join() !== 'blue,red') {
        count(diagnostics.skipped, 'invalidMetadata'); continue;
      }
      const state = feed.states.get(row.game_id);
      if (!state) { count(diagnostics.skipped, 'missingState'); continue; }
      const actions = draft(state.draftActions, blue, red, ids);
      if (!Array.isArray(actions)) { count(diagnostics.skipped, actions); continue; }
      const players = { [blue]: [], [red]: [] };
      for (const r of rosters.get(row.game_id) || []) {
        const champion = ids.get(r.character_id);
        if (r.player_id && actions.some(a => a.team === r.team_id && a.kind === 'pick' && a.champion === champion)) {
          players[r.team_id].push({ id: r.player_id, champion });
        }
      }
      if (Object.values(players).some(list => list.length !== 5)) diagnostics.incompleteRosters++;
      const t = feed.byGame.get(row.game_id);
      const early = t.before && t.after && !t.invalid ? t.counts : null;
      if (!early) diagnostics.missingEarly++;
      games.push({ series_id: series.series_id, game_id: row.game_id, event: series.event || '', region:regionFromEvent(series.event || ''), game_number, date, end, patch: row.patch, stage: series.stage,
        blue, red, winner: row.winner_team_id, series_winner, actions, players, early });
    }
  }
  return { games, catalog, teamNames, diagnostics };
}
