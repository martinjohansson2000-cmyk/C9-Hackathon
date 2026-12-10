import type { Champion } from '../types/Champion.ts';
import type { GridDraftLineup, GridDraftRosterPick, GridGame, GridDraft, GridSeries } from '../types/MatchData.ts';
import type { SelectedPlayer } from '../types/Draft.ts';
import { CURRENT_TEAMS_2026, SECONDARY_TEAMS_2026 } from '../data/currentTeams2026.ts';
import { TEAM_LOGOS } from '../data/teamLogos.ts';
import { assignLatestLineup } from './roleAssignment.ts';
import type { PlayerRoleHistory } from './roleAssignment.ts';
import type { DraftInsights, TeamDraftProfile } from './DraftAnalysis.ts';
import { buildDraftTacticalEvidence } from './DraftTacticalAnalysis.ts';
import type { DraftMacroGame } from './DraftTacticalAnalysis.ts';
import { isDraftTurnHistoryIndex } from './DraftTurnHistory.ts';
import { parseCsvLine } from '../core/csv.ts';
import { normalizeEntityName } from '../core/entityNormalization.ts';
import { createReplayBuilder, isGameReplayBundle, type GameReplayBundle } from '../domain/replay/ReplayBundle.ts';
import type { ReplayBuilder } from '../domain/replay/ReplayBuilder.ts';
import type { ReplayLogEvent } from '../domain/replay/ReplayBundle.ts';

const GRID_BASE_PATH = '/grid-data';
const PATCH_RETENTION = 0.55;
const AGE_HALF_LIFE_DAYS = 45;
const UNKNOWN_DATE_WEIGHT = 0.25;

export interface GridChampion {
  gridId: string;
  name: string;
  gamesPlayed: number;
}

export interface GridTeam {
  teamId: string;
  name: string;
  region: string;
  logoUrl?: string;
  lastSeen?: string;
}

function slugifyTeamName(name: string): string {
  return normalizeEntityName(name);
}

export class GridDataService {
  private champions: GridChampion[] = [];
  private teams: GridTeam[] = [];
  private series: GridSeries[] = [];
  private games: GridGame[] = [];
  private championMap: Map<string, Champion> = new Map();
  private loaded = false;
  private metadataPromise: Promise<void> | null = null;
  private rostersPromise: Promise<Map<string, GridDraftLineup>> | null = null;
  private lineupPromise: Promise<Map<string, SelectedPlayer[]>> | null = null;
  private insightsPromise: Promise<DraftInsights> | null = null;
  private readonly replayPromises = new Map<string, Promise<{ replay: ReplayBuilder; events: ReplayLogEvent[]; matchV5Timeline?: GameReplayBundle['matchV5Timeline'] } | null>>();

  loadMetadata(champions: Champion[]): Promise<void> {
    if (this.loaded || champions.length === 0) return Promise.resolve();
    if (!this.metadataPromise) {
      this.metadataPromise = this.loadMetadataFiles(champions).catch((error) => {
        this.metadataPromise = null;
        throw error;
      });
    }
    return this.metadataPromise;
  }

  private async loadMetadataFiles(champions: Champion[]) {

    // Build champion lookup by gridId
    for (const champ of champions) {
      if (champ.gridId) {
        this.championMap.set(champ.gridId, champ);
      }
    }

    // Load series index
    try {
      const seriesResp = await fetch(`${GRID_BASE_PATH}/lol/series.csv`);
      if (seriesResp.ok) {
        const seriesText = await seriesResp.text();
        this.series = this.parseSeriesCsv(seriesText);
      }
    } catch (e) {
      console.warn('Failed to load series.csv:', e);
    }

    // Load games metadata
    try {
      const gamesResp = await fetch(`${GRID_BASE_PATH}/meta/games.csv`);
      if (gamesResp.ok) {
        const gamesText = await gamesResp.text();
        this.games = this.parseGamesCsv(gamesText);
      }
    } catch (e) {
      console.warn('Failed to load games.csv:', e);
    }

    // Load teams metadata
    try {
      const teamsResp = await fetch(`${GRID_BASE_PATH}/meta/teams.csv`);
      if (teamsResp.ok) {
        const teamsText = await teamsResp.text();
        this.teams = this.parseTeamsCsv(teamsText);
      } else {
        this.teams = this.parseTeamsCsv('title,team_id,name,other_names,series_count,events,first_seen,last_seen');
      }
    } catch (e) {
      console.warn('Failed to load teams.csv:', e);
      this.teams = this.parseTeamsCsv('title,team_id,name,other_names,series_count,events,first_seen,last_seen');
    }

    this.loaded = true;
  }

