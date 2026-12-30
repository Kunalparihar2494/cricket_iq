import { isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject, isDevMode, PLATFORM_ID, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { normalizeLeagueName } from '../../shared/utils/match-filters.util';

export interface UploadedPdfMeta {
  matchId: string;
  fileName: string;
  fileSize: number;
  updatedAt: string;
}

interface StoredPdfRecord extends UploadedPdfMeta {
  data: ArrayBuffer;
}

export interface HomeBannerConfig {
  matchId: string;
  bannerCount: 1 | 2;
  secondaryMatchId: string;
  headline: string;
  subStrong: string;
  catchyLine: string;
}

export const DEFAULT_HOME_BANNER: HomeBannerConfig = {
  matchId: '',
  bannerCount: 1,
  secondaryMatchId: '',
  headline: 'Want to Win Big?',
  subStrong: 'Protect Your Profit.',
  catchyLine: 'Follow Data, Not Emotions.',
};

export interface MaintenanceConfig {
  enabled: boolean;
  title: string;
  message: string;
  eta: string;
}

export const DEFAULT_MAINTENANCE: MaintenanceConfig = {
  enabled: false,
  title: "We'll Be Back Soon!",
  message:
    "We're currently updating CricketIQ with the latest match intelligence reports. Please check back shortly.",
  eta: '',
};

interface SettingsResponse {
  configured: boolean;
  hiddenLeagues: string[];
  allowedLeagues?: string[];
  restrictToAllowedLeagues?: boolean;
  hiddenMatchIds: string[];
  homeBanner?: Partial<HomeBannerConfig>;
  maintenance?: Partial<MaintenanceConfig>;
  customPdfs: Record<string, UploadedPdfMeta>;
  updatedAt?: string | null;
}

export interface VisibilitySaveResult {
  ok: boolean;
  error?: string;
  updatedAt?: string | null;
}

const DB_NAME = 'cricketiq_admin_pdfs';
const DB_VERSION = 1;
const STORE_NAME = 'pdfs';
const HIDDEN_LEAGUES_KEY = 'ciq_hidden_leagues';
const ALLOWED_LEAGUES_KEY = 'ciq_allowed_leagues';
const RESTRICT_LEAGUES_KEY = 'ciq_restrict_allowed_leagues';
const HIDDEN_MATCHES_KEY = 'ciq_hidden_matches';
const HOME_BANNER_KEY = 'ciq_home_banner';
const MAINTENANCE_KEY = 'ciq_maintenance_mode';
const MAX_PDF_BYTES = 15 * 1024 * 1024; // 15 MB

@Injectable({
  providedIn: 'root',
})
export class AdminContentService {
  private readonly http = inject(HttpClient);
  private readonly platformId = inject(PLATFORM_ID);

  readonly hiddenLeagues = signal<string[]>([]);
  readonly allowedLeagues = signal<string[]>([]);
  readonly restrictToAllowedLeagues = signal<boolean>(false);
  readonly hiddenMatchIds = signal<string[]>([]);
  readonly homeBanner = signal<HomeBannerConfig>({ ...DEFAULT_HOME_BANNER });
  readonly maintenance = signal<MaintenanceConfig>({ ...DEFAULT_MAINTENANCE });
  readonly uploadedPdfs = signal<Record<string, UploadedPdfMeta>>({});
  readonly storageReady = signal(false);
  readonly cloudEnabled = signal(false);
  readonly hasUnsavedChanges = signal(false);
  readonly isSavingVisibility = signal(false);
  readonly lastSavedAt = signal<string | null>(null);
  readonly lastSyncError = signal<string | null>(null);

  private dbPromise: Promise<IDBDatabase> | null = null;
  private syncPromise: Promise<void> | null = null;
  private saveQueue: Promise<VisibilitySaveResult> = Promise.resolve({ ok: true });
  private visibilityVersion = 0;

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      this.loadHiddenLeagues();
      this.loadAllowedLeagues();
      this.loadHiddenMatches();
      this.loadHomeBanner();
      this.loadMaintenance();
      void this.refreshPdfMetadata();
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

  async syncFromServer(force = false): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || this.isLocalEnvironment()) {
      this.cloudEnabled.set(false);
      return;
    }
    if (this.syncPromise && !force) {
      return this.syncPromise;
    }

    const versionAtStart = this.visibilityVersion;
    this.syncPromise = (async () => {
      try {
        const res = await firstValueFrom(
          this.http.get<SettingsResponse>(`/api/settings?t=${Date.now()}`),
        );
        if (res?.configured) {
          this.cloudEnabled.set(true);
          this.lastSyncError.set(null);

          // Never overwrite unsaved toggles the admin changed while this GET request was in flight
          if (this.visibilityVersion === versionAtStart && !this.hasUnsavedChanges()) {
            const leagues = Array.isArray(res.hiddenLeagues)
              ? res.hiddenLeagues.map((l) => normalizeLeagueName(l)).filter(Boolean)
              : [];
            const allowed = Array.isArray(res.allowedLeagues)
              ? res.allowedLeagues.map((l) => normalizeLeagueName(l)).filter(Boolean)
              : [];
            const restrict = Boolean(res.restrictToAllowedLeagues);
            const matchIds = Array.isArray(res.hiddenMatchIds)
              ? res.hiddenMatchIds.map((id) => String(id).trim()).filter(Boolean)
              : [];
            const banner = this.normalizeBanner(res.homeBanner);
            const maint = this.normalizeMaintenance(res.maintenance);
            this.hiddenLeagues.set(Array.from(new Set(leagues)));
            this.allowedLeagues.set(Array.from(new Set(allowed)));
            this.restrictToAllowedLeagues.set(restrict);
            this.hiddenMatchIds.set(Array.from(new Set(matchIds)));
            this.homeBanner.set(banner);
            this.maintenance.set(maint);
            this.lastSavedAt.set(res.updatedAt || null);
            this.mirrorLocalStorage(HIDDEN_LEAGUES_KEY, this.hiddenLeagues());
            this.mirrorLocalStorage(ALLOWED_LEAGUES_KEY, this.allowedLeagues());
            this.mirrorRawLocalStorage(RESTRICT_LEAGUES_KEY, restrict ? '1' : '0');
            this.mirrorLocalStorage(HIDDEN_MATCHES_KEY, this.hiddenMatchIds());
            this.mirrorRawLocalStorage(HOME_BANNER_KEY, JSON.stringify(banner));
            this.mirrorRawLocalStorage(MAINTENANCE_KEY, JSON.stringify(maint));
          } else {
            // Keep unsaved changes pending so admin clicks Save Changes (or save queue pushes)
            this.hasUnsavedChanges.set(true);
          }

          this.uploadedPdfs.set(res.customPdfs && typeof res.customPdfs === 'object' ? res.customPdfs : {});
        } else {
          this.cloudEnabled.set(false);
        }
      } catch (error) {
        console.error('Failed to sync settings from Supabase:', error);
        this.lastSyncError.set('Could not load visibility settings from server.');
        this.cloudEnabled.set(false);
      } finally {
        this.storageReady.set(true);
        this.syncPromise = null;
      }
    })();

    return this.syncPromise;
  }

  setHomeBanner(patch: Partial<HomeBannerConfig>): void {
    const next = this.normalizeBanner({ ...this.homeBanner(), ...patch });
    this.visibilityVersion += 1;
    this.homeBanner.set(next);
    this.mirrorRawLocalStorage(HOME_BANNER_KEY, JSON.stringify(next));
    if (!this.isLocalEnvironment()) {
      this.hasUnsavedChanges.set(true);
    }
  }

  setMaintenance(patch: Partial<MaintenanceConfig>): void {
    const next = this.normalizeMaintenance({ ...this.maintenance(), ...patch });
    this.visibilityVersion += 1;
    this.maintenance.set(next);
    this.mirrorRawLocalStorage(MAINTENANCE_KEY, JSON.stringify(next));
    if (!this.isLocalEnvironment()) {
      this.hasUnsavedChanges.set(true);
    }
  }

  isLeagueVisible(league: string): boolean {
    const normalized = normalizeLeagueName(league);
    if (this.restrictToAllowedLeagues()) {
      return (
        this.allowedLeagues().some((item) => normalizeLeagueName(item) === normalized) &&
        !this.hiddenLeagues().some((item) => normalizeLeagueName(item) === normalized)
      );
    }
    return !this.hiddenLeagues().some((item) => normalizeLeagueName(item) === normalized);
  }

  isMatchVisible(matchId: string): boolean {
    const trimmed = String(matchId ?? '').trim();
    return !this.hiddenMatchIds().some((item) => String(item).trim() === trimmed);
  }

  setMatchVisibility(matchId: string, visible: boolean): Promise<VisibilitySaveResult> {
    const trimmed = String(matchId ?? '').trim();
    const current = new Set(this.hiddenMatchIds().map((id) => String(id).trim()).filter(Boolean));
    if (visible) {
      current.delete(trimmed);
    } else if (trimmed) {
      current.add(trimmed);
    }
    return this.saveHiddenMatches(Array.from(current));
  }

  setMatchesVisibility(matchIds: string[], visible: boolean): Promise<VisibilitySaveResult> {
    const current = new Set(this.hiddenMatchIds().map((id) => String(id).trim()).filter(Boolean));
    for (const id of matchIds) {
      const trimmed = String(id ?? '').trim();
      if (!trimmed) continue;
      if (visible) {
        current.delete(trimmed);
      } else {
        current.add(trimmed);
      }
    }
    return this.saveHiddenMatches(Array.from(current));
  }

  setLeagueVisibility(
    league: string,
    visible: boolean,
    knownLeagues?: readonly string[],
  ): Promise<VisibilitySaveResult> {
    const normalized = normalizeLeagueName(league);
    const currentHidden = new Set(
      this.hiddenLeagues().map((l) => normalizeLeagueName(l)).filter(Boolean),
    );
    if (visible) {
      currentHidden.delete(normalized);
    } else if (normalized) {
      currentHidden.add(normalized);
    }

    if (knownLeagues && knownLeagues.length > 0) {
      const normalizedKnown = Array.from(
        new Set(knownLeagues.map((l) => normalizeLeagueName(l)).filter(Boolean)),
      );
      const nextAllowed = normalizedKnown.filter((l) => !currentHidden.has(l));
      const restrict = currentHidden.size > 0;
      this.setAllowedLeaguesState(nextAllowed, restrict);
    } else if (this.restrictToAllowedLeagues()) {
      const currentAllowed = new Set(
        this.allowedLeagues().map((l) => normalizeLeagueName(l)).filter(Boolean),
      );
      if (visible && normalized) {
        currentAllowed.add(normalized);
      } else {
        currentAllowed.delete(normalized);
      }
      this.setAllowedLeaguesState(Array.from(currentAllowed), true);
    }

    return this.saveHiddenLeagues(Array.from(currentHidden));
  }

  showAllLeagues(): Promise<VisibilitySaveResult> {
    this.setAllowedLeaguesState([], false);
    return this.saveHiddenLeagues([]);
  }

  hideAllLeagues(leagues: string[]): Promise<VisibilitySaveResult> {
    const normalized = Array.from(
      new Set(leagues.map((l) => normalizeLeagueName(l)).filter(Boolean)),
    );
    this.setAllowedLeaguesState([], true);
    return this.saveHiddenLeagues(normalized);
  }

  getPdfMeta(matchId: string): UploadedPdfMeta | null {
    return this.uploadedPdfs()[matchId] ?? null;
  }

  async uploadPdf(matchId: string, file: File): Promise<{ ok: boolean; error?: string }> {
    if (!isPlatformBrowser(this.platformId)) {
      return { ok: false, error: 'PDF upload is only available in the browser.' };
    }

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      return { ok: false, error: 'Please select a valid .pdf file.' };
    }

    if (file.size === 0) {
      return { ok: false, error: 'Selected PDF file is empty.' };
    }

    if (file.size > MAX_PDF_BYTES) {
      return { ok: false, error: 'PDF file must be 15 MB or smaller.' };
    }

    if (this.cloudEnabled()) {
      return this.uploadPdfToSupabase(matchId, file);
    }

    try {
      const data = await file.arrayBuffer();
      const record: StoredPdfRecord = {
        matchId,
        fileName: file.name,
        fileSize: file.size,
        updatedAt: new Date().toISOString(),
        data,
      };

      const db = await this.openDb();
      await this.runRequest(
        db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put(record),
      );

      this.uploadedPdfs.update((map) => ({
        ...map,
        [matchId]: {
          matchId: record.matchId,
          fileName: record.fileName,
          fileSize: record.fileSize,
          updatedAt: record.updatedAt,
        },
      }));

      return { ok: true };
    } catch (error) {
      console.error('Failed to store PDF:', error);
      return { ok: false, error: 'Could not save PDF in browser storage.' };
    }
  }

  private async uploadPdfToSupabase(
    matchId: string,
    file: File,
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const signRes = await firstValueFrom(
        this.http.post<{ uploadUrl: string; storagePath: string; fileName: string }>(
          '/api/pdf-admin?action=upload-url',
          {
            matchId,
            fileName: file.name,
            fileSize: file.size,
          },
          { withCredentials: true },
        ),
      );

      const uploadResp = await fetch(signRes.uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/pdf',
          'x-upsert': 'true',
        },
        body: file,
      });

      if (!uploadResp.ok) {
        return {
          ok: false,
          error: `Cloud upload failed (HTTP ${uploadResp.status}). Please try again.`,
        };
      }

      const confirmRes = await firstValueFrom(
        this.http.post<{ ok: boolean; meta: UploadedPdfMeta }>(
          '/api/pdf-admin?action=confirm',
          {
            matchId,
            fileName: file.name,
            fileSize: file.size,
            storagePath: signRes.storagePath,
          },
          { withCredentials: true },
        ),
      );

      if (confirmRes?.meta) {
        this.uploadedPdfs.update((map) => ({
          ...map,
          [matchId]: confirmRes.meta,
        }));
      }
      return { ok: true };
    } catch (err) {
      console.error('Supabase PDF upload failed:', err);
      const httpErr = err as { error?: { error?: string }; message?: string };
      return {
        ok: false,
        error: httpErr?.error?.error || httpErr?.message || 'Failed to upload PDF to Supabase.',
      };
    }
  }

  async deletePdf(matchId: string): Promise<boolean> {
    if (!isPlatformBrowser(this.platformId)) {
      return false;
    }

    if (this.cloudEnabled()) {
      try {
        const params = new HttpParams().set('matchId', matchId);
        await firstValueFrom(
          this.http.delete('/api/pdf-admin', { params, withCredentials: true }),
        );
        this.uploadedPdfs.update((map) => {
          const next = { ...map };
          delete next[matchId];
          return next;
        });
        return true;
      } catch (error) {
        console.error('Failed to delete cloud PDF:', error);
        return false;
      }
    }

    try {
      const db = await this.openDb();
      await this.runRequest(
        db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).delete(matchId),
      );

      this.uploadedPdfs.update((map) => {
        const next = { ...map };
        delete next[matchId];
        return next;
      });
      return true;
    } catch (error) {
      console.error('Failed to delete PDF:', error);
      return false;
    }
  }

  async downloadCustomPdf(
    matchId: string,
    orderId?: string,
    isAdmin = false,
  ): Promise<boolean> {
    if (!isPlatformBrowser(this.platformId)) {
      return false;
    }

    if (!this.isLocalEnvironment() || this.cloudEnabled()) {
      const url = isAdmin ? '/api/pdf-admin' : '/api/pdf-download';
      let params = new HttpParams().set('matchId', matchId);
      if (isAdmin) {
        params = params.set('action', 'download');
      } else if (orderId) {
        params = params.set('order_id', orderId);
      }

      let res: { hasCustomPdf?: boolean; authorized?: boolean; url?: string; fileName?: string };
      try {
        res = await firstValueFrom(
          this.http.get<{
            hasCustomPdf?: boolean;
            authorized?: boolean;
            url?: string;
            fileName?: string;
          }>(url, {
            params,
            withCredentials: isAdmin,
          }),
        );
      } catch (error) {
        console.error('PDF authorization/download failed:', error);
        const httpErr = error as { status?: number; error?: { error?: string }; message?: string };
        const message =
          httpErr?.error?.error ||
          (httpErr?.status === 403
            ? 'A verified paid order is required to download this report.'
            : httpErr?.status === 429
              ? 'Download limit reached for this paid order. Contact support if you need help.'
              : 'Unable to verify report download right now. Please try again.');
        throw new Error(message);
      }

      if (!isAdmin && !res?.authorized) {
        throw new Error('A verified paid order is required to download this report.');
      }

      if (!res?.url) {
        return false;
      }

      const anchor = document.createElement('a');
      anchor.href = res.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener';
      anchor.download = res.fileName || `${matchId}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      return true;
    }

    try {
      const db = await this.openDb();
      const record = await this.runRequest<StoredPdfRecord | undefined>(
        db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(matchId),
      );
      if (!record || !record.data) {
        return false;
      }

      const blob = new Blob([record.data], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = record.fileName || `${matchId}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch (error) {
      console.error('Failed to read custom PDF:', error);
      return false;
    }
  }

  formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  /**
   * Explicitly commits current hidden leagues & hidden matches to Supabase DB
   * (or confirms local persistence on localhost) and reads back the saved row.
   */
  async saveVisibilityToDb(knownLeagues?: readonly string[]): Promise<VisibilitySaveResult> {
    if (!isPlatformBrowser(this.platformId)) {
      return { ok: false, error: 'Cannot save on server.' };
    }

    if (knownLeagues && knownLeagues.length > 0 && this.hiddenLeagues().length > 0) {
      const normalizedKnown = Array.from(
        new Set(knownLeagues.map((l) => normalizeLeagueName(l)).filter(Boolean)),
      );
      const hiddenSet = new Set(this.hiddenLeagues().map((l) => normalizeLeagueName(l)));
      const checked = normalizedKnown.filter((l) => !hiddenSet.has(l));
      this.setAllowedLeaguesState(checked, true);
    }

    this.mirrorLocalStorage(HIDDEN_LEAGUES_KEY, this.hiddenLeagues());
    this.mirrorLocalStorage(ALLOWED_LEAGUES_KEY, this.allowedLeagues());
    this.mirrorRawLocalStorage(RESTRICT_LEAGUES_KEY, this.restrictToAllowedLeagues() ? '1' : '0');
    this.mirrorLocalStorage(HIDDEN_MATCHES_KEY, this.hiddenMatchIds());
    this.mirrorRawLocalStorage(HOME_BANNER_KEY, JSON.stringify(this.homeBanner()));
    this.mirrorRawLocalStorage(MAINTENANCE_KEY, JSON.stringify(this.maintenance()));

    if (this.isLocalEnvironment()) {
      const now = new Date().toISOString();
      this.hasUnsavedChanges.set(false);
      this.lastSavedAt.set(now);
      return { ok: true, updatedAt: now };
    }

    this.isSavingVisibility.set(true);
    try {
      const res = await this.persistVisibilityToCloud(true);
      if (res.ok) {
        this.hasUnsavedChanges.set(false);
        this.lastSavedAt.set(res.updatedAt || new Date().toISOString());
      }
      return res;
    } finally {
      this.isSavingVisibility.set(false);
    }
  }

  private persistVisibilityToCloud(forceCloud = false): Promise<VisibilitySaveResult> {
    if (!forceCloud && !this.cloudEnabled()) {
      return Promise.resolve({ ok: true });
    }

    const payload = {
      hiddenLeagues: [...this.hiddenLeagues()],
      allowedLeagues: [...this.allowedLeagues()],
      restrictToAllowedLeagues: this.restrictToAllowedLeagues(),
      hiddenMatchIds: [...this.hiddenMatchIds()],
      homeBanner: { ...this.homeBanner() },
      maintenance: { ...this.maintenance() },
    };

    const runSave = async (): Promise<VisibilitySaveResult> => {
      try {
        const saved = await firstValueFrom(
          this.http.put<{
            ok: boolean;
            hiddenLeagues?: string[];
            allowedLeagues?: string[];
            restrictToAllowedLeagues?: boolean;
            hiddenMatchIds?: string[];
            homeBanner?: Partial<HomeBannerConfig>;
            maintenance?: Partial<MaintenanceConfig>;
            updatedAt?: string | null;
          }>('/api/settings', payload, { withCredentials: true }),
        );
        this.cloudEnabled.set(true);
        this.lastSyncError.set(null);
        if (saved?.homeBanner) {
          this.homeBanner.set(this.normalizeBanner(saved.homeBanner));
        }
        if (saved?.maintenance) {
          const normalizedMaint = this.normalizeMaintenance(saved.maintenance);
          this.maintenance.set(normalizedMaint);
          this.mirrorRawLocalStorage(MAINTENANCE_KEY, JSON.stringify(normalizedMaint));
        }
        if (saved?.updatedAt) {
          this.lastSavedAt.set(saved.updatedAt);
        }
        return { ok: true, updatedAt: saved?.updatedAt || null };
      } catch (err) {
        console.error('Failed to save visibility settings to Supabase:', err);
        const httpErr = err as { error?: { error?: string }; status?: number; message?: string };
        const message =
          httpErr?.error?.error ||
          (httpErr?.status === 401
            ? 'Admin session expired. Please sign in again to save visibility changes.'
            : httpErr?.status === 503
              ? 'Supabase is not configured in Vercel environment variables.'
              : 'Could not save visibility changes to Supabase.');
        this.lastSyncError.set(message);
        return { ok: false, error: message };
      }
    };

    this.saveQueue = this.saveQueue.then(runSave, runSave);
    return this.saveQueue;
  }

  private normalizeBanner(raw?: Partial<HomeBannerConfig> | null): HomeBannerConfig {
    const clean = (val: unknown, fallback: string, maxLen = 120): string => {
      if (typeof val === 'string') {
        const trimmed = val.trim().slice(0, maxLen);
        return trimmed || fallback;
      }
      return fallback;
    };
    return {
      matchId: typeof raw?.matchId === 'string' ? raw.matchId.trim().slice(0, 120) : '',
      bannerCount: Number(raw?.bannerCount) === 2 ? 2 : 1,
      secondaryMatchId:
        typeof raw?.secondaryMatchId === 'string' ? raw.secondaryMatchId.trim().slice(0, 120) : '',
      headline: clean(raw?.headline, DEFAULT_HOME_BANNER.headline, 80),
      subStrong: clean(raw?.subStrong, DEFAULT_HOME_BANNER.subStrong, 80),
      catchyLine: clean(raw?.catchyLine, DEFAULT_HOME_BANNER.catchyLine, 120),
    };
  }

  private loadHomeBanner(): void {
    try {
      const raw = localStorage.getItem(HOME_BANNER_KEY);
      if (!raw) {
        this.homeBanner.set({ ...DEFAULT_HOME_BANNER });
        return;
      }
      this.homeBanner.set(this.normalizeBanner(JSON.parse(raw) as Partial<HomeBannerConfig>));
    } catch {
      this.homeBanner.set({ ...DEFAULT_HOME_BANNER });
    }
  }

  private normalizeMaintenance(raw?: Partial<MaintenanceConfig> | null): MaintenanceConfig {
    const clean = (val: unknown, fallback: string, maxLen = 120): string => {
      if (typeof val === 'string') {
        const trimmed = val.trim().slice(0, maxLen);
        return trimmed || fallback;
      }
      return fallback;
    };
    return {
      enabled: Boolean(raw?.enabled),
      title: clean(raw?.title, DEFAULT_MAINTENANCE.title, 80),
      message: clean(raw?.message, DEFAULT_MAINTENANCE.message, 260),
      eta: typeof raw?.eta === 'string' ? raw.eta.trim().slice(0, 80) : '',
    };
  }

  private loadMaintenance(): void {
    try {
      const raw = localStorage.getItem(MAINTENANCE_KEY);
      if (!raw) {
        this.maintenance.set({ ...DEFAULT_MAINTENANCE });
        return;
      }
      this.maintenance.set(this.normalizeMaintenance(JSON.parse(raw) as Partial<MaintenanceConfig>));
    } catch {
      this.maintenance.set({ ...DEFAULT_MAINTENANCE });
    }
  }

  private setAllowedLeaguesState(leagues: string[], restrict: boolean): void {
    const normalized = Array.from(
      new Set(leagues.map((l) => normalizeLeagueName(l)).filter(Boolean)),
    );
    this.allowedLeagues.set(normalized);
    this.restrictToAllowedLeagues.set(restrict);
    this.mirrorLocalStorage(ALLOWED_LEAGUES_KEY, normalized);
    this.mirrorRawLocalStorage(RESTRICT_LEAGUES_KEY, restrict ? '1' : '0');
  }

  private loadAllowedLeagues(): void {
    try {
      const restrictRaw = localStorage.getItem(RESTRICT_LEAGUES_KEY);
      this.restrictToAllowedLeagues.set(restrictRaw === '1');
      const raw = localStorage.getItem(ALLOWED_LEAGUES_KEY);
      if (!raw) {
        this.allowedLeagues.set([]);
        return;
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const normalized = parsed
          .filter((item): item is string => typeof item === 'string')
          .map((item) => normalizeLeagueName(item))
          .filter(Boolean);
        this.allowedLeagues.set(Array.from(new Set(normalized)));
      }
    } catch {
      this.allowedLeagues.set([]);
      this.restrictToAllowedLeagues.set(false);
    }
  }

  private mirrorRawLocalStorage(key: string, value: string): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    try {
      localStorage.setItem(key, value);
    } catch (error) {
      console.error(`Failed to persist ${key}:`, error);
    }
  }

  private mirrorLocalStorage(key: string, values: string[]): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    try {
      localStorage.setItem(key, JSON.stringify(values));
    } catch (error) {
      console.error(`Failed to persist ${key}:`, error);
    }
  }

  private loadHiddenLeagues(): void {
    try {
      const raw = localStorage.getItem(HIDDEN_LEAGUES_KEY);
      if (!raw) {
        this.hiddenLeagues.set([]);
        return;
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const normalized = parsed
          .filter((item): item is string => typeof item === 'string')
          .map((item) => normalizeLeagueName(item))
          .filter(Boolean);
        this.hiddenLeagues.set(Array.from(new Set(normalized)));
      }
    } catch {
      this.hiddenLeagues.set([]);
    }
  }

  private saveHiddenLeagues(leagues: string[]): Promise<VisibilitySaveResult> {
    const normalized = Array.from(
      new Set(leagues.map((item) => normalizeLeagueName(item)).filter(Boolean)),
    );
    this.visibilityVersion += 1;
    this.hiddenLeagues.set(normalized);
    this.mirrorLocalStorage(HIDDEN_LEAGUES_KEY, normalized);
    this.hasUnsavedChanges.set(true);
    if (!isPlatformBrowser(this.platformId) || !this.cloudEnabled()) {
      if (this.isLocalEnvironment()) {
        this.hasUnsavedChanges.set(false);
      }
      return Promise.resolve({ ok: true });
    }
    return this.persistVisibilityToCloud().then((res) => {
      if (res.ok) {
        this.hasUnsavedChanges.set(false);
      }
      return res;
    });
  }

  private loadHiddenMatches(): void {
    try {
      const raw = localStorage.getItem(HIDDEN_MATCHES_KEY);
      if (!raw) {
        this.hiddenMatchIds.set([]);
        return;
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const cleaned = parsed
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter(Boolean);
        this.hiddenMatchIds.set(Array.from(new Set(cleaned)));
      }
    } catch {
      this.hiddenMatchIds.set([]);
    }
  }

  private saveHiddenMatches(matchIds: string[]): Promise<VisibilitySaveResult> {
    const cleaned = Array.from(
      new Set(matchIds.map((item) => String(item ?? '').trim()).filter(Boolean)),
    );
    this.visibilityVersion += 1;
    this.hiddenMatchIds.set(cleaned);
    this.mirrorLocalStorage(HIDDEN_MATCHES_KEY, cleaned);
    this.hasUnsavedChanges.set(true);
    if (!isPlatformBrowser(this.platformId) || !this.cloudEnabled()) {
      if (this.isLocalEnvironment()) {
        this.hasUnsavedChanges.set(false);
      }
      return Promise.resolve({ ok: true });
    }
    return this.persistVisibilityToCloud().then((res) => {
      if (res.ok) {
        this.hasUnsavedChanges.set(false);
      }
      return res;
    });
  }

  private async refreshPdfMetadata(): Promise<void> {
    if (this.cloudEnabled()) {
      return;
    }
    try {
      const db = await this.openDb();
      const all = await this.runRequest<StoredPdfRecord[]>(
        db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll(),
      );

      if (this.cloudEnabled()) {
        return;
      }

      const metaMap: Record<string, UploadedPdfMeta> = {};
      for (const rec of all) {
        metaMap[rec.matchId] = {
          matchId: rec.matchId,
          fileName: rec.fileName,
          fileSize: rec.fileSize,
          updatedAt: rec.updatedAt,
        };
      }
      this.uploadedPdfs.set(metaMap);
    } catch (error) {
      console.error('Failed to load PDF metadata:', error);
    } finally {
      this.storageReady.set(true);
    }
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }

    this.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'matchId' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    return this.dbPromise;
  }

  private runRequest<T = unknown>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
}
