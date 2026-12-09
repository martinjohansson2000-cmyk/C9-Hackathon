import type { Champion } from '../types/Champion.ts';
import type { SelectedPlayer } from '../types/Draft.ts';
import type { TeamDraftProfile } from './DraftAnalysis.ts';
import { getPlayerSpecialty } from './DraftTacticalAnalysis.ts';
import type { DraftTacticalEvidence } from './DraftTacticalAnalysis.ts';
import { estimateChampionValue } from './ChampionValue.ts';
import type { ChampionValueEstimate } from './ChampionValue.ts';

export type DraftApproachStyle = 'engage' | 'dive' | 'peel' | 'scaling' | 'poke' | 'pick' | 'splitpush';

export interface DraftApproachRecommendation {
  champion: Champion;
  role: string;
  reason: string;
  style: DraftApproachStyle;
  job: string;
  playability: 'current-patch' | 'recent-league' | 'pocket-pick' | 'not-checked';
  stat: string;
  versus: string;
  tool: string;
  value: ChampionValueEstimate;
  replacement?: {
    fromRate: number;
    fromSd: number;
    toRate: number;
    toSd?: number;
    toChampion?: Champion;
  };
}

export interface DraftApproachFragility {
  champion: Champion;
  job: string;
  replacement?: Champion;
  replacementRole?: string;
  jobKept: boolean;
  scoreDrop: number;
  fromEstimate?: { rate: number; sd: number; nEff: number };
  toEstimate?: { rate: number; sd: number; nEff: number };
}

export interface DraftApproach {
  id: 'engage-dive' | 'protect-carry' | 'poke-pick';
  title: string;
  winCondition: string;
  pivot: string;
  picks: DraftApproachRecommendation[];
  bans: DraftApproachRecommendation[];
  fragility?: DraftApproachFragility;
}

export interface DraftApproachInput {
  champions: Champion[];
  unavailable: number[];
  ownPlayers: SelectedPlayer[];
  enemyPlayers: SelectedPlayer[];
  enemyProfile?: TeamDraftProfile;
  evidence?: DraftTacticalEvidence;
  meta?: {
    weightedPickCounts?: Record<number, number>;
    currentPatchPickCounts?: Record<number, number>;
    currentPatchObservations?: number;
    currentPatch?: string;
    currentPatchGames?: number;
  };
}

interface ApproachJob {
  label: string;
  styles: DraftApproachStyle[];
  reason: string;
}

interface ApproachBlueprint {
  id: DraftApproach['id'];
  title: string;
  winCondition: string;
  pivot: string;
  jobs: ApproachJob[];
  counterStyles: DraftApproachStyle[];
  banReason: string;
}

const WEIGHTED_PICK_THRESHOLD = 2;

