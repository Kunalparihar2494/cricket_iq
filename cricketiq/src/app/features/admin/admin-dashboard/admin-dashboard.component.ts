import { isPlatformBrowser } from '@angular/common';
import { Component, computed, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { CricketMatch } from '../../../core/models/match.model';
import { AdminContentService, UploadedPdfMeta } from '../../../core/services/admin-content.service';
import { AuthService } from '../../../core/services/auth.service';
import { MatchDataService } from '../../../core/services/match-data.service';
import { HeaderComponent } from '../../../layout/header/header.component';
import {
  extractDateOptions,
  extractLeagueOptions,
  formatShortDateLabel,
  sortByMostRecent,
} from '../../../shared/utils/match-filters.util';

interface LeagueSummary {
  name: string;
  count: number;
  visible: boolean;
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
  private readonly platformId = inject(PLATFORM_ID);

  readonly user = this.auth.user;
  readonly matches = signal<CricketMatch[]>(
    sortByMostRecent(this.matchData.getLocalSampleMatches()),
  );
  readonly dataMode = signal<'live' | 'local'>('local');

  readonly searchQuery = signal('');
  readonly leagueFilter = signal('');
  readonly dateFilter = signal('');
  readonly statusFilter = signal('');
  readonly visibilityFilter = signal<'all' | 'visible' | 'hidden'>('all');
  readonly pdfFilter = signal<'all' | 'custom' | 'auto'>('all');

  readonly busyMatchId = signal<string | null>(null);
  readonly feedback = signal<{ kind: 'success' | 'error'; text: string } | null>(null);

  readonly leagueOptions = computed(() => extractLeagueOptions(this.matches()));
  readonly dateOptions = computed(() => extractDateOptions(this.matches()));

  readonly statusOptions = [
    { label: 'All statuses', value: '' },
    { label: 'Finished', value: 'Finished' },
    { label: 'In play', value: 'In play' },
    { label: 'Upcoming', value: 'Upcoming' },
  ];

  readonly leagueSummaries = computed<LeagueSummary[]>(() => {
    const counts = new Map<string, number>();
    for (const match of this.matches()) {
      counts.set(match.league, (counts.get(match.league) ?? 0) + 1);
    }
    const hidden = new Set(this.adminContent.hiddenLeagues());
    return Array.from(counts.entries())
      .map(([name, count]) => ({
        name,
        count,
        visible: !hidden.has(name),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  readonly filteredMatches = computed<CricketMatch[]>(() => {
    const league = this.leagueFilter();
    const date = this.dateFilter();
    const status = this.statusFilter();
    const vis = this.visibilityFilter();
    const pdf = this.pdfFilter();
    const query = this.searchQuery().trim().toLowerCase();

    const hiddenLeagues = new Set(this.adminContent.hiddenLeagues());
    const hiddenMatches = new Set(this.adminContent.hiddenMatchIds());
    const uploaded = this.adminContent.uploadedPdfs();

    return this.matches().filter((match) => {
      if (league && match.league !== league) {
        return false;
      }
      if (date && match.date !== date) {
        return false;
      }
      if (status && match.status !== status) {
        return false;
      }

      const effectivelyVisible =
        !hiddenLeagues.has(match.league) && !hiddenMatches.has(match.id);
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
  });

  readonly hasActiveTableFilters = computed(() =>
    Boolean(
      this.leagueFilter() ||
        this.dateFilter() ||
        this.statusFilter() ||
        this.visibilityFilter() !== 'all' ||
        this.pdfFilter() !== 'all' ||
        this.searchQuery().trim(),
    ),
  );

  readonly allFilteredChecked = computed(() => {
    const list = this.filteredMatches();
    if (list.length === 0) return false;
    const hiddenMatches = new Set(this.adminContent.hiddenMatchIds());
    return list.every((m) => !hiddenMatches.has(m.id));
  });

  readonly someFilteredChecked = computed(() => {
    const list = this.filteredMatches();
    if (list.length === 0) return false;
    const hiddenMatches = new Set(this.adminContent.hiddenMatchIds());
    const checkedCount = list.filter((m) => !hiddenMatches.has(m.id)).length;
    return checkedCount > 0 && checkedCount < list.length;
  });

  readonly totalMatches = computed(() => this.matches().length);
  readonly visibleMatchesCount = computed(() => {
    const hiddenLeagues = new Set(this.adminContent.hiddenLeagues());
    const hiddenMatches = new Set(this.adminContent.hiddenMatchIds());
    return this.matches().filter(
      (m) => !hiddenLeagues.has(m.league) && !hiddenMatches.has(m.id),
    ).length;
  });
  readonly hiddenLeaguesCount = computed(
    () => this.leagueSummaries().filter((l) => !l.visible).length,
  );
  readonly uploadedCount = computed(() => Object.keys(this.adminContent.uploadedPdfs()).length);

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId) && !this.auth.isLocalEnvironment()) {
      void this.loadProductionMatches();
    }
  }

  private async loadProductionMatches(): Promise<void> {
    try {
      const liveMatches = await firstValueFrom(this.matchData.fetchLiveMatches({ limit: 100 }));
      if (liveMatches.length > 0) {
        this.matches.set(sortByMostRecent(liveMatches));
        this.dataMode.set('live');
      }
    } catch {
      // Keep local snapshot if API request fails
    }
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

  toggleMatchVisibility(match: CricketMatch, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.adminContent.setMatchVisibility(match.id, checked);
    this.setFeedback(
      'success',
      checked
        ? `"${match.homeTeam.name} vs ${match.awayTeam.name}" is now enabled on /reports.`
        : `"${match.homeTeam.name} vs ${match.awayTeam.name}" is now hidden from /reports.`,
    );
  }

  toggleAllFilteredMatches(event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const ids = this.filteredMatches().map((m) => m.id);
    if (ids.length === 0) return;
    this.adminContent.setMatchesVisibility(ids, checked);
    this.setFeedback(
      'success',
      checked
        ? `Enabled all ${ids.length} filtered matches on /reports.`
        : `Hidden all ${ids.length} filtered matches from /reports.`,
    );
  }

  bulkSetFiltered(visible: boolean): void {
    const ids = this.filteredMatches().map((m) => m.id);
    if (ids.length === 0) return;
    this.adminContent.setMatchesVisibility(ids, visible);
    this.setFeedback(
      'success',
      visible
        ? `Enabled all ${ids.length} filtered matches on /reports.`
        : `Hidden all ${ids.length} filtered matches from /reports.`,
    );
  }

  clearTableFilters(): void {
    this.leagueFilter.set('');
    this.dateFilter.set('');
    this.statusFilter.set('');
    this.visibilityFilter.set('all');
    this.pdfFilter.set('all');
    this.searchQuery.set('');
  }

  toggleLeague(league: string): void {
    const nextVisible = !this.adminContent.isLeagueVisible(league);
    this.adminContent.setLeagueVisibility(league, nextVisible);
    this.setFeedback(
      'success',
      nextVisible ? `"${league}" is now visible on /reports.` : `"${league}" is now hidden from /reports.`,
    );
  }

  showAllLeagues(): void {
    this.adminContent.showAllLeagues();
    this.setFeedback('success', 'All leagues are now visible on /reports.');
  }

  hideAllLeagues(): void {
    this.adminContent.hideAllLeagues(this.leagueOptions());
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
    const ok = await this.adminContent.downloadCustomPdf(match.id);
    if (!ok) {
      this.setFeedback('error', 'Could not read stored PDF file.');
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
