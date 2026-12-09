import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { getDraftApproachStyles } from '../src/services/DraftApproaches.ts';
import { isDraftReviewAnswerKey, isDraftReviewQueue } from './draftReviewBundle.mjs';
import { registerPipelineManifest } from './pipelineManifest.mjs';

const projectRoot = resolve(import.meta.dirname, '..');

function reviewGameKey(entry) {
  return `${entry.game.seriesId}:${entry.game.gameNumber}`;
}

function flexScore(entries) {
  return entries.reduce((score, entry) => {
    const intent = entry.decision.intent;
    const fractional = Object.values(intent.openRoleProbabilities || {}).filter((value) => value > 0 && value < 1).length;
    return score + (intent.flexibleResponsibilities || []).length + fractional;
  }, 0);
}

export function selectAuditDrafts(queue, requested = 5) {
  if (!Number.isSafeInteger(requested) || requested < 3 || requested > 5) throw new RangeError('Audit sample size must be from 3 to 5 drafts');
  const grouped = new Map();
  for (const entry of queue.cases) {
    const key = reviewGameKey(entry);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(entry);
  }
  const games = [...grouped.entries()].map(([key, entries]) => ({
    key,
    entries: entries.sort((a, b) => a.turn.index - b.turn.index),
    flexScore: flexScore(entries),
  })).sort((a, b) => a.entries[0].game.date.localeCompare(b.entries[0].game.date) || a.key.localeCompare(b.key));
  const flexDraft = [...games].sort((a, b) => b.flexScore - a.flexScore)[0];
  const turn20Draft = games.find(({ entries }) => entries.some(({ turn }) => turn.number === 20));
  if (!flexDraft || flexDraft.flexScore === 0) throw new Error('Review bundle has no draft with flexible role/responsibility evidence');
  if (!turn20Draft) throw new Error('Review bundle has no Turn 20 state');

  const selected = new Set([flexDraft.key, turn20Draft.key]);
  const remaining = games.filter(({ key }) => !selected.has(key));
  while (selected.size < Math.min(requested, games.length)) {
    const needed = Math.min(requested, games.length) - selected.size;
    const next = Array.from({ length: needed }, (_, index) => remaining[Math.floor(((index + 0.5) * remaining.length) / needed)])
      .filter(Boolean);
    for (const game of next) selected.add(game.key);
    if (selected.size >= Math.min(requested, games.length) || !remaining.length) break;
    const selectedKeys = selected;
    const remainingIndex = remaining.findIndex(({ key }) => !selectedKeys.has(key));
    if (remainingIndex < 0) break;
    selected.add(remaining[remainingIndex].key);
  }
  return games.filter(({ key }) => selected.has(key));
}

function roleOverlap(actualRoles, intent) {
  const targets = [...new Set([...(intent.roleOptions || []), ...(intent.roleNeeded ? [intent.roleNeeded] : [])])];
  if (!targets.length) return 'not-stated';
  const normalizedActual = actualRoles.map((role) => role.toLowerCase() === 'adc' ? 'bot' : role.toLowerCase());
  return targets.some((role) => normalizedActual.includes(role.toLowerCase() === 'adc' ? 'bot' : role.toLowerCase()))
    ? 'role-proxy-overlap'
    : 'no-role-proxy-overlap';
}

