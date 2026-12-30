import { isPlatformBrowser } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import {
  inject,
  Injectable,
  isDevMode,
  PLATFORM_ID,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface AdminUser {
  username: string;
  role: 'admin';
  mode: 'live' | 'local';
}

interface AuthResponse {
  authenticated: boolean;
  user?: { username: string; role: 'admin' } | null;
  error?: string;
}

const LOCAL_SESSION_KEY = 'ciq_local_admin_session';

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly platformId = inject(PLATFORM_ID);

  readonly user = signal<AdminUser | null>(null);
  readonly checked = signal(false);

  get isAuthenticated(): boolean {
    return this.user() !== null;
  }

  isLocalEnvironment(): boolean {
    if (!isPlatformBrowser(this.platformId)) {
      return false;
    }
    if (isDevMode()) {
      return true;
    }
    const hostname = window.location.hostname;
    return hostname === 'localhost' || hostname === '127.0.0.1';
  }

  async checkSession(): Promise<boolean> {
    if (!isPlatformBrowser(this.platformId)) {
      return false;
    }

    if (this.isLocalEnvironment()) {
      const stored = sessionStorage.getItem(LOCAL_SESSION_KEY);
      if (stored) {
        this.user.set({ username: stored, role: 'admin', mode: 'local' });
        this.checked.set(true);
        return true;
      }
      this.user.set(null);
      this.checked.set(true);
      return false;
    }

    try {
      const response = await firstValueFrom(
        this.http.get<AuthResponse>('/api/admin-auth?action=session', {
          withCredentials: true,
        }),
      );
      if (response.authenticated && response.user) {
        this.user.set({
          username: response.user.username,
          role: 'admin',
          mode: 'live',
        });
        this.checked.set(true);
        return true;
      }
    } catch {
      // Unauthenticated when session endpoint cannot be verified
    }

    this.user.set(null);
    this.checked.set(true);
    return false;
  }

  async login(
    username: string,
    password: string,
  ): Promise<{ ok: boolean; error?: string }> {
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      return { ok: false, error: 'Please enter both username and password.' };
    }

    // Localhost convenience mode only — NEVER active in production builds
    if (this.isLocalEnvironment()) {
      if (cleanUser === 'admin' && password === 'CricketIQ@2026') {
        sessionStorage.setItem(LOCAL_SESSION_KEY, cleanUser);
        this.user.set({ username: cleanUser, role: 'admin', mode: 'local' });
        this.checked.set(true);
        return { ok: true };
      }
      return { ok: false, error: 'Invalid credentials for local dev mode.' };
    }

    try {
      const response = await firstValueFrom(
        this.http.post<AuthResponse>(
          '/api/admin-auth?action=login',
          { username: cleanUser, password },
          { withCredentials: true },
        ),
      );
      if (response.authenticated && response.user) {
        this.user.set({
          username: response.user.username,
          role: 'admin',
          mode: 'live',
        });
        this.checked.set(true);
        return { ok: true };
      }
      return {
        ok: false,
        error: response.error || 'Invalid admin username or password.',
      };
    } catch (err: unknown) {
      const httpErr = err as { error?: { error?: string } };
      return {
        ok: false,
        error: httpErr?.error?.error || 'Invalid admin username or password.',
      };
    }
  }

  async logout(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    if (this.isLocalEnvironment()) {
      sessionStorage.removeItem(LOCAL_SESSION_KEY);
      this.user.set(null);
      return;
    }

    try {
      await firstValueFrom(
        this.http.post(
          '/api/admin-auth?action=logout',
          {},
          { withCredentials: true },
        ),
      );
    } finally {
      this.user.set(null);
    }
  }
}