  private parseSeriesCsv(text: string): GridSeries[] {
    const lines = text.trim().split('\n');
    if (lines.length < 2) return [];
    const headers = parseCsvLine(lines[0].replace(/^\uFEFF/, ''), { trimCells: true });
    const series: GridSeries[] = [];

    for (let i = 1; i < lines.length; i++) {
      const values = this.splitCsvLine(lines[i]);
      if (values.length < 6) continue;

      series.push({
        seriesId: values[headers.indexOf('series_id')],
        event: values[headers.indexOf('event')],
        stage: values[headers.indexOf('stage')],
        scheduledStart: values[headers.indexOf('scheduled_start')],
        teams: values[headers.indexOf('teams')],
        file: values[headers.indexOf('file')],
      });
    }
    return series;
  }

  private parseGamesCsv(text: string): GridGame[] {
    const lines = text.trim().split('\n');
    if (lines.length < 2) return [];
    const headers = parseCsvLine(lines[0].replace(/^\uFEFF/, ''), { trimCells: true });
    const games: GridGame[] = [];

    for (let i = 1; i < lines.length; i++) {
      const values = this.splitCsvLine(lines[i]);
      if (values.length < 15) continue;

      const title = values[headers.indexOf('title')];
      if (title !== 'lol') continue;

      const normalizedHeaders = headers.map((header) => header.replace(/[^a-z0-9]/gi, '').toLowerCase());
      const matchIdColumn = normalizedHeaders.findIndex((header) => header === 'riotmatchid' || header === 'matchid');
      const riotMatchId = matchIdColumn >= 0 ? values[matchIdColumn] : undefined;
      games.push({
        seriesId: values[headers.indexOf('series_id')],
        gameId: values[headers.indexOf('game_id')],
        ...(riotMatchId ? { riotMatchId } : {}),
        gameNumber: parseInt(values[headers.indexOf('game_number')]) || 1,
        map: values[headers.indexOf('map')],
        patch: values[headers.indexOf('patch')],
        startedAt: values[headers.indexOf('started_at')],
        finished: values[headers.indexOf('finished')] === 'True',
        winnerTeamId: values[headers.indexOf('winner_team_id')],
        team1Id: values[headers.indexOf('team1_id')],
        team1Name: values[headers.indexOf('team1_name')],
        team1Side: values[headers.indexOf('team1_side')] as 'blue' | 'red',
        team1Score: parseInt(values[headers.indexOf('team1_score')]) || 0,
        team2Id: values[headers.indexOf('team2_id')],
        team2Name: values[headers.indexOf('team2_name')],
        team2Side: values[headers.indexOf('team2_side')] as 'blue' | 'red',
        team2Score: parseInt(values[headers.indexOf('team2_score')]) || 0,
      });
    }
    return games;
  }

