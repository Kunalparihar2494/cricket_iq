export interface TeamBadgeStyle {
  bg: string;
  text: string;
}

const DEFAULT_BADGE_STYLE: TeamBadgeStyle = {
  bg: '#334155',
  text: '#FFFFFF',
};

export const TEAM_BADGE_COLORS: Record<string, TeamBadgeStyle> = {
  STR: { bg: '#0072CE', text: '#FFFFFF' }, // Adelaide Strikers
  STA: { bg: '#00843D', text: '#FFFFFF' }, // Melbourne Stars
  SIX: { bg: '#EC008C', text: '#FFFFFF' }, // Sydney Sixers
  SCO: { bg: '#FF6600', text: '#FFFFFF' }, // Perth Scorchers
  HEA: { bg: '#00A9CE', text: '#FFFFFF' }, // Brisbane Heat
  HUR: { bg: '#5B2D86', text: '#FFFFFF' }, // Hobart Hurricanes
  REN: { bg: '#D32F2F', text: '#FFFFFF' }, // Melbourne Renegades
  THU: { bg: '#6CC24A', text: '#0F172A' }, // Sydney Thunder
  TBC: DEFAULT_BADGE_STYLE,
};

export function getTeamBadgeStyle(shortName?: string | null): TeamBadgeStyle {
  const key = String(shortName ?? '').trim().toUpperCase();
  return TEAM_BADGE_COLORS[key] ?? DEFAULT_BADGE_STYLE;
}

export function shouldUseTeamTextBadge(logoUrl?: string | null, league?: string | null): boolean {
  const url = String(logoUrl ?? '').trim().toLowerCase();
  if (!url) {
    return true;
  }
  const normalizedLeague = String(league ?? '').trim().toLowerCase();
  const isBbl = normalizedLeague.includes('big bash') || normalizedLeague === 'bbl';
  return isBbl && url.includes('flagcdn.com/w80/au.png');
}
