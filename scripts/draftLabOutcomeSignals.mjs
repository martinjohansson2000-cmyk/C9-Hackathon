const HALF_LIFE_DAYS = 120;
const METRICS = [
  ['champion-gold-profile', 'goldDiff15'],
  ['champion-tower-profile', 'towerDiff15'],
  ['champion-dragon-profile', 'dragonDiff20'],
  ['champion-baron-profile', 'baronRate'],
];
const ROLES = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'];
const normalizeRole = value => ({adc:'Bot', bottom:'Bot', middle:'Mid'}[String(value ?? '').toLowerCase()] || value);
const dayOf = value => Math.floor(Date.parse(value) / 86400000);
const keyOf = (...parts) => parts.join('\u0000');

function addStat(map, key, value, weight = 1) {
  if (!Number.isFinite(value)) return;
  const stat = map.get(key) ?? {n:0, sum:0, sumSq:0};
  stat.n += weight;
  stat.sum += value * weight;
  stat.sumSq += value * value * weight;
  map.set(key, stat);
}
function decayStats(map, factor) {
  for (const [key, stat] of map) {
    stat.n *= factor; stat.sum *= factor; stat.sumSq *= factor;
    if (stat.n < 1e-5) map.delete(key);
  }
}
function averageForRole(championStats, roleStats, champion, role, metric) {
  const own = championStats.get(keyOf(champion, role, metric));
  const baseline = roleStats.get(keyOf(role, metric));
  if (!own || !baseline || own.n < 1) return {value:0, supported:false};
  const ownMean = own.sum / own.n;
  const baseMean = baseline.sum / baseline.n;
  const variance = Math.max(0, baseline.sumSq / baseline.n - baseMean ** 2);
  const sd = Math.sqrt(variance);
  if (sd < 1e-6) return {value:0, supported:true};
  const shrunkZ = (own.n / (own.n + 5)) * (ownMean - baseMean) / sd;
  return {value:Math.tanh(shrunkZ / 2), supported:true};
}

export class DraftLabOutcomeSignals {
  constructor(rows = []) {
    this.events = rows.map(row => ({
      row,
      endDay: Number.isFinite(Date.parse(row.startedAt))
        ? dayOf(new Date(Date.parse(row.startedAt) + (Number.isFinite(row.outcomes?.gameLength) ? row.outcomes.gameLength : 0) * 60000).toISOString())
        : NaN,
    })).filter(event => Number.isFinite(event.endDay)).sort((a,b) => a.endDay - b.endDay || a.row.gameId.localeCompare(b.row.gameId) || a.row.teamId.localeCompare(b.row.teamId));
    this.eventIndex = 0;
    this.lastDay = null;
    this.championStats = new Map();
    this.roleStats = new Map();
    this.playerStats = new Map();
    this.championRolePlayerStats = new Map();
    this.playerRoleStats = new Map();
  }

  advanceBefore(date) {
    const targetDay = dayOf(`${date}T00:00:00Z`);
    if (!Number.isFinite(targetDay)) return;
    if (this.lastDay !== null && targetDay > this.lastDay) {
      const factor = 2 ** (-(targetDay - this.lastDay) / HALF_LIFE_DAYS);
      for (const map of [this.championStats, this.roleStats, this.playerStats, this.championRolePlayerStats, this.playerRoleStats]) decayStats(map, factor);
    }
    this.lastDay = targetDay;
    while (this.eventIndex < this.events.length && this.events[this.eventIndex].endDay < targetDay) {
      const {row, endDay} = this.events[this.eventIndex++];
      const weight = 2 ** (-(targetDay - endDay) / HALF_LIFE_DAYS);
      for (const player of row.players ?? []) {
        const role = normalizeRole(player.role);
        if (!ROLES.includes(role) || !player.champion) continue;
        addStat(this.playerRoleStats, keyOf(player.playerId, role), 1, weight);
        for (const [, metric] of METRICS) {
          const value = row.outcomes?.[metric];
          addStat(this.championStats, keyOf(player.champion, role, metric), value, weight);
          addStat(this.roleStats, keyOf(role, metric), value, weight);
        }
        const playerGold = player.playerGoldDiff15;
        addStat(this.playerStats, keyOf(player.playerId, player.champion, role), playerGold, weight);
        addStat(this.championRolePlayerStats, keyOf(player.champion, role), playerGold, weight);
      }
    }
  }

  featuresForRow(row, catalog) {
    const targetTeam = row.action_type === 'ban' ? row.opposing_team_id : row.acting_team_id;
    const targetRoster = row.rosters?.[targetTeam] ?? [];
    const openRoles = new Set((row.open_role_slots?.[targetTeam] ?? ROLES).map(normalizeRole));
    const blocked = new Set(row.unavailable_champs ?? []);
    const outcomeSignals = {};
    const outcomeSignalSupport = Object.fromEntries([...METRICS.map(([id]) => [id, 0]), ['player-outcome-delta', 0]]);
    for (const [id, champion] of Object.entries(catalog)) {
      const numericId = Number(id);
      if (!Number.isFinite(numericId) || blocked.has(numericId)) continue;
      const roles = (champion.roles ?? []).map(normalizeRole).filter(role => ROLES.includes(role) && openRoles.has(role));
      const values = Object.fromEntries(METRICS.map(([feature]) => [feature, 0]));
      let candidatePlayerOutcome = 0;
      if (roles.length) {
        for (const [feature, metric] of METRICS) {
          const roleSignals = roles.map(role => averageForRole(this.championStats, this.roleStats, champion.name, role, metric));
          const available = roleSignals.filter(signal => signal.supported);
          if (available.length) {
            values[feature] = available.reduce((sum, signal) => sum + signal.value, 0) / available.length;
            outcomeSignalSupport[feature] += 1;
          }
        }
        for (const playerId of targetRoster) {
          const roleTotal = ROLES.reduce((sum, role) => sum + (this.playerRoleStats.get(keyOf(playerId, role))?.n ?? 0), 0);
          if (!roleTotal) continue;
          for (const role of roles) {
            const roleProbability = (this.playerRoleStats.get(keyOf(playerId, role))?.n ?? 0) / roleTotal;
            if (!roleProbability) continue;
            const playerStat = this.playerStats.get(keyOf(playerId, champion.name, role));
            const baseline = this.championRolePlayerStats.get(keyOf(champion.name, role));
            if (!playerStat || playerStat.n < 1 || !baseline) continue;
            const peerN = baseline.n - playerStat.n;
            if (peerN < 1) continue;
            const playerMean = playerStat.sum / playerStat.n;
            const peerMean = (baseline.sum - playerStat.sum) / peerN;
            const shrunkDelta = (playerStat.n / (playerStat.n + 5)) * (playerMean - peerMean);
            candidatePlayerOutcome = Math.max(candidatePlayerOutcome, roleProbability * Math.tanh(shrunkDelta / 1000));
          }
        }
        if (candidatePlayerOutcome !== 0) outcomeSignalSupport['player-outcome-delta'] += 1;
      }
      outcomeSignals[numericId] = {...values, 'player-outcome-delta':candidatePlayerOutcome};
    }
    return {outcomeSignals, outcomeSignalSupport};
  }
}

export const OUTCOME_POLICY_FEATURES = [
  ...METRICS.map(([id]) => id),
  'player-outcome-delta',
];
