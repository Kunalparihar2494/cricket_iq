import { CricketMatch } from '../../core/models/match.model';

export interface MatchFilterCriteria {
  league: string;
  date: string;
  team: string;
  status: string;
  search: string;
}

const GENERIC_LEAGUES = new Set(['T20I CRICKET', 'ODI CRICKET', 'TEST CRICKET', 'CRICKET']);

function matchQualityScore(match: CricketMatch): number {
  let score = 0;
  if (match.isLive) score += 100;
  if (match.status === 'Finished') score += 80;
  if (!GENERIC_LEAGUES.has(match.league.toUpperCase())) score += 50;
  if (match.homeTeam.score || match.awayTeam.score) score += 40;
  if (match.hasOdds) score += 15;
  if (match.homeTeam.logoUrl) score += 4;
  if (match.awayTeam.logoUrl) score += 4;
  return score;
}

function mergeDuplicateMetadata(winner: CricketMatch, loser: CricketMatch): CricketMatch {
  return {
    ...winner,
    hasOdds: Boolean(winner.hasOdds || loser.hasOdds),
    broadcast: winner.broadcast || loser.broadcast,
    homeTeam: {
      ...winner.homeTeam,
      logoUrl: winner.homeTeam.logoUrl || loser.homeTeam.logoUrl,
    },
    awayTeam: {
      ...winner.awayTeam,
      logoUrl: winner.awayTeam.logoUrl || loser.awayTeam.logoUrl,
    },
  };
}

function fixtureKey(match: CricketMatch): string {
  const normalizeTeam = (name: string) =>
    name
      .toLowerCase()
      .replace(/\bstags\b/g, 'districts')
      .replace(/\s+/g, ' ')
      .trim();

  const pair = [normalizeTeam(match.homeTeam.name), normalizeTeam(match.awayTeam.name)].sort();
  return `${match.date}|${match.displayStartTime}|${pair[0]}|${pair[1]}`;
}

/**
 * Deduplicates identical fixtures returned across multiple source feeds,
 * keeping the record with the richest data (scores, live/finished status,
 * specific league name, logos, and odds). Specific league names always win
 * over generic feeds (T20I/ODI/Test Cricket) so league filters never drop them.
 */
export function deduplicateMatches(matches: CricketMatch[]): CricketMatch[] {
  const bestByKey = new Map<string, CricketMatch>();

  for (const match of matches) {
    const key = fixtureKey(match);
    const existing = bestByKey.get(key);
    if (!existing) {
      bestByKey.set(key, match);
    } else if (matchQualityScore(match) > matchQualityScore(existing)) {
      bestByKey.set(key, mergeDuplicateMetadata(match, existing));
    } else {
      bestByKey.set(key, mergeDuplicateMetadata(existing, match));
    }
  }

  return Array.from(bestByKey.values());
}

export function extractLeagueOptions(matches: CricketMatch[]): string[] {
  return Array.from(new Set(matches.map((m) => m.league).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b),
  );
}

export function extractDateOptions(matches: CricketMatch[]): string[] {
  return Array.from(new Set(matches.map((m) => m.date).filter(Boolean))).sort((a, b) =>
    b.localeCompare(a),
  );
}

export function extractTeamOptions(matches: CricketMatch[]): string[] {
  const teams = new Set<string>();
  for (const match of matches) {
    if (match.homeTeam.name) teams.add(match.homeTeam.name);
    if (match.awayTeam.name) teams.add(match.awayTeam.name);
  }
  return Array.from(teams).sort((a, b) => a.localeCompare(b));
}

export function sortByMostRecent(matches: CricketMatch[]): CricketMatch[] {
  const getTime = (match: CricketMatch): number => {
    if (match.kickoffUtc) {
      const parsed = Date.parse(match.kickoffUtc);
      if (!Number.isNaN(parsed)) {
        return parsed;
      }
    }
    const fallback = Date.parse(`${match.date}T00:00:00Z`);
    return Number.isNaN(fallback) ? 0 : fallback;
  };

  return [...matches].sort((a, b) => getTime(b) - getTime(a));
}

