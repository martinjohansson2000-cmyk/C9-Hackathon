# Patch Presence Forecast and Walk-Forward Evaluation

**Status:** Patch Overview includes a bounded, explicitly projected view for eligible sparse patches. The forecast remains heuristic and is not a calibrated probability model. This guide describes the current implementation and the recorded archive evaluation; rerun the backtest before quoting metrics for a different index or source revision.

## Scope and target

The forecast is a population-level patch analysis in the Coach drawer's **Patch Overview**. It is separate from the team-specific **Draft Approach** briefing and from live pick/ban ranking in `DraftScenarioPlanner`.

For champion `c` and patch `p`, presence means the share of eligible games in which the champion was picked or banned. The model maintains separate pick and ban tracks and recombines them as:

```text
projected presence = projected pick presence + projected ban presence
```

Each projected rate and total is bounded to `[0, 100]`. The expanded champion explanation exposes the split, baseline anchor, direct and indirect evidence, early-patch comparison when available, and `Game 1` versus `G2–G5` evidence when exact modern draft order supports that breakdown. The compact row remains focused on the total projection, estimated change, evidence tier, and at most one signal label.

## When a projection is shown

- Measured patch statistics remain observed statistics; the forecast is not blended into a populated patch's measured table.
- The separate **PREDICTED PATCH EFFECTS** view is available only for eligible patches with at most 10 Tier 1 games. It distinguishes observed early-patch values from projected values. On a 0G patch, observed games, win rate, and trend remain unavailable rather than displaying zero as if measured.
- Patch Overview excludes `tier2_plus` games. Modern baseline presence is anchored to played 2025+ Tier 1 patches; pre-2025 records do not replace that baseline. Historical records may be used for structural backtest comparisons or explicitly scoped delta-sensitivity evaluation, not as modern baseline presence.
- The baseline uses recent played patches with recency weighting. Direct champion balance-feed changes and supported item/system and matchup signals adjust a champion's projection; role likelihood apportions evidence by canonical role (`TOP`, `JUNGLE`, `MID`, `BOT`, `SUPPORT`, with `ADC` normalized to `BOT`). An item-exposure explanation is an archive-derived proxy, not a claim about a specific upcoming game's inventory.
- Direct and cumulative patch adjustments are bounded. Missing balance-feed entries or missing role/matchup evidence do not create observed statistics. Counter labels require measured Tier 1 matchup support; otherwise the explanation stays at a broader system/meta level.
- Confidence tiers describe evidence strength. The displayed `±X pp` band is an approximate planning range, not a statistically calibrated interval or a probability. A projected presence is not a game-win chance, draft-slot probability, causal balance effect, or recommendation to pick/ban.

Early divergence labels are considered only when the target patch has 1–10 recorded Tier 1 games; they are hidden at 0G. `Potential sleeper`, early surge, and comfort-lag language is based on the implementation's explicit direct-change and early-presence checks. Where supported, the expanded details compare fresh-draft `Game 1` usage with deeper `G2–G5` usage; games without exact order are excluded from turn-order and Fearless-depth inference.

## Walk-forward backtest

Run the backtest against the default generated index:

```powershell
npm run data:backtest-patch-meta
```

To use another index or restrict the evaluation to a league label:

```powershell
npm run data:backtest-patch-meta -- --index 'C:\path\to\draft-turn-index.json' --league 'LCK'
```

The script emits JSON diagnostics and metrics. It reports candidate patch transitions, baseline/target game counts, rejected-transition reasons, normalized and deduplicated Tier 1 coverage, future-dated prior rows excluded by the as-of cutoff, patches with or without feed entries, and whether a target lies outside the production 10-game projection window. That window is a production display rule; the backtest does not apply it to disqualify an otherwise scoreable target.

The complete-draft evaluation compares four predictors on the same eligible transitions:

1. **Last patch:** observed prior-patch champion presence.
2. **Rolling recent patches:** recency-weighted prior-patch presence.
3. **Current signal model:** the patch-signal forecast, falling back to the rolling baseline where the required signal is unavailable.
4. **Dirichlet-multinomial:** a champion-level pooled pick/ban/none baseline with a role-average cold-start prior. This comparator is backtest-only and is not connected to production output.

For these predictors, the report includes presence-rate error and rank measures, top-10 riser/faller results, Brier and log loss for the `presence >= 5%` threshold, reliability bins, and error buckets. These are patch-presence metrics, not live-draft action quality or match outcome metrics. The evaluation is chronological and enforces the feature cutoff; the report retains unavailable metrics as `null` when the required scored rows do not exist.

## Recorded evaluation snapshot

The archive run recorded on **2026-12-17** had 23,231 input scouting rows, 23,209 canonical Tier 1 rows before the live-patch cutoff, and no duplicates removed. Of those rows, 17,401 were at or before the configured live patch; 5,808 later-patch rows were excluded. There were no patchless, malformed-patch, or insufficient-pick rows in that snapshot.

The complete-draft evaluation scored **37 modern patch transitions**, covering **5,766 target games** and **5,735 champion forecasts**. It also reported 72 historical structural transitions separately. The production 10-game display cap was not applied to evaluation. There were **zero feed-supported forecasts** in the scored sample: all 5,735 signal-model forecasts used the rolling-baseline fallback. Consequently, the signal-model results below are identical to the rolling baseline and do not validate patch-note effects. In this archive snapshot, no played patch matched a balance-feed entry; the available `26.24` feed entry had no recorded professional games.

| Predictor | MAE (pp) | RMSE (pp) | Spearman | Kendall | NDCG@10 | Brier at 5% | Log loss at 5% |
|---|---:|---:|---:|---:|---:|---:|---:|
| Last patch | 4.713 | 8.937 | 0.851 | 0.715 | 0.778 | 0.1065 | 1.4719 |
| Rolling recent patches | 4.817 | 8.786 | 0.870 | 0.716 | 0.878 | 0.0835 | 0.8038 |
| Current signal model | 4.817 | 8.786 | 0.870 | 0.716 | 0.878 | 0.0835 | 0.8038 |
| Dirichlet-multinomial (backtest only) | 7.357 | 10.997 | 0.623 | 0.486 | 0.844 | 0.1499 | 0.7393 |

These are one archive/run snapshot, not a general performance guarantee. In particular, the signal model has not yet been evaluated on feed-supported transitions, and the Dirichlet-multinomial comparator is not promoted to production. No patch-impact sensitivity was tuned, and no empirical uncertainty interval was calibrated from this result.

## Data and implementation boundaries

- The forecast is based on indexed Tier 1 match records, role-pick evidence where available, and the structured patch-balance feed. Missing data remains unavailable or is explicitly described as a model prior; it is never presented as an observed match result.
- The baseline and features must be available before the target patch cutoff. Later-dated prior rows are excluded and reported by the evaluator.
- Oracle's Elixir or other rows without exact pick order may support overall pick/ban presence when otherwise eligible, but cannot supply `B1`–`R5` action order or Fearless lockout-depth claims.
- Active local draft state is not an input to Patch Overview aggregation or backtest data.
- `DraftScenarioPlanner`, `draftCore`, and `public/data/champions.json` are outside the patch forecast pipeline's modification boundary. The backtest-only Dirichlet predictor does not change production projection behavior.

Primary implementation and tests: `src/core/patchMeta.ts`, `src/core/patchBalanceFeed.ts`, `src/components/CoachDrawer.tsx`, `scripts/backtest-patch-meta.ts`, `src/core/patchMeta.test.mjs`, `src/components/CoachDrawer.test.mjs`, and `scripts/backtestPatchMeta.test.mjs`.