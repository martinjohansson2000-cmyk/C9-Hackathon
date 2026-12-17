# Evidence-Gated Product & Engineering Roadmap

**Status:** Decision guide for future work, not a commitment that planned models or surfaces exist.
**Baseline inspected:** 2026-12-17.

This roadmap sequences the broader draft-assistance direction from reliable evidence contracts to coach-facing tools. A phase advances only when its prerequisites are met and its validation plan is declared before results are examined. Missing observed data remains unavailable; where a surface explicitly offers a forecast, it must be visibly labeled as projected, remain separate from observed values, disclose its evidence limits, and never imply coach intent.

## Product status today

### Shipped in the live application

- The mounted workspaces are the Draft Room and Match Data Hub (`src/App.tsx`). There is no separate mounted Draft Review workspace.
- The live recommendation path uses `DraftScenarioPlanner` and `DraftDecisionEngine`. It ranks legal draft actions with heuristic scores and exposes decision intent, evidence, alternatives, and a stability diagnostic. Score points and stability are not probabilities, draft quality, or evidence that a professional action was correct. See [how draft advice uses data](how-draft-advice-uses-data.md) and [draft core architecture](draft-core-architecture.md).
- Scouting and analytical views use available, indexed historical records. Coverage varies by source and cohort; a surfaced count or rate must retain its denominator, time/patch scope, and evidence limitations.
- Patch Overview includes a separately labeled sparse-patch champion-presence projection with pick/ban decomposition and expandable evidence. It does not alter measured patch statistics or live draft scores; its confidence tier and `±pp` planning band are not calibrated probabilities. The current archive backtest has no feed-supported forecasts, so patch-signal uplift is not yet validated. See the [patch forecast and evaluation guide](patch-presence-forecast.md).

### Offline research and evaluation

- Draft-lab pipelines and walk-forward reports support offline analysis. The Draft Review queue generator and service support bundle creation, schema validation, and report assembly; a reviewer client for collecting annotations is not included. The queue and answer key are private research artifacts, not a mounted product review workflow. See [the draft lab guide](../scripts/draftLab.md) and [research surface audit](research-surface-audit.md).
- `npm run data:backtest-patch-meta` evaluates patch-presence forecasts against last-patch, rolling, and backtest-only Dirichlet-multinomial baselines. It reports transition eligibility/rejection diagnostics and rank, error, and threshold-calibration metrics. The current recorded run scores 37 modern transitions, but the signal model falls back on every forecast because the played patches have no matching feed entries; do not describe it as a validated patch-impact model.
- Existing reports evaluate different targets (for example, observed-action agreement versus live-heuristic calibration) and were generated from particular artifact/run contexts. They are historical evidence, not interchangeable “current model” metrics. Consult the [architecture baseline](architecture-baseline.md) and [research audit](research-surface-audit.md) for provenance; compare numbers only when the target, inputs, cohort, and run setup match.

### Not established as product capability

- A calibrated map/series win-probability model, a calibrated draft-state win-probability model, opponent response probabilities, causal synergy/counter effects, coach intent, and a complete coach-facing opponent dossier or Fearless pool-exhaustion forecast are not established by the current live path.
- Some pairwise and draft-context evidence already exists as heuristic or descriptive signals. Their existence does not establish causal value, calibration, complete coverage, or usefulness for a recommendation objective.
- Graph models, attention networks, and transformers are optional research directions only; they are not prerequisites for a useful product or a required architecture.

## Cross-phase decision rules

1. Name the target before analysis: observed action, human judgment, map outcome, or another explicit outcome. Do not use one target as a proxy for another without validation.
2. Freeze the eligible cohort, feature availability, exclusions, baselines, metrics, uncertainty method, and pass/stop thresholds before evaluating a phase. Use leakage-safe chronological or walk-forward splits, with series/game grouping appropriate to the target.
3. Keep every claim traceable to source, denominator, date/patch range, and artifact/run. Report missingness and coverage alongside results; do not infer missing player, role, item, opponent, or outcome values.
4. A phase advances only if its predeclared gate passes on held-out evidence and its data, legal-state, and privacy boundaries hold. A promising in-sample result, action agreement, or descriptive association alone is not sufficient.
5. Active draft and Fearless series state may constrain the live draft and inform the coach in that live context. It must not be fed back into scouting, Match Data Hub records, archive analytics, training, or evaluation datasets.
6. Keep licensed/private GRID source data and derived artifacts within approved storage and distribution boundaries. Review licensing before exposing or publishing any derived data.