export function filterMatches(
  matches: CricketMatch[],
  criteria: MatchFilterCriteria,
): CricketMatch[] {
  const query = criteria.search.trim().toLowerCase();

  const filtered = matches.filter((match) => {
    if (criteria.date && match.date !== criteria.date) {
      return false;
    }
    if (criteria.league && match.league !== criteria.league) {
      return false;
    }
    if (criteria.status && match.status !== criteria.status) {
      return false;
    }
    if (
      criteria.team &&
      match.homeTeam.name !== criteria.team &&
      match.awayTeam.name !== criteria.team
    ) {
      return false;
    }
    if (query) {
      const haystack = [
        match.league,
        match.homeTeam.name,
        match.awayTeam.name,
        match.format,
        match.status,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) {
        return false;
      }
    }
    return true;
  });

  return sortByMostRecent(filtered);
}

export function formatShortDateLabel(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return isoDate;
  }
  return parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function normalizeLeagueName(league: string): string {
  return String(league ?? '').trim().toUpperCase();
}

/**
 * Single source of truth for hiding leagues and individual matches across
 * both /admin and /reports (case- and whitespace-insensitive for leagues).
 */
export function filterVisibleMatches(
  matches: CricketMatch[],
  hiddenLeagues: readonly string[],
  hiddenMatchIds: readonly string[],
  allowedLeagues?: readonly string[],
  restrictToAllowedLeagues = false,
): CricketMatch[] {
  const hiddenLeagueSet = new Set(
    hiddenLeagues.map((league) => normalizeLeagueName(league)).filter(Boolean),
  );
  const allowedLeagueSet = new Set(
    (allowedLeagues ?? []).map((league) => normalizeLeagueName(league)).filter(Boolean),
  );
  const hiddenMatchSet = new Set(
    hiddenMatchIds.map((id) => String(id ?? '').trim()).filter(Boolean),
  );

  return matches.filter((match) => {
    const normalizedLeague = normalizeLeagueName(match.league);
    if (restrictToAllowedLeagues && !allowedLeagueSet.has(normalizedLeague)) {
      return false;
    }
    if (hiddenLeagueSet.has(normalizedLeague)) {
      return false;
    }
    if (hiddenMatchSet.has(String(match.id ?? '').trim())) {
      return false;
    }
    return true;
  });
}

export interface DateBracket {
  today: string;
  from: string;
  to: string;
  dates: string[];
  timeZone: string;
}

export const MATCH_BRACKET_TIME_ZONE = 'Asia/Kolkata';
export const MATCH_BRACKET_DAYS_BEFORE = 1;
export const MATCH_BRACKET_DAYS_AFTER = 7;

export function getIstDateString(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: MATCH_BRACKET_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return year && month && day ? `${year}-${month}-${day}` : '';
}

export function shiftIsoDate(isoDate: string, offsetDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Computes the rolling cricket schedule bracket in IST:
 * yesterday (-1 day) through 7 days ahead (+7 days), inclusive.
 * Example: on 29 Dec -> 28 Dec, 29, 30, 31, 01, 02, 03, 04, 05 Jan.
 */
export function getRollingDateBracket(
  referenceDate: Date = new Date(),
  daysBefore = MATCH_BRACKET_DAYS_BEFORE,
  daysAfter = MATCH_BRACKET_DAYS_AFTER,
): DateBracket {
  const today = getIstDateString(referenceDate);
  const from = shiftIsoDate(today, -daysBefore);
  const to = shiftIsoDate(today, daysAfter);
  const dates: string[] = [];
  for (let offset = -daysBefore; offset <= daysAfter; offset += 1) {
    dates.push(shiftIsoDate(today, offset));
  }
  return { today, from, to, dates, timeZone: MATCH_BRACKET_TIME_ZONE };
}

export function filterMatchesByDateBracket(
  matches: CricketMatch[],
  bracket: DateBracket = getRollingDateBracket(),
): CricketMatch[] {
  return matches.filter((match) => {
    const matchDate = match.kickoffUtc ? getIstDateString(match.kickoffUtc) : match.date;
    return Boolean(matchDate && matchDate >= bracket.from && matchDate <= bracket.to);
  });
}

export function formatBracketLabel(bracket: DateBracket = getRollingDateBracket()): string {
  const fmt = (iso: string): string => {
    const parsed = new Date(`${iso}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return iso;
    return parsed.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      timeZone: 'UTC',
    });
  };
  return `${fmt(bracket.from)} – ${fmt(bracket.to)}`;
}

