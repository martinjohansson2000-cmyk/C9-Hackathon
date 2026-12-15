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
- Structures and objective markers appear only when their corresponding GRID state or indexed event is recorded. Replay cumulative objective counters cover dragons (including drake variants), elder dragons, Baron, Rift Herald, Void Grubs, and Atakhan from observed team objective records; when a snapshot has no observed team objectives the strip reads “Not recorded” rather than zero. Current snapshot data does not supply continuous player coordinates, game telemetry is not a causal explanation of draft quality, and no UI claim is made about unseen coach intent.

## Generate a linked local bundle

Once the sidecar is prepared and its participant bindings are checked, build a private bundle for one game:

```powershell
npm run data:replay-bundles -- --game-id <GRID_GAME_ID> --match-v5-dir 'C:\path\to\match-v5-sidecars'
```

This command writes locally under `.draft-lab/replay-bundles/` by default. Adding `--public-export` also writes a copy to `public/grid-data/replays/` and therefore requires confirmed redistribution permission; do not enable it merely to test the local viewer.

## GRID Central Data discovery and Series State snapshots

Central Data discovery is an explicit build-script operation. It queries the League title's tournament list, retains tournament names for LCS, LEC, LCK, LPL, and LTA, then pages series metadata inside the allowed past-two-year window:

```powershell
npm run data:replay-bundles -- --discover --limit-series 5 --api-tier open
npm run data:replay-bundles -- --discover --limit-series 5 --api-tier open --from '2025-01-01' --to '2025-12-31'
```

`--from` and `--to` only narrow the allowed window. Central metadata is cached under `.draft-lab/cache/central-data/`; Series State snapshots are cached under `.draft-lab/cache/series-state/`. Use `--force-refresh` to bypass both caches. A `--game-id` in discovery mode can refer to a discovered series ID or, when the local `meta/games.csv` is available, a game ID; otherwise use `--series-id <series> --game-id <game>`.

To fetch one series state, use `npm run data:replay-bundles -- --series-id <GRID_SERIES_ID> --api-tier commercial` with a tier that has League Series State access. The API key is read only by the Node pipeline from `GRID_API_KEY` and sent in the `x-api-key` header of GraphQL POST requests. The script tries a full telemetry query, a reduced replay telemetry query, then a core identity query if optional fields are rejected. It logs one JSON coverage record per series/game with present and missing fields plus optional K/D/A, position, item, structure, and currency counts. It does not interpret missing or null values as zero.

The Series State response is a current/final snapshot. Scrubbing earlier than its observed clock remains explicitly unobserved. A usable existing bundle is preserved when a fetch fails or the new response has no replayable observation. The private cache and bundles remain under `.draft-lab/`; `--public-export` creates an additional deployable copy and must only be used for games approved for redistribution.

### Structural lineup warnings and quarantined series

The role audit (`scripts/auditPlayerRoles.mjs`, output under `.draft-lab/audit/`) counts structural warnings separately from `missingExplicitRoleWarnings` (the 958 ROLE UNASSIGNED rows that remain honestly unresolved): structural warnings are only team-games classified `incomplete` or `unverified-extra` by `classifyLineupCompleteness`, plus unparseable bundles. Five team-games remain flagged, all diagnosed as genuine upstream GRID malformations rather than classifier edge cases — no player, champion, or role is fabricated for them:

| Series | Game | League | Team-game | Shape | Diagnosis |
| --- | --- | --- | --- | --- | --- |
| 2975436 | `d0620c79…` (G1) | LPL | Thunder Talk (52606) vs Bilibili | 4 entities | GRID team roster omits the fifth player entirely; the corresponding draft pick (Jayce) carries no player identity. Opponent has 5. |
| 2975436 | `3a39b5d7…` (G2) | LPL | Thunder Talk (52606) vs Bilibili | 4 entities | Same omission; draft-only champion Rumble has no player entity. |
| 2825348 | `a43468dc…` (G1) | LPL | LGD (368) vs LNG | 4 entities | Same omission; draft-only champion Ambessa has no player entity. |
| 2825348 | `c0b29a49…` (G2) | LPL | LGD (368) vs LNG | 4 entities | Same omission; draft-only champion Yorick has no player entity. |
| 2782482 | `3ac8f0c2…` (G2) | LCK | OKSavingsBank BRION (52817) vs Nongshim | 6 entities, all championed + `active` | Snapshot champions cross-contradict draft team ownership for 9 of 10 picks and one opponent entity has no champion/stats; no status or champion signal can identify five starters, so the extra stays unverified. |

Skipped/extra entities that *are* cleanly resolvable stay resolved by the classifier: a champion-less sixth entity, or exactly five `active` entities among six championed ones with no championed player marked `inactive`. The remaining five stay structural warnings by design.

Five discovered series are permanent upstream absences and are quarantined instead of failing ingestion: `2788248` (LPL Split 2 2025) and the `2979682`/`2979683`/`2979691` LPL Split 3 2026 playoff placeholders (`TBD` vs `TBD`) return `seriesState: null`; `2979664` (LPL Split 3 2026 play-in) returns a state with no games. The fetcher raises `GridPermanentSeriesError` for the null-state case, the bundle builder does so for the no-games case, and the first failure is cached as a `<tier>-<seriesId>.permanent-failure.json` marker under `.draft-lab/cache/series-state/` so later sweeps quarantine locally without refetching. Quarantined series are reported as `seriesQuarantined`/`quarantinedSeries` diagnostics and never set a nonzero exit code on their own; a run exits `1` only when transient series failures occur and nothing was written or skipped. `--force-refresh` bypasses the marker and a successful refetch clears it.

### International ban order in the Match Data Hub

International (MSI/Worlds) series are hub-browsable only: `isRegionalTournament` keeps them out of regional scouting and patch-cohort slices, so the hub cannot fall back to the regional scouting draft index for their ban order. Their Series State draft actions are requested with `draftActions { sequenceNumber type drafter { id type } draftable { id name } }`, normalized by the bundle builder sorted numerically by `sequenceNumber` (pick slots are assigned after sorting), and mapped to Blue/Red via the game teams. Series-State bundle actions carry GRID UUID `championId`s, so the hub resolves the numeric champion id from the recorded `championName` only — never from slot order — and drops unresolvable actions instead of guessing. When GRID genuinely returns `draftActions: []` for an international game, the lineup shows the explicit “Ban order not recorded for this game” indicator.

### Optional File Download JSONL

If a File Download JSONL file has already been obtained, pass it with `--file-download <path>` for a single `--series-id`, or `--file-download-dir <path>` for batch work. Batch files are named `<seriesId>.jsonl` or `<seriesId>.jsonl.zst`. The parser consumes independent transaction lines, preserves explicit full/absolute `seriesState`, and never treats `seriesStateDelta` or numeric deltas as snapshots. Event-log entries require an explicit game association and in-game clock; missing values are omitted rather than inferred from wall-clock timestamps. Automatic File Download URL retrieval is not configured because the repository has no approved delivery URL contract.