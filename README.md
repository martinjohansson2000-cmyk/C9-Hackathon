# RIFT DRAFT

RIFT DRAFT is a League of Legends esports draft console and research workspace. It combines an interactive draft board with service-backed recommendations, series/Fearless support, and optional GRID-based match research. Recommendation scores are heuristic rankings, not calibrated win probabilities.

The live app currently mounts the Draft Room and Match Data Hub; the Coach drawer is part of the Draft Room, while draft-review queues and model evaluation are offline research workflows, not a mounted review workspace. Patch Overview's sparse-patch presence projection is explicitly a heuristic estimate, separate from measured rates and live draft scoring; its current evidence limits and evaluation are documented in the [patch presence forecast guide](docs/patch-presence-forecast.md). See the [product and engineering roadmap](docs/roadmap.md) for evidence-gated future work, [product direction](docs/END_STATE.md) for the target state, and the [V2 implementation status](docs/recommendation-engine-v2-plan.md) for current recommendation capabilities and boundaries. Historical action-agreement or calibration metrics are not measures of draft quality or win probability.

## Run locally

Requirements: Node.js 24 or newer and npm.

```text
npm ci
npm run dev
```

Open the local URL printed by Vite. The repository includes the champion catalog at `public/data/champions.json`; champion artwork is loaded from Riot Data Dragon and requires an internet connection. The core draft console can run without GRID archive data.

## Verify and build

```text
npm test
npm run build
npm run preview
```

`npm test` runs the repository's Node.js test suites. `npm run build` performs the TypeScript check and creates the production site in `dist/`; `npm run preview` serves that build locally.

## Optional GRID data and research

The app reads optional browser data from `/grid-data/`. Without those exports, GRID-based match history and some historical evidence are unavailable; missing data does not prevent using the core draft console.

For local GRID GraphQL requests, put `GRID_API_KEY` in the root `.env.local` file (ignored by Git). The Vite development server exposes `POST /api/grid/graphql` and attaches the key server-side when forwarding GraphQL JSON to GRID's Open Access Central Data endpoint. Send only the query and optional variables from the browser; never put the key in frontend code or a `VITE_` variable. This proxy is development-only and is not included in production builds.

The offline data and evaluation scripts require a separately licensed GRID archive. Set `STL_DATA_DIR` to the archive root (containing the expected `meta/` and `lol/` data) before running them. For example, in PowerShell:

```powershell
$env:STL_DATA_DIR = 'C:\path\to\licensed-grid-archive'
npm run data:event-catalog
```

To build private replay bundles, run `npm run data:replay-bundles -- --limit-series 5` for a small local-archive batch, then omit `--limit-series` to process all finished LoL series. The default destination is the gitignored `.draft-lab/replay-bundles/`; `--output-dir <path>` can isolate a test batch. Optional, explicitly bound Riot Match-v5 sidecars can be supplied with `--match-v5-dir <path>`. The Vite development server and local preview resolve public bundles first, then private local bundles at `/grid-data/replays/<gameId>.json`; private files are not included in production builds. Use `--public-export` only for games with confirmed redistribution permission, and do not combine it with `--output-dir`.

For Central Data series discovery, put `GRID_API_KEY` in the ignored root `.env.local` (or `.env`) and run `npm run data:replay-bundles -- --discover --limit-series 5 --api-tier open`. GRID-mode flags (`--tournament-ids`, `--from`/`--to`, `--refresh-cache`) imply discovery when a key is available from the environment or `.env.local`, so `node scripts/buildReplayBundles.mjs --tournament-ids LCK,LEC,LPL,LCS,LTA --target-cohort-size 9999` runs a full-catalog sweep without `--discover`. Batch discovery paginates both the tournaments and series connections with the `after` cursor (50 per page) and stops processing new series once `--target-cohort-size <n>` games (default `120`, e.g. `9999` for a full-catalog sweep) have been seen across the allowed multi-league tournaments; `--limit-series` also stops paging early. `--tournament-ids` accepts numeric IDs or league names (`LCK,LEC,LPL,LCS,LTA`). GraphQL calls retry `429`/`502`/`503`/`504` and transient network errors with exponential backoff + jitter honoring `Retry-After` (`--max-retries`, `--retry-base-delay-ms`), and a per-endpoint pacer enforces GRID rate budgets before every network attempt (Central Data 20/min open / 40/min closed, Series State 180/min overall + 6/min per series open, 1200/min + 75/min per series closed; select with `--rate-tier open|closed`, default `open`). Without `--refresh-cache`, reruns reuse `.draft-lab/cache/` and skip series whose valid bundles already exist. The end-of-run ingestion summary logs per-patch counts such as `Patch 16.17: 94G`, per-league distribution, cache hits/misses, skipped series/bundles, pages traversed, and field coverage (`player.id`, pick order, checkpoints, observed positions). Discovery is limited to LCS, LEC, LCK, LPL, and LTA tournament names and the past two years; `--from` / `--to` can narrow that range but cannot expand it. Central metadata and Series State responses are cached under `.draft-lab/cache/`; `--force-refresh` bypasses those caches. For a Series State snapshot, use `--series-id <GRID_SERIES_ID>` and optionally `--game-id <GRID_GAME_ID>`; add `--api-tier commercial` for a commercial key. Series State returns one current/final observation, not a chronological event feed. Missing optional GraphQL fields trigger progressively smaller field selections and are reported in per-game coverage diagnostics; no earlier observations are fabricated. GRID Open Access does not provide League Series State; use a tier with that product access or the licensed local archive workflow. Public writes still require the explicit `--public-export` flag and confirmed redistribution permission.

Already downloaded File Download JSONL can be merged into a bundle with `--series-id <GRID_SERIES_ID> --file-download <path>` or for a batch with `--file-download-dir <path>` (one `<seriesId>.jsonl` or `.jsonl.zst` file per series). The parser streams one JSON transaction per line. Explicit `seriesState` and marked full-state values can supply absolute snapshots; `seriesStateDelta` is never treated as an absolute state, and an event is placed on the timeline only when its game and in-game clock are available. The pipeline does not fetch File Download URLs automatically because the GRID delivery URL/authorization contract is not configured in this repository.

See [`scripts/draftLab.md`](scripts/draftLab.md) for pipeline order, commands, assumptions, and output descriptions, and [`docs/how-draft-advice-uses-data.md`](docs/how-draft-advice-uses-data.md) for the live recommendation data flow. Do not commit GRID source archives or private `.draft-lab/` reports/caches. Some derived exports are covered by GRID terms; review redistribution rights before putting them under `public/` or publishing a build.

See [`docs/match-replay-data.md`](docs/match-replay-data.md) for the replay bundle schema, optional Match-v5 sidecar bindings, map-coordinate provenance, and local/private serving behavior.

## Project and tools

The app is built with React, TypeScript, and Vite. Shareable WebStorm project/module and Git integration settings are included in `.idea/`; user-specific workspace settings are excluded. JetBrains WebStorm and Junie were used during development.

## License and third-party materials

Original project contributions are licensed under the MIT License; see [`LICENSE`](LICENSE). The license does not grant rights to League of Legends/Riot Games, Cloud9, GRID, Data Dragon, or other third-party names, marks, data, or assets. Those materials remain subject to their respective terms. In particular, access to GRID data does not imply permission to redistribute it.