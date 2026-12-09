import {advanceRow} from './draftLabState.mjs';
import {empiricalBayesMean, POLICY_FEATURE_COUNT, prepareDraftPolicyFeatureRows, scoreDraftPolicy} from '../src/core/draftCore.ts';

const DAY = 86400000;
const dayOf = date => Math.floor(typeof date === 'number' && Math.abs(date) < 1e6 ? date : new Date(date).getTime()/DAY);
const decay = days => 2 ** (-days/60);
const byScore = (a,b) => b.p-a.p || a.champion-b.champion;
const role = r => ({adc:'bot', bottom:'bot', middle:'mid'}[r.toLowerCase()] || r.toLowerCase());

// A lookup is strictly before the requested UTC day, including when querying old boards.
function before(history, day) {
  if (!history?.length) return;
  if (history.at(-1).day < day) return history.at(-1);
  let lo = 0, hi = history.length;
  while (lo < hi) {
    const mid = (lo+hi) >>> 1;
    if (history[mid].day < day) lo = mid+1; else hi = mid;
  }
  return history[lo-1];
}

class Counts {
  data = new Map();
  add(key, day, amount = 1) {
    if (!this.data.has(key)) this.data.set(key, []);
    const history = this.data.get(key), last = history.at(-1);
    if (last?.day === day) { last.n += amount; last.raw += amount; }
    else history.push({day, n: amount + (last ? last.n * decay(day-last.day) : 0), raw: amount + (last?.raw || 0)});
  }
  get(key, day, raw = false) {
    const x = before(this.data.get(key), day);
    return x ? raw ? x.raw : x.n * decay(day-x.day) : 0;
  }
}

