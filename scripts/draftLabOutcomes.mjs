import {roleState} from './draftLabState.mjs';

const models = ['A', 'B', 'C', 'D'];
const mean = (xs) => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
const loss = (p, y) => y ? -Math.log(p) : -Math.log1p(-p);
const prior = (x) => Number.isFinite(x) ? x : 0;
const axes = [0, 1, 2]; // kills, towers, neutrals
const dayNumber = day => Date.parse(day) / 86400000;
const decay = (history, day, halfLifeDays = 60) => 2 ** ((history.day - day) / halfLifeDays);
const picks = (game, team) => game.actions.filter(a => a.kind === 'pick' && a.team === team).map(a => a.champion);

function context(stage, number) {
  const bucket = [/\bregular\b/i, /\b(groups?|swiss)\b/i, /play[ -]?offs?|knockout|finals?/i].findIndex(re => re.test(stage ?? ''));
  return [...[0, 1, 2].map(i => Number(bucket === i)), Math.min(4, Math.max(0, prior(number) - 1)) / 4];
}

function observeChampions(histories, game, day) {
  const {blue, red, early} = game;
  if (!axes.every(i => Number.isFinite(early?.[blue]?.[i]) && Number.isFinite(early?.[red]?.[i]))) return;
  for (const [team, other] of [[blue, red], [red, blue]]) for (const id of picks(game, team)) {
    const h = histories.get(id) ?? {day, count: 0, sums: [0, 0, 0]};
    const factor = decay(h, day);
    histories.set(id, {day, count: h.count * factor + 1,
      sums: axes.map(i => h.sums[i] * factor + (early[team][i] - early[other][i]))});
  }
}

function observeMetaResults(histories, game, day, halfLifeDays = 60) {
  if (game.winner !== game.blue && game.winner !== game.red) return;
  for (const team of [game.blue, game.red]) for (const id of picks(game, team)) {
    const h = histories.get(id) ?? {day, count: 0, wins: 0};
    const factor = decay(h, day, halfLifeDays);
    histories.set(id, {
      day,
      count: h.count * factor + 1,
      wins: h.wins * factor + Number(game.winner === team),
    });
  }
}

export function metaChampionResultEdge(histories, championId, day, {
  halfLifeDays = 60,
  priorGames = 30,
  priorWins = 15,
  featureScale = 1,
} = {}) {
  const h = histories.get(championId);
  if (!h) return 0;
  const factor = decay(h, day, halfLifeDays);
  const games = h.count * factor, wins = h.wins * factor;
  return featureScale * ((wins + priorWins) / (games + priorGames) - 0.5);
}

function metaResultEdge(histories, game, team, day, settings) {
  return mean(picks(game, team).map(id => metaChampionResultEdge(histories, id, day, settings)));
}

function monday(day) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

export class Outcomes {
  constructor({metaHalfLifeDays = 60, metaPriorGames = 30, metaPriorWins = 15, metaFeatureScale = 1} = {}) {
    if (!Number.isFinite(metaHalfLifeDays) || metaHalfLifeDays <= 0) throw RangeError('Meta history half-life must be positive');
    if (!Number.isFinite(metaPriorGames) || metaPriorGames <= 0) throw RangeError('Meta prior games must be positive');
    if (!Number.isFinite(metaPriorWins) || metaPriorWins < 0 || metaPriorWins > metaPriorGames) throw RangeError('Meta prior wins must be within the prior game count');
    if (!Number.isFinite(metaFeatureScale) || metaFeatureScale < 0) throw RangeError('Meta feature scale must be non-negative');
    this.metaSettings = {metaHalfLifeDays, metaPriorGames, metaPriorWins, metaFeatureScale};
    this.elo = new Map();
    this.champions = new Map();
    this.weights = Object.fromEntries(models.map(m => [m, [0, Math.LN10, 0]]));
    this.lastDay = '';
    this.metaResults = new Map();
    this.heldout = {games: 0, lossA: 0, lossB: 0, lossC: 0, lossD: 0};
  }

  get compSupported() {
    return this.heldout.games > 0 && this.heldout.lossC < this.heldout.lossB;
  }

  get metaSupported() {
    return this.heldout.games > 0 && this.heldout.lossD < this.heldout.lossA;
  }

