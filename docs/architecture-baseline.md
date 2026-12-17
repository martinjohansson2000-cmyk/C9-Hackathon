# Architecture and Research Baseline

**Captured:** 2026-12-09
**Purpose:** Record the current system boundaries, reproducibility state, and validated research evidence before starting another hypothesis-driven change. This is a documentation snapshot; no pipeline was run and no generated data was changed to produce it.
**Roadmap:** See the [evidence-gated product roadmap](roadmap.md) for current status labels and future validation gates.

## Git reference and snapshot limits

- This initial source snapshot is captured in the first commit on `master`.
- Git tags point to commits. The annotated baseline tag `research-baseline-2026-12-14` points at commit `1b8c1ad20eb9d4f8b73a8e19764c1bd537fae0ec` ("Complete provenance-ranked role resolution, INTL hub isolation, and fresh corpus re-ingestion") on `master`. Recreate or verify it with:
  ```bash
  git tag -a research-baseline-2026-12-14 -m "Research baseline 2026-12-14" 1b8c1ad20eb9d4f8b73a8e19764c1bd537fae0ec
  git push origin research-baseline-2026-12-14   # optional: publish the tag
  ```
  Tags are immutable once published; record any later baseline under a new dated tag rather than moving this one.
- The saved run manifests under `.draft-lab/pipeline-manifests/` are per-run provenance records, not a substitute for a source-control snapshot. They record runtime, source/input/output fingerprints and Git state when a pipeline is run.

## System boundaries

```text
Licensed GRID archive
  ├─> Event catalog and replay builders
  │     └─> .draft-lab/snapshots/
  │           ├─> champion / player / role profiles
  │           ├─> composition / execution / win-condition analytics
  │           └─> private research outputs and validation reports
  ├─> Historical draft-action lab (`draftLab.mjs`)
  │     └─> action-policy evaluation and optional gated public export
  └─> Live-heuristic calibration (`draftHeuristicCalibration.mjs`)
        └─> separate action-agreement/calibration report

Public champion catalog + optional generated public GRID artifacts
  └─> React application
        └─> DraftStore / DraftCoach
              ├─> DraftScenarioPlanner (scoring helpers in draftCore.ts)
              ├─> turn history, tactical evidence, and coaching explanations
              └─> optional worker for scenario ranking
```

- **Live application:** `src/App.tsx`, `src/store/DraftStore.tsx`, UI components, `src/services/DraftScenarioPlanner.ts` (with scoring helpers in `src/core/draftCore.ts`), and `GridDataService.ts`. It can read public turn-index and policy-export artifacts. The private `.draft-lab` profile and evaluation reports are not directly loaded by the UI.
- **Research/data platform:** `scripts/` generators and `src/domain/replay/ReplayBuilder.ts` transform GRID data into private snapshots, profiles, and descriptive analytics. These analyses have their own assumptions and outputs; they are not implicit live recommendation inputs.
- **Evaluation platform:** `scripts/draftLab.mjs` evaluates the historical action policy; `scripts/draftHeuristicCalibration.mjs` replays the live coaching ranking; outcome analytics evaluate other targets. These are separate estimands and must not be conflated or consolidated without parity evidence.

Operational assumptions, artifact descriptions, and pipeline commands are documented in [`scripts/draftLab.md`](../scripts/draftLab.md). See [`scripts/signalRegistry.json`](../scripts/signalRegistry.json) for the curated ablation evidence and maintenance rules.

## What is validated

Session verification recorded on this baseline:

- `npm test`: 134 tests passed, with no failures, skips, or cancellations.
- `npm run build`: TypeScript compilation and Vite production build succeeded.
- `node --check`: all 13 instrumented pipeline and manifest scripts passed syntax checks.
- `git diff --check`: succeeded; Git reported existing LF-to-CRLF conversion warnings for some files.
- Six dedicated replay regression cases cover envelope ordering and stable ties, stale/outlier clocks, invalidation/revalidation, partial entity and inventory updates, and game-end freezing.

These are captured results from the session, not a claim that the commands were rerun while writing this document. The licensed archive pipelines were not rerun, and generated `.draft-lab` artifacts were left untouched.

## Known wins for observed-action agreement

The values below are quoted from the saved report snapshot associated with this baseline; they are not results rerun for this documentation update.

The saved `.draft-lab/report_feature_importance.json` covers **31,820 held-out professional draft actions**. The full model's Top-3 agreement was **37.55%**. The registry defines gain as full-model agreement minus agreement after ablating the signal; intervals are 95% bootstraps resampling whole series, without multiple-comparison adjustment.

| Signal | Top-3 gain | 95% interval | Registry status |
|---|---:|---:|---|
| Patch pick frequency | +1.515 pp | +1.193 to +1.847 pp | Keep |
| Draft-step frequency | +1.100 pp | +0.813 to +1.383 pp | Keep |
| Role eligibility | +0.977 pp | +0.756 to +1.200 pp | Keep |
| Player-champion frequency | +0.899 pp | +0.618 to +1.198 pp | Keep |

