import { isPlatformBrowser } from '@angular/common';
import { Component, computed, inject, isDevMode, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { CricketMatch } from '../../core/models/match.model';
import { AdminContentService } from '../../core/services/admin-content.service';
import { CashfreePaymentService } from '../../core/services/cashfree-payment.service';
import { MatchDataService } from '../../core/services/match-data.service';
import { PdfExportService } from '../../core/services/pdf-export.service';
import { ReportAnalyticsService } from '../../core/services/report-analytics.service';
import { HeaderComponent } from '../../layout/header/header.component';
import { PaymentModalComponent } from '../../shared/components/payment-modal/payment-modal.component';
import { TeamBadgeComponent } from '../../shared/components/team-badge/team-badge.component';
import {
  extractLeagueOptions,
  extractTeamOptions,
  filterMatches,
  filterVisibleMatches,
} from '../../shared/utils/match-filters.util';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [FormsModule, HeaderComponent, PaymentModalComponent, TeamBadgeComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
})
export class DashboardComponent implements OnInit {
  private readonly matchData = inject(MatchDataService);
  private readonly adminContent = inject(AdminContentService);
  private readonly cashfree = inject(CashfreePaymentService);
  private readonly analytics = inject(ReportAnalyticsService);
  private readonly pdfExport = inject(PdfExportService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly platformId = inject(PLATFORM_ID);

  readonly reportPriceInr = this.cashfree.reportPriceInr;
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
  readonly selectedTeam = signal('');
  readonly selectedStatus = signal('');
  readonly searchQuery = signal('');

  readonly downloadingId = signal<string | null>(null);
  readonly downloadedId = signal<string | null>(null);
  readonly downloadError = signal<string | null>(null);
  readonly apiNotice = signal<string | null>(null);
  readonly paymentMatch = signal<CricketMatch | null>(null);

  // Exclude leagues or individual matches hidden by admin (strict allow-list prevents new upcoming leagues from leaking)
  readonly visibleMatches = computed<CricketMatch[]>(() =>
    filterVisibleMatches(
      this.matchesSource(),
      this.adminContent.hiddenLeagues(),
      this.adminContent.hiddenMatchIds(),
      this.adminContent.allowedLeagues(),
      this.adminContent.restrictToAllowedLeagues(),
    ),
  );

  readonly availableLeagues = computed(() => extractLeagueOptions(this.visibleMatches()));

  // Scope team options to active league and status so dropdown stays relevant
  readonly availableTeams = computed(() => {
    const scoped = filterMatches(this.visibleMatches(), {
      league: this.selectedLeague(),
      date: '',
      team: '',
      status: this.selectedStatus(),
      search: '',
    });
    return extractTeamOptions(scoped);
  });

  readonly filteredMatches = computed<CricketMatch[]>(() =>
    filterMatches(this.visibleMatches(), {
      league: this.selectedLeague(),
      date: '',
      team: this.selectedTeam(),
      status: this.selectedStatus(),
      search: this.searchQuery(),
    }),
  );

  readonly hasActiveFilters = computed(
    () =>
      Boolean(
        this.selectedLeague() ||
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

    const orderId = this.route.snapshot.queryParamMap.get('cf_order_id');
    if (this.isLocalEnvironment()) {
      this.useLocalSample('Local mode — displaying all matches from pasted BigBallSports JSON.');
      if (orderId) {
        void this.handleCashfreeReturn(orderId);
      }
    } else {
      void Promise.all([this.adminContent.syncFromServer(true), this.loadLiveMatches()]).then(() => {
        if (orderId) {
          void this.handleCashfreeReturn(orderId);
        }
      });
    }
  }

  async loadLiveMatches(): Promise<void> {
    if (this.isLoading()) {
      return;
    }

    if (isPlatformBrowser(this.platformId) && this.isLocalEnvironment()) {
      this.useLocalSample('Local mode — reloaded all matches from pasted BigBallSports JSON.');
      return;
    }

    this.isLoading.set(true);
    this.apiNotice.set(null);

    try {
      const apiStatus = this.toApiStatus(this.selectedStatus());
      const [, liveMatches] = await Promise.all([
        this.adminContent.syncFromServer(true),
        firstValueFrom(
          this.matchData.fetchLiveMatches({
            limit: 100,
            ...(apiStatus ? { status: apiStatus } : {}),
          }),
        ),
      ]);
      if (liveMatches.length > 0) {
        this.matchesSource.set(liveMatches);
        this.dataMode.set('live');
        this.lastUpdated.set(this.formatNow());
      } else {
        this.matchesSource.set([]);
        this.dataMode.set('live');
        this.lastUpdated.set(this.formatNow());
        this.apiNotice.set('No matches found for the selected status.');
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

  hasCustomPdf(matchId: string): boolean {
    return Boolean(this.adminContent.getPdfMeta(matchId));
  }

  isMatchPaid(matchId: string): boolean {
    return this.cashfree.isMatchPaid(matchId);
  }

  onReportAction(match: CricketMatch): void {
    if (this.downloadingId() === match.id) {
      return;
    }
    this.downloadError.set(null);
    if (this.isMatchPaid(match.id)) {
      void this.downloadPdf(match);
    } else {
      this.paymentMatch.set(match);
    }
  }

  onPaymentModalClosed(): void {
    this.paymentMatch.set(null);
  }

  onPaymentSuccess(match: CricketMatch): void {
    this.paymentMatch.set(null);
    this.apiNotice.set(
      `Payment verified! Downloading report for ${match.homeTeam.name} vs ${match.awayTeam.name}...`,
    );
    void this.downloadPdf(match);
  }

  private async handleCashfreeReturn(orderId: string): Promise<void> {
    try {
      const verification = await this.cashfree.verifyOrder(orderId);
      if (verification.paid && verification.matchId) {
        this.cashfree.markMatchPaid(verification.matchId, orderId);
        const match = this.matchesSource().find((m) => m.id === verification.matchId);
        if (match) {
          this.analytics.recordPaidOrder(match, verification.amount ?? this.reportPriceInr, orderId);
          this.apiNotice.set(
            `Payment verified! Downloading report for ${match.homeTeam.name} vs ${match.awayTeam.name}...`,
          );
          await this.downloadPdf(match);
        } else {
          this.apiNotice.set('Payment verified! Your report is unlocked and ready to download.');
        }
      } else {
        this.downloadError.set(
          `Payment status is ${verification.orderStatus}. Please complete payment to unlock the PDF report.`,
        );
      }
    } catch {
      this.downloadError.set('Could not verify your payment return status. Please contact support with your Order ID.');
    } finally {
      void this.router.navigate([], {
        queryParams: { cf_order_id: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  async downloadPdf(match: CricketMatch): Promise<void> {
    if (this.downloadingId() === match.id) {
      return;
    }

    this.downloadError.set(null);
    this.downloadingId.set(match.id);

    try {
      const paidOrderId = this.cashfree.getPaidOrderId(match.id);
      const servedCustom = await this.adminContent.downloadCustomPdf(match.id, paidOrderId);
      if (!servedCustom) {
        await this.pdfExport.downloadMatchPdf(match);
      }
      this.analytics.recordDownload(match, paidOrderId);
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
