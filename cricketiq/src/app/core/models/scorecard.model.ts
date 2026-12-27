export interface OverMilestone {
  over: 6 | 10 | 15 | 20;
  label: string;
  runs: number | null;
  wickets: number | null;
  runRate: string | null;
  isEstimated: boolean;
}

export interface BatterScoreRow {
  name: string;
  dismissal: string;
  runs: string;
  balls: string;
  fours: string;
  sixes: string;
  strikeRate: string;
}

export interface BowlerScoreRow {
  name: string;
  overs: string;
  maidens: string;
  runs: string;
  wickets: string;
  economy: string;
}

export interface InningsScorecard {
  title: string;
  teamName: string;
  totalDisplay: string;
  oversDisplay?: string;
  extras?: string;
  sessionOvers: OverMilestone[];
  batting: BatterScoreRow[];
  bowling: BowlerScoreRow[];
  fallOfWickets?: string[];
}

export interface MatchScorecard {
  matchId: string;
  source: 'live' | 'sample' | 'fallback';
  innings: InningsScorecard[];
  rawNote?: string;
}
