import { isPlatformBrowser } from '@angular/common';
import {
  Component,
  ElementRef,
  effect,
  inject,
  input,
  output,
  PLATFORM_ID,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CricketMatch } from '../../../core/models/match.model';
import { CashfreePaymentService } from '../../../core/services/cashfree-payment.service';
import { ReportAnalyticsService } from '../../../core/services/report-analytics.service';

@Component({
  selector: 'app-payment-modal',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './payment-modal.component.html',
  styleUrl: './payment-modal.component.scss',
})
export class PaymentModalComponent {
  private readonly cashfree = inject(CashfreePaymentService);
  private readonly analytics = inject(ReportAnalyticsService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly match = input<CricketMatch | null>(null);
  readonly returnPath = input<'/' | '/reports'>('/reports');
  readonly closed = output<void>();
  readonly paymentSuccess = output<CricketMatch>();

  readonly dialogRef = viewChild<ElementRef<HTMLDialogElement>>('paymentDialog');

  readonly priceInr = this.cashfree.reportPriceInr;
  readonly isLocalMode = this.cashfree.isLocalEnvironment();

  readonly customerName = signal('');
  readonly customerPhone = signal('');
  readonly customerEmail = signal('');

  readonly phoneTouched = signal(false);
  readonly emailTouched = signal(false);
  readonly submitAttempted = signal(false);

  readonly stage = signal<'form' | 'creating' | 'checkout' | 'verifying' | 'pending'>('form');
  readonly errorMessage = signal<string | null>(null);
  readonly liveAnnouncement = signal('');
  readonly pendingOrderId = signal<string | null>(null);

  private pressedOutside = false;
  private suppressCloseEmit = false;

  constructor() {
    effect(() => {
      const currentMatch = this.match();
      const dialog = this.dialogRef()?.nativeElement;
      if (!dialog || !isPlatformBrowser(this.platformId)) {
        return;
      }

      if (currentMatch) {
        this.resetStateForMatch();
        if (!dialog.open) {
          dialog.showModal();
        }
      } else if (dialog.open) {
        this.suppressCloseEmit = false;
        dialog.close();
      }
    });
  }

  private resetStateForMatch(): void {
    const saved = this.cashfree.readCustomerInfo();
    this.customerName.set(saved.name);
    this.customerPhone.set(saved.phone);
    this.customerEmail.set(saved.email);
    this.phoneTouched.set(false);
    this.emailTouched.set(false);
    this.submitAttempted.set(false);
    this.stage.set('form');
    this.errorMessage.set(null);
    this.liveAnnouncement.set('');
    this.pendingOrderId.set(null);
  }

  private temporarilyHideDialog(): void {
    const dialog = this.dialogRef()?.nativeElement;
    if (dialog?.open) {
      this.suppressCloseEmit = true;
      dialog.close();
    }
  }

  private restoreDialog(): void {
    const dialog = this.dialogRef()?.nativeElement;
    if (dialog && this.match() && !dialog.open) {
      dialog.showModal();
    }
  }

  get normalizedPhone(): string {
    const digits = this.customerPhone().replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) {
      return digits.slice(2);
    }
    if (digits.length === 11 && digits.startsWith('0')) {
      return digits.slice(1);
    }
    return digits;
  }

  get phoneValid(): boolean {
    return /^[6-9]\d{9}$/.test(this.normalizedPhone);
  }

  get emailValid(): boolean {
    const trimmed = this.customerEmail().trim();
    if (!trimmed) {
      return true;
    }
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
  }

  get showPhoneError(): boolean {
    return (this.phoneTouched() || this.submitAttempted()) && !this.phoneValid;
  }

  get showEmailError(): boolean {
    return (this.emailTouched() || this.submitAttempted()) && !this.emailValid;
  }

  get isBusy(): boolean {
    const current = this.stage();
    return current === 'creating' || current === 'checkout' || current === 'verifying';
  }

  onPhoneBlur(): void {
    this.phoneTouched.set(true);
    if (!this.phoneValid) {
      this.announce('Mobile number: Enter a valid 10-digit Indian mobile number.');
    }
  }

  onEmailBlur(): void {
    this.emailTouched.set(true);
    if (!this.emailValid) {
      this.announce('Email address: Enter a valid email address.');
    }
  }

  onDialogClose(): void {
    const dialog = this.dialogRef()?.nativeElement;
    if (dialog) {
      dialog.returnValue = '';
    }
    if (this.suppressCloseEmit) {
      this.suppressCloseEmit = false;
      return;
    }
    this.closed.emit();
  }

  onCancel(event: Event): void {
    if (this.isBusy) {
      event.preventDefault();
    }
  }

  onPointerDown(event: PointerEvent): void {
    const dialog = this.dialogRef()?.nativeElement;
    if (!dialog || 'closedBy' in dialog || this.isBusy) {
      this.pressedOutside = false;
      return;
    }
    this.pressedOutside = this.isPointerOutside(event, dialog);
  }

  onPointerUp(event: PointerEvent): void {
    const dialog = this.dialogRef()?.nativeElement;
    if (!dialog || 'closedBy' in dialog || this.isBusy) {
      return;
    }
    if (this.pressedOutside && this.isPointerOutside(event, dialog)) {
      dialog.close();
    }
    this.pressedOutside = false;
  }