// Log-count features use additive pseudocounts; step-specific champion intercepts
// and shared feature coefficients learn by conditional (legal-set) likelihood.
const initial = [0.55, 0.55, 0.35, 0.65, 0.55, 1, 0.65, 0.1, 0.1, 0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
export class Policy {
  constructor(catalog, disabledFeatures = [], actionType = null) {
    this.catalog = catalog;
    this.featureMask = Array(POLICY_FEATURE_COUNT).fill(true);
    if (actionType === null) {
      for (const index of disabledFeatures) this.featureMask[index] = false;
    }
    this.featureMasks = { pick: [...this.featureMask], ban: [...this.featureMask] };
    if (actionType !== null) {
      if (!['pick', 'ban'].includes(actionType)) throw new RangeError(`Unknown action type: ${actionType}`);
      for (const index of disabledFeatures) this.featureMasks[actionType][index] = false;
    }
    this.ids = Object.keys(catalog).map(Number).filter(Number.isFinite).sort((a,b) => a-b);
    this.roles = this.ids.map(id => (catalog[id].roles || []).map(role));
    this.rolesById = Object.fromEntries(this.ids.map((id, i) => [id, this.roles[i]]));
    this.counts = new Counts();
    this.history = [];
    this.start = new Float64Array(2*initial.length + 25*this.ids.length);
    this.start.set(initial); this.start.set(initial,initial.length);
  }

  comfort(player, champ, date) {
    const day = dayOf(date), key = `player:${player}:${champ}`;
    const roles = this.roles[this.ids.indexOf(champ)] || [];
    const rates = roles.map(role => {
      const leagueGames = this.counts.get(`role:${role}:result`,day);
      const leagueWins = this.counts.get(`role:${role}:win`,day);
      const roleRate = leagueGames ? leagueWins/leagueGames : 0.5;
      return empiricalBayesMean(
        this.counts.get(`win:${key}`,day),
        this.counts.get(`result:${key}`,day),
        roleRate,
        4,
      );
    });
    return rates.length ? rates.reduce((sum,rate) => sum+rate,0)/rates.length : 0.5;
  }

  earlyProfile(team, date) {
    const day = dayOf(date), n = this.counts.get(`early:${team}`,day);
    const leagueN = this.counts.get('early:league',day);
    return [0,1,2].map(i => {
      const league = leagueN ? this.counts.get(`early:league:${i}`,day)/leagueN : 0;
      return (this.counts.get(`early:${team}:${i}`,day) + 4*league)/(4+n);
    });
  }

  // All boards on a day share their pre-day prior vectors, even across series.
  vector(key, day) {
    if (day !== this.cacheDay) { this.cacheDay = day; this.cache = new Map(); }
    if (!this.cache.has(key)) this.cache.set(key, Float64Array.from(this.ids, id => this.counts.get(`${key}:${id}`,day)));
    return this.cache.get(key);
  }

  scoreModel(row) {
    const day = dayOf(row.date), weights = before(this.history,day)?.weights || this.start;
    return {
      ids: this.ids,
      roles: this.rolesById,
      weights,
      vector: key => this.vector(key, day),
      count: key => this.counts.get(key, day),
      featureMask: this.featureMasks[row.action_type],
    };
  }

  prepareFeatures(row, neutral = false) {
    return prepareDraftPolicyFeatureRows(row, this.scoreModel(row), neutral);
  }

  distribution(row, neutral, gradient, preparedFeatures) {
    const items = scoreDraftPolicy(row, this.scoreModel(row), neutral, preparedFeatures);
    if (gradient) for (const item of items) {
      const error = Number(item.champion === row.champion_id) - item.p;
      gradient[item.interceptIndex] += error;
      gradient[item.gameInterceptIndex] += error;
      for (let i = 0; i < item.features.length; i++) gradient[item.featureOffset + i] += error * item.features[i];
    }
    return items;
  }

  rank(row, neutral = false, preparedFeatures) {
    return this.distribution(row,neutral,undefined,preparedFeatures).sort(byScore).map(({champion,p}) => ({champion,p}));
  }

  staticRank(row) {
    const day = dayOf(row.date), blocked = new Set(row.unavailable_champs);
    return this.ids.filter(c => !blocked.has(c)).map(champion => ({champion,
      p:this.counts.get(`patch:${row.patch}:${row.action_type}:${champion}`,day,true)})).sort(byScore).map(x => x.champion);
  }

  observe(game, rows) { this.observeDay([{game,rows}]); }

  observeDay(entries, preparedFeaturesByRow) {
    if (!entries.length) return;
    const day = dayOf(entries[0].game.date), prev = this.history.at(-1);
    if (!Number.isFinite(day) || day < prev?.day || entries.some(e => dayOf(e.game.date) !== day || e.rows.some(r => dayOf(r.date) !== day))) {
      throw Error('Expected one UTC day in chronological order');
    }
    const sorted = [...entries].sort((a,b) => String(a.game.series_id).localeCompare(String(b.game.series_id)) || a.game.game_number-b.game.game_number);
    this.latestPatch = sorted.at(-1)?.game.patch || this.latestPatch;
    this.latestDay = day;
    const base = before(this.history,day)?.weights || this.start;
    if (!prev || prev.day !== day) { this.gradient = new Float64Array(base.length); this.examples = 0; }
    for (const {rows} of sorted) for (const row of rows) {
      if (!this.catalog[row.champion_id] || row.unavailable_champs.includes(row.champion_id)) throw Error('Illegal training action');
      this.distribution(row,false,this.gradient,preparedFeaturesByRow?.get(row)); this.examples++;
    }
    const weights = base.map((w,j) => Math.max(-8, Math.min(8,w + 0.3*this.gradient[j]/Math.max(1,this.examples))));
    if (day === prev?.day) prev.weights = weights; else this.history.push({day,weights});
    const add = (key,n) => this.counts.add(key,day,n);
    for (const {game,rows} of sorted) {
      for (const row of rows) {
        const {champion_id:c, action_type:a} = row;
        for (const prefix of [a, `patch:${row.patch}:${a}`, `step:${row.step_index}`, `team:${row.acting_team_id}:${a}`,
          `side:${row.side}:${a}`, `priority:${Number(row.first_pick)}:${a}`]) add(`${prefix}:${c}`);
        if (row.region && row.region !== 'unknown') add(`region:${row.region}:${a}:${c}`);
        if (a === 'pick') {
          const pickNumber = Math.min(5,(row.picks?.[row.acting_team_id]?.length || 0)+1);
          add(`pickpos:${row.side}:${pickNumber}:pick:${c}`);
          for (const ally of row.picks?.[row.acting_team_id] || []) add(`allypair:${ally}:pick:${c}`);
          for (const enemy of row.picks?.[row.opposing_team_id] || []) add(`enemypair:${enemy}:pick:${c}`);
          const eligibleRoles = new Set((row.open_role_slots?.[row.acting_team_id] || []).map(role));
          for (const ally of row.picks?.[row.acting_team_id] || []) {
            add(`allypatch:${row.patch}:${ally}:pick:${c}`);
            for (const roleName of this.rolesById[c] || []) if (eligibleRoles.has(roleName)) add(`allyrole:${roleName}:${ally}:pick:${c}`);
          }
          const allies = row.picks?.[row.acting_team_id] || [];
          for (let first=0;first<allies.length;first++) for (let second=first+1;second<allies.length;second++) {
            const low = Math.min(allies[first],allies[second]), high = Math.max(allies[first],allies[second]);
            add(`allytrio:${low}:${high}:pick:${c}`);
          }
        }
        add(`total:${a}`);
        if (!this.catalog[c]) continue;
        add(`teamtotal:${row.acting_team_id}:${a}`);
      }
      for (const [team,other] of [[game.blue,game.red],[game.red,game.blue]]) {
        for (const {id,champion} of game.players?.[team] || []) {
          const key = `player:${id}:${champion}`;
          add(key);
          if (game.winner === team || game.winner === other) {
            add(`result:${key}`);
            if (team === game.winner) add(`win:${key}`);
            for (const role of this.roles[this.ids.indexOf(champion)] || []) {
              add(`role:${role}:result`);
              if (team === game.winner) add(`role:${role}:win`);
            }
          }
        }
        if ([0,1,2].every(i => Number.isFinite(game.early?.[team]?.[i]) && Number.isFinite(game.early?.[other]?.[i]))) {
          add(`early:${team}`);
          add('early:league');
          for (let i = 0; i < 3; i++) {
            const skew = game.early[team][i]-game.early[other][i];
            add(`early:${team}:${i}`,skew); add(`early:league:${i}`,skew);
          }
        }
      }
    }
    this.cacheDay = undefined;
  }

  pools(row) {
    const day = dayOf(row.date), blocked = new Set(row.unavailable_champs);
    return Object.entries(row.rosters).flatMap(([team,ids]) => ids.map(player => {
      const champions = this.ids.filter(c => !blocked.has(c)).map(champion => ({champion,
        plays:this.counts.get(`player:${player}:${champion}`,day), comfort:this.comfort(player,champion,day)}))
        .filter(x => x.plays > 0).sort((a,b) => b.plays-a.plays || a.champion-b.champion);
      return {team,player,champions};
    }));
  }

  advance(row, champion) { return advanceRow(row,champion,this.catalog); }

  whatIf(row, ban) {
    if (row.action_type !== 'ban') throw Error('Ban simulation requires a ban turn');
    const next = this.advance(row,ban);
    // Branch on at most three replies and continue greedily through the first pick.
    const replies = next ? this.rank(next).slice(0,3) : [];
    const branches = replies.map(({champion,p}) => {
      let board = next, candidate = champion;
      const actions = [];
      while (board && actions.length < 7 && candidate !== undefined) {
        actions.push({team:board.acting_team_id, type:board.action_type, champion:candidate});
        if (board.action_type === 'pick') break;
        board = this.advance(board,candidate);
        candidate = board && this.rank(board)[0]?.champion;
      }
      return {p, actions};
    });
    return {ban,branches};
  }

  snapshot({teams = [], players = []} = {}) {
    if (!Number.isFinite(this.latestDay)) throw Error('Cannot export a policy before training');
    const allowedTeams = new Set(teams);
    const allowedPlayers = new Set(players);
    const counts = {};
    for (const key of this.counts.data.keys()) {
      let permitted = true;
      if (key.startsWith('team:') || key.startsWith('teamtotal:')) {
        permitted = allowedTeams.has(key.split(':')[1]);
      } else if (key.startsWith('player:')) {
        permitted = allowedPlayers.has(key.split(':')[1]);
      } else if (key.startsWith('win:player:') || key.startsWith('result:player:')) {
        permitted = allowedPlayers.has(key.split(':')[2]);
      } else if (key.startsWith('early:') || key.startsWith('role:')) {
        permitted = false;
      }
      if (permitted) {
        const value = this.counts.get(key, this.latestDay + 1);
        if (value !== 0) counts[key] = value;
      }
    }
    const date = new Date(this.latestDay * DAY).toISOString().slice(0, 10);
    return {
      schemaVersion: 1,
      cutoffDate: date,
      cutoffDay: this.latestDay,
      latestPatch: this.latestPatch || '',
      ids: [...this.ids],
      roles: this.rolesById,
      weights: Array.from(before(this.history, this.latestDay + 1)?.weights || this.start),
      counts,
      teams: [...allowedTeams].sort(),
      players: [...allowedPlayers].sort(),
    };
  }
}
