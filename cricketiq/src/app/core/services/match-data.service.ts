import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { catchError, map, Observable, of, shareReplay, throwError } from 'rxjs';
import { LOCAL_SAMPLE_MATCHES } from '../data/local-matches.sample';
import { MANUAL_SCHEDULE_MATCHES } from '../data/manual-schedule';
import { BigBallMatch, BigBallMatchesResponse } from '../models/bigball-api.model';
import { CricketMatch, MatchFormat, MatchStatusType } from '../models/match.model';
import { deduplicateMatches } from '../../shared/utils/match-filters.util';

@Injectable({
  providedIn: 'root',
})
export class MatchDataService {
  private readonly http = inject(HttpClient);
  private readonly matches: CricketMatch[] = [
    // ── 2026-04-17 (13 matches) ───────────────────────────────────────────
    {
      id: 'sl-a-vs-nz-a-2026-04-17',
      league: 'NEW ZEALAND A IN SRI LANKA',
      format: 'TEST',
      date: '2026-04-17',
      displayStartTime: '16. apr. · 06:30',
      status: 'In play',
      isLive: true,
      note: 'Day 3 - NZ A trail by 20 runs.',
      homeTeam: {
        name: 'Sri Lanka A',
        shortName: 'SLA',
        score: '381',
        badge: 'flag-sl',
        accentColor: '#eab308',
      },
      awayTeam: {
        name: 'New Zealand A',
        shortName: 'NZA',
        score: '361/7 (125.3 ov)',
        badge: 'flag-nz',
        accentColor: '#3b82f6',
      },
      venue: 'Pallekele International Cricket Stadium, Kandy',
      toss: 'Sri Lanka A won the toss and elected to bat',
      matchNumber: '1st Unofficial Test',
      topPerformers: [
        'K. Mendis (SLA) — 112 (194)',
        'W. Young (NZA) — 94 (167)',
        'P. Jayasuriya (SLA) — 4/98 (38 ov)',
      ],
      battingSummary: [
        { player: 'K. Mendis', team: 'SLA', runs: '112', balls: '194', fours: '13', sixes: '1', strikeRate: '57.73' },
        { player: 'N. Fernando', team: 'SLA', runs: '78', balls: '142', fours: '9', sixes: '0', strikeRate: '54.93' },
        { player: 'W. Young', team: 'NZA', runs: '94', balls: '167', fours: '11', sixes: '0', strikeRate: '56.29' },
        { player: 'R. Ravindra', team: 'NZA', runs: '86*', balls: '151', fours: '8', sixes: '2', strikeRate: '56.95' },
      ],
      bowlingSummary: [
        { player: 'P. Jayasuriya', team: 'SLA', overs: '38.0', maidens: '8', runs: '98', wickets: '4', economy: '2.58' },
        { player: 'M. Henry', team: 'NZA', overs: '29.2', maidens: '7', runs: '84', wickets: '4', economy: '2.86' },
      ],
    },
    {
      id: 'speen-ghar-vs-amo-2026-04-17',
      league: 'MERWAIS NIKA REGIONAL 3-DAY TROPHY',
      format: 'TEST',
      date: '2026-04-17',
      displayStartTime: '17. apr. · 07:30',
      status: 'Innings break',
      isLive: true,
      note: 'Day 2 - Amo-Region lead by 85 runs.',
      homeTeam: {
        name: 'Speen Ghar Region',
        shortName: 'SGR',
        score: '202',
        badge: 'crest-speen',
        accentColor: '#10b981',
      },
      awayTeam: {
        name: 'Amo Region',
        shortName: 'AMO',
        score: '287 (86.3 ov)',
        badge: 'crest-amo',
        accentColor: '#0ea5e9',
      },
      venue: 'Khost Cricket Stadium, Khost',
      toss: 'Speen Ghar Region won the toss and chose to bat',
      matchNumber: 'Round 3',
      topPerformers: [
        'A. Zazai (AMO) — 81 (134)',
        'Q. Ahmad (AMO) — 4/52 (19.3 ov)',
      ],
    },
    {
      id: 'northants-vs-middlesex-2026-04-17',
      league: 'COUNTY CHAMPIONSHIP DIVISION TWO',
      format: 'TEST',
      date: '2026-04-17',
      displayStartTime: '17. apr. · 12:00',
      status: 'In play',
      isLive: true,
      note: 'Day 2 - Middlesex chose to bat.',
      homeTeam: {
        name: 'Northamptonshire',
        shortName: 'NOR',
        badge: 'crest-northants',
        accentColor: '#dc2626',
      },
      awayTeam: {
        name: 'Middlesex',
        shortName: 'MID',
        score: '309/7 (79.4 ov)',
        badge: 'crest-middlesex',
        accentColor: '#3b82f6',
      },
      venue: 'County Ground, Northampton',
      toss: 'Middlesex won the toss and chose to bat',
      matchNumber: 'Division Two',
      topPerformers: [
        'M. Holden (MID) — 104 (171)',
        'B. Sanderson (NOR) — 3/61 (21 ov)',
      ],
    },
    {
      id: 'hampshire-vs-somerset-2026-04-17',
      league: 'COUNTY CHAMPIONSHIP DIVISION ONE',
      format: 'TEST',
      date: '2026-04-17',
      displayStartTime: '17. apr. · 12:00',
      status: 'In play',
      isLive: true,
      note: 'Day 2 - Somerset trail by 69 runs.',
      homeTeam: {
        name: 'Hampshire',
        shortName: 'HAM',
        score: '238',
        badge: 'crest-hampshire',
        accentColor: '#60a5fa',
      },
      awayTeam: {
        name: 'Somerset',
        shortName: 'SOM',
        score: '169/3 (43.1 ov)',
        badge: 'crest-somerset',
        accentColor: '#a855f7',
      },
      venue: 'Utilita Bowl, Southampton',
      toss: 'Somerset won the toss and elected to field',
      matchNumber: 'Division One',
      topPerformers: [
        'T. Abell (SOM) — 67* (112)',
        'J. Vince (HAM) — 74 (118)',
      ],
    },
    {
      id: 'gloucs-vs-lancs-2026-04-17',
      league: 'COUNTY CHAMPIONSHIP DIVISION TWO',
      format: 'TEST',
      date: '2026-04-17',
      displayStartTime: '17. apr. · 12:00',
      status: 'Innings break',
      isLive: true,
      note: 'Day 2 - Lancashire chose to field.',
      homeTeam: {
        name: 'Gloucestershire',
        shortName: 'GLO',
        score: '136 (50.5 ov)',
        badge: 'crest-gloucs',
        accentColor: '#f59e0b',
      },
      awayTeam: {
        name: 'Lancashire',
        shortName: 'LAN',
        badge: 'crest-lancs',
        accentColor: '#ef4444',
      },
      venue: 'Seat Unique Stadium, Bristol',
      toss: 'Lancashire won the toss and chose to field',
      matchNumber: 'Division Two',
      topPerformers: [
        'T. Bailey (LAN) — 5/34 (16.5 ov)',
        'J. Bracey (GLO) — 42 (89)',
      ],
    },
    {
      id: 'warwicks-vs-essex-2026-04-17',
      league: 'COUNTY CHAMPIONSHIP DIVISION ONE',
      format: 'TEST',
      date: '2026-04-17',
      displayStartTime: '17. apr. · 12:00',
      status: 'In play',
      isLive: true,
      note: 'Day 2 - Essex chose to field.',
      homeTeam: {
        name: 'Warwickshire',
        shortName: 'WAR',
        score: '123/7 (43 ov)',
        badge: 'crest-warwicks',
        accentColor: '#93c5fd',
      },
      awayTeam: {
        name: 'Essex',
        shortName: 'ESS',
        badge: 'crest-essex',
        accentColor: '#ef4444',
      },
      venue: 'Edgbaston, Birmingham',
      toss: 'Essex won the toss and chose to field',
      matchNumber: 'Division One',
      topPerformers: [
        'S. Cook (ESS) — 4/28 (14 ov)',
        'S. Hain (WAR) — 39* (88)',
      ],
    },
    {
      id: 'band-e-amir-vs-boost-2026-04-17',
      league: 'MERWAIS NIKA REGIONAL 3-DAY TROPHY',
      format: 'TEST',
      date: '2026-04-17',
      displayStartTime: '17. apr. · 07:30',
      status: 'Tea',
      isLive: true,
      note: 'Day 2 - Boost lead by 61 runs.',
      homeTeam: {
        name: 'Band-e-Amir Region',
        shortName: 'BAR',
        score: '250',
        badge: 'crest-bandeamir',
        accentColor: '#38bdf8',
      },
      awayTeam: {
        name: 'Boost Region',
        shortName: 'BST',
        score: '261 & 50/2 (13.5 ov)',
        badge: 'crest-boost',
        accentColor: '#f87171',
      },
      venue: 'Kandahar Cricket Stadium',
      toss: 'Band-e-Amir Region won the toss and chose to bat',
      matchNumber: 'Round 3',
      topPerformers: [
        'N. Zadran (BST) — 79 (140)',
        'M. Saleem (BAR) — 4/66 (19 ov)',
      ],
    },
    {
      id: 'tribhuwan-vs-sudur-2026-04-17',
      league: "MEN'S PM CUP",
      format: 'ODI',
      date: '2026-04-17',
      displayStartTime: '17. apr. · 05:45',
      status: 'Finished',
      isLive: false,
      note: 'Army won by 5 wickets (with 93 balls remaining)',
      homeTeam: {
        name: 'Tribhuwan Army Club',
        shortName: 'TAC',
        score: '164/5 (34.3/50 ov, T:162)',
        badge: 'flag-np',
        accentColor: '#ef4444',
      },
      awayTeam: {
        name: 'Sudur Paschim Province',
        shortName: 'SPP',
        score: '161',
        badge: 'crest-sudur',
        accentColor: '#22c55e',
      },
      venue: 'Tribhuvan University Ground, Kirtipur',
      toss: 'Sudur Paschim Province won the toss and elected to bat',
      matchNumber: 'Match 19',
      topPerformers: [
        'B. Sharki (TAC) — 64* (79)',
        'S. Kami (TAC) — 3/29 (8.4 ov)',
      ],
    },
    {
      id: 'ban-vs-nz-2026-04-17',
      league: 'NEW ZEALAND IN BANGLADESH',
      format: 'ODI',
      date: '2026-04-17',
      displayStartTime: '17. apr. · 07:00',
      status: 'Finished',
      isLive: false,
      note: 'New Zealand won by 26 runs',
      homeTeam: {
        name: 'Bangladesh',
        shortName: 'BAN',
        score: '221 (48.3/50 ov, T:248)',
        badge: 'flag-bd',
        accentColor: '#16a34a',
      },
      awayTeam: {
        name: 'New Zealand',
        shortName: 'NZ',
        score: '247/8',
        badge: 'flag-nz',
        accentColor: '#3b82f6',
      },
      venue: 'Shere Bangla National Stadium, Dhaka',
      toss: 'New Zealand won the toss and elected to bat',
      matchNumber: '2nd ODI',
      topPerformers: [
        'D. Conway (NZ) — 84 (96)',
        'L. Ferguson (NZ) — 3/41 (9.3 ov)',
        'L. Das (BAN) — 61 (73)',
      ],
      battingSummary: [
        { player: 'D. Conway', team: 'NZ', runs: '84', balls: '96', fours: '8', sixes: '1', strikeRate: '87.50' },
        { player: 'T. Latham', team: 'NZ', runs: '54', balls: '62', fours: '4', sixes: '0', strikeRate: '87.10' },
        { player: 'L. Das', team: 'BAN', runs: '61', balls: '73', fours: '6', sixes: '1', strikeRate: '83.56' },
        { player: 'M. Rahim', team: 'BAN', runs: '49', balls: '64', fours: '3', sixes: '0', strikeRate: '76.56' },
      ],
      bowlingSummary: [
        { player: 'L. Ferguson', team: 'NZ', overs: '9.3', maidens: '1', runs: '41', wickets: '3', economy: '4.32' },
        { player: 'M. Rahman', team: 'BAN', overs: '10.0', maidens: '0', runs: '46', wickets: '3', economy: '4.60' },
      ],
    },
    {
      id: 'rcb-vs-mi-2026-04-17',
      league: 'INDIAN PREMIER LEAGUE',
      format: 'T20',
      date: '2026-04-17',
      displayStartTime: '17. apr. · 14:00',
      status: 'In play',
      isLive: true,
      note: 'MI need 45 runs in 28 balls.',
      homeTeam: {
        name: 'Royal Challengers Bengaluru',
        shortName: 'RCB',
        score: '198/6 (20 ov)',
        badge: 'crest-rcb',
        accentColor: '#ef4444',
      },
      awayTeam: {
        name: 'Mumbai Indians',
        shortName: 'MI',
        score: '154/4 (15.2 ov)',
        badge: 'crest-mi',
        accentColor: '#2563eb',
      },
      venue: 'M. Chinnaswamy Stadium, Bengaluru',
      toss: 'Mumbai Indians won the toss and elected to field',
      matchNumber: 'Match 31',
      topPerformers: [
        'V. Kohli (RCB) — 78 (48)',
        'S. Yadav (MI) — 61* (33)',
      ],
    },
    {
      id: 'surrey-vs-yorkshire-2026-04-17',
      league: 'COUNTY CHAMPIONSHIP DIVISION ONE',
      format: 'TEST',
      date: '2026-04-17',
      displayStartTime: '17. apr. · 11:00',
      status: 'In play',
      isLive: true,
      note: 'Day 2 - Yorkshire trail by 224 runs.',
      homeTeam: {
        name: 'Surrey',
        shortName: 'SUR',
        score: '412/8 dec',
        badge: 'crest-surrey',
        accentColor: '#38bdf8',
      },
      awayTeam: {
        name: 'Yorkshire',
        shortName: 'YOR',
        score: '188/4 (62 ov)',
        badge: 'crest-yorkshire',
        accentColor: '#facc15',
      },
      venue: 'Kia Oval, London',
      toss: 'Surrey won the toss and elected to bat',
      matchNumber: 'Division One',
      topPerformers: [
        'O. Pope (SUR) — 131 (198)',
        'J. Root (YOR) — 72* (118)',
      ],
    },
    {
      id: 'vic-vs-nsw-2026-04-17',
      league: 'SHEFFIELD SHIELD',
      format: 'TEST',
      date: '2026-04-17',
      displayStartTime: '17. apr. · 05:00',
      status: 'Stumps',
      isLive: true,
      note: 'Day 3 - New South Wales lead by 7 runs.',
      homeTeam: {
        name: 'Victoria',
        shortName: 'VIC',
        score: '295',
        badge: 'crest-victoria',
        accentColor: '#1e40af',
      },
      awayTeam: {
        name: 'New South Wales',
        shortName: 'NSW',
        score: '302/5 (94 ov)',
        badge: 'crest-nsw',
        accentColor: '#60a5fa',
      },
      venue: 'Melbourne Cricket Ground, Melbourne',
      toss: 'Victoria won the toss and elected to bat',
      matchNumber: 'Round 10',
      topPerformers: [
        'S. Konstas (NSW) — 108 (175)',
        'S. Boland (VIC) — 3/58 (22 ov)',
      ],
    },
    {
      id: 'ind-w-vs-aus-w-2026-04-17',
      league: "WOMEN'S ODI SERIES",
      format: 'ODI',
      date: '2026-04-17',
      displayStartTime: '17. apr. · 04:30',
      status: 'Finished',
      isLive: false,
      note: 'Australia Women won by 6 wickets (16 balls remaining)',
      homeTeam: {
        name: 'India Women',
        shortName: 'INDW',
        score: '264/7 (50 ov)',
        badge: 'flag-in',
        accentColor: '#2563eb',
      },
      awayTeam: {
        name: 'Australia Women',
        shortName: 'AUSW',
        score: '265/4 (47.2 ov)',
        badge: 'flag-au',
        accentColor: '#eab308',
      },
      venue: 'Wankhede Stadium, Mumbai',
      toss: 'India Women won the toss and chose to bat',
      matchNumber: '3rd ODI',
      topPerformers: [
        'E. Perry (AUSW) — 92* (98)',
        'S. Mandhana (INDW) — 88 (95)',
      ],
    },

    // ── 2026-04-16 (for date picker exploration) ──────────────────────────
    {
      id: 'ind-vs-aus-2026-04-16',
      league: 'INTERNATIONAL T20 SERIES',
      format: 'T20',
      date: '2026-04-16',
      displayStartTime: '16. apr. · 14:30',
      status: 'Finished',
      isLive: false,
      note: 'India won by 18 runs',
      homeTeam: {
        name: 'India',
        shortName: 'IND',
        score: '189/5 (20 ov)',
        badge: 'flag-in',
        accentColor: '#2563eb',
      },
      awayTeam: {
        name: 'Australia',
        shortName: 'AUS',
        score: '171/8 (20 ov, T:190)',
        badge: 'flag-au',
        accentColor: '#eab308',
      },
      venue: 'Narendra Modi Stadium, Ahmedabad',
      toss: 'Australia won the toss and elected to field',
      matchNumber: '2nd T20I',
      topPerformers: [
        'J. Bumrah (IND) — 3/21 (4 ov)',
        'S. Gill (IND) — 71 (44)',
      ],
    },
    {
      id: 'sl-vs-ban-2026-04-16',
      league: 'ASIA ODI CHALLENGE',
      format: 'ODI',
      date: '2026-04-16',
      displayStartTime: '16. apr. · 09:00',
      status: 'Finished',
      isLive: false,
      note: 'Sri Lanka won by 4 wickets (24 balls remaining)',
      homeTeam: {
        name: 'Sri Lanka',
        shortName: 'SL',
        score: '239/6 (46/50 ov, T:237)',
        badge: 'flag-sl',
        accentColor: '#eab308',
      },
      awayTeam: {
        name: 'Bangladesh',
        shortName: 'BAN',
        score: '236/9 (50 ov)',
        badge: 'flag-bd',
        accentColor: '#16a34a',
      },
      venue: 'R. Premadasa Stadium, Colombo',
      toss: 'Bangladesh won the toss and chose to bat',
      matchNumber: 'Match 4',
      topPerformers: [
        'C. Asalanka (SL) — 76* (74)',
      ],
    },

    // ── 2026-04-18 (for date picker exploration) ──────────────────────────
    {
      id: 'nz-vs-ban-3rd-2026-04-18',
      league: 'NEW ZEALAND IN BANGLADESH',
      format: 'ODI',
      date: '2026-04-18',
      displayStartTime: '18. apr. · 07:00',
      status: 'Upcoming',
      isLive: false,
      note: 'Match starts at 07:00 UTC.',
      homeTeam: {
        name: 'Bangladesh',
        shortName: 'BAN',
        badge: 'flag-bd',
        accentColor: '#16a34a',
      },
      awayTeam: {
        name: 'New Zealand',
        shortName: 'NZ',
        badge: 'flag-nz',
        accentColor: '#3b82f6',
      },
      venue: 'Zahur Ahmed Chowdhury Stadium, Chattogram',
      toss: 'Toss pending',
      matchNumber: '3rd ODI',
    },
  ];

