import { isPlatformBrowser } from '@angular/common';
import { Component, computed, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { CricketMatch } from '../../core/models/match.model';
import { MatchDataService } from '../../core/services/match-data.service';
import { PdfExportService } from '../../core/services/pdf-export.service';
import { HeaderComponent } from '../../layout/header/header.component';
import { TeamBadgeComponent } from '../../shared/components/team-badge/team-badge.component';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [FormsModule, HeaderComponent, TeamBadgeComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
})
export class DashboardComponent implements OnInit {
  private readonly matchData = inject(MatchDataService);
  private readonly pdfExport = inject(PdfExportService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly defaultDate = '2026-04-17';

  readonly matchesSource = signal<CricketMatch[]>(this.matchData.getAllMatches());
  readonly dataMode = signal<'live' | 'sample'>('sample');
  readonly isLoading = signal(false);
  readonly lastUpdated = signal('12:31:06');
  readonly selectedDate = signal(this.defaultDate);
  readonly searchQuery = signal('');
  readonly downloadingId = signal<string | null>(null);
  readonly downloadedId = signal<string | null>(null);
  readonly downloadError = signal<string | null>(null);
  readonly apiNotice = signal<string | null>(null);

  readonly availableDates = computed(() =>
    Array.from(new Set(this.matchesSource().map((m) => m.date))).sort(),
  );

  readonly filteredMatches = computed<CricketMatch[]>(() => {
    const activeDate = this.selectedDate();
    const dateMatches = activeDate
      ? this.matchesSource().filter((match) => match.date === activeDate)
      : this.matchesSource();

    const query = this.searchQuery().trim().toLowerCase();
    if (!query) {
      return dateMatches;
    }

    return dateMatches.filter(
      (match) =>
        match.league.toLowerCase().includes(query) ||
        match.homeTeam.name.toLowerCase().includes(query) ||
        match.awayTeam.name.toLowerCase().includes(query) ||
        match.format.toLowerCase().includes(query) ||
        match.status.toLowerCase().includes(query),
    );
  });

  readonly matchCountLabel = computed(() => {
    const count = this.filteredMatches().length;
    return count === 1 ? '1 match' : `${count} matches`;
  });

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId)) {
      void this.loadLiveMatches();
    }
  }

  async loadLiveMatches(): Promise<void> {
    if (this.isLoading()) {
      return;
    }

    this.isLoading.set(true);
    this.apiNotice.set(null);

    try {
      const liveMatches = await firstValueFrom(this.matchData.fetchLiveMatches({ limit: 30 }));
      if (liveMatches.length > 0) {
        this.matchesSource.set(liveMatches);
        this.dataMode.set('live');
        // Show all returned dates immediately so live matches aren't hidden by defaultDate
        this.selectedDate.set('');
        this.lastUpdated.set(this.formatNow());
      } else {
        this.dataMode.set('sample');
        this.apiNotice.set('Live feed returned no matches — showing sample schedule.');
      }
    } catch {
      this.dataMode.set('sample');
      this.apiNotice.set(
        'Live API unavailable right now — showing sample schedule. Set BIGBALLS_API_KEY in Vercel to stream live data.',
      );
    } finally {
      this.isLoading.set(false);
    }
  }

  onDateChange(value: string): void {
    this.selectedDate.set(value);
  }

  clearDate(): void {
    this.selectedDate.set('');
  }

  onSearchChange(value: string): void {
    this.searchQuery.set(value);
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  resetFilters(): void {
    this.selectedDate.set(this.dataMode() === 'live' ? '' : this.defaultDate);
    this.searchQuery.set('');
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