const STYLE_CHAMPIONS: Record<DraftApproachStyle, string[]> = {
  engage: [
    'Aatrox', 'Alistar', 'Amumu', 'Annie', 'Ashe', 'Aurelion Sol', 'Bard', 'Blitzcrank', 'Brand', 'Braum', 'Briar',
    'Aurora', 'Cho’Gath', "Cho'Gath", 'Diana', 'Galio', 'Gnar', 'Gragas', 'Hecarim', 'Jarvan IV', 'Kennen', 'Kled',
    'Darius', 'Fiddlesticks', 'Garen', 'Leona', 'Lillia', 'Lissandra', 'Malphite', 'Maokai', 'Nautilus', 'Neeko',
    'Nocturne', 'Nunu & Willump', 'Olaf', 'Ornn', 'Pantheon', 'Poppy', 'Rakan', 'Rammus', 'Rell', 'Renekton',
    'Rumble', 'Sejuani', 'Sett', 'Shen', 'Shyvana', 'Singed', 'Sion', 'Skarner', 'Sylas', 'Udyr', 'Urgot',
    'Vi', 'Volibear', 'Wukong', 'Xin Zhao', 'Yone', 'Zac',
  ],
  dive: [
    'Akali', 'Akshan', 'Ambessa', 'Aurora', 'Bel’Veth', "Bel'Veth", 'Camille', 'Diana', 'Dr. Mundo', 'Ekko', 'Elise', 'Evelynn', 'Fiora',
    'Fizz', 'Gwen', 'Hecarim', 'Irelia', 'Jarvan IV', 'Kai’Sa', "Kai'Sa", 'Kassadin', 'Katarina', 'Kayle',
    'Kayn', 'Kha’Zix', "Kha'Zix", 'Lee Sin', 'Lucian', 'Master Yi', 'Mordekaiser', 'Naafiri', 'Nilah', 'Nocturne',
    'Pantheon', 'Poppy', 'Qiyana', 'Rek’Sai', "Rek'Sai", 'Rengar', 'Riven', 'Samira', 'Shaco', 'Sylas', 'Talon',
    'Tristana', 'Tryndamere', 'Viego', 'Vi', 'Volibear', 'Warwick', 'Wukong', 'Xin Zhao', 'Yasuo', 'Yone', 'Zed',
  ],
  peel: [
    'Alistar', 'Braum', 'Ivern', 'Janna', 'Karma', 'Lulu', 'Milio', 'Morgana', 'Nami', 'Poppy', 'Renata Glasc',
    'Rell', 'Shen', 'Sona', 'Soraka', 'Tahm Kench', 'Taric', 'Thresh', 'Trundle', 'Taliyah', 'Viktor', 'Yuumi', 'Zilean',
  ],
  scaling: [
    'Anivia', 'Aphelios', 'Aurelion Sol', 'Azir', 'Cassiopeia', 'Cho’Gath', "Cho'Gath", 'Corki', 'Dr. Mundo',
    'Draven', 'Gangplank', 'Graves', 'Gwen', 'Jinx', 'Kai’Sa', "Kai'Sa", 'Kalista', 'Karthus', 'Kassadin', 'Kayle',
    'Kindred', 'Kog’Maw', "Kog'Maw", 'K’Sante', "K'Sante", 'Mel', 'Nasus', 'Orianna', 'Ornn', 'Ryze', 'Senna',
    'Seraphine', 'Shyvana', 'Sivir', 'Smolder', 'Sona', 'Syndra', 'Twitch', 'Veigar', 'Viktor', 'Vladimir',
    'Xayah', 'Yasuo', 'Yone', 'Yunara', 'Zeri', 'Zaahen',
  ],
  poke: [
    'Ashe', 'Brand', 'Caitlyn', 'Ezreal', 'Heimerdinger', 'Hwei', 'Jayce', 'Jhin', 'Kai’Sa', "Kai'Sa", 'Karma',
    'Lux', 'Mel', 'Miss Fortune', 'Nidalee', 'Sivir', 'Swain', 'Varus', 'Vel’Koz', "Vel'Koz", 'Xerath', 'Ziggs', 'Zoe', 'Zyra',
  ],
  pick: [
    'Ahri', 'Akshan', 'Ashe', 'Bard', 'Blitzcrank', 'Elise', 'Fiddlesticks', 'Jhin', 'LeBlanc', 'Lee Sin',
    'Lissandra', 'Malzahar', 'Morgana', 'Nautilus', 'Neeko', 'Nidalee', 'Pyke', 'Rakan', 'Rek’Sai', "Rek'Sai",
    'Locke', 'Shaco', 'Twisted Fate', 'Vex', 'Vi', 'Zoe', 'Zyra', 'Zaahen',
  ],
  splitpush: [
    'Akshan', 'Camille', 'Fiora', 'Gangplank', 'Garen', 'Gwen', 'Illaoi', 'Jax', 'Jayce', 'Kennen', 'Nasus',
    'Quinn', 'Riven', 'Shen', 'Singed', 'Tryndamere', 'Udyr', 'Vayne', 'Yorick',
  ],
};

const STYLES_BY_CHAMPION = new Map<string, Set<DraftApproachStyle>>();
Object.entries(STYLE_CHAMPIONS).forEach(([style, names]) => {
  names.forEach((name) => {
    const key = normalizeName(name);
    const styles = STYLES_BY_CHAMPION.get(key) || new Set<DraftApproachStyle>();
    styles.add(style as DraftApproachStyle);
    STYLES_BY_CHAMPION.set(key, styles);
  });
});