  private parseTeamsCsv(text: string): GridTeam[] {
    if (!text.trim()) return [];
    const lines = text.trim().split('\n');
    const headers = parseCsvLine(lines[0].replace(/^\uFEFF/, ''), { trimCells: true });
    const sourceTeams: Array<GridTeam & { events: string }> = [];

    for (let i = 1; i < lines.length; i++) {
      const values = this.splitCsvLine(lines[i]);
      if (values.length < 2) continue;

      const title = values[headers.indexOf('title')];
      if (title !== 'lol') continue;

      const events = values[headers.indexOf('events')] || '';
      const teamName = values[headers.indexOf('name')];
      sourceTeams.push({
        teamId: values[headers.indexOf('team_id')],
        name: teamName,
        region: '',
        logoUrl: TEAM_LOGOS[values[headers.indexOf('name')]],
        lastSeen: values[headers.indexOf('last_seen')],
        events,
      });
    }

    const findSourceTeam = (name: string, aliases: string[] = []) => {
      const names = new Set([name, ...aliases].map(normalizeEntityName));
      return sourceTeams.find((team) => names.has(normalizeEntityName(team.name)));
    };
    const toTeam = (entry: { name: string; region: string; aliases?: string[] }): GridTeam => {
      const source = findSourceTeam(entry.name, entry.aliases);
      return {
        teamId: source?.teamId ?? `riot-2026-${slugifyTeamName(entry.name)}`,
        name: entry.name,
        region: entry.region,
        logoUrl: TEAM_LOGOS[entry.name] ?? source?.logoUrl,
        lastSeen: source?.lastSeen,
      };
    };

    const currentTeams = CURRENT_TEAMS_2026.map(toTeam);
    const currentIds = new Set(currentTeams.map((team) => team.teamId));
    const secondaryNames = new Set(SECONDARY_TEAMS_2026.map((team) => normalizeEntityName(team.name)));
    const secondaryTeams = SECONDARY_TEAMS_2026.map(toTeam);
    const lcsPromotionTeams = sourceTeams
      .filter((team) => {
        const events = team.events.toUpperCase();
        return events.includes('LCS PROMOTION') && !events.includes('LCS - SPLIT') &&
          !currentIds.has(team.teamId) && !secondaryNames.has(normalizeEntityName(team.name));
      })
      .map((team) => ({ ...team, region: 'Americas · LCS Tier 2' }));

    return [...currentTeams, ...secondaryTeams, ...lcsPromotionTeams];
  }

  async getLatestRoster(teamId: string): Promise<SelectedPlayer[]> {
    if (!this.lineupPromise) {
      this.lineupPromise = fetch(`${GRID_BASE_PATH}/meta/rosters.csv`)
        .then((response) => {
          if (!response.ok) throw new Error('Failed to load roster data');
          return response.text();
        })
        .then((text) => {
          const lines = text.split(/\r?\n/);
          const headers = this.splitCsvLine((lines[0] || '').replace(/^\uFEFF/, ''));
          const indexes = Object.fromEntries(headers.map((header, index) => [header, index]));
          const gameDates = new Map(this.games.map((game) => [game.gameId, game.startedAt]));
          const latestByTeam = new Map<string, { gameId: string; date: string; players: SelectedPlayer[] }>();
          const historyByTeam = new Map<string, PlayerRoleHistory[]>();

          for (const line of lines.slice(1)) {
            if (!line) continue;
            const values = this.splitCsvLine(line);
            if (values[indexes.title] !== 'lol' || values[indexes.participation_status] !== 'active') continue;
            const rowTeamId = values[indexes.team_id];
            const gameId = values[indexes.game_id];
            const date = gameDates.get(gameId) || '';
            const champion = this.championMap.get(values[indexes.character_id]);
            const teamHistory = historyByTeam.get(rowTeamId) || [];
            teamHistory.push({
              playerId: values[indexes.player_id],
              gameId,
              playedAt: date,
              roles: champion?.roles || [],
            });
            historyByTeam.set(rowTeamId, teamHistory);

            const current = latestByTeam.get(rowTeamId);
            if (current && (date < current.date || (date === current.date && gameId !== current.gameId))) continue;
            if (!current || date > current.date || gameId !== current.gameId) {
              latestByTeam.set(rowTeamId, { gameId, date, players: [] });
            }
            const latest = latestByTeam.get(rowTeamId)!;
            const playerId = values[indexes.player_id];
            if (latest.players.some((player) => player.playerId === playerId)) continue;
            latest.players.push({ playerId, name: values[indexes.player_name], role: '' });
          }

          return new Map([...latestByTeam].map(([id, entry]) => [
            id,
            assignLatestLineup(entry.players.slice(0, 5), historyByTeam.get(id) || []),
          ]));
        })
        .catch((error) => {
          this.lineupPromise = null;
          throw error;
        });
    }
    const lineups = await this.lineupPromise;
    return (lineups.get(teamId) || []).map((player) => ({ ...player }));
  }

