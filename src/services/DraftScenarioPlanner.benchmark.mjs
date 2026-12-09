import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { DraftStateService } from './DraftStateService.ts';
import { planDraftScenarios, rankDraftCandidates } from './DraftScenarioPlanner.ts';

const champions = JSON.parse(await readFile(new URL('../../public/data/champions.json', import.meta.url), 'utf8'));
const championCounts = Object.fromEntries(champions.map((champion, index) => [champion.id, (index * 7) % 28]));
const playerChampionPicks = Object.fromEntries(Array.from({ length: 5 }, (_, player) => [
  `player-${player}`,
  Object.fromEntries(champions.map((champion, index) => [champion.id, (index * (player + 3)) % 9])),
]));
const profile = {
  matches: 40,
  sideRecord: { blue: { games: 20, wins: 12 }, red: { games: 20, wins: 9 } },
  championPicks: championCounts,
  playerChampionPicks,
  recentGames: 10,
  recentChampionPicks: championCounts,
  recentPlayerChampionPicks: playerChampionPicks,
};
const service = new DraftStateService();
service.startDraft();
for (let id = 1; id <= 6; id += 1) service.banChampion(id);

const state = { ...service.getState(), champions };
const input = {
  state,
  champions,
  insights: {
    games: 500,
    observations: 2500,
    championPickCounts: championCounts,
    currentPatchPickCounts: championCounts,
    currentPatchObservations: 1000,
    teams: {},
  },
  userProfile: profile,
  opponentProfile: profile,
  userRoles: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'],
  opponentRoles: ['Top', 'Jungle', 'Mid', 'Bot', 'Support'],
};

const RUNS = 50;
for (let index = 0; index < 8; index += 1) planDraftScenarios(input);
const samples = [];
const rankingSamples = [];
let scenarioCount = 0;
for (let index = 0; index < RUNS; index += 1) {
  const rankingStartedAt = performance.now();
  rankDraftCandidates(input);
  rankingSamples.push(performance.now() - rankingStartedAt);
  const startedAt = performance.now();
  scenarioCount = planDraftScenarios(input).length;
  samples.push(performance.now() - startedAt);
}
samples.sort((left, right) => left - right);
rankingSamples.sort((left, right) => left - right);
const percentile = (values, fraction) => values[Math.min(values.length - 1, Math.ceil(values.length * fraction) - 1)];
const median = (values) => (values[Math.floor((values.length - 1) / 2)] + values[Math.ceil((values.length - 1) / 2)]) / 2;
console.log(JSON.stringify({
  champions: champions.length,
  scenarios: scenarioCount,
  runs: samples.length,
  medianMs: Number(median(samples).toFixed(2)),
  p95Ms: Number(percentile(samples, 0.95).toFixed(2)),
  rankingMedianMs: Number(median(rankingSamples).toFixed(2)),
  rankingP95Ms: Number(percentile(rankingSamples, 0.95).toFixed(2)),
}));