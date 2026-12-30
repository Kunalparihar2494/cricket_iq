import { isPlatformBrowser } from '@angular/common';
import { Component, computed, inject, OnInit, PLATFORM_ID, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { AdminContentService } from './core/services/admin-content.service';

const EXEMPT_PATH_PREFIXES = [
  '/admin',
  '/terms',
  '/refund-policy',
  '/privacy-policy',
  '/delivery-policy',
  '/contact',
];

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnInit {
  private readonly adminContent = inject(AdminContentService);
  private readonly router = inject(Router);
  private readonly platformId = inject(PLATFORM_ID);

  title = 'cricketiq';

  readonly currentUrl = signal<string>('/');
  readonly checkingStatus = signal(false);
  readonly maintenance = this.adminContent.maintenance;

  readonly showMaintenancePage = computed(() => {
    if (!this.maintenance().enabled) {
      return false;
    }
    const url = this.currentUrl();
    const path = url.split('?')[0].split('#')[0] || '/';
    if (EXEMPT_PATH_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
      return false;
    }
    // Always let buyers returning from Cashfree complete their PDF download
    if (url.includes('cf_order_id=')) {
      return false;
    }
    return true;
  });

  ngOnInit(): void {
    this.currentUrl.set(this.router.url || '/');
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        this.currentUrl.set(event.urlAfterRedirects || event.url || '/');
      });

    if (isPlatformBrowser(this.platformId)) {
      void this.adminContent.syncFromServer();
    }
  }

  async recheckStatus(): Promise<void> {
    if (this.checkingStatus()) {
      return;
    }
    this.checkingStatus.set(true);
    try {
      await this.adminContent.syncFromServer(true);
    } finally {
      this.checkingStatus.set(false);
    }
  }
}