  async getDraftInsights(champions: Champion[]): Promise<DraftInsights> {
    if (champions.length === 0) throw new Error('Champion metadata must load before GRID draft insights');
    await this.loadMetadata(champions);
    if (!this.insightsPromise) {
      const championsByGame = new Map<string, Map<string, Set<number>>>();
      this.insightsPromise = fetch(`${GRID_BASE_PATH}/meta/rosters.csv`)
        .then((response) => {
          if (!response.ok) throw new Error('Failed to load draft insight data');
          return response.text();
        })
        .then((text) => {
          const lines = text.split(/\r?\n/);
          const headers = this.splitCsvLine(lines[0] || '');
          const indexes = Object.fromEntries(headers.map((header, index) => [header, index]));
          const profiles: Record<string, TeamDraftProfile> = {};
          const gameIds = new Set<string>();
          const teamGameIds = new Map<string, Set<string>>();
          const championPickCounts: Record<number, number> = {};
          const weightedChampionPickCounts: Record<number, number> = {};
          const patchChampionPickCounts = new Map<string, Record<number, number>>();
          const rosterRows: { teamId: string; gameId: string; playerId: string; playerName: string; championId: number }[] = [];
          const gameById = new Map(this.games.map((game) => [game.gameId, game]));
          const finishedGames = this.games
            .filter((game) => game.finished)
            .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
          const datedFinishedGames = finishedGames
            .filter((game) => Number.isFinite(Date.parse(game.startedAt)))
            .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
          const referenceTime = Date.now();
          const latestByPatch = new Map<string, number>();
          for (const game of datedFinishedGames) {
            if (!game.patch) continue;
            latestByPatch.set(game.patch, Math.max(latestByPatch.get(game.patch) || 0, Date.parse(game.startedAt) || 0));
          }
          const patchesByRecency = [...latestByPatch.entries()]
            .sort((a, b) => b[1] - a[1])
            .map(([patch]) => patch);
          const patchDistance = new Map(patchesByRecency.map((patch, index) => [patch, index]));
          const gameWeights = new Map(finishedGames.map((game) => {
            const gameDate = Date.parse(game.startedAt);
            const ageWeight = Number.isFinite(gameDate) && referenceTime > 0
              ? Math.pow(0.5, Math.max(0, (referenceTime - gameDate) / 86_400_000) / AGE_HALF_LIFE_DAYS)
              : UNKNOWN_DATE_WEIGHT;
            const patchAge = game.patch
              ? patchDistance.get(game.patch) ?? Math.max(1, patchesByRecency.length)
              : Math.max(1, patchesByRecency.length);
            const weight = Math.pow(PATCH_RETENTION, patchAge) * ageWeight;
            return [game.gameId, weight] as const;
          }));
          let observations = 0;
          let weightedObservations = 0;

          const ensureProfile = (teamId: string) => {
            if (!profiles[teamId]) {
              profiles[teamId] = {
                matches: 0,
                sideRecord: { blue: { games: 0, wins: 0 }, red: { games: 0, wins: 0 } },
                championPicks: {},
                playerChampionPicks: {},
                weightedChampionPicks: {},
                weightedPlayerChampionPicks: {},
                weightedPlayerGames: {},
                playerGameCounts: {},
                playerNames: {},
                recentChampionPicks: {},
                recentPlayerChampionPicks: {},
              };
            }
            return profiles[teamId];
          };

          for (const line of lines.slice(1)) {
            if (!line) continue;
            const values = this.splitCsvLine(line);
            if (values[indexes.title] !== 'lol' || values[indexes.participation_status] !== 'active') continue;

            const teamId = values[indexes.team_id];
            const gameId = values[indexes.game_id];
            const game = gameById.get(gameId);
            const champion = this.championMap.get(values[indexes.character_id]);
            if (!teamId || !gameId || !game?.finished || !champion) continue;

            const profile = ensureProfile(teamId);
            const playerId = values[indexes.player_id];
            const playerName = values[indexes.player_name];
            const weight = gameWeights.get(gameId) || 0;
            profile.championPicks[champion.id] = (profile.championPicks[champion.id] || 0) + 1;
            const playerCounts = profile.playerChampionPicks[playerId] || {};
            playerCounts[champion.id] = (playerCounts[champion.id] || 0) + 1;
            profile.playerChampionPicks[playerId] = playerCounts;
            profile.weightedChampionPicks![champion.id] = (profile.weightedChampionPicks![champion.id] || 0) + weight;
            const weightedPlayerCounts = profile.weightedPlayerChampionPicks![playerId] || {};
            weightedPlayerCounts[champion.id] = (weightedPlayerCounts[champion.id] || 0) + weight;
            profile.weightedPlayerChampionPicks![playerId] = weightedPlayerCounts;
            profile.weightedPlayerGames![playerId] = (profile.weightedPlayerGames![playerId] || 0) + weight;
            profile.playerGameCounts![playerId] = (profile.playerGameCounts![playerId] || 0) + 1;
            if (playerName) profile.playerNames![playerId] = playerName;
            championPickCounts[champion.id] = (championPickCounts[champion.id] || 0) + 1;
            weightedChampionPickCounts[champion.id] = (weightedChampionPickCounts[champion.id] || 0) + weight;
            weightedObservations += weight;
            const patch = game.patch;
            if (patch) {
              const patchCounts = patchChampionPickCounts.get(patch) || {};
              patchCounts[champion.id] = (patchCounts[champion.id] || 0) + 1;
              patchChampionPickCounts.set(patch, patchCounts);
            }
            observations += 1;
            gameIds.add(gameId);
            const teamGames = teamGameIds.get(teamId) || new Set<string>();
            teamGames.add(gameId);
            teamGameIds.set(teamId, teamGames);
            rosterRows.push({ teamId, gameId, playerId, playerName, championId: champion.id });
            const gameTeams = championsByGame.get(gameId) || new Map<string, Set<number>>();
            const teamPicks = gameTeams.get(teamId) || new Set<number>();
            teamPicks.add(champion.id);
            gameTeams.set(teamId, teamPicks);
            championsByGame.set(gameId, gameTeams);
          }

          const recentGameIds = new Map<string, Set<string>>();
          for (const [teamId, games] of teamGameIds) {
            const orderedGames = [...games].sort((a, b) =>
              (gameById.get(a)?.startedAt || '').localeCompare(gameById.get(b)?.startedAt || ''),
            );
            const latestGames = orderedGames.slice(-10);
            const profile = profiles[teamId];
            profile.matches = games.size;
            profile.recentGames = latestGames.length;
            recentGameIds.set(teamId, new Set(latestGames));
            const latestGame = gameById.get(latestGames[latestGames.length - 1]);
            profile.latestPatch = latestGame?.patch;
            profile.latestPlayedAt = latestGame?.startedAt;
          }

          for (const row of rosterRows) {
            if (!recentGameIds.get(row.teamId)?.has(row.gameId)) continue;
            const profile = profiles[row.teamId];
            profile.recentChampionPicks![row.championId] = (profile.recentChampionPicks![row.championId] || 0) + 1;
            const playerCounts = profile.recentPlayerChampionPicks![row.playerId] || {};
            playerCounts[row.championId] = (playerCounts[row.championId] || 0) + 1;
            profile.recentPlayerChampionPicks![row.playerId] = playerCounts;
          }

          const gamesByPatch = new Map<string, Set<string>>();
          for (const game of finishedGames) {
            if (!game.patch) continue;
            const patchGames = gamesByPatch.get(game.patch) || new Set<string>();
            patchGames.add(game.gameId);
            gamesByPatch.set(game.patch, patchGames);
          }
          const currentPatch = datedFinishedGames[datedFinishedGames.length - 1]?.patch;
          const currentPatchPickCounts = currentPatch ? patchChampionPickCounts.get(currentPatch) || {} : {};

          for (const game of this.games) {
            if (!game.finished) continue;
            for (const [teamId, side] of [[game.team1Id, game.team1Side], [game.team2Id, game.team2Side]] as const) {
              const profile = ensureProfile(teamId);
              const record = profile.sideRecord[side];
              record.games += 1;
              if (game.winnerTeamId === teamId) record.wins += 1;
            }
          }

          return {
            games: Math.max(gameIds.size, finishedGames.length),
            observations,
            weightedObservations,
            currentPatch,
            currentPatchPickCounts,
            draftTacticalEvidence: buildDraftTacticalEvidence(
              rosterRows.map(({ gameId, teamId, championId, playerId, playerName }) => ({
                gameId,
                teamId,
                championId,
                playerId,
                playerName,
              })),
              finishedGames.map((game) => ({ ...game, weight: gameWeights.get(game.gameId) || 0 })),
              champions,
            ),
            currentPatchObservations: Object.values(currentPatchPickCounts).reduce((total, count) => total + count, 0),
            dateRange: datedFinishedGames.length > 0
              ? { first: datedFinishedGames[0].startedAt, last: datedFinishedGames[datedFinishedGames.length - 1].startedAt }
              : undefined,
            patchGames: Object.fromEntries([...gamesByPatch].map(([patch, patchGames]) => [patch, patchGames.size])),
            championPickCounts,
            weightedChampionPickCounts,
            teams: profiles,
          };
        })
        .then(async (insights) => {
          try {
            const response = await fetch(`${GRID_BASE_PATH}/derived/draft-turn-index.json`);
            if (!response.ok) return insights;
            const index = await response.json();
            if (!isDraftTurnHistoryIndex(index)) return insights;
            const gameMetadataById = new Map(this.games.map((game) => [game.gameId, game]));
            const macroGames: DraftMacroGame[] = index.objectiveGames
              .filter((game: Partial<DraftMacroGame>) => game && typeof game.gameId === 'string'
                && typeof game.winnerTeamId === 'string' && Array.isArray(game.objectives))
              .map((game: DraftMacroGame) => {
                const metadata = gameMetadataById.get(game.gameId);
                return {
                  ...game,
                  seriesId: metadata?.seriesId,
                  gameNumber: metadata?.gameNumber,
                  startedAt: metadata?.startedAt,
                  patch: metadata?.patch || game.patch,
                  teamChampionIds: Object.fromEntries(
                    [...(championsByGame.get(game.gameId) || new Map())]
                      .map(([teamId, picks]) => [teamId, [...picks]]),
                  ),
                };
              });
            return { ...insights, draftTurnIndex: index, macroGames };
          } catch {
            return insights;
          }
        })
        .catch((error) => {
          this.insightsPromise = null;
          throw error;
        });
    }
    return this.insightsPromise;
  }

