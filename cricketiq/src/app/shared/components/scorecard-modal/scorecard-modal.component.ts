import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  PLATFORM_ID,
  SimpleChanges,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { CricketMatch } from '../../../core/models/match.model';
import { InningsScorecard, MatchScorecard } from '../../../core/models/scorecard.model';
import { TeamBadgeComponent } from '../team-badge/team-badge.component';

@Component({
  selector: 'app-scorecard-modal',
  standalone: true,
  imports: [TeamBadgeComponent],
  templateUrl: './scorecard-modal.component.html',
  styleUrl: './scorecard-modal.component.scss',
})
export class ScorecardModalComponent implements AfterViewInit, OnChanges {
  private readonly platformId = inject(PLATFORM_ID);

  @ViewChild('dialogEl') dialogRef?: ElementRef<HTMLDialogElement>;

  @Input() match: CricketMatch | null = null;
  @Input() scorecard: MatchScorecard | null = null;
  @Input() loading = false;
  @Input() error: string | null = null;
  @Input() isDownloadingPdf = false;
  @Input() pdfDownloaded = false;

  @Output() closed = new EventEmitter<void>();
  @Output() downloadPdf = new EventEmitter<CricketMatch>();

  readonly activeInningsIndex = signal(0);
  private pressedOutside = false;

  readonly inningsList = computed<InningsScorecard[]>(() => this.scorecard?.innings ?? []);

  ngAfterViewInit(): void {
    this.syncDialogState();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['match'] && this.match) {
      this.activeInningsIndex.set(0);
    }
    this.syncDialogState();
  }

  get activeInnings(): InningsScorecard | null {
    const list = this.scorecard?.innings ?? [];
    if (list.length === 0) {
      return null;
    }
    const idx = Math.min(this.activeInningsIndex(), list.length - 1);
    return list[idx];
  }

  selectInnings(index: number): void {
    this.activeInningsIndex.set(index);
  }

  barPercent(runs: number | null): number {
    const innings = this.activeInnings;
    if (runs === null || !innings) {
      return 0;
    }
    const maxRuns = Math.max(
      ...innings.sessionOvers.map((m) => m.runs ?? 0),
      1,
    );
    return Math.min(100, Math.round((runs / maxRuns) * 100));
  }

  requestClose(): void {
    const dialog = this.dialogRef?.nativeElement;
    if (dialog?.open) {
      dialog.close();
    }
  }

  onDialogClose(): void {
    const dialog = this.dialogRef?.nativeElement;
    if (dialog) {
      dialog.returnValue = '';
    }
    this.closed.emit();
  }

  // Fallback light-dismiss for browsers without <dialog closedby="any"> (e.g., Safari)
  onPointerDown(event: PointerEvent): void {
    if (!isPlatformBrowser(this.platformId)) return;
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const dialog = this.dialogRef?.nativeElement;
    if (!dialog) return;
    this.pressedOutside = this.isOutsideDialog(event, dialog);
  }

  onPointerUp(event: PointerEvent): void {
    if (!isPlatformBrowser(this.platformId)) return;
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const dialog = this.dialogRef?.nativeElement;
    if (!dialog) return;
    if (this.pressedOutside && this.isOutsideDialog(event, dialog)) {
      dialog.close();
    }
    this.pressedOutside = false;
  }

  triggerPdf(): void {
    if (this.match) {
      this.downloadPdf.emit(this.match);
    }
  }

  private isOutsideDialog(event: PointerEvent, dialog: HTMLDialogElement): boolean {
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  private syncDialogState(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }
    const dialog = this.dialogRef?.nativeElement;
    if (!dialog) {
      return;
    }

    if (this.match && !dialog.open) {
      dialog.showModal();
    } else if (!this.match && dialog.open) {
      dialog.close();
    }
  }
}
