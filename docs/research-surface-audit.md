# RIFT DRAFT: Research Surface and Evidence Audit

**Audited:** 2026-12-10

**Purpose:** Record verified boundaries between live draft guidance, historical action evaluation, outcome analytics, and replay research. This is a source/artifact audit, not a claim that offline action agreement measures strategic draft quality. No `.draft-lab` data was regenerated or modified for this audit.
**Roadmap:** See the [evidence-gated product roadmap](roadmap.md) for current capability status and future evaluation gates.

## Executive findings

- The live app is a heuristic decision-support path, not the historical policy model and not an outcome/win-probability model. `App.tsx` supplies the live planner with the GRID tactical/turn evidence when available and a validated optional public policy snapshot. It does not load the private outcome profiles or apply the private ONNX outcome model to live recommendations.
- The 2026-12-09 `architecture-baseline.md` snapshot quotes 7.27% Top-1, 18.14% Top-3, and ECE 0.760→0.071 for 31,820 actions, but does not identify a matching run manifest/input hashes for those values. This 2026-12-10 audit's saved `.draft-lab/draft_heuristic_calibration.json` record instead reports 31,820 actions: raw/calibrated Top-1 9.28%, raw/calibrated Top-3 21.54%, and ECE 0.8078→0.1144. Its cited manifest is `.draft-lab/pipeline-manifests/draft-heuristic-calibration-2026-12-09T22-26-06-892Z.json`, generated 2026-12-09 22:32Z with default arguments and input hashes. Preserve both as distinct historical snapshots; matching filenames and action counts do not prove matching runs. Temperature scaling changes confidence, not rank order.
- The 17.27% / 37.55% / 49.83% Top-1/3/5 figures in `.draft-lab/report_feature_importance.json` are from the separate historical action-policy ablation. The calibration manifest generated after that report references its exact report hashes, but the two workflows still evaluate different recommenders/targets and their percentages must not be presented as a like-for-like live-versus-model uplift.
- Live role states are solver assignment shares, not lane probabilities: the core enumerates catalog-compatible assignments with maximum role coverage and distributes weight uniformly across the surviving assignments. The board distinguishes `LOCKED`, `OPEN`, and fractional `FLEX`; the Coach shows role shares and states that picks are not bound to player slots.
- The offline role-resolution pipeline is a distinct, retrospective estimate. `buildRoleResolution.mjs` maps the order of five active roster rows to Top/Jungle/Mid/Bot/Support when building historical item/player role evidence, then uses a posterior and a 0.70 threshold. Its outputs now state the roster-order proxy, lack of announcement timestamps, partial item coverage, and posterior limitations.
- The turn-index contract is now version 5: it retains v4 chronological action logs and adds optional per-game winner metadata. The browser accepts versions 3 and 4 for compatibility; the currently present public index remains v4 and supplies scouting chronology, while winner data can be enriched from `games.csv`.
- The offline Draft Review protocol/bundle is not a mounted app workspace in `App.tsx`, and there is no `src/components/DraftReview.tsx` in the current tree. `src/services/DraftReview.ts` contains review schemas/reporting logic; keep that service, its tests, bundle generator, queue/key, and docs as an independent human-review workflow.

## Evidence and how to interpret it

| Source | Verified result | Interpretation and boundary |
|---|---|---|
| `.draft-lab/report_feature_importance.json` | 31,820 held-out actions; full historical-policy Top-1 17.27%, Top-3 37.55%, Top-5 49.83%. Removing all outcome-profile inputs changes Top-1 by −0.003 percentage points (95% interval −0.047 to +0.040); removing champion gold@15 profile has a Top-1 interval −0.016 to +0.015 percentage points. | Historical policy agreement and ablation output, not the live `DraftScenarioPlanner` score. These outcome-signal intervals cross zero and do not establish benefit; interpret each feature, Top-k metric, and action subset separately. |
| `.draft-lab/draft_heuristic_calibration.json` in the saved run cited below | 31,820 actions; raw/calibrated Top-1 9.28%, Top-3 21.54%; ECE 0.8078→0.1144. | Evaluates the production ranking against observed actions for this artifact/run context. Calibration temperature preserves rank order, and neither ECE nor agreement validates strategic quality or true action probability. Do not merge with the different figures quoted in the 2026-12-09 architecture snapshot unless manifests and inputs match. |
| `.draft-lab/ban_validation.json` and `.draft-lab/ban_error_taxonomy.json` | Action-specific live agreement and separately labeled historical-policy ablations/proxies. | Observable player-pool, patch, role, and Fearless evidence does not establish a coach’s motive. Counter-removal is not identifiable from archive labels alone. |
| `.draft-lab/pipeline-manifests/draft-heuristic-calibration-2026-12-09T22-26-06-892Z.json` | Successful run generated 2026-12-09 22:32Z with default arguments; input hashes include the saved feature-importance and draft reports. | The exact artifact lineage is recorded. Manifest Git commit is null in this run, so source revision cannot be tied to a commit from that record. |
| `.draft-lab/pipeline-manifests/draft-lab-2026-12-09T22-40-57-688Z.json` | Successful `npm run lab:export --export-policy`; report is prior input. | Export/policy snapshot provenance is separate from outcome analytics. The app only accepts a policy snapshot after its runtime schema/catalog validation succeeds. |

