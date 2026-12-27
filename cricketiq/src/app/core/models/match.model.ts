export type MatchFormat = 'TEST' | 'ODI' | 'T20';

export type MatchStatusType =
  | 'In play'
  | 'Innings break'
  | 'Tea'
  | 'Lunch'
  | 'Stumps'
  | 'Finished'
  | 'Upcoming';

export type TeamBadgeKind =
  | 'flag-sl'
  | 'flag-nz'
  | 'flag-bd'
  | 'flag-in'
  | 'flag-au'
  | 'flag-np'
  | 'crest-speen'
  | 'crest-amo'
  | 'crest-northants'
  | 'crest-middlesex'
  | 'crest-hampshire'
  | 'crest-somerset'
  | 'crest-gloucs'
  | 'crest-lancs'
  | 'crest-warwicks'
  | 'crest-essex'
  | 'crest-bandeamir'
  | 'crest-boost'
  | 'crest-sudur'
  | 'crest-rcb'
  | 'crest-mi'
  | 'crest-surrey'
  | 'crest-yorkshire'
  | 'crest-victoria'
  | 'crest-nsw'
  | 'generic';

export interface TeamScore {
  name: string;
  shortName: string;
  score?: string;
  badge: TeamBadgeKind;
  accentColor: string;
  logoUrl?: string | null;
}

export interface MatchBattingStat {
  player: string;
  team: string;
  runs: string;
  balls: string;
  fours: string;
  sixes: string;
  strikeRate: string;
}

export interface MatchBowlingStat {
  player: string;
  team: string;
  overs: string;
  maidens: string;
  runs: string;
  wickets: string;
  economy: string;
}

export interface CricketMatch {
  id: string;
  league: string;
  format: MatchFormat;
  date: string; // YYYY-MM-DD for filtering
  kickoffUtc?: string; // ISO timestamp for accurate recent-first sorting
  displayStartTime: string; // e.g. "16. apr. · 06:30"
  status: MatchStatusType;
  isLive: boolean;
  note: string;
  homeTeam: TeamScore;
  awayTeam: TeamScore;
  venue: string;
  toss: string;
  matchNumber?: string;
  hasOdds?: boolean;
  broadcast?: string | null;
  topPerformers?: string[];
  battingSummary?: MatchBattingStat[];
  bowlingSummary?: MatchBowlingStat[];
}
