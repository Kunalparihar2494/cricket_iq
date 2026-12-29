import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AdminContentService, DEFAULT_HOME_BANNER } from './admin-content.service';

describe('AdminContentService visibility rules', () => {
  let service: AdminContentService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(AdminContentService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    localStorage.clear();
  });

  it('hides and re-enables a league case-insensitively and persists to localStorage', async () => {
    expect(service.isLeagueVisible('BIG BASH LEAGUE')).toBeTrue();

    const hideRes = await service.setLeagueVisibility('Big Bash League', false);
    expect(hideRes.ok).toBeTrue();
    expect(service.isLeagueVisible('BIG BASH LEAGUE')).toBeFalse();
    expect(service.isLeagueVisible('  big bash league  ')).toBeFalse();
    expect(JSON.parse(localStorage.getItem('ciq_hidden_leagues') || '[]')).toEqual([
      'BIG BASH LEAGUE',
    ]);

    const showRes = await service.setLeagueVisibility('big bash league', true);
    expect(showRes.ok).toBeTrue();
    expect(service.isLeagueVisible('BIG BASH LEAGUE')).toBeTrue();
    expect(JSON.parse(localStorage.getItem('ciq_hidden_leagues') || '[]')).toEqual([]);
  });

  it('hides and re-enables individual matches and bulk selections', async () => {
    await service.setMatchVisibility(' match-1 ', false);
    expect(service.isMatchVisible('match-1')).toBeFalse();
    expect(service.isMatchVisible('match-2')).toBeTrue();

    await service.setMatchesVisibility(['match-2', 'match-3'], false);
    expect(service.hiddenMatchIds()).toEqual(['match-1', 'match-2', 'match-3']);

    await service.setMatchesVisibility(['match-1', 'match-2'], true);
    expect(service.isMatchVisible('match-1')).toBeTrue();
    expect(service.isMatchVisible('match-2')).toBeTrue();
    expect(service.isMatchVisible('match-3')).toBeFalse();
  });

  it('supports hideAllLeagues and showAllLeagues', async () => {
    await service.hideAllLeagues(['Big Bash League', 'ODI Cricket', 'big bash league']);
    expect(service.hiddenLeagues()).toEqual(['BIG BASH LEAGUE', 'ODI CRICKET']);
    expect(service.isLeagueVisible('ODI CRICKET')).toBeFalse();

    await service.showAllLeagues();
    expect(service.hiddenLeagues()).toEqual([]);
    expect(service.isLeagueVisible('ODI CRICKET')).toBeTrue();
  });

  it('loads cloud settings and prevents stale GET from overwriting newer local toggles', async () => {
    spyOn<any>(service, 'isLocalEnvironment').and.returnValue(false);

    const syncPromise = service.syncFromServer(true);
    const getReq = httpMock.expectOne((req) => req.url.startsWith('/api/settings'));
    expect(getReq.request.method).toBe('GET');

    // Admin hides a league while GET /api/settings is still in flight
    await service.setLeagueVisibility('T20I Cricket', false);
    expect(service.isLeagueVisible('T20I CRICKET')).toBeFalse();

    // Server returns old empty state
    getReq.flush({
      configured: true,
      hiddenLeagues: [],
      hiddenMatchIds: [],
      customPdfs: {},
    });

    await syncPromise;

    // Newer local toggle MUST remain active and marked unsaved until Save Changes pushes to DB
    expect(service.cloudEnabled()).toBeTrue();
    expect(service.isLeagueVisible('T20I CRICKET')).toBeFalse();
    expect(service.hasUnsavedChanges()).toBeTrue();

    const savePromise = service.saveVisibilityToDb();
    await Promise.resolve();
    const pushReq = httpMock.expectOne('/api/settings');
    expect(pushReq.request.method).toBe('PUT');
    expect(pushReq.request.body).toEqual({
      hiddenLeagues: ['T20I CRICKET'],
      allowedLeagues: [],
      restrictToAllowedLeagues: false,
      hiddenMatchIds: [],
      homeBanner: { ...DEFAULT_HOME_BANNER },
    });
    pushReq.flush({ ok: true, updatedAt: '2026-12-29T06:20:00.000Z' });

    const saved = await savePromise;
    expect(saved.ok).toBeTrue();
    expect(service.hasUnsavedChanges()).toBeFalse();
    expect(service.lastSavedAt()).toBe('2026-12-29T06:20:00.000Z');
  });

  it('returns an honest error when cloud PUT /api/settings fails with 401', async () => {
    spyOn<any>(service, 'isLocalEnvironment').and.returnValue(false);

    const syncPromise = service.syncFromServer(true);
    httpMock.expectOne((req) => req.url.startsWith('/api/settings')).flush({
      configured: true,
      hiddenLeagues: [],
      hiddenMatchIds: [],
      customPdfs: {},
    });
    await syncPromise;

    const savePromise = service.setLeagueVisibility('ODI CRICKET', false);
    await Promise.resolve();
    const putReq = httpMock.expectOne('/api/settings');
    putReq.flush({ error: 'Admin sign-in required.' }, { status: 401, statusText: 'Unauthorized' });

    const result = await savePromise;
    expect(result.ok).toBeFalse();
    expect(result.error).toContain('Admin sign-in required');
    expect(service.lastSyncError()).toContain('Admin sign-in required');
    expect(service.hasUnsavedChanges()).toBeTrue();
  });

  it('serializes rapid visibility toggles so newer state is never overwritten', async () => {
    spyOn<any>(service, 'isLocalEnvironment').and.returnValue(false);

    const syncPromise = service.syncFromServer(true);
    httpMock.expectOne((req) => req.url.startsWith('/api/settings')).flush({
      configured: true,
      hiddenLeagues: [],
      hiddenMatchIds: [],
      customPdfs: {},
    });
    await syncPromise;

    const firstSave = service.setLeagueVisibility('BIG BASH LEAGUE', false);
    const secondSave = service.setMatchVisibility('match-99', false);

    await Promise.resolve();
    const req1 = httpMock.expectOne('/api/settings');
    expect(req1.request.method).toBe('PUT');
    expect(req1.request.body).toEqual({
      hiddenLeagues: ['BIG BASH LEAGUE'],
      allowedLeagues: [],
      restrictToAllowedLeagues: false,
      hiddenMatchIds: [],
      homeBanner: { ...DEFAULT_HOME_BANNER },
    });
    req1.flush({ ok: true });

    await firstSave;
    await Promise.resolve();

    const req2 = httpMock.expectOne('/api/settings');
    expect(req2.request.method).toBe('PUT');
    expect(req2.request.body).toEqual({
      hiddenLeagues: ['BIG BASH LEAGUE'],
      allowedLeagues: [],
      restrictToAllowedLeagues: false,
      hiddenMatchIds: ['match-99'],
      homeBanner: { ...DEFAULT_HOME_BANNER },
    });
    req2.flush({ ok: true });

    const finalResult = await secondSave;
    expect(finalResult.ok).toBeTrue();
    expect(service.isLeagueVisible('BIG BASH LEAGUE')).toBeFalse();
    expect(service.isMatchVisible('match-99')).toBeFalse();
  });

  it('restricts visibility strictly to checked leagues when knownLeagues is supplied', async () => {
    await service.setLeagueVisibility('ODI CRICKET', false, [
      'BIG BASH LEAGUE',
      'ODI CRICKET',
    ]);
    expect(service.restrictToAllowedLeagues()).toBeTrue();
    expect(service.allowedLeagues()).toEqual(['BIG BASH LEAGUE']);
    expect(service.isLeagueVisible('BIG BASH LEAGUE')).toBeTrue();
    expect(service.isLeagueVisible('ODI CRICKET')).toBeFalse();
    // Brand-new future league returned by status=scheduled must be blocked automatically
    expect(service.isLeagueVisible('SA20')).toBeFalse();
  });

  it('updates and persists homeBanner config alongside visibility settings', async () => {
    spyOn<any>(service, 'isLocalEnvironment').and.returnValue(false);

    service.setHomeBanner({
      matchId: 'match-bbl-9',
      headline: 'Play Smart Today?',
      subStrong: 'Trust Every Number.',
      catchyLine: 'Data Beats Luck Every Time.',
    });

    expect(service.hasUnsavedChanges()).toBeTrue();
    expect(service.homeBanner()).toEqual({
      matchId: 'match-bbl-9',
      headline: 'Play Smart Today?',
      subStrong: 'Trust Every Number.',
      catchyLine: 'Data Beats Luck Every Time.',
    });

    const savePromise = service.saveVisibilityToDb();
    await Promise.resolve();
    const putReq = httpMock.expectOne('/api/settings');
    expect(putReq.request.method).toBe('PUT');
    expect(putReq.request.body.homeBanner).toEqual({
      matchId: 'match-bbl-9',
      headline: 'Play Smart Today?',
      subStrong: 'Trust Every Number.',
      catchyLine: 'Data Beats Luck Every Time.',
    });
    putReq.flush({
      ok: true,
      homeBanner: putReq.request.body.homeBanner,
      updatedAt: '2026-12-29T07:00:00.000Z',
    });

    const res = await savePromise;
    expect(res.ok).toBeTrue();
    expect(service.hasUnsavedChanges()).toBeFalse();
  });
});