  getAvailableDates(): string[] {
    return Array.from(new Set(this.matches.map((m) => m.date))).sort();
  }

  getMatchesByDate(date: string): CricketMatch[] {
    return this.matches.filter((match) => match.date === date);
  }

  getAllMatches(): CricketMatch[] {
    return [...this.matches];
  }

  getLocalSampleMatches(): CricketMatch[] {
    return deduplicateMatches(LOCAL_SAMPLE_MATCHES.map((item) => this.mapBigBallMatch(item)));
  }

  getManualScheduleMatches(): CricketMatch[] {
    return deduplicateMatches(MANUAL_SCHEDULE_MATCHES.map((item) => this.mapBigBallMatch(item)));
  }

  private readonly liveMatchesCache = new Map<
    string,
    { expiresAt: number; obs$: Observable<CricketMatch[]> }
  >();
  private readonly liveCacheTtlMs = 30 * 60 * 1000;

  fetchLiveMatches(_options?: {
    league?: string;
    status?: string;
    date?: string;
    limit?: number;
  }): Observable<CricketMatch[]> {
    // Live /api/matches API call paused — serving static manual schedule JSON (manual-schedule.ts)
    return of(this.getManualScheduleMatches());

    /*
    const limit = options?.limit ?? 30;
    const cacheKey = [
      options?.league?.trim().toLowerCase() ?? '',
      options?.status?.trim().toLowerCase() ?? '',
      options?.date?.trim() ?? '',
      String(limit),
    ].join('|');

    const cached = this.liveMatchesCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.obs$;
    }

    let params = new HttpParams()
      .set('sport', 'cricket')
      .set('limit', String(limit));
    if (options?.league) {
      params = params.set('league', options.league);
    }
    if (options?.status) {
      params = params.set('status', options.status);
    }
    if (options?.date) {
      params = params.set('date', options.date);
    }

    const obs$ = this.http
      .get<BigBallMatchesResponse | BigBallMatch[]>('/api/matches', { params })
      .pipe(
        map((response) => {
          const items = Array.isArray(response) ? response : (response?.data ?? []);
          const mapped = items.map((item) => this.mapBigBallMatch(item));
          return deduplicateMatches(mapped);
        }),
        catchError((error) => {
          this.liveMatchesCache.delete(cacheKey);
          return throwError(() => error);
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );

    this.liveMatchesCache.set(cacheKey, {
      expiresAt: Date.now() + this.liveCacheTtlMs,
      obs$,
    });
    return obs$;
    */
  }