  private splitCsvLine(line: string): string[] {
    return parseCsvLine(line, { trimCells: true });
  }

  getChampionByGridId(gridId: string): Champion | undefined {
    return this.championMap.get(gridId);
  }

  getChampionIdByGridId(gridId: string): number | undefined {
    const champ = this.championMap.get(gridId);
    return champ?.id;
  }

  getSeries(): GridSeries[] {
    return this.series;
  }

  getGames(): GridGame[] {
    return this.games;
  }

  getGamesBySeriesId(seriesId: string): GridGame[] {
    return this.games.filter((g) => g.seriesId === seriesId);
  }

  async getDraftLineup(seriesId: string, gameNumber: number): Promise<GridDraftLineup> {
    if (!this.rostersPromise) {
      this.rostersPromise = fetch(`${GRID_BASE_PATH}/meta/rosters.csv`)
        .then((response) => {
          if (!response.ok) throw new Error('Failed to load rosters data');
          return response.text();
        })
        .then((text) => {
          const lines = text.split(/\r?\n/);
          const headers = this.splitCsvLine(lines[0] || '');
          const indexes = Object.fromEntries(headers.map((header, index) => [header, index]));
          const drafts = new Map<string, GridDraftLineup>();

          for (const line of lines.slice(1)) {
            if (!line) continue;
            const values = this.splitCsvLine(line);
            if (values[indexes.title] !== 'lol') continue;
            const seriesId = values[indexes.series_id];
            const gameNumber = Number(values[indexes.game_number]);
            const champion = this.getChampionByGridId(values[indexes.character_id]);
            if (!champion) continue;

            const key = `${seriesId}:${gameNumber}`;
            let draft = drafts.get(key);
            if (!draft) {
              draft = { blue: [], red: [] };
              drafts.set(key, draft);
            }
            const side = values[indexes.side];
            if (side === 'blue' || side === 'red') {
              const pick: GridDraftRosterPick = {
                championId: champion.id,
                playerId: values[indexes.player_id] || '',
                playerName: values[indexes.player_name] || '',
                role: indexes.role === undefined ? '' : values[indexes.role] || '',
              };
              draft[side].push(pick);
            }
          }
          return drafts;
        })
        .catch((error) => {
          this.rostersPromise = null;
          throw error;
        });
    }

    const drafts = await this.rostersPromise;
    const draft = drafts.get(`${seriesId}:${gameNumber}`);
    return draft ? { blue: draft.blue.map((pick) => ({ ...pick })), red: draft.red.map((pick) => ({ ...pick })) } : { blue: [], red: [] };
  }

