# Draft Review Program

## Purpose

Determine whether live pick and ban recommendations are useful to a human drafter when judged in their historical pre-action context. The review measures role/style fit, defensibility, explanation usefulness, alternative quality, and ban rationale. It does not measure strategic win value, infer a professional's actual motive, or treat action agreement as correctness.

## Sample and generation

The default review bundle requests 50 drafts. `lab:review-bundle` deterministically selects at most one eligible game per series, evenly spaced across the walk-forward held-out series after the configured warm-up. Selection is chronological and is not stratified by region, patch, team, or action type; record the sample metadata from the generated queue and do not describe the result as a representative population estimate.

Use the existing `.draft-lab/report.json` and `.draft-lab/report_feature_importance.json` only if they were generated with the same archive and warm-up options. If they do not match, rerun `lab:draft` with the desired options first; that command regenerates its research report set. Then generate the bundle:

```powershell
npm run lab:draft
npm run lab:review-bundle
```

For a bounded smoke run, use the same options on both commands:

```powershell
npm run lab:draft -- --limit-series 40 --warmup-days 2
npm run lab:review-bundle -- --limit-series 40 --warmup-days 2
```

The calibration command checks that its feature-importance inputs match the draft-lab report. `lab:review-bundle` runs in review-only mode: it writes just the queue, separate answer key, and run manifest, leaving calibration and validation reports untouched. It adds production scenario generation only for selected held-out games; ordinary `lab:calibrate-draft` runs do not generate review scenarios. Check the command summary for the actual draft and turn counts before starting.

The private `.draft-lab/recommendation_review_queue.json` contains each board immediately before the action, the production planner's lead and alternatives, intent, evidence support, and stability context. `.draft-lab/recommendation_review_key.json` contains the corresponding observed actions. Keep the files separate, do not put them under `public/`, and do not load the key until every queue turn has been rated.

## Review procedure

There is no mounted Draft Review workspace or browser-based annotation/persistence UI in the current app. `src/services/DraftReview.ts` validates queue/key and annotations and assembles reports; it does not render a reviewer interface or persist progress. Until a separate reviewer client is available, this protocol defines the intended human process but cannot be completed through the app.

1. Use a separately managed reviewer client to load only `.draft-lab/recommendation_review_queue.json`. Do not expose `.draft-lab/recommendation_review_key.json` during rating.
2. Review every listed turn in its pre-action context. The board contains only actions preceding that turn; future actions and the current observed action are not shown.
3. Judge the recommendation as if preparing the draft at that point. Consider the displayed intent, evidence and its support, alternatives, and stability. Do not use knowledge of the match result or whether the professional selected the same champion as the decision rule.
4. Record and securely preserve each completed annotation using the `DraftReviewAnnotation` schema. The repository service does not save browser progress or provide import/export UI.
5. Only after all ratings are committed, make the separate answer key available. Treat observed agreement as descriptive context only; it is not a quality label.
6. Assemble the report with `buildDraftReviewReport()` in `src/services/DraftReview.ts` and preserve it with the review bundle and pipeline manifest. The failure taxonomy contains reviewer-selected tags and concrete notes; it is not inferred from model features or the observed action.

## Per-turn rubric

For picks, rate each item as **Good fit**, **Partial fit**, **Poor fit**, or **Not applicable**:

- **Role fit:** Does the suggested role satisfy a real open responsibility on the board?
- **Style / intent fit:** Does the suggestion support the stated draft style or the team's apparent need?

For every pick and ban, record:

- **Defensibility:** Defensible, Mixed, or Not defensible, based on the displayed board and evidence.
- **Explanation usefulness:** Clear and useful, Partly useful, or Unhelpful.
- **Alternatives:** Sensible, Mixed, Not sensible, or Not applicable.
- **Failure tags and notes:** If a decision is Not defensible, select at least one failure tag. Add a concrete note whenever any failure tag is selected so examples can be audited later.

For bans, also select the **most defensible ban basis** from patch/meta priority, opponent familiarity, counter/threat removal, strategy denial, Fearless constraint, or unclear/other. This records the reviewer's interpretation of the recommendation—not the professional's actual motive. Counter-removal must not be claimed as an observed fact without separate matchup evidence.

Available human failure tags are:

- `wrong-role`
- `wrong-style`
- `unsupported-patch-priority`
- `weak-team-player-context`
- `unsupported-ban-rationale`
- `poor-alternatives`
- `concerning-stability`
- `other`

## Interpretation and follow-up

Treat the results as an evidence-backed product review, not a benchmark score. Report the raw counts and reviewed denominators for picks and bans separately, preserve disagreements and examples, and inspect failure tags alongside notes. Do not collapse categories into one quality percentage without an explicitly agreed scoring method. If multiple reviewers participate, have them annotate the same queue independently and compare disagreements before creating any reconciled labels; do not average categorical ratings automatically.

The queue uses prior completed series for point-in-time profiles, but the archived target-game roster is a proxy for the pre-draft announced lineup because roster announcement timestamps are unavailable. Model evidence labels and qualitative confidence are not calibrated strategic probabilities. This initial review has not yet been completed; human judgments must be added before drawing conclusions about coach usefulness.