export function auditDraftReviewBundle(queue, answerKey, catalog, uiSources, requested = 5) {
  assert.ok(isDraftReviewQueue(queue), 'Review queue schema is invalid or contains observed actions');
  assert.ok(isDraftReviewAnswerKey(answerKey, queue.bundleId), 'Answer key does not match the queue');
  const selected = selectAuditDrafts(queue, requested);
  const blindReview = selected.flatMap(({ entries }) => entries.map((entry) => {
    assert.ok(entry.decision.candidates.length <= 3, `More than three candidates in ${entry.id}`);
    for (const probability of Object.values(entry.decision.intent.openRoleProbabilities || {})) {
      assert.ok(Number.isFinite(probability) && probability >= 0 && probability <= 1, `Invalid open-role probability in ${entry.id}`);
    }
    const candidates = entry.decision.candidates.map((candidate) => {
      const line = candidate.lookaheadLine || [];
      assert.ok(line.length <= 2, `Lookahead exceeds two plies in ${entry.id}`);
      return {
        rank: candidate.rank,
        champion: candidate.champion,
        roles: candidate.roles,
        evidenceSupport: candidate.confidence,
        evidenceBreakdown: candidate.contributions,
        stability: entry.decision.stability,
        projectedLine: line,
        ...(candidate.banProxies ? { banProxies: candidate.banProxies } : {}),
      };
    });
    if (entry.turn.actionType === 'ban') {
      for (const candidate of candidates) {
        if (candidate.banProxies) {
          assert.equal(candidate.banProxies.coachMotiveObserved, false);
          assert.equal(candidate.banProxies.counterRemovalIdentifiable, false);
        }
      }
    }
    return {
      caseId: entry.id,
      game: entry.game,
      turn: entry.turn,
      preActionBoard: entry.board,
      intent: entry.decision.intent,
      candidates,
      blindStage: true,
    };
  }));

  const answerByCaseId = new Map(answerKey.answers.map((answer) => [answer.caseId, answer.observedAction]));
  const revealedActions = blindReview.map((review) => {
    const observedAction = answerByCaseId.get(review.caseId);
    assert.ok(observedAction, `Missing revealed action for ${review.caseId}`);
    const candidates = review.candidates;
    const championRank = candidates.find(({ champion }) => champion.id === observedAction.champion.id)?.rank;
    const actualChampion = catalog[observedAction.champion.id];
    const roles = actualChampion?.roles || [];
    const styles = actualChampion ? getDraftApproachStyles(actualChampion) : [];
    return {
      caseId: review.caseId,
      observedAction,
      championAgreement: championRank === 1 ? 'exact' : championRank ? 'top3' : 'missing',
      roleAgreementProxy: observedAction.type === 'pick' ? roleOverlap(roles, review.intent) : 'not-applicable-for-ban',
      observedChampionRoleTags: roles,
      observedChampionApproachTags: styles,
      styleAgreement: 'not-inferred-from-historical-action',
      failureClass: championRank ? null : observedAction.type === 'ban' ? 'Unknown: ban motive is unobserved' : 'Unknown: coach rationale is unobserved',
    };
  });
  const selectedByKey = new Map(selected.map((game) => [game.key, game]));
  const flexDraft = [...selectedByKey.values()].sort((a, b) => b.flexScore - a.flexScore)[0];
  const hasTurn20 = [...selectedByKey.values()].some(({ entries }) => entries.some(({ turn }) => turn.number === 20));
  const componentChecks = uiSources ? {
    coachRoleFlexProbabilities: uiSources.coach.includes('draftDecision.openRoleProbabilities') && uiSources.coach.includes('draftDecision.flexibleResponsibilities'),
    coachContrastiveAttributions: uiSources.coach.includes('compareDraftScenarioAttributions') && uiSources.coach.includes('comparisonDeltas.map'),
    coachTwoPlyLine: uiSources.coach.includes('scenario.lookaheadLine.map') && uiSources.coach.includes('TWO-PLY BEAM'),
    coachBanMotiveBoundary: uiSources.coach.includes('Coach-stated motive, counter-removal intent') && uiSources.coach.includes('Ban motive not observed.'),
    pickerCompareAffordance: uiSources.picker.includes('onCompareChampion') && uiSources.picker.includes('Why this champion?'),
  } : null;
  const top3Counts = blindReview.map(({ candidates }) => candidates.length);
  const projectedLines = blindReview.flatMap(({ candidates }) => candidates.map(({ projectedLine }) => projectedLine.length));
  const top3Agreement = revealedActions.filter(({ championAgreement }) => championAgreement !== 'missing').length;
  const pickReveals = revealedActions.filter(({ observedAction }) => observedAction.type === 'pick');
  const banReveals = revealedActions.filter(({ observedAction }) => observedAction.type === 'ban');
  const report = {
    schemaVersion: 1,
    purpose: 'Structural historical audit of recommendation context; not a human quality rating or action-prediction benchmark.',
    sourceQueue: {
      bundleId: queue.bundleId,
      requestedDrafts: queue.sample.requestedDrafts,
      availableDrafts: queue.sample.includedDrafts ?? new Set(queue.cases.map(reviewGameKey)).size,
      selectedDrafts: selectedByKey.size,
    },
    selection: {
      method: 'Deterministic subset requiring a flex-evidence draft and a Turn 20 state, then evenly spaced across the remaining held-out queue.',
      selectedDrafts: selected.map(({ entries }) => entries[0].game),
      flexDraft: flexDraft ? { game: flexDraft.entries[0].game, flexScore: flexDraft.flexScore } : null,
      includesTurn20: hasTurn20,
    },
    structuralMetrics: {
      reviewedTurns: blindReview.length,
      top3Counts,
      turnsWithThreeCandidates: top3Counts.filter((count) => count === 3).length,
      meanCandidates: top3Counts.reduce((sum, count) => sum + count, 0) / (top3Counts.length || 1),
      meanProjectedActionsPerCandidate: projectedLines.reduce((sum, count) => sum + count, 0) / (projectedLines.length || 1),
      twoActionLines: projectedLines.filter((count) => count === 2).length,
      banTurnsWithProxyBreakdown: blindReview.filter(({ turn, candidates }) => turn.actionType === 'ban' && candidates.some(({ banProxies }) => banProxies)).length,
      invalidRoleProbabilities: 0,
      projectedLinesOverTwoActions: 0,
    },
    uiComponentAudit: {
      status: uiSources ? 'inspected' : 'not-applicable',
      method: uiSources
        ? 'Source-contract inspection of the React coach and picker; not a browser screenshot or interactive end-to-end session.'
        : 'Frontend components are absent; UI source-contract inspection was not performed.',
      checks: componentChecks,
      allChecksPass: componentChecks ? Object.values(componentChecks).every(Boolean) : null,
    },
    turnsReviewedBeforeReveal: blindReview,
    revealedActions,
    observedAgreement: {
      exactOrTop3: top3Agreement,
      turns: revealedActions.length,
      picksTop3: pickReveals.filter(({ championAgreement }) => championAgreement !== 'missing').length,
      picks: pickReveals.length,
      bansTop3: banReveals.filter(({ championAgreement }) => championAgreement !== 'missing').length,
      bans: banReveals.length,
      roleIntentProxyOverlap: pickReveals.filter(({ roleAgreementProxy }) => roleAgreementProxy === 'role-proxy-overlap').length,
      picksWithStatedRoleIntent: pickReveals.filter(({ roleAgreementProxy }) => roleAgreementProxy !== 'not-stated').length,
      styleAgreementReported: false,
      caveat: 'Observed role tags and Top-3 champion agreement are diagnostic only. Historical actions do not reveal coach intent; observed action agreement is not a quality verdict.',
    },
    limitations: [
      'No coach or human reviewer assessments are included; recommendations are audited structurally, not rated as reasonable or trustworthy.',
      'Top-3 candidate availability and role overlap do not establish strategic correctness; champion-tag role mapping is only a proxy.',
      'Approach tags describe catalog archetypes, not the professional teams’ intended style.',
      'Ban motives and counter-removal intent remain unobservable; only explicit pool/role regret proxies are included.',
      'UI source-contract checks are unavailable when frontend components are absent and never replace browser rendering or interactive accessibility testing.',
    ],
  };
  assert.equal(report.selection.includesTurn20, true);
  if (uiSources) assert.equal(report.uiComponentAudit.allChecksPass, true, 'A required coach/picker UI contract is missing');
  return report;
}

