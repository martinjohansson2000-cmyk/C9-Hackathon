import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyLineupCompleteness, diffNewGameIds, fetchGameIdSnapshot, launchStatusLabel, selectLineupStarters, summarizeRoleAudit } from './liveDataRefresh.ts';

test('snapshots game ids from the served games index and diffs new games', async () => {
  const csv = 'title,series_id,game_id,game_number\nlol,s1,game-1,1\nlol,s1,game-2,2\nlol,s2,game-3,1\n';
  const snapshot = await fetchGameIdSnapshot(async () => new Response(csv, { status: 200 }));
  assert.deepEqual([...snapshot].sort(), ['game-1', 'game-2', 'game-3']);

  assert.deepEqual(diffNewGameIds(snapshot, new Set(['game-1', 'game-2', 'game-3', 'game-4'])), ['game-4']);
  assert.deepEqual(diffNewGameIds(snapshot, snapshot), [], 'no new games stays quiet');

  assert.equal(await fetchGameIdSnapshot(async () => new Response('', { status: 404 })), null);
  assert.equal(await fetchGameIdSnapshot(async () => { throw new Error('offline'); }), null);
});

test('role audit keeps structural warnings distinct from missing-explicit-role warnings', () => {
  const insights = {
    rosterIntelligence: {
      teams: {
        clean: {
          activeStarterCount: 5,
          activeRoster: [{ role: 'Top' }, { role: 'Jungle' }, { role: 'Mid' }, { role: 'Bot' }, { role: 'Support' }],
        },
        flagged: {
          activeStarterCount: 4,
          activeRoster: [{ role: 'Top' }, { role: null }, { role: 'Mid' }, { role: null }],
        },
      },
    },
  };
  assert.deepEqual(summarizeRoleAudit(insights), { warnings: 1, teamsWithIssues: 1, unresolvedRoles: 2, missingExplicitRoles: 2, missingRoleWarnings: 2, incompleteTeams: 1 });
  assert.deepEqual(summarizeRoleAudit(null), { warnings: 0, teamsWithIssues: 0, unresolvedRoles: 0, missingExplicitRoles: 0, missingRoleWarnings: 0, incompleteTeams: 0 });
  assert.deepEqual(summarizeRoleAudit({}), { warnings: 0, teamsWithIssues: 0, unresolvedRoles: 0, missingExplicitRoles: 0, missingRoleWarnings: 0, incompleteTeams: 0 });

  // The reported 225-role-warning case: many explicit-only ROLE UNASSIGNED
  // rows across complete fives must not inflate the structural warning
  // count, but they ARE surfaced as their own missing-role warning count.
  const explicitOnly = {
    rosterIntelligence: {
      teams: Object.fromEntries(Array.from({ length: 45 }, (_, teamIndex) => [`team-${teamIndex}`, {
        activeStarterCount: 5,
        activeRoster: Array.from({ length: 5 }, () => ({ role: null })),
      }])),
    },
  };
  const summary = summarizeRoleAudit(explicitOnly);
  assert.equal(summary.missingExplicitRoles, 225);
  assert.equal(summary.missingRoleWarnings, 225, 'ROLE UNASSIGNED rows surface as a distinct missing-explicit-role warning');
  assert.equal(summary.warnings, 0, '225 missing explicit lanes are not structural incompleteness warnings');
});

test('classifies six-player snapshots with a champion-less extra as non-starter entities, not incomplete rosters', () => {
  const championed = (name) => ({ championName: name });
  assert.deepEqual(
    classifyLineupCompleteness([championed('Aatrox'), championed('Vi'), championed('Ahri'), championed('Jhin'), championed('Thresh'), { championName: '' }]),
    { kind: 'extra-non-starter', starters: 5, extras: 1 },
  );
  assert.deepEqual(
    classifyLineupCompleteness([championed('Aatrox'), championed('Vi'), championed('Ahri'), championed('Jhin'), championed('Thresh'), championed('Rell')]),
    { kind: 'unverified-extra', starters: 6, extras: 0 },
  );
  assert.deepEqual(
    classifyLineupCompleteness([championed('Vi'), championed('Ahri'), championed('Jhin'), championed('Thresh')]),
    { kind: 'incomplete', starters: 4 },
  );
  assert.deepEqual(
    classifyLineupCompleteness([championed('Aatrox'), championed('Vi'), championed('Ahri'), championed('Jhin'), championed('Thresh')]),
    { kind: 'complete', starters: 5 },
  );
});