  async getReplayData(seriesId: string, gameId: string): Promise<{ replay: ReplayBuilder; events: ReplayLogEvent[]; source?: GameReplayBundle['source']; matchV5Timeline?: GameReplayBundle['matchV5Timeline'] } | null> {
    const cacheKey = `${seriesId}:${gameId}`;
    const cached = this.replayPromises.get(cacheKey);
    if (cached) return cached;

    const request = fetch(`${GRID_BASE_PATH}/replays/${encodeURIComponent(gameId)}.json`)
      .then(async (response) => {
        if (response.status === 404) {
          this.replayPromises.delete(cacheKey);
          return null;
        }
        if (!response.ok) throw new Error('Failed to load the GRID replay bundle');
        const bundle: unknown = await response.json();
        if (!isGameReplayBundle(bundle) || bundle.seriesId !== seriesId || bundle.gameId !== gameId) {
          throw new Error('The GRID replay bundle does not match the selected game or schema');
        }
        return {
          replay: createReplayBuilder(bundle),
          events: bundle.events,
          ...(bundle.source ? { source: bundle.source } : {}),
          ...(bundle.matchV5Timeline ? { matchV5Timeline: bundle.matchV5Timeline } : {}),
        };
      })
      .catch((error) => {
        this.replayPromises.delete(cacheKey);
        throw error;
      });
    this.replayPromises.set(cacheKey, request);
    return request;
  }