async function main() {
  const { values } = parseArgs({ options: {
    'queue-path': { type: 'string' },
    'key-path': { type: 'string' },
    'catalog-path': { type: 'string' },
    out: { type: 'string' },
    'sample-size': { type: 'string', default: '5' },
  } });
  const queuePath = resolve(values['queue-path'] || join(projectRoot, '.draft-lab', 'recommendation_review_audit', 'recommendation_review_queue.json'));
  const keyPath = resolve(values['key-path'] || join(projectRoot, '.draft-lab', 'recommendation_review_audit', 'recommendation_review_key.json'));
  const catalogPath = resolve(values['catalog-path'] || join(projectRoot, 'public', 'data', 'champions.json'));
  const outputPath = resolve(values.out || join(projectRoot, '.draft-lab', 'recommendation_review_audit', 'historical_draft_ui_audit.json'));
  const sampleSize = Number(values['sample-size']);
  const [queue, answerKey, catalog] = await Promise.all([
    readFile(queuePath, 'utf8').then(JSON.parse),
    readFile(keyPath, 'utf8').then(JSON.parse),
    readFile(catalogPath, 'utf8').then(JSON.parse),
  ]);
  const report = auditDraftReviewBundle(queue, answerKey, catalog, null, sampleSize);
  report.persistence = { queuePath, answerKeyPath: keyPath, outputPath, baselineArtifactsOverwritten: false };
  registerPipelineManifest({
    pipeline: 'draft-recommendation-audit',
    inputs: [
      { name: 'Blind review queue', path: queuePath },
      { name: 'Separate observed-action key', path: keyPath },
      { name: 'Champion catalog', path: catalogPath },
    ],
    outputs: [{ name: 'Structural historical audit', path: outputPath }],
    sources: [resolve(import.meta.filename), resolve(projectRoot, 'scripts', 'draftReviewBundle.mjs')],
  });
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath, selectedDrafts: report.selection.selectedDrafts, structuralMetrics: report.structuralMetrics, observedAgreement: report.observedAgreement, uiComponentAudit: report.uiComponentAudit }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) await main();