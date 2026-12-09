import { normalizeDraftRole } from '../src/core/draftCore.ts';

const TOP_K = [1, 3, 5];

const normalizeRole = (role) => normalizeDraftRole(String(role)) || (() => {
  const value = String(role).toLowerCase();
  return `${value[0]?.toUpperCase() || ''}${value.slice(1)}`;
})();

function emptyIntentMetrics() {
  return { actions: 0, top1Equivalent: 0, top3Equivalent: 0, top5Equivalent: 0 };
}

function recordIntentMetric(collection, key, ranking, matches) {
  const metric = collection[key] ??= emptyIntentMetrics();
  metric.actions += 1;
  for (const topK of TOP_K) {
    metric[`top${topK}Equivalent`] += Number(ranking.slice(0, topK).some(matches));
  }
}

function summarizeIntentMetric(metric) {
  return {
    ...metric,
    top1Rate: metric.actions ? metric.top1Equivalent / metric.actions : null,
    top3Rate: metric.actions ? metric.top3Equivalent / metric.actions : null,
    top5Rate: metric.actions ? metric.top5Equivalent / metric.actions : null,
  };
}

export function createIntentProfileAccumulator() {
  return { roles: {}, styles: {}, roleStyles: {} };
}

export function recordIntentProfiles(profiles, { actualRoles, actualStyles, ranking, catalog }) {
  const roles = [...new Set(actualRoles.map(normalizeRole))];
  const styles = [...new Set(actualStyles)];
  for (const role of roles) {
    recordIntentMetric(profiles.roles, role, ranking, (champion) =>
      (catalog[champion]?.roles || []).map(normalizeRole).includes(role));
  }
  for (const style of styles) {
    recordIntentMetric(profiles.styles, style, ranking, (champion) =>
      (catalog[champion]?.styles || []).includes(style));
  }
  for (const role of roles) for (const style of styles) {
    const key = `${role} · ${style}`;
    recordIntentMetric(profiles.roleStyles, key, ranking, (champion) =>
      (catalog[champion]?.roles || []).map(normalizeRole).includes(role)
      && (catalog[champion]?.styles || []).includes(style));
  }
}

export function summarizeIntentProfiles(profiles) {
  const sortAndSummarize = (items) => Object.fromEntries(Object.entries(items)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => [key, summarizeIntentMetric(value)]));
  return {
    version: 1,
    target: 'Held-out semantic agreement with observed professional picks; these categories describe observed-action equivalence, not strategic intent or draft quality.',
    definitions: {
      role: 'A recommendation is role-equivalent when its catalog role tags intersect a possible open role under a flex-compatible assignment; miss records separately expose definitely open and flex-dependent matches.',
      style: 'A recommendation is style-equivalent when it shares a curated approach-style tag with the observed pick.',
      roleStyle: 'A recommendation is equivalent only when it matches both an open role and a curated style tag.',
      rates: 'Top-k rates use action-intent pairs as denominators. A multi-role or multi-style pick may contribute to more than one profile.',
    },
    roles: sortAndSummarize(profiles.roles),
    styles: sortAndSummarize(profiles.styles),
    roleStyles: sortAndSummarize(profiles.roleStyles),
  };
}

export function createBanIntentAccumulator() {
  return { actions: 0, comfortDenialSupport: 0, metaDenialSupport: 0, patchPrioritySupport: 0, roleEligibilityProxySupport: 0, fearlessConstraintContext: 0 };
}

export function recordBanIntentEvidence(accumulator, { features, fearlessLockedCount = 0 }) {
  accumulator.actions += 1;
  accumulator.comfortDenialSupport += Number((features['player-champion-frequency'] || 0) > 0);
  accumulator.metaDenialSupport += Number((features['league-pick-frequency'] || 0) > 0);
  accumulator.patchPrioritySupport += Number((features['patch-pick-frequency'] || 0) > 0);
  accumulator.roleEligibilityProxySupport += Number((features['role-eligibility'] || 0) > 0);
  accumulator.fearlessConstraintContext += Number(fearlessLockedCount > 0);
}

