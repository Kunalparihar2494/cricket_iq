import { isPlatformBrowser } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { inject, Injectable, isDevMode, PLATFORM_ID, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { CricketMatch } from '../models/match.model';

export interface MatchReportStats {
  matchId: string;
  matchTitle: string;
  league: string;
  format: string;
  paidOrders: number;
  downloads: number;
  revenueInr: number;
  lastActivityAt: string;
}

export interface RecentPaidOrder {
  orderId: string;
  matchId: string;
  matchTitle: string;
  league: string;
  amountInr: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  paidAt: string;
}

export interface AnalyticsTotals {
  totalDownloads: number;
  totalPaidOrders: number;
  totalRevenueInr: number;
  todayRevenueInr: number;
}

interface AnalyticsApiResponse {
  configured: boolean;
  statsByMatch: Record<string, MatchReportStats>;
  recentOrders: RecentPaidOrder[];
  totals?: AnalyticsTotals;
  error?: string;
}

interface AnalyticsSnapshot {
  statsByMatch: Record<string, MatchReportStats>;
  seenOrderIds: string[];
  calculatorPriceInr: number;
  gatewayFeePercent: number;
}

const STORAGE_KEY = 'ciq_report_analytics_v1';
const DEFAULT_PRICE_INR = 29;
const DEFAULT_FEE_PERCENT = 1.95;

@Injectable({
  providedIn: 'root',
})
export class ReportAnalyticsService {
  private readonly http = inject(HttpClient);
  private readonly platformId = inject(PLATFORM_ID);

  readonly statsByMatch = signal<Record<string, MatchReportStats>>({});
  readonly recentOrders = signal<RecentPaidOrder[]>([]);
  readonly dbTotals = signal<AnalyticsTotals | null>(null);
  readonly lastError = signal<string | null>(null);
  readonly cloudEnabled = signal(false);
  readonly calculatorPriceInr = signal<number>(DEFAULT_PRICE_INR);
  readonly gatewayFeePercent = signal<number>(DEFAULT_FEE_PERCENT);

  private seenOrderIds = new Set<string>();

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      this.loadLocal();
    }
  }

  private isLocalEnvironment(): boolean {
    if (isDevMode()) {
      return true;
    }
    if (!isPlatformBrowser(this.platformId)) {
      return false;
    }
    const hostname = window.location.hostname;
    return hostname === 'localhost' || hostname === '127.0.0.1';
  }

  getMatchStats(matchId: string): MatchReportStats | null {
    return this.statsByMatch()[matchId] ?? null;
  }

  async loadAdminAnalytics(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    if (this.isLocalEnvironment()) {
      this.cloudEnabled.set(false);
      this.dbTotals.set(null);
      this.lastError.set(null);
      this.loadLocal();
      return;
    }

    try {
      const res = await firstValueFrom(
        this.http.get<AnalyticsApiResponse>(`/api/analytics?t=${Date.now()}`, {
          withCredentials: true,
        }),
      );
      if (res?.configured) {
        this.cloudEnabled.set(true);
        this.lastError.set(null);
        this.statsByMatch.set(res.statsByMatch && typeof res.statsByMatch === 'object' ? res.statsByMatch : {});
        this.recentOrders.set(Array.isArray(res.recentOrders) ? res.recentOrders : []);
        this.dbTotals.set(res.totals ?? null);
      } else {
        this.cloudEnabled.set(false);
        this.dbTotals.set(null);
        this.loadLocal();
      }
    } catch (error) {
      console.error('Failed to load cloud analytics:', error);
      const httpErr = error as { error?: { error?: string }; status?: number };
      this.lastError.set(
        httpErr?.error?.error || 'Could not load downloads & revenue from Supabase.',
      );
      this.cloudEnabled.set(false);
      this.dbTotals.set(null);
    }
  }

  recordPaidOrder(match: CricketMatch, amountInr = DEFAULT_PRICE_INR, orderId?: string): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    // In production, Cashfree webhook & /api/cashfree-verify already write paid orders into Supabase.
    // Keep a local update only on localhost or as an immediate optimistic cache.
    if (!this.isLocalEnvironment()) {
      return;
    }

    this.loadLocal();

    if (orderId && this.seenOrderIds.has(orderId)) {
      return;
    }
    if (orderId) {
      this.seenOrderIds.add(orderId);
    }

    const safeAmount = Number.isFinite(amountInr) && amountInr >= 0 ? amountInr : DEFAULT_PRICE_INR;
    const currentMap = { ...this.statsByMatch() };
    const existing = currentMap[match.id];

    currentMap[match.id] = {
      matchId: match.id,
      matchTitle: `${match.homeTeam.name} vs ${match.awayTeam.name}`,
      league: match.league,
      format: match.format,
      paidOrders: (existing?.paidOrders ?? 0) + 1,
      downloads: existing?.downloads ?? 0,
      revenueInr: Math.round(((existing?.revenueInr ?? 0) + safeAmount) * 100) / 100,
      lastActivityAt: new Date().toISOString(),
    };

    this.statsByMatch.set(currentMap);
    this.persistLocal();
  }

  recordDownload(match: CricketMatch, orderId?: string): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    if (!this.isLocalEnvironment()) {
      firstValueFrom(
        this.http.post('/api/analytics', {
          matchId: match.id,
          matchTitle: `${match.homeTeam.name} vs ${match.awayTeam.name}`,
          league: match.league,
          format: match.format,
          orderId: orderId || null,
        }),
      ).catch((error) => {
        console.error('Failed to log download event:', error);
      });
      return;
    }

    this.loadLocal();

    const currentMap = { ...this.statsByMatch() };
    const existing = currentMap[match.id];

    currentMap[match.id] = {
      matchId: match.id,
      matchTitle: `${match.homeTeam.name} vs ${match.awayTeam.name}`,
      league: match.league,
      format: match.format,
      paidOrders: existing?.paidOrders ?? 0,
      downloads: (existing?.downloads ?? 0) + 1,
      revenueInr: existing?.revenueInr ?? 0,
      lastActivityAt: new Date().toISOString(),
    };

    this.statsByMatch.set(currentMap);
    this.persistLocal();
  }

  setCalculatorPrice(price: number): void {
    const safePrice = Number.isFinite(price) && price >= 0 ? Math.min(price, 100000) : DEFAULT_PRICE_INR;
    this.calculatorPriceInr.set(Math.round(safePrice * 100) / 100);
    this.persistLocal();
  }

  setGatewayFeePercent(fee: number): void {
    const safeFee = Number.isFinite(fee) && fee >= 0 ? Math.min(fee, 30) : DEFAULT_FEE_PERCENT;
    this.gatewayFeePercent.set(Math.round(safeFee * 100) / 100);
    this.persistLocal();
  }

  async resetAnalytics(): Promise<void> {
    if (this.cloudEnabled()) {
      await firstValueFrom(this.http.delete('/api/analytics', { withCredentials: true }));
      await this.loadAdminAnalytics();
      return;
    }
    this.statsByMatch.set({});
    this.recentOrders.set([]);
    this.seenOrderIds.clear();
    this.persistLocal();
  }

  refresh(): void {
    if (isPlatformBrowser(this.platformId)) {
      if (this.isLocalEnvironment()) {
        this.loadLocal();
      } else {
        void this.loadAdminAnalytics();
      }
    }
  }

  private loadLocal(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return;
      }
      const parsed = JSON.parse(raw) as Partial<AnalyticsSnapshot>;
      if (parsed.statsByMatch && typeof parsed.statsByMatch === 'object') {
        this.statsByMatch.set(parsed.statsByMatch);
      }
      if (Array.isArray(parsed.seenOrderIds)) {
        this.seenOrderIds = new Set(
          parsed.seenOrderIds.filter((id): id is string => typeof id === 'string'),
        );
      }
      if (typeof parsed.calculatorPriceInr === 'number' && Number.isFinite(parsed.calculatorPriceInr)) {
        this.calculatorPriceInr.set(parsed.calculatorPriceInr);
      }
      if (typeof parsed.gatewayFeePercent === 'number' && Number.isFinite(parsed.gatewayFeePercent)) {
        this.gatewayFeePercent.set(parsed.gatewayFeePercent);
      }
    } catch {
      // Ignore malformed storage data
    }
  }

  private persistLocal(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    try {
      const snapshot: AnalyticsSnapshot = {
        statsByMatch: this.statsByMatch(),
        seenOrderIds: Array.from(this.seenOrderIds).slice(-500),
        calculatorPriceInr: this.calculatorPriceInr(),
        gatewayFeePercent: this.gatewayFeePercent(),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota errors
    }
  }
}
