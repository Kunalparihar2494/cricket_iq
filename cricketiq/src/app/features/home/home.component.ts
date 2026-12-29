import { isPlatformBrowser } from '@angular/common';
import { Component, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CricketMatch } from '../../core/models/match.model';
import { CashfreePaymentService } from '../../core/services/cashfree-payment.service';
import { PdfExportService } from '../../core/services/pdf-export.service';
import { ReportAnalyticsService } from '../../core/services/report-analytics.service';
import { HeaderComponent } from '../../layout/header/header.component';
import { PaymentModalComponent } from '../../shared/components/payment-modal/payment-modal.component';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [RouterLink, HeaderComponent, PaymentModalComponent],
  templateUrl: './home.component.html',
  styleUrl: './home.component.scss',
})
export class HomeComponent implements OnInit {
  private readonly pdfExport = inject(PdfExportService);
  private readonly cashfree = inject(CashfreePaymentService);
  private readonly analytics = inject(ReportAnalyticsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly platformId = inject(PLATFORM_ID);

  readonly reportPriceInr = this.cashfree.reportPriceInr;
  readonly isDownloading = signal(false);
  readonly downloadDone = signal(false);
  readonly downloadError = signal<string | null>(null);
  readonly paymentMatch = signal<CricketMatch | null>(null);

  readonly featuredMatch: CricketMatch = {
    id: 'sydney-thunder-vs-melbourne-renegades-bbl16',
    league: 'BBL 16 – Match 14',
    format: 'T20',
    date: '2026-12-27',
    displayStartTime: '27 Dec 2026 · 1:45 PM IST',
    status: 'Upcoming',
    isLive: false,
    note: 'Full pre-match intelligence: session trends, powerplay matchups, venue bias & key numbers.',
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

  readonly highlights = [
    {
      label: 'Session Analysis',
      detail: '6, 10, 15 & 20-over scoring bands backed by multi-season data.',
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
    { value: '82%+', label: 'Session Band Hit Rate', note: 'Tracked across 200+ recent T20s' },
    { value: '50K+', label: 'Reports Downloaded', note: 'Across IPL, BBL, ODI & Tests' },
    { value: '< 30s', label: 'Instant PDF Access', note: 'Clean mobile-ready match briefs' },
  ];

  ngOnInit(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    const orderId = this.route.snapshot.queryParamMap.get('cf_order_id');
    if (orderId) {
      void this.handleCashfreeReturn(orderId);
    }
  }

  isFeaturedPaid(): boolean {
    return this.cashfree.isMatchPaid(this.featuredMatch.id);
  }

  onFeaturedAction(): void {
    if (this.isDownloading()) {
      return;
    }
    this.downloadError.set(null);
    if (this.isFeaturedPaid()) {
      void this.downloadFeaturedReport();
    } else {
      this.paymentMatch.set(this.featuredMatch);
    }
  }

  onPaymentModalClosed(): void {
    this.paymentMatch.set(null);
  }

  onPaymentSuccess(): void {
    this.paymentMatch.set(null);
    void this.downloadFeaturedReport();
  }

  private async handleCashfreeReturn(orderId: string): Promise<void> {
    try {
      const verification = await this.cashfree.verifyOrder(orderId);
      if (verification.paid) {
        this.cashfree.markMatchPaid(verification.matchId || this.featuredMatch.id, orderId);
        this.analytics.recordPaidOrder(
          this.featuredMatch,
          verification.amount ?? this.reportPriceInr,
          orderId,
        );
        await this.downloadFeaturedReport();
      } else {
        this.downloadError.set(
          `Payment status is ${verification.orderStatus}. Please complete payment to unlock the PDF report.`,
        );
      }
    } catch {
      this.downloadError.set('Could not verify your payment status. Please try again.');
    } finally {
      void this.router.navigate([], {
        queryParams: { cf_order_id: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  async downloadFeaturedReport(): Promise<void> {
    if (this.isDownloading()) {
      return;
    }

    this.downloadError.set(null);
    this.isDownloading.set(true);

    try {
      await this.pdfExport.downloadMatchPdf(this.featuredMatch);
      this.analytics.recordDownload(
        this.featuredMatch,
        this.cashfree.getPaidOrderId(this.featuredMatch.id),
      );
      this.downloadDone.set(true);
      setTimeout(() => this.downloadDone.set(false), 2600);
    } catch (error) {
      console.error('Failed to download featured match PDF:', error);
      this.downloadError.set('Could not generate the PDF right now. Please try again.');
    } finally {
      this.isDownloading.set(false);
    }
  }
}