The saved reports and cited manifest are private local artifacts, not tracked source-of-truth documents, and are not present in the current worktree. The values above are preserved from this 2026-12-10 audit record; they were not independently re-read or recomputed for the roadmap documentation update. Refresh dates, source hashes, archive identity, and CLI arguments before quoting these metrics elsewhere. Do not copy their numbers into UI probability labels.

## Verified live and offline boundaries

### Live Draft Room

1. `DraftStore` owns the current series, draft turn, picks, bans, role slots, and coaching side. `DraftOrder` / the shared `draftCore` determine legal order and state/role logic.
2. `App.tsx` resolves selected teams to GRID team IDs and supplies loaded team/player profiles, draft tactical evidence, memoized draft-turn evidence, and a policy snapshot only when the optional loader validates it.
3. `DraftScenarioPlanner.ts` ranks legal candidates using heuristic components, support/shrinkage, and lookahead; `DraftDecisionEngine.ts` presents intent, candidates, evidence, and stability. A score is not a win probability.
4. The live app does not load `.draft-lab` profile JSON files as direct scoring inputs. `OnnxDraftOutcomeModel.ts` and outcome-model artifacts are not used in live candidate ranking; the saved model is not eligible for deployment. Keep outcome profiles and ONNX model research separate until leakage-safe evaluation supports integration.
5. Candidate support counts and contribution explanations describe the evidence actually passed to the planner. A support count is not confidence calibration, and historical frequency is not proof of coach intent.

### Role and roster inference

- `src/core/draftCore.ts` enumerates role assignments from champion role viability. `resolveDraftRoleState` weights equally among the maximum-coverage assignments; it has no learned lane-assignment priors. Board `LOCKED` means closed in every such assignment, `OPEN` means open in every assignment, and `FLEX` reports the share of assignments in which the role is open.
- `src/types/Draft.ts` records picks with order, champion ID, and slot, but no assigned player. `App.tsx` supplies roster roles/player IDs as team-level context; this does not bind each active pick to a specific player. The board and Coach disclose that limit and show available team, patch, recency, and turn-index support counts separately from heuristic scores.
- `scripts/buildRoleResolution.mjs` derives retrospective role history by assigning the five roster rows in their encountered order to the five standard roles for item/player history, solves role posteriors, and resolves a named role only at probability `>= 0.70`. Its input is post-game roster data and historical observations; there are no roster-announcement timestamps. Treat output roles as a proxy, not a pre-draft ground truth.

### Replay and telemetry

- `ReplayBuilder` consumes `event.seriesState` as an absolute observation and does not treat numeric `seriesStateDelta` as an absolute state. Envelopes are ordered by event time, then sequence number, then source order; implausible game clocks above three hours are counted as anomalies and skipped.
- Inventory is observational/partial: `InventoryTracker` includes only observed inventory item arrays and snapshots mark whether inventory was observed; absence is not evidence that a player had no items.
- `ObjectiveTracker` reports dragons (including drake variants), elders, barons, Rift Herald, Void Grubs, and Atakhan from observed team objective records. The draft-turn-index macro-event pipeline recognizes the same kinds plus towers as separate event kinds. Counters are gated on `objectivesObserved` in the UI so unobserved games read as unrecorded, not zero.
- Gold/net worth, structures, inventory, and objective data are event-dependent observations, not a complete game telemetry stream. Generated outcome/composition/execution profiles are descriptive research features and are not live draft recommendation inputs.
- Snapshot indexes now carry explicit coverage notes: snapshots retain `observed` flags and `stateAgeSeconds`, inventory is partial, clock anomalies are tracked, and replay objective counters include Herald, Void Grubs, and Atakhan where team objectives are observed.

#### Browser replay bundles

