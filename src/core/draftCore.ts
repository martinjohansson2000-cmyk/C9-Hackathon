export type DraftCoreSide = 'blue' | 'red';
export type DraftCoreActionType = 'ban' | 'pick';

export interface DraftTurnDefinition {
  type: DraftCoreActionType;
  first: boolean;
}

export interface DraftTurn extends DraftTurnDefinition {
  side: DraftCoreSide;
  index: number;
}

export interface DraftActionValidationInput {
  sequenceNumber: number;
  type: string;
  side?: string;
  championId?: number;
}

export interface DraftActionValidationError {
  reason: 'actionCount' | 'teamOrder' | 'sequenceNumber' | 'actionType' | 'sideOrder' | 'unmappedChampion' | 'duplicateChampion' | 'invalidActionRecord';
  index?: number;
  expected?: string | number;
  actual?: string | number;
  championId?: number;
  actualCount?: number;
}

export const DRAFT_PRIORITY: readonly DraftTurnDefinition[] = [
  { type: 'ban', first: true },
  { type: 'ban', first: false },
  { type: 'ban', first: true },
  { type: 'ban', first: false },
  { type: 'ban', first: true },
  { type: 'ban', first: false },
  { type: 'pick', first: true },
  { type: 'pick', first: false },
  { type: 'pick', first: false },
  { type: 'pick', first: true },
  { type: 'pick', first: true },
  { type: 'pick', first: false },
  { type: 'ban', first: false },
  { type: 'ban', first: true },
  { type: 'ban', first: false },
  { type: 'ban', first: true },
  { type: 'pick', first: false },
  { type: 'pick', first: true },
  { type: 'pick', first: true },
  { type: 'pick', first: false },
];

export const DRAFT_ROLES = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'] as const;
export type DraftRole = typeof DRAFT_ROLES[number];

export function requireChampionCatalogIds(championIds: readonly number[]): number[] {
  if (!Array.isArray(championIds) || championIds.length === 0) {
    throw new RangeError('Champion catalog must be initialized with at least one champion ID');
  }
  if (championIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new RangeError('Champion catalog IDs must be positive safe integers');
  }
  if (new Set(championIds).size !== championIds.length) {
    throw new RangeError('Champion catalog IDs must be unique');
  }
  return [...championIds].sort((left, right) => left - right);
}

export function normalizeDraftRole(value: string): DraftRole | null {
  const role = ({ adc: 'Bot', bottom: 'Bot', middle: 'Mid' } as Record<string, DraftRole>)[value.toLowerCase()]
    || DRAFT_ROLES.find((candidate) => candidate.toLowerCase() === value.toLowerCase());
  return role || null;
}

/**
 * Maps one explicit GRID `PlayerRole` entry to a canonical lane. Accepts the
 * raw id/name/type strings GRID may send (e.g. `"top"`, `"TOP_LANE"`,
 * `"mid-lane"`) and refuses everything else — opaque UUID-style ids never
 * resolve to a lane, so an unknown role id stays `ROLE UNASSIGNED` instead
 * of being guessed from slot order or champion history.
 */
export function normalizeExplicitRoleId(value: unknown): DraftRole | null {
  const raw = typeof value === 'string'
    ? value
    : value && typeof value === 'object'
      ? ((value as { id?: unknown }).id ?? (value as { name?: unknown }).name ?? (value as { type?: unknown }).type)
      : undefined;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const direct = normalizeDraftRole(trimmed);
  if (direct) return direct;
  const token = trimmed.toLowerCase().replace(/^role[-_ ]/, '').replace(/[-_ ]?(lane|role)$/, '').trim();
  return token && token !== trimmed.toLowerCase() ? normalizeDraftRole(token) : null;
}

export function getDraftSequence(firstSide: DraftCoreSide = 'blue'): DraftTurn[] {
  if (firstSide !== 'blue' && firstSide !== 'red') throw new Error('Invalid first-selection side');
  const secondSide: DraftCoreSide = firstSide === 'blue' ? 'red' : 'blue';
  return DRAFT_PRIORITY.map(({ type, first }, index) => ({
    type,
    first,
    side: first ? firstSide : secondSide,
    index,
  }));
}

