import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CricketMatch } from '../../core/models/match.model';
import { AdminContentService } from '../../core/services/admin-content.service';
import { DashboardComponent } from './dashboard.component';

function buildMatch(
  id: string,
  league: string,
  home: string,
  away: string,
  status: CricketMatch['status'] = 'Upcoming',
): CricketMatch {
  return {
    id,
    league,
    format: 'T20',
    date: '2026-12-28',
    displayStartTime: '28. dec. · 08:15',
    status,
    isLive: status === 'In play',
    note: 'Scheduled fixture',
    homeTeam: {
      name: home,
      shortName: home.slice(0, 3).toUpperCase(),
      badge: 'generic',
      accentColor: '#3b82f6',
    },
    awayTeam: {
      name: away,
      shortName: away.slice(0, 3).toUpperCase(),
      badge: 'generic',
      accentColor: '#22c55e',
    },
    venue: 'Test Ground',
    toss: 'Pending',
  };
}

describe('DashboardComponent upcoming-only & visibility filtering', () => {
  let adminContent: AdminContentService;
  let component: DashboardComponent;

  const mockMatches: CricketMatch[] = [
    buildMatch('bbl-1', 'BIG BASH LEAGUE', 'Brisbane Heat', 'Adelaide Strikers', 'Upcoming'),
    buildMatch('bbl-2', 'Big Bash League', 'Sydney Thunder', 'Melbourne Stars', 'Upcoming'),
    buildMatch('odi-1', 'ODI CRICKET', 'Mumbai', 'Gujarat', 'Upcoming'),
    buildMatch('t20-1', 'T20I CRICKET', 'India', 'Sri Lanka', 'Upcoming'),
  ];

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    adminContent = TestBed.inject(AdminContentService);
    const fixture = TestBed.createComponent(DashboardComponent);
    component = fixture.componentInstance;
    component.matchesSource.set(mockMatches);
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('shows all upcoming matches and leagues when nothing is hidden', () => {
    expect(component.visibleMatches().length).toBe(4);
    expect(component.filteredMatches().length).toBe(4);
    expect(component.availableLeagues()).toEqual([
      'Big Bash League',
      'BIG BASH LEAGUE',
      'ODI CRICKET',
      'T20I CRICKET',
    ]);
  });

  it('excludes Finished and In play matches so reports show only Upcoming matches', () => {
    component.matchesSource.set([
      ...mockMatches,
      buildMatch('fin-1', 'BIG BASH LEAGUE', 'Perth Scorchers', 'Hobart Hurricanes', 'Finished'),
      buildMatch('live-1', 'T20I CRICKET', 'Australia', 'England', 'In play'),
    ]);

    expect(component.visibleMatches().map((m) => m.id)).toEqual([
      'bbl-1',
      'bbl-2',
      'odi-1',
      't20-1',
    ]);
    expect(component.filteredMatches().every((m) => m.status === 'Upcoming')).toBeTrue();
  });

  it('filters upcoming matches using only League and Search', () => {
    component.onLeagueChange('ODI CRICKET');
    expect(component.filteredMatches().map((m) => m.id)).toEqual(['odi-1']);

    component.resetFilters();
    component.onSearchChange('thunder');
    expect(component.filteredMatches().map((m) => m.id)).toEqual(['bbl-2']);
  });

  it('hides every match in a league hidden by admin regardless of casing', async () => {
    await adminContent.setLeagueVisibility('big bash league', false);

    expect(component.visibleMatches().map((m) => m.id)).toEqual(['odi-1', 't20-1']);
    expect(component.filteredMatches().map((m) => m.id)).toEqual(['odi-1', 't20-1']);
    expect(component.availableLeagues()).toEqual(['ODI CRICKET', 'T20I CRICKET']);
  });

  it('hides individual matches unchecked by admin', async () => {
    await adminContent.setMatchVisibility('odi-1', false);

    expect(component.visibleMatches().map((m) => m.id)).toEqual(['bbl-1', 'bbl-2', 't20-1']);
    expect(component.filteredMatches().map((m) => m.id)).toEqual(['bbl-1', 'bbl-2', 't20-1']);
  });

  it('hides both hidden leagues and individually hidden matches together', async () => {
    await adminContent.setLeagueVisibility('BIG BASH LEAGUE', false);
    await adminContent.setMatchVisibility('t20-1', false);

    expect(component.visibleMatches().map((m) => m.id)).toEqual(['odi-1']);
    expect(component.filteredMatches().map((m) => m.id)).toEqual(['odi-1']);
    expect(component.matchCountLabel()).toBe('1 upcoming match');
  });

  it('immediately shows matches again when admin re-enables a league', async () => {
    await adminContent.setLeagueVisibility('ODI CRICKET', false);
    expect(component.filteredMatches().map((m) => m.id)).not.toContain('odi-1');

    await adminContent.setLeagueVisibility('ODI CRICKET', true);
    expect(component.filteredMatches().map((m) => m.id)).toContain('odi-1');
  });

  it('keeps only Big Bash League visible when upcoming feed returns brand-new leagues', async () => {
    const knownLeagues = ['BIG BASH LEAGUE', 'ODI CRICKET', 'T20I CRICKET'];
    await adminContent.setLeagueVisibility('ODI CRICKET', false, knownLeagues);
    await adminContent.setLeagueVisibility('T20I CRICKET', false, knownLeagues);

    // Simulate status=scheduled returning brand-new leagues that were not in the admin list
    component.matchesSource.set([
      ...mockMatches,
      buildMatch('sa20-1', 'SA20', 'MI Cape Town', 'Paarl Royals', 'Upcoming'),
      buildMatch('ilt20-1', 'ILT20', 'Gulf Giants', 'Vipers', 'Upcoming'),
    ]);

    expect(component.visibleMatches().map((m) => m.id)).toEqual(['bbl-1', 'bbl-2']);
    expect(component.filteredMatches().map((m) => m.id)).toEqual(['bbl-1', 'bbl-2']);
  });
});