const APPROACHES: ApproachBlueprint[] = [
  {
    id: 'engage-dive',
    title: 'Catch → engage',
    winCondition: 'Find one target first, then turn the pick into a full fight.',
    pivot: 'If they group around their carry, chain the catch into hard engage; do not dive alone.',
    jobs: [
      { label: 'Catch', styles: ['pick'], reason: 'Creates the first numbers edge before an objective setup.' },
      { label: 'Follow-up', styles: ['engage', 'dive'], reason: 'Turns that first catch into a fight before their carries can reset.' },
      { label: 'Reset', styles: ['peel'], reason: 'Keeps a disengage or save available if the first entry is answered.' },
    ],
    counterStyles: ['peel'],
    banReason: 'Remove the reset that could stop our first catch from becoming a winning fight.',
  },
  {
    id: 'protect-carry',
    title: 'Frontline + peel',
    winCondition: 'Hold a stable front line while our carry wins the extended fight.',
    pivot: 'When their diver commits, peel first; once the threat is spent, turn back to front-to-back.',
    jobs: [
      { label: 'Front line', styles: ['engage'], reason: 'Soaks the first entry and gives our carry a safe line to hit through.' },
      { label: 'Peel', styles: ['peel'], reason: 'Stops one dive from removing our main damage before the fight develops.' },
      { label: 'Damage clock', styles: ['scaling'], reason: 'Rewards us for surviving the first rotation and playing the longer fight.' },
    ],
    counterStyles: ['dive', 'pick'],
    banReason: 'Take away the backline access that can bypass our front line and reach the carry first.',
  },
  {
    id: 'poke-pick',
    title: 'Poke → engage',
    winCondition: 'Pressure the approach, then commit when their health or formation breaks.',
    pivot: 'If poke creates a low target, engage before they reset; if not, keep sieging and preserve cooldowns.',
    jobs: [
      { label: 'Range', styles: ['poke'], reason: 'Makes them spend health or give ground before river entry.' },
      { label: 'Commit', styles: ['engage'], reason: 'Converts a low-health approach into control of the objective area.' },
      { label: 'Finish', styles: ['dive', 'pick'], reason: 'Reaches the isolated target when the first rotation lands.' },
    ],
    counterStyles: ['engage', 'dive'],
    banReason: 'Deny the fight-start that can punish us before our ranged pressure controls the approach.',
  },
];

const CHAMPION_TOOLS: Record<string, string> = {
  aatrox: 'World Ender lets him threaten a second entry after the first knock-up.',
  ahri: 'Charm creates a clean catch angle before the team commits.',
  alistar: 'Headbutt–Pulverize can start a fight or peel a diver off the carry.',
  amumu: 'Bandage Toss starts a catch from range; Curse of the Sad Mummy punishes grouped targets.',
  annie: 'A ready stun makes the threat of Tibbers shape where the opponent can stand.',
  ashe: 'Enchanted Crystal Arrow starts a pick from range, while Hawkshot checks the route in.',
  bard: 'Tempered Fate can split a formation and create a numbers window around an objective.',
  braum: 'Unbreakable blocks a projectile line, while Stand Behind Me keeps him beside the carry.',
  camille: 'The Hextech Ultimatum isolates one target so the team can commit without chasing.',
  diana: 'Moonfall pulls grouped targets together for a follow-up engage.',
  fizz: 'Playful / Trickster lets him enter a backline fight and avoid the first return burst.',
  gnar: 'A well-timed wall stun turns a narrow river entrance into a fight-winning choke.',
  hecarim: 'Onslaught of Shadows reaches the backline and disrupts a grouped formation.',
  ivern: 'Brushmaker creates cover for an approach, while Daisy gives the team a second front line.',
  janna: 'Monsoon can break a dive and reset the space around the carry.',
  jarvaniv: 'Cataclysm traps the priority target so ranged follow-up can connect.',
  jinx: 'A takedown reset can turn the first catch into a cascading fight.',
  kaisa: 'Killer Instinct follows allied marks into the backline rather than starting alone.',
  karma: 'Mantra-empowered poke pressures the approach; Inspire can speed an engage or disengage.',
  leona: 'Solar Flare starts at range; Zenith Blade commits after a target is marked.',
  lulu: 'Polymorph interrupts one diver; Wild Growth can reset a backline collapse.',
  malphite: 'Unstoppable Force gives the team a direct initiation when the opponent groups.',
  milio: 'Warm Hugs extends an ally’s range, while Breath of Life can undo a layered catch.',
  morgana: 'Black Shield denies one key catch; Soul Shackles punishes a clumped entry.',
  nautilus: 'Depth Charge follows a priority target through the formation and starts follow-up.',
  nocturne: 'Paranoia removes vision before a side-lane catch and gives direct backline access.',
  orianna: 'Command: Shockwave makes grouped entry dangerous and gives the ball a clear engage timer.',
  poppy: 'Steadfast Presence can stop a dash-based dive before it reaches the carry.',
  rakan: 'The Quickness creates a fast multi-target engage, then Battle Dance gives him an exit route.',
  sejuani: 'Glacial Prison starts a pick; Permafrost layers lockdown once allies join.',
  shen: 'Stand United turns a side-lane threat into a numbers advantage at the fight.',
  sivir: 'On The Hunt lets the team choose between a coordinated entry and a clean disengage.',
  taliyah: 'Threaded Volley controls a narrow approach, and Weaver’s Wall can split the response.',
  thresh: 'Death Sentence creates a pick while Dark Passage gives the caught ally a way out.',
  vi: 'Cease and Desist gives reliable access to one protected backline target.',
  xayah: 'Featherstorm can deny the first dive and leave a punish window on the committed attackers.',
  zac: 'Elastic Slingshot threatens initiation from outside the opponent’s expected engage range.',
};