export function summarizeBanIntentEvidence(accumulator) {
  const rate = (count) => accumulator.actions ? count / accumulator.actions : null;
  return {
    version: 1,
    target: 'Prior-history evidence and draft constraints associated with held-out observed bans; the archive has no coach-stated ban motives, so these are overlapping support flags, not inferred reasons.',
    denominator: 'All held-out observed ban actions. Support flags can overlap and are not mutually exclusive.',
    actions: accumulator.actions,
    intentScope: {
      coachStatedMotiveObserved: false,
      counterRemovalIdentifiable: false,
      roleEvidenceIsProxy: true,
      compositionOutcomeEvidenceUsed: false,
      liveBanUsesOutcomeProfiles: false,
      observableEvidence: ['opponent-player-pool', 'league-ban-history', 'patch-ban-history', 'role-eligibility-proxy', 'Fearless-context'],
      note: 'Observable historical support does not identify a coach-stated rationale or prove that a ban removes a counter.',
    },
    categories: {
      comfortDenial: {
        definition: 'The banned champion had prior recorded picks among the opposing roster players available to the policy at that draft date.',
        supportActions: accumulator.comfortDenialSupport,
        supportRate: rate(accumulator.comfortDenialSupport),
      },
      metaDenial: {
        definition: 'The banned champion had prior league-wide ban history available to the action policy at that draft date; this is a broad ban-frequency proxy, not proof it was considered a meta threat.',
        supportActions: accumulator.metaDenialSupport,
        supportRate: rate(accumulator.metaDenialSupport),
      },
      patchPriority: {
        definition: 'The banned champion had prior same-patch ban history available to the action policy at that draft date.',
        supportActions: accumulator.patchPrioritySupport,
        supportRate: rate(accumulator.patchPrioritySupport),
      },
      roleEligibilityProxy: {
        definition: 'The candidate had an open-role eligibility feature for the opponent at that turn; this is a role-tag proxy, not a resolved assignment or ban motive.',
        supportActions: accumulator.roleEligibilityProxySupport,
        supportRate: rate(accumulator.roleEligibilityProxySupport),
        intentInferred: false,
      },
      counterRemoval: {
        identifiable: false,
        supportActions: null,
        definition: 'No explicit counter/ban-intent labels or validated champion matchup-denial signal are available; this category cannot be measured from these data.',
      },
      fearlessConstraint: {
        definition: 'Context only: the draft pool was constrained by picks locked from earlier games in a verified Fearless series; this does not establish that the constraint caused the ban.',
        contextActions: accumulator.fearlessConstraintContext,
        contextRate: rate(accumulator.fearlessConstraintContext),
      },
    },
    limitations: [
      'Comfort, league-wide ban frequency, and patch ban frequency are computed from strictly prior, walk-forward history and can coexist for the same ban.',
      'A support flag is not proof of coach intent; reasons may be strategic, matchup-specific, or absent from the archived data.',
    ],
  };
}

function classifyMiss(miss) {
  if (miss.actionType !== 'pick') return 'ban-target-difference';
  if (!miss.roleComparable && !miss.styleComparable) return 'role-and-style-not-comparable';
  if (!miss.roleComparable) return 'role-not-comparable';
  if (!miss.styleComparable) return 'style-not-comparable';
  if (miss.roleEquivalentTop1 && miss.styleEquivalentTop1) return 'same-role-and-style';
  if (miss.roleEquivalentTop1) return 'same-role-different-style';
  if (miss.styleEquivalentTop1) return 'different-role-same-style';
  return 'different-role-and-style';
}

const CATEGORY_DEFINITIONS = {
  'same-role-and-style': 'Top-1 champion differs from the observed pick but matches both a comparable open role and curated style.',
  'same-role-different-style': 'Top-1 champion matches a comparable open role but not a curated style.',
  'different-role-same-style': 'Top-1 champion matches a curated style but not a comparable open role.',
  'different-role-and-style': 'Top-1 champion matches neither comparable role nor style.',
  'role-not-comparable': 'Role equivalence could not be assessed because either side lacks an eligible role tag.',
  'style-not-comparable': 'Style equivalence could not be assessed because either side lacks a curated style tag.',
  'role-and-style-not-comparable': 'Neither role nor style equivalence could be assessed from available tags.',
  'ban-target-difference': 'Top-1 ban target differs from the observed professional ban; role/style taxonomy does not apply.',
};

function summarizeMissGroup(misses) {
  const ranks = misses.map(({ actual }) => actual?.rank).filter(Number.isFinite);
  return {
    misses: misses.length,
    meanActualRank: ranks.length ? ranks.reduce((sum, rank) => sum + rank, 0) / ranks.length : null,
  };
}

function summarizeMissDimension(misses, property) {
  const groups = Map.groupBy(misses, (miss) => miss[property] || 'unknown');
  return Object.fromEntries([...groups.entries()].sort(([left], [right]) => left.localeCompare(right))
    .map(([key, rows]) => [key, summarizeMissGroup(rows)]));
}

