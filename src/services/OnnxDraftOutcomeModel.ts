import type { DraftScenarioInput } from './DraftScenarioPlanner.ts';
import type { Champion } from '../types/Champion.ts';
import type { TeamSide } from '../types/Draft.ts';
import { DRAFT_OUTCOME_FEATURES, normalizeDraftOutcomeFeatures } from '../core/draftOutcomeModel.ts';
import type { DraftRelationshipEvidence } from './DraftTacticalAnalysis.ts';

interface DraftOutcomeModelMetadata {
  schemaVersion: number;
  modelType: string;
  featureNames: string[];
  means: number[];
  scales: number[];
  weights: number[];
  deployment: { eligibleForOptionalRanking: boolean };
}

interface OnnxRuntimeTensor {
  data: ArrayLike<number>;
}

interface OnnxRuntimeSession {
  inputNames: string[];
  outputNames: string[];
  run(inputs: Record<string, unknown>): Promise<Record<string, OnnxRuntimeTensor>>;
  release(): Promise<void>;
}

export interface OptionalDraftOutcomeModel {
  metadata: DraftOutcomeModelMetadata;
  scoreCandidates(input: DraftScenarioInput): Promise<Record<number, number>>;
}

export interface OptionalModelLoadResult {
  model?: OptionalDraftOutcomeModel;
  status: 'ready' | 'unavailable' | 'ineligible' | 'error';
  reason: string;
}

function shrunkEdge(
  evidence?: DraftRelationshipEvidence & { blueWins?: number; weightedBlueWins?: number },
  priorWeight = 5,
  useBlueWins = false,
) {
  if (!evidence) return 0;
  const games = evidence.weightedGames > 0 ? evidence.weightedGames : evidence.games;
  const wins = useBlueWins
    ? ('weightedBlueWins' in evidence && evidence.weightedGames > 0 ? evidence.weightedBlueWins : 'blueWins' in evidence ? evidence.blueWins : 0)
    : evidence.weightedGames > 0 ? evidence.weightedWins : evidence.wins;
  if (!games) return 0;
  return ((wins || 0) + priorWeight * 0.5) / (games + priorWeight) - 0.5;
}

function pairKey(firstId: number, secondId: number) {
  return firstId < secondId ? `${firstId}:${secondId}` : `${secondId}:${firstId}`;
}

function laneKey(role: string, blueId: number, redId: number) {
  return `${role}:${blueId}:${redId}`;
}

export function buildDraftOutcomeCandidateFeatures(input: DraftScenarioInput, champion: Champion, side: TeamSide) {
  const otherSide: TeamSide = side === 'blue' ? 'red' : 'blue';
  const evidence = input.draftTacticalEvidence;
  const ownPicks = input.state.picks[side].map(({ championId }) => championId);
  const enemyPicks = input.state.picks[otherSide].map(({ championId }) => championId);
  const teammates = [...ownPicks, champion.id];
  const playerIds = side === input.state.userSide ? input.userPlayerIds : input.opponentPlayerIds;
  const playerComfort = (playerIds || []).map((playerId) =>
    shrunkEdge(evidence?.playerChampions?.[`${playerId}:${champion.id}`], 4));
  const allyPairEdges: number[] = [];
  for (let first = 0; first < teammates.length; first += 1) {
    for (let second = first + 1; second < teammates.length; second += 1) {
      const pair = evidence?.championPairs?.[pairKey(teammates[first], teammates[second])];
      allyPairEdges.push(shrunkEdge(pair));
    }
  }
  const candidateRoles = champion.roles.map((role) => role.toLowerCase() === 'adc' ? 'Bot' : role);
  const matchupEdges: number[] = [];
  for (const opponentId of enemyPicks) {
    const opponent = input.champions.find(({ id }) => id === opponentId);
    if (!opponent) continue;
    for (const role of candidateRoles) {
      if (!opponent.roles.some((opponentRole) => (opponentRole.toLowerCase() === 'adc' ? 'Bot' : opponentRole) === role)) continue;
      const blueId = side === 'blue' ? champion.id : opponentId;
      const redId = side === 'red' ? champion.id : opponentId;
      const matchup = evidence?.laneMatchups?.[laneKey(role, blueId, redId)];
      const blueEdge = shrunkEdge(matchup, 5, true);
      matchupEdges.push(side === 'blue' ? blueEdge : -blueEdge);
    }
  }
  const championBaseline = shrunkEdge(evidence?.champions?.[champion.id], 10);
  const firstPickSide = input.state.firstSide;
  return [
    0,
    side === 'blue' ? 1 : -1,
    firstPickSide === side ? 1 : -1,
    (input.state.gameNumber - 1) / 4,
    0,
    0,
    0,
    playerComfort.length ? playerComfort.reduce((sum, value) => sum + value, 0) / playerComfort.length : 0,
    allyPairEdges.length ? allyPairEdges.reduce((sum, value) => sum + value, 0) / allyPairEdges.length : 0,
    matchupEdges.length ? matchupEdges.reduce((sum, value) => sum + value, 0) / matchupEdges.length : 0,
    championBaseline,
  ];
}