test('participation status only disambiguates six-champion snapshots and never demotes a championed starter', () => {
  const champ = (name, participationStatus) => ({ championName: name, ...(participationStatus ? { participationStatus } : {}) });
  const six = [
    champ('Aatrox', 'active'), champ('Vi', 'active'), champ('Ahri', 'active'),
    champ('Jhin', 'active'), champ('Thresh', 'active'), champ('Rell', 'inactive'),
  ];
  assert.deepEqual(
    classifyLineupCompleteness(six),
    { kind: 'extra-non-starter', starters: 5, extras: 1 },
    'exactly five active among six championed resolves the extra as a non-starter',
  );
  assert.deepEqual(selectLineupStarters(six).map((player) => player.championName), ['Aatrox', 'Vi', 'Ahri', 'Jhin', 'Thresh']);

  const sixActive = six.map((player) => ({ ...player, participationStatus: 'active' }));
  assert.deepEqual(
    classifyLineupCompleteness(sixActive),
    { kind: 'unverified-extra', starters: 6, extras: 0 },
    'six active championed entities stay unverified',
  );

  // Observed GRID anomaly: a championed starter can carry `inactive` while
  // being one of the five championed players. Champion identity wins.
  const onerShape = [
    champ('Kalista', 'active'), champ('Ryze', 'active'), champ('Jayce', 'active'),
    champ('Renata Glasc', 'active'), champ('Pantheon', 'inactive'), champ('', 'inactive'),
  ];
  assert.deepEqual(
    classifyLineupCompleteness(onerShape),
    { kind: 'extra-non-starter', starters: 5, extras: 1 },
  );
  assert.deepEqual(
    selectLineupStarters(onerShape).map((player) => player.championName),
    ['Kalista', 'Ryze', 'Jayce', 'Renata Glasc', 'Pantheon'],
    'the inactive championed starter is kept; only the champion-less entity is extra',
  );

  // Thin snapshot with no champion identity at all: explicit status is the
  // only signal, and it cleanly separates five actives from one inactive.
  const championless = [
    champ('', 'active'), champ('', 'active'), champ('', 'active'),
    champ('', 'active'), champ('', 'active'), champ('', 'inactive'),
  ];
  assert.deepEqual(classifyLineupCompleteness(championless), { kind: 'extra-non-starter', starters: 5, extras: 1 });
  assert.equal(selectLineupStarters(championless).length, 5);

  // Status contradicting champion evidence never resolves via the actives
  // branch: four active championed + one inactive championed + one active
  // champion-less is decided by the five-champion rule instead.
  const contradictory = [
    champ('Aatrox', 'active'), champ('Vi', 'active'), champ('Ahri', 'active'),
    champ('Jhin', 'active'), champ('Thresh', 'inactive'), champ('', 'active'),
  ];
  assert.deepEqual(
    selectLineupStarters(contradictory).map((player) => player.championName),
    ['Aatrox', 'Vi', 'Ahri', 'Jhin', 'Thresh'],
  );

  const fiveWithInactiveStarter = [
    champ('Aatrox', 'active'), champ('Vi', 'inactive'), champ('Ahri', 'active'),
    champ('Jhin', 'active'), champ('Thresh', 'active'),
  ];
  assert.deepEqual(classifyLineupCompleteness(fiveWithInactiveStarter), { kind: 'complete', starters: 5 });
});

test('observed upstream malformations stay flagged structural warnings without fabricating entities', () => {
  const champ = (name, participationStatus) => ({ championName: name, ...(participationStatus ? { participationStatus } : {}) });
  // Four-entity snapshots (LPL series 2975436/2825348): GRID omits the fifth
  // player entity entirely, so even unanimous active status cannot conjure
  // a fifth starter.
  const fourActive = [
    champ('Lee Sin', 'active'), champ('Ryze', 'active'), champ('Jhin', 'active'), champ('Bard', 'active'),
  ];
  assert.deepEqual(classifyLineupCompleteness(fourActive), { kind: 'incomplete', starters: 4 });
  assert.deepEqual(
    selectLineupStarters(fourActive).map((player) => player.championName),
    ['Lee Sin', 'Ryze', 'Jhin', 'Bard'],
    'the missing fifth entity is never fabricated',
  );
  const fourNoStatus = [champ('Azir'), champ('Xin Zhao'), champ('Sivir'), champ('Leona')];
  assert.deepEqual(classifyLineupCompleteness(fourNoStatus), { kind: 'incomplete', starters: 4 });

  // Six-entity snapshot (LCK series 2782482): every entity is championed and
  // active, so no champion/status signal can identify five starters; the
  // extra stays unverified and every entity is kept untouched.
  const sixAllActive = [
    champ('Sion', 'active'), champ('Naafiri', 'active'), champ('Viktor', 'active'),
    champ('Ezreal', 'active'), champ('Alistar', 'active'), champ('Kalista', 'active'),
  ];
  assert.deepEqual(classifyLineupCompleteness(sixAllActive), { kind: 'unverified-extra', starters: 6, extras: 0 });
  assert.equal(selectLineupStarters(sixAllActive).length, 6, 'no championed active player is demoted by guessing');
});

test('launch status labels cover updating, done, warnings, role gaps, and error states', () => {
  assert.equal(launchStatusLabel('updating', 0), 'UPDATING DATA…');
  assert.equal(launchStatusLabel('done', 0), 'DATA CURRENT');
  assert.equal(launchStatusLabel('audit-warnings', 1), 'DATA CURRENT · 1 STRUCTURAL WARNING');
  assert.equal(launchStatusLabel('audit-warnings', 4), 'DATA CURRENT · 4 STRUCTURAL WARNINGS');
  assert.equal(launchStatusLabel('error', 0), 'DATA REFRESH FAILED');
  assert.equal(launchStatusLabel('done', 0, 225), 'DATA CURRENT · 225 ROLE UNASSIGNED', 'missing explicit roles stay visible even with no structural warnings');
  assert.equal(launchStatusLabel('audit-warnings', 5, 38167), 'DATA CURRENT · 5 STRUCTURAL WARNINGS · 38,167 ROLE UNASSIGNED', 'role-gap warnings ride alongside structural warnings without merging counts');
  assert.equal(launchStatusLabel('updating', 0, 38167), 'UPDATING DATA…');
  assert.equal(launchStatusLabel('error', 0, 38167), 'DATA REFRESH FAILED');
});