export function buildErrorTaxonomy(misses) {
  const categorized = misses.map((miss) => ({ miss, category: classifyMiss(miss) }));
  const categories = Object.fromEntries(Object.entries(CATEGORY_DEFINITIONS).map(([id, definition]) => {
    const rows = categorized.filter(({ category }) => category === id).map(({ miss }) => miss);
    return [id, {
      definition,
      ...summarizeMissGroup(rows),
      missShare: misses.length ? rows.length / misses.length : null,
    }];
  }));
  const byActionType = {};
  for (const actionType of ['pick', 'ban']) {
    const rows = categorized.filter(({ miss }) => miss.actionType === actionType);
    byActionType[actionType] = Object.fromEntries(Object.keys(CATEGORY_DEFINITIONS)
      .filter((id) => rows.some(({ category }) => category === id))
      .map((id) => [id, rows.filter(({ category }) => category === id).length]));
  }

  return {
    version: 1,
    target: 'Top-1 misses in the historical draft-action policy evaluated against observed professional actions; disagreement is not proof of a strategic mistake or a live-coach error.',
    denominator: 'Shares are among recorded top-1 misses only. Intent categories are counted only when both sides have comparable tags.',
    totalMisses: misses.length,
    categories,
    byActionType,
    byRegion: summarizeMissDimension(misses, 'region'),
    byPatch: summarizeMissDimension(misses, 'patch'),
    byPosition: summarizeMissDimension(misses, 'position'),
  };
}

export function buildBanErrorTaxonomy(misses) {
  const banMisses = misses.filter((miss) => miss.actionType === 'ban');
  const supported = (miss, key) => Boolean(miss.banEvidence?.[key]);
  const summarize = (rows, definition) => ({
    supportMisses: rows.length,
    missShare: banMisses.length ? rows.length / banMisses.length : null,
    definition,
    intentInferred: false,
  });
  const comfort = banMisses.filter((miss) => supported(miss, 'comfortBan'));
  const meta = banMisses.filter((miss) => supported(miss, 'leagueBanHistory') || supported(miss, 'patchBanHistory'));
  const counterRemoval = {
    identifiable: false,
    supportMisses: null,
    missShare: null,
    definition: 'No coach-stated ban motive or validated counter-removal label is available in the archive.',
    intentInferred: false,
  };
  const fearless = banMisses.filter((miss) => supported(miss, 'fearlessContext'));
  const pocketPick = banMisses.filter((miss) => supported(miss, 'pocketPick'));
  const roleProxy = banMisses.filter((miss) => supported(miss, 'roleEligibilityProxy'));
  const unknown = banMisses.filter((miss) => ![
    supported(miss, 'comfortBan'),
    supported(miss, 'leagueBanHistory'),
    supported(miss, 'patchBanHistory'),
    supported(miss, 'pocketPick'),
  ].some(Boolean));

  return {
    version: 1,
    target: 'Top-1 misses from the historical draft-action policy on held-out professional bans; this is not a taxonomy of live-coach errors or actual coach intent.',
    denominator: 'All held-out historical-policy top-1 ban misses. Evidence categories overlap; unknown means no measured player-frequency, league/patch ban-history, or player-specialty support was present.',
    top1BanMisses: banMisses.length,
    intentScope: {
      coachStatedMotiveObserved: false,
      counterRemovalIdentifiable: false,
      roleEvidenceIsProxy: true,
      compositionOutcomeEvidenceUsed: false,
      liveBanUsesOutcomeProfiles: false,
      observableEvidence: ['opponent-player-pool', 'league-ban-history', 'patch-ban-history', 'player-specialty', 'role-eligibility-proxy', 'Fearless-context'],
      note: 'Signals are walk-forward support proxies associated with historical bans, not labels for live recommendations or coach intent.',
    },
    categories: {
      comfortBan: summarize(comfort, 'The banned champion had prior recorded picks among an opposing roster player’s history.'),
      metaBan: {
        ...summarize(meta, 'The champion had prior league-wide or same-patch ban history available at the draft date; this is a frequency proxy, not proof it was considered a meta threat.'),
        leagueHistoryMisses: banMisses.filter((miss) => supported(miss, 'leagueBanHistory')).length,
        patchHistoryMisses: banMisses.filter((miss) => supported(miss, 'patchBanHistory')).length,
      },
      counterRemoval,
      fearlessDenial: {
        ...summarize(fearless, 'The ban occurred while prior-game Fearless picks constrained the series pool; this is context only and does not establish a denial motive.'),
        contextOnly: true,
      },
      pocketPickDenial: summarize(pocketPick, 'The banned champion had positive prior player-win-specialty evidence for an opposing roster player; this is a specialty proxy, not proof of a pocket pick or denial motive.'),
      roleEligibilityProxy: summarize(roleProxy, 'The candidate had an open-role eligibility feature for the opponent at that turn; this is a role-tag proxy, not a resolved assignment or ban motive.'),
      unknown: summarize(unknown, 'No measured comfort, league/patch ban-history, or player-specialty support was present; the actual motive remains unknown.'),
    },
    limitations: [
      'All history features are computed with the existing walk-forward cutoff; same-day and future actions are not used.',
      'Support flags overlap and are not mutually exclusive; a supported signal does not establish why a professional selected a ban.',
      'Fearless locks are reported as draft context only, because the number of earlier locks does not identify a ban target or motive.',
      'Counter removal cannot be measured from the available labels and features.',
    ],
  };
}

