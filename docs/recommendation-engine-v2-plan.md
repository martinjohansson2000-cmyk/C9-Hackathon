# Recommendation Engine V2 Migration Plan

## Objective

Promote the live champion-ranked lines into an explainable draft decision while preserving the current ranking equation, the established walk-forward evaluation, and all existing `.draft-lab/` artifacts and schemas. Existing recommendations remain callable through `planDraftScenarios`; new fields and diagnostics are additive.

## Proposed changes and safety rationale

1. **Typed decision and intent object** — extract the current role/style/open-role interpretation from `DraftCoach` into a reusable `DraftDecision` builder. Keep the existing scenario array as the worker and UI compatibility surface; derive the decision from that array and the same catalog tags, so ranking and worker behavior do not change.
2. **Evidence contribution ledger** — expose the exact weighted score terms already used by the planner. Pick contributions must sum to the current pick score, and ban contributions must sum to the current ban score. Keep descriptive evidence such as player comfort or specialty separate whenever it is not part of the score; never label it a scoring contribution or probability.
3. **Recommendation stability report** — in the existing point-in-time heuristic replay, remove the lead candidate from legal availability, rerun the production ranker with the same historical inputs, and compare the next two alternatives with the original next two using Jaccard overlap. Report sensitivity by action type and draft phase; do not change calibration fitting, fold boundaries, or agreement metrics.
4. **Error taxonomy and intent profiles** — extend the existing historical action evaluation to retain role/style comparability support and aggregate its already-computed held-out misses into taxonomy categories and role/style intent profiles. Label the target as agreement with observed professional actions; do not describe these as errors of the live coaching engine or strategic mistakes.
5. **Coach UI** — present the typed decision intent, its legal alternatives, score-point contributions, evidence support, and stability summary in the existing live-draft surface. Keep sample confidence qualitative and explain that heuristic score points and stability are not probabilities.
6. **Scouting boundary** — preserve scouting as a separate read-only analysis path; do not feed team tendencies, pair preferences, regional patterns, or scouting outputs into recommendation scores as part of this migration.

## Validation strategy

- Add unit tests for role/style intent selection, contribution-to-score parity, stability behavior for unchanged/changed alternative sets, and error-taxonomy comparability/denominators.
- Run targeted Node tests, then `npm test` and `npm run build`.
- Do not run GRID archive pipelines during implementation tests. Existing private reports and data artifacts are inputs only; archive evaluation remains an explicit operator workflow.
- Confirm the existing walk-forward metric fields and cutoff descriptions remain unchanged, and review the diff for accidental edits to generated data.

## Rollback boundary

All changes are additive: remove the new decision builder/UI section or stop consuming the new diagnostic outputs to return to the existing planner and evaluation behavior. Existing artifacts are not deleted or rewritten by tests.