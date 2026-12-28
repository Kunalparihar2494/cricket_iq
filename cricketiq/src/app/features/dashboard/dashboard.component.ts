import { isPlatformBrowser } from '@angular/common';
import { Component, computed, inject, isDevMode, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { CricketMatch } from '../../core/models/match.model';
import { AdminContentService } from '../../core/services/admin-content.service';
import { MatchDataService } from '../../core/services/match-data.service';
import { PdfExportService } from '../../core/services/pdf-export.service';
import { HeaderComponent } from '../../layout/header/header.component';
import { TeamBadgeComponent } from '../../shared/components/team-badge/team-badge.component';
import {
  extractDateOptions,
  extractLeagueOptions,
  extractTeamOptions,
  filterMatches,
  formatShortDateLabel,
} from '../../shared/utils/match-filters.util';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [FormsModule, HeaderComponent, TeamBadgeComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
})
export class DashboardComponent implements OnInit {
  private readonly matchData = inject(MatchDataService);
  private readonly adminContent = inject(AdminContentService);
  private readonly pdfExport = inject(PdfExportService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly todayDate = this.getTodayIsoDate();

  readonly statusOptions = [
    { label: 'All statuses', value: '' },
    { label: 'Finished', value: 'Finished' },
    { label: 'In play', value: 'In play' },
    { label: 'Upcoming', value: 'Upcoming' },
  ];

  readonly matchesSource = signal<CricketMatch[]>(this.matchData.getLocalSampleMatches());
  readonly dataMode = signal<'live' | 'local'>('local');
  readonly isLoading = signal(false);
  readonly lastUpdated = signal('Local JSON');

  readonly selectedLeague = signal('');
  readonly selectedDate = signal(this.pickInitialDate(this.matchData.getLocalSampleMatches()));
  readonly selectedTeam = signal('');
  readonly selectedStatus = signal('Finished');
  readonly searchQuery = signal('');

  readonly downloadingId = signal<string | null>(null);
  readonly downloadedId = signal<string | null>(null);
  readonly downloadError = signal<string | null>(null);
  readonly apiNotice = signal<string | null>(null);

  // Exclude leagues or individual matches hidden by admin
  readonly visibleMatches = computed<CricketMatch[]>(() => {
    const hiddenLeagues = new Set(this.adminContent.hiddenLeagues());
    const hiddenMatches = new Set(this.adminContent.hiddenMatchIds());
    return this.matchesSource().filter(
      (match) => !hiddenLeagues.has(match.league) && !hiddenMatches.has(match.id),
    );
  });

  readonly availableDates = computed(() => extractDateOptions(this.visibleMatches()));
  readonly availableLeagues = computed(() => extractLeagueOptions(this.visibleMatches()));

  // Scope team options to active league, date, and status so dropdown stays relevant
  readonly availableTeams = computed(() => {
    const scoped = filterMatches(this.visibleMatches(), {
      league: this.selectedLeague(),
      date: this.selectedDate(),
      team: '',
      status: this.selectedStatus(),
      search: '',
    });
    return extractTeamOptions(scoped);
  });

  readonly filteredMatches = computed<CricketMatch[]>(() =>
    filterMatches(this.visibleMatches(), {
      league: this.selectedLeague(),
      date: this.selectedDate(),
      team: this.selectedTeam(),
      status: this.selectedStatus(),
      search: this.searchQuery(),
    }),
  );

  readonly hasActiveFilters = computed(
    () =>
      Boolean(
        this.selectedLeague() ||
          this.selectedDate() ||
          this.selectedTeam() ||
          this.selectedStatus() ||
          this.searchQuery().trim(),
      ),
  );

  readonly matchCountLabel = computed(() => {
    const count = this.filteredMatches().length;
    return count === 1 ? '1 match' : `${count} matches`;
  });

  ngOnInit(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    if (this.isLocalEnvironment()) {
      this.useLocalSample('Local mode — displaying latest date from pasted BigBallSports JSON.');
    } else {
      void this.loadLiveMatches();
    }
  }

  formatDateLabel(isoDate: string): string {
    return formatShortDateLabel(isoDate);
  }

  async loadLiveMatches(): Promise<void> {
    if (this.isLoading()) {
      return;
    }

    if (isPlatformBrowser(this.platformId) && this.isLocalEnvironment()) {
      this.useLocalSample('Local mode — reloaded pasted BigBallSports JSON.');
      return;
    }

    this.isLoading.set(true);
    this.apiNotice.set(null);

    try {
      const apiStatus = this.toApiStatus(this.selectedStatus());
      const activeDate = this.selectedDate() || this.todayDate;
      const liveMatches = await firstValueFrom(
        this.matchData.fetchLiveMatches({
          limit: 50,
          date: activeDate,
          ...(apiStatus ? { status: apiStatus } : {}),
        }),
      );
      if (liveMatches.length > 0) {
        this.matchesSource.set(liveMatches);
        this.selectedDate.set(activeDate);
        this.dataMode.set('live');
        this.lastUpdated.set(this.formatNow());
      } else {
        this.matchesSource.set([]);
        this.dataMode.set('live');
        this.lastUpdated.set(this.formatNow());
        this.apiNotice.set(`No matches found for ${this.formatDateLabel(activeDate)}.`);
      }
    } catch {
      this.useLocalSample('Live API unavailable — showing local sample JSON.');
    } finally {
      this.isLoading.set(false);
    }
  }

  private useLocalSample(notice: string): void {
    const sample = this.matchData.getLocalSampleMatches();
    this.matchesSource.set(sample);
    this.selectedDate.set(this.pickInitialDate(sample));
    this.dataMode.set('local');
    this.lastUpdated.set(this.formatNow());
    this.apiNotice.set(notice);
  }

  private pickInitialDate(matches: CricketMatch[]): string {
    const dates = extractDateOptions(matches);
    if (dates.includes(this.todayDate)) {
      return this.todayDate;
    }
    return dates[0] ?? this.todayDate;
  }

  private getTodayIsoDate(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  private isLocalEnvironment(): boolean {
    if (isDevMode()) {
      return true;
    }
    const hostname = window.location.hostname;
    return hostname === 'localhost' || hostname === '127.0.0.1';
  }

  private toApiStatus(uiStatus: string): string | undefined {
    switch (uiStatus) {
      case 'Finished':
        return 'finished';
      case 'In play':
        return 'live';
      case 'Upcoming':
        return 'scheduled';
      default:
        return undefined;
    }
  }

  onLeagueChange(value: string): void {
    this.selectedLeague.set(value);
    this.ensureTeamStillValid();
  }

  onDateChange(value: string): void {
    this.selectedDate.set(value);
    this.ensureTeamStillValid();
    if (isPlatformBrowser(this.platformId) && !this.isLocalEnvironment()) {
      void this.loadLiveMatches();
    }
  }

  onTeamChange(value: string): void {
    this.selectedTeam.set(value);
  }

  onStatusChange(value: string): void {
    this.selectedStatus.set(value);
    this.ensureTeamStillValid();
    if (isPlatformBrowser(this.platformId) && !this.isLocalEnvironment()) {
      void this.loadLiveMatches();
    }
  }

  onSearchChange(value: string): void {
    this.searchQuery.set(value);
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  resetFilters(): void {
    this.selectedLeague.set('');
    this.selectedDate.set(this.pickInitialDate(this.matchesSource()));
    this.selectedTeam.set('');
    this.selectedStatus.set('Finished');
    this.searchQuery.set('');
    if (isPlatformBrowser(this.platformId) && !this.isLocalEnvironment()) {
      void this.loadLiveMatches();
    }
  }

  private ensureTeamStillValid(): void {
    if (this.selectedTeam() && !this.availableTeams().includes(this.selectedTeam())) {
      this.selectedTeam.set('');
    }
  }

  hasCustomPdf(matchId: string): boolean {
    return Boolean(this.adminContent.getPdfMeta(matchId));
  }

  async downloadPdf(match: CricketMatch): Promise<void> {
    if (this.downloadingId() === match.id) {
      return;
    }

    this.downloadError.set(null);
    this.downloadingId.set(match.id);

    try {
      const servedCustom = await this.adminContent.downloadCustomPdf(match.id);
      if (!servedCustom) {
        await this.pdfExport.downloadMatchPdf(match);
      }
      this.downloadedId.set(match.id);
      setTimeout(() => {
        if (this.downloadedId() === match.id) {
          this.downloadedId.set(null);
        }
      }, 2200);
    } catch (error) {
      console.error('Failed to generate match PDF:', error);
      this.downloadError.set('Unable to generate PDF for this match. Please try again.');
    } finally {
      this.downloadingId.set(null);
    }
  }

  private formatNow(): string {
    return new Date().toLocaleTimeString('en-GB', { hour12: false });
  }
}