## Phases

### Phase 1 — Provenance and coverage contracts

**Intended outcome:** Every analytical feature and displayed statistic has a documented source, scope, denominator, freshness, eligibility rule, and unavailable state. This is a data contract, not a new model.

**Prerequisites:** Inventory current loaders, generated indexes, source artifacts, licensing constraints, and existing exclusions. Agree on canonical game/series identity and patch/cohort semantics before comparing sources.

**Validation evidence:** Contract tests and a reproducible coverage report show eligible and excluded counts by source/cohort, missingness for each feature family, duplicate handling, patch/date bounds, and provenance from source rows to derived output. Verify that `tier2_plus`, invalid/future or patchless rows, and inexact-order records are excluded wherever the consuming feature requires those constraints; do not use inexact order for turn/Fearless-slot claims. Inventory observations remain explicitly partial when they are partial.

**Advance when:** Independent checks reproduce the cohort and coverage totals, missing data stays unavailable rather than fabricated, and every candidate feature has traceable provenance and a license-safe handling path.

**Stop or defer when:** Identity joins, dates/patches, cohort labels, denominators, or redistribution rights cannot be established. Keep the affected feature unavailable; do not bridge a gap with an undocumented proxy.

### Phase 2 — Human review and evaluation separation

**Intended outcome:** Establish a reproducible, reviewer-led assessment of recommendation usefulness and explanation quality, separate from historical action-agreement scoring. The existing queue/service is offline; a mounted review surface is a separate product decision.

**Prerequisites:** Phase 1 contracts; a frozen review rubric; defined sampling and reviewer instructions; versioned queue, separate observed-action key, and a privacy/licensing review. Reviewers must not be asked to treat the observed professional action as ground truth for strategic correctness.

**Validation evidence:** A held-out review report records invited/completed cases, reviewer coverage, missing responses, per-rubric distributions, reviewer agreement where multiple ratings exist, and qualitative failure examples with denominators. Preserve blinded review ordering/key separation until ratings are committed. Report action agreement separately and label it only as agreement with recorded actions.

**Advance when:** Reviewers can consistently apply the rubric to the evidence shown, the queue/key workflow is reproducible, and findings can be summarized without substituting model scores or observed actions for reviewer judgment. Predeclare acceptable coverage and agreement criteria for each study.

**Stop or defer when:** Reviewers cannot assess a case from the supplied evidence, the rubric conflates recommendation quality with action agreement, samples are too narrow to support the intended claim, or private artifacts cannot be handled safely. Revise the protocol or collect more evidence before productizing review.

### Phase 3 — Calibrated baseline and transparent draft-state evidence

**Intended outcome:** Evaluate a clearly defined outcome baseline and the incremental value of transparent draft-state evidence. A live win-probability label is not part of this phase unless the relevant model independently passes its calibration gate.

**Prerequisites:** Phases 1–2; a sufficiently covered, consistently labeled outcome target; timestamped inputs and leakage-safe series-aware splits; predeclared baseline comparators and evaluation metrics. Separate pre-draft team/side/first-pick context from information revealed during the draft.

**Validation evidence:** Walk-forward held-out log loss and Brier score against simple, target-matched baselines; reliability plots/tables with denominators and uncertainty; calibration and discrimination slices by patch, side, stage, and coverage; plus ablations for each draft-state feature family. Human review evaluates explanation legibility separately. Any probability claim must be calibrated for the exact target and evaluation population.

**Advance when:** The model improves on its declared comparator on held-out data under the predeclared uncertainty rule, calibration meets the predeclared tolerance across supported slices, and feature contributions remain traceable and available at decision time. If these conditions fail, retain heuristic points or a non-probabilistic evidence display.

**Stop or defer when:** Outcomes or decision-time inputs are incomplete, a split leaks later games/series information, a baseline is not beaten, calibration is unstable across relevant cohorts, or evaluation is being inferred from action agreement. Do not present an uncalibrated score as win probability.

### Phase 4 — Empirically supported pairwise and composition signals

**Intended outcome:** Determine whether selected pairwise, matchup, and composition features add reliable out-of-sample information beyond the Phase 3 baseline—not to claim that observational associations are causal.

**Prerequisites:** Phase 1 feature coverage and reliable role/team/champion joins; adequate repeated observations for the proposed pair/cohort; Phase 3 baseline and evaluation protocol. Distinguish observed roles from catalog eligibility or retrospective role proxies.

