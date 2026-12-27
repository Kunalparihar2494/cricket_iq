import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable, of } from 'rxjs';
import { CricketMatch } from '../models/match.model';
import {
  BatterScoreRow,
  BowlerScoreRow,
  InningsScorecard,
  MatchScorecard,
  OverMilestone,
} from '../models/scorecard.model';

const SESSION_MARKS: ReadonlyArray<{ over: 6 | 10 | 15 | 20; label: string; fraction: number }> = [
  { over: 6, label: 'Powerplay', fraction: 0.28 },
  { over: 10, label: 'Mid-Innings', fraction: 0.47 },
  { over: 15, label: 'Launch Phase', fraction: 0.72 },
  { over: 20, label: 'Final Total', fraction: 1.0 },
];

type AnyRecord = Record<string, unknown>;

@Injectable({
  providedIn: 'root',
})
export class ScorecardService {
  private readonly http = inject(HttpClient);

  getScorecard(match: CricketMatch, useLocalSample: boolean): Observable<MatchScorecard> {
    if (useLocalSample) {
      return of(this.buildSampleScorecard(match, 'sample'));
    }

    const params = new HttpParams().set('id', match.id);
    return this.http.get<unknown>('/api/scorecard', { params }).pipe(
      map((payload) => {
        const parsed = this.parseScorecardPayload(match, payload);
        if (parsed.innings.length > 0) {
          return parsed;
        }
        return this.buildSampleScorecard(
          match,
          'fallback',
          'Full innings breakdown was not provided by the API for this match yet — showing estimated phase pacing.',
        );
      }),
    );
  }

  buildSampleScorecard(
    match: CricketMatch,
    source: 'sample' | 'fallback',
    rawNote?: string,
  ): MatchScorecard {
    const homeRuns = this.parseNumericTotal(match.homeTeam.score);
    const awayRuns = this.parseNumericTotal(match.awayTeam.score);

    const innings: InningsScorecard[] = [];

    if (homeRuns !== null) {
      innings.push(this.createSampleInnings(match, match.homeTeam.name, match.awayTeam.name, homeRuns, 1));
    }
    if (awayRuns !== null) {
      innings.push(this.createSampleInnings(match, match.awayTeam.name, match.homeTeam.name, awayRuns, 2));
    }

    if (innings.length === 0) {
      innings.push({
        title: `${match.homeTeam.name} Innings`,
        teamName: match.homeTeam.name,
        totalDisplay: 'Yet to bat',
        sessionOvers: SESSION_MARKS.map((m) => ({
          over: m.over,
          label: m.label,
          runs: null,
          wickets: null,
          runRate: null,
          isEstimated: false,
        })),
        batting: [],
        bowling: [],
      });
    }

    return {
      matchId: match.id,
      source,
      innings,
      rawNote:
        rawNote ??
        (source === 'sample'
          ? 'Local sample scorecard generated from your match totals for UI testing. On Vercel, live data comes from /v1/cricket/matches/:id/scorecard.'
          : undefined),
    };
  }

  private parseScorecardPayload(match: CricketMatch, payload: unknown): MatchScorecard {
    const unwrapped = this.unwrapPayload(payload);
    const rawInningsList = this.findInningsArray(unwrapped);

    const innings: InningsScorecard[] = rawInningsList.map((raw, idx) =>
      this.mapRawInnings(raw, idx, match),
    );

    return {
      matchId: match.id,
      source: 'live',
      innings,
    };
  }

  private unwrapPayload(payload: unknown): AnyRecord {
    const root = this.asRecord(payload);
    if (!root) {
      return {};
    }

    const data = this.asRecord(root['data']);
    if (data) {
      const statsField = this.asRecord(data['stats']);
      const statsValue = this.asRecord(statsField?.['value']);
      if (statsValue) {
        return statsValue;
      }
      if (Array.isArray(statsField?.['value'])) {
        return { innings: statsField['value'] };
      }
      return data;
    }

    const statsField = this.asRecord(root['stats']);
    const statsValue = this.asRecord(statsField?.['value']);
    if (statsValue) {
      return statsValue;
    }

    return root;
  }

  private findInningsArray(obj: AnyRecord): AnyRecord[] {
    for (const key of ['innings', 'scorecard', 'scores', 'innings_list']) {
      const candidate = obj[key];
      if (Array.isArray(candidate) && candidate.length > 0) {
        return candidate.map((x) => this.asRecord(x)).filter((x): x is AnyRecord => x !== null);
      }
    }

    if (Array.isArray(obj['batting']) || Array.isArray(obj['batters']) || Array.isArray(obj['batsmen'])) {
      return [obj];
    }

    return [];
  }

