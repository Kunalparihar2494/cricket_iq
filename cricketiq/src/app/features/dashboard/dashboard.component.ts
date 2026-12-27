import { isPlatformBrowser } from '@angular/common';
import { Component, computed, inject, isDevMode, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { CricketMatch } from '../../core/models/match.model';
import { MatchScorecard } from '../../core/models/scorecard.model';
import { MatchDataService } from '../../core/services/match-data.service';
import { PdfExportService } from '../../core/services/pdf-export.service';
import { ScorecardService } from '../../core/services/scorecard.service';
import { HeaderComponent } from '../../layout/header/header.component';
import { ScorecardModalComponent } from '../../shared/components/scorecard-modal/scorecard-modal.component';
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
  imports: [FormsModule, HeaderComponent, TeamBadgeComponent, ScorecardModalComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
})
export class DashboardComponent implements OnInit {
  private readonly matchData = inject(MatchDataService);
  private readonly scorecardService = inject(ScorecardService);
  private readonly pdfExport = inject(PdfExportService);
  private readonly platformId = inject(PLATFORM_ID);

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
  readonly selectedDate = signal('');
  readonly selectedTeam = signal('');
  readonly selectedStatus = signal('Finished');
  readonly searchQuery = signal('');

  readonly downloadingId = signal<string | null>(null);
  readonly downloadedId = signal<string | null>(null);
  readonly downloadError = signal<string | null>(null);
  readonly apiNotice = signal<string | null>(null);

  // Scorecard modal state
  readonly activeMatch = signal<CricketMatch | null>(null);
  readonly activeScorecard = signal<MatchScorecard | null>(null);
  readonly scorecardLoading = signal(false);
  readonly scorecardError = signal<string | null>(null);

  readonly availableDates = computed(() => extractDateOptions(this.matchesSource()));
  readonly availableLeagues = computed(() => extractLeagueOptions(this.matchesSource()));

  // Scope team options to active league, date, and status so dropdown stays relevant
  readonly availableTeams = computed(() => {
    const scoped = filterMatches(this.matchesSource(), {
      league: this.selectedLeague(),
      date: this.selectedDate(),
      team: '',
      status: this.selectedStatus(),
      search: '',
    });
    return extractTeamOptions(scoped);
  });

  readonly filteredMatches = computed<CricketMatch[]>(() =>
    filterMatches(this.matchesSource(), {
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
      this.useLocalSample('Local mode — displaying pasted BigBallSports finished matches JSON.');
    } else {
      void this.loadLiveMatches();
    }
  }

  formatDateLabel(isoDate: string): string {
    return formatShortDateLabel(isoDate);
  }

  async openScorecard(match: CricketMatch): Promise<void> {
    this.activeMatch.set(match);
    this.activeScorecard.set(null);
    this.scorecardError.set(null);
    this.scorecardLoading.set(true);

    const isLocal = isPlatformBrowser(this.platformId) && this.isLocalEnvironment();

    try {
      const scorecard = await firstValueFrom(
        this.scorecardService.getScorecard(match, isLocal),
      );
      if (this.activeMatch()?.id === match.id) {
        this.activeScorecard.set(scorecard);
      }
    } catch {
      if (this.activeMatch()?.id === match.id) {
        this.activeScorecard.set(
          this.scorecardService.buildSampleScorecard(
            match,
            'fallback',
            'Could not reach /api/scorecard — showing estimated phase pacing from match totals.',
          ),
        );
      }
    } finally {
      if (this.activeMatch()?.id === match.id) {
        this.scorecardLoading.set(false);
      }
    }
  }

  closeScorecard(): void {
    this.activeMatch.set(null);
    this.activeScorecard.set(null);
    this.scorecardError.set(null);
    this.scorecardLoading.set(false);
  }

  async loadLiveMatches(): Promise<void> {
    if (this.isLoading()) {
      return;
    }

    if (isPlatformBrowser(this.platformId) && this.isLocalEnvironment()) {
      this.useLocalSample('Local mode — reloaded pasted BigBallSports finished matches JSON.');
      return;
    }

    this.isLoading.set(true);
    this.apiNotice.set(null);

    try {
      const apiStatus = this.toApiStatus(this.selectedStatus());
      const liveMatches = await firstValueFrom(
        this.matchData.fetchLiveMatches({
          limit: 50,
          ...(apiStatus ? { status: apiStatus } : {}),
        }),
      );
      if (liveMatches.length > 0) {
        this.matchesSource.set(liveMatches);
        this.dataMode.set('live');
        this.lastUpdated.set(this.formatNow());
      } else {
        this.useLocalSample('Live feed returned no matches for this filter — showing local sample JSON.');
      }
    } catch {
      this.useLocalSample('Live API unavailable — showing local sample JSON.');
    } finally {
      this.isLoading.set(false);
    }
  }

  private useLocalSample(notice: string): void {
    this.matchesSource.set(this.matchData.getLocalSampleMatches());
    this.dataMode.set('local');
    this.lastUpdated.set(this.formatNow());
    this.apiNotice.set(notice);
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
    this.selectedDate.set('');
    this.selectedTeam.set('');
    this.selectedStatus.set('');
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

  async downloadPdf(match: CricketMatch): Promise<void> {
    if (this.downloadingId() === match.id) {
      return;
    }

    this.downloadError.set(null);
    this.downloadingId.set(match.id);

    try {
      await this.pdfExport.downloadMatchPdf(match);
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