  async getDraftPicks(seriesId: string, gameNumber: number): Promise<{ blue: number[]; red: number[] }> {
    const lineup = await this.getDraftLineup(seriesId, gameNumber);
    return { blue: lineup.blue.map(({ championId }) => championId), red: lineup.red.map(({ championId }) => championId) };
  }

  getSeriesById(seriesId: string): GridSeries | undefined {
    return this.series.find((s) => s.seriesId === seriesId);
  }

  getTeamById(teamId: string): GridTeam | undefined {
    return this.teams.find((t) => t.teamId === teamId);
  }

  getTeams(): GridTeam[] {
    return this.teams;
  }

  searchSeries(query: string): GridSeries[] {
    if (!query.trim()) return this.series;
    const lower = query.toLowerCase();
    return this.series.filter(
      (s) =>
        s.teams.toLowerCase().includes(lower) ||
        s.event.toLowerCase().includes(lower)
    );
  }

  // Parse a draft from rosters data (simpler than parsing .zst files in browser)
  parseDraftFromRseries(
    seriesId: string,
    gameNumber: number,
    rosters: GridRoster[]
  ): GridDraft | null {
    const gameRosters = rosters.filter(
      (r) => r.seriesId === seriesId && r.gameNumber === gameNumber
    );

    if (gameRosters.length === 0) return null;

    const bluePicks: { championId: number; playerName: string; gridId: string }[] = [];
    const redPicks: { championId: number; playerName: string; gridId: string }[] = [];

    for (const roster of gameRosters) {
      const champ = this.getChampionByGridId(roster.characterId);
      if (!champ) continue;

      const pick = {
        championId: champ.id,
        playerName: roster.playerName,
        gridId: roster.characterId,
      };

      if (roster.side === 'blue') {
        bluePicks.push(pick);
      } else {
        redPicks.push(pick);
      }
    }

    return {
      seriesId,
      gameNumber,
      bluePicks,
      redPicks,
      blueBans: [],
      redBans: [],
    };
  }
}

export interface GridRoster {
  seriesId: string;
  gameId: string;
  gameNumber: number;
  teamId: string;
  teamName: string;
  side: 'blue' | 'red';
  playerId: string;
  playerName: string;
  characterId: string;
  characterName: string;
}

export const gridDataService = new GridDataService();