  private isPointerOutside(event: PointerEvent, dialog: HTMLDialogElement): boolean {
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  closeModal(): void {
    if (this.isBusy) {
      return;
    }
    const dialog = this.dialogRef()?.nativeElement;
    if (dialog?.open) {
      dialog.close();
    } else {
      this.closed.emit();
    }
  }

  async submitPayment(): Promise<void> {
    const currentMatch = this.match();
    if (!currentMatch || this.isBusy) {
      return;
    }

    this.submitAttempted.set(true);
    this.errorMessage.set(null);

    if (!this.phoneValid || !this.emailValid) {
      this.announce('Please fix the highlighted details before paying.');
      return;
    }

    const cleanPhone = this.normalizedPhone;
    const cleanEmail = this.customerEmail().trim();
    const cleanName = this.customerName().trim();

    this.cashfree.saveCustomerInfo({
      name: cleanName,
      phone: cleanPhone,
      email: cleanEmail,
    });

    if (this.isLocalMode) {
      this.completeLocalDemoPayment(currentMatch);
      return;
    }

    this.stage.set('creating');

    try {
      const order = await this.cashfree.createOrder({
        matchId: currentMatch.id,
        matchTitle: `${currentMatch.homeTeam.name} vs ${currentMatch.awayTeam.name}`,
        league: currentMatch.league,
        format: currentMatch.format,
        customerPhone: cleanPhone,
        customerEmail: cleanEmail || undefined,
        customerName: cleanName || undefined,
        returnPath: this.returnPath(),
      });

      this.pendingOrderId.set(order.orderId);
      this.stage.set('checkout');

      // Native <dialog>.showModal() sits in the browser top layer above Cashfree's iframe
      // and marks the background inert. Close it temporarily while Cashfree checkout is open.
      this.temporarilyHideDialog();

      const result = await this.cashfree.openCheckout(order.paymentSessionId, order.mode);

      if (result.redirect) {
        // Cashfree is redirecting the page for UPI/NetBanking; return_url handler will verify.
        return;
      }

      this.restoreDialog();

      if (result.error) {
        this.stage.set('pending');
        this.errorMessage.set(
          result.error.message ||
            'Checkout closed before completion. If money was deducted, click "Check Payment Status".',
        );
        return;
      }

      await this.verifyOrderAndUnlock(order.orderId, currentMatch);
    } catch (err) {
      this.restoreDialog();
      this.stage.set('form');
      this.errorMessage.set(this.extractErrorMessage(err));
    }
  }

  async recheckPaymentStatus(): Promise<void> {
    const orderId = this.pendingOrderId();
    const currentMatch = this.match();
    if (!orderId || !currentMatch || this.isBusy) {
      return;
    }
    await this.verifyOrderAndUnlock(orderId, currentMatch);
  }

  private async verifyOrderAndUnlock(orderId: string, currentMatch: CricketMatch): Promise<void> {
    this.stage.set('verifying');
    this.errorMessage.set(null);

    try {
      const verification = await this.cashfree.verifyOrder(orderId);
      if (verification.paid) {
        this.cashfree.markMatchPaid(currentMatch.id, orderId);
        this.analytics.recordPaidOrder(currentMatch, verification.amount ?? this.priceInr, orderId);
        this.stage.set('form');
        this.pendingOrderId.set(null);
        const dialog = this.dialogRef()?.nativeElement;
        if (dialog?.open) {
          dialog.close();
        }
        this.paymentSuccess.emit(currentMatch);
        return;
      }

      this.stage.set('pending');
      this.errorMessage.set(
        `Payment status is ${verification.orderStatus}. If you completed the payment, wait a few seconds and click "Check Payment Status".`,
      );
    } catch (err) {
      this.stage.set('pending');
      this.errorMessage.set(this.extractErrorMessage(err));
    }
  }

  private completeLocalDemoPayment(currentMatch: CricketMatch): void {
    this.stage.set('verifying');
    setTimeout(() => {
      this.cashfree.markMatchPaid(currentMatch.id);
      this.analytics.recordPaidOrder(
        currentMatch,
        this.priceInr,
        `local_${currentMatch.id}_${Date.now()}`,
      );
      this.stage.set('form');
      const dialog = this.dialogRef()?.nativeElement;
      if (dialog?.open) {
        dialog.close();
      }
      this.paymentSuccess.emit(currentMatch);
    }, 450);
  }

  private extractErrorMessage(err: unknown): string {
    if (err && typeof err === 'object') {
      const httpErr = err as { error?: { error?: string }; message?: string };
      if (httpErr.error && typeof httpErr.error.error === 'string') {
        return httpErr.error.error;
      }
      if (typeof httpErr.message === 'string' && httpErr.message.trim()) {
        return httpErr.message;
      }
    }
    return 'Something went wrong while processing payment. Please try again.';
  }

  private announce(message: string): void {
    this.liveAnnouncement.set('');
    setTimeout(() => this.liveAnnouncement.set(message), 150);
  }
}