const CHAMPION_TOOLS_BY_NAME = new Map(
  Object.entries(CHAMPION_TOOLS).map(([name, text]) => [normalizeName(name), text]),
);

function normalizeName(name: string) {
  return name.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]/g, '');
}

function normalizeRole(role: string) {
  return role === 'ADC' ? 'Bot' : role;
}

function championStyles(champion: Champion) {
  return STYLES_BY_CHAMPION.get(normalizeName(champion.name));
}

export function getDraftApproachStyles(champion: Champion): DraftApproachStyle[] {
  return [...(championStyles(champion) || [])];
}

function sameRoleChampionIds(champions: Champion[], role: string) {
  return champions.filter((champion) => champion.roles.map(normalizeRole).includes(role)).map(({ id }) => id);
}

function specialtyFor(player: SelectedPlayer, champion: Champion, champions: Champion[], evidence?: DraftTacticalEvidence) {
  return getPlayerSpecialty(player.playerId, champion.id, evidence, sameRoleChampionIds(champions, normalizeRole(player.role)));
}

function valueFor(player: SelectedPlayer, champion: Champion, input: DraftApproachInput) {
  return estimateChampionValue(
    champion.id,
    player.playerId,
    sameRoleChampionIds(input.champions, normalizeRole(player.role)),
    input.evidence,
  );
}

function playerUseCount(profile: TeamDraftProfile | undefined, playerId: string, championId: number) {
  return profile?.weightedPlayerChampionPicks?.[playerId]?.[championId]
    || profile?.playerChampionPicks?.[playerId]?.[championId]
    || 0;
}

interface PatchPresence {
  picks: number;
  games: number;
}

function patchPresence(championId: number, meta: DraftApproachInput['meta']): PatchPresence | undefined {
  if (!meta?.currentPatch) return undefined;
  return { picks: meta.currentPatchPickCounts?.[championId] || 0, games: meta.currentPatchGames || 0 };
}

function uncertaintyPoints(sd: number) {
  return Math.round(sd * 1280) / 10;
}

function patchPresenceLine(champion: Champion, patch: PatchPresence, patchName: string) {
  return `latest indexed patch ${patchName}: ${patch.picks}/${patch.games} game drafts picked ${champion.name}`;
}

function valueComponentLine(label: string, value: ChampionValueEstimate, playerName: string) {
  const parts: string[] = [];
  if (value.meta) {
    const edge = Math.round(value.meta.edge * 100);
    parts.push(`league champion result context ${Math.round(value.meta.rate * 100)}% (${value.meta.wins}–${value.meta.games - value.meta.wins}, ${value.meta.games} games), ${edge >= 0 ? '+' : ''}${edge} pp vs 50% ±${uncertaintyPoints(value.meta.sd)} (approx. 80% band; n_eff ${value.meta.nEff.toFixed(1)}); excluded from ranking because it did not clear the held-out series-bootstrap gate`);
  } else {
    parts.push('league champion result unavailable');
  }
  if (value.player) {
    const edge = Math.round(value.player.edge * 100);
    parts.push(`${playerName} ${edge >= 0 ? '+' : ''}${edge} pp vs same-role baseline ±${uncertaintyPoints(value.player.edgeSd)} (approx. 80% band; ${value.player.wins}–${value.player.games - value.player.wins} on this champion; n_eff ${value.player.nEff.toFixed(1)})`);
  } else {
    parts.push('no selected-player champion result; player contribution stays neutral');
  }
  const uncertainty = value.sd === undefined ? 'uncertainty unavailable' : `approx ±${uncertaintyPoints(value.sd)} pp`;
  return `${label}: ${Math.round(value.rate * 100)}% ${uncertainty}; ${parts.join('; ')}. Player-relative historical context only, not matchup win odds or causal champion impact.`;
}


