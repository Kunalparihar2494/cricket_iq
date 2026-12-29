import { CricketMatch } from '../../core/models/match.model';
import {
  deduplicateMatches,
  filterMatchesByDateBracket,
  filterVisibleMatches,
  formatBracketLabel,
  getRollingDateBracket,
  normalizeLeagueName,
} from './match-filters.util';

function makeMatch(id: string, league: string, date = '2026-12-28', kickoffUtc?: string): CricketMatch {
  return {
    id,
    league,
    format: 'T20',
    date,
    kickoffUtc,
    displayStartTime: '28. dec. · 08:15',
    status: 'Upcoming',
    isLive: false,
    note: 'Scheduled fixture',
    homeTeam: {
      name: 'Team A',
      shortName: 'TA',
      badge: 'generic',
      accentColor: '#3b82f6',
    },
    awayTeam: {
      name: 'Team B',
      shortName: 'TB',
      badge: 'generic',
      accentColor: '#22c55e',
    },
    venue: 'Test Ground',
    toss: 'Pending',
  };
}

describe('match-filters.util visibility helpers', () => {
  const sampleMatches: CricketMatch[] = [
    makeMatch('bbl-1', 'BIG BASH LEAGUE'),
    makeMatch('bbl-2', 'Big Bash League '),
    makeMatch('odi-1', 'ODI CRICKET'),
    makeMatch('t20-1', 'T20I CRICKET'),
  ];

  it('normalizes league names by trimming and uppercasing', () => {
    expect(normalizeLeagueName('  big bash league  ')).toBe('BIG BASH LEAGUE');
    expect(normalizeLeagueName('ODI Cricket')).toBe('ODI CRICKET');
    expect(normalizeLeagueName('')).toBe('');
  });

  it('returns all matches when nothing is hidden', () => {
    const visible = filterVisibleMatches(sampleMatches, [], []);
    expect(visible.length).toBe(4);
  });

  it('hides all matches in hidden leagues regardless of casing or whitespace', () => {
    const visible = filterVisibleMatches(sampleMatches, ['  big bash league '], []);
    expect(visible.map((m) => m.id)).toEqual(['odi-1', 't20-1']);
  });

  it('hides individual matches by trimmed ID', () => {
    const visible = filterVisibleMatches(sampleMatches, [], ['  odi-1  ']);
    expect(visible.map((m) => m.id)).toEqual(['bbl-1', 'bbl-2', 't20-1']);
  });

  it('combines hidden leagues and hidden matches without mutating input', () => {
    const originalIds = sampleMatches.map((m) => m.id);
    const visible = filterVisibleMatches(sampleMatches, ['BIG BASH LEAGUE'], ['t20-1']);
    expect(visible.map((m) => m.id)).toEqual(['odi-1']);
    expect(sampleMatches.map((m) => m.id)).toEqual(originalIds);
  });

  it('blocks brand-new upcoming leagues when restrictToAllowedLeagues is enabled', () => {
    const withNewUpcoming = [
      ...sampleMatches,
      makeMatch('sa20-1', 'SA20'),
      makeMatch('ilt20-1', 'ILT20'),
    ];
    const visible = filterVisibleMatches(
      withNewUpcoming,
      ['ODI CRICKET', 'T20I CRICKET'],
      [],
      ['BIG BASH LEAGUE'],
      true,
    );
    expect(visible.map((m) => m.id)).toEqual(['bbl-1', 'bbl-2']);
  });
});

describe('match-filters.util rolling date bracket', () => {
  it('computes 28 Dec through 05 Jan on 29 Dec IST', () => {
    const bracket = getRollingDateBracket(new Date('2026-12-29T10:00:00+05:30'));
    expect(bracket.today).toBe('2026-12-29');
    expect(bracket.from).toBe('2026-12-28');
    expect(bracket.to).toBe('2027-01-05');
    expect(bracket.dates).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
      '2027-01-04',
      '2027-01-05',
    ]);
    expect(formatBracketLabel(bracket)).toBe('28 Dec – 05 Jan');
  });

  it('shifts cleanly to 29 Dec through 06 Jan on 30 Dec IST', () => {
    const bracket = getRollingDateBracket(new Date('2026-12-30T00:15:00+05:30'));
    expect(bracket.today).toBe('2026-12-30');
    expect(bracket.from).toBe('2026-12-29');
    expect(bracket.to).toBe('2027-01-06');
  });

  it('filters matches inclusively in IST and drops older or later fixtures', () => {
    const bracket = getRollingDateBracket(new Date('2026-12-29T10:00:00+05:30'));
    const matches = [
      makeMatch('too-old', 'BBL', '2026-12-27', '2026-12-27T12:00:00.000Z'), // 27 Dec 17:30 IST
      makeMatch('ist-rollover-in', 'BBL', '2026-12-27', '2026-12-27T20:00:00.000Z'), // 28 Dec 01:30 IST
      makeMatch('today', 'BBL', '2026-12-29', '2026-12-29T08:15:00.000Z'), // 29 Dec 13:45 IST
      makeMatch('end-edge', 'BBL', '2027-01-05', '2027-01-05T18:00:00.000Z'), // 05 Jan 23:30 IST
      makeMatch('too-far', 'BBL', '2027-01-05', '2027-01-05T19:00:00.000Z'), // 06 Jan 00:30 IST
    ];

    const filtered = filterMatchesByDateBracket(matches, bracket);
    expect(filtered.map((m) => m.id)).toEqual(['ist-rollover-in', 'today', 'end-edge']);
  });
});

describe('match-filters.util deduplicateMatches', () => {
  it('keeps Big Bash League over generic T20I Cricket even when T20I has odds and logos', () => {
    const genericWithOdds: CricketMatch = {
      ...makeMatch('t20-dup', 'T20I CRICKET', '2026-12-30', '2026-12-30T08:15:00.000Z'),
      displayStartTime: '30. dec. · 08:15',
      hasOdds: true,
      homeTeam: {
        name: 'Perth Scorchers',
        shortName: 'PS',
        badge: 'generic',
        accentColor: '#3b82f6',
        logoUrl: 'https://example.com/ps.png',
      },
      awayTeam: {
        name: 'Sydney Thunder',
        shortName: 'ST',
        badge: 'generic',
        accentColor: '#22c55e',
        logoUrl: 'https://example.com/st.png',
      },
    };
    const bblMatch: CricketMatch = {
      ...makeMatch('bbl-real', 'BIG BASH LEAGUE', '2026-12-30', '2026-12-30T08:15:00.000Z'),
      displayStartTime: '30. dec. · 08:15',
      hasOdds: false,
      homeTeam: {
        name: 'Sydney Thunder',
        shortName: 'ST',
        badge: 'generic',
        accentColor: '#22c55e',
      },
      awayTeam: {
        name: 'Perth Scorchers',
        shortName: 'PS',
        badge: 'generic',
        accentColor: '#3b82f6',
      },
    };

    const result = deduplicateMatches([genericWithOdds, bblMatch]);
    expect(result.length).toBe(1);
    expect(result[0].id).toBe('bbl-real');
    expect(result[0].league).toBe('BIG BASH LEAGUE');
    expect(result[0].hasOdds).toBeTrue();
    expect(result[0].homeTeam.logoUrl).toBe('https://example.com/ps.png');
    expect(result[0].awayTeam.logoUrl).toBe('https://example.com/st.png');
  });
});
