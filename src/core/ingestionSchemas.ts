import { z } from 'zod';
import { parsePatchKey } from './patchMeta.ts';

export const PATCH_VERSION_PATTERN = /^v?(?:0\.\d+\.\d+\.\d+|1\.0\.0\.\d+[a-z]?|25\.S1\.[1-3]|\d{1,2}\.\d{1,2}[a-z]?(?:\.\d{1,5}){0,2})$/i;

export const PatchVersionSchema = z.string().trim()
  .regex(PATCH_VERSION_PATTERN, 'Expected a supported Riot patch identifier')
  .refine((patch) => parsePatchKey(patch) !== null, 'Patch identifier is not valid for its numbering era');

const CanonicalDraftRoleSchema = z.enum(['Top', 'Jungle', 'Mid', 'Bot', 'Support']);
export const DraftRoleSchema = z.string().trim().transform((role) => {
  const normalized = role.toLowerCase();
  return ({ adc: 'Bot', bottom: 'Bot', middle: 'Mid' } as Record<string, string>)[normalized]
    || CanonicalDraftRoleSchema.options.find((candidate) => candidate.toLowerCase() === normalized)
    || role;
}).pipe(CanonicalDraftRoleSchema);
export const DraftSideSchema = z.string().trim().transform((side) => side.toLowerCase()).pipe(z.enum(['blue', 'red']));
export const ChampionIdSchema = z.number().int().positive().safe();
export const PlayerIdentifierSchema = z.union([
  z.string().trim().min(1).max(128),
  z.number().int().positive().safe(),
]).transform(String);

export const MatchParticipantSchema = z.strictObject({
  summonerName: PlayerIdentifierSchema,
  championId: ChampionIdSchema,
  role: DraftRoleSchema,
  team: DraftSideSchema,
});

export const GridRosterRowSchema = z.strictObject({
  game_id: PlayerIdentifierSchema,
  player_id: PlayerIdentifierSchema,
  player_name: z.string().trim().max(128).optional(),
  team_id: PlayerIdentifierSchema,
  character_name: z.string().trim().min(1).max(128),
  title: z.string().optional(),
  participation_status: z.string().optional(),
  // Present only if the served roster export grows an explicit role
  // column; forwarded verbatim as roster-recorded provenance.
  role: z.string().trim().max(32).optional(),
});

export function parseGridRosterRow(record: unknown) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return GridRosterRowSchema.safeParse(record);
  const row = record as Record<string, unknown>;
  return GridRosterRowSchema.safeParse({
    game_id: row.game_id,
    player_id: row.player_id,
    player_name: row.player_name,
    team_id: row.team_id,
    character_name: row.character_name,
    title: row.title,
    participation_status: row.participation_status,
    role: row.role,
  });
}

export const MatchBanSchema = z.strictObject({
  championId: ChampionIdSchema,
  team: DraftSideSchema,
  pickTurn: z.number().int().min(1).max(20),
});

export const MatchPickSchema = z.strictObject({
  championId: ChampionIdSchema,
  team: DraftSideSchema,
  pickTurn: z.number().int().min(1).max(20),
});

export const MatchDataSchema = z.strictObject({
  matchId: z.string().trim().min(1).max(256),
  gameNumber: z.number().int().min(1).max(5),
  patch: PatchVersionSchema,
  region: z.string().trim().min(1),
  tier: z.string().trim().min(1),
  teams: z.strictObject({
    blue: z.string().trim().min(1),
    red: z.string().trim().min(1),
  }),
  participants: z.array(MatchParticipantSchema),
  bans: z.array(MatchBanSchema),
  picks: z.array(MatchPickSchema),
  winner: DraftSideSchema,
  duration: z.number().int().positive(),
  timestamp: z.number().int().nonnegative(),
});

export const SerializedDraftTurnStateSchema = z.strictObject({
  stepIndex: z.number().int().min(0).max(20),
  firstSide: DraftSideSchema,
  picks: z.strictObject({ blue: z.array(ChampionIdSchema), red: z.array(ChampionIdSchema) }),
  bans: z.strictObject({ blue: z.array(ChampionIdSchema), red: z.array(ChampionIdSchema) }),
  unavailableChampions: z.array(ChampionIdSchema).optional(),
  fearlessPool: z.array(ChampionIdSchema).nullable().optional(),
}).superRefine((state, context) => {
  const all = [...state.picks.blue, ...state.picks.red, ...state.bans.blue, ...state.bans.red];
  if (new Set(all).size !== all.length) {
    context.addIssue({ code: 'custom', message: 'A champion cannot be picked or banned more than once', path: ['picks'] });
  }
  if (state.stepIndex !== all.length) {
    context.addIssue({ code: 'custom', message: 'stepIndex must equal the number of recorded actions', path: ['stepIndex'] });
  }
  if (state.unavailableChampions) {
    const unavailable = new Set(state.unavailableChampions);
    if (unavailable.size !== state.unavailableChampions.length) {
      context.addIssue({ code: 'custom', message: 'unavailableChampions cannot contain duplicates', path: ['unavailableChampions'] });
    }
    if (all.some((championId) => !unavailable.has(championId))) {
      context.addIssue({ code: 'custom', message: 'unavailableChampions must include every current pick and ban', path: ['unavailableChampions'] });
    }
  }
});

export const DraftTurnActionSchema = z.strictObject({
  sequenceNumber: z.number().int().min(1).max(20),
  type: z.enum(['pick', 'ban']),
  side: DraftSideSchema,
  championId: ChampionIdSchema,
});

export type ValidatedMatchData = z.infer<typeof MatchDataSchema>;
export type ValidatedSerializedDraftTurnState = z.infer<typeof SerializedDraftTurnStateSchema>;

export function formatSchemaIssues(issues: readonly { path: PropertyKey[]; message: string }[]) {
  return issues.map(({ path, message }) => `${path.length ? path.join('.') : 'record'}: ${message}`);
}