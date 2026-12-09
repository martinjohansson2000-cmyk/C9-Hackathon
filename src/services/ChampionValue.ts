import { effectiveSampleSize, estimatePlayerChampion } from './DraftTacticalAnalysis.ts';
import type { DraftRelationshipEvidence, DraftTacticalEvidence, PlayerChampionEstimate } from './DraftTacticalAnalysis.ts';

const META_PRIOR_GAMES = 30;

export interface ChampionValueComponent {
  rate: number;
  edge: number;
  sd: number;
  nEff: number;
  games: number;
  wins: number;
}

export interface ChampionValueEstimate {
  rate: number;
  sd?: number;
  meta?: ChampionValueComponent;
  player?: ChampionValueComponent & {
    baseline: number;
    baselineSd: number;
    edgeSd: number;
    estimate: PlayerChampionEstimate;
  };
}

function estimateMeta(record?: DraftRelationshipEvidence): ChampionValueComponent | undefined {
  if (!record) return undefined;
  const weightedGames = record.weightedGames > 0 ? record.weightedGames : record.games;
  if (weightedGames <= 0) return undefined;
  const weightedWins = record.weightedGames > 0
    ? record.weightedWins
    : (record.wins / Math.max(1, record.games)) * weightedGames;
  const nEff = Math.min(effectiveSampleSize(record), weightedGames);
  const observedRate = weightedWins / weightedGames;
  const rate = (observedRate * nEff + 0.5 * META_PRIOR_GAMES) / (nEff + META_PRIOR_GAMES);
  return {
    rate,
    edge: rate - 0.5,
    sd: Math.sqrt((rate * (1 - rate)) / (nEff + META_PRIOR_GAMES + 1)),
    nEff,
    games: record.games,
    wins: record.wins,
  };
}

export function estimateChampionValue(
  championId: number,
  playerId: string | undefined,
  roleChampionIds: number[],
  evidence?: DraftTacticalEvidence,
): ChampionValueEstimate {
  const meta = estimateMeta(evidence?.champions?.[String(championId)]);
  const playerEstimate = estimatePlayerChampion(playerId, championId, evidence, roleChampionIds);
  const player = playerEstimate ? {
    rate: playerEstimate.posterior,
    edge: playerEstimate.posterior - playerEstimate.prior,
    sd: playerEstimate.sd,
    nEff: playerEstimate.nEff,
    games: playerEstimate.games,
    wins: playerEstimate.wins,
    baseline: playerEstimate.prior,
    baselineSd: playerEstimate.priorSd,
    edgeSd: Math.sqrt(playerEstimate.sd ** 2 + playerEstimate.priorSd ** 2),
    estimate: playerEstimate,
  } : undefined;

  const rate = Math.min(0.99, Math.max(0.01, 0.5 + (player?.edge || 0)));
  const sd = player ? Math.min(0.5, player.edgeSd) : undefined;

  return { rate, sd, meta, player };
}
