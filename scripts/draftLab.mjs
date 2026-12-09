import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { loadArchive } from './draftLabArchive.mjs';
import { Policy } from './draftLabPolicy.mjs';
import { Outcomes } from './draftLabOutcomes.mjs';
import { advanceRow, openingRow, replaySeries } from './draftLabState.mjs';
import { CURRENT_TEAMS_2026, SECONDARY_TEAMS_2026 } from '../src/data/currentTeams2026.ts';
import { DRAFT_POLICY_FEATURES } from '../src/core/draftCore.ts';
import { DraftLabOutcomeSignals, OUTCOME_POLICY_FEATURES } from './draftLabOutcomeSignals.mjs';
import { DraftSurvivalHistory } from './draftLabSurvival.mjs';
import { getDraftApproachStyles } from '../src/services/DraftApproaches.ts';
import { registerPipelineManifest } from './pipelineManifest.mjs';
import {
  buildBanErrorTaxonomy,
  buildErrorTaxonomy,
  createBanIntentAccumulator,
  createIntentProfileAccumulator,
  recordBanIntentEvidence,
  recordIntentProfiles,
  summarizeBanIntentEvidence,
  summarizeIntentProfiles,
} from './draftDecisionReports.mjs';

const utc = (date) => new Date(date).toISOString().slice(0, 10);
const loss = (p) => -Math.log(Math.max(1e-15, p));
const add = (obj, key, n = 1) => { obj[key] = (obj[key] || 0) + n; };
const reliability = () => ({ bins:Array.from({length:10},(_,index)=>({from:index/10,to:(index+1)/10,count:0,confidence:0,hits:0})) });
const addReliability = (stats, confidence, hit) => {
  if (!Number.isFinite(confidence)) return;
  const bin = stats.bins[Math.min(9,Math.floor(Math.max(0,confidence)*10))];
  bin.count++; bin.confidence += confidence; bin.hits += Number(hit);
};
const summarizeReliability = stats => {
  const count = stats.bins.reduce((sum,bin)=>sum+bin.count,0);
  const bins = stats.bins.map(({from,to,count:n,confidence,hits})=>({
    from,to,count:n,meanConfidence:n ? confidence/n : null,observedAccuracy:n ? hits/n : null,
  }));
  const ece = count ? bins.reduce((sum,bin)=>sum+(bin.count/count)*Math.abs(bin.meanConfidence-bin.observedAccuracy),0) : null;
  return {count,expectedCalibrationError:ece,bins};
};
const phase = (step) => step === 6 ? 'first selection' : [7, 8].includes(step) ? 'return pair' : step >= 12 && step <= 15 ? 'second bans' : step === 19 ? 'last pick' : 'other';
const key = ({game:g}) => JSON.stringify([g.date, g.blue, g.red, g.game_number, g.actions, g.winner]);
const actionFeatureLabel = (feature, actionType) => actionType === 'ban'
  ? ({
    'league-pick-frequency':'League ban frequency',
    'patch-pick-frequency':'Patch ban frequency',
    'team-pick-tendency':'Team ban tendency',
    'player-champion-frequency':'Opponent player champion frequency',
    'player-win-specialty':'Opponent player win specialty',
    'role-eligibility':'Opponent open-role eligibility',
    'role-flexibility':'Opponent open-role flexibility',
    'regional-pick-frequency':'Regional ban frequency',
  }[feature.id] || feature.label)
  : feature.label;

