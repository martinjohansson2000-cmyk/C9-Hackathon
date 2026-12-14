import { createReadStream } from 'node:fs';
import { createZstdDecompress } from 'node:zlib';
import { createInterface } from 'node:readline';
import { getObjectiveKind } from './buildDraftTurnIndex.mjs';

const MAX_PLAUSIBLE_GAME_SECONDS = 3 * 60 * 60;

export function classifyGridEvent(event) {
  const type = typeof event?.type === 'string' ? event.type : '';
  if (['player-killed-player', 'game-killed-player', 'team-killed-player'].includes(type)) return 'kill';
  if (/destroy(?:ed)?-tower|destroyTurretPlate/i.test(type)) return 'tower';
  if (/npcRespawnClock/i.test(type)) return 'objective';
  const objective = getObjectiveKind(type, event?.target?.id);
  if (objective === 'tower') return 'tower';
  if (objective) return 'objective';
  if (/increaseLevel|level-up/i.test(type)) return 'level';
  if (/used-ability|cast-ability/i.test(type)) return 'ability';
  if (/respawn/i.test(type)) return 'respawn';
  return null;
}

function finiteSeconds(...values) {
  const value = values.find((candidate) => typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0);
  return value !== undefined && value <= MAX_PLAUSIBLE_GAME_SECONDS ? value : undefined;
}

function eventClock(transaction, event) {
  return finiteSeconds(
    event?.gameSeconds,
    event?.clock?.currentSeconds,
    event?.actor?.state?.clock?.currentSeconds,
    event?.target?.state?.clock?.currentSeconds,
    event?.actor?.state?.gameClock?.currentSeconds,
    event?.target?.state?.gameClock?.currentSeconds,
    transaction?.gameSeconds,
  );
}

function explicitGameIds(transaction, event) {
  const ids = new Set();
  for (const candidate of [
    transaction?.gameId,
    event?.gameId,
    event?.game?.id,
    event?.state?.gameId,
    event?.actor?.state?.gameId,
    event?.actor?.state?.game?.id,
    event?.target?.state?.gameId,
    event?.target?.state?.game?.id,
    event?.target?.type === 'game' ? event.target.id : undefined,
    event?.actor?.type === 'game' ? event.actor.id : undefined,
  ]) {
    if (candidate !== undefined && candidate !== null && String(candidate).trim()) ids.add(String(candidate));
  }
  return ids;
}

function stateGameIds(state) {
  return Array.isArray(state?.games)
    ? state.games.flatMap((game) => game?.id === undefined ? [] : [{ id: String(game.id), game }])
    : [];
}

function stateForReplay(event) {
  if (event?.seriesState && typeof event.seriesState === 'object' && Array.isArray(event.seriesState.games)) {
    return event.seriesState;
  }
  if (event?.includesFullState === true && event.state && typeof event.state === 'object' && Array.isArray(event.state.games)) {
    return event.state;
  }
  return undefined;
}

function logEventId(transaction, event, eventIndex) {
  const transactionId = transaction?.id ?? transaction?.sequenceNumber ?? transaction?.sessionSequenceNumber ?? 'transaction';
  const eventId = event?.id ?? `${event?.type ?? 'event'}-${eventIndex}`;
  return `${String(transactionId)}:${String(eventId)}`;
}

function transactionMetadata(transaction) {
  return {
    ...(transaction.id !== undefined ? { id: String(transaction.id) } : {}),
    ...(transaction.correlationId !== undefined ? { correlationId: String(transaction.correlationId) } : {}),
    ...(typeof transaction.occurredAt === 'string' ? { occurredAt: transaction.occurredAt } : {}),
    ...(typeof transaction.publishedAt === 'string' ? { publishedAt: transaction.publishedAt } : {}),
    ...(Number.isSafeInteger(transaction.sequenceNumber) ? { sequenceNumber: transaction.sequenceNumber } : {}),
    ...(Number.isSafeInteger(transaction.sessionSequenceNumber) ? { sessionSequenceNumber: transaction.sessionSequenceNumber } : {}),
  };
}

function slimEventEntity(entity) {
  if (!entity || typeof entity !== 'object') return undefined;
  const state = entity.state && typeof entity.state === 'object' ? entity.state : undefined;
  return {
    ...(entity.id !== undefined ? { id: String(entity.id) } : {}),
    ...(typeof entity.name === 'string' ? { name: entity.name } : {}),
    ...((entity.teamId ?? state?.teamId) !== undefined ? { teamId: String(entity.teamId ?? state.teamId) } : {}),
    ...((entity.side ?? state?.side) === 'blue' || (entity.side ?? state?.side) === 'red' ? { side: entity.side ?? state.side } : {}),
    ...(state ? { state: {
      ...(state.teamId !== undefined ? { teamId: String(state.teamId) } : {}),
      ...(state.side === 'blue' || state.side === 'red' ? { side: state.side } : {}),
      ...(state.clock && typeof state.clock === 'object' ? { clock: { currentSeconds: state.clock.currentSeconds } } : {}),
    } } : {}),
  };
}

function slimFullState(state, seriesId) {
  return {
    ...(state.id !== undefined ? { id: String(state.id) } : { id: String(seriesId) }),
    ...(state.startedAt !== undefined ? { startedAt: state.startedAt } : {}),
    ...(state.started !== undefined ? { started: state.started } : {}),
    ...(state.finished !== undefined ? { finished: state.finished } : {}),
    games: state.games,
  };
}

