import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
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
export class DashboardComponent {
  private readonly matchData = inject(MatchDataService);
  private readonly pdfExport = inject(PdfExportService);

  readonly defaultDate = '2026-04-17';
  readonly lastUpdated = '12:31:06';

  readonly selectedDate = signal(this.defaultDate);
  readonly searchQuery = signal('');
  readonly downloadingId = signal<string | null>(null);
  readonly downloadedId = signal<string | null>(null);
  readonly downloadError = signal<string | null>(null);

  readonly availableDates = this.matchData.getAvailableDates();

  readonly filteredMatches = computed<CricketMatch[]>(() => {
    const dateMatches = this.matchData.getMatchesByDate(this.selectedDate());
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

  onDateChange(value: string): void {
    this.selectedDate.set(value || this.defaultDate);
  }

  onSearchChange(value: string): void {
    this.searchQuery.set(value);
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  resetFilters(): void {
    this.selectedDate.set(this.defaultDate);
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
}