export function buildBanValidationReport(calibration, featureImportance, banIntentAnalysis) {
  if (!calibration?.calibration?.byActionType?.pick || !calibration?.calibration?.byActionType?.ban) {
    throw new Error('Live heuristic calibration must include pick and ban action-type metrics');
  }
  if (!featureImportance?.byActionType?.pick || !featureImportance?.byActionType?.ban) {
    throw new Error('Feature importance must include action-isolated pick and ban ablations');
  }
  if (!banIntentAnalysis) throw new Error('Ban intent evidence analysis is required');
  for (const actionType of ['pick', 'ban']) {
    const calibrationActions = calibration.calibration.byActionType[actionType].raw.actions;
    if (featureImportance.byActionType[actionType].heldOutActions !== calibrationActions) {
      throw new Error(`Held-out ${actionType} action counts do not match across validation inputs`);
    }
  }
  if (banIntentAnalysis.actions !== calibration.calibration.byActionType.ban.raw.actions) {
    throw new Error('Held-out ban intent denominator does not match live heuristic calibration');
  }

  const actionSummary = (type) => {
    const raw = calibration.calibration.byActionType[type].raw;
    const calibrated = calibration.calibration.byActionType[type].calibrated;
    return {
      actions: raw.actions,
      rawTop3Agreement: raw.top3Agreement,
      calibratedTop3Agreement: calibrated.top3Agreement,
    };
  };
  const calibrationSummary = (type) => calibration.calibration.byActionType[type];

  return {
    version: 1,
    target: 'Action-specific held-out evidence for the live draft heuristic, alongside explicitly separate historical-policy feature ablations; observed professional action agreement is not strategic quality.',
    walkForward: calibration.walkForward,
    pickTop3: actionSummary('pick'),
    banTop3: actionSummary('ban'),
    pickCalibration: calibrationSummary('pick'),
    banCalibration: calibrationSummary('ban'),
    pickFeatureImportance: featureImportance.byActionType.pick,
    banFeatureImportance: featureImportance.byActionType.ban,
    featureImportanceScope: 'Historical action policy; separate from the live coaching heuristic scored by pickTop3, banTop3, pickCalibration, and banCalibration.',
    featureImportanceTarget: featureImportance.target,
    featureImportanceMethod: featureImportance.method,
    banIntentAnalysis,
    banIntentScope: {
      coachStatedMotiveObserved: false,
      counterRemovalIdentifiable: false,
      roleEvidenceIsProxy: true,
      compositionOutcomeEvidenceUsed: false,
      liveBanUsesOutcomeProfiles: false,
      observableEvidence: ['opponent-player-pool', 'league-ban-history', 'patch-ban-history', 'player-specialty', 'role-eligibility-proxy', 'Fearless-context'],
      note: 'The archive supports observable-history proxies only; these fields do not claim strategic or coach-stated intent.',
    },
    limitations: [
      'Top-3 agreement and calibration are from the live coaching heuristic; feature ablations are from the separate historical action policy and must not be interpreted as live-heuristic feature importance.',
      'Calibration describes a conditional distribution over legal champions, not confidence that a recommendation or ban is strategically correct.',
      'Ban intent labels are unavailable in the archive; support flags describe observable prior evidence or constraints and do not establish why a coach selected a ban.',
    ],
  };
}