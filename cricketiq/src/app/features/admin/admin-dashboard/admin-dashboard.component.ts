import { isPlatformBrowser } from '@angular/common';
import { Component, computed, effect, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { CricketMatch } from '../../../core/models/match.model';
import {
  AdminContentService,
  DEFAULT_HOME_BANNER,
  DEFAULT_MAINTENANCE,
  HomeBannerConfig,
  MaintenanceConfig,
  UploadedPdfMeta,
} from '../../../core/services/admin-content.service';
import { AuthService } from '../../../core/services/auth.service';
import { MatchDataService } from '../../../core/services/match-data.service';
import { MatchReportStats, ReportAnalyticsService } from '../../../core/services/report-analytics.service';
import { HeaderComponent } from '../../../layout/header/header.component';
import {
  extractLeagueOptions,
  filterMatchesByDateBracket,
  filterVisibleMatches,
  formatBracketLabel,
  formatShortDateLabel,
  normalizeLeagueName,
  sortByMostRecent,
} from '../../../shared/utils/match-filters.util';

interface LeagueSummary {
  name: string;
  count: number;
  visible: boolean;
}

interface AnalyticsBucket {
  label: string;
  downloads: number;
  paidOrders: number;
  revenueInr: number;
  sharePercent: number;
}

@Component({
  selector: 'app-admin-dashboard',
  standalone: true,
  imports: [FormsModule, RouterLink, HeaderComponent],
  templateUrl: './admin-dashboard.component.html',
  styleUrl: './admin-dashboard.component.scss',
})
export class AdminDashboardComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly matchData = inject(MatchDataService);
  private readonly adminContent = inject(AdminContentService);
  private readonly analytics = inject(ReportAnalyticsService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly user = this.auth.user;
  readonly dateBracketLabel = formatBracketLabel();
  readonly matches = signal<CricketMatch[]>(
    sortByMostRecent(this.matchData.getManualScheduleMatches()),
  );
  readonly dataMode = signal<'live' | 'local'>('local');

  readonly searchQuery = signal('');
  readonly leagueFilter = signal('');
  readonly statusFilter = signal('');
  readonly visibilityFilter = signal<'all' | 'visible' | 'hidden'>('all');
  readonly pdfFilter = signal<'all' | 'custom' | 'auto'>('all');
  readonly sortBy = signal<'recent' | 'downloads' | 'revenue'>('recent');
  readonly rankingSort = signal<'downloads' | 'revenue'>('downloads');
  readonly confirmReset = signal(false);

  readonly pricePresets = [29, 49, 99];
  readonly calculatorPrice = this.analytics.calculatorPriceInr;
  readonly gatewayFeePercent = this.analytics.gatewayFeePercent;

  readonly busyMatchId = signal<string | null>(null);
  readonly feedback = signal<{ kind: 'success' | 'error'; text: string } | null>(null);

  readonly leagueOptions = computed(() => extractLeagueOptions(this.matches()));

  readonly statusOptions = [
    { label: 'All statuses', value: '' },
    { label: 'Finished', value: 'Finished' },
    { label: 'In play', value: 'In play' },
    { label: 'Upcoming', value: 'Upcoming' },
  ];

  readonly analyticsList = computed<MatchReportStats[]>(() => {
    const entries = Object.values(this.analytics.statsByMatch());
    const sortKey = this.rankingSort();
    return [...entries].sort((a, b) => {
      if (sortKey === 'revenue') {
        return b.revenueInr - a.revenueInr || b.downloads - a.downloads;
      }
      return b.downloads - a.downloads || b.revenueInr - a.revenueInr;
    });
  });

  readonly topMatches = computed(() => this.analyticsList().slice(0, 8));

  readonly totalDownloads = computed(() =>
    this.analytics.dbTotals()?.totalDownloads ??
    this.analyticsList().reduce((sum, item) => sum + item.downloads, 0),
  );

  readonly totalPaidOrders = computed(() =>
    this.analytics.dbTotals()?.totalPaidOrders ??
    this.analyticsList().reduce((sum, item) => sum + item.paidOrders, 0),
  );

  readonly actualRevenueInr = computed(() =>
    this.analytics.dbTotals()?.totalRevenueInr ??
    Math.round(this.analyticsList().reduce((sum, item) => sum + item.revenueInr, 0) * 100) / 100,
  );

  readonly maxMatchMetric = computed(() => {
    const list = this.topMatches();
    if (list.length === 0) return 1;
    const isRev = this.rankingSort() === 'revenue';
    return Math.max(1, ...list.map((item) => (isRev ? item.revenueInr : item.downloads)));
  });

  readonly projectedGrossInr = computed(() =>
    Math.round(this.totalPaidOrders() * this.calculatorPrice() * 100) / 100,
  );

  readonly estimatedGatewayFeeInr = computed(() =>
    Math.round(this.projectedGrossInr() * (this.gatewayFeePercent() / 100) * 100) / 100,
  );

  readonly estimatedNetProfitInr = computed(() =>
    Math.round((this.projectedGrossInr() - this.estimatedGatewayFeeInr()) * 100) / 100,
  );

  readonly potentialDownloadValueInr = computed(() =>
    Math.round(this.totalDownloads() * this.calculatorPrice() * 100) / 100,
  );

  readonly leagueAnalytics = computed<AnalyticsBucket[]>(() => {
    const map = new Map<string, { downloads: number; paidOrders: number; revenueInr: number }>();
    for (const item of this.analyticsList()) {
      const prev = map.get(item.league) ?? { downloads: 0, paidOrders: 0, revenueInr: 0 };
      map.set(item.league, {
        downloads: prev.downloads + item.downloads,
        paidOrders: prev.paidOrders + item.paidOrders,
        revenueInr: prev.revenueInr + item.revenueInr,
      });
    }
    const totalDl = Math.max(1, this.totalDownloads());
    return Array.from(map.entries())
      .map(([label, stats]) => ({
        label,
        ...stats,
        revenueInr: Math.round(stats.revenueInr * 100) / 100,
        sharePercent: Math.round((stats.downloads / totalDl) * 100),
      }))
      .sort((a, b) => b.downloads - a.downloads || b.revenueInr - a.revenueInr)
      .slice(0, 6);
  });

  readonly formatAnalytics = computed<AnalyticsBucket[]>(() => {
    const map = new Map<string, { downloads: number; paidOrders: number; revenueInr: number }>();
    for (const item of this.analyticsList()) {
      const key = item.format || 'OTHER';
      const prev = map.get(key) ?? { downloads: 0, paidOrders: 0, revenueInr: 0 };
      map.set(key, {
        downloads: prev.downloads + item.downloads,
        paidOrders: prev.paidOrders + item.paidOrders,
        revenueInr: prev.revenueInr + item.revenueInr,
      });
    }
    const totalDl = Math.max(1, this.totalDownloads());
    return Array.from(map.entries())
      .map(([label, stats]) => ({
        label,
        ...stats,
        revenueInr: Math.round(stats.revenueInr * 100) / 100,
        sharePercent: Math.round((stats.downloads / totalDl) * 100),
      }))
      .sort((a, b) => b.downloads - a.downloads || b.revenueInr - a.revenueInr);
  });

  readonly leagueSummaries = computed<LeagueSummary[]>(() => {
    const counts = new Map<string, number>();
    for (const match of this.matches()) {
      counts.set(match.league, (counts.get(match.league) ?? 0) + 1);
    }
    const hidden = new Set(
      this.adminContent.hiddenLeagues().map((league) => normalizeLeagueName(league)),
    );
    const allowed = new Set(
      this.adminContent.allowedLeagues().map((league) => normalizeLeagueName(league)),
    );
    const restrict = this.adminContent.restrictToAllowedLeagues();
    return Array.from(counts.entries())
      .map(([name, count]) => {
        const normalized = normalizeLeagueName(name);
        return {
          name,
          count,
          visible: restrict
            ? allowed.has(normalized) && !hidden.has(normalized)
            : !hidden.has(normalized),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  readonly filteredMatches = computed<CricketMatch[]>(() => {
    const league = this.leagueFilter();
    const status = this.statusFilter();
    const vis = this.visibilityFilter();
    const pdf = this.pdfFilter();
    const sort = this.sortBy();
    const query = this.searchQuery().trim().toLowerCase();

    const hiddenLeagues = new Set(
      this.adminContent.hiddenLeagues().map((l) => normalizeLeagueName(l)),
    );
    const allowedLeagues = new Set(
      this.adminContent.allowedLeagues().map((l) => normalizeLeagueName(l)),
    );
    const restrict = this.adminContent.restrictToAllowedLeagues();
    const hiddenMatches = new Set(
      this.adminContent.hiddenMatchIds().map((id) => String(id).trim()),
    );
    const uploaded = this.adminContent.uploadedPdfs();
    const statsMap = this.analytics.statsByMatch();

    const filtered = this.matches().filter((match) => {
      if (league && match.league !== league) {
        return false;
      }
      if (status && match.status !== status) {
        return false;
      }

      const normalizedLeague = normalizeLeagueName(match.league);
      const leagueAllowed = restrict
        ? allowedLeagues.has(normalizedLeague) && !hiddenLeagues.has(normalizedLeague)
        : !hiddenLeagues.has(normalizedLeague);
      const effectivelyVisible =
        leagueAllowed && !hiddenMatches.has(String(match.id).trim());
      if (vis === 'visible' && !effectivelyVisible) {
        return false;
      }
      if (vis === 'hidden' && effectivelyVisible) {
        return false;
      }

      const hasCustom = Boolean(uploaded[match.id]);
      if (pdf === 'custom' && !hasCustom) {
        return false;
      }
      if (pdf === 'auto' && hasCustom) {
        return false;
      }

      if (query) {
        const text = `${match.homeTeam.name} ${match.awayTeam.name} ${match.league} ${match.date} ${match.status}`.toLowerCase();
        if (!text.includes(query)) {
          return false;
        }
      }
      return true;
    });

    if (sort === 'downloads') {
      return [...filtered].sort(
        (a, b) =>
          (statsMap[b.id]?.downloads ?? 0) - (statsMap[a.id]?.downloads ?? 0) ||
          (statsMap[b.id]?.revenueInr ?? 0) - (statsMap[a.id]?.revenueInr ?? 0),
      );
    }
    if (sort === 'revenue') {
      return [...filtered].sort(
        (a, b) =>
          (statsMap[b.id]?.revenueInr ?? 0) - (statsMap[a.id]?.revenueInr ?? 0) ||
          (statsMap[b.id]?.downloads ?? 0) - (statsMap[a.id]?.downloads ?? 0),
      );
    }
    return filtered;
  });

  readonly hasActiveTableFilters = computed(() =>
    Boolean(
      this.leagueFilter() ||
        this.statusFilter() ||
        this.visibilityFilter() !== 'all' ||
        this.pdfFilter() !== 'all' ||
        this.sortBy() !== 'recent' ||
        this.searchQuery().trim(),
    ),
  );

  readonly allFilteredChecked = computed(() => {
    const list = this.filteredMatches();
    if (list.length === 0) return false;
    const hiddenMatches = new Set(
      this.adminContent.hiddenMatchIds().map((id) => String(id).trim()),
    );
    return list.every((m) => !hiddenMatches.has(String(m.id).trim()));
  });

  readonly someFilteredChecked = computed(() => {
    const list = this.filteredMatches();
    if (list.length === 0) return false;
    const hiddenMatches = new Set(
      this.adminContent.hiddenMatchIds().map((id) => String(id).trim()),
    );
    const checkedCount = list.filter((m) => !hiddenMatches.has(String(m.id).trim())).length;
    return checkedCount > 0 && checkedCount < list.length;
  });

  readonly totalMatches = computed(() => this.matches().length);
  readonly visibleMatchesCount = computed(
    () =>
      filterVisibleMatches(
        this.matches(),
        this.adminContent.hiddenLeagues(),
        this.adminContent.hiddenMatchIds(),
        this.adminContent.allowedLeagues(),
        this.adminContent.restrictToAllowedLeagues(),
      ).length,
  );
  readonly hiddenLeaguesCount = computed(
    () => this.leagueSummaries().filter((l) => !l.visible).length,
  );
  readonly uploadedCount = computed(() => Object.keys(this.adminContent.uploadedPdfs()).length);
  readonly cloudEnabled = computed(() => this.adminContent.cloudEnabled() || this.analytics.cloudEnabled());
  readonly bannerDraft = signal<HomeBannerConfig>({ ...DEFAULT_HOME_BANNER });
  readonly bannerDirty = signal(false);

  readonly bannerMatchOptions = computed<CricketMatch[]>(() => {
    const all = this.matches();
    const upcoming = all.filter((m) => m.status === 'Upcoming');
    const selectedId = this.bannerDraft().matchId?.trim();
    if (selectedId && !upcoming.some((m) => m.id === selectedId)) {
      const match = all.find((m) => m.id === selectedId);
      if (match) {
        return [match, ...upcoming];
      }
    }
    return upcoming;
  });

  readonly bannerPreviewMatch = computed<CricketMatch | null>(() => {
    const selectedId = this.bannerDraft().matchId?.trim();
    const all = this.matches();
    if (selectedId) {
      return all.find((m) => m.id === selectedId) ?? null;
    }
    return all.find((m) => m.status === 'Upcoming') ?? null;
  });

  readonly bannerPreviewSecondMatch = computed<CricketMatch | null>(() => {
    if (this.bannerDraft().bannerCount !== 2) {
      return null;
    }
    const primary = this.bannerPreviewMatch();
    const selectedSecondId = this.bannerDraft().secondaryMatchId?.trim();
    const all = this.matches();
    if (selectedSecondId && selectedSecondId !== primary?.id) {
      const explicit = all.find((m) => m.id === selectedSecondId);
      if (explicit) {
        return explicit;
      }
    }
    return all.find((m) => m.status === 'Upcoming' && m.id !== primary?.id) ?? null;
  });

  readonly bannerMatchOptionsWithSecond = computed<CricketMatch[]>(() => {
    const options = [...this.bannerMatchOptions()];
    const secondId = this.bannerDraft().secondaryMatchId?.trim();
    if (secondId && !options.some((m) => m.id === secondId)) {
      const match = this.matches().find((m) => m.id === secondId);
      if (match) {
        options.unshift(match);
      }
    }
    return options;
  });

  readonly bannerPreviewHeadline = computed<{ prefix: string; accent: string }>(() => {
    const raw = (this.bannerDraft().headline || DEFAULT_HOME_BANNER.headline).trim();
    const words = raw.split(/\s+/).filter(Boolean);
    if (words.length <= 1) {
      return { prefix: '', accent: raw };
    }
    const accentCount = words.length >= 3 ? 2 : 1;
    return {
      prefix: words.slice(0, words.length - accentCount).join(' '),
      accent: words.slice(words.length - accentCount).join(' '),
    };
  });

  readonly maintenanceDraft = signal<MaintenanceConfig>({ ...DEFAULT_MAINTENANCE });
  readonly maintenanceDirty = signal(false);

  readonly hasUnsavedChanges = computed(
    () => this.adminContent.hasUnsavedChanges() || this.bannerDirty() || this.maintenanceDirty(),
  );
  readonly isSavingVisibility = this.adminContent.isSavingVisibility;
  readonly lastSavedAt = this.adminContent.lastSavedAt;
  readonly hiddenMatchesCount = computed(() => this.adminContent.hiddenMatchIds().length);
  readonly recentOrders = this.analytics.recentOrders;

  constructor() {
    effect(() => {
      const saved = this.adminContent.homeBanner();
      if (!this.bannerDirty()) {
        this.bannerDraft.set({ ...saved });
      }
    });
    effect(() => {
      const savedMaint = this.adminContent.maintenance();
      if (!this.maintenanceDirty()) {
        this.maintenanceDraft.set({ ...savedMaint });
      }
    });
  }

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId)) {
      if (this.auth.isLocalEnvironment()) {
        this.analytics.refresh();
      } else {
        void this.adminContent.syncFromServer(true);
        void this.analytics.loadAdminAnalytics();
        void this.loadProductionMatches();
      }
    }
  }

  updateBannerDraft(patch: Partial<HomeBannerConfig>): void {
    this.bannerDirty.set(true);
    this.bannerDraft.update((current) => ({ ...current, ...patch }));
  }

  resetBannerToDefault(): void {
    this.bannerDirty.set(true);
    this.bannerDraft.set({ ...DEFAULT_HOME_BANNER });
  }

  updateMaintenanceDraft(patch: Partial<MaintenanceConfig>): void {
    this.maintenanceDirty.set(true);
    this.maintenanceDraft.update((current) => ({ ...current, ...patch }));
  }

  async saveMaintenanceSettings(): Promise<void> {
    if (this.isSavingVisibility()) {
      return;
    }
    this.adminContent.setMaintenance(this.maintenanceDraft());
    if (this.bannerDirty()) {
      this.adminContent.setHomeBanner(this.bannerDraft());
    }
    const result = await this.adminContent.saveVisibilityToDb(this.leagueOptions());
    if (!result.ok) {
      this.setFeedback('error', result.error || 'Could not save maintenance settings.');
      return;
    }
    this.maintenanceDirty.set(false);
    this.bannerDirty.set(false);
    this.maintenanceDraft.set({ ...this.adminContent.maintenance() });
    this.setFeedback(
      'success',
      this.adminContent.maintenance().enabled
        ? 'Maintenance message updated (Site Down page is ON).'
        : 'Maintenance text saved (Site is currently LIVE).',
    );
  }

  async toggleMaintenanceMode(): Promise<void> {
    if (this.isSavingVisibility()) {
      return;
    }
    const nextEnabled = !this.maintenanceDraft().enabled;
    const nextConfig: MaintenanceConfig = { ...this.maintenanceDraft(), enabled: nextEnabled };
    this.maintenanceDraft.set(nextConfig);
    this.adminContent.setMaintenance(nextConfig);
    if (this.bannerDirty()) {
      this.adminContent.setHomeBanner(this.bannerDraft());
    }
    const result = await this.adminContent.saveVisibilityToDb(this.leagueOptions());
    if (!result.ok) {
      this.setFeedback('error', result.error || 'Could not update maintenance mode.');
      return;
    }
    this.maintenanceDirty.set(false);
    this.bannerDirty.set(false);
    this.maintenanceDraft.set({ ...this.adminContent.maintenance() });
    this.setFeedback(
      'success',
      nextEnabled
        ? 'Maintenance mode is now ON. Visitors see the Site Down page (/admin remains open).'
        : 'Site is now LIVE for all visitors.',
    );
  }

  async saveVisibilityChanges(): Promise<void> {
    if (this.isSavingVisibility()) {
      return;
    }
    if (this.bannerDirty()) {
      this.adminContent.setHomeBanner(this.bannerDraft());
    }
    if (this.maintenanceDirty()) {
      this.adminContent.setMaintenance(this.maintenanceDraft());
    }
    const result = await this.adminContent.saveVisibilityToDb(this.leagueOptions());
    if (!result.ok) {
      this.setFeedback('error', result.error || 'Could not save settings to database.');
      return;
    }
    this.bannerDirty.set(false);
    this.maintenanceDirty.set(false);
    this.bannerDraft.set({ ...this.adminContent.homeBanner() });
    this.maintenanceDraft.set({ ...this.adminContent.maintenance() });
    const allowedCount = this.adminContent.allowedLeagues().length;
    const hiddenL = this.adminContent.hiddenLeagues().length;
    const hiddenM = this.adminContent.hiddenMatchIds().length;
    const timeLabel = result.updatedAt ? ` at ${this.formatTimestamp(result.updatedAt)}` : '';
    const scopeLabel = this.adminContent.restrictToAllowedLeagues()
      ? `only ${allowedCount} selected ${allowedCount === 1 ? 'league' : 'leagues'} allowed`
      : `${hiddenL} hidden leagues`;
    this.setFeedback(
      'success',
      this.adminContent.cloudEnabled()
        ? `Saved banner & visibility to Supabase DB${timeLabel} (${scopeLabel}, ${hiddenM} hidden matches).`
        : `Saved banner & visibility locally (${scopeLabel}, ${hiddenM} hidden matches).`,
    );
  }

  private async loadProductionMatches(): Promise<void> {
    // Live /api/matches call paused — using static manual schedule JSON (manual-schedule.ts)
    // Re-enable below to switch back to the live cricket API:
    // try {
    //   const liveMatches = await firstValueFrom(this.matchData.fetchLiveMatches({ limit: 100 }));
    //   const bracketed = filterMatchesByDateBracket(liveMatches);
    //   if (liveMatches.length > 0) {
    //     this.matches.set(sortByMostRecent(bracketed));
    //     this.dataMode.set('live');
    //   }
    // } catch {
    //   // Keep local snapshot if API request fails
    // }
    this.matches.set(sortByMostRecent(this.matchData.getManualScheduleMatches()));
    this.dataMode.set('local');
  }

  formatDate(isoDate: string): string {
    return formatShortDateLabel(isoDate);
  }

  formatSize(bytes: number): string {
    return this.adminContent.formatFileSize(bytes);
  }

  getPdfMeta(matchId: string): UploadedPdfMeta | null {
    return this.adminContent.getPdfMeta(matchId);
  }

  isLeagueVisible(league: string): boolean {
    return this.adminContent.isLeagueVisible(league);
  }

  isMatchChecked(matchId: string): boolean {
    return this.adminContent.isMatchVisible(matchId);
  }

  isMatchEffectivelyVisible(match: CricketMatch): boolean {
    return this.adminContent.isLeagueVisible(match.league) && this.adminContent.isMatchVisible(match.id);
  }

  async toggleMatchVisibility(match: CricketMatch, event: Event): Promise<void> {
    const checked = (event.target as HTMLInputElement).checked;
    const result = await this.adminContent.setMatchVisibility(match.id, checked);
    if (!result.ok) {
      this.setFeedback('error', result.error || 'Failed to save match visibility.');
      return;
    }
    this.setFeedback(
      'success',
      checked
        ? `"${match.homeTeam.name} vs ${match.awayTeam.name}" is now enabled on /reports.`
        : `"${match.homeTeam.name} vs ${match.awayTeam.name}" is now hidden from /reports.`,
    );
  }

  async toggleAllFilteredMatches(event: Event): Promise<void> {
    const checked = (event.target as HTMLInputElement).checked;
    const ids = this.filteredMatches().map((m) => m.id);
    if (ids.length === 0) return;
    const result = await this.adminContent.setMatchesVisibility(ids, checked);
    if (!result.ok) {
      this.setFeedback('error', result.error || 'Failed to save match visibility.');
      return;
    }
    this.setFeedback(
      'success',
      checked
        ? `Enabled all ${ids.length} filtered matches on /reports.`
        : `Hidden all ${ids.length} filtered matches from /reports.`,
    );
  }

  async bulkSetFiltered(visible: boolean): Promise<void> {
    const ids = this.filteredMatches().map((m) => m.id);
    if (ids.length === 0) return;
    const result = await this.adminContent.setMatchesVisibility(ids, visible);
    if (!result.ok) {
      this.setFeedback('error', result.error || 'Failed to save match visibility.');
      return;
    }
    this.setFeedback(
      'success',
      visible
        ? `Enabled all ${ids.length} filtered matches on /reports.`
        : `Hidden all ${ids.length} filtered matches from /reports.`,
    );
  }

  clearTableFilters(): void {
    this.leagueFilter.set('');
    this.statusFilter.set('');
    this.visibilityFilter.set('all');
    this.pdfFilter.set('all');
    this.sortBy.set('recent');
    this.searchQuery.set('');
  }

  getMatchStats(matchId: string): MatchReportStats | null {
    return this.analytics.getMatchStats(matchId);
  }

  getRankingBarWidth(item: MatchReportStats): number {
    const value = this.rankingSort() === 'revenue' ? item.revenueInr : item.downloads;
    return Math.round((value / this.maxMatchMetric()) * 100);
  }

  formatInr(amount: number): string {
    return amount.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }

  onCalculatorPriceChange(value: string | number): void {
    this.analytics.setCalculatorPrice(Number(value));
  }

  onGatewayFeeChange(value: string | number): void {
    this.analytics.setGatewayFeePercent(Number(value));
  }

  applyPricePreset(price: number): void {
    this.analytics.setCalculatorPrice(price);
  }

  requestResetAnalytics(): void {
    this.confirmReset.set(true);
  }

  cancelResetAnalytics(): void {
    this.confirmReset.set(false);
  }

  async confirmResetAnalytics(): Promise<void> {
    try {
      await this.analytics.resetAnalytics();
      this.confirmReset.set(false);
      this.setFeedback(
        'success',
        this.analytics.cloudEnabled()
          ? 'Download counters cleared (paid Cashfree orders preserved).'
          : 'Download counters and revenue analytics have been reset.',
      );
    } catch {
      this.confirmReset.set(false);
      this.setFeedback('error', 'Could not reset download counters.');
    }
  }

  refreshAnalytics(): void {
    this.analytics.refresh();
    this.setFeedback('success', 'Refreshed download counters and paid orders.');
  }

  formatTimestamp(iso: string): string {
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return iso;
    return parsed.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  async toggleLeague(league: string): Promise<void> {
    const nextVisible = !this.adminContent.isLeagueVisible(league);
    const result = await this.adminContent.setLeagueVisibility(
      league,
      nextVisible,
      this.leagueOptions(),
    );
    if (!result.ok) {
      this.setFeedback('error', result.error || 'Failed to save league visibility.');
      return;
    }
    this.setFeedback(
      'success',
      nextVisible ? `"${league}" is now visible on /reports.` : `"${league}" is now hidden from /reports.`,
    );
  }

  async showAllLeagues(): Promise<void> {
    const result = await this.adminContent.showAllLeagues();
    if (!result.ok) {
      this.setFeedback('error', result.error || 'Failed to save league visibility.');
      return;
    }
    this.setFeedback('success', 'All leagues are now visible on /reports.');
  }

  async hideAllLeagues(): Promise<void> {
    const result = await this.adminContent.hideAllLeagues(this.leagueOptions());
    if (!result.ok) {
      this.setFeedback('error', result.error || 'Failed to save league visibility.');
      return;
    }
    this.setFeedback('success', 'All leagues are hidden from /reports.');
  }

  async onFileSelected(match: CricketMatch, event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }

    this.busyMatchId.set(match.id);
    const hadExisting = Boolean(this.getPdfMeta(match.id));
    try {
      const result = await this.adminContent.uploadPdf(match.id, file);
      if (result.ok) {
        this.setFeedback(
          'success',
          `${hadExisting ? 'Updated' : 'Uploaded'} PDF "${file.name}" for ${match.homeTeam.name} vs ${match.awayTeam.name}.`,
        );
      } else {
        this.setFeedback('error', result.error || 'PDF upload failed.');
      }
    } finally {
      this.busyMatchId.set(null);
    }
  }

  async downloadUploadedPdf(match: CricketMatch): Promise<void> {
    try {
      const ok = await this.adminContent.downloadCustomPdf(match.id, undefined, true);
      if (!ok) {
        this.setFeedback('error', 'Could not read stored PDF file.');
      }
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : 'Could not read stored PDF file.';
      this.setFeedback('error', message);
    }
  }

  async deleteUploadedPdf(match: CricketMatch): Promise<void> {
    this.busyMatchId.set(match.id);
    try {
      const ok = await this.adminContent.deletePdf(match.id);
      if (ok) {
        this.setFeedback(
          'success',
          `Deleted custom PDF for ${match.homeTeam.name} vs ${match.awayTeam.name}. Match reverted to auto-generated report.`,
        );
      } else {
        this.setFeedback('error', 'Failed to delete PDF.');
      }
    } finally {
      this.busyMatchId.set(null);
    }
  }

  async signOut(): Promise<void> {
    await this.auth.logout();
    await this.router.navigateByUrl('/admin/login');
  }

  private setFeedback(kind: 'success' | 'error', text: string): void {
    this.feedback.set({ kind, text });
  }
}
