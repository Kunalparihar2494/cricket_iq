export interface BigBallTeam {
  id: string;
  name: string;
  short_name: string | null;
  logo_url: string | null;
}

export interface BigBallScore {
  home: number | null;
  away: number | null;
}

export interface BigBallLinescore {
  home?: number[];
  away?: number[];
}

export interface BigBallMatch {
  id: string;
  sport: string;
  league: string;
  home: BigBallTeam;
  away: BigBallTeam;
  kickoff_utc: string;
  status: string;
  score: BigBallScore | null;
  linescore: BigBallLinescore | null;
  attendance: number | null;
  broadcast: string | null;
  round: string | null;
  has_odds: boolean;
}

export interface BigBallMeta {
  source?: string;
  cached?: boolean;
  request_id?: string;
  note?: string;
  cache_age_ms?: number;
}

export interface BigBallMatchesResponse {
  data: BigBallMatch[];
  meta?: BigBallMeta;
  error: string | null;
}
