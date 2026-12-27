import { Injectable, Inject, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { CricketMatch } from '../models/match.model';

@Injectable({
  providedIn: 'root',
})
export class PdfExportService {
  constructor(@Inject(PLATFORM_ID) private readonly platformId: object) {}

  async downloadMatchPdf(match: CricketMatch): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const margin = 16;
    const contentWidth = pageWidth - margin * 2;

    // ── Header banner ─────────────────────────────────────────────────────
    doc.setFillColor(18, 22, 30);
    doc.rect(0, 0, pageWidth, 42, 'F');

    doc.setTextColor(34, 197, 94);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('CRICKETIQ  ·  MATCH SUMMARY REPORT', margin, 14);

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.text(`${match.homeTeam.name} vs ${match.awayTeam.name}`, margin, 25);

    doc.setTextColor(156, 163, 175);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    const metaLine = [match.league, match.matchNumber].filter(Boolean).join('  •  ');
    doc.text(metaLine, margin, 34);

    // Format badge on top right
    doc.setFillColor(34, 42, 56);
    doc.roundedRect(pageWidth - margin - 22, 10, 22, 8, 2, 2, 'F');
    doc.setTextColor(226, 232, 240);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(match.format, pageWidth - margin - 11, 15.5, { align: 'center' });

    // ── Scoreboard Card ───────────────────────────────────────────────────
    let y = 52;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(margin, y, contentWidth, 42, 3, 3, 'FD');

    // Status pill inside scoreboard
    if (match.isLive) {
      doc.setFillColor(254, 226, 226);
      doc.roundedRect(margin + 6, y + 6, 30, 6.5, 2, 2, 'F');
      doc.setTextColor(185, 28, 28);
    } else {
      doc.setFillColor(226, 232, 240);
      doc.roundedRect(margin + 6, y + 6, 30, 6.5, 2, 2, 'F');
      doc.setTextColor(71, 85, 105);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(match.status.toUpperCase(), margin + 21, y + 10.5, { align: 'center' });

    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(match.displayStartTime, pageWidth - margin - 6, y + 10.5, { align: 'right' });

    // Home team row
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(match.homeTeam.name, margin + 6, y + 22);
    doc.setTextColor(21, 128, 61);
    doc.text(match.homeTeam.score || 'Yet to bat', pageWidth - margin - 6, y + 22, { align: 'right' });

    // Away team row
    doc.setTextColor(15, 23, 42);
    doc.text(match.awayTeam.name, margin + 6, y + 30.5);
    doc.setTextColor(21, 128, 61);
    doc.text(match.awayTeam.score || 'Yet to bat', pageWidth - margin - 6, y + 30.5, { align: 'right' });

    // Status note
    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9.5);
    doc.text(match.note, margin + 6, y + 38);

    // ── Match Information Section ─────────────────────────────────────────
    y += 52;
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Match Information', margin, y);
    y += 3;
    doc.setDrawColor(203, 213, 225);
    doc.line(margin, y, pageWidth - margin, y);
    y += 7;

    const infoRows: Array<[string, string]> = [
      ['League / Series', match.league],
      ['Format', match.format],
      ['Date', match.date],
      ['Venue', match.venue],
      ['Toss', match.toss],
      ['Status', match.status],
    ];

    doc.setFontSize(9.5);
    for (const [label, value] of infoRows) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(71, 85, 105);
      doc.text(label, margin, y);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(15, 23, 42);
      doc.text(value, margin + 40, y);
      y += 6.5;
    }

    // ── Key Performers ────────────────────────────────────────────────────
    if (match.topPerformers && match.topPerformers.length > 0) {
      y += 5;
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text('Key Performers', margin, y);
      y += 3;
      doc.line(margin, y, pageWidth - margin, y);
      y += 7;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(30, 41, 59);
      for (const performer of match.topPerformers) {
        doc.setFillColor(34, 197, 94);
        doc.circle(margin + 2, y - 1.2, 1, 'F');
        doc.text(performer, margin + 6, y);
        y += 6;
      }
    }

    // ── Batting Summary Table ─────────────────────────────────────────────
    if (match.battingSummary && match.battingSummary.length > 0) {
      y += 6;
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text('Batting Highlights', margin, y);
      y += 3;

      doc.setFillColor(241, 245, 249);
      doc.rect(margin, y, contentWidth, 7, 'F');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.text('BATTER', margin + 2, y + 4.8);
      doc.text('TEAM', margin + 62, y + 4.8);
      doc.text('R', margin + 96, y + 4.8, { align: 'right' });
      doc.text('B', margin + 114, y + 4.8, { align: 'right' });
      doc.text('4s', margin + 132, y + 4.8, { align: 'right' });
      doc.text('6s', margin + 150, y + 4.8, { align: 'right' });
      doc.text('SR', pageWidth - margin - 2, y + 4.8, { align: 'right' });
      y += 11;

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(15, 23, 42);
      for (const row of match.battingSummary) {
        doc.text(row.player, margin + 2, y);
        doc.text(row.team, margin + 62, y);
        doc.setFont('helvetica', 'bold');
        doc.text(row.runs, margin + 96, y, { align: 'right' });
        doc.setFont('helvetica', 'normal');
        doc.text(row.balls, margin + 114, y, { align: 'right' });
        doc.text(row.fours, margin + 132, y, { align: 'right' });
        doc.text(row.sixes, margin + 150, y, { align: 'right' });
        doc.text(row.strikeRate, pageWidth - margin - 2, y, { align: 'right' });
        y += 6.5;
      }
    }

    // ── Bowling Summary Table ─────────────────────────────────────────────
    if (match.bowlingSummary && match.bowlingSummary.length > 0) {
      y += 6;
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text('Bowling Highlights', margin, y);
      y += 3;

      doc.setFillColor(241, 245, 249);
      doc.rect(margin, y, contentWidth, 7, 'F');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.text('BOWLER', margin + 2, y + 4.8);
      doc.text('TEAM', margin + 62, y + 4.8);
      doc.text('O', margin + 96, y + 4.8, { align: 'right' });
      doc.text('M', margin + 114, y + 4.8, { align: 'right' });
      doc.text('R', margin + 132, y + 4.8, { align: 'right' });
      doc.text('W', margin + 150, y + 4.8, { align: 'right' });
      doc.text('ECON', pageWidth - margin - 2, y + 4.8, { align: 'right' });
      y += 11;

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(15, 23, 42);
      for (const row of match.bowlingSummary) {
        doc.text(row.player, margin + 2, y);
        doc.text(row.team, margin + 62, y);
        doc.text(row.overs, margin + 96, y, { align: 'right' });
        doc.text(row.maidens, margin + 114, y, { align: 'right' });
        doc.text(row.runs, margin + 132, y, { align: 'right' });
        doc.setFont('helvetica', 'bold');
        doc.text(row.wickets, margin + 150, y, { align: 'right' });
        doc.setFont('helvetica', 'normal');
        doc.text(row.economy, pageWidth - margin - 2, y, { align: 'right' });
        y += 6.5;
      }
    }

    // ── Footer ────────────────────────────────────────────────────────────
    const pageHeight = doc.internal.pageSize.getHeight();
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 18, pageWidth - margin, pageHeight - 18);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Generated by CricketIQ Live Scores Dashboard', margin, pageHeight - 12);
    doc.text(
      `Exported ${new Date().toLocaleString()}`,
      pageWidth - margin,
      pageHeight - 12,
      { align: 'right' },
    );

    const slug = `${match.homeTeam.name}-vs-${match.awayTeam.name}-${match.date}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    doc.save(`${slug}.pdf`);
  }
}
