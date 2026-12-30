import { isPlatformBrowser } from '@angular/common';
import { Component, inject, PLATFORM_ID, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [RouterLink, RouterLinkActive],
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
})
export class HeaderComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly platformId = inject(PLATFORM_ID);

  readonly mobileMenuOpen = signal(false);
  readonly adminUser = this.auth.user;

  toggleMobileMenu(): void {
    this.mobileMenuOpen.update((open) => !open);
  }

  closeMobileMenu(): void {
    this.mobileMenuOpen.set(false);
  }

  scrollToSection(sectionId: string, event: Event): void {
    event.preventDefault();
    this.closeMobileMenu();

    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    const scroll = () => {
      document.getElementById(sectionId)?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    };

    const currentPath = this.router.url.split('?')[0].split('#')[0];
    if (currentPath === '/') {
      scroll();
      return;
    }

    void this.router.navigate(['/']).then(() => {
      setTimeout(scroll, 80);
    });
  }
}
