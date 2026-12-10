# Match replay data and coordinate linking

The Match Data Hub combines three data sources with different provenance: GRID event/state envelopes, GRID roster/game metadata, and (optionally) a Riot Match-v5 timeline. A replay bundle may contain only GRID envelopes; Match-v5 coordinates are an optional extension and are not required to load a game.

## Private bundles across games

Build a small local batch first, then omit `--limit-series` to process all finished LoL games in the configured archive:

```powershell
npm run data:replay-bundles -- --limit-series 5
npm run data:replay-bundles
```

The default output is `.draft-lab/replay-bundles/`, which is gitignored. The local Vite development server and `vite preview` resolve a bundle in this order:

1. The public replay file in the corresponding public/build replay directory.
2. The private `.draft-lab/replay-bundles/<gameId>.json` file.
3. A specific HTTP 404 for a missing bundle; the app retains the roster view and offers retry rather than treating an SPA HTML response as JSON.

`--output-dir <path>` can isolate local test output. Do not combine it with `--public-export`. A public export is copied into deployable assets; use `--public-export` only after confirming redistribution rights for each included game. The dev/preview private-file route is not included in the production bundle.

## Optional Riot Match-v5 sidecars

The bundle script accepts `--match-v5-dir <path>`. Each sidecar is a JSON file named `<GRID gameId>.json`; when `games.csv` has `riot_match_id` or `match_id`, a file named `<riotMatchId>.json` is also checked. The file should retain the normal Riot timeline response (`metadata.matchId`, `info.frames`) and add an explicit `participantBindings` array:

```json
{
  "metadata": { "matchId": "KR_123" },
  "participantBindings": [
    { "participantId": 1, "playerId": "grid-player-id", "teamId": "grid-team-id", "side": "blue" }
  ],
  "info": {
    "frames": [
      {
        "timestamp": 60000,
        "participantFrames": {
          "1": { "participantId": 1, "position": { "x": 7435, "y": 7490 } }
        },
        "events": []
      }
    ]
  }
}
```

The binding is the join contract from a Riot participant to GRID's player/team identity. The pipeline does not zip roster arrays to participant IDs or infer player identity from participant ordering. Unbound frames are not attached to roster players; if a sidecar has no usable bound position, that player continues to use the GRID estimate. When a matching GRID match ID exists, a sidecar with a different ID is rejected.

Coordinates are clamped to Summoner's Rift bounds (`x: 0..14870`, `y: 0..14980`) and normalized as `xPct = x / 14870 * 100`, `yPct = (1 - y / 14980) * 100`. Timeline frames are observations, not interpolated values. The minimap uses a trail of observed points when multiple frames exist; for one observed point it shows that point with a separately styled estimated trail. Without a linked point it estimates a side/role/clock path, with recorded death/respawn, nearby objective, and destroyed-enemy-structure context. Every estimate is labeled as estimated, not telemetry.

## What the UI can report

- GRID player snapshots expose K/D/A, level, net worth, total money earned, and CS/jungle minions only when present. Missing values render as `—`.
- Inventory remains partial. An absent item in an observation does not mean the player did not own it. Item icons are resolved by normalized Data Dragon names and explicit aliases; unmapped or unavailable icons retain a readable item-name fallback, quantity badge, and stash state.
- Structures and objective markers appear only when their corresponding GRID state or indexed event is recorded. Current snapshot data does not supply continuous player coordinates, game telemetry is not a causal explanation of draft quality, and no UI claim is made about unseen coach intent.

## Generate a linked local bundle

Once the sidecar is prepared and its participant bindings are checked, build a private bundle for one game:

```powershell
npm run data:replay-bundles -- --game-id <GRID_GAME_ID> --match-v5-dir 'C:\path\to\match-v5-sidecars'
```

This command writes locally under `.draft-lab/replay-bundles/` by default. Adding `--public-export` changes the destination to `public/grid-data/replays/` and therefore requires confirmed redistribution permission; do not make that change merely to test the local viewer.