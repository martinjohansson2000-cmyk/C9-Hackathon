# RIFT DRAFT

RIFT DRAFT is a League of Legends esports draft console and research workspace. It combines an interactive draft board with service-backed recommendations, series/Fearless support, and optional GRID-based match research. Recommendation scores are heuristic rankings, not calibrated win probabilities.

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

To build private replay bundles, run `npm run data:replay-bundles -- --limit-series 5` for a small local-archive batch, then omit `--limit-series` to process all finished LoL series. The default destination is the gitignored `.draft-lab/replay-bundles/`; `--output-dir <path>` can isolate a test batch without overwriting existing files. Optional, explicitly bound Riot Match-v5 sidecars can be supplied with `--match-v5-dir <path>`. The Vite development server and local preview resolve public bundles first, then private local bundles at `/grid-data/replays/<gameId>.json`; private files are not included in production builds. Use `--public-export` only for games with confirmed redistribution permission, and do not combine it with `--output-dir`.

For a GRID Series State snapshot, put `GRID_API_KEY` in the ignored root `.env.local` (or `.env`) and run `npm run data:replay-bundles -- --series-id <GRID_SERIES_ID>`; optionally add `--game-id <GRID_GAME_ID>` to select one game, or `--api-tier commercial` for a commercial key. The default `--api-tier open` targets GRID's Open Access Series State GraphQL endpoint. This API returns one current/final state snapshot, not the chronological event feed: the generated bundle preserves available teams, players, stats, inventory, structures, and positions, but it does not fabricate earlier observations or draft/game events. GRID's current Open Access documentation excludes League of Legends; use a commercial key and `--api-tier commercial` for API-based League snapshots, or the licensed local archive workflow. Public writes still require the explicit `--public-export` flag and confirmed redistribution permission.

See [`scripts/draftLab.md`](scripts/draftLab.md) for pipeline order, commands, assumptions, and output descriptions, and [`docs/how-draft-advice-uses-data.md`](docs/how-draft-advice-uses-data.md) for the live recommendation data flow. Do not commit GRID source archives or private `.draft-lab/` reports/caches. Some derived exports are covered by GRID terms; review redistribution rights before putting them under `public/` or publishing a build.

See [`docs/match-replay-data.md`](docs/match-replay-data.md) for the replay bundle schema, optional Match-v5 sidecar bindings, map-coordinate provenance, and local/private serving behavior.

## Project and tools

The app is built with React, TypeScript, and Vite. Shareable WebStorm project/module and Git integration settings are included in `.idea/`; user-specific workspace settings are excluded. JetBrains WebStorm and Junie were used during development.

## License and third-party materials

Original project contributions are licensed under the MIT License; see [`LICENSE`](LICENSE). The license does not grant rights to League of Legends/Riot Games, Cloud9, GRID, Data Dragon, or other third-party names, marks, data, or assets. Those materials remain subject to their respective terms. In particular, access to GRID data does not imply permission to redistribute it.