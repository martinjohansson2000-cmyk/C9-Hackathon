import { applyDraftTurnAction, getDraftSequence } from '../core/draftCore.ts';
import type { SerializedDraftTurnState } from '../core/draftCore.ts';
import type { DraftAction, DraftState, TeamSide } from '../types/Draft.ts';
import type { DraftScenarioInput, DraftCandidateRanking } from './DraftScenarioPlanner.ts';
import { rankDraftCandidates } from './DraftScenarioPlanner.ts';

export interface DraftTreeSearchOptions {
  horizon?: number;
  iterations?: number;
  seed?: number;
}

export interface DraftTreeCandidate {
  id: string;
  action: { type: 'pick' | 'ban'; side: TeamSide; championId: number; championName: string };
  rank: number;
  heuristicScore: number;
  priorProbability: number;
  visits: number;
  meanValue: number;
  featureAttributions: DraftCandidateRanking['featureAttributions'];
  scoreContributions: DraftCandidateRanking['scoreContributions'];
  state: DraftState;
  children: DraftTreeCandidate[];
}

export interface DraftTreeSearchResult {
  horizon: number;
  iterations: number;
  branchWidth: number;
  opponentModel: 'planner-score heuristic prior';
  probabilityDisclaimer: string;
  rootCandidates: DraftTreeCandidate[];
  principalVariation: DraftTreeCandidate[];
}

export interface DraftAutopsyTurn {
  turn: number;
  side: TeamSide;
  type: 'pick' | 'ban';
  actualChampionId: number;
  actualChampionName: string;
  actualRank: number | null;
  actualScore: number | null;
  recommendedChampionId: number | null;
  recommendedChampionName: string | null;
  recommendedScore: number | null;
  heuristicScoreDelta: number | null;
  branches: DraftTreeCandidate[];
}

export interface DraftAutopsyResult {
  turns: DraftAutopsyTurn[];
  scoreBasis: 'planner heuristic points';
  outcomeProbabilityAvailable: false;
  note: string;
}

interface SearchNode {
  id: string;
  depth: number;
  serialized: SerializedDraftTurnState;
  draftState: DraftState;
  parentAction?: { type: 'pick' | 'ban'; side: TeamSide; championId: number; championName: string };
  rank?: number;
  heuristicScore?: number;
  priorProbability?: number;
  featureAttributions?: DraftCandidateRanking['featureAttributions'];
  scoreContributions?: DraftCandidateRanking['scoreContributions'];
  rootReward?: number;
  visits: number;
  valueSum: number;
  children: SearchNode[];
  expanded: boolean;
}

const MAX_TREE_DEPTH = 6;
const MAX_TREE_ITERATIONS = 240;
const AUTOPSY_ITERATIONS = 12;
const MAX_BRANCH_WIDTH = 3;

function serializeDraftState(state: DraftState): SerializedDraftTurnState {
  return {
    stepIndex: state.history.length,
    firstSide: state.firstSide,
    picks: {
      blue: state.picks.blue.map(({ championId }) => championId),
      red: state.picks.red.map(({ championId }) => championId),
    },
    bans: { blue: [...state.bans.blue], red: [...state.bans.red] },
    fearlessPool: state.fearlessPool,
  };
}

function stateAtTurn(state: DraftState, serialized: SerializedDraftTurnState, history: DraftAction[]): DraftState {
  const sequence = getDraftSequence(serialized.firstSide);
  const turn = sequence[serialized.stepIndex];
  const picks = { blue: serialized.picks.blue, red: serialized.picks.red };
  const phase = turn?.type || 'complete';
  const side = turn?.side || state.userSide;
  const oldPicks = { blue: state.picks.blue, red: state.picks.red };
  return {
    ...state,
    firstSide: serialized.firstSide,
    phase,
    side,
    picks: {
      blue: picks.blue.map((championId, index) => oldPicks.blue.find((pick) => pick.championId === championId)
        || { order: index + 1, championId, slot: index }),
      red: picks.red.map((championId, index) => oldPicks.red.find((pick) => pick.championId === championId)
        || { order: index + 1, championId, slot: index }),
    },
    bans: { blue: [...serialized.bans.blue], red: [...serialized.bans.red] },
    fearlessPool: serialized.fearlessPool ?? null,
    history: history.map((action) => ({ ...action })),
    redoStack: [],
    slotHistory: [],
    slotRedoStack: [],
    currentBanIndex: history.filter(({ type }) => type === 'ban').length,
    currentPickIndex: history.filter(({ type }) => type === 'pick').length,
  };
}