export function bootstrapSeriesDelta(seriesDeltas, repeats = 2000) {
  if (seriesDeltas.length < 2 || repeats < 1) return undefined;
  let state = 0x6d2b79f5;
  const random = () => {
    let value = state = (state + 0x6d2b79f5) | 0;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const estimates = [];
  for (let sample = 0; sample < repeats; sample += 1) {
    let delta = 0, games = 0;
    for (let draw = 0; draw < seriesDeltas.length; draw += 1) {
      const selected = seriesDeltas[Math.floor(random() * seriesDeltas.length)];
      delta += selected.delta;
      games += selected.games;
    }
    estimates.push(delta / games);
  }
  estimates.sort((a, b) => a - b);
  const totalDelta = seriesDeltas.reduce((sum, item) => sum + item.delta, 0);
  const totalGames = seriesDeltas.reduce((sum, item) => sum + item.games, 0);
  return {
    series: seriesDeltas.length,
    games: totalGames,
    meanLogLossDelta: totalDelta / totalGames,
    interval95: [estimates[Math.floor((repeats - 1) * 0.025)], estimates[Math.ceil((repeats - 1) * 0.975)]],
    repeats,
  };
}

export function assertDraftLabPersistenceGates(report) {
  if (report?.compGate !== true) throw new Error('Refusing to persist draft-lab artifacts: compGate must pass');
  if (report?.illegal !== 0) throw new Error('Refusing to persist draft-lab artifacts: illegal recommendation count must be zero');
}

export function getSignalValidationReport(report) {
  if (!report?.signalValidation || typeof report.signalValidation !== 'object') {
    throw new Error('The saved walk-forward report does not contain signal validation results');
  }
  return report.signalValidation;
}

export function buildPickPositionProfiles(days,catalog) {
  const counts = new Map();
  for (const entries of days.values()) for (const {rows} of entries) for (const row of rows) {
    if (row.action_type !== 'pick') continue;
    const position = Math.min(5,(row.picks?.[row.acting_team_id]?.length || 0)+1);
    const value = counts.get(row.champion_id) || Array(10).fill(0);
    value[(row.side === 'blue' ? 0 : 5)+position-1] += 1;
    counts.set(row.champion_id,value);
  }
  return Object.fromEntries([...counts].map(([champion,values]) => {
    const total = values.reduce((sum,n) => sum+n,0);
    const probabilities = values.map(n => n/total).filter(Boolean);
    const entropy = -probabilities.reduce((sum,p) => sum+p*Math.log(p),0);
    const positionCounts = Object.fromEntries(values.map((n,index) => [`${index<5?'B':'R'}${index%5+1}`,n]));
    return [champion,{name:catalog[champion]?.name,picks:total,positionCounts,
      normalizedEntropy:entropy/Math.log(10),mostCommonPosition:Object.keys(positionCounts).sort((a,b) => positionCounts[b]-positionCounts[a])[0],
      mostCommonPositionShare:Math.max(...values)/total}];
  }));
}

export function prepare(games, catalog, rules = {}) {
  const series = Map.groupBy(games, g => g.series_id), days = new Map(), skipped = {};
  const derivedSeriesWinners = {count:0,seriesIds:[]};
  for (const group of series.values()) {
    const ordered = [...group].sort((a,b) => a.game_number-b.game_number);
    const rule = rules[ordered[0].series_id] ?? rules[ordered[0].event];
    const seriesRules = {[ordered[0].series_id]: rule};
    if (rule === 'fearless') {
      const priorPicks = new Set();
      const repeated = ordered.some(game => {
        const currentPicks = (game.actions || []).filter(action => action.kind === 'pick').map(action => action.champion);
        if (currentPicks.some(champion => priorPicks.has(champion))) return true;
        currentPicks.forEach(champion => priorPicks.add(champion));
        return false;
      });
      if (repeated) { add(skipped, 'rules_conflict', ordered.length); continue; }
    }
    const completeNumbers = ordered.map(g => g.game_number);
    const seriesTeams = new Set([ordered[0].blue,ordered[0].red]);
    const hasCompleteSeries = ordered.every((g,i) => g.end && Number.isInteger(g.game_number)
      && new Set([g.blue,g.red]).size === 2 && [g.blue,g.red].every(team => seriesTeams.has(team))
      && g.winner && seriesTeams.has(g.winner) && (i === 0 || g.game_number === completeNumbers[i-1]+1))
      && completeNumbers[0] === 1;
    const teamWins = [...seriesTeams].map(team => ordered.filter(g => g.winner === team).length);
    const listedWinners = new Set(ordered.map(g => g.series_winner).filter(Boolean));
    const officialWinner = listedWinners.size === 1 && [ordered[0].blue,ordered[0].red].includes([...listedWinners][0])
      ? [...listedWinners][0] : null;
    const inferredWinner = hasCompleteSeries && teamWins[0] !== teamWins[1]
      ? teamWins[0] > teamWins[1] ? ordered[0].blue : ordered[0].red
      : null;
    const seriesWinner = officialWinner ?? inferredWinner;
    const enriched = ordered.map(game => ({...game,
      series_winner: seriesWinner,
      series_winner_source: officialWinner ? 'official' : inferredWinner ? 'completed-game-results' : null,
    }));
    if (!officialWinner && inferredWinner) {
      derivedSeriesWinners.count++;
      derivedSeriesWinners.seriesIds.push(ordered[0].series_id);
    }
    const {entries, skipped: excluded} = replaySeries(enriched, catalog, seriesRules);
    for (const [reason, n] of Object.entries(excluded)) add(skipped, reason, n);
    if (!entries.length) continue;
    if (ordered.some(g => !g.end || !Number.isFinite(Date.parse(g.end)))) {
      add(skipped, 'missing_series_end', entries.length); continue;
    }
    const trainDay = utc(ordered.map(g => g.end).sort().at(-1));
    for (const entry of entries) {
      const startDay = utc(entry.game.date);
      if (!days.has(startDay)) days.set(startDay, []);
      days.get(startDay).push({...entry, trainDay});
    }
  }
  for (const entries of days.values()) entries.sort((a,b) => key(a).localeCompare(key(b)));
  return {days, skipped, derivedSeriesWinners};
}

function scout(row, policy, catalog, source) {
  const {champion_id, ...board} = row;
  const team = policy.rank(board), league = new Map(policy.rank(board,true).map(x => [x.champion,x.p]));
  const deltas = team.map(({champion,p}) => ({champion, name: catalog[champion].name, team:p,
    league:league.get(champion), delta:p - league.get(champion)})).sort((a,b) => b.delta-a.delta || a.champion-b.champion);
  return {source, board, deltas: deltas.slice(0,10), remainingPlayerPools: policy.pools(board),
    banWhatIf: board.action_type === 'ban' && deltas.length ? policy.whatIf(board,deltas[0].champion) : null};
}

export function evaluate(days, catalog, {warmupDays = 14, fixture, rules = {}, releases = {}, scoutTeam, exportPolicy = false, activeTeams = [], activePlayers = [], outcomeRows = []} = {}) {
  const policy = new Policy(catalog), outcomes = new Outcomes(), folds = [], patches = {}, firstSeen = {};
  const metrics = {}, phases = {}, metaSeriesLoss = new Map(); let illegal = 0, recommendations = 0, n = 0, turns = 0, scouting;
  const outcomeHistory = new DraftLabOutcomeSignals(outcomeRows);
  const survivalHistory = new DraftSurvivalHistory(days,catalog);
  const outcomeFeatureIndexes = Object.fromEntries(OUTCOME_POLICY_FEATURES.map(id => [id, DRAFT_POLICY_FEATURES.findIndex(feature => feature.id === id)]));
  const allFeatureIndexes = Object.fromEntries(DRAFT_POLICY_FEATURES.map((feature, index) => [feature.id, index]));
  const signalPolicies = {
    'without-all-outcome-profiles': new Policy(catalog, Object.values(outcomeFeatureIndexes)),
    'without-step-and-pick-position': new Policy(catalog,[allFeatureIndexes['draft-step-frequency'],allFeatureIndexes['pick-position-frequency']]),
    'without-champion-pair-interactions': new Policy(catalog,[allFeatureIndexes['ally-pair-frequency'],allFeatureIndexes['enemy-pair-frequency']]),
    'without-advanced-ally-interactions': new Policy(catalog,['role-conditioned-ally-pair-frequency','patch-conditioned-ally-pair-frequency','ally-trio-frequency'].map(id => allFeatureIndexes[id])),
    ...Object.fromEntries(DRAFT_POLICY_FEATURES.map(feature => [feature.id, new Policy(catalog, [allFeatureIndexes[feature.id]])])),
  };
  const actionTypes = ['pick', 'ban'];
  const actionFeaturePolicies = Object.fromEntries(actionTypes.map(actionType => [actionType,
    Object.fromEntries(DRAFT_POLICY_FEATURES.map(feature => [feature.id,
      new Policy(catalog, [allFeatureIndexes[feature.id]], actionType)])),
  ]));
  const actionFeatureStats = Object.fromEntries(actionTypes.map(actionType => [actionType, {
    full: {actions:0, top1:0, top3:0, top5:0},
    features: Object.fromEntries(DRAFT_POLICY_FEATURES.map(feature => [feature.id, {label:actionFeatureLabel(feature, actionType), actions:0, top1:0, top3:0, top5:0}])),
    seriesDeltas: Object.fromEntries(DRAFT_POLICY_FEATURES.map(feature => [feature.id,
      Object.fromEntries([1,3,5].map(k => [k, new Map()])),
    ])),
  }]));
  const banIntent = createBanIntentAccumulator();
  const signalStats = {
    full: {actions:0, top1:0, top3:0, top5:0},
    ablations: Object.fromEntries(Object.keys(signalPolicies).map(id => [id, {label:id === 'without-all-outcome-profiles' ? 'All outcome-profile inputs disabled' : id === 'without-step-and-pick-position' ? 'Draft-step and pick-position frequencies disabled together' : id === 'without-champion-pair-interactions' ? 'Ally- and enemy-pair frequencies disabled together' : id === 'without-advanced-ally-interactions' ? 'Role-conditioned, patch-conditioned, and trio ally interactions disabled' : DRAFT_POLICY_FEATURES[allFeatureIndexes[id]]?.label, actions:0, top1:0, top3:0, top5:0}])),
    phases: {},
    steps: {},
    regions: {},
    pickPositions: {},
  };
  const signalSeriesDeltas = Object.fromEntries(Object.keys(signalPolicies).map(id => [id,
    Object.fromEntries([1,3,5].map(k => [k, new Map()])),
  ]));
  const outcomeSignalCoverage = Object.fromEntries(OUTCOME_POLICY_FEATURES.map(id => [id, {actions:0, candidates:0, candidatesWithHistory:0}]));
  const errorReport = {
    totalActions:0,top1Correct:0,top3Correct:0,top5Correct:0,misses:[],byPosition:{},byStep:{},byRegion:{},
    byActualChampion:new Map(),confusions:new Map(),pairContexts:new Map(),featureDeltas:Object.fromEntries(DRAFT_POLICY_FEATURES.map(feature => [feature.id,{sum:0,count:0}])),
    semantic:{pickActions:0,roleEligibleActions:0,roleTop1:0,roleTop3:0,roleTop5:0,definitelyOpenRoleActions:0,flexDependentRoleActions:0,
      definiteRoleTop1:0,definiteRoleTop3:0,definiteRoleTop5:0,styleTaggedActions:0,styleTop1:0,styleTop3:0,styleTop5:0,
      intentProfiles:createIntentProfileAccumulator()},
  };
  const policyCalibration = {topChampion:reliability(),roleEquivalent:reliability(),styleEquivalent:reliability(),logLoss:0,brier:0,actions:0,pickActions:0};
  const predictions = new Map();
  const fixtureDay = fixture ? utc(fixture.date) : null;
  const ordered = [...days.keys()].sort().filter(day => !fixtureDay || day < fixtureDay);
  const trainingDays = new Map();
  for (const day of ordered) for (const entry of days.get(day)) {
    if (fixtureDay && entry.trainDay >= fixtureDay) continue;
    if (!trainingDays.has(entry.trainDay)) trainingDays.set(entry.trainDay, []);
    trainingDays.get(entry.trainDay).push(entry);
  }
  const sample = !fixture && ordered.slice(warmupDays).reverse().flatMap(day => days.get(day)).find(({game}) => !scoutTeam || [game.blue,game.red].includes(scoutTeam));
  const timeline = [...new Set([...ordered, ...trainingDays.keys()])].sort();
  let dateIndex = 0;
  for (const day of timeline) {
    if (ordered[dateIndex] === day) {
      outcomeHistory.advanceBefore(day);
      survivalHistory.advanceBefore(day);
      const entries = days.get(day), heldOut = dateIndex >= warmupDays;
      const fold = {date:day, games:0, actions:0, A:0,B:0,C:0,D:0,policy:0};
      for (const {game,rows} of entries) {
        firstSeen[game.patch] ??= day;
        const prediction = outcomes.predict(game,rows,policy,catalog);
        const signalRows = rows.map(row => ({...row, ...outcomeHistory.featuresForRow(row,catalog), survivalSignals:survivalHistory.featuresForRow(row)}));
        predictions.set(game, {prediction,heldOut,signalRows});
        if (!heldOut) continue;
        n++; fold.games++;
        const age = (Date.parse(day) - Date.parse(releases[game.patch] ?? firstSeen[game.patch])) / 86400000;
        const patch = `${game.patch}:${age >= 0 && age < 7 ? 'week1' : 'other'}`;
        const slice = patches[patch] ??= {games:0,actions:0,A:0,B:0,C:0,D:0,policy:0}; slice.games++;
        for (const model of ['A','B','C','D']) {
          const score = loss(game.winner === game.blue ? prediction[model] : 1-prediction[model]);
          if (!Number.isFinite(score)) throw Error(`Invalid ${model} probability`);
          add(fold,model,score); add(slice,model,score); add(metrics,model,score);
        }
        const metaLossDifference = loss(game.winner === game.blue ? prediction.D : 1 - prediction.D)
          - loss(game.winner === game.blue ? prediction.A : 1 - prediction.A);
        const group = metaSeriesLoss.get(game.series_id) ?? {delta:0, games:0};
        group.delta += metaLossDifference; group.games += 1;
        metaSeriesLoss.set(game.series_id, group);
        for (const {champion_id: label, ...board} of signalRows) {
          const preparedFeatures = policy.prepareFeatures(board);
          const policyScores = policy.distribution(board,false,false,preparedFeatures).sort((a,b) => b.p-a.p || a.champion-b.champion);
          const ranked = policyScores.map(({champion,p}) => ({champion,p}));
          const baseline = policy.staticRank(board);
          const phaseName = phase(board.step_index);
          const regionStats = signalStats.regions[game.region || 'unknown'] ??= {actions:0,top1:0,top3:0,top5:0};
          regionStats.actions++;
          const record = phases[phaseName] ??= {actions:0,top3:0,top5:0,staticTop3:0,staticTop5:0};
          const phaseStats = signalStats.phases[phaseName] ??= {
            full:{actions:0,top1:0,top3:0,top5:0},
            ablations:Object.fromEntries(Object.keys(signalPolicies).map(id => [id,{actions:0,top1:0,top3:0,top5:0}])),
          };
          record.actions++; const place = ranked.findIndex(x => x.champion === label);
          if (place < 0) throw Error('Recorded action outside legal support');
          const ownPosition = board.action_type === 'pick'
            ? Math.min(5,(board.picks?.[board.acting_team_id]?.length || 0)+1)
            : null;
          const positionName = ownPosition === null ? `BAN-${board.step_index}` : `${board.side.toUpperCase()}${ownPosition}`;
          const positionErrors = errorReport.byPosition[positionName] ??= {actions:0,top1Correct:0,top3Correct:0,top5Correct:0};
          const stepErrors = errorReport.byStep[board.step_index] ??= {actions:0,top1Correct:0,top3Correct:0,top5Correct:0};
          const regionErrors = errorReport.byRegion[game.region || 'unknown'] ??= {actions:0,top1Correct:0,top3Correct:0,top5Correct:0};
          errorReport.totalActions++;
          const topPrediction = policyScores[0];
          const observedCandidate = policyScores[place];
          const actualProbability = observedCandidate?.p || 0;
          if (board.action_type === 'ban') {
            recordBanIntentEvidence(banIntent, {
              features: Object.fromEntries(DRAFT_POLICY_FEATURES.map((feature, index) => [feature.id, observedCandidate.features[index] || 0])),
              fearlessLockedCount: board.fearless_locked_count,
            });
          }
          policyCalibration.actions++;
          policyCalibration.logLoss += loss(actualProbability);
          policyCalibration.brier += policyScores.reduce((sum,{p},index)=>sum+(p-Number(index===place))**2,0);
          addReliability(policyCalibration.topChampion,topPrediction?.p,place===0);
          positionErrors.actions++; stepErrors.actions++; regionErrors.actions++;
          for (const [k,field] of [[1,'top1Correct'],[3,'top3Correct'],[5,'top5Correct']]) {
            const hit = Number(place < k);
            if (hit) errorReport[field]++;
            positionErrors[field] += hit; stepErrors[field] += hit; regionErrors[field] += hit;
          }
          let roleEquivalent = [], definiteRoleEquivalent = [], styleEquivalent = [];
          let actualRoles = [], actualDefinitelyOpenRoles = [], actualFlexibleRoles = [];
          let predictedRoles = [], predictedDefinitelyOpenRoles = [], predictedFlexibleRoles = [];
          let roleComparable = false, styleComparable = false;
          if (board.action_type === 'pick') {
            errorReport.semantic.pickActions++;
            const normalizeRole = value => ({adc:'bot',bottom:'bot',middle:'mid'}[String(value).toLowerCase()] || String(value).toLowerCase());
            const open = new Set((board.open_role_slots?.[board.acting_team_id] || []).map(normalizeRole));
            const definitelyOpen = new Set((board.definitely_open_role_slots?.[board.acting_team_id] || []).map(normalizeRole));
            const flexibleRoles = new Set((board.flexible_role_slots?.[board.acting_team_id] || []).map(normalizeRole));
            actualRoles = (catalog[label]?.roles || []).map(normalizeRole).filter(role => open.has(role));
            actualDefinitelyOpenRoles = actualRoles.filter(role => definitelyOpen.has(role));
            actualFlexibleRoles = actualRoles.filter(role => flexibleRoles.has(role));
            const actualStyles = getDraftApproachStyles({id:label,name:catalog[label]?.name || '',roles:catalog[label]?.roles || []});
            policyCalibration.pickActions++;
            predictedRoles = (catalog[topPrediction.champion]?.roles || []).map(normalizeRole).filter(role=>open.has(role));
            predictedDefinitelyOpenRoles = predictedRoles.filter(role => definitelyOpen.has(role));
            predictedFlexibleRoles = predictedRoles.filter(role => flexibleRoles.has(role));
            const predictedStyles = getDraftApproachStyles({id:topPrediction.champion,name:catalog[topPrediction.champion]?.name || '',roles:catalog[topPrediction.champion]?.roles || []});
            roleComparable = actualRoles.length > 0 && predictedRoles.length > 0;
            styleComparable = actualStyles.length > 0 && predictedStyles.length > 0;
            const topIntentCatalog = Object.fromEntries(policyScores.slice(0,5).map(({champion}) => [champion, {
              roles:catalog[champion]?.roles || [],
              styles:getDraftApproachStyles({id:champion,name:catalog[champion]?.name || '',roles:catalog[champion]?.roles || []}),
            }]));
            recordIntentProfiles(errorReport.semantic.intentProfiles, {
              actualRoles,
              actualStyles,
              ranking:policyScores.slice(0,5).map(({champion}) => champion),
              catalog:topIntentCatalog,
            });
            const roleMass = policyScores.reduce((sum,candidate)=>sum+((catalog[candidate.champion]?.roles || []).map(normalizeRole).some(role=>predictedRoles.includes(role)) ? candidate.p : 0),0);
            const styleMass = policyScores.reduce((sum,candidate)=>sum+(getDraftApproachStyles({id:candidate.champion,name:catalog[candidate.champion]?.name || '',roles:catalog[candidate.champion]?.roles || []}).some(style=>predictedStyles.includes(style)) ? candidate.p : 0),0);
            if (predictedRoles.length) addReliability(policyCalibration.roleEquivalent,roleMass,actualRoles.some(role=>predictedRoles.includes(role)));
            if (predictedStyles.length) addReliability(policyCalibration.styleEquivalent,styleMass,actualStyles.some(style=>predictedStyles.includes(style)));
            roleEquivalent = policyScores.slice(0,5).map(candidate => candidate.champion === label ||
              (catalog[candidate.champion]?.roles || []).map(normalizeRole).some(role => actualRoles.includes(role)));
            definiteRoleEquivalent = policyScores.slice(0,5).map(candidate => candidate.champion === label ||
              (catalog[candidate.champion]?.roles || []).map(normalizeRole).some(role => actualDefinitelyOpenRoles.includes(role)));
            styleEquivalent = policyScores.slice(0,5).map(candidate => candidate.champion === label ||
              getDraftApproachStyles({id:candidate.champion,name:catalog[candidate.champion]?.name || '',roles:catalog[candidate.champion]?.roles || []})
                .some(style => actualStyles.includes(style)));
            const roleHitAt = k => roleEquivalent.slice(0,k).some(Boolean);
            const styleHitAt = k => styleEquivalent.slice(0,k).some(Boolean);
            if (actualRoles.length) {
              errorReport.semantic.roleEligibleActions++;
              for (const [k,key] of [[1,'roleTop1'],[3,'roleTop3'],[5,'roleTop5']]) errorReport.semantic[key] += Number(roleHitAt(k));
            }
            if (actualDefinitelyOpenRoles.length) {
              errorReport.semantic.definitelyOpenRoleActions++;
              for (const [k,key] of [[1,'definiteRoleTop1'],[3,'definiteRoleTop3'],[5,'definiteRoleTop5']]) {
                errorReport.semantic[key] += Number(definiteRoleEquivalent.slice(0,k).some(Boolean));
              }
            }
            if (actualFlexibleRoles.length) errorReport.semantic.flexDependentRoleActions++;
            if (actualStyles.length) {
              errorReport.semantic.styleTaggedActions++;
              for (const [k,key] of [[1,'styleTop1'],[3,'styleTop3'],[5,'styleTop5']]) errorReport.semantic[key] += Number(styleHitAt(k));
            }
            const actualName = catalog[label]?.name || String(label);
            const ownPicks = board.picks?.[board.acting_team_id] || [];
            const enemyPicks = board.picks?.[board.opposing_team_id] || [];
            for (const [kind,picks] of [['ally',ownPicks],['enemy',enemyPicks]]) for (const contextChampion of picks) {
              const pairKey = `${kind}:${label}:${contextChampion}`;
              const pair = errorReport.pairContexts.get(pairKey) || {kind,champion:label,championName:actualName,contextChampion,contextName:catalog[contextChampion]?.name || String(contextChampion),actions:0,misses:0};
              pair.actions++; errorReport.pairContexts.set(pairKey,pair);
            }
          }
          if (place > 0) {
            const top = policyScores[0], actual = policyScores[place];
            const topName = catalog[top.champion]?.name || String(top.champion);
            const actualName = catalog[label]?.name || String(label);
            const championMiss = errorReport.byActualChampion.get(label) || {name:actualName,misses:0,top3Misses:0};
            championMiss.misses++; championMiss.top3Misses += Number(place >= 3);
            errorReport.byActualChampion.set(label,championMiss);
            const confusionKey = `${top.champion}:${label}`;
            const confusion = errorReport.confusions.get(confusionKey) || {predicted:top.champion,predictedName:topName,actual:label,actualName, count:0};
            confusion.count++; errorReport.confusions.set(confusionKey,confusion);
            for (let i=0;i<DRAFT_POLICY_FEATURES.length;i++) {
              const feature = DRAFT_POLICY_FEATURES[i].id;
              const value = (actual.features[i] || 0) - (top.features[i] || 0);
              const summary = errorReport.featureDeltas[feature]; summary.sum += value; summary.count++;
            }
            if (board.action_type === 'pick') {
              const ownPicks = board.picks?.[board.acting_team_id] || [];
              const enemyPicks = board.picks?.[board.opposing_team_id] || [];
              for (const [kind,picks] of [['ally',ownPicks],['enemy',enemyPicks]]) for (const contextChampion of picks) {
                const pairKey = `${kind}:${label}:${contextChampion}`;
                const pair = errorReport.pairContexts.get(pairKey) || {kind,champion:label,championName:actualName,contextChampion,contextName:catalog[contextChampion]?.name || String(contextChampion),actions:0,misses:0};
                pair.misses++; errorReport.pairContexts.set(pairKey,pair);
              }
            }
            const selectedPicks = [...(board.picks?.[board.acting_team_id] || []),...(board.picks?.[board.opposing_team_id] || [])];
            const banned = board.unavailable_champs.filter(champion => !selectedPicks.includes(champion));
            const actualFeatures = Object.fromEntries(DRAFT_POLICY_FEATURES.map((feature, index) => [feature.id, actual.features[index] || 0]));
            errorReport.misses.push({
              date:game.date,seriesId:game.series_id,gameNumber:game.game_number,region:game.region || 'unknown',patch:game.patch,
              actionType:board.action_type,step:board.step_index,position:positionName,side:board.side,
              actingTeam:board.acting_team_id,players:board.rosters?.[board.acting_team_id] || [],
              allies:board.picks?.[board.acting_team_id] || [],enemies:board.picks?.[board.opposing_team_id] || [],bans:banned,
              actual:{id:label,name:actualName,rank:place+1,probability:actual.p},
              ...(board.action_type === 'ban' ? {banEvidence:{
                comfortBan:actualFeatures['player-champion-frequency'] > 0,
                leagueBanHistory:actualFeatures['league-pick-frequency'] > 0,
                patchBanHistory:actualFeatures['patch-pick-frequency'] > 0,
                pocketPick:actualFeatures['player-win-specialty'] > 0,
                roleEligibilityProxy:actualFeatures['role-eligibility'] > 0,
                fearlessContext:board.fearless_locked_count > 0,
              }} : {}),
              roleEquivalentTop1:board.action_type === 'pick' ? !!roleEquivalent[0] : null,
              styleEquivalentTop1:board.action_type === 'pick' ? !!styleEquivalent[0] : null,
              roleComparable:board.action_type === 'pick' ? roleComparable : false,
              styleComparable:board.action_type === 'pick' ? styleComparable : false,
              ...(board.action_type === 'pick' ? {roleEvidence:{
                actualEligibleRoles:actualRoles,
                actualDefinitelyOpenRoles,
                actualFlexDependentRoles:actualFlexibleRoles,
                top1EligibleRoles:predictedRoles,
                top1DefinitelyOpenRoles:predictedDefinitelyOpenRoles,
                top1FlexDependentRoles:predictedFlexibleRoles,
                actualFit:actualDefinitelyOpenRoles.length ? 'definitely-open' : actualFlexibleRoles.length ? 'flex-dependent' : 'not-comparable',
              }} : {}),
              predicted:{id:top.champion,name:topName,probability:top.p},
              topFive:policyScores.slice(0,5).map(item => ({id:item.champion,name:catalog[item.champion]?.name || String(item.champion),probability:item.p})),
              featureDifference:Object.fromEntries(DRAFT_POLICY_FEATURES.map((feature,index) => [feature.id,
                Number(((actual.features[index] || 0)-(top.features[index] || 0)).toFixed(4))])),
            });
          }
          signalStats.full.actions++;
          phaseStats.full.actions++;
          const fullHits = {};
          for (const k of [1,3,5]) {
            fullHits[k] = Number(place < k);
            signalStats.full[`top${k}`] += fullHits[k];
            regionStats[`top${k}`] += fullHits[k];
            phaseStats.full[`top${k}`] += fullHits[k];
          }
          const actionStats = actionFeatureStats[board.action_type];
          actionStats.full.actions++;
          for (const k of [1,3,5]) actionStats.full[`top${k}`] += fullHits[k];
          let noStepPlace = -1;
          let noPickPositionPlace = -1;
          const legalCandidateCount = Object.keys(board.outcomeSignals ?? {}).length;
          for (const feature of OUTCOME_POLICY_FEATURES) {
            outcomeSignalCoverage[feature].actions++;
            outcomeSignalCoverage[feature].candidates += legalCandidateCount;
            outcomeSignalCoverage[feature].candidatesWithHistory += board.outcomeSignalSupport?.[feature] ?? 0;
          }
          for (const [variantId, variant] of Object.entries(signalPolicies)) {
            const ablated = variant.rank(board,false,preparedFeatures);
            const ablatedPlace = ablated.findIndex(item => item.champion === label);
            if (ablatedPlace < 0) throw Error('Recorded action outside ablated model legal support');
            if (variantId === 'draft-step-frequency') noStepPlace = ablatedPlace;
            if (variantId === 'pick-position-frequency') noPickPositionPlace = ablatedPlace;
            const counts = signalStats.ablations[variantId];
            const phaseCounts = phaseStats.ablations[variantId];
            counts.actions++;
            phaseCounts.actions++;
            for (const k of [1,3,5]) {
              const hit = Number(ablatedPlace < k);
              counts[`top${k}`] += hit;
              phaseCounts[`top${k}`] += hit;
              const bySeries = signalSeriesDeltas[variantId][k];
              const delta = bySeries.get(game.series_id) ?? {delta:0,games:0};
              delta.delta += hit - fullHits[k];
              delta.games += 1;
              bySeries.set(game.series_id, delta);
            }
          }
          for (const feature of DRAFT_POLICY_FEATURES) {
            const ablated = actionFeaturePolicies[board.action_type][feature.id].rank(board,false,preparedFeatures);
            const ablatedPlace = ablated.findIndex(item => item.champion === label);
            if (ablatedPlace < 0) throw Error(`Recorded action outside ${board.action_type}-ablated model legal support`);
            const counts = actionStats.features[feature.id];
            counts.actions++;
            for (const k of [1,3,5]) {
              const hit = Number(ablatedPlace < k);
              counts[`top${k}`] += hit;
              const bySeries = actionStats.seriesDeltas[feature.id][k];
              const delta = bySeries.get(game.series_id) ?? {delta:0,games:0};
              delta.delta += hit - fullHits[k];
              delta.games += 1;
              bySeries.set(game.series_id, delta);
            }
          }
          const stepStats = signalStats.steps[board.step_index] ??= {
            actionType:board.action_type,
            actions:0,
            full:{top1:0,top3:0,top5:0},
            withoutDraftStepFrequency:{top1:0,top3:0,top5:0},
          };
          stepStats.actions++;
          for (const k of [1,3,5]) {
            stepStats.full[`top${k}`] += fullHits[k];
            stepStats.withoutDraftStepFrequency[`top${k}`] += Number(noStepPlace < k);
          }
          if (board.action_type === 'pick') {
            const position = Math.min(5,(board.picks?.[board.acting_team_id]?.length || 0)+1);
            const slot = `${board.side.toUpperCase()}${position}`;
            const positionStats = signalStats.pickPositions[slot] ??= {
              actions:0,full:{top1:0,top3:0,top5:0},
              withoutDraftStepFrequency:{top1:0,top3:0,top5:0},
              withoutPickPositionFrequency:{top1:0,top3:0,top5:0},
            };
            positionStats.actions++;
            for (const k of [1,3,5]) {
              positionStats.full[`top${k}`] += fullHits[k];
              positionStats.withoutDraftStepFrequency[`top${k}`] += Number(noStepPlace < k);
              positionStats.withoutPickPositionFrequency[`top${k}`] += Number(noPickPositionPlace < k);
            }
          }
          const score = loss(ranked[place].p); add(fold,'policy',score); add(slice,'policy',score); add(metrics,'policy',score);
          for (const k of [3,5]) {
            add(record,`top${k}`,Number(place < k)); add(record,`staticTop${k}`,Number(baseline.slice(0,k).includes(label)));
          }
          const blocked = new Set(board.unavailable_champs);
          for (const {champion} of ranked) { recommendations++; if (blocked.has(champion)) illegal++; }
          turns++; fold.actions++; slice.actions++;
        }
        if (game === sample?.game) {
          const board = signalRows.find(r => r.action_type === 'ban' && (!scoutTeam || scoutTeam === r.acting_team_id));
          scouting = scout(board,policy,catalog,'historical pre-series replay');
          scouting.firstPickComparisons = [signalRows[6],signalRows[7]].map(r => scout(r,policy,catalog,'observed pre-pick board, held-out game'));
        }
      }
      if (heldOut) folds.push(fold);
      dateIndex++;
    }
    const train = (trainingDays.get(day) || []).map(({game,rows,trainDay}) => {
      const {signalRows, ...saved} = predictions.get(game) ?? {};
      return {
        game: {...game, date: `${trainDay}T00:00:00.000Z`},
        rows: (signalRows ?? rows).map(row => ({...row, date: `${trainDay}T00:00:00.000Z`})),
        ...saved,
      };
    });
    if (train.length) {
      const preparedFeaturesByRow = new Map();
      for (const {rows} of train) for (const row of rows) {
        preparedFeaturesByRow.set(row, policy.prepareFeatures(row));
      }
      outcomes.observeDay(train);
      policy.observeDay(train, preparedFeaturesByRow);
      for (const variant of Object.values(signalPolicies)) variant.observeDay(train, preparedFeaturesByRow);
      for (const variants of Object.values(actionFeaturePolicies)) {
        for (const variant of Object.values(variants)) variant.observeDay(train, preparedFeaturesByRow);
      }
    }
  }
  if (fixture) {
    if (!fixture.blue || !fixture.red || !fixture.first || !fixture.players || !Number.isInteger(fixture.game_number) || fixture.game_number < 1) throw Error('Incomplete fixture');
    const fixtureRule = rules[fixture.series_id] ?? rules[fixture.event];
    const ids = [fixture.blue,fixture.red].flatMap(t => (fixture.players[t] || []).map(p => p.id));
    if ([fixture.blue,fixture.red].some(t => fixture.players[t]?.length !== 5) || ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== 10) throw Error('Fixture requires five distinct announced players per team');
    if (fixture.game_number > 1 && (!['fearless','standard'].includes(fixtureRule) || (fixtureRule === 'fearless' && !Array.isArray(fixture.locked)))) throw Error('Later games need verified rules and prior Fearless picks');
    const locks = fixture.game_number > 1 && fixtureRule === 'fearless' ? fixture.locked : [];
    if (locks.length !== (fixtureRule === 'fearless' ? 10*(fixture.game_number-1) : 0) || new Set(locks).size !== locks.length || locks.some(id => !catalog[id])) throw Error('Invalid prior pick list');
    let board = openingRow(fixture,catalog,locks,fixture.first);
    for (const champion of (fixture.played || [])) board = advanceRow(board,champion,catalog);
    if (!board) throw Error('Fixture draft already complete');
    scouting = scout(board,policy,catalog,'user-supplied fixture');
  }
  function means(slice) {
    for (const m of ['A','B','C','D']) slice[m] = slice.games ? slice[m]/slice.games : null;
    slice.policy = slice.actions ? slice.policy/slice.actions : null;
    return slice;
  }
  for (const s of Object.values(patches)) means(s);
  for (const s of Object.values(phases)) for (const k of ['top3','top5','staticTop3','staticTop5']) s[k] /= s.actions;
  const summary = means({...metrics,games:n,actions:turns});
  const heldOutFolds = folds.map(means);
  const metaStability = bootstrapSeriesDelta([...metaSeriesLoss.values()]);
  const rates = counts => ({
    actions:counts.actions,
    top1:counts.actions ? counts.top1 / counts.actions : null,
    top3:counts.actions ? counts.top3 / counts.actions : null,
    top5:counts.actions ? counts.top5 / counts.actions : null,
  });
  const fullSignalRates = rates(signalStats.full);
  const signalAblations = Object.fromEntries(Object.keys(signalPolicies).map(variantId => {
    const raw = signalStats.ablations[variantId];
    const ablated = rates(raw);
    const deltas = {};
    for (const k of [1,3,5]) {
      const bootstrap = bootstrapSeriesDelta([...signalSeriesDeltas[variantId][k].values()]);
      deltas[`top${k}`] = {
        delta: ablated[`top${k}`] - fullSignalRates[`top${k}`],
        ...(bootstrap ? {interval95:bootstrap.interval95, series:bootstrap.series} : {}),
      };
    }
    return [variantId, {label:raw.label, ...ablated, deltaFromFull:deltas}];
  }));
  const signalByPhase = Object.fromEntries(Object.entries(signalStats.phases).map(([phaseName, phaseCounts]) => {
    const full = rates(phaseCounts.full);
    const ablations = Object.fromEntries(Object.keys(signalPolicies).map(variantId => {
      const current = rates(phaseCounts.ablations[variantId]);
      return [variantId, {label:signalStats.ablations[variantId].label, ...current, deltaFromFull:Object.fromEntries([1,3,5].map(k => [
        `top${k}`, current[`top${k}`] - full[`top${k}`],
      ]))}];
    }));
    return [phaseName, {fullModel:full, ablations}];
  }));
  const signalByStep = Object.fromEntries(Object.entries(signalStats.steps).map(([step, counts]) => {
    const full = rates({actions:counts.actions, ...counts.full});
    const without = rates({actions:counts.actions, ...counts.withoutDraftStepFrequency});
    return [step, {
      step:Number(step), phase:phase(Number(step)), actionType:counts.actionType, actions:counts.actions,
      fullModel:full,
      withoutDraftStepFrequency:without,
      draftStepContribution:Object.fromEntries([1,3,5].map(k => [`top${k}`, full[`top${k}`] - without[`top${k}`]])),
    }];
  }));
  const signalByPickPosition = Object.fromEntries(Object.entries(signalStats.pickPositions).map(([position,counts]) => {
    const full = rates({actions:counts.actions,...counts.full});
    const withoutDraftStepFrequency = rates({actions:counts.actions,...counts.withoutDraftStepFrequency});
    const withoutPickPositionFrequency = rates({actions:counts.actions,...counts.withoutPickPositionFrequency});
    return [position,{actions:counts.actions,fullModel:full,withoutDraftStepFrequency,withoutPickPositionFrequency,
      draftStepContribution:Object.fromEntries([1,3,5].map(k => [`top${k}`,full[`top${k}`]-withoutDraftStepFrequency[`top${k}`]])),
      pickPositionContribution:Object.fromEntries([1,3,5].map(k => [`top${k}`,full[`top${k}`]-withoutPickPositionFrequency[`top${k}`]]))}];
  }));
  const actionSpecificAblations = Object.fromEntries(actionTypes.map(actionType => {
    const stats = actionFeatureStats[actionType];
    const fullModel = rates(stats.full);
    const ablations = Object.fromEntries(DRAFT_POLICY_FEATURES.map(feature => {
      const current = stats.features[feature.id];
      const currentRates = rates(current);
      const deltaFromFull = Object.fromEntries([1,3,5].map(k => {
        const bootstrap = bootstrapSeriesDelta([...stats.seriesDeltas[feature.id][k].values()]);
        return [`top${k}`, {
          delta: currentRates[`top${k}`] - fullModel[`top${k}`],
          ...(bootstrap ? {interval95:bootstrap.interval95, series:bootstrap.series} : {}),
        }];
      }));
      return [feature.id, {label:current.label, ...currentRates, deltaFromFull}];
    }));
    return [actionType, {fullModel, ablations}];
  }));
  const errorRates = counts => ({actions:counts.actions,top1ErrorRate:1-counts.top1Correct/counts.actions,
    top3MissRate:1-counts.top3Correct/counts.actions,top5MissRate:1-counts.top5Correct/counts.actions});
  const predictionErrorReport = {
    target:'All held-out actions where the full policy ranked the observed action below its top recommendation.',
    note:'Feature differences are raw model inputs for actual candidate minus top-1 candidate, not weighted causal contributions. Grouped champion-pair residuals are descriptive and may have low support.',
    heldOutActions:errorReport.totalActions,overall:errorRates({actions:errorReport.totalActions,top1Correct:errorReport.top1Correct,top3Correct:errorReport.top3Correct,top5Correct:errorReport.top5Correct}),
    top1Misses:errorReport.misses.length,
    semanticEquivalence:{
      definition:'For picks only, possible-role equivalence means the candidate and actual champion share a catalog role that can remain open under an optimal flex assignment; separate definite-open and flex-dependent counts expose assignment uncertainty. Style-equivalence means they share a curated DraftApproach tag. These are broad similarity measures, not proof of equal strategic value.',
      pickActions:errorReport.semantic.pickActions,
      role:{coverageActions:errorReport.semantic.roleEligibleActions,coveragePct:100*errorReport.semantic.roleEligibleActions/errorReport.semantic.pickActions,
        top1:errorReport.semantic.roleTop1/errorReport.semantic.roleEligibleActions,top3:errorReport.semantic.roleTop3/errorReport.semantic.roleEligibleActions,top5:errorReport.semantic.roleTop5/errorReport.semantic.roleEligibleActions,
        possibleOpenTop1:errorReport.semantic.roleTop1/errorReport.semantic.roleEligibleActions,possibleOpenTop3:errorReport.semantic.roleTop3/errorReport.semantic.roleEligibleActions,possibleOpenTop5:errorReport.semantic.roleTop5/errorReport.semantic.roleEligibleActions,
        definitelyOpenActions:errorReport.semantic.definitelyOpenRoleActions,flexDependentActions:errorReport.semantic.flexDependentRoleActions,
        definitelyOpenTop1:errorReport.semantic.definitelyOpenRoleActions ? errorReport.semantic.definiteRoleTop1/errorReport.semantic.definitelyOpenRoleActions : null,
        definitelyOpenTop3:errorReport.semantic.definitelyOpenRoleActions ? errorReport.semantic.definiteRoleTop3/errorReport.semantic.definitelyOpenRoleActions : null,
        definitelyOpenTop5:errorReport.semantic.definitelyOpenRoleActions ? errorReport.semantic.definiteRoleTop5/errorReport.semantic.definitelyOpenRoleActions : null},
      style:{coverageActions:errorReport.semantic.styleTaggedActions,coveragePct:100*errorReport.semantic.styleTaggedActions/errorReport.semantic.pickActions,
        top1:errorReport.semantic.styleTop1/errorReport.semantic.styleTaggedActions,top3:errorReport.semantic.styleTop3/errorReport.semantic.styleTaggedActions,top5:errorReport.semantic.styleTop5/errorReport.semantic.styleTaggedActions},
    },
    intentProfiles:summarizeIntentProfiles(errorReport.semantic.intentProfiles),
    probabilityCalibration:{
      target:'Walk-forward probability quality for the historical pro-action policy; it does not calibrate live coaching-heuristic scores.',
      actions:policyCalibration.actions,
      topChampion:{...summarizeReliability(policyCalibration.topChampion),meanLogLoss:policyCalibration.actions ? policyCalibration.logLoss/policyCalibration.actions : null,meanMulticlassBrier:policyCalibration.actions ? policyCalibration.brier/policyCalibration.actions : null},
      roleEquivalent:{definition:'Probability mass assigned to candidates sharing a possible open catalog role with the top-ranked champion under a flex-compatible assignment; event is whether the observed pick shares one of those roles.',...summarizeReliability(policyCalibration.roleEquivalent)},
      styleEquivalent:{definition:'Probability mass assigned to candidates sharing a curated style tag with the top-ranked champion; event is whether the observed pick shares one of those tags.',...summarizeReliability(policyCalibration.styleEquivalent)},
      limitations:['Style and role equivalence classes overlap; category probabilities are event coverage, not a mutually exclusive intent distribution.','ECE depends on these fixed ten probability bins and is a summary, not proof of calibration.','The softmax is evaluated as produced; no calibration transform is applied.'],
    },
    byPosition:Object.fromEntries(Object.entries(errorReport.byPosition).map(([key,value]) => [key,errorRates(value)])),
    byStep:Object.fromEntries(Object.entries(errorReport.byStep).map(([key,value]) => [key,errorRates(value)])),
    byRegion:Object.fromEntries(Object.entries(errorReport.byRegion).map(([key,value]) => [key,errorRates(value)])),
    mostMissedActualChampions:[...errorReport.byActualChampion.values()].sort((a,b) => b.misses-a.misses).slice(0,30),
    mostCommonTop1Confusions:[...errorReport.confusions.values()].sort((a,b) => b.count-a.count).slice(0,50),
    championPairContexts:[...errorReport.pairContexts.values()].map(item => ({...item,missRate:item.misses/item.actions}))
      .sort((a,b) => b.misses-a.misses || b.missRate-a.missRate).slice(0,100),
    meanRawFeatureDifferenceActualMinusTop1:Object.fromEntries(Object.entries(errorReport.featureDeltas).map(([key,value]) => [key,value.count ? value.sum/value.count : null])),
    misses:errorReport.misses,
  };
  const metaGate = n > 0 && summary.D < summary.A && (metaStability?.interval95[1] ?? Infinity) < 0;
  const bans = phases['second bans'];
  return {summary, folds:heldOutFolds, patches, phases, signalValidation: {
      target: 'held-out agreement with observed professional draft actions, not match wins',
      method: `Walk-forward retraining; one model disables all outcome profiles, and separate models each disable one of the ${DRAFT_POLICY_FEATURES.length} policy inputs; deltas are ablation minus full model; 95% intervals resample complete series.`,
      historyPolicy: 'Outcome observations are added only after their replayed UTC end date; same-day outcomes are withheld from that day\'s drafts. Prior observations decay with a 120-day half-life.',
      fullModel: fullSignalRates,
      ablations: signalAblations,
      byActionType: actionSpecificAblations,
      banIntentAnalysis: summarizeBanIntentEvidence(banIntent),
      byPhase: signalByPhase,
      byStep: signalByStep,
      byPickPosition:signalByPickPosition,
      byRegion:Object.fromEntries(Object.entries(signalStats.regions).map(([region, counts]) => [region, rates(counts)])),
      candidateFeatures: {
        championSurvival:{definition:'For each legal champion at a pick turn, estimate the historical probability the champion is still available at this team’s next pick; use one minus that probability as urgency.', historyCutoff:'Only observations whose series ended before the draft date are included; 120-day half-life; Beta-smoothed estimates over champion, exact step, patch, and patch-plus-side.', limitation:'Observed pick behavior is not a causal estimate of opponent choice in a counterfactual draft. Current bans and picks affect legal availability; exact draft compositions are not separately conditioned because that intersection is too sparse.'},
        regionalPickFrequency:{definition:'Smoothed in-region pick frequency, where region is mapped from an explicit competition-name prefix.', mapping:'LCK → LCK; LEC → LEC; LCS/LTA → Americas; unrecognized event names → unknown and receive no regional signal.', limitation:'This is a tournament-family proxy because the archive has no authoritative region field.'},
      },
      featureCoverage: Object.fromEntries(Object.entries(outcomeSignalCoverage).map(([id, counts]) => [id, {
        ...counts,
        candidateSupportPct:counts.candidates ? Number((100 * counts.candidatesWithHistory / counts.candidates).toFixed(2)) : null,
      }])),
    }, predictionErrors:predictionErrorReport, survivalProfiles:survivalHistory.profiles(), illegal, recommendations,
    secondBanGate: !!bans && bans.top3 > bans.staticTop3 && bans.top5 > bans.staticTop5,
    compGate: n > 0 && summary.C < summary.B,
    metaGate,
    championMetaHeldout: {baseline: summary.A, withChampionHistory: summary.D, games: n, bootstrap: metaStability},
    weekBasis: 'UTC release dates when supplied; otherwise first observed archive date for the patch', scouting,
    ...(exportPolicy ? {policySnapshot: policy.snapshot({teams:activeTeams, players:activePlayers})} : {})};
}

const jsonFile = async (file) => file ? JSON.parse(await readFile(file,'utf8')) : undefined;
function buildFeatureImportance(report) {
  const validation = report.signalValidation;
  const full = validation.fullModel;
  const buildRows = (fullModel, ablations) => Object.entries(ablations).map(([id, ablation]) => {
    const effect = (metric, topK) => {
      const interval = ablation.deltaFromFull[`top${topK}`]?.interval95;
      return {
        full:fullModel[metric],
        withoutFeature:ablation[metric],
        improvementPercentagePoints:100 * (fullModel[metric] - ablation[metric]),
        ...(interval ? {interval95PercentagePoints:[-100 * interval[1], -100 * interval[0]]} : {}),
      };
    };
    return {
      id,
      label:ablation.label,
      actions:ablation.actions,
      top1:effect('top1', 1),
      top3:effect('top3', 3),
      top5:effect('top5', 5),
    };
  }).sort((a,b) => b.top3.improvementPercentagePoints - a.top3.improvementPercentagePoints);
  const rows = buildRows(full, Object.fromEntries(Object.entries(validation.ablations)
    .filter(([id]) => !['without-step-and-pick-position','without-champion-pair-interactions','without-advanced-ally-interactions'].includes(id))));
  const byActionType = Object.fromEntries(Object.entries(validation.byActionType).map(([actionType, actionValidation]) => {
    const actionRows = buildRows(actionValidation.fullModel, actionValidation.ablations);
    return [actionType, {
      heldOutActions: actionValidation.fullModel.actions,
      fullModel: {
        top1: actionValidation.fullModel.top1,
        top3: actionValidation.fullModel.top3,
        top5: actionValidation.fullModel.top5,
      },
      rankingMetric:'top3.improvementPercentagePoints, descending',
      featureRanking: actionRows,
    }];
  }));
  return {
    version:1,
    target:'Held-out agreement with observed professional draft actions; not match wins or draft quality.',
    method:'Feature importance is full model top-k agreement minus independently retrained one-feature-ablated model. Action-specific rankings ablate one feature only within that action type and score only matching held-out actions. Intervals use series bootstrap; no multiple-comparison adjustment.',
    heldOutActions:full.actions,
    fullModel:{top1:full.top1,top3:full.top3,top5:full.top5},
    rankingMetric:'top3.improvementPercentagePoints, descending',
    featureRanking:rows,
    byActionType,
    draftStepBreakdown:validation.byStep,
    outcomeFeatureCoverage:validation.featureCoverage,
  };
}
async function main() {
  const {values} = parseArgs({options: {
    ...Object.fromEntries(['limit-series','warmup-days','rules','patch-releases','fixture','scout-team'].map(k => [k,{type:'string'}])),
    'export-policy': {type:'boolean', default:false},
    'export-signal-validation-only': {type:'boolean', default:false},
    'no-write': {type:'boolean', default:false},
  }});
  const positive = (v,defaultValue) => { if (v === undefined) return defaultValue; if (!/^\d+$/.test(v) || Number(v) < 1) throw Error(`Expected positive integer: ${v}`); return Number(v); };
  const defaultRules = await jsonFile(resolve(import.meta.dirname, 'draftLabRules.json')) || {};
  const rules = {...defaultRules, ...(await jsonFile(values.rules) || {})};
  const fixture = await jsonFile(values.fixture), releases = await jsonFile(values['patch-releases']);
  if (values['no-write'] && values['export-policy']) throw Error('--no-write cannot be combined with --export-policy');
  if (values['no-write'] && values['export-signal-validation-only']) throw Error('--no-write cannot be combined with --export-signal-validation-only');
  const out = resolve('.draft-lab');
  if (values['export-signal-validation-only']) {
    const reportPath = resolve(out, 'report.json');
    const signalValidation = getSignalValidationReport(await jsonFile(reportPath));
    const outputPath = resolve(out, 'report_signal_validation.json');
    registerPipelineManifest({
      pipeline: 'draft-lab-signal-validation-export',
      inputs: [{ name: 'Walk-forward report', path: reportPath }],
      outputs: [{ name: 'Signal validation report', path: outputPath }],
      sources: [resolve(import.meta.dirname, 'draftLab.mjs')],
    });
    await mkdir(out, { recursive: true });
    await writeFile(outputPath, JSON.stringify(signalValidation, null, 2));
    console.log(JSON.stringify({ output: '.draft-lab/report_signal_validation.json', source: '.draft-lab/report.json', heldOutActions: signalValidation.fullModel?.actions }, null, 2));
    return;
  }
  const dataRoot = resolve(process.env.STL_DATA_DIR || resolve(import.meta.dirname, '..', 'src', 'stl-hackathon-2026-grid-starter-main', 'stl-hackathon-2026-grid-starter-main'));
  registerPipelineManifest({
    pipeline: 'draft-lab',
    inputs: [
      { name: 'GRID archive file inventory', path: dataRoot, recursive: true },
      { name: 'GRID series metadata', path: resolve(dataRoot, 'lol', 'series.csv') },
      { name: 'GRID game metadata', path: resolve(dataRoot, 'meta', 'games.csv') },
      { name: 'GRID roster metadata', path: resolve(dataRoot, 'meta', 'rosters.csv') },
      { name: 'GRID team metadata', path: resolve(dataRoot, 'meta', 'teams.csv') },
      { name: 'Champion catalog', path: resolve('public', 'data', 'champions.json') },
      { name: 'Default draft rules', path: resolve(import.meta.dirname, 'draftLabRules.json') },
      ...(values.rules ? [{ name: 'Draft rule override', path: resolve(values.rules) }] : []),
      ...(values.fixture ? [{ name: 'Scouting fixture', path: resolve(values.fixture) }] : []),
      ...(values['patch-releases'] ? [{ name: 'Patch release dates', path: resolve(values['patch-releases']) }] : []),
      { name: 'Prior draft report', path: resolve(out, 'report.json') },
      { name: 'Outcome feature profiles', path: resolve(out, 'win_condition_features.json') },
    ],
    outputs: [
      { name: 'Action rows', path: resolve(out, 'actions.jsonl') },
      { name: 'Walk-forward report', path: resolve(out, 'report.json') },
      { name: 'Signal validation report', path: resolve(out, 'report_signal_validation.json') },
      { name: 'Feature importance report', path: resolve(out, 'report_feature_importance.json') },
      { name: 'Champion survival profiles', path: resolve(out, 'champion_survival_profiles.json') },
      { name: 'Pick-position profiles', path: resolve(out, 'pick_position_profiles.json') },
      { name: 'Prediction error report', path: resolve(out, 'prediction_error_report.json') },
      { name: 'Error taxonomy', path: resolve(out, 'error_taxonomy.json') },
      { name: 'Ban error taxonomy', path: resolve(out, 'ban_error_taxonomy.json') },
      { name: 'Intent profiles', path: resolve(out, 'intent_profiles.json') },
      { name: 'Semantic category metrics', path: resolve(out, 'semantic_category_metrics.json') },
      { name: 'Policy calibration report', path: resolve(out, 'policy_calibration.json') },
      { name: 'Optional public policy export', path: resolve('public', 'grid-data', 'draft-policy.json') },
    ],
    sources: [
      resolve(import.meta.dirname, 'draftLabArchive.mjs'),
      resolve(import.meta.dirname, 'draftLabPolicy.mjs'),
      resolve(import.meta.dirname, 'draftLabState.mjs'),
      resolve(import.meta.dirname, 'draftLabOutcomes.mjs'),
      resolve(import.meta.dirname, 'draftLabOutcomeSignals.mjs'),
      resolve(import.meta.dirname, 'draftLabSurvival.mjs'),
      resolve(import.meta.dirname, 'draftDecisionReports.mjs'),
      resolve('src', 'core', 'draftCore.ts'),
    ],
  });
  const {games,catalog,teamNames,diagnostics} = await loadArchive({limitSeries:positive(values['limit-series'],undefined)});
  const {days,skipped,derivedSeriesWinners} = prepare(games,catalog,rules);
  const previousReport = await jsonFile(resolve(out,'report.json')).catch(() => undefined);
  let outcomeRows = [];
  try { outcomeRows = (await jsonFile(resolve(out,'win_condition_features.json')))?.rows ?? []; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const activeNames = new Set([...CURRENT_TEAMS_2026, ...SECONDARY_TEAMS_2026]
    .flatMap(team => [team.name, ...(team.aliases || [])]).map(name => name.toLowerCase()));
  const activeTeams = Object.entries(teamNames).filter(([,name]) => activeNames.has(name.toLowerCase())).map(([id]) => id);
  const activeTeamSet = new Set(activeTeams);
  const activePlayers = [...new Set(games.flatMap(game => Object.entries(game.players)
    .filter(([team]) => activeTeamSet.has(team)).flatMap(([,players]) => players.map(player => player.id))))];
  const report = evaluate(days,catalog,{rules,fixture,releases,warmupDays:positive(values['warmup-days'],14),scoutTeam:values['scout-team'],
    exportPolicy:values['export-policy'],activeTeams,activePlayers,outcomeRows});
  const predictionErrors = report.predictionErrors;
  delete report.predictionErrors;
  report.pickPositionProfiles = buildPickPositionProfiles(days,catalog);
  const priorInputAblations = previousReport?.legacyInputAblations
    ?? (previousReport?.signalValidation?.ablations?.['patch-pick-frequency'] ? previousReport.signalValidation : null);
  if (priorInputAblations) report.legacyInputAblations = priorInputAblations;
  const featureImportance = buildFeatureImportance(report);
  report.featureImportance = featureImportance;
  const policySnapshot = report.policySnapshot;
  delete report.policySnapshot;
  if (!values['no-write']) assertDraftLabPersistenceGates(report);
  if (values['export-policy']) {
    assertDraftLabPersistenceGates(report);
    if (!report.secondBanGate) throw Error('Refusing to export: the held-out second-ban policy gate failed');
    const publicData = resolve('public','grid-data'); await mkdir(publicData,{recursive:true});
    await writeFile(resolve(publicData,'draft-policy.json'),JSON.stringify(policySnapshot));
  }
  if (!values['no-write']) {
    await mkdir(out,{recursive:true});
    const {open} = await import('node:fs/promises'); const table = await open(resolve(out,'actions.jsonl'),'w');
    try { for (const day of [...days.keys()].sort()) for (const {rows} of days.get(day)) await table.writeFile(rows.map(r => JSON.stringify(r)+'\n').join('')); } finally { await table.close(); }
    await Promise.all([
      writeFile(resolve(out,'report.json'),JSON.stringify({diagnostics,skipped,derivedSeriesWinners,...report},null,2)),
      writeFile(resolve(out,'report_signal_validation.json'),JSON.stringify(report.signalValidation,null,2)),
      writeFile(resolve(out,'report_feature_importance.json'),JSON.stringify(featureImportance,null,2)),
      writeFile(resolve(out,'champion_survival_profiles.json'),JSON.stringify({version:1,definition:'Estimated probability a champion remains available until the team’s next pick, from historical draft states.',profiles:report.survivalProfiles},null,2)),
      writeFile(resolve(out,'pick_position_profiles.json'),JSON.stringify({version:1,definition:'Observed champion pick counts by own-side pick slot (B1–B5, R1–R5), with normalized entropy across the ten slots. Descriptive historical frequencies; not causal or patch-specific.',profiles:report.pickPositionProfiles},null,2)),
      writeFile(resolve(out,'prediction_error_report.json'),JSON.stringify(predictionErrors)),
      writeFile(resolve(out,'error_taxonomy.json'),JSON.stringify(buildErrorTaxonomy(predictionErrors.misses),null,2)),
      writeFile(resolve(out,'ban_error_taxonomy.json'),JSON.stringify(buildBanErrorTaxonomy(predictionErrors.misses),null,2)),
      writeFile(resolve(out,'intent_profiles.json'),JSON.stringify(predictionErrors.intentProfiles,null,2)),
      writeFile(resolve(out,'semantic_category_metrics.json'),JSON.stringify(predictionErrors.semanticEquivalence,null,2)),
      writeFile(resolve(out,'policy_calibration.json'),JSON.stringify(predictionErrors.probabilityCalibration,null,2)),
    ]);
  }
  console.log(JSON.stringify({diagnostics,skipped,derivedSeriesWinners:derivedSeriesWinners.count,dates:days.size,heldOut:report.summary,signalValidation:report.signalValidation,championMeta:report.championMetaHeldout,secondBans:report.phases['second bans'],illegal:report.illegal,compGate:report.compGate,metaGate:report.metaGate,scout:report.scouting?.source},null,2));
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await main();
