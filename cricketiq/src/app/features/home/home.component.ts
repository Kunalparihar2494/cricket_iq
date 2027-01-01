import { isPlatformBrowser, NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CricketMatch } from '../../core/models/match.model';
import { AdminContentService } from '../../core/services/admin-content.service';
import { CashfreePaymentService } from '../../core/services/cashfree-payment.service';
import { PdfExportService } from '../../core/services/pdf-export.service';
import { ReportAnalyticsService } from '../../core/services/report-analytics.service';
import { HeaderComponent } from '../../layout/header/header.component';
import { PaymentModalComponent } from '../../shared/components/payment-modal/payment-modal.component';
import {
  filterVisibleMatches,
  formatShortDateLabel,
} from '../../shared/utils/match-filters.util';
import {
  getTeamBadgeStyle,
  shouldUseTeamTextBadge,
} from '../../shared/utils/team-badge.util';
import { DashboardComponent } from '../dashboard/dashboard.component';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [RouterLink, NgTemplateOutlet, HeaderComponent, PaymentModalComponent, DashboardComponent],
  templateUrl: './home.component.html',
  styleUrl: './home.component.scss',
})
export class HomeComponent implements OnInit {
  private readonly adminContent = inject(AdminContentService);
  private readonly pdfExport = inject(PdfExportService);
  private readonly cashfree = inject(CashfreePaymentService);
  private readonly analytics = inject(ReportAnalyticsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly platformId = inject(PLATFORM_ID);

  readonly reportPriceInr = this.cashfree.reportPriceInr;
  readonly isDownloading = signal(false);
  readonly downloadDone = signal(false);
  readonly downloadingMatchId = signal<string | null>(null);
  readonly downloadedMatchId = signal<string | null>(null);
  readonly downloadError = signal<string | null>(null);
  readonly downloadErrorMatchId = signal<string | null>(null);
  readonly paymentMatch = signal<CricketMatch | null>(null);
  readonly loadedMatches = signal<CricketMatch[]>([]);
  readonly matchesReady = signal(false);
  readonly failedLogos = signal<Record<string, boolean>>({});
  readonly isBannerLoading = computed(
    () =>
      !this.matchesReady() ||
      (!this.cashfree.isLocalEnvironment() && !this.adminContent.storageReady()),
  );

  readonly bannerConfig = this.adminContent.homeBanner;

  readonly fallbackMatch: CricketMatch = {
    id: 'sydney-thunder-vs-melbourne-renegades-bbl16',
    league: 'BBL 16 – Match 14',
    format: 'T20',
    date: '2026-12-27',
    displayStartTime: '27 Dec 2026 · 1:45 PM IST',
    status: 'Upcoming',
    isLive: false,
    note: 'Full pre-match intelligence: phase-by-phase trends, powerplay matchups, venue bias & key numbers.',
    homeTeam: {
      name: 'Sydney Thunder',
      shortName: 'THU',
      badge: 'generic',
      accentColor: '#a3e635',
    },
    awayTeam: {
      name: 'Melbourne Renegades',
      shortName: 'REN',
      badge: 'generic',
      accentColor: '#ef4444',
    },
    venue: 'ENGIE Stadium, Sydney',
    toss: 'Updated live 30 mins before first ball',
    matchNumber: 'Match 14',
    topPerformers: [
      'Powerplay Edge: Sydney Thunder average 49/1 in last 6 home T20s',
      'Death Overs Trend: Renegades conceded 10.6 RPO in overs 16–20',
      'Venue Par Score: 171 first innings (62% chase win rate under lights)',
      'Pitch Insight: Extra bounce early; spin effective through overs 7–14',
    ],
    battingSummary: [
      { player: 'D. Warner (Proj.)', team: 'THU', runs: '38', balls: '26', fours: '5', sixes: '1', strikeRate: '146.15' },
      { player: 'C. Bancroft (Proj.)', team: 'THU', runs: '29', balls: '23', fours: '3', sixes: '0', strikeRate: '126.09' },
      { player: 'J. Fraser-McGurk (Proj.)', team: 'REN', runs: '34', balls: '20', fours: '4', sixes: '2', strikeRate: '170.00' },
      { player: 'W. Sutherland (Proj.)', team: 'REN', runs: '27', balls: '19', fours: '2', sixes: '1', strikeRate: '142.11' },
    ],
    bowlingSummary: [
      { player: 'L. Ferguson (Form)', team: 'THU', overs: '4.0', maidens: '0', runs: '28', wickets: '2', economy: '7.00' },
      { player: 'A. Zampa (Form)', team: 'REN', overs: '4.0', maidens: '0', runs: '26', wickets: '2', economy: '6.50' },
    ],
  };

  readonly headlineParts = computed<{ prefix: string; accent: string }>(() => {
    const raw = (this.bannerConfig().headline || 'Want to Win Big?').trim();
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

  readonly activeBannerMatch = computed<CricketMatch>(() => {
    const loaded = this.loadedMatches();
    const selectedId = this.bannerConfig().matchId?.trim();

    if (selectedId) {
      const explicit = loaded.find((m) => m.id === selectedId);
      if (explicit) {
        return explicit;
      }
    }

    const visibleUpcoming = filterVisibleMatches(
      loaded,
      this.adminContent.hiddenLeagues(),
      this.adminContent.hiddenMatchIds(),
      this.adminContent.allowedLeagues(),
      this.adminContent.restrictToAllowedLeagues(),
    ).filter((m) => m.status === 'Upcoming');

    if (visibleUpcoming.length > 0) {
      return visibleUpcoming[0];
    }

    return this.fallbackMatch;
  });

  readonly bannerMatches = computed<CricketMatch[]>(() => {
    const loaded = this.loadedMatches();
    if (loaded.length === 0) {
      return [];
    }

    const selectedId = this.bannerConfig().matchId?.trim();
    const visibleUpcoming = filterVisibleMatches(
      loaded,
      this.adminContent.hiddenLeagues(),
      this.adminContent.hiddenMatchIds(),
      this.adminContent.allowedLeagues(),
      this.adminContent.restrictToAllowedLeagues(),
    ).filter((m) => m.status === 'Upcoming');

    const primary =
      (selectedId ? loaded.find((m) => m.id === selectedId) : undefined) ??
      visibleUpcoming[0];
    if (!primary) {
      return [];
    }

    if (this.bannerConfig().bannerCount !== 2) {
      return [primary];
    }

    const secondId = this.bannerConfig().secondaryMatchId?.trim();
    if (secondId && secondId !== primary.id) {
      const explicitSecond = loaded.find((m) => m.id === secondId);
      if (explicitSecond) {
        return [primary, explicitSecond];
      }
    }

    const nextUpcoming = visibleUpcoming.find((m) => m.id !== primary.id);
    return nextUpcoming ? [primary, nextUpcoming] : [primary];
  });

  readonly bannerDateLabel = computed(() => this.getMatchDateLabel(this.activeBannerMatch()));
  readonly bannerTimeLabel = computed(() => this.getMatchTimeLabel(this.activeBannerMatch()));
  readonly bannerVenueLabel = computed(() => this.getMatchVenueLabel(this.activeBannerMatch()));

  getMatchDateLabel(match: CricketMatch): string {
    if (match.displayStartTime.includes('·')) {
      return match.displayStartTime.split('·')[0].trim();
    }
    return formatShortDateLabel(match.date);
  }

  getMatchTimeLabel(match: CricketMatch): string {
    if (match.displayStartTime.includes('·')) {
      return match.displayStartTime.split('·').slice(1).join('·').trim();
    }
    return match.status;
  }

  getMatchVenueLabel(match: CricketMatch): string {
    return match.venue && match.venue !== 'Venue TBD' ? match.venue : match.format + ' Match';
  }

  readonly highlights = [
    {
      label: 'Phase-by-Phase Analysis',
      detail: '6, 10, 15 & 20-over run-rate curves backed by multi-season data.',
      icon: 'bars',
    },
    {
      label: 'Player Matchups',
      detail: 'Head-to-head batter vs. bowler economy, strike rates & dismissals.',
      icon: 'users',
    },
    {
      label: 'Ground Insights',
      detail: 'Toss impact, dew factor, par totals & boundary dimensions.',
      icon: 'stadium',
    },
    {
      label: 'Key Numbers',
      detail: 'High-signal form indicators that cut through match-day noise.',
      icon: 'trend',
    },
    {
      label: 'Expert Summary',
      detail: 'Actionable pre-match PDF brief you can scan in 3 minutes.',
      icon: 'doc',
    },
  ];

  readonly steps = [
    {
      number: '1',
      title: 'Choose Match',
      description: "Select today's match report",
    },
    {
      number: '2',
      title: 'Make Payment',
      description: 'Secure & quick (UPI, Card, Net Banking)',
    },
    {
      number: '3',
      title: 'Download PDF',
      description: 'Get instant access to your report',
    },
  ];

  readonly trustItems = [
    { label: 'Secure Payments', icon: 'shield' },
    { label: 'Instant Download', icon: 'bolt' },
    { label: 'Research-Backed Insights', icon: 'ribbon' },
    { label: 'Trusted by Cricket Enthusiasts', icon: 'star' },
  ];

  readonly stats = [
    { value: '25,000+', label: 'Simulations Per Match', note: 'Powerplay, middle & death-over curves' },
    { value: 'PDF', label: 'Mobile-Ready Briefs', note: 'Across BBL, IPL, ODI & T20I matches' },
    { value: '< 30s', label: 'Instant PDF Access', note: 'Clean digital match reports' },
  ];

  private pendingReturnOrderId: string | null = null;
  private returnFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private handledReturn = false;

  ngOnInit(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    const orderId = this.route.snapshot.queryParamMap.get('cf_order_id');
    if (orderId) {
      if (this.loadedMatches().length > 0) {
        this.handledReturn = true;
        void this.handleCashfreeReturn(orderId);
      } else {
        this.pendingReturnOrderId = orderId;
        this.returnFallbackTimer = setTimeout(() => {
          if (!this.handledReturn && this.pendingReturnOrderId) {
            const pending = this.pendingReturnOrderId;
            this.pendingReturnOrderId = null;
            this.handledReturn = true;
            void this.handleCashfreeReturn(pending);
          }
        }, 4000);
      }
    }
  }

  onMatchesLoaded(matches: CricketMatch[]): void {
    this.loadedMatches.set(matches);
    this.matchesReady.set(true);
    if (!this.handledReturn && this.pendingReturnOrderId) {
      const pending = this.pendingReturnOrderId;
      this.pendingReturnOrderId = null;
      this.handledReturn = true;
      if (this.returnFallbackTimer) {
        clearTimeout(this.returnFallbackTimer);
        this.returnFallbackTimer = null;
      }
      void this.handleCashfreeReturn(pending);
    }
  }

  scrollToReports(event: Event): void {
    event.preventDefault();
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    document.getElementById('reports-section')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  }

  markLogoFailed(url: string | null | undefined): void {
    if (!url) return;
    this.failedLogos.update((map) => ({ ...map, [url]: true }));
  }

  showLogo(url: string | null | undefined, league?: string | null): boolean {
    return Boolean(
      url &&
        !this.failedLogos()[url] &&
        !shouldUseTeamTextBadge(url, league),
    );
  }

  getBadgeStyle(shortName: string) {
    return getTeamBadgeStyle(shortName);
  }

  getFlagCode(teamName: string): string | null {
    const normalized = String(teamName || '')
      .trim()
      .toLowerCase()
      .replace(/\s+(women|w|a|u19|under-19|men|xi)$/i, '')
      .trim();

    switch (normalized) {
      case 'india':
        return 'in';
      case 'south africa':
        return 'za';
      case 'australia':
        return 'au';
      case 'england':
        return 'en';
      case 'new zealand':
        return 'nz';
      case 'zimbabwe':
        return 'zw';
      case 'sri lanka':
        return 'lk';
      case 'pakistan':
        return 'pk';
      case 'bangladesh':
        return 'bd';
      case 'afghanistan':
        return 'af';
      case 'ireland':
        return 'ie';
      case 'west indies':
        return 'wi';
      default:
        return null;
    }
  }

  hasCustomPdf(matchId: string): boolean {
    return Boolean(this.adminContent.getPdfMeta(matchId));
  }

  isMatchPaid(matchId: string): boolean {
    return this.cashfree.isMatchPaid(matchId);
  }

  isFeaturedPaid(): boolean {
    return this.isMatchPaid(this.activeBannerMatch().id);
  }

  onBannerAction(match: CricketMatch): void {
    if (this.downloadingMatchId() === match.id) {
      return;
    }
    this.downloadError.set(null);
    this.downloadErrorMatchId.set(null);
    if (this.cashfree.isMatchPaid(match.id)) {
      void this.downloadReport(match);
    } else {
      this.paymentMatch.set(match);
    }
  }

  onFeaturedAction(): void {
    this.onBannerAction(this.activeBannerMatch());
  }

  onPaymentModalClosed(): void {
    this.paymentMatch.set(null);
  }

  onPaymentSuccess(match: CricketMatch): void {
    this.paymentMatch.set(null);
    void this.downloadReport(match);
  }

  private async handleCashfreeReturn(orderId: string): Promise<void> {
    try {
      const verification = await this.cashfree.verifyOrder(orderId);
      if (verification.paid) {
        const targetId = verification.matchId || this.activeBannerMatch().id;
        this.cashfree.markMatchPaid(targetId, orderId);
        const match =
          this.loadedMatches().find((m) => m.id === targetId) ||
          this.bannerMatches().find((m) => m.id === targetId) ||
          (this.activeBannerMatch().id === targetId ? this.activeBannerMatch() : null);

        if (match) {
          this.analytics.recordPaidOrder(
            match,
            verification.amount ?? this.reportPriceInr,
            orderId,
          );
          await this.downloadReport(match);
        } else {
          // Match isn't in the current feed; still fetch & log the custom PDF by exact matchId
          const servedCustom = await this.adminContent.downloadCustomPdf(targetId, orderId);
          if (servedCustom) {
            this.downloadDone.set(true);
            setTimeout(() => this.downloadDone.set(false), 2600);
          } else {
            this.downloadErrorMatchId.set(null);
            this.downloadError.set(
              'Payment verified! Your report is unlocked — click Download on the match card below.',
            );
          }
        }
      } else {
        this.downloadErrorMatchId.set(null);
        this.downloadError.set(
          `Payment status is ${verification.orderStatus}. Please complete payment to unlock the PDF report.`,
        );
      }
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Could not verify your payment status. Please try again.';
      this.downloadErrorMatchId.set(null);
      this.downloadError.set(message);
    } finally {
      void this.router.navigate([], {
        queryParams: { cf_order_id: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  async downloadReport(match: CricketMatch): Promise<void> {
    if (this.downloadingMatchId() === match.id) {
      return;
    }

    this.downloadError.set(null);
    this.downloadErrorMatchId.set(null);
    this.isDownloading.set(true);
    this.downloadingMatchId.set(match.id);

    try {
      const paidOrderId = this.cashfree.getPaidOrderId(match.id);
      const servedCustom = await this.adminContent.downloadCustomPdf(match.id, paidOrderId);
      if (!servedCustom) {
        await this.pdfExport.downloadMatchPdf(match);
      }
      if (this.cashfree.isLocalEnvironment()) {
        this.analytics.recordDownload(match, paidOrderId);
      }
      this.downloadDone.set(true);
      this.downloadedMatchId.set(match.id);
      setTimeout(() => {
        if (this.downloadedMatchId() === match.id) {
          this.downloadedMatchId.set(null);
        }
        this.downloadDone.set(false);
      }, 2600);
    } catch (error) {
      console.error('Failed to download featured match PDF:', error);
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Could not download the PDF right now. Please try again.';
      this.downloadErrorMatchId.set(match.id);
      this.downloadError.set(message);
    } finally {
      this.isDownloading.set(false);
      if (this.downloadingMatchId() === match.id) {
        this.downloadingMatchId.set(null);
      }
    }
  }
}