  private mapRawInnings(raw: AnyRecord, idx: number, match: CricketMatch): InningsScorecard {
    const fallbackTeam = idx === 0 ? match.homeTeam.name : match.awayTeam.name;
    const teamName =
      this.asString(raw['team_name']) ??
      this.asString(this.asRecord(raw['team'])?.['name']) ??
      this.asString(raw['batting_team']) ??
      fallbackTeam;

    const title = this.asString(raw['title']) ?? this.asString(raw['name']) ?? `${teamName} Innings`;
    const runsVal = this.asNumber(raw['runs'] ?? raw['total_runs'] ?? raw['score']);
    const wicketsVal = this.asNumber(raw['wickets'] ?? raw['total_wickets']);
    const oversRaw = raw['overs'] ?? raw['total_overs'];
    const oversDisplay = oversRaw !== undefined && oversRaw !== null ? `${oversRaw} ov` : undefined;

    let totalDisplay =
      this.asString(raw['total']) ??
      (runsVal !== null
        ? wicketsVal !== null
          ? `${runsVal}/${wicketsVal}`
          : `${runsVal}`
        : (idx === 0 ? match.homeTeam.score : match.awayTeam.score) ?? '—');

    if (typeof raw['total'] === 'number') {
      totalDisplay = wicketsVal !== null ? `${raw['total']}/${wicketsVal}` : String(raw['total']);
    }

    const batting = this.mapBattingRows(raw['batting'] ?? raw['batters'] ?? raw['batsmen']);
    const bowling = this.mapBowlingRows(raw['bowling'] ?? raw['bowlers']);
    const fallOfWickets = this.mapFallOfWickets(raw['fall_of_wickets'] ?? raw['fow']);
    const extras = this.formatExtras(raw['extras']);

    const sessionOvers = this.extractSessionOvers(
      raw,
      runsVal ?? this.parseNumericTotal(totalDisplay),
      this.asNumber(oversRaw) ?? 20,
      match.format,
    );

    return {
      title,
      teamName,
      totalDisplay,
      oversDisplay,
      extras,
      sessionOvers,
      batting,
      bowling,
      fallOfWickets: fallOfWickets.length > 0 ? fallOfWickets : undefined,
    };
  }

  private mapBattingRows(input: unknown): BatterScoreRow[] {
    if (!Array.isArray(input)) {
      return [];
    }

    return input
      .map((item) => this.asRecord(item))
      .filter((r): r is AnyRecord => r !== null)
      .map((r) => {
        const name =
          this.asString(r['name']) ??
          this.asString(r['player_name']) ??
          this.asString(this.asRecord(r['player'])?.['name']) ??
          'Batter';
        const dismissal =
          this.asString(r['dismissal']) ??
          this.asString(r['how_out']) ??
          this.asString(r['status']) ??
          'not out';
        const runs = this.asNumber(r['runs'] ?? r['r']) ?? 0;
        const balls = this.asNumber(r['balls'] ?? r['b'] ?? r['balls_faced']) ?? 0;
        const fours = this.asNumber(r['fours'] ?? r['4s']) ?? 0;
        const sixes = this.asNumber(r['sixes'] ?? r['6s']) ?? 0;
        const srNum =
          this.asNumber(r['strike_rate'] ?? r['sr']) ?? (balls > 0 ? (runs / balls) * 100 : 0);

        return {
          name,
          dismissal,
          runs: String(runs),
          balls: String(balls),
          fours: String(fours),
          sixes: String(sixes),
          strikeRate: srNum.toFixed(1),
        };
      });
  }

  private mapBowlingRows(input: unknown): BowlerScoreRow[] {
    if (!Array.isArray(input)) {
      return [];
    }

    return input
      .map((item) => this.asRecord(item))
      .filter((r): r is AnyRecord => r !== null)
      .map((r) => {
        const name =
          this.asString(r['name']) ??
          this.asString(r['player_name']) ??
          this.asString(this.asRecord(r['player'])?.['name']) ??
          'Bowler';
        const oversRaw = r['overs'] ?? r['o'] ?? '0';
        const oversNum = this.asNumber(oversRaw) ?? 0;
        const maidens = this.asNumber(r['maidens'] ?? r['m']) ?? 0;
        const runs = this.asNumber(r['runs'] ?? r['r'] ?? r['runs_conceded']) ?? 0;
        const wickets = this.asNumber(r['wickets'] ?? r['w']) ?? 0;
        const econNum =
          this.asNumber(r['economy'] ?? r['econ'] ?? r['er']) ??
          (oversNum > 0 ? runs / oversNum : 0);

        return {
          name,
          overs: String(oversRaw),
          maidens: String(maidens),
          runs: String(runs),
          wickets: String(wickets),
          economy: econNum.toFixed(2),
        };
      });
  }