- `scripts/buildReplayBundles.mjs` extracts one selected game from GRID absolute-state envelopes and writes compact version-1 bundles privately under `.draft-lab/replay-bundles/` by default. `npm run data:replay-bundles -- --game-id <GRID_GAME_ID> --public-export` explicitly writes browser-readable copies to `public/grid-data/replays/`; review GRID license/redistribution terms before using that option or publishing a build.
- `GridDataService.getReplayData()` fetches `/grid-data/replays/<gameId>.json`, validates bundle version and series/game identity, and builds the UI view with the same `ReplayBuilder` used by snapshot generation. A missing bundle is an honest unavailable state; metadata and roster browsing still work.
- `ReplayStage` scrubs only within observed game duration; `ReplayBuilder.atSeconds()` returns the latest absolute observation at or before the requested clock, and the UI surfaces its age. It does not interpolate economy, player stats, coordinates, or inventory. Team/player kills/deaths and player net worth appear only when present in the event stream.
- The stage uses actual indexed objective/tower records and event categories from the shared GRID objective mapper. Replay cumulative counters cover dragons, elders, barons, Herald, Void Grubs, and Atakhan; categories absent from the observed snapshot are marked unrecorded unless an indexed event exists. Coordinates, CS, assists, levels, summoner spells, and named item-catalog assets are not in the replay view-model contract and are shown as unavailable rather than guessed.
- `src/domain/replay/ReplayBundle.ts`, `replayViewModel.ts`, `scripts/buildReplayBundles.test.mjs`, and replay/service tests cover absolute-state boundaries, exact/non-interpolated timestamps, bundle identity, invalid/missing data, clock limits, and event mapping. No private replay bundles are generated as part of a source build.

## Schema and reproducibility fixes

### Draft turn index v5

Version 4 added full chronological action lists to the former v3 pick-turn aggregates and objective observations. Version 5 adds optional game winners for patch strength and matchup outcomes while preserving v3/v4 compatibility:

- `src/services/DraftTurnHistory.ts` exports `DRAFT_TURN_INDEX_VERSION = 5`, `PREVIOUS_DRAFT_TURN_INDEX_VERSION = 4`, and `LEGACY_DRAFT_TURN_INDEX_VERSION = 3`; v4/v5 scouting records validate 20 unique actions, consistent team/side mapping, canonical order, and global pick slots 1–10. Version 5 accepts an optional `winnerTeamId`.
- `scripts/buildDraftTurnIndex.mjs` writes the shared version constant.
- `src/services/GridDataService.ts` accepts v3, v4, and v5 through `isDraftTurnHistoryIndex`; malformed indexes are omitted, and patch/matchup data is built only from valid indexed games.
- `src/core/teamScouting.ts` computes observed pick/ban presence, patch or recent-window movement, average pick slots, same-game duos, and same-phase consecutive team picks. These descriptive rates use selected indexed team drafts as denominators and are separate from live scores, selection probabilities, outcome models, and coach intent. UI support labels are sample-size bands only: limited under 8 drafts, moderate at 8–19, strong at 20+; trend comparisons require at least 3 games per window by default.
- `src/core/patchMeta.ts` builds the global patch champion table and directional head-to-head matrix. Same-role samples require a unique explicit role assignment for both champions; ambiguous role collisions are not counted. Counter-protection cards require at least four games in the pair and comparison groups plus the documented win-rate threshold.
- `src/domain/replay/ReplayBundle.ts` optionally validates patch/result metadata, ordered picks/bans, roles, team and player performance fields; older bundles without this metadata remain valid. `scripts/buildReplayBundles.mjs` requests draft actions when available and uses local game metadata as a fallback without exposing GRID credentials to the client.
- `DraftTurnHistory.test.mjs`, `buildDraftTurnIndex.test.mjs`, `GridDataService.test.mjs`, `patchMeta.test.mjs`, `draftApproach.test.mjs`, `buildReplayBundles.test.mjs`, and `gridSeriesState.test.mjs` cover v3/v4 compatibility, v5 records, patch-window fallback, strict counter gates, role collisions, optional bundle fields, and query fallbacks.

The builder targets `public/grid-data/derived/draft-turn-index.json`; regenerated locally it is version 5 with per-game `winnerTeamId` persisted, while older v3/v4 files remain acceptable to the loader (which also fills winner fields from `games.csv` metadata when present). The file lives under the gitignored `public/grid-data/` tree and is rebuilt with `npm run index:draft`. A v5 public export contains per-game action/outcome metadata; review GRID redistribution terms before publishing it.