function candidateStat(candidate: RankedPick, alternatives: RankedPick[], input: DraftApproachInput) {
  const { champion, player, value } = candidate;
  let stat = valueComponentLine(`${champion.name} player-relative estimate`, value, player.name);
  const patch = candidate.patch;
  if (patch?.picks && patch.games > 0 && input.meta?.currentPatch) {
    stat += ` Patch eligibility: ${patchPresenceLine(champion, patch, input.meta.currentPatch)}; usage is not added to value.`;
  }
  const sameRole = alternatives.filter((alternative) => alternative.role === candidate.role);
  const pool = sameRole.length ? sameRole : alternatives;
  const comparator = pool
    .filter((alternative) => alternative.champion.id !== champion.id)
    .sort((a, b) => b.value.rate - a.value.rate || a.champion.name.localeCompare(b.champion.name))[0];

  if (!comparator) return { stat, versus: 'No other legal option in this approach is available for comparison.' };
  if (!value.player && !comparator.value.player) {
    return { stat, versus: `No selected-player results separate ${champion.name} from ${comparator.champion.name}; both remain neutral estimates.` };
  }
  const lead = Math.round((value.rate - comparator.value.rate) * 100);
  const uncertainty = (value.sd || 0) + (comparator.value.sd || 0);
  const overlap = Math.abs(value.rate - comparator.value.rate) <= uncertainty
    ? ' The uncertainty bands overlap, so the point-estimate lead is not a robust separator.'
    : '';
  return {
    stat,
    versus: `Next same-role option ${comparator.champion.name}: ${Math.round(comparator.value.rate * 100)}%${comparator.value.sd === undefined ? '' : ` ± ${uncertaintyPoints(comparator.value.sd)} pp`}; ${lead >= 0 ? '+' : ''}${lead} pp point-estimate difference.${overlap}`,
  };
}

function playabilityFor(
  championId: number,
  specialty: ReturnType<typeof getPlayerSpecialty>,
  meta: DraftApproachInput['meta'],
): { playability: DraftApproachRecommendation['playability'] } | null {
  if (!meta) return { playability: 'not-checked' };
  if ((meta.currentPatchPickCounts?.[championId] || 0) > 0) return { playability: 'current-patch' };
  if ((meta.weightedPickCounts?.[championId] || 0) >= WEIGHTED_PICK_THRESHOLD) return { playability: 'recent-league' };
  if (specialty) return { playability: 'pocket-pick' };
  return null;
}

function roleContribution(role: string, style: DraftApproachStyle) {
  const lane = role === 'Bot' ? 'bot lane' : `${role.toLowerCase()} lane`;
  const contributions: Record<DraftApproachStyle, string> = {
    engage: `Adds a ${lane} way to start the fight.`,
    dive: `Adds a ${lane} route onto a backline target.`,
    peel: `Adds a ${lane} answer when a diver reaches the carry.`,
    scaling: `Adds a ${lane} damage threat if the game reaches later fights.`,
    poke: `Adds a ${lane} source of pressure before the team enters river.`,
    pick: `Adds a ${lane} way to catch someone before the objective setup.`,
    splitpush: `Adds a ${lane} side-lane threat that can pull a defender away.`,
  };
  return contributions[style];
}

function championContribution(champion: Champion, role: string, style: DraftApproachStyle) {
  return CHAMPION_TOOLS_BY_NAME.get(normalizeName(champion.name)) || roleContribution(role, style);
}

function makeUniqueReasons(recommendations: DraftApproachRecommendation[]) {
  const seen = new Set<string>();
  return recommendations.map((recommendation) => {
    if (!seen.has(recommendation.reason)) {
      seen.add(recommendation.reason);
      return recommendation;
    }
    const reason = `${recommendation.reason} ${recommendation.champion.name} is a secondary ${recommendation.role} answer; keep it only if there are not three distinct roles to cover.`;
    seen.add(reason);
    return { ...recommendation, reason };
  });
}

interface RankedPick {
  champion: Champion;
  role: string;
  player: SelectedPlayer;
  specialty?: ReturnType<typeof getPlayerSpecialty>;
  value: ChampionValueEstimate;
  patch?: PatchPresence;
  availability: NonNullable<ReturnType<typeof playabilityFor>>;
  reason: string;
  style: DraftApproachStyle;
  job: string;
  playability: DraftApproachRecommendation['playability'];
  score: number;
}

interface RankedPickPlan {
  selected: RankedPick[];
  groups: RankedPick[][];
  score: number;
}

