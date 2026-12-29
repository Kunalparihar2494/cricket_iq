import { CricketMatch } from '../../core/models/match.model';
import { filterVisibleMatches, normalizeLeagueName } from './match-filters.util';

function makeMatch(id: string, league: string): CricketMatch {
  return {
    id,
    league,
    format: 'T20',
    date: '2026-12-28',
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
