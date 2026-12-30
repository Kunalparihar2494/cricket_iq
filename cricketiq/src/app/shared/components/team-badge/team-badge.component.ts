import { Component, Input, signal } from '@angular/core';
import { TeamBadgeKind } from '../../../core/models/match.model';
import { getTeamBadgeStyle, shouldUseTeamTextBadge } from '../../utils/team-badge.util';

@Component({
  selector: 'app-team-badge',
  standalone: true,
  template: `
    <span class="badge-wrap" aria-hidden="true">
      @if (showImage) {
        <img
          [src]="logoUrl"
          alt=""
          class="badge-img"
          loading="lazy"
          (error)="logoFailed.set(true)"
        />
      } @else {
        @switch (kind) {
          @case ('flag-sl') {
            <svg viewBox="0 0 28 20" class="badge-flag">
              <rect width="28" height="20" rx="2" fill="#f5b301" />
              <rect x="2" y="2" width="4" height="16" fill="#00534e" />
              <rect x="6" y="2" width="4" height="16" fill="#eb7400" />
              <rect x="11.5" y="2" width="14.5" height="16" fill="#8d153a" />
              <circle cx="18.7" cy="10" r="3.8" fill="#f5b301" />
            </svg>
          }
          @case ('flag-nz') {
            <svg viewBox="0 0 28 20" class="badge-flag">
              <rect width="28" height="20" rx="2" fill="#00247d" />
              <path d="M0 0h12v9H0z" fill="#012169" />
              <path d="M0 4.5h12M6 0v9" stroke="#ffffff" stroke-width="2.4" />
              <path d="M0 4.5h12M6 0v9" stroke="#cc142b" stroke-width="1.3" />
              <circle cx="21" cy="5.5" r="1.2" fill="#cc142b" stroke="#fff" stroke-width="0.5" />
              <circle cx="24" cy="9.5" r="1.1" fill="#cc142b" stroke="#fff" stroke-width="0.5" />
              <circle cx="18" cy="10" r="1.1" fill="#cc142b" stroke="#fff" stroke-width="0.5" />
              <circle cx="21" cy="15" r="1.3" fill="#cc142b" stroke="#fff" stroke-width="0.5" />
            </svg>
          }
          @case ('flag-bd') {
            <svg viewBox="0 0 28 20" class="badge-flag">
              <rect width="28" height="20" rx="2" fill="#006a4e" />
              <circle cx="12.5" cy="10" r="5" fill="#f42a41" />
            </svg>
          }
          @case ('flag-in') {
            <svg viewBox="0 0 28 20" class="badge-flag">
              <rect width="28" height="20" rx="2" fill="#ffffff" />
              <rect width="28" height="6.7" rx="1" fill="#ff9933" />
              <rect y="13.3" width="28" height="6.7" rx="1" fill="#138808" />
              <circle cx="14" cy="10" r="2.2" fill="none" stroke="#000080" stroke-width="0.9" />
            </svg>
          }
          @case ('flag-au') {
            <svg viewBox="0 0 28 20" class="badge-flag">
              <rect width="28" height="20" rx="2" fill="#00008b" />
              <path d="M0 4.5h12M6 0v9" stroke="#ffffff" stroke-width="2.4" />
              <path d="M0 4.5h12M6 0v9" stroke="#ff0000" stroke-width="1.2" />
              <circle cx="6.5" cy="14.5" r="1.9" fill="#ffffff" />
              <circle cx="21" cy="6" r="1" fill="#ffffff" />
              <circle cx="23.5" cy="10" r="1" fill="#ffffff" />
              <circle cx="19" cy="11" r="1" fill="#ffffff" />
              <circle cx="21" cy="15" r="1.1" fill="#ffffff" />
            </svg>
          }
          @case ('flag-np') {
            <svg viewBox="0 0 24 24" class="badge-crest">
              <polygon points="12,2 14.8,8.4 21.6,9 16.5,13.6 18,20.4 12,16.8 6,20.4 7.5,13.6 2.4,9 9.2,8.4" fill="#dc143c" stroke="#1e40af" stroke-width="1.2" />
              <circle cx="12" cy="12" r="2.8" fill="#ffffff" />
            </svg>
          }
          @default {
            <span
              class="badge-circle"
              [style.backgroundColor]="badgeStyle.bg"
              [style.color]="badgeStyle.text"
            >
              {{ initials }}
            </span>
          }
        }
      }
    </span>
  `,
  styles: `
    :host {
      display: inline-flex;
      flex: 0 0 auto;
    }

    .badge-wrap {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 32px;
      height: 32px;
    }

    .badge-img {
      width: 32px;
      height: 32px;
      object-fit: cover;
      border-radius: 50%;
      border: 1.5px solid rgb(255 255 255 / 0.22);
      box-shadow: 0 2px 6px rgb(0 0 0 / 0.28);
    }

    .badge-circle {
      width: 32px;
      height: 32px;
      border-radius: 50%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 0.64rem;
      font-weight: 800;
      letter-spacing: 0.03em;
      text-transform: uppercase;
      line-height: 1;
      border: 1.5px solid rgb(255 255 255 / 0.24);
      box-shadow: 0 2px 8px rgb(0 0 0 / 0.28);
    }

    .badge-flag {
      width: 28px;
      height: 20px;
      border-radius: 3px;
      box-shadow: 0 0 0 1px rgb(255 255 255 / 0.14);
    }

    .badge-crest {
      width: 28px;
      height: 28px;
    }
  `,
})
export class TeamBadgeComponent {
  @Input({ required: true }) kind: TeamBadgeKind = 'generic';
  @Input({ required: true }) shortName = '';
  @Input() accentColor = '#64748b';
  @Input() logoUrl?: string | null;
  @Input() league?: string | null;

  readonly logoFailed = signal(false);

  get showImage(): boolean {
    return !this.logoFailed() && !shouldUseTeamTextBadge(this.logoUrl, this.league);
  }

  get initials(): string {
    return (this.shortName || 'TBC').slice(0, 3).toUpperCase();
  }

  get badgeStyle() {
    return getTeamBadgeStyle(this.shortName);
  }
}