function isValidMetadata(value: unknown): value is DraftOutcomeModelMetadata {
  const metadata = value as DraftOutcomeModelMetadata;
  return metadata?.schemaVersion === 1
    && metadata.modelType === 'causal-team-game-logistic-regression'
    && JSON.stringify(metadata.featureNames) === JSON.stringify(DRAFT_OUTCOME_FEATURES)
    && metadata.means?.length === DRAFT_OUTCOME_FEATURES.length
    && metadata.scales?.length === DRAFT_OUTCOME_FEATURES.length
    && metadata.weights?.length === DRAFT_OUTCOME_FEATURES.length + 1
    && metadata.scales.every((scale) => Number.isFinite(scale) && scale > 0)
    && metadata.means.every(Number.isFinite)
    && metadata.weights.every(Number.isFinite)
    && typeof metadata.deployment?.eligibleForOptionalRanking === 'boolean';
}

export function isOptionalOutcomeModelEligible(value: unknown): value is DraftOutcomeModelMetadata {
  return isValidMetadata(value) && value.deployment.eligibleForOptionalRanking;
}

export async function loadOptionalDraftOutcomeModel(
  baseUrl = '/grid-data/draft-outcome-model',
  fetcher: typeof fetch = fetch,
): Promise<OptionalModelLoadResult> {
  let metadata: DraftOutcomeModelMetadata;
  try {
    const response = await fetcher(`${baseUrl}/model_metadata.json`);
    if (!response.ok) return { status: 'unavailable', reason: 'No publicly deployed optional outcome model is available.' };
    const value: unknown = await response.json();
    if (!isValidMetadata(value)) return { status: 'error', reason: 'The model metadata has an unsupported schema or feature order.' };
    metadata = value;
  } catch {
    return { status: 'unavailable', reason: 'No publicly deployed optional outcome model is available.' };
  }
  if (!metadata.deployment.eligibleForOptionalRanking) {
    return { status: 'ineligible', reason: 'Walk-forward metrics did not clear the optional-ranking gate; standard recommendations remain active.' };
  }
  try {
    const modelResponse = await fetcher(`${baseUrl}/model.onnx`);
    if (!modelResponse.ok) return { status: 'unavailable', reason: 'The optional outcome model file is not deployed.' };
    const modelBytes = await modelResponse.arrayBuffer();
    const runtime = await import('onnxruntime-web');
    const session = await runtime.InferenceSession.create(modelBytes, { executionProviders: ['wasm'] }) as unknown as OnnxRuntimeSession;
    if (!session.inputNames.includes('features') || !session.outputNames.includes('probability')) {
      await session.release();
      return { status: 'error', reason: 'The ONNX input/output contract is not supported.' };
    }
    return {
      status: 'ready',
      reason: 'Walk-forward-gated ONNX outcome prior loaded; this is exploratory, not pick-confidence calibration.',
      model: {
        metadata,
        async scoreCandidates(input) {
          const side = input.state.userSide;
          const features = input.champions.map((champion) => normalizeDraftOutcomeFeatures(
            buildDraftOutcomeCandidateFeatures(input, champion, side),
            metadata.means,
            metadata.scales,
          ));
          const tensor = new runtime.Tensor('float32', Float32Array.from(features.flat()), [features.length, DRAFT_OUTCOME_FEATURES.length]);
          const output = await session.run({ features: tensor });
          const scores: Record<number, number> = {};
          input.champions.forEach(({ id }, index) => {
            const score = Number(output.probability.data[index]);
            if (Number.isFinite(score) && score >= 0 && score <= 1) scores[id] = score;
          });
          return scores;
        },
      },
    };
  } catch {
    return { status: 'error', reason: 'The optional ONNX outcome model could not be initialized.' };
  }
}