function searchRankedPicks(
  blueprint: ApproachBlueprint,
  input: DraftApproachInput,
  additionallyUnavailable: number[] = [],
): RankedPickPlan {
  const unavailable = new Set([...input.unavailable, ...additionallyUnavailable]);
  const groups = blueprint.jobs.map((job) => {
    const candidates = input.ownPlayers.flatMap((player) => {
      const role = normalizeRole(player.role);
      return input.champions.flatMap((champion) => {
        if (unavailable.has(champion.id) || !champion.roles.map(normalizeRole).includes(role)) return [];
        const styles = championStyles(champion);
        const style = job.styles.find((candidateStyle) => styles?.has(candidateStyle));
        if (!style) return [];
        const specialty = specialtyFor(player, champion, input.champions, input.evidence);
        const availability = playabilityFor(champion.id, specialty, input.meta);
        if (!availability) return [];
        const value = valueFor(player, champion, input);
        const patch = patchPresence(champion.id, input.meta);
        return [{
          champion,
          role,
          player,
          specialty,
          value,
          patch,
          availability,
          reason: '',
          style,
          job: job.label,
          playability: availability.playability,
          score: value.rate,
        } satisfies RankedPick];
      });
    }).sort((a, b) => b.score - a.score || a.role.localeCompare(b.role) || a.champion.name.localeCompare(b.champion.name));

    const roleCounts = new Map<string, number>();
    return candidates.filter((candidate) => {
      const count = roleCounts.get(candidate.role) || 0;
      if (count >= 6) return false;
      roleCounts.set(candidate.role, count + 1);
      return true;
    });
  });

  let best: RankedPick[] = [];
  let bestScore = -Infinity;
  const selected: RankedPick[] = [];
  const roles = new Set<string>();
  const champions = new Set<number>();
  const evaluate = (score: number) => {
    const styleCount = new Set(selected.map(({ style }) => style)).size;
    if (selected.length < 2 || styleCount < 2) return;
    const total = selected.length * 1000 + styleCount * 100 + score;
    if (total > bestScore) {
      best = [...selected];
      bestScore = total;
    }
  };
  const search = (jobIndex: number, score: number) => {
    if (jobIndex === groups.length) {
      evaluate(score);
      return;
    }
    for (const candidate of groups[jobIndex]) {
      if (roles.has(candidate.role) || champions.has(candidate.champion.id)) continue;
      roles.add(candidate.role);
      champions.add(candidate.champion.id);
      selected.push(candidate);
      search(jobIndex + 1, score + candidate.score);
      selected.pop();
      champions.delete(candidate.champion.id);
      roles.delete(candidate.role);
    }
    search(jobIndex + 1, score);
  };
  search(0, 0);

  return { selected: best, groups, score: Number.isFinite(bestScore) ? bestScore : 0 };
}

function recommendationsFromPlan(
  blueprint: ApproachBlueprint,
  input: DraftApproachInput,
  plan: RankedPickPlan,
): DraftApproachRecommendation[] {
  const recommendations = plan.selected.map((candidate) => {
    const jobIndex = blueprint.jobs.findIndex(({ label }) => label === candidate.job);
    const alternatives = plan.groups[jobIndex] || [];
    const comparison = candidateStat(candidate, alternatives.filter(({ champion: other }) => other.id !== candidate.champion.id), input);
    const tool = `${championContribution(candidate.champion, candidate.role, candidate.style)} ${blueprint.jobs[jobIndex]?.reason || ''}`.trim();
    const reason = `${comparison.stat} ${comparison.versus} ${tool}`;
    return {
      champion: candidate.champion,
      role: candidate.role,
      reason,
      style: candidate.style,
      job: candidate.job,
      playability: candidate.playability,
      stat: comparison.stat,
      versus: comparison.versus,
      tool,
      value: candidate.value,
    } satisfies DraftApproachRecommendation;
  });
  return makeUniqueReasons(recommendations);
}

function buildFragility(blueprint: ApproachBlueprint, input: DraftApproachInput, original: RankedPickPlan): DraftApproachFragility | undefined {
  if (!original.selected.length) return undefined;
  const candidates = original.selected.map((candidate) => {
    const rerun = searchRankedPicks(blueprint, input, [candidate.champion.id]);
    const replacement = rerun.selected.find((alternative) => alternative.job === candidate.job);
    return {
      candidate,
      replacement,
      scoreDrop: Math.max(0, original.score - rerun.score),
    };
  }).sort((a, b) => b.scoreDrop - a.scoreDrop || a.candidate.champion.name.localeCompare(b.candidate.champion.name));
  const { candidate, replacement, scoreDrop } = candidates[0];
  return {
    champion: candidate.champion,
    job: candidate.job,
    replacement: replacement?.champion,
    replacementRole: replacement?.role,
    jobKept: Boolean(replacement),
    scoreDrop,
    fromEstimate: candidate.value.sd === undefined ? undefined : {
      rate: candidate.value.rate,
      sd: candidate.value.sd,
      nEff: candidate.value.meta?.nEff || candidate.value.player?.nEff || 0,
    },
    toEstimate: !replacement || replacement.value.sd === undefined ? undefined : {
      rate: replacement.value.rate,
      sd: replacement.value.sd,
      nEff: replacement.value.meta?.nEff || replacement.value.player?.nEff || 0,
    },
  };
}

interface RankedBan {
  champion: Champion;
  role: string;
  player: SelectedPlayer;
  value: ChampionValueEstimate;
  replacementGap: { amount: number; champion?: Champion; value?: ChampionValueEstimate };
  availability: NonNullable<ReturnType<typeof playabilityFor>>;
  style: DraftApproachStyle;
  useCount: number;
  rawUseCount: number;
  score: number;
}

