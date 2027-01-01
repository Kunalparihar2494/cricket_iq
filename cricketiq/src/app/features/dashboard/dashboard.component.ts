import { isPlatformBrowser } from '@angular/common';
import {
  Component,
  computed,
  inject,
  input,
  isDevMode,
  OnInit,
  output,
  PLATFORM_ID,
  signal,
} from '@angular/core';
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
  filterMatches,
  filterMatchesByDateBracket,
  filterVisibleMatches,
  formatBracketLabel,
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

  readonly embedded = input<boolean>(false);
  readonly matchesLoaded = output<CricketMatch[]>();

  readonly reportPriceInr = this.cashfree.reportPriceInr;
  readonly dateBracketLabel = formatBracketLabel();

  readonly matchesSource = signal<CricketMatch[]>(this.matchData.getManualScheduleMatches());
  readonly dataMode = signal<'live' | 'local'>('local');
  readonly isLoading = signal(false);
  readonly isInitialLoading = signal(true);
  readonly lastUpdated = signal('Manual JSON');

  readonly selectedLeague = signal('');
  readonly searchQuery = signal('');

  readonly downloadingId = signal<string | null>(null);
  readonly downloadedId = signal<string | null>(null);
  readonly downloadError = signal<string | null>(null);
  readonly apiNotice = signal<string | null>(null);
  readonly paymentMatch = signal<CricketMatch | null>(null);

  // Reports display only Upcoming matches allowed by admin visibility rules
  readonly visibleMatches = computed<CricketMatch[]>(() => {
    const allowed = filterVisibleMatches(
      this.matchesSource(),
      this.adminContent.hiddenLeagues(),
      this.adminContent.hiddenMatchIds(),
      this.adminContent.allowedLeagues(),
      this.adminContent.restrictToAllowedLeagues(),
    );
    const upcoming = allowed.filter((match) => match.status === 'Upcoming');
    return this.dataMode() === 'live' ? filterMatchesByDateBracket(upcoming) : upcoming;
  });

  readonly availableLeagues = computed(() => extractLeagueOptions(this.visibleMatches()));

  readonly filteredMatches = computed<CricketMatch[]>(() =>
    filterMatches(this.visibleMatches(), {
      league: this.selectedLeague(),
      date: '',
      team: '',
      status: 'Upcoming',
      search: this.searchQuery(),
    }),
  );

  readonly hasActiveFilters = computed(() =>
    Boolean(this.selectedLeague() || this.searchQuery().trim()),
  );

  readonly matchCountLabel = computed(() => {
    if (this.isInitialLoading()) {
      return 'Loading matches...';
    }
    const count = this.filteredMatches().length;
    return count === 1 ? '1 upcoming match' : `${count} upcoming matches`;
  });

  ngOnInit(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    const orderId = this.embedded()
      ? null
      : this.route.snapshot.queryParamMap.get('cf_order_id');
    if (this.isLocalEnvironment()) {
      this.useLocalSample('Local mode — showing upcoming matches from manual schedule JSON.');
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
      this.useLocalSample('Local mode — reloaded upcoming matches from manual schedule JSON.');
      return;
    }

    this.isLoading.set(true);
    this.apiNotice.set(null);

    try {
      // Live /api/matches call paused — using static manual schedule JSON (manual-schedule.ts)
      // Re-enable below to switch back to the live cricket API:
      // const [, liveMatches] = await Promise.all([
      //   this.adminContent.syncFromServer(true),
      //   firstValueFrom(this.matchData.fetchLiveMatches({ limit: 100 })),
      // ]);
      // const bracketed = filterMatchesByDateBracket(liveMatches);
      // this.matchesSource.set(bracketed);
      // this.matchesLoaded.emit(bracketed);
      // this.dataMode.set('live');
      // this.lastUpdated.set(this.formatNow());

      await this.adminContent.syncFromServer(true);
      const manualMatches = this.matchData.getManualScheduleMatches();
      this.matchesSource.set(manualMatches);
      this.matchesLoaded.emit(manualMatches);
      this.dataMode.set('local');
      this.lastUpdated.set('Manual JSON');
    } catch {
      this.useLocalSample('Showing manual schedule JSON.');
    } finally {
      this.isLoading.set(false);
      this.isInitialLoading.set(false);
    }
  }

  private useLocalSample(notice: string): void {
    const manual = this.matchData.getManualScheduleMatches();
    this.matchesSource.set(manual);
    this.matchesLoaded.emit(manual);
    this.dataMode.set('local');
    this.lastUpdated.set('Manual JSON');
    this.apiNotice.set(notice);
    this.isInitialLoading.set(false);
  }

  private isLocalEnvironment(): boolean {
    if (isDevMode()) {
      return true;
    }
    const hostname = window.location.hostname;
    return hostname === 'localhost' || hostname === '127.0.0.1';
  }

  onLeagueChange(value: string): void {
    this.selectedLeague.set(value);
  }

  onSearchChange(value: string): void {
    this.searchQuery.set(value);
  }

  clearSearch(): void {
    this.searchQuery.set('');
  }

  resetFilters(): void {
    this.selectedLeague.set('');
    this.searchQuery.set('');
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
      if (this.isLocalEnvironment()) {
        this.analytics.recordDownload(match, paidOrderId);
      }
      this.downloadedId.set(match.id);
      setTimeout(() => {
        if (this.downloadedId() === match.id) {
          this.downloadedId.set(null);
        }
      }, 2200);
    } catch (error) {
      console.error('Failed to download match PDF:', error);
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Unable to download PDF for this match. Please try again.';
      this.downloadError.set(message);
    } finally {
      this.downloadingId.set(null);
    }
  }

  private formatNow(): string {
    return new Date().toLocaleTimeString('en-GB', { hour12: false });
  }
}
