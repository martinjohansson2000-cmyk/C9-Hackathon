function approachGroups(row) {
  return row.baselineApproaches?.length ? row.baselineApproaches : ['unclassified'];
}

export function buildCompositionInteractionRows(teamGames) {
  const rows = [];
  const teamByGame = new Map(teamGames.map((row) => [`${row.gameId}\u0000${row.teamId}`, row]));

  for (const row of teamGames) {
    for (let firstIndex = 0; firstIndex < row.players.length; firstIndex += 1) {
      for (let secondIndex = firstIndex + 1; secondIndex < row.players.length; secondIndex += 1) {
        const pair = [row.players[firstIndex], row.players[secondIndex]]
          .sort((left, right) => left.champion.localeCompare(right.champion));
        for (const approach of approachGroups(row)) {
          const base = {
            signalType: 'ally-pair',
            approach,
            role: `${pair[0].role}+${pair[1].role}`,
            championA: pair[0].champion,
            championB: pair[1].champion,
          };
          if (typeof row.won === 'boolean') rows.push({ ...base, metric: 'winRate', value: Number(row.won) });
          if (Number.isFinite(row.outcomes.goldDiff15)) rows.push({ ...base, metric: 'goldDiff15', value: row.outcomes.goldDiff15 });
        }
      }
    }

    const opponent = teamByGame.get(`${row.gameId}\u0000${row.opponentTeamId}`);
    if (!opponent) continue;
    for (const player of row.players) {
      const enemy = opponent.players.find((candidate) => candidate.role === player.role);
      if (!enemy) continue;
      for (const approach of approachGroups(row)) {
        const base = {
          signalType: 'same-role-matchup',
          approach,
          role: player.role,
          championA: player.champion,
          championB: enemy.champion,
        };
        if (typeof row.won === 'boolean') rows.push({ ...base, metric: 'winRate', value: Number(row.won) });
        if (Number.isFinite(row.outcomes.goldDiff15)) rows.push({ ...base, metric: 'goldDiff15', value: row.outcomes.goldDiff15 });
      }
    }
  }
  return rows;
}

export function groupCompositionInteractions(aggregates) {
  const groups = new Map();
  for (const aggregate of aggregates) {
    const key = [aggregate.signalType, aggregate.approach, aggregate.role, aggregate.championA, aggregate.championB].join('\u0000');
    const group = groups.get(key) || {
      signalType: aggregate.signalType,
      approach: aggregate.approach,
      role: aggregate.role,
      championA: aggregate.championA,
      championB: aggregate.championB,
      metrics: {},
    };
    group.metrics[aggregate.metric] = {
      sampleCount: aggregate.sampleCount,
      mean: aggregate.meanValue,
      standardDeviation: Math.sqrt(aggregate.sampleVariance),
    };
    groups.set(key, group);
  }
  return [...groups.values()].sort((left, right) => {
    const leftSupport = Math.max(0, ...Object.values(left.metrics).map(({ sampleCount }) => sampleCount));
    const rightSupport = Math.max(0, ...Object.values(right.metrics).map(({ sampleCount }) => sampleCount));
    return rightSupport - leftSupport || left.signalType.localeCompare(right.signalType)
      || left.championA.localeCompare(right.championA) || left.championB.localeCompare(right.championB);
  });
}