**Validation evidence:** Report raw and effective sample sizes, shrinkage/prior specification, uncertainty intervals, patch/team/player/side coverage, and predeclared minimum support. Use chronological held-out incremental ablations against the same baseline, with series-level uncertainty and correction or explicit caveats for multiple comparisons. Check sensitivity to role ambiguity and cohort changes.

**Advance when:** A feature family shows stable, material held-out improvement under its declared metric and uncertainty gate, survives key sensitivity checks, and can be explained with the underlying observations and limitations. Add only the validated feature to the relevant surface; do not promote the entire feature family by association.

**Stop or defer when:** Effective samples are sparse, role or pair attribution is ambiguous, improvements disappear after shrinkage or held-out evaluation, or effects are confounded by team strength, patch, side, player, or selection. Keep the signal descriptive/research-only or unavailable.

### Phase 5 — Separate opponent-response model and recommendation utility

**Intended outcome:** If supported by data, estimate an opponent's legal pick/ban response distribution separately from our action ranking, then evaluate the utility of recommendations under response uncertainty. Do not assume the opponent responds optimally or exactly as the model predicts.

**Prerequisites:** Phase 1 coverage of ordered actions and team identity; adequate, time-valid opponent histories; Phase 3 calibrated outcome target if utility is expressed as expected win probability; validated Phase 4 features only where relevant. Legal draft order and Fearless constraints must be applied at every simulated turn.

**Validation evidence:** Walk-forward response-model log loss/Brier score and calibration against a declared frequency/league baseline, with coverage and slices by turn, side, patch, and team. Test legal-action support and distribution shift. Evaluate decision utility separately with held-out scenarios, uncertainty over responses, and a transparent risk term; compare against current heuristics and simpler policies. Keep response prediction, outcome prediction, and human preference as separate metrics.

**Advance when:** The response model is calibrated and beats its baseline on the predeclared supported population, simulated actions obey all draft constraints, and utility results are robust to response uncertainty and outperform simpler policies under the declared evaluation. Use win-probability language only if the underlying outcome model has independently passed Phase 3.

**Stop or defer when:** Team histories are too sparse, response probabilities are miscalibrated or unstable, simulation relies on illegal/unobserved actions, utility depends on an unvalidated win-probability estimate, or the complex model does not improve on a simpler policy. Keep response information descriptive and recommendations heuristic.

### Phase 6 — Coach-facing dossier, Fearless pool map, and draft tree

**Intended outcome:** Present a concise, evidence-linked pre-draft brief and optional branching plan that answers coach questions without overstating opponent intent, player comfort, macro tendencies, or future-game certainty.

**Prerequisites:** Phases 1–2 for evidence and human usability; Phase 4 for any pair/composition claims; Phase 5 for probabilistic response branches. A pool map additionally needs reliable player-to-pick attribution, declared tournament Fearless rules, and explicit series context. Keep active series state as live context only, separate from persistent scouting and analytics.

**Validation evidence:** Human usability sessions measure task completion, time-to-find evidence, comprehension of uncertainty, and reviewer-noted errors. Audit every brief item back to source games and denominators; test missing/low-sample states, rule legality, prior-pick locks, and branch uncertainty. Evaluate dossier, pool map, and draft-tree components separately so failure in one does not imply success in another.

**Advance when:** Coaches can complete predeclared tasks, evidence links and sample caveats are understood, supported claims reproduce from source data, and all live draft branches remain legal. Release only the components that pass their own gates.

**Stop or defer when:** Player identity/role data or tournament rules are not reliable, users interpret proxies as intent or certainty, branches conceal uncertainty, or active series state leaks into data products. Provide a narrower evidence brief or keep the feature in research.

## Research options, not roadmap requirements

Graph, attention, and transformer approaches may be tested only after a transparent baseline and pairwise evidence have met their gates. Any such experiment must use the same leakage-safe splits, matched comparators, data contracts, and independent target metrics; added complexity must demonstrate held-out value and operational benefit. It does not create a requirement to rebuild the feature store or deploy a black-box recommender.

## Related references

- [Product direction and invariants](END_STATE.md)
- [Recommendation Engine V2 plan and current implementation boundary](recommendation-engine-v2-plan.md)
- [How live draft advice uses data](how-draft-advice-uses-data.md)
- [Research surface and evidence audit](research-surface-audit.md)
- [Architecture and research baseline](architecture-baseline.md)
- [Draft core architecture](draft-core-architecture.md)