function banComparison(candidate: RankedBan) {
  const replacement = candidate.replacementGap;
  const fallback = replacement.champion;
  const gap = Math.round(replacement.amount * 100);
  const usage = candidate.rawUseCount > 0
    ? ` ${candidate.player.name} has played it in ${candidate.rawUseCount} GRID games.`
    : '';
  return {
    stat: `${valueComponentLine(`If left open, ${candidate.champion.name}`, candidate.value, candidate.player.name)}${usage}`,
    versus: fallback
      ? `Best supported same-role fallback: ${fallback.name} (${Math.round((replacement.value?.rate ?? 0.5) * 100)}% player-relative estimate). Difference: ${gap >= 0 ? '+' : ''}${gap} pp; this is not a predicted ban effect.`
      : `No supported same-role value comparison is available; this counter is surfaced from tactical fit and opponent use, not a measured replacement cost.`,
  };
}

function buildBans(
  blueprint: ApproachBlueprint,
  input: DraftApproachInput,
  ownPicks: DraftApproachRecommendation[],
): DraftApproachRecommendation[] {
  const unavailable = new Set(input.unavailable);
  ownPicks.forEach(({ champion }) => unavailable.add(champion.id));
  const candidates = input.enemyPlayers.flatMap((player) => {
    const role = normalizeRole(player.role);
    return input.champions.flatMap((champion) => {
      if (unavailable.has(champion.id) || !champion.roles.map(normalizeRole).includes(role)) return [];
      const styles = championStyles(champion);
      const counterFit = styles ? blueprint.counterStyles.findIndex((style) => styles.has(style)) : -1;
      if (counterFit < 0) return [];
      const useCount = playerUseCount(input.enemyProfile, player.playerId, champion.id);
      const rawUseCount = input.enemyProfile?.playerChampionPicks?.[player.playerId]?.[champion.id] || 0;
      const specialty = specialtyFor(player, champion, input.champions, input.evidence);
      if (useCount <= 0 && !specialty) return [];
      const availability = playabilityFor(champion.id, specialty, input.meta);
      if (!availability) return [];
      const style = blueprint.counterStyles[counterFit];
      const value = valueFor(player, champion, input);
      const otherOptions = input.champions
        .filter((other) => other.id !== champion.id && !unavailable.has(other.id)
          && other.roles.map(normalizeRole).includes(role))
        .flatMap((other) => {
          const otherSpecialty = specialtyFor(player, other, input.champions, input.evidence);
          if (!playabilityFor(other.id, otherSpecialty, input.meta)) return [];
          const otherValue = valueFor(player, other, input);
          return otherValue.player ? [{ champion: other, value: otherValue }] : [];
        })
        .sort((a, b) => b.value.rate - a.value.rate);
      const fallback = value.player ? otherOptions[0] : undefined;
      const replacementGap = {
        amount: value.rate - (fallback?.value.rate ?? 0.5),
        champion: fallback?.champion,
        value: fallback?.value,
      };
      return [{
        champion,
        role,
        player,
        value,
        replacementGap,
        availability,
        style,
        useCount,
        rawUseCount,
        score: replacementGap.amount,
      } satisfies RankedBan];
    });
  }).sort((a, b) => b.score - a.score || b.useCount - a.useCount || a.champion.name.localeCompare(b.champion.name));

  const eligibleRoles = new Set(candidates.map(({ role }) => role));
  const selected: typeof candidates = [];
  const championIds = new Set<number>();
  const selectedRoles = new Set<string>();
  for (const candidate of candidates) {
    if (championIds.has(candidate.champion.id) || selectedRoles.has(candidate.role)) continue;
    selected.push(candidate);
    championIds.add(candidate.champion.id);
    selectedRoles.add(candidate.role);
    if (selected.length === 3) break;
  }
  if (eligibleRoles.size < 3) {
    for (const candidate of candidates) {
      if (selected.length === 3) break;
      if (championIds.has(candidate.champion.id)) continue;
      selected.push(candidate);
      championIds.add(candidate.champion.id);
    }
  }
  const recommendations = selected.map((candidate) => {
    const comparison = banComparison(candidate);
    const tool = `${championContribution(candidate.champion, candidate.role, candidate.style)} ${blueprint.banReason}`;
    const reason = `${comparison.stat} ${comparison.versus} ${tool}`;
    return {
      champion: candidate.champion,
      role: candidate.role,
      reason,
      style: candidate.style,
      job: 'Counter',
      playability: candidate.availability.playability,
      stat: comparison.stat,
      versus: comparison.versus,
      tool,
      value: candidate.value,
      replacement: candidate.replacementGap.champion ? {
        fromRate: candidate.value.rate,
        fromSd: candidate.value.sd || 0,
        toRate: candidate.replacementGap.value?.rate ?? 0.5,
        toSd: candidate.replacementGap.value?.sd,
        toChampion: candidate.replacementGap.champion,
      } : undefined,
    } satisfies DraftApproachRecommendation;
  });
  return makeUniqueReasons(recommendations);
}

