import { Component, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [RouterLink, RouterLinkActive],
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
})
export class HeaderComponent {
  readonly mobileMenuOpen = signal(false);
  readonly showLoginNotice = signal(false);

  toggleMobileMenu(): void {
    this.mobileMenuOpen.update((open) => !open);
  }

  closeMobileMenu(): void {
    this.mobileMenuOpen.set(false);
  }

  openLoginNotice(): void {
    this.showLoginNotice.set(true);
    this.mobileMenuOpen.set(false);
  }

  closeLoginNotice(): void {
    this.showLoginNotice.set(false);
  }
}
