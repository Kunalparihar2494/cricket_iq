import { isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable, isDevMode, PLATFORM_ID, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface UploadedPdfMeta {
  matchId: string;
  fileName: string;
  fileSize: number;
  updatedAt: string;
}

interface StoredPdfRecord extends UploadedPdfMeta {
  data: ArrayBuffer;
}

interface SettingsResponse {
  configured: boolean;
  hiddenLeagues: string[];
  hiddenMatchIds: string[];
  customPdfs: Record<string, UploadedPdfMeta>;
}

const DB_NAME = 'cricketiq_admin_pdfs';
const DB_VERSION = 1;
const STORE_NAME = 'pdfs';
const HIDDEN_LEAGUES_KEY = 'ciq_hidden_leagues';
const HIDDEN_MATCHES_KEY = 'ciq_hidden_matches';
const MAX_PDF_BYTES = 15 * 1024 * 1024; // 15 MB

@Injectable({
  providedIn: 'root',
})
export class AdminContentService {
  private readonly http = inject(HttpClient);
  private readonly platformId = inject(PLATFORM_ID);

  readonly hiddenLeagues = signal<string[]>([]);
  readonly hiddenMatchIds = signal<string[]>([]);
  readonly uploadedPdfs = signal<Record<string, UploadedPdfMeta>>({});
  readonly storageReady = signal(false);
  readonly cloudEnabled = signal(false);

  private dbPromise: Promise<IDBDatabase> | null = null;
  private syncPromise: Promise<void> | null = null;

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      this.loadHiddenLeagues();
      this.loadHiddenMatches();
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

    this.syncPromise = (async () => {
      try {
        const res = await firstValueFrom(this.http.get<SettingsResponse>('/api/settings'));
        if (res?.configured) {
          this.cloudEnabled.set(true);
          this.hiddenLeagues.set(Array.isArray(res.hiddenLeagues) ? res.hiddenLeagues : []);
          this.hiddenMatchIds.set(Array.isArray(res.hiddenMatchIds) ? res.hiddenMatchIds : []);
          this.uploadedPdfs.set(res.customPdfs && typeof res.customPdfs === 'object' ? res.customPdfs : {});
        } else {
          this.cloudEnabled.set(false);
        }
      } catch (error) {
        console.error('Failed to sync settings from Supabase:', error);
        this.cloudEnabled.set(false);
      } finally {
        this.storageReady.set(true);
        this.syncPromise = null;
      }
    })();

    return this.syncPromise;
  }

  isLeagueVisible(league: string): boolean {
    return !this.hiddenLeagues().includes(league);
  }

  isMatchVisible(matchId: string): boolean {
    return !this.hiddenMatchIds().includes(matchId);
  }

  setMatchVisibility(matchId: string, visible: boolean): void {
    const current = new Set(this.hiddenMatchIds());
    if (visible) {
      current.delete(matchId);
    } else {
      current.add(matchId);
    }
    this.saveHiddenMatches(Array.from(current));
  }

  setMatchesVisibility(matchIds: string[], visible: boolean): void {
    const current = new Set(this.hiddenMatchIds());
    for (const id of matchIds) {
      if (visible) {
        current.delete(id);
      } else {
        current.add(id);
      }
    }
    this.saveHiddenMatches(Array.from(current));
  }

  setLeagueVisibility(league: string, visible: boolean): void {
    const current = new Set(this.hiddenLeagues());
    if (visible) {
      current.delete(league);
    } else {
      current.add(league);
    }
    this.saveHiddenLeagues(Array.from(current));
  }

  showAllLeagues(): void {
    this.saveHiddenLeagues([]);
  }

  hideAllLeagues(leagues: string[]): void {
    this.saveHiddenLeagues(Array.from(new Set(leagues)));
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

    if (this.cloudEnabled()) {
      try {
        const url = isAdmin ? '/api/pdf-admin' : '/api/pdf-download';
        let params = new HttpParams().set('matchId', matchId);
        if (isAdmin) {
          params = params.set('action', 'download');
        } else if (orderId) {
          params = params.set('order_id', orderId);
        }

        const res = await firstValueFrom(
          this.http.get<{ hasCustomPdf?: boolean; url?: string; fileName?: string }>(url, {
            params,
            withCredentials: isAdmin,
          }),
        );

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
      } catch (error) {
        console.error('Failed to fetch signed PDF URL:', error);
        return false;
      }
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

  private persistVisibilityToCloud(): void {
    if (!this.cloudEnabled()) {
      return;
    }
    firstValueFrom(
      this.http.put(
        '/api/settings',
        {
          hiddenLeagues: this.hiddenLeagues(),
          hiddenMatchIds: this.hiddenMatchIds(),
        },
        { withCredentials: true },
      ),
    ).catch((err) => {
      console.error('Failed to save visibility settings to Supabase:', err);
    });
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
        this.hiddenLeagues.set(parsed.filter((item): item is string => typeof item === 'string'));
      }
    } catch {
      this.hiddenLeagues.set([]);
    }
  }

  private saveHiddenLeagues(leagues: string[]): void {
    this.hiddenLeagues.set(leagues);
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    if (this.cloudEnabled()) {
      this.persistVisibilityToCloud();
      return;
    }
    try {
      localStorage.setItem(HIDDEN_LEAGUES_KEY, JSON.stringify(leagues));
    } catch (error) {
      console.error('Failed to persist hidden leagues:', error);
    }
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
        this.hiddenMatchIds.set(parsed.filter((item): item is string => typeof item === 'string'));
      }
    } catch {
      this.hiddenMatchIds.set([]);
    }
  }

  private saveHiddenMatches(matchIds: string[]): void {
    this.hiddenMatchIds.set(matchIds);
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    if (this.cloudEnabled()) {
      this.persistVisibilityToCloud();
      return;
    }
    try {
      localStorage.setItem(HIDDEN_MATCHES_KEY, JSON.stringify(matchIds));
    } catch (error) {
      console.error('Failed to persist hidden matches:', error);
    }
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