  predict(game, rows, policy, catalog) {
    const {blue, red} = game, day = game.date.slice(0, 10);
    if (day <= this.lastDay) throw Error('Prediction must follow observed days');
    const diff = (f) => f(blue) - f(red);
    const row = rows[0];
    const priority = row ? ((row.side === 'blue') === row.first_pick ? 1 : -1) : 0;
    const A = [1, diff(t => this.elo.get(t) ?? 1500) / 400, priority, ...context(game.stage, game.game_number)];
    const B = [...A, diff(t => mean((game.players[t] || []).map(p => prior(policy.comfort(p.id, p.champion, day)))))];
    const end = (team) => {
      const ids = picks(game, team), profile = policy.earlyProfile(team, day) || [], n = dayNumber(day);
      const alignment = axes.map(i => {
        const comp = mean(ids.map(id => {
          const h = this.champions.get(id);
          if (!h) return 0;
          const factor = decay(h, n);
          return h.sums[i] * factor / (4 + h.count * factor);
        }));
        return comp ? Math.tanh(prior(profile[i])) * Math.tanh(comp) : 0;
      });
      return {open: roleState(ids, catalog).open.length, alignment};
    };
    const b = end(blue), r = end(red);
    const C = [...B, (b.open - r.open) / 5, diff(t => mean(rows.map(r => r.open_role_slots[t].length))) / 5,
      diff(t => mean(rows.map(r => r.flex_count[t]))) / 5, ...axes.map(i => b.alignment[i] - r.alignment[i])];
    const edgeSettings = {
      halfLifeDays:this.metaSettings.metaHalfLifeDays,
      priorGames:this.metaSettings.metaPriorGames,
      priorWins:this.metaSettings.metaPriorWins,
      featureScale:this.metaSettings.metaFeatureScale,
    };
    const D = [...A, metaResultEdge(this.metaResults, game, blue, dayNumber(day), edgeSettings)
      - metaResultEdge(this.metaResults, game, red, dayNumber(day), edgeSettings)];
    const features = {A, B, C, D};
    const probabilities = Object.fromEntries(models.map(m => [m, sigmoid(features[m].reduce((s, x, i) => s + x * (this.weights[m][i] ?? 0), 0))]));
    return {...probabilities, features, compSupported: this.compSupported, metaSupported: this.metaSupported, patch: game.patch, week: monday(day)};
  }

  observeDay(entries) {
    if (!entries.length) return;
    const day = entries[0].game.date.slice(0, 10);
    if (day <= this.lastDay || entries.some(({game}) => game.date.slice(0, 10) !== day)) throw Error('Observe one complete day in chronological order');
    const series = new Map(), gradients = {A: [], B: [], C: [], D: []};
    let games = 0;
    for (const {game, prediction, heldOut} of entries) {
      const {blue, red, winner, series_id: id} = game;
      observeChampions(this.champions, game, dayNumber(day));
      observeMetaResults(this.metaResults, game, dayNumber(day), this.metaSettings.metaHalfLifeDays);
      if (!series.has(id)) series.set(id, {a: blue, b: red, margin: 0});
      const match = series.get(id);
      if (game.series_winner !== undefined) match.winner = game.series_winner;
      if (winner !== blue && winner !== red) continue;
      match.margin += winner === match.a ? 1 : -1;
      const y = Number(winner === blue);
      games++;
      if (heldOut === true) {
        this.heldout.games++;
        this.heldout.lossA += loss(prediction.A, y);
        this.heldout.lossB += loss(prediction.B, y);
        this.heldout.lossC += loss(prediction.C, y);
        this.heldout.lossD += loss(prediction.D, y);
      }
      for (const m of models) prediction.features[m].forEach((x, i) => {
        gradients[m][i] = (gradients[m][i] ?? 0) + (y - prediction[m]) * x;
      });
    }
    for (const m of models) gradients[m].forEach((g, i) => {
      this.weights[m][i] = (this.weights[m][i] ?? 0) + 0.1 * g / games;
    });
    const deltas = new Map();
    for (const {a, b, winner, margin} of series.values()) {
      const result = winner === undefined ? Math.sign(margin) : winner === a ? 1 : winner === b ? -1 : 0;
      if (!result) continue;
      const gap = (this.elo.get(a) ?? 1500) - (this.elo.get(b) ?? 1500);
      const delta = 32 * (Number(result > 0) - sigmoid(Math.LN10 * gap / 400));
      deltas.set(a, (deltas.get(a) ?? 0) + delta);
      deltas.set(b, (deltas.get(b) ?? 0) - delta);
    }
    for (const [team, d] of deltas) this.elo.set(team, (this.elo.get(team) ?? 1500) + d);
    this.lastDay = day;
  }
}