export function buildDraftApproaches(input: DraftApproachInput): DraftApproach[] {
  return APPROACHES.map((blueprint) => {
    const pickPlan = searchRankedPicks(blueprint, input);
    const picks = recommendationsFromPlan(blueprint, input, pickPlan);
    return {
      id: blueprint.id,
      title: blueprint.title,
      winCondition: blueprint.winCondition,
      pivot: blueprint.pivot,
      picks,
      bans: buildBans(blueprint, input, picks),
      fragility: buildFragility(blueprint, input, pickPlan),
    };
  });
}

const DRAFT_ROLES = ['Top', 'Jungle', 'Mid', 'Bot', 'Support'];

function roleAssignments(championIds: number[], champions: Champion[]) {
  const championById = new Map(champions.map((champion) => [champion.id, champion]));
  const options = championIds.map((id) => [...new Set((championById.get(id)?.roles || [])
    .map(normalizeRole).filter((role) => DRAFT_ROLES.includes(role)))]);
  if (options.some((roles) => roles.length === 0)) return [];
  const assignments: string[][] = [];
  const assigned: string[] = [];
  const visit = (index: number, used: Set<string>) => {
    if (index === options.length) {
      assignments.push([...assigned]);
      return;
    }
    options[index].forEach((role) => {
      if (used.has(role)) return;
      used.add(role);
      assigned.push(role);
      visit(index + 1, used);
      assigned.pop();
      used.delete(role);
    });
  };
  visit(0, new Set());
  return assignments;
}

function canFillJobs(jobs: ApproachJob[], champions: Champion[], roles: string[]) {
  const candidatesByJob = jobs.map((job) => roles.filter((role) => champions.some((champion) =>
    champion.roles.map(normalizeRole).includes(role) && job.styles.some((style) => championStyles(champion)?.has(style)))));
  const used = new Set<string>();
  const match = (jobIndex: number): boolean => {
    if (jobIndex === candidatesByJob.length) return true;
    return candidatesByJob[jobIndex].some((role) => {
      if (used.has(role)) return false;
      used.add(role);
      const possible = match(jobIndex + 1);
      used.delete(role);
      return possible;
    });
  };
  return match(0);
}

export function getOpenPlans(championIds: number[], champions: Champion[], openSlots: number, unavailable: number[] = []): string[] {
  const uniqueIds = [...new Set(championIds)];
  const byId = new Map(champions.map((champion) => [champion.id, champion]));
  const picked = uniqueIds.map((id) => byId.get(id)).filter((champion): champion is Champion => Boolean(champion));
  if (picked.length !== uniqueIds.length || openSlots < 0 || roleAssignments(uniqueIds, champions).length === 0) return [];
  const unavailableIds = new Set([...uniqueIds, ...unavailable]);
  const futureCandidates = champions.filter((champion) => !unavailableIds.has(champion.id));
  const styles = picked.map((champion) => championStyles(champion));
  return APPROACHES.filter((blueprint) => roleAssignments(uniqueIds, champions).some((assignment) => {
    const occupiedRoles = new Set(assignment);
    const matchedJobs = new Set<number>();
    const matchPicked = (pickIndex: number): boolean => {
      if (pickIndex === picked.length) {
        const remainingJobs = blueprint.jobs.filter((_, index) => !matchedJobs.has(index));
        const freeRoles = DRAFT_ROLES.filter((role) => !occupiedRoles.has(role));
        if (remainingJobs.length > Math.min(openSlots, freeRoles.length)) return false;
        return canFillJobs(remainingJobs, futureCandidates, freeRoles);
      }
      const championStylesForPick = styles[pickIndex];
      for (let jobIndex = 0; jobIndex < blueprint.jobs.length; jobIndex += 1) {
        if (matchedJobs.has(jobIndex) || !championStylesForPick
          || !blueprint.jobs[jobIndex].styles.some((style) => championStylesForPick.has(style))) continue;
        matchedJobs.add(jobIndex);
        if (matchPicked(pickIndex + 1)) return true;
        matchedJobs.delete(jobIndex);
      }
      return matchPicked(pickIndex + 1);
    };
    return matchPicked(0);
  })).map(({ title }) => title);
}