### Matching evaluation options

`lab:draft`, `lab:calibrate-draft`, and report/export scripts are separate commands with their own flags and denominators. Compare reports only when source archive, warmup dates, series limits, patch/rule configuration, candidate catalog, and input report hashes match. Manifests preserve arguments and input fingerprints; where a required paired report is stale or mismatched, rerun the documented commands with matching options or use `--no-write` first. Do not overwrite `.draft-lab` baselines merely to make denominators line up.

## Cleanup and consolidation decisions

### Keep; do not delete

- Keep `scripts/draftLab.mjs`, `draftLabPolicy.mjs`, `draftLabOutcomes.mjs`, `draftLabOutcomeSignals.mjs`, `draftHeuristicCalibration.mjs`, `draftDecisionReports.mjs`, `draftReviewBundle.mjs`, `auditDraftRecommendationBaseline.mjs`, the profile builders, and all their tests. They serve distinct action-agreement, outcome, calibration, reporting, data-generation, and review targets.
- Keep `.draft-lab/` artifacts, Parquet outputs, report schemas, review queue/key, and pipeline manifests. They provide research lineage even when the application does not load them.
- Keep `src/services/DraftReview.ts` and the review bundle workflow as offline reviewer infrastructure; the service provides schemas, validation, and report assembly, but no review UI or browser persistence is mounted in `App.tsx`. Decide deliberately whether to add a frontend before treating the work as a product feature.
- `DraftAnalysis` still owns shared draft-analysis contracts used by active code. The previously mentioned `recommendDraft` and `evaluateDraftRoles` exports are already absent from current source, so there is no legacy implementation to remove; tests/documentation should be checked for any stale references.

### Completed shared helper consolidation

- `src/core/csv.ts` now owns the CSV line parser used by `DataService` and `GridDataService`, plus CSV row parsing used by the GRID snapshot, role, turn-index, composition, execution, and win-condition scripts. It preserves per-caller BOM/trim behavior through options; fixtures cover quoted commas/quotes, CRLF, missing values, and BOM behavior.
- `src/core/entityNormalization.ts` now owns match-normalization and slugification used by `App.tsx`, `GridDataService`, `src/data/teams.ts`, and profile/role/outcome builders.
- `shrinkMean()` in `draftCore.ts` is shared by continuous player-profile estimates; the separate binomial `empiricalBayesMean()` remains distinct for rates, preventing unlike priors/denominators from being conflated.

### Remaining consolidation candidates (compatibility-first)

1. Review remaining CSV consumers (including archive readers) and only migrate them when their streaming/record semantics match the shared parser; do not replace Zstandard event parsers with CSV helpers.
2. Share statistical helpers only when formulas, priors, and denominators are demonstrably identical. Keep policy scoring, live heuristic scoring, outcome models, and reliability/calibration metrics separate because their targets and meanings differ.
3. Retain current CLI names and output paths as facades if scripts move into `data/`, `research/`, or `validation/` folders. Artifact names and schemas are reproducibility contracts.

No file or artifact is proven safe to delete by this audit. In particular, unmounted review UI is `INVESTIGATE`, not `SAFE TO REMOVE`.

## Recommended improvements by risk/ROI

1. **Done — schema parity and scouting chronology:** v5 emits validated per-game actions and optional winner IDs, with v3/v4 compatibility for existing turn-index evidence.
2. **Done — role ambiguity:** board and Coach label locked, definitely-open, and flex-dependent roles as assignment shares, not lane odds.
3. **Done — support visibility:** Coach surfaces team mapping/profile availability, archive/pick/patch coverage, and turn-index coverage; missing data is not displayed as zero preference.
4. **Done — shared parsing/normalization:** common primitives cover current CSV/name consumers with compatibility options and parser tests; remaining readers can migrate one at a time.
5. **Offline — human review workflow:** the bundle generator and review service are available, but no Draft Review workspace is mounted. Keep the workflow explicitly offline until a separate UI is designed and passes the roadmap's human-review and privacy gates.
6. **Later — stronger role priors:** only add learned or announced role assignments when timestamped pre-draft/player-to-pick evidence exists; the current live model has no such binding.

## Verification record

This audit and hardening pass changed source validation, shared utilities, UI evidence labels, documentation, and artifact metadata generation. No archive jobs ran and no `.draft-lab` artifacts were regenerated; the added report fields will appear on the next pipeline run. Current-session test/build verification is recorded in the change summary; existing evaluation files remain untouched.