  private mapBigBallMatch(raw: BigBallMatch): CricketMatch {
    const kickoff = new Date(raw.kickoff_utc);
    const hasValidDate = !Number.isNaN(kickoff.getTime());
    const date = hasValidDate ? kickoff.toISOString().slice(0, 10) : '2026-12-26';
    const displayStartTime = hasValidDate ? this.formatKickoff(kickoff) : raw.kickoff_utc;

    const statusInfo = this.normalizeStatus(raw.status);
    const homeScore = this.formatTeamScore(raw.linescore?.home, raw.score?.home ?? null);
    const awayScore = this.formatTeamScore(raw.linescore?.away, raw.score?.away ?? null);

    const homeShort = raw.home.short_name?.trim() || this.deriveInitials(raw.home.name);
    const awayShort = raw.away.short_name?.trim() || this.deriveInitials(raw.away.name);

    const note = this.buildMatchNote(raw, statusInfo.status);

    const topPerformers: string[] = [];
    if (raw.has_odds) {
      topPerformers.push('Pre-match & live odds coverage available');
    }
    if (raw.broadcast) {
      topPerformers.push(`Broadcast: ${raw.broadcast}`);
    }
    if (raw.linescore?.home?.length) {
      topPerformers.push(`${raw.home.name} innings: ${raw.linescore.home.join(' & ')}`);
    }
    if (raw.linescore?.away?.length) {
      topPerformers.push(`${raw.away.name} innings: ${raw.linescore.away.join(' & ')}`);
    }

    return {
      id: raw.id,
      league: (raw.league || 'CRICKET').toUpperCase(),
      format: this.inferFormat(raw.league, raw.round),
      date,
      kickoffUtc: raw.kickoff_utc,
      displayStartTime,
      status: statusInfo.status,
      isLive: statusInfo.isLive,
      note,
      homeTeam: {
        name: raw.home.name,
        shortName: homeShort,
        score: homeScore,
        badge: 'generic',
        accentColor: '#3b82f6',
        logoUrl: raw.home.logo_url,
      },
      awayTeam: {
        name: raw.away.name,
        shortName: awayShort,
        score: awayScore,
        badge: 'generic',
        accentColor: '#22c55e',
        logoUrl: raw.away.logo_url,
      },
      venue: raw.broadcast ? `Live on ${raw.broadcast}` : 'Official Match Feed',
      toss: raw.round ? `Round: ${raw.round}` : 'Updated via BigBallSports API',
      matchNumber: raw.round ?? undefined,
      hasOdds: raw.has_odds,
      broadcast: raw.broadcast,
      topPerformers: topPerformers.length > 0 ? topPerformers : undefined,
    };
  }

  private normalizeStatus(rawStatus: string): { status: MatchStatusType; isLive: boolean } {
    const normalized = rawStatus.trim().toLowerCase();
    if (['live', 'in_play', 'inplay', 'inprogress', 'in progress'].includes(normalized)) {
      return { status: 'In play', isLive: true };
    }
    if (normalized.includes('break')) {
      return { status: 'Innings break', isLive: true };
    }
    if (normalized === 'tea') {
      return { status: 'Tea', isLive: true };
    }
    if (normalized === 'lunch') {
      return { status: 'Lunch', isLive: true };
    }
    if (normalized === 'stumps') {
      return { status: 'Stumps', isLive: true };
    }
    if (['finished', 'final', 'completed', 'ended'].includes(normalized)) {
      return { status: 'Finished', isLive: false };
    }
    return { status: 'Upcoming', isLive: false };
  }

  private inferFormat(league: string, round: string | null): MatchFormat {
    const text = `${league} ${round ?? ''}`.toLowerCase();
    if (text.includes('test') || text.includes('shield') || text.includes('county') || text.includes('day')) {
      return 'TEST';
    }
    if (text.includes('odi') || text.includes('one day') || text.includes('50')) {
      return 'ODI';
    }
    return 'T20';
  }

  private formatTeamScore(innings?: number[], total?: number | null): string | undefined {
    if (innings && innings.length > 1) {
      return innings.join(' & ');
    }
    if (total !== null && total !== undefined) {
      return String(total);
    }
    if (innings && innings.length === 1) {
      return String(innings[0]);
    }
    return undefined;
  }

  private buildMatchNote(raw: BigBallMatch, status: MatchStatusType): string {
    const homeScore = raw.score?.home;
    const awayScore = raw.score?.away;

    if (status === 'Finished' && typeof homeScore === 'number' && typeof awayScore === 'number') {
      if (homeScore > awayScore) {
        const margin = homeScore - awayScore;
        return `${raw.home.name} won by ${margin} ${margin === 1 ? 'run' : 'runs'}`;
      }
      if (awayScore > homeScore) {
        const margin = awayScore - homeScore;
        return `${raw.away.name} won by ${margin} ${margin === 1 ? 'run' : 'runs'}`;
      }
      return 'Match tied';
    }

    if (status === 'In play' || status === 'Innings break' || status === 'Tea' || status === 'Lunch') {
      return raw.has_odds ? 'Live in play · Odds available' : 'Live match in progress';
    }

    if (status === 'Upcoming') {
      return raw.has_odds ? 'Upcoming fixture · Pre-match odds live' : 'Scheduled fixture';
    }

    return raw.round || raw.league;
  }

  private deriveInitials(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      return words
        .slice(0, 3)
        .map((w) => w[0])
        .join('')
        .toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  }

  private formatKickoff(date: Date): string {
    const day = String(date.getUTCDate()).padStart(2, '0');
    const monthNames = ['jan.', 'feb.', 'mar.', 'apr.', 'may', 'jun.', 'jul.', 'aug.', 'sep.', 'oct.', 'nov.', 'dec.'];
    const month = monthNames[date.getUTCMonth()];
    const hours = String(date.getUTCHours()).padStart(2, '0');
    const mins = String(date.getUTCMinutes()).padStart(2, '0');
    return `${day}. ${month} · ${hours}:${mins}`;
  }
}
