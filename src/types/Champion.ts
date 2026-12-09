export interface Champion {
  id: number;
  name: string;
  title: string;
  roles: string[];
  region: string;
  image: string;
  gridId?: string;
  gamesPlayed?: number;
}

export type ChampionRole = 'Top' | 'Jungle' | 'Mid' | 'ADC' | 'Support';
export type ChampionRegion = 'Human' | 'Demon' | 'Dragon' | 'Spirit' | 'Void' | 'Celestial' | 'Other' | 'Yordle';