function normalizeStartingState(state: DraftState): DraftState | null {
  if (state.phase === 'complete') return null;
  if (state.phase === 'setup') {
    return {
      ...state,
      phase: 'ban',
      side: state.firstSide,
      history: [],
      redoStack: [],
      bans: { blue: [], red: [] },
      picks: { blue: [], red: [] },
      currentBanIndex: 0,
      currentPickIndex: 0,
    };
  }
  if (state.history.length !== state.picks.blue.length + state.picks.red.length + state.bans.blue.length + state.bans.red.length) return null;
  let replay: SerializedDraftTurnState = {
    stepIndex: 0,
    firstSide: state.firstSide,
    picks: { blue: [], red: [] },
    bans: { blue: [], red: [] },
    fearlessPool: state.fearlessPool,
  };
  for (const action of state.history) {
    const transition = applyDraftTurnAction(replay, action);
    if (!transition.ok) return null;
    replay = transition.state;
  }
  const sameIds = (left: number[], right: number[]) => left.length === right.length && left.every((id, index) => id === right[index]);
  if (!sameIds(replay.picks.blue, state.picks.blue.map(({ championId }) => championId))
    || !sameIds(replay.picks.red, state.picks.red.map(({ championId }) => championId))
    || !sameIds(replay.bans.blue, state.bans.blue)
    || !sameIds(replay.bans.red, state.bans.red)) return null;
  const nextTurn = getDraftSequence(state.firstSide)[state.history.length];
  return nextTurn && nextTurn.type === state.phase && nextTurn.side === state.side ? state : null;
}

function actorInput(input: DraftScenarioInput, state: DraftState, side: TeamSide): DraftScenarioInput {
  const samePerspective = side === input.state.userSide;
  return {
    ...input,
    state: { ...state, phase: state.phase === 'complete' || state.phase === 'setup' ? 'ban' : state.phase, side, userSide: side },
    userProfile: samePerspective ? input.userProfile : input.opponentProfile,
    opponentProfile: samePerspective ? input.opponentProfile : input.userProfile,
    userRoles: samePerspective ? input.userRoles : input.opponentRoles,
    opponentRoles: samePerspective ? input.opponentRoles : input.userRoles,
    userPlayerIds: samePerspective ? input.userPlayerIds : input.opponentPlayerIds,
    opponentPlayerIds: samePerspective ? input.opponentPlayerIds : input.userPlayerIds,
  };
}

function rankAt(input: DraftScenarioInput, state: DraftState): DraftCandidateRanking[] {
  const turn = getDraftSequence(state.firstSide)[state.history.length];
  if (!turn || (turn.type !== 'pick' && turn.type !== 'ban')) return [];
  return rankDraftCandidates(actorInput(input, { ...state, phase: turn.type, side: turn.side }, turn.side));
}

function probabilities(ranked: DraftCandidateRanking[]) {
  const top = ranked.slice(0, MAX_BRANCH_WIDTH);
  if (!top.length) return [];
  const max = top[0].score;
  const min = top[top.length - 1].score;
  const temperature = Math.max(1, (max - min) / 3);
  const weights = top.map(({ score }) => Math.exp(Math.max(-30, (score - max) / temperature)));
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  return top.map((entry, index) => ({ entry, probability: weights[index] / total }));
}

function normalizedReward(ranked: DraftCandidateRanking[], score: number): number {
  if (ranked.length <= 1) return 0;
  const values = ranked.map(({ score: value }) => value);
  const max = Math.max(...values);
  const min = Math.min(...values);
  if (max - min < 1e-8) return 0;
  return Math.max(-1, Math.min(1, ((score - min) / (max - min)) * 2 - 1));
}

function nextSerialized(node: SearchNode, type: 'pick' | 'ban', side: TeamSide, championId: number) {
  return applyDraftTurnAction(node.serialized, { type, side, championId });
}

function makeSearchNode(
  input: DraftScenarioInput,
  parent: SearchNode,
  entry: DraftCandidateRanking,
  rank: number,
  probability: number,
  rootSide: TeamSide,
  allRanked: DraftCandidateRanking[],
): SearchNode | null {
  const turn = getDraftSequence(parent.serialized.firstSide)[parent.serialized.stepIndex];
  if (!turn) return null;
  const transition = nextSerialized(parent, turn.type, turn.side, entry.champion.id);
  if (!transition.ok) return null;
  const action: DraftAction = {
    type: turn.type,
    side: turn.side,
    championId: entry.champion.id,
    slot: turn.type === 'pick' ? transition.state.picks[turn.side].length - 1 : undefined,
    timestamp: 0,
  };
  const history = [...parent.draftState.history, action];
  return {
    id: `${parent.id}.${rank}`,
    depth: parent.depth + 1,
    serialized: transition.state,
    draftState: stateAtTurn(input.state, transition.state, history),
    parentAction: { type: turn.type, side: turn.side, championId: entry.champion.id, championName: entry.champion.name },
    rank,
    heuristicScore: entry.score,
    priorProbability: probability,
    featureAttributions: entry.featureAttributions,
    scoreContributions: entry.scoreContributions,
    rootReward: normalizedReward(allRanked, entry.score) * (turn.side === rootSide ? 1 : -1),
    visits: 0,
    valueSum: 0,
    children: [],
    expanded: false,
  };
}

function seedRandom(seed: number) {
  let state = seed >>> 0 || 0x9e3779b9;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function expandNode(input: DraftScenarioInput, node: SearchNode, rootSide: TeamSide) {
  if (node.expanded) return;
  node.expanded = true;
  const ranked = rankAt(input, node.draftState);
  for (const [index, item] of probabilities(ranked).entries()) {
    const child = makeSearchNode(input, node, item.entry, index + 1, item.probability, rootSide, ranked);
    if (child) node.children.push(child);
  }
}

function selectChild(parent: SearchNode, rootSide: TeamSide): SearchNode | undefined {
  const actor = getDraftSequence(parent.serialized.firstSide)[parent.serialized.stepIndex]?.side || rootSide;
  const maximize = actor === rootSide ? 1 : -1;
  const parentLog = Math.log(Math.max(2, parent.visits));
  return parent.children.slice().sort((left, right) => {
    const value = (child: SearchNode) => child.visits === 0
      ? Number.POSITIVE_INFINITY
      : maximize * (child.valueSum / child.visits) + 1.35 * Math.sqrt(parentLog / child.visits);
    return value(right) - value(left) || (right.priorProbability || 0) - (left.priorProbability || 0);
  })[0];
}

function pickPriorChild(children: SearchNode[], random: () => number): SearchNode | undefined {
  if (!children.length) return undefined;
  const total = children.reduce((sum, child) => sum + (child.priorProbability || 0), 0);
  let cursor = random() * (total || children.length);
  for (const child of children) {
    cursor -= total ? child.priorProbability || 0 : 1;
    if (cursor <= 0) return child;
  }
  return children[children.length - 1];
}

function defaultSeed(input: DraftScenarioInput) {
  const value = JSON.stringify([
    input.state.gameNumber,
    input.state.firstSide,
    input.state.history.map(({ type, side, championId }) => [type, side, championId]),
  ]);
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return hash >>> 0;
}

function toPublicNode(node: SearchNode, remainingDepth: number): DraftTreeCandidate | null {
  if (!node.parentAction) return null;
  return {
    id: node.id,
    action: node.parentAction,
    rank: node.rank || 1,
    heuristicScore: node.heuristicScore || 0,
    priorProbability: node.priorProbability || 0,
    visits: node.visits,
    meanValue: node.visits ? node.valueSum / node.visits : 0,
    featureAttributions: node.featureAttributions!,
    scoreContributions: node.scoreContributions!,
    state: node.draftState,
    children: remainingDepth > 1
      ? node.children.map((child) => toPublicNode(child, remainingDepth - 1)).filter((child): child is DraftTreeCandidate => Boolean(child))
      : [],
  };
}

function bestVisitedChild(node: SearchNode): SearchNode | undefined {
  return node.children.slice().sort((left, right) => right.visits - left.visits
    || right.valueSum / Math.max(1, right.visits) - left.valueSum / Math.max(1, left.visits)
    || (right.priorProbability || 0) - (left.priorProbability || 0))[0];
}

export function runDraftTreeSearch(input: DraftScenarioInput, options: DraftTreeSearchOptions = {}): DraftTreeSearchResult | null {
  const startingState = normalizeStartingState(input.state);
  if (!startingState || !input.champions.length) return null;
  const horizon = Math.max(1, Math.min(MAX_TREE_DEPTH, Math.floor(options.horizon ?? 4)));
  const iterations = Math.max(1, Math.min(MAX_TREE_ITERATIONS, Math.floor(options.iterations ?? 96)));
  const serialized = serializeDraftState(startingState);
  const rootSide = getDraftSequence(serialized.firstSide)[serialized.stepIndex]?.side;
  if (!rootSide) return null;
  const root: SearchNode = {
    id: 'root',
    depth: 0,
    serialized,
    draftState: startingState,
    visits: 0,
    valueSum: 0,
    children: [],
    expanded: false,
  };
  expandNode(input, root, rootSide);
  if (!root.children.length) return null;
  const random = seedRandom(options.seed ?? defaultSeed(input));

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let node = root;
    const path = [root];
    let rewardTotal = 0;
    let rewardWeight = 0;
    let discount = 1;
    while (node.depth < horizon) {
      expandNode(input, node, rootSide);
      const child = selectChild(node, rootSide);
      if (!child) break;
      rewardTotal += discount * (child.rootReward || 0);
      rewardWeight += discount;
      discount *= 0.78;
      node = child;
      path.push(node);
      if (node.visits === 0) break;
    }

    let rolloutNode = node;
    while (rolloutNode.depth < horizon) {
      expandNode(input, rolloutNode, rootSide);
      const child = pickPriorChild(rolloutNode.children, random);
      if (!child) break;
      rewardTotal += discount * (child.rootReward || 0);
      rewardWeight += discount;
      discount *= 0.78;
      rolloutNode = child;
    }
    const value = rewardWeight ? rewardTotal / rewardWeight : 0;
    for (const visited of path) {
      visited.visits += 1;
      visited.valueSum += value;
    }
  }

  const rootCandidates = root.children.map((child) => toPublicNode(child, horizon)).filter((child): child is DraftTreeCandidate => Boolean(child));
  const principalVariation: DraftTreeCandidate[] = [];
  let variationParent = root;
  while (variationParent.depth < horizon) {
    expandNode(input, variationParent, rootSide);
    const best = bestVisitedChild(variationParent)
      || variationParent.children.slice().sort((left, right) => (right.priorProbability || 0) - (left.priorProbability || 0))[0];
    if (!best) break;
    const publicNode = toPublicNode(best, horizon - principalVariation.length);
    if (publicNode) principalVariation.push(publicNode);
    variationParent = best;
  }
  return {
    horizon,
    iterations,
    branchWidth: MAX_BRANCH_WIDTH,
    opponentModel: 'planner-score heuristic prior',
    probabilityDisclaimer: 'Branch percentages are a softmax of heuristic recommendation scores over the displayed top three. They are not trained opponent probabilities, win odds, or calibrated confidence.',
    rootCandidates,
    principalVariation,
  };
}

function replayPrefix(input: DraftScenarioInput, prefix: DraftAction[]): DraftState | null {
  let serialized: SerializedDraftTurnState = {
    stepIndex: 0,
    firstSide: input.state.firstSide,
    picks: { blue: [], red: [] },
    bans: { blue: [], red: [] },
    fearlessPool: input.state.fearlessPool,
  };
  const actions: DraftAction[] = [];
  for (const action of prefix) {
    const transition = applyDraftTurnAction(serialized, action);
    if (!transition.ok) return null;
    serialized = transition.state;
    actions.push({ ...action });
  }
  return stateAtTurn(input.state, serialized, actions);
}

export function runDraftAutopsy(input: DraftScenarioInput): DraftAutopsyResult | null {
  const actions = input.state.history;
  const sequence = getDraftSequence(input.state.firstSide);
  if (input.state.phase !== 'complete' || actions.length !== sequence.length || !input.champions.length) return null;
  const turns: DraftAutopsyTurn[] = [];
  for (let index = 0; index < actions.length; index += 1) {
    const actual = actions[index];
    const turn = sequence[index];
    if (!turn || turn.type !== actual.type || turn.side !== actual.side) return null;
    const prefixState = replayPrefix(input, actions.slice(0, index));
    if (!prefixState) return null;
    const remaining = Math.max(1, sequence.length - index);
    const search = runDraftTreeSearch({ ...input, state: prefixState }, {
      horizon: Math.min(4, remaining),
      iterations: AUTOPSY_ITERATIONS,
      seed: defaultSeed(input) + index * 7919,
    });
    if (!search) return null;
    const actionPool = search.rootCandidates;
    const actualCandidate = actionPool.find(({ action }) => action.championId === actual.championId);
    const bestCandidate = actionPool.slice().sort((left, right) => right.visits - left.visits
      || right.meanValue - left.meanValue
      || right.priorProbability - left.priorProbability)[0];
    const actualRanking = rankAt(input, prefixState);
    const actualScore = actualRanking.find(({ champion }) => champion.id === actual.championId)?.score ?? null;
    const recommended = bestCandidate;
    turns.push({
      turn: index + 1,
      side: actual.side,
      type: actual.type,
      actualChampionId: actual.championId,
      actualChampionName: input.champions.find(({ id }) => id === actual.championId)?.name || 'No data',
      actualRank: actualRanking.findIndex(({ champion }) => champion.id === actual.championId) >= 0
        ? actualRanking.findIndex(({ champion }) => champion.id === actual.championId) + 1
        : null,
      actualScore,
      recommendedChampionId: recommended?.action.championId ?? null,
      recommendedChampionName: recommended?.action.championName ?? null,
      recommendedScore: recommended?.heuristicScore ?? null,
      heuristicScoreDelta: actualScore !== null && recommended ? recommended.heuristicScore - actualScore : null,
      branches: actionPool,
    });
  }
  return {
    turns,
    scoreBasis: 'planner heuristic points',
    outcomeProbabilityAvailable: false,
    note: 'This is a counterfactual ranking diagnostic from the live draft heuristic. It is not a win-probability delta or proof that another action would have won. Current aggregate profile evidence may include the reviewed game, so this is not a leakage-free walk-forward evaluation.',
  };
}