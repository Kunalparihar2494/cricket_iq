import { isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable, isDevMode, PLATFORM_ID, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface CashfreeOrderRequest {
  matchId: string;
  matchTitle: string;
  league?: string;
  format?: string;
  customerPhone: string;
  customerEmail?: string;
  customerName?: string;
  returnPath: '/' | '/reports';
}

export interface CashfreeOrderResponse {
  orderId: string;
  paymentSessionId: string;
  amount: number;
  currency: string;
  mode: 'sandbox' | 'production';
}

export interface CashfreeVerifyResponse {
  paid: boolean;
  orderId: string;
  orderStatus: string;
  matchId: string;
  amount?: number;
  currency?: string;
  error?: string;
}

export interface SavedCustomerInfo {
  name: string;
  phone: string;
  email: string;
}

interface CashfreeCheckoutResult {
  error?: { message?: string };
  redirect?: boolean;
  paymentDetails?: { paymentMessage?: string };
}

interface CashfreeInstance {
  checkout(options: {
    paymentSessionId: string;
    redirectTarget: '_modal' | '_self' | '_blank';
  }): Promise<CashfreeCheckoutResult>;
}

type CashfreeFactory = (options: { mode: 'sandbox' | 'production' }) => CashfreeInstance;

declare global {
  interface Window {
    Cashfree?: CashfreeFactory;
  }
}

const PAID_STORAGE_KEY = 'ciq_paid_reports';
const PAID_ORDERS_STORAGE_KEY = 'ciq_paid_order_map';
const CUSTOMER_STORAGE_KEY = 'ciq_customer_info';
const CASHFREE_SDK_URL = 'https://sdk.cashfree.com/js/v3/cashfree.js';

@Injectable({
  providedIn: 'root',
})
export class CashfreePaymentService {
  private readonly http = inject(HttpClient);
  private readonly platformId = inject(PLATFORM_ID);
  private sdkLoadPromise: Promise<CashfreeFactory> | null = null;

  readonly reportPriceInr = 29;
  readonly paidMatchIds = signal<string[]>(this.readPaidMatchIds());
  private paidOrderMap: Record<string, string> = this.readPaidOrderMap();

  isLocalEnvironment(): boolean {
    if (isDevMode()) {
      return true;
    }
    if (!isPlatformBrowser(this.platformId)) {
      return false;
    }
    const hostname = window.location.hostname;
    return hostname === 'localhost' || hostname === '127.0.0.1';
  }

  isMatchPaid(matchId: string): boolean {
    return this.paidMatchIds().includes(matchId);
  }

  getPaidOrderId(matchId: string): string | undefined {
    return this.paidOrderMap[matchId];
  }

  markMatchPaid(matchId: string, orderId?: string): void {
    if (!matchId) {
      return;
    }
    if (orderId) {
      this.paidOrderMap = { ...this.paidOrderMap, [matchId]: orderId };
      if (isPlatformBrowser(this.platformId)) {
        try {
          localStorage.setItem(PAID_ORDERS_STORAGE_KEY, JSON.stringify(this.paidOrderMap));
        } catch {
          // Ignore storage quota errors
        }
      }
    }
    if (this.isMatchPaid(matchId)) {
      return;
    }
    const next = [...this.paidMatchIds(), matchId];
    this.paidMatchIds.set(next);
    if (isPlatformBrowser(this.platformId)) {
      try {
        localStorage.setItem(PAID_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
    }
  }

  readCustomerInfo(): SavedCustomerInfo {
    if (!isPlatformBrowser(this.platformId)) {
      return { name: '', phone: '', email: '' };
    }
    try {
      const raw = localStorage.getItem(CUSTOMER_STORAGE_KEY);
      if (!raw) {
        return { name: '', phone: '', email: '' };
      }
      const parsed = JSON.parse(raw) as Partial<SavedCustomerInfo>;
      return {
        name: typeof parsed.name === 'string' ? parsed.name : '',
        phone: typeof parsed.phone === 'string' ? parsed.phone : '',
        email: typeof parsed.email === 'string' ? parsed.email : '',
      };
    } catch {
      return { name: '', phone: '', email: '' };
    }
  }

  saveCustomerInfo(info: SavedCustomerInfo): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    try {
      localStorage.setItem(CUSTOMER_STORAGE_KEY, JSON.stringify(info));
    } catch {
      // Ignore storage errors
    }
  }

  async createOrder(request: CashfreeOrderRequest): Promise<CashfreeOrderResponse> {
    return firstValueFrom(this.http.post<CashfreeOrderResponse>('/api/cashfree-order', request));
  }

  async verifyOrder(orderId: string): Promise<CashfreeVerifyResponse> {
    const params = new HttpParams().set('order_id', orderId);
    return firstValueFrom(this.http.get<CashfreeVerifyResponse>('/api/cashfree-verify', { params }));
  }

  async openCheckout(
    paymentSessionId: string,
    mode: 'sandbox' | 'production',
  ): Promise<CashfreeCheckoutResult> {
    const cashfreeFactory = await this.loadSdk();
    const cashfree = cashfreeFactory({ mode });
    return cashfree.checkout({
      paymentSessionId,
      redirectTarget: '_modal',
    });
  }

  private loadSdk(): Promise<CashfreeFactory> {
    if (!isPlatformBrowser(this.platformId)) {
      return Promise.reject(new Error('Cashfree SDK can only load in the browser.'));
    }
    if (window.Cashfree) {
      return Promise.resolve(window.Cashfree);
    }
    if (this.sdkLoadPromise) {
      return this.sdkLoadPromise;
    }

    this.sdkLoadPromise = new Promise<CashfreeFactory>((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(
        `script[src="${CASHFREE_SDK_URL}"]`,
      );
      if (existing) {
        existing.addEventListener('load', () => {
          if (window.Cashfree) {
            resolve(window.Cashfree);
          } else {
            this.sdkLoadPromise = null;
            reject(new Error('Cashfree SDK loaded but did not initialize.'));
          }
        });
        existing.addEventListener('error', () => {
          this.sdkLoadPromise = null;
          reject(new Error('Failed to load Cashfree checkout SDK.'));
        });
        return;
      }

      const script = document.createElement('script');
      script.src = CASHFREE_SDK_URL;
      script.async = true;
      script.onload = () => {
        if (window.Cashfree) {
          resolve(window.Cashfree);
        } else {
          this.sdkLoadPromise = null;
          reject(new Error('Cashfree SDK loaded but did not initialize.'));
        }
      };
      script.onerror = () => {
        this.sdkLoadPromise = null;
        reject(new Error('Failed to load Cashfree checkout SDK. Please check your connection.'));
      };
      document.head.appendChild(script);
    });

    return this.sdkLoadPromise;
  }

  private readPaidMatchIds(): string[] {
    if (!isPlatformBrowser(this.platformId)) {
      return [];
    }
    try {
      const raw = localStorage.getItem(PAID_STORAGE_KEY);
      if (!raw) {
        return [];
      }
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === 'string')
        : [];
    } catch {
      return [];
    }
  }

  private readPaidOrderMap(): Record<string, string> {
    if (!isPlatformBrowser(this.platformId)) {
      return {};
    }
    try {
      const raw = localStorage.getItem(PAID_ORDERS_STORAGE_KEY);
      if (!raw) {
        return {};
      }
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
    } catch {
      return {};
    }
  }
}