  private mapFallOfWickets(input: unknown): string[] {
    if (!Array.isArray(input)) {
      return [];
    }
    return input
      .map((item) => {
        if (typeof item === 'string') {
          return item;
        }
        const rec = this.asRecord(item);
        if (!rec) {
          return null;
        }
        const score = this.asString(rec['score']) ?? this.asNumber(rec['runs']);
        const wicket = this.asNumber(rec['wicket']);
        const over = rec['over'] ?? rec['overs'];
        const batter = this.asString(rec['batter']) ?? this.asString(rec['player']);
        return [
          wicket !== null && score !== null ? `${score}-${wicket}` : score,
          batter ? `(${batter}` : '',
          over !== undefined ? `${batter ? ', ' : '('}${over} ov)` : batter ? ')' : '',
        ]
          .filter(Boolean)
          .join(' ');
      })
      .filter((s): s is string => Boolean(s));
  }

  private formatExtras(extras: unknown): string | undefined {
    if (typeof extras === 'string' || typeof extras === 'number') {
      return String(extras);
    }
    const rec = this.asRecord(extras);
    if (!rec) {
      return undefined;
    }
    const total = this.asNumber(rec['total']);
    if (total !== null) {
      return String(total);
    }
    return undefined;
  }

  private extractSessionOvers(
    raw: AnyRecord,
    totalRuns: number | null,
    maxOvers: number,
    format: CricketMatch['format'],
  ): OverMilestone[] {
    // 1. Check explicit over-by-over / session array
    const explicit =
      raw['over_by_over'] ?? raw['overs_summary'] ?? raw['session_runs'] ?? raw['phases'];
    if (Array.isArray(explicit) && explicit.length > 0) {
      const byOver = new Map<number, { runs: number; wickets: number | null }>();
      let cumulativeRuns = 0;
      let cumulativeWickets = 0;

      for (const entry of explicit) {
        const rec = this.asRecord(entry);
        if (!rec) continue;
        const overNum = this.asNumber(rec['over'] ?? rec['over_number'] ?? rec['end_over']);
        if (overNum === null) continue;

        const cumRuns = this.asNumber(rec['cumulative_runs'] ?? rec['total_runs']);
        const overRuns = this.asNumber(rec['runs'] ?? rec['runs_in_over']);
        const cumWkts = this.asNumber(rec['cumulative_wickets'] ?? rec['total_wickets']);
        const overWkts = this.asNumber(rec['wickets']);

        cumulativeRuns = cumRuns !== null ? cumRuns : cumulativeRuns + (overRuns ?? 0);
        cumulativeWickets = cumWkts !== null ? cumWkts : cumulativeWickets + (overWkts ?? 0);
        byOver.set(Math.floor(overNum), {
          runs: cumulativeRuns,
          wickets: cumulativeWickets,
        });
      }

      if (byOver.size > 0) {
        return SESSION_MARKS.map((mark) => {
          const hit = byOver.get(mark.over);
          return {
            over: mark.over,
            label: mark.label,
            runs: hit ? hit.runs : null,
            wickets: hit ? hit.wickets : null,
            runRate: hit ? (hit.runs / mark.over).toFixed(2) : null,
            isEstimated: false,
          };
        });
      }
    }

    // 2. Fallback: clearly labeled estimated phase totals derived from innings total
    const effectiveOvers = maxOvers > 0 ? maxOvers : format === 'ODI' ? 50 : 20;
    return SESSION_MARKS.map((mark) => {
      if (totalRuns === null || mark.over > Math.max(effectiveOvers, 20)) {
        return {
          over: mark.over,
          label: mark.label,
          runs: null,
          wickets: null,
          runRate: null,
          isEstimated: true,
        };
      }

      const estimatedRuns =
        mark.over === 20 && effectiveOvers <= 20
          ? totalRuns
          : Math.min(totalRuns, Math.round((totalRuns * mark.over) / effectiveOvers * (0.94 + mark.fraction * 0.06)));

      return {
        over: mark.over,
        label: mark.label,
        runs: estimatedRuns,
        wickets: null,
        runRate: (estimatedRuns / mark.over).toFixed(2),
        isEstimated: true,
      };
    });
  }