/** Normalize File Download transactions without ever promoting state deltas to absolute observations. */
export function normalizeGridFileDownloadTransaction(transaction, { seriesId, lineNumber = 1 } = {}) {
  if (!transaction || typeof transaction !== 'object' || Array.isArray(transaction)) {
    throw new TypeError(`GRID File Download line ${lineNumber} must contain a transaction object`);
  }
  if (transaction.seriesId !== undefined && String(transaction.seriesId) !== String(seriesId)) {
    throw new Error(`GRID File Download line ${lineNumber} belongs to series ${String(transaction.seriesId)}, expected ${String(seriesId)}`);
  }
  const byGame = new Map();
  const sourceEvents = Array.isArray(transaction.events) ? transaction.events : [];
  for (const [eventIndex, event] of sourceEvents.entries()) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) continue;
    const type = typeof event.type === 'string' ? event.type : '';
    const absoluteState = stateForReplay(event);
    const absoluteGames = stateGameIds(absoluteState);
    const deltaGames = stateGameIds(event.seriesStateDelta);
    const explicitIds = explicitGameIds(transaction, event);
    let targetGameIds = explicitIds;

    if (targetGameIds.size === 0) {
      const stateCandidates = absoluteGames.length ? absoluteGames : deltaGames;
      if (stateCandidates.length === 1) targetGameIds = new Set([stateCandidates[0].id]);
      else {
        const eventSeconds = eventClock(transaction, event);
        const matchingClockGames = stateCandidates.filter(({ game }) => eventSeconds !== undefined
          && game?.clock?.currentSeconds === eventSeconds);
        if (matchingClockGames.length === 1) targetGameIds = new Set([matchingClockGames[0].id]);
      }
    }

    const relevantIds = new Set([...targetGameIds, ...absoluteGames.map(({ id }) => id)]);
    for (const gameId of relevantIds) {
      const seconds = eventClock(transaction, event);
      const record = byGame.get(gameId) ?? { envelopes: [], events: [] };
      const eventHasAbsoluteState = absoluteState && absoluteGames.some(({ id }) => id === gameId);
      const { state: rawState, ...eventWithoutRawState } = event;
      const envelopeEvent = {
        ...eventWithoutRawState,
        ...(eventHasAbsoluteState ? { seriesState: slimFullState(absoluteState, seriesId) } : rawState ? { state: rawState } : {}),
        type: type || 'grid-file-download-event',
        gameId,
        ...(Number.isSafeInteger(event.sequenceNumber) ? {} : Number.isSafeInteger(transaction.sequenceNumber) ? { sequenceNumber: transaction.sequenceNumber } : {}),
        ...(seconds !== undefined ? { gameSeconds: seconds } : {}),
      };
      record.envelopes.push({ ...transactionMetadata(transaction), events: [envelopeEvent] });
      const category = classifyGridEvent(event);
      if (targetGameIds.has(gameId) && category && seconds !== undefined) {
        const actor = slimEventEntity(event.actor);
        const target = slimEventEntity(event.target);
        const actorId = actor?.id;
        const targetId = target?.id;
        const actorTeamId = actor?.teamId;
        const targetTeamId = target?.teamId;
        const actorSide = actor?.side;
        const targetSide = target?.side;
        record.events.push({
          id: `${gameId}:${logEventId(transaction, event, eventIndex)}`,
          gameSeconds: seconds,
          ...(typeof transaction.occurredAt === 'string' ? { occurredAt: transaction.occurredAt } : {}),
          type,
          category,
          ...(actorId ? { actorId } : {}),
          ...(actorTeamId ? { actorTeamId } : {}),
          ...(actorSide ? { actorSide } : {}),
          ...(targetId ? { targetId } : {}),
          ...(targetTeamId ? { targetTeamId } : {}),
          ...(targetSide ? { targetSide } : {}),
          ...(event.teamId !== undefined ? { teamId: String(event.teamId) } : {}),
          ...(event.side === 'blue' || event.side === 'red' ? { teamSide: event.side } : {}),
        });
      }
      byGame.set(gameId, record);
    }
  }
  return byGame;
}

export async function parseGridFileDownloadJsonl(input, { seriesId, filePath } = {}) {
  if (!input || typeof input[Symbol.asyncIterator] !== 'function') throw new TypeError('A readable JSONL stream is required');
  const byGame = new Map();
  let lineNumber = 0;
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    lineNumber += 1;
    if (!line.trim()) continue;
    let transaction;
    try {
      transaction = JSON.parse(line);
    } catch {
      throw new Error(`Invalid GRID File Download JSON on line ${lineNumber}${filePath ? ` of ${filePath}` : ''}`);
    }
    const normalized = normalizeGridFileDownloadTransaction(transaction, { seriesId, lineNumber });
    for (const [gameId, addition] of normalized) {
      const record = byGame.get(gameId) ?? { envelopes: [], events: [] };
      record.envelopes.push(...addition.envelopes);
      record.events.push(...addition.events);
      byGame.set(gameId, record);
    }
  }
  return byGame;
}

// Local JSONL parsing is intentionally unthrottled: there is no HTTP file
// download path in this pipeline. The `fileDownload` bucket in gridRetry.mjs
// (20 req/min on both tiers) reserves pacing for any future HTTP download.
export async function readGridFileDownloadJsonl(path, options = {}) {
  const source = createReadStream(path);
  const input = path.endsWith('.zst') ? source.pipe(createZstdDecompress()) : source;
  try {
    return await parseGridFileDownloadJsonl(input, { ...options, filePath: path });
  } finally {
    input.destroy();
    source.destroy();
  }
}