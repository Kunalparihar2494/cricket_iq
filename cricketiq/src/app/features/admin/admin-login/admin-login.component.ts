import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { HeaderComponent } from '../../../layout/header/header.component';

@Component({
  selector: 'app-admin-login',
  standalone: true,
  imports: [FormsModule, RouterLink, HeaderComponent],
  templateUrl: './admin-login.component.html',
  styleUrl: './admin-login.component.scss',
})
export class AdminLoginComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly username = signal('');
  readonly password = signal('');
  readonly showPassword = signal(false);
  readonly submitting = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly isLocal = this.auth.isLocalEnvironment();

  async ngOnInit(): Promise<void> {
    if (await this.auth.checkSession()) {
      await this.router.navigateByUrl('/admin');
    }
  }

  togglePasswordVisibility(): void {
    this.showPassword.update((v) => !v);
  }

  async onSubmit(): Promise<void> {
    if (this.submitting()) {
      return;
    }

    this.errorMessage.set(null);
    this.submitting.set(true);

    try {
      const result = await this.auth.login(this.username(), this.password());
      if (result.ok) {
        await this.router.navigateByUrl('/admin');
      } else {
        this.errorMessage.set(result.error || 'Invalid admin username or password.');
      }
    } finally {
      this.submitting.set(false);
    }
  }
}