  private createSampleInnings(
    match: CricketMatch,
    teamName: string,
    opponent: string,
    totalRuns: number,
    inningsNo: 1 | 2,
  ): InningsScorecard {
    const isOdi = match.format === 'ODI';
    const maxOvers = isOdi ? 50 : 20;
    const scale = isOdi ? (ov: number) => ov / 50 : (ov: number) => [0.27, 0.45, 0.72, 1][ [6, 10, 15, 20].indexOf(ov) ];

    const r6 = Math.round(totalRuns * (isOdi ? scale(6) * 1.1 : scale(6)));
    const r10 = Math.round(totalRuns * (isOdi ? scale(10) * 1.05 : scale(10)));
    const r15 = Math.round(totalRuns * (isOdi ? scale(15) * 1.02 : scale(15)));
    const r20 = isOdi ? Math.round(totalRuns * scale(20)) : totalRuns;

    const sessionOvers: OverMilestone[] = [
      { over: 6, label: 'Powerplay', runs: r6, wickets: 1, runRate: (r6 / 6).toFixed(2), isEstimated: true },
      { over: 10, label: 'Mid-Innings', runs: r10, wickets: 2, runRate: (r10 / 10).toFixed(2), isEstimated: true },
      { over: 15, label: 'Launch Phase', runs: r15, wickets: inningsNo === 1 ? 4 : 5, runRate: (r15 / 15).toFixed(2), isEstimated: true },
      { over: 20, label: isOdi ? '20-Over Mark' : 'Final Total', runs: r20, wickets: inningsNo === 1 ? 6 : 8, runRate: (r20 / 20).toFixed(2), isEstimated: true },
    ];

    // Distribute batting totals so they sum realistically to totalRuns - extras
    const extrasNum = Math.min(12, Math.max(4, Math.round(totalRuns * 0.05)));
    const batTotal = Math.max(totalRuns - extrasNum, 10);
    const shares = [0.29, 0.23, 0.19, 0.15, 0.09, 0.05];
    const batterNames =
      inningsNo === 1
        ? [`${teamName} Opener`, 'Top Order Batter', 'No. 3 Anchor', 'Middle Order', 'Finisher', 'All-Rounder']
        : ['Opening Batter', 'No. 2 Batter', 'Captain', 'Wicketkeeper', 'All-Rounder', 'Lower Order'];

    let remaining = batTotal;
    const batting: BatterScoreRow[] = shares.map((share, idx) => {
      const runs = idx === shares.length - 1 ? remaining : Math.max(2, Math.round(batTotal * share));
      remaining = Math.max(0, remaining - runs);
      const balls = Math.max(runs, Math.round(runs * (isOdi ? 1.08 : 0.78)));
      const fours = Math.floor(runs / (isOdi ? 10 : 8));
      const sixes = Math.floor(runs / (isOdi ? 38 : 22));
      return {
        name: batterNames[idx],
        dismissal: idx >= 4 ? 'not out' : `c sub b ${opponent} Pacer`,
        runs: String(runs),
        balls: String(balls),
        fours: String(fours),
        sixes: String(sixes),
        strikeRate: balls > 0 ? ((runs / balls) * 100).toFixed(1) : '0.0',
      };
    });

    const oversPerBowler = isOdi ? '10.0' : '4.0';
    const bowlingShares = [0.24, 0.21, 0.22, 0.18, 0.15];
    const bowlingWkts = [2, 2, 1, 1, 0];
    const bowling: BowlerScoreRow[] = bowlingShares.map((s, idx) => {
      const conceded = Math.round(totalRuns * s);
      const oversNum = Number(oversPerBowler);
      return {
        name: `${opponent} Bowler ${idx + 1}`,
        overs: oversPerBowler,
        maidens: idx === 0 && isOdi ? '1' : '0',
        runs: String(conceded),
        wickets: String(bowlingWkts[idx]),
        economy: (conceded / oversNum).toFixed(2),
      };
    });

    return {
      title: `${teamName} Innings`,
      teamName,
      totalDisplay: `${totalRuns}/${inningsNo === 1 ? 6 : 8}`,
      oversDisplay: `${maxOvers}.0 ov`,
      extras: `${extrasNum}`,
      sessionOvers,
      batting,
      bowling,
      fallOfWickets: [
        `${r6}-1 (6.0 ov)`,
        `${r10}-2 (10.0 ov)`,
        `${r15}-${inningsNo === 1 ? 4 : 5} (15.0 ov)`,
      ],
    };
  }

  private parseNumericTotal(score?: string): number | null {
    if (!score) return null;
    const match = score.match(/\d+/);
    return match ? Number(match[0]) : null;
  }

  private asRecord(val: unknown): AnyRecord | null {
    return val !== null && typeof val === 'object' && !Array.isArray(val) ? (val as AnyRecord) : null;
  }

  private asString(val: unknown): string | null {
    return typeof val === 'string' && val.trim() ? val.trim() : null;
  }

  private asNumber(val: unknown): number | null {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim() !== '' && Number.isFinite(Number(val))) {
      return Number(val);
    }
    return null;
  }
}