These are gains for reproducing observed pro actions only; they do not establish draft quality, match-win impact, or coaching value.

## Known failures, weak results, and limitations

- The 2026-12-09 architecture snapshot records its `.draft-lab/draft_heuristic_calibration.json` as covering 31,820 actions: Top-1 agreement **7.27%**, Top-3 **18.14%**, and top-recommendation ECE **0.760 → 0.071** after temperature fitting. These are preserved as values quoted by that snapshot; it does not identify a matching run manifest or input hashes here. Temperature fitting does not change ranking order or validate strategic quality, and calibrated probabilities are not enabled in the product UI.
- The separate [2026-12-10 research-audit snapshot](research-surface-audit.md) quotes 31,820 actions with raw/calibrated Top-1 **9.28%**, Top-3 **21.54%**, and ECE **0.8078 → 0.1144**, citing a successful default-argument run generated 2026-12-09 22:32Z and its manifest/input hashes. Those private artifacts are absent from the current worktree and were not re-read for this update. The different values are not silently reconciled: equal filenames and sample counts do not establish equal run inputs. Treat both as historical snapshots and compare only after verifying matching manifests, hashes, targets, and arguments.
- Ally-pair frequency has a mixed result: Top-3 gain is +0.079 pp with an interval crossing zero, while Top-5 gain is +0.201 pp with a positive interval. It remains `investigate`, not a proven general improvement.
- Outcome-profile inputs (+0.028 pp Top-3; interval crosses zero) and champion gold@15 (+0.000 pp; interval crosses zero) are not priorities for predicting the next pro action. Their separate research/coaching uses remain valid and are not deprecated by this result.
- Champion survival is also `investigate`: its Top-3 interval crosses zero even though the Top-1 gain interval is positive. Keep the metric distinction explicit.
- The saved `.draft-lab/report.json` records 744 series read, 744 without an explicitly recorded winner, and 731 derived series winners. Derivation and eligibility rules are documented in `scripts/draftLab.md`; historical lineup IDs are only a proxy for pre-draft announced rosters because announcement timestamps are absent.
- Replay snapshots represent observed states, not interpolated values. Inventory is explicitly partial; numeric state deltas are not treated as absolute snapshots; replay objective counters include Herald, Void Grubs, and Atakhan where team objectives are observed (see the 2026-12-14 addendum). Check observation coverage and state age before downstream interpretation.
- GRID-derived public exports have licensing constraints. `public/` assets are copied into the production build; review redistribution terms before hosting or sharing any generated GRID data.

## Reproducibility and preservation rules

- Run `npm test` for the Node test suite and `npm run build` for TypeScript/Vite validation.
- Major data, draft-lab, and heuristic-calibration commands write private run sidecars under `.draft-lab/pipeline-manifests/`. Small files receive SHA-256 fingerprints; large files use size/mtime; directory inventories use relative paths, sizes, and mtimes. Licensed feed contents are not copied into manifests. `--no-write` intentionally creates no manifest.
- Keep `.draft-lab/` reports and snapshots, validation scripts, benchmarks, and experiment lineage. A signal marked `reject` is rejected only for the registry's observed-action target, not for other research objectives.
- Do not merge the live heuristic, historical action policy, and outcome models into one score or evaluator: they answer different questions and have different assumptions.

## 2026-12-14 addendum

Recorded against commit `1b8c1ad` (tag `research-baseline-2026-12-14`); the snapshot above remains the original 2026-12-09 record.

- Public draft-turn index is regenerated at schema **v5** with persisted `winnerTeamId`; v3/v4 loaders remain compatible. Regenerate with `npm run index:draft`.
- Replay objective counters now include Rift Herald, Void Grubs, and Atakhan (plus drake-variant dragons) alongside dragons/elders/Barons, gated on `objectivesObserved` so unobserved categories stay unrecorded.
- Champion catalog roles were corrected from fresh-corpus lane evidence (picks tallied by single-lane verified players): e.g. Locke `Top -> Mid`, Naafiri/Skarner/Pantheon gain Jungle, Yunara becomes ADC. Catalog hygiene (unique ids/names, canonical role vocabulary) is test-enforced.
- Series State ingestion tolerates pre-3.43 series whose PlayerRole ids are version-gated via a no-roles fallback query; permanent upstream absences are quarantined with cached failure markers and never fail the sweep.
- Fresh full re-ingestion verified: 1,722 series, 4,329 bundles / 8,652 team-games, 372 INTL games (371 exact ban order), role audit 958 missing-explicit, 0 duplicate lanes, 5 diagnosed structural warnings. Test suite: 474 passing at capture time.

## Baseline decision

The infrastructure baseline is established enough to favor hypothesis-driven work over broad cleanup or folder migration. For each future experiment, record the hypothesis, target metric, saved report, and the decision that would change; preserve the current signal registry and validation workflow as the evidence trail.