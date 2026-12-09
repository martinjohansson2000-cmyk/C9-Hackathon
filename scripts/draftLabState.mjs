import { applyDraftTurnAction, getDraftPolicyRoleState, getDraftSequence } from '../src/core/draftCore.ts';

export function roleState(picks, catalog) {
  return getDraftPolicyRoleState(picks, catalog);
}

function atStep(base, step, unavailable, picks, catalog, bans) {
  const turn = getDraftSequence(base.first_side)[step];
  if (!turn) return null;
  const first = turn.first;
  const team = turn.side === 'blue' ? base.blue_team_id : base.red_team_id;
  const other = team === base.blue_team_id ? base.red_team_id : base.blue_team_id;
  const a = roleState(picks[team], catalog), b = roleState(picks[other], catalog);
  return {...base, step_index: step, action_type: turn.type, acting_team_id: team, opposing_team_id: other,
    side: team === base.blue_team_id ? 'blue' : 'red', first_pick: first, unavailable_champs: unavailable, picks, bans,
    open_role_slots: {[team]: a.open, [other]: b.open},
    definitely_open_role_slots: {[team]: a.definitelyOpen, [other]: b.definitelyOpen},
    flexible_role_slots: {[team]: a.flexible, [other]: b.flexible},
    open_role_probabilities: {[team]: a.openProbabilities, [other]: b.openProbabilities},
    open_role_count: {[team]: a.openCount, [other]: b.openCount},
    flex_count: {[team]: a.flex, [other]: b.flex}};
}

export function openingRow(game, catalog, locked = [], first = game.actions?.[6]?.team) {
  if (![game.blue, game.red].includes(first) || game.blue === game.red) throw Error('Invalid selection priority');
  const firstSide = first === game.blue ? 'blue' : 'red';
  const teams = [first, first === game.blue ? game.red : game.blue];
  return atStep({series_id: game.series_id, game_number: game.game_number, date: game.date, patch: game.patch, region:game.region || 'unknown',
    blue_team_id: game.blue, red_team_id: game.red, first_side: firstSide,
    fearless_locked_count: new Set(locked).size,
    rosters: Object.fromEntries(teams.map(t => [t, (game.players[t] || []).map(p => p.id).sort()])),
  }, 0, [...new Set(locked)], {[teams[0]]: [], [teams[1]]: []}, catalog, {[teams[0]]: [], [teams[1]]: []});
}

export function advanceRow(row, champion, catalog) {
  if (!row || !catalog[champion]) throw Error(`Illegal action: ${champion}`);
  const {champion_id: _label, ...base} = row;
  const side = row.side;
  const transition = applyDraftTurnAction({
    stepIndex: row.step_index,
    firstSide: row.first_side,
    picks: {
      blue: [...row.picks[row.blue_team_id]],
      red: [...row.picks[row.red_team_id]],
    },
    bans: {
      blue: [...(row.bans?.[row.blue_team_id] || [])],
      red: [...(row.bans?.[row.red_team_id] || [])],
    },
    unavailableChampions: row.unavailable_champs,
  }, { type: row.action_type, side, championId: champion });
  if (!transition.ok) throw Error(`Illegal action: ${champion} (${transition.error})`);
  const teamPicks = { [row.blue_team_id]: transition.state.picks.blue, [row.red_team_id]: transition.state.picks.red };
  const teamBans = { [row.blue_team_id]: transition.state.bans.blue, [row.red_team_id]: transition.state.bans.red };
  return atStep(base, transition.state.stepIndex, transition.state.unavailableChampions, teamPicks, catalog, teamBans);
}

export function replaySeries(games, catalog, rules = {}) {
  const entries = [], skipped = {}, locked = new Set();
  let lastVerified = 0;
  for (const game of [...games].sort((a,b) => a.game_number - b.game_number)) {
    const rule = rules[game.series_id];
    let reason;
    if (game.game_number > 1 && !['fearless', 'standard'].includes(rule)) reason = 'unknown_series_rules';
    else if (rule === 'fearless' && game.game_number !== lastVerified + 1) reason = 'incomplete_series_prefix';
    else if (game.actions.length !== 20) reason = 'incomplete_game';
    else {
      let row = openingRow(game, catalog, rule === 'fearless' ? locked : []);
      const rows = [];
      for (const {team, kind, champion} of game.actions) {
        if (team !== row.acting_team_id || kind !== row.action_type || row.unavailable_champs.includes(champion) || !catalog[champion]) {
          reason = 'inconsistent_draft'; break;
        }
        rows.push({...row, champion_id: champion});
        row = advanceRow(row, champion, catalog);
      }
      if (!reason) {
        entries.push({game, rows}); lastVerified = game.game_number;
        for (const action of game.actions) if (action.kind === 'pick') locked.add(action.champion);
      }
    }
    if (reason) skipped[reason] = (skipped[reason] || 0) + 1;
  }
  return {entries, skipped};
}
