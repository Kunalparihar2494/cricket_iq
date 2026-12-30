import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute, RouterLink, RouterLinkActive } from '@angular/router';
import { HeaderComponent } from '../../layout/header/header.component';

export type PolicyKey = 'terms' | 'refund' | 'privacy' | 'delivery' | 'contact';

interface PolicyTab {
  key: PolicyKey;
  label: string;
  route: string;
}

@Component({
  selector: 'app-compliance-page',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, HeaderComponent],
  templateUrl: './compliance-page.component.html',
  styleUrl: './compliance-page.component.scss',
})
export class CompliancePageComponent {
  private readonly route = inject(ActivatedRoute);

  readonly supportEmail = 'support@cricverse365.com';
  readonly websiteDomain = 'www.cricverse365.com';
  readonly brandName = 'CricketIQ (Cricverse365)';
  readonly lastUpdated = '30 December 2026';

  readonly policyKey = computed<PolicyKey>(() => {
    const key = this.route.snapshot.data['policy'] as PolicyKey | undefined;
    return key ?? 'terms';
  });

  readonly tabs: PolicyTab[] = [
    { key: 'terms', label: 'Terms & Conditions', route: '/terms' },
    { key: 'refund', label: 'No-Refund Policy', route: '/refund-policy' },
    { key: 'privacy', label: 'Privacy Policy', route: '/privacy-policy' },
    { key: 'delivery', label: 'Digital Delivery', route: '/delivery-policy' },
    { key: 'contact', label: 'Contact Us', route: '/contact' },
  ];
}
