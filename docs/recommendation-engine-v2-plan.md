# Recommendation Engine V2: Status and Remaining Plan

**Status checked:** 2026-12-17. This document distinguishes the implemented decision-support path from additional evaluation and research; it does not authorize a new scoring model or claim model calibration.

See the [evidence-gated product roadmap](roadmap.md) for phase gates and the [live data-flow guide](how-draft-advice-uses-data.md) for current inputs and limits.

## Objective

Keep the live heuristic decision explainable while preserving the existing ranking equation, evaluation targets, and `.draft-lab/` artifact schemas. The typed decision and explanation surface described below is already present; remaining work is to evaluate it responsibly, not to duplicate it or imply it predicts wins.

## Implementation status

| Area | Status | Current boundary |
| --- | --- | --- |
| Typed decision and intent | Implemented in `src/services/DraftDecisionEngine.ts` | `buildDraftDecision()` derives role/style intent, open responsibilities, diverse candidates, evidence, confidence metadata, and stability from the planner output. |
| Evidence contributions | Implemented in planner and Coach surface | Contributions expose heuristic score points. Descriptive support and sample counts are not calibrated confidence or probabilities; do not imply an evidence ledger proves strategic value. |
| Recommendation stability | Implemented in `DraftDecisionEngine` | The lead candidate is removed from legal availability and candidates are reranked. This is a point-in-time sensitivity diagnostic, not recommendation confidence, draft quality, or win probability. |
| Coach presentation | Implemented in the existing Draft Room Coach surface | The live UI presents decision intent, candidates, evidence, and stability; it is not a separate Draft Review workspace. |
| Error taxonomy and intent profiles | Offline evaluation/research | Reports describe agreement with observed professional actions and their defined comparability categories. They do not measure live-engine errors, coach intent, or strategic correctness. Review artifacts remain a separate human-review workflow. |
| Scouting and recommendation inputs | Existing behavior; do not broaden implicitly | The planner consumes the histories/evidence documented in [how draft advice uses data](how-draft-advice-uses-data.md). This plan does not make the entire planner scouting-independent or authorize new scouting-derived score inputs; any such change needs its own evidence and evaluation decision. |

## Remaining work

- Preserve the current ranking equation and public call/worker compatibility. Do not rebuild fields or diagnostics that already exist in `DraftDecisionEngine` and the Coach surface.
- Continue validating contribution-to-score parity, legal alternatives, and stability behavior with targeted tests when implementation work is separately authorized.
- Keep walk-forward evaluation targets and denominators explicit. Compare reports only when source archive, cohort, dates, candidate catalog, configuration, and input artifacts match; retain provenance for each snapshot.
- Use human review for defensibility, explanation usefulness, and failure examples. Keep the observed-action answer key separate until ratings are committed, and do not infer coach motives from actions or scores.
- Treat any addition of new evidence sources, opponent response, outcome models, or score terms as a new, independently gated change under the [roadmap](roadmap.md).

## Validation strategy

- For future code changes, test role/style intent selection, contribution-to-score parity, stability under changed alternatives, and error-taxonomy comparability/denominators as relevant to the change.
- Run targeted tests and the required project checks for implementation changes; documentation-only edits do not require application builds or archive pipelines.
- Do not run GRID archive pipelines as an incidental implementation test. Archive evaluation remains an explicit operator workflow; private reports and data artifacts are inputs only unless a run is explicitly requested.
- Confirm evaluation fields/cutoffs retain their target definitions and review changes for accidental edits to generated or licensed data.

## Rollback boundary

The decision builder and Coach explanation are established live behavior. Any future change should remain additive and preserve planner compatibility; existing artifacts are not deleted or rewritten by tests. A documentation update does not change application behavior.