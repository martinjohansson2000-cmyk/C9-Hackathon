export interface CurrentTeam2026 {
  name: string;
  region: string;
  aliases?: string[];
}

// Riot's 2026 League Handbook / Global Power Rankings: active Tier 1 league teams.
export const CURRENT_TEAMS_2026: CurrentTeam2026[] = [
  { name: 'Sentinels', region: 'Americas · LCS' },
  { name: 'Cloud9 Kia', region: 'Americas · LCS' },
  { name: 'Dignitas', region: 'Americas · LCS' },
  { name: 'Disguised', region: 'Americas · LCS' },
  { name: 'FlyQuest', region: 'Americas · LCS' },
  { name: 'LYON', region: 'Americas · LCS' },
  { name: 'Shopify Rebellion', region: 'Americas · LCS' },
  { name: 'Team Liquid Alienware', region: 'Americas · LCS' },

  { name: 'Fluxo W7M', region: 'Americas · CBLOL' },
  { name: 'FURIA', region: 'Americas · CBLOL' },
  { name: 'LEVIATÁN', region: 'Americas · CBLOL' },
  { name: 'LOS', region: 'Americas · CBLOL' },
  { name: 'LOUD', region: 'Americas · CBLOL' },
  { name: 'paiN Gaming', region: 'Americas · CBLOL' },
  { name: 'RED Kalunga', region: 'Americas · CBLOL' },
  { name: 'Vivo Keyd Stars', region: 'Americas · CBLOL' },

  { name: 'BILIBILI GAMING', region: 'China · LPL' },
  { name: "Anyone's Legend", region: 'China · LPL' },
  { name: 'TOP ESPORTS', region: 'China · LPL' },
  { name: 'Invictus Gaming', region: 'China · LPL' },
  { name: 'Beijing JDG Esports', region: 'China · LPL' },
  { name: 'WeiboGaming', region: 'China · LPL' },
  { name: 'Shenzhen NINJAS IN PYJAMAS', region: 'China · LPL' },
  { name: "Xi'an Team WE", region: 'China · LPL' },
  { name: 'EDWARD GAMING', region: 'China · LPL' },
  { name: 'THUNDER TALK GAMING', region: 'China · LPL' },
  { name: 'LGD GAMING', region: 'China · LPL' },
  { name: 'Ultra Prime', region: 'China · LPL' },
  { name: 'Suzhou LNG Esports', region: 'China · LPL' },
  { name: 'Oh My God', region: 'China · LPL' },

  { name: 'GIANTX', region: 'EMEA · LEC' },
  { name: 'G2 Esports', region: 'EMEA · LEC' },
  { name: 'Fnatic', region: 'EMEA · LEC' },
  { name: 'Karmine Corp', region: 'EMEA · LEC' },
  { name: 'Movistar KOI', region: 'EMEA · LEC' },
  { name: 'Natus Vincere', region: 'EMEA · LEC' },
  { name: 'Shifters', region: 'EMEA · LEC' },
  { name: 'SK Gaming', region: 'EMEA · LEC' },
  { name: 'Team Heretics', region: 'EMEA · LEC' },
  { name: 'Team Vitality', region: 'EMEA · LEC' },

  { name: 'Gen.G Esports', region: 'Korea · LCK' },
  { name: 'T1', region: 'Korea · LCK' },
  { name: 'NONGSHIM RED FORCE', region: 'Korea · LCK' },
  { name: 'DN SOOPers', region: 'Korea · LCK', aliases: ['DN FREECS'] },
  { name: 'HANJIN BRION', region: 'Korea · LCK', aliases: ['OKSavingsBank BRION'] },
  { name: 'Hanwha Life Esports', region: 'Korea · LCK' },
  { name: 'Dplus KIA', region: 'Korea · LCK' },
  { name: 'kt Rolster', region: 'Korea · LCK', aliases: ['KT Rolster'] },
  { name: 'BNK FEARX', region: 'Korea · LCK', aliases: ['BNK FearX'] },
  { name: 'KIWOOM DRX', region: 'Korea · LCK', aliases: ['DRX'] },

  { name: 'CTBC Flying Oyster', region: 'Asia-Pacific · LCP' },
  { name: 'DetonatioN FocusMe', region: 'Asia-Pacific · LCP' },
  { name: 'Relove Deep Cross Gaming', region: 'Asia-Pacific · LCP' },
  { name: 'GAM Esports', region: 'Asia-Pacific · LCP' },
  { name: 'Ground Zero Gaming', region: 'Asia-Pacific · LCP' },
  { name: 'MVK Esports', region: 'Asia-Pacific · LCP' },
  { name: 'Fukuoka SoftBank HAWKS gaming', region: 'Asia-Pacific · LCP' },
  { name: 'Team Secret Whales', region: 'Asia-Pacific · LCP' },
];

export const SECONDARY_TEAMS_2026 = [
  { name: 'Karmine Corp Blue', region: 'EMEA · ERL (Tier 2)' },
  { name: 'Los Ratones', region: 'EMEA · ERL (Tier 2)' },
];