export function validateDraftActionSequence(
  actions: readonly DraftActionValidationInput[],
): DraftActionValidationError | undefined {
  if (actions.length !== DRAFT_PRIORITY.length) {
    return { reason: 'actionCount', actualCount: actions.length };
  }

  const firstSide = actions[6]?.side;
  if (firstSide !== 'blue' && firstSide !== 'red') {
    return { reason: 'teamOrder', index: 6, actual: firstSide };
  }

  const expectedOrder = getDraftSequence(firstSide);
  const usedChampions = new Set<number>();
  for (const [index, action] of actions.entries()) {
    if (action.sequenceNumber !== index + 1) {
      return { reason: 'sequenceNumber', index, expected: index + 1, actual: action.sequenceNumber };
    }
    if (action.type !== expectedOrder[index].type) {
      return { reason: 'actionType', index, expected: expectedOrder[index].type, actual: action.type };
    }
    if (action.side !== 'blue' && action.side !== 'red') {
      return { reason: 'teamOrder', index, actual: action.side };
    }
    if (action.side !== expectedOrder[index].side) {
      return { reason: 'sideOrder', index, expected: expectedOrder[index].side, actual: action.side };
    }
    if (!Number.isSafeInteger(action.championId) || (action.championId ?? 0) <= 0) {
      return { reason: 'unmappedChampion', index, actual: action.championId };
    }
    if (usedChampions.has(action.championId!)) {
      return { reason: 'duplicateChampion', index, championId: action.championId };
    }
    usedChampions.add(action.championId!);
  }

  return undefined;
}

export interface RoleAssignmentOption {
  role: string;
  score: number;
}

export interface RoleAssignmentSolution {
  roles: Array<string | null>;
  score: number;
}

export function enumerateRoleAssignments(
  optionsByItem: readonly (readonly RoleAssignmentOption[])[],
  roles: readonly string[] = DRAFT_ROLES,
  allowUnassigned = true,
): RoleAssignmentSolution[] {
  const solutions: RoleAssignmentSolution[] = [];
  const used = new Set<string>();
  const assignment: Array<string | null> = [];

  const visit = (itemIndex: number, score: number) => {
    if (itemIndex === optionsByItem.length) {
      solutions.push({ roles: [...assignment], score });
      return;
    }

    const options = optionsByItem[itemIndex]
      .filter(({ role, score: optionScore }) => roles.includes(role) && Number.isFinite(optionScore))
      .sort((a, b) => roles.indexOf(a.role) - roles.indexOf(b.role));
    for (const option of options) {
      if (used.has(option.role)) continue;
      used.add(option.role);
      assignment.push(option.role);
      visit(itemIndex + 1, score + option.score);
      assignment.pop();
      used.delete(option.role);
    }

    if (allowUnassigned) {
      assignment.push(null);
      visit(itemIndex + 1, score);
      assignment.pop();
    }
  };

  visit(0, 0);
  return solutions;
}

export interface DraftRoleState {
  open: string[];
  definitelyOpen: string[];
  flexible: string[];
  resolved: string[];
  openCount: number;
  flex: number;
  openProbabilities: Record<string, number>;
  openRoleAssignments: Array<{ openRoles: string[]; probability: number }>;
  assignmentCount: number;
}

export function resolveDraftRoleState(
  picks: number[],
  catalog: Record<number, { roles?: string[] }>,
  availableRoles?: string[],
  lockedRoles?: Record<number, string>,
): DraftRoleState {
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
    throw new TypeError('Draft role resolution requires an initialized champion catalog');
  }
  if (picks.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new RangeError('Draft role resolution requires valid picked champion IDs');
  }
  if (picks.length) {
    const catalogIds = requireChampionCatalogIds(Object.keys(catalog).map(Number));
    const knownIds = new Set(catalogIds);
    const unknownPick = picks.find((id) => !knownIds.has(id));
    if (unknownPick !== undefined) {
      throw new RangeError(`Picked champion ${unknownPick} is missing from the initialized champion catalog`);
    }
  }
  const requestedRoles = [...new Set((availableRoles || []).map((role) => normalizeDraftRole(role))
    .filter((role): role is DraftRole => Boolean(role)))];
  const roles: string[] = requestedRoles.length ? requestedRoles : [...DRAFT_ROLES];
  const lockedRoleCounts = new Map<string, number>();
  for (const id of picks) {
    const role = lockedRoles?.[id] ? normalizeDraftRole(lockedRoles[id]) : null;
    if (role && roles.includes(role)) lockedRoleCounts.set(role, (lockedRoleCounts.get(role) || 0) + 1);
  }

  const optionsByItem = picks.map((id) => {
    const assignedRole = lockedRoles?.[id] ? normalizeDraftRole(lockedRoles[id]) : null;
    const fixedRole = assignedRole && lockedRoleCounts.get(assignedRole) === 1 && roles.includes(assignedRole)
      ? assignedRole
      : null;
    const viableRoles = fixedRole
      ? [fixedRole]
      : [...new Set((catalog[id]?.roles || []).map((role) => normalizeDraftRole(role)).filter((role): role is DraftRole => Boolean(role)))];
    const viable = viableRoles.filter((role) => roles.includes(role)).map((role) => ({ role, score: 0 }));
    return viable.length ? viable : [];
  });
  const assignments = enumerateRoleAssignments(optionsByItem, roles, true);
  const maximumCoverage = Math.max(0, ...assignments.map(({ roles: assignment }) => assignment.filter(Boolean).length));
  const best = assignments.filter(({ roles: assignment }) => assignment.filter(Boolean).length === maximumCoverage);
  const openProbabilities = Object.fromEntries(roles.map((role) => [role, 0])) as Record<string, number>;
  const openAssignments = new Map<string, { openRoles: string[]; count: number }>();
  const denominator = best.length || 1;
  for (const assignment of best) {
    const openRoles = roles.filter((role) => !assignment.roles.includes(role));
    const key = openRoles.join('|');
    const entry = openAssignments.get(key) || { openRoles, count: 0 };
    entry.count += 1;
    openAssignments.set(key, entry);
    for (const role of roles) {
      if (openRoles.includes(role)) openProbabilities[role] += 1 / denominator;
    }
  }
  const open = roles.filter((role) => openProbabilities[role] > 1e-9);
  const definitelyOpen = open.filter((role) => openProbabilities[role] >= 1 - 1e-9);
  const flexible = open.filter((role) => !definitelyOpen.includes(role));
  const resolved = roles.filter((role) => openProbabilities[role] <= 1e-9);
  return {
    open,
    definitelyOpen,
    flexible,
    resolved,
    openCount: roles.length - maximumCoverage,
    flex: flexible.length,
    openProbabilities,
    openRoleAssignments: [...openAssignments.values()].map(({ openRoles, count }) => ({
      openRoles,
      probability: count / denominator,
    })),
    assignmentCount: best.length,
  };
}

export function getCandidateRoleFitProbability(roleState: DraftRoleState, candidateRoles: string[]): number {
  const normalized = new Set(candidateRoles.map((role) => normalizeDraftRole(role) || role));
  return roleState.openRoleAssignments.reduce((sum, assignment) =>
    sum + (assignment.openRoles.some((role) => normalized.has(role)) ? assignment.probability : 0), 0);
}

export interface SerializedDraftTurnState {
  stepIndex: number;
  firstSide: DraftCoreSide;
  picks: Record<DraftCoreSide, number[]>;
  bans: Record<DraftCoreSide, number[]>;
  unavailableChampions?: number[];
  fearlessPool?: number[] | null;
}

export interface SerializedDraftAction {
  type: DraftCoreActionType;
  side: DraftCoreSide;
  championId: number;
}

export type DraftTransitionError = 'draft-complete' | 'wrong-action' | 'invalid-champion' | 'unavailable-champion' | 'fearless-restricted';

export type DraftTransitionResult =
  | { ok: true; state: SerializedDraftTurnState }
  | { ok: false; state: SerializedDraftTurnState; error: DraftTransitionError };

export function applyDraftTurnAction(
  state: SerializedDraftTurnState,
  action: SerializedDraftAction,
): DraftTransitionResult {
  const turn = getDraftSequence(state.firstSide)[state.stepIndex];
  const unchanged: SerializedDraftTurnState = {
    ...state,
    picks: { blue: [...state.picks.blue], red: [...state.picks.red] },
    bans: { blue: [...state.bans.blue], red: [...state.bans.red] },
    unavailableChampions: [...(state.unavailableChampions || [])],
    fearlessPool: state.fearlessPool === undefined || state.fearlessPool === null ? state.fearlessPool ?? null : [...state.fearlessPool],
  };
  if (!turn) return { ok: false, state: unchanged, error: 'draft-complete' };
  if (turn.type !== action.type || turn.side !== action.side) return { ok: false, state: unchanged, error: 'wrong-action' };
  if (!Number.isSafeInteger(action.championId) || action.championId <= 0) return { ok: false, state: unchanged, error: 'invalid-champion' };
  if (state.fearlessPool !== undefined && state.fearlessPool !== null && !state.fearlessPool.includes(action.championId)) {
    return { ok: false, state: unchanged, error: 'fearless-restricted' };
  }
  const used = new Set([
    ...(state.unavailableChampions || []),
    ...state.picks.blue, ...state.picks.red,
    ...state.bans.blue, ...state.bans.red,
  ]);
  if (used.has(action.championId)) return { ok: false, state: unchanged, error: 'unavailable-champion' };

  const next: SerializedDraftTurnState = {
    ...unchanged,
    stepIndex: state.stepIndex + 1,
    unavailableChampions: [...used, action.championId],
  };
  if (action.type === 'pick') next.picks[action.side] = [...next.picks[action.side], action.championId];
  else next.bans[action.side] = [...next.bans[action.side], action.championId];
  return { ok: true, state: next };
}

export function empiricalBayesMean(successes: number, trials: number, priorMean = 0.5, priorWeight = 4): number {
  if (![successes, trials, priorMean, priorWeight].every(Number.isFinite)
    || successes < 0 || trials < 0 || successes > trials || priorMean < 0 || priorMean > 1 || priorWeight < 0) {
    throw new RangeError('Invalid empirical Bayes inputs');
  }
  const denominator = trials + priorWeight;
  return denominator === 0 ? priorMean : (successes + priorMean * priorWeight) / denominator;
}

export function shrinkMean(sampleMean: number, sampleCount: number, priorMean: number, priorWeight: number): number {
  if (![sampleMean, sampleCount, priorMean, priorWeight].every(Number.isFinite)
    || sampleCount < 0 || priorWeight < 0) {
    throw new RangeError('Invalid mean-shrinkage inputs');
  }
  const denominator = sampleCount + priorWeight;
  return denominator === 0 ? priorMean : (sampleMean * sampleCount + priorMean * priorWeight) / denominator;
}

export function rerankCandidateSet<T>(
  ranked: readonly T[],
  isIntentPreserving: (candidate: T) => boolean,
  limit = 3,
): T[] {
  if (limit <= 0 || ranked.length === 0) return [];
  const selected: T[] = [ranked[0]];
  const remaining = ranked.slice(1);
  if (selected.length < limit && remaining.length) {
    const preserving = remaining.find(isIntentPreserving);
    selected.push(preserving || remaining[0]);
  }
  if (selected.length < limit) {
    const notSelected = remaining.filter((candidate) => !selected.includes(candidate));
    const pivot = notSelected.find((candidate) => !isIntentPreserving(candidate));
    if (pivot) selected.push(pivot);
  }
  for (const candidate of remaining) {
    if (selected.length >= limit) break;
    if (!selected.includes(candidate)) selected.push(candidate);
  }
  return selected;
}

export interface BeamSearchNode<State, Action> {
  state: State;
  actions: Action[];
  utility: number;
}

export function boundedBeamSearch<State, Action>(
  initial: readonly BeamSearchNode<State, Action>[],
  depth: number,
  width: number,
  expand: (node: BeamSearchNode<State, Action>, depth: number) => readonly BeamSearchNode<State, Action>[],
  preferHigherUtility: (depth: number) => boolean,
): BeamSearchNode<State, Action>[] {
  if (!Number.isSafeInteger(depth) || depth < 0 || !Number.isSafeInteger(width) || width < 1) {
    throw new RangeError('Beam depth must be non-negative and width must be positive');
  }
  let beam = [...initial];
  for (let level = 0; level < depth; level += 1) {
    const candidates = beam.flatMap((node) => expand(node, level));
    if (!candidates.length) break;
    if (candidates.some(({ utility }) => !Number.isFinite(utility))) {
      throw new RangeError('Beam search utilities must be finite');
    }
    const higherFirst = preferHigherUtility(level);
    candidates.sort((left, right) => higherFirst
      ? right.utility - left.utility
      : left.utility - right.utility);
    beam = candidates.slice(0, width);
  }
  return beam;
}

export interface WeightedScoreComponent {
  id: string;
  weight: number;
  value: number;
}

export interface ScoredComponent extends WeightedScoreComponent {
  scorePoints: number;
}

export function scoreWeightedComponents(
  components: readonly WeightedScoreComponent[],
  scale = 100,
): ScoredComponent[] {
  if (!Number.isFinite(scale) || scale < 0 || components.some(({ weight, value }) =>
    !Number.isFinite(weight) || weight < 0 || !Number.isFinite(value))) {
    throw new RangeError('Invalid weighted score component');
  }
  return components.map((component) => ({
    ...component,
    scorePoints: component.weight * component.value * scale,
  }));
}

export interface CounterfactualBanTargetInput {
  championId: number;
  playerPoolCount: number;
  openRoleFit: number;
}

export interface CounterfactualPickWindow {
  scores: Array<{ championId: number; score: number }>;
}

export interface CounterfactualBanTargetScore extends CounterfactualBanTargetInput {
  regret: number;
  opponentPickProbability: number;
  weightedRegret: number;
  normalizedRegret: number;
}

export function rankCounterfactualBanTargets(
  targets: readonly CounterfactualBanTargetInput[],
  pickWindows: readonly CounterfactualPickWindow[],
  priorWeight = 4,
  laterWindowWeight = 0.5,
): CounterfactualBanTargetScore[] {
  if (!targets.length) return [];
  const totalPoolUse = targets.reduce((sum, target) => sum + target.playerPoolCount, 0);
  const priorMean = 1 / targets.length;
  const probabilityWeights = targets.map((target) => {
    const poolProbability = empiricalBayesMean(target.playerPoolCount, totalPoolUse, priorMean, priorWeight);
    const roleFit = Math.max(0, Math.min(1, target.openRoleFit));
    return poolProbability * (0.25 + 0.75 * roleFit);
  });
  const probabilityTotal = probabilityWeights.reduce((sum, weight) => sum + weight, 0);
  const probabilities = probabilityWeights.map((weight) => probabilityTotal > 0 ? weight / probabilityTotal : 1 / targets.length);
  const rawRegrets = targets.map((target) => pickWindows.reduce((sum, window, index) => {
    const availableScore = Math.max(-Infinity, ...window.scores.map(({ score }) => score));
    const withoutScore = Math.max(-Infinity, ...window.scores
      .filter(({ championId }) => championId !== target.championId)
      .map(({ score }) => score));
    if (!Number.isFinite(availableScore)) return sum;
    const loss = Number.isFinite(withoutScore) ? Math.max(0, availableScore - withoutScore) : Math.max(0, availableScore);
    return sum + loss * (index === 0 ? 1 : laterWindowWeight);
  }, 0));
  const weightedRegrets = rawRegrets.map((regret, index) => regret * probabilities[index]);
  const maximum = Math.max(0, ...weightedRegrets);
  return targets.map((target, index) => ({
    ...target,
    regret: rawRegrets[index],
    opponentPickProbability: probabilities[index],
    weightedRegret: weightedRegrets[index],
    normalizedRegret: maximum > 0 ? weightedRegrets[index] / maximum : 0,
  }));
}

export const POLICY_FEATURE_COUNT = 23;
export const DRAFT_POLICY_FEATURES = [
  { id: 'league-pick-frequency', label: 'League pick frequency' },
  { id: 'patch-pick-frequency', label: 'Patch pick frequency' },
  { id: 'draft-step-frequency', label: 'Draft-step frequency' },
  { id: 'team-pick-tendency', label: 'Team pick tendency' },
  { id: 'player-champion-frequency', label: 'Player champion frequency' },
  { id: 'player-win-specialty', label: 'Player win specialty' },
  { id: 'role-eligibility', label: 'Role eligibility' },
  { id: 'role-flexibility', label: 'Role flexibility' },
  { id: 'side-preference', label: 'Side preference' },
  { id: 'first-pick-preference', label: 'First-pick preference' },
  { id: 'champion-gold-profile', label: 'Champion gold@15 profile' },
  { id: 'champion-tower-profile', label: 'Champion tower@15 profile' },
  { id: 'champion-dragon-profile', label: 'Champion dragon@20 profile' },
  { id: 'champion-baron-profile', label: 'Champion Baron profile' },
  { id: 'player-outcome-delta', label: 'Player outcome delta' },
  { id: 'champion-survival', label: 'Champion survival / urgency' },
  { id: 'regional-pick-frequency', label: 'Regional pick frequency' },
  { id: 'pick-position-frequency', label: 'Side-specific pick-position frequency' },
  { id: 'ally-pair-frequency', label: 'Ally champion-pair frequency' },
  { id: 'enemy-pair-frequency', label: 'Enemy champion-pair frequency' },
  { id: 'role-conditioned-ally-pair-frequency', label: 'Role-conditioned ally-pair frequency' },
  { id: 'patch-conditioned-ally-pair-frequency', label: 'Patch-conditioned ally-pair frequency' },
  { id: 'ally-trio-frequency', label: 'Ally-trio frequency' },
] as const;

export interface DraftPolicyRow {
  action_type: 'ban' | 'pick';
  step_index: number;
  game_number: number;
  patch: string;
  date?: string;
  acting_team_id: string;
  opposing_team_id: string;
  side: 'blue' | 'red';
  first_pick: boolean;
  unavailable_champs: number[];
  picks?: Record<string, number[]>;
  open_role_slots?: Record<string, string[]>;
  definitely_open_role_slots?: Record<string, string[]>;
  flexible_role_slots?: Record<string, string[]>;
  open_role_probabilities?: Record<string, Record<string, number>>;
  open_role_count?: Record<string, number>;
  flex_count?: Record<string, number>;
  rosters?: Record<string, string[]>;
  outcomeSignals?: Record<number, Partial<Record<(typeof DRAFT_POLICY_FEATURES)[number]['id'], number>>>;
  survivalSignals?: Record<number, number>;
  region?: string;
}

export interface DraftPolicySnapshot {
  schemaVersion: 1;
  cutoffDate: string;
  cutoffDay: number;
  latestPatch: string;
  ids: number[];
  roles: Record<number, string[]>;
  weights: number[];
  counts: Record<string, number>;
  teams: string[];
  players: string[];
}

export interface DraftPolicyScoreModel {
  ids: number[];
  roles: Record<number, string[]>;
  weights: ArrayLike<number>;
  vector: (key: string) => ArrayLike<number>;
  count: (key: string) => number;
  featureMask?: readonly boolean[];
}

export interface DraftPolicyScore {
  champion: number;
  p: number;
  features: number[];
  interceptIndex: number;
  gameInterceptIndex: number;
  featureOffset: number;
}

export type DraftPolicyFeatureRows = ReadonlyArray<readonly number[]>;

const normalizedRole = (value: string) => (normalizeDraftRole(value) || value).toLowerCase();

export function getDraftPolicyRoleState(
  picks: number[],
  catalog: Record<number, {roles?: string[]}>,
  availableRoles?: string[],
  lockedRoles?: Record<number, string>,
) {
  return resolveDraftRoleState(picks, catalog, availableRoles, lockedRoles);
}

export function prepareDraftPolicyFeatureRows(
  row: DraftPolicyRow,
  model: DraftPolicyScoreModel,
  neutral = false,
): DraftPolicyFeatureRows {
  const { ids } = model;
  requireChampionCatalogIds(ids);
  const target = row.action_type === 'ban' ? row.opposing_team_id : row.acting_team_id;
  const slots = new Set((row.open_role_slots?.[target] || []).map(normalizedRole));
  const openRoleProbabilities = Object.fromEntries(
    Object.entries(row.open_role_probabilities?.[target] || {}).map(([role, probability]) => [normalizedRole(role), probability]),
  );
  const roster = neutral ? [] : row.rosters?.[target] || [];
  const blocked = new Set(row.unavailable_champs);
  const action = row.action_type;
  const league = model.vector(action);
  const patch = model.vector(`patch:${row.patch}:${action}`);
  const regional = row.region && row.region !== 'unknown' ? model.vector(`region:${row.region}:${action}`) : [];
  const pickPosition = action === 'pick'
    ? model.vector(`pickpos:${row.side}:${Math.min(5,(row.picks?.[row.acting_team_id]?.length || 0)+1)}:pick`)
    : [];
  const allyPairs = action === 'pick' ? (row.picks?.[row.acting_team_id] || []).map(id => model.vector(`allypair:${id}:pick`)) : [];
  const enemyPairs = action === 'pick' ? (row.picks?.[row.opposing_team_id] || []).map(id => model.vector(`enemypair:${id}:pick`)) : [];
  const allyPatchPairs = action === 'pick' ? (row.picks?.[row.acting_team_id] || []).map(id => model.vector(`allypatch:${row.patch}:${id}:pick`)) : [];
  const openRoles = new Set((row.open_role_slots?.[row.acting_team_id] || []).map(normalizedRole));
  const allyRolePairs = action === 'pick' ? (row.picks?.[row.acting_team_id] || []).flatMap(ally =>
    [...openRoles].map(role => ({role,vector:model.vector(`allyrole:${role}:${ally}:pick`)}))) : [];
  const allyPicks = row.picks?.[row.acting_team_id] || [];
  const allyTrios = action === 'pick' ? allyPicks.flatMap((first,index) => allyPicks.slice(index+1).map(second =>
    model.vector(`allytrio:${Math.min(first,second)}:${Math.max(first,second)}:pick`))) : [];
  const step = model.vector(`step:${row.step_index}`);
  const team = neutral ? [] : model.vector(`team:${row.acting_team_id}:${action}`);
  const bySide = model.vector(`side:${row.side}:${action}`);
  const byPriority = model.vector(`priority:${Number(row.first_pick)}:${action}`);
  const players = roster.map((id) => [
    model.vector(`player:${id}`),
    model.vector(`win:player:${id}`),
    model.vector(`result:player:${id}`),
  ]);
  const leagueTotal = model.count(`total:${action}`);
  const teamTotal = neutral ? 0 : model.count(`teamtotal:${row.acting_team_id}:${action}`);
  const featureRows: number[][] = [];

  for (let i = 0; i < ids.length; i += 1) {
    const champion = ids[i];
    if (blocked.has(champion)) {
      featureRows.push([]);
      continue;
    }
    let plays = 0;
    let comfort = 0;
    for (const [seen, wins, results] of players) {
      if (seen[i] > plays) {
        plays = seen[i];
        comfort = empiricalBayesMean(wins[i], results[i], 0.5, 4) - 0.5;
      }
    }
    const championRoles = (model.roles[champion] || []).map(normalizedRole);
    const fits = championRoles.filter((role) => slots.has(role)).length;
    const expectedRoleFits = championRoles.reduce((sum, role) =>
      sum + (openRoleProbabilities[role] ?? Number(slots.has(role))), 0);
    const leagueRate = (league[i] + 0.1) / (leagueTotal + 0.1 * ids.length);
    const teamRate = neutral ? leagueRate : (team[i] + 4 * leagueRate) / (teamTotal + 4);
    const rawFeatures = [
      Math.log1p(league[i] / 2),
      Math.log1p(patch[i] / 2),
      Math.log1p(step[i] / 4),
      neutral ? 0 : Math.log(teamRate / leagueRate),
      Math.log1p(plays / 2),
      comfort,
      Number(fits > 0),
      Math.min(expectedRoleFits || fits, 2) / (1 + (row.flex_count?.[target] || 0)),
      Math.log1p(bySide[i] / 6),
      Math.log1p(byPriority[i] / 6),
      row.outcomeSignals?.[champion]?.['champion-gold-profile'] || 0,
      row.outcomeSignals?.[champion]?.['champion-tower-profile'] || 0,
      row.outcomeSignals?.[champion]?.['champion-dragon-profile'] || 0,
      row.outcomeSignals?.[champion]?.['champion-baron-profile'] || 0,
      row.outcomeSignals?.[champion]?.['player-outcome-delta'] || 0,
      row.survivalSignals?.[champion] || 0,
      regional.length ? Math.log1p(regional[i] / 2) : 0,
      pickPosition.length ? Math.log1p(pickPosition[i] / 2) : 0,
      allyPairs.length ? Math.log1p(allyPairs.reduce((sum, vector) => sum + vector[i], 0) / (2*allyPairs.length)) : 0,
      enemyPairs.length ? Math.log1p(enemyPairs.reduce((sum, vector) => sum + vector[i], 0) / (2*enemyPairs.length)) : 0,
      allyRolePairs.filter(item => (model.roles[champion] || []).map(normalizedRole).includes(item.role)).length
        ? Math.log1p(allyRolePairs.filter(item => (model.roles[champion] || []).map(normalizedRole).includes(item.role)).reduce((sum,item) => sum+item.vector[i],0)
          / (2*allyRolePairs.filter(item => (model.roles[champion] || []).map(normalizedRole).includes(item.role)).length)) : 0,
      allyPatchPairs.length ? Math.log1p(allyPatchPairs.reduce((sum,vector) => sum+vector[i],0)/(2*allyPatchPairs.length)) : 0,
      allyTrios.length ? Math.log1p(allyTrios.reduce((sum,vector) => sum+vector[i],0)/(2*allyTrios.length)) : 0,
    ];
    featureRows.push(rawFeatures);
  }

  return featureRows;
}

export function scoreDraftPolicy(
  row: DraftPolicyRow,
  model: DraftPolicyScoreModel,
  neutral = false,
  preparedFeatureRows?: DraftPolicyFeatureRows,
): DraftPolicyScore[] {
  const { ids, weights } = model;
  requireChampionCatalogIds(ids);
  const featureRows = preparedFeatureRows || prepareDraftPolicyFeatureRows(row, model, neutral);
  if (featureRows.length !== ids.length) throw new RangeError('Prepared policy features do not match the candidate catalog');
  const featureOffset = row.action_type === 'ban' ? 0 : POLICY_FEATURE_COUNT;
  const interceptOffset = 2 * POLICY_FEATURE_COUNT;
  const gameInterceptOffset = interceptOffset + 20 * ids.length;
  const gameIndex = Math.min(4, Math.max(0, (row.game_number || 1) - 1));
  const interceptIndex = interceptOffset + row.step_index * ids.length;
  const gameInterceptIndex = gameInterceptOffset + gameIndex * ids.length;
  const blocked = new Set(row.unavailable_champs);
  const scores: DraftPolicyScore[] = [];
  let max = -Infinity;

  for (let i = 0; i < ids.length; i += 1) {
    const champion = ids[i];
    if (blocked.has(champion)) continue;
    const rawFeatures = featureRows[i];
    const features = rawFeatures.map((value, index) => model.featureMask?.[index] === false ? 0 : value);
    let score = weights[interceptIndex + i] + weights[gameInterceptIndex + i];
    for (let j = 0; j < features.length; j += 1) score += weights[featureOffset + j] * features[j];
    max = Math.max(max, score);
    scores.push({ champion, p: score, features, interceptIndex: interceptIndex + i, gameInterceptIndex: gameInterceptIndex + i, featureOffset });
  }

  if (!scores.length) return [];
  let sum = 0;
  for (const item of scores) sum += item.p = Math.exp(item.p - max);
  for (const item of scores) item.p /= sum;
  return scores;
}

export function scoreDraftPolicySnapshot(
  row: DraftPolicyRow,
  snapshot: DraftPolicySnapshot,
  neutral = false,
): DraftPolicyScore[] {
  if (snapshot.schemaVersion !== 1 || !Number.isFinite(snapshot.cutoffDay)) return [];
  requireChampionCatalogIds(snapshot.ids);
  const date = row.date || new Date().toISOString();
  const queryDay = Math.floor(Date.parse(date) / 86400000);
  const decay = 2 ** (-Math.max(0, queryDay - snapshot.cutoffDay - 1) / 60);
  const knownPatches = new Set(Object.keys(snapshot.counts)
    .filter((key) => key.startsWith('patch:'))
    .map((key) => key.split(':')[1]));
  const effectiveRow = knownPatches.has(row.patch) ? row : { ...row, patch: snapshot.latestPatch };
  const model: DraftPolicyScoreModel = {
    ids: snapshot.ids,
    roles: snapshot.roles,
    weights: snapshot.weights,
    vector: (key) => snapshot.ids.map((id) => (snapshot.counts[`${key}:${id}`] || 0) * decay),
    count: (key) => (snapshot.counts[key] || 0) * decay,
  };
  return scoreDraftPolicy(effectiveRow, model, neutral);
}