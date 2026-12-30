const API_SOURCES = {
  matches: 'https://api.bigballsdata.com/v1/matches',
  cricket: 'https://api.bigballsdata.com/v1/cricket/matches',
  stored: 'https://api.bigballsdata.com/v1/stored/matches',
};
const TEAM_MATCHES_BASE = 'https://api.bigballsdata.com/v1/teams';
const TEAM_IDS = {
  indiaMen: '3505e843-a9c2-48f4-882a-6c4549868bcb',
  indiaWomen: '01e776d7-f83b-4945-a5fe-341c8678d6c8',
};
const FEATURED_TEAM_NAMES = new Set(['india', 'india women']);
const BIG_BASH_TEAMS = new Set([
  'sydney thunder',
  'sydney sixers',
  'melbourne stars',
  'melbourne renegades',
  'perth scorchers',
  'brisbane heat',
  'adelaide strikers',
  'hobart hurricanes',
]);
const VALID_STATUSES = new Set(['scheduled', 'live', 'finished', 'postponed', 'cancelled']);
const BRACKET_TIME_ZONE = 'Asia/Kolkata';
const DEFAULT_DAYS_BEFORE = 1; // Yesterday
const DEFAULT_DAYS_AFTER = 7; // 7 days ahead (9 dates total: e.g. 30 Dec -> 29 Dec to 06 Jan)
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_BRACKET_DATES = 14;
const FETCH_BATCH_SIZE = 3;

function getQueryParam(query, key) {
  const value = query && query[key];
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  return undefined;
}

function toIstDateString(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BRACKET_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return year && month && day ? `${year}-${month}-${day}` : '';
}

function shiftIsoDate(isoDate, offsetDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return dt.toISOString().slice(0, 10);
}

function buildDateRange(from, to) {
  const dates = [];
  let cursor = from;
  while (cursor <= to && dates.length < MAX_BRACKET_DATES) {
    dates.push(cursor);
    cursor = shiftIsoDate(cursor, 1);
  }
  return dates;
}

function getRollingDateBracket(daysBefore = DEFAULT_DAYS_BEFORE, daysAfter = DEFAULT_DAYS_AFTER) {
  const today = toIstDateString(new Date());
  const from = shiftIsoDate(today, -daysBefore);
  const to = shiftIsoDate(today, daysAfter);
  const dates = buildDateRange(from, to);
  return { today, from, to, dates, timeZone: BRACKET_TIME_ZONE };
}

function extractMatchesArray(body) {
  if (Array.isArray(body)) {
    return { items: body, baseMeta: {} };
  }
  if (body && Array.isArray(body.data)) {
    return {
      items: body.data,
      baseMeta: body.meta && typeof body.meta === 'object' ? body.meta : {},
    };
  }
  if (body && Array.isArray(body.matches)) {
    return {
      items: body.matches,
      baseMeta: body.meta && typeof body.meta === 'object' ? body.meta : {},
    };
  }
  return { items: [], baseMeta: {} };
}

function filterByDateRange(items, from, to) {
  return items.filter((item) => {
    const kickoff = item && item.kickoff_utc;
    if (!kickoff) {
      return false;
    }
    const matchDate = toIstDateString(kickoff);
    return Boolean(matchDate && matchDate >= from && matchDate <= to);
  });
}

function normalizeText(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function isFeaturedMatch(item) {
  if (!item) return false;
  const league = normalizeText(item.league);
  if (league.includes('big bash') || league === 'bbl') {
    return true;
  }

  const homeId = String(item.home?.id ?? '').trim();
  const awayId = String(item.away?.id ?? '').trim();
  if (
    homeId === TEAM_IDS.indiaMen ||
    awayId === TEAM_IDS.indiaMen ||
    homeId === TEAM_IDS.indiaWomen ||
    awayId === TEAM_IDS.indiaWomen
  ) {
    return true;
  }

  const homeName = normalizeText(item.home?.name);
  const awayName = normalizeText(item.away?.name);
  if (FEATURED_TEAM_NAMES.has(homeName) || FEATURED_TEAM_NAMES.has(awayName)) {
    return true;
  }
  if (BIG_BASH_TEAMS.has(homeName) || BIG_BASH_TEAMS.has(awayName)) {
    return true;
  }

  return false;
}

function dedupeById(items) {
  const byId = new Map();
  for (const item of items) {
    if (!item || !item.id) continue;
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values());
}

async function fetchJson(urlString, apiKey) {
  const upstream = await fetch(urlString, {
    method: 'GET',
    headers: {
      'x-api-key': apiKey,
      accept: 'application/json',
    },
  });
  const rawText = await upstream.text();
  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      status: 502,
      body: {
        data: [],
        error: `Upstream API returned non-JSON response (HTTP ${upstream.status})`,
      },
    };
  }
  return { ok: upstream.ok, status: upstream.status, body };
}

function buildUpstreamUrl(baseUrl, sourceKey, params) {
  const url = new URL(baseUrl);
  if (sourceKey !== 'cricket') {
    url.searchParams.set('sport', 'cricket');
  }
  url.searchParams.set('limit', String(params.limit));
  if (params.league) {
    url.searchParams.set('league', params.league);
  }
  if (params.date) {
    url.searchParams.set('date', params.date);
  }
  if (params.status) {
    url.searchParams.set('status', params.status);
  }
  return url.toString();
}

async function fetchPerDay(baseUrl, sourceKey, dates, params, apiKey) {
  const collected = [];
  let baseMeta = {};
  let succeededDays = 0;
  const failedDays = [];

  for (let i = 0; i < dates.length; i += FETCH_BATCH_SIZE) {
    const batch = dates.slice(i, i + FETCH_BATCH_SIZE);
    const results = await Promise.allSettled(
      batch.map(async (day) => {
        const url = buildUpstreamUrl(baseUrl, sourceKey, {
          limit: params.perDayLimit,
          league: params.league,
          date: day,
          status: params.forwardStatus,
        });
        const resp = await fetchJson(url, apiKey);
        return { day, resp };
      }),
    );

    for (const outcome of results) {
      if (outcome.status !== 'fulfilled') {
        failedDays.push('network-error');
        continue;
      }
      const { day, resp } = outcome.value;
      if (!resp.ok) {
        failedDays.push({ date: day, status: resp.status });
        continue;
      }
      succeededDays += 1;
      const extracted = extractMatchesArray(resp.body);
      if (Object.keys(baseMeta).length === 0 && Object.keys(extracted.baseMeta).length > 0) {
        baseMeta = extracted.baseMeta;
      }
      collected.push(...extracted.items);
    }
  }

  return { collected, baseMeta, succeededDays, failedDays };
}

async function fetchTeamMatches(teamId, apiKey) {
  const url = `${TEAM_MATCHES_BASE}/${teamId}/matches?limit=100`;
  try {
    const resp = await fetchJson(url, apiKey);
    if (!resp.ok) {
      return { ok: false, status: resp.status, items: [] };
    }
    const { items } = extractMatchesArray(resp.body);
    return { ok: true, status: 200, items };
  } catch {
    return { ok: false, status: 0, items: [] };
  }
}

module.exports = async function handler(req, res) {
  if (req.method && req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ data: [], error: 'Method not allowed' });
  }

  const apiKey = process.env.BIGBALLS_API_KEY;
  if (!apiKey) {
    return res.status(500).json({
      data: [],
      error:
        'Missing BIGBALLS_API_KEY environment variable. Add it in Vercel -> Settings -> Environment Variables and redeploy.',
    });
  }

  try {
    const sourceKey = getQueryParam(req.query, 'source') || 'matches';
    const baseUrl = API_SOURCES[sourceKey] || API_SOURCES.matches;

    const league = getQueryParam(req.query, 'league');
    const date = getQueryParam(req.query, 'date');
    const rawFrom = getQueryParam(req.query, 'from');
    const rawTo = getQueryParam(req.query, 'to');
    const rawBracket = getQueryParam(req.query, 'bracket');
    const rawFocus = (getQueryParam(req.query, 'focus') || 'featured').toLowerCase();
    const applyFeaturedFocus = rawFocus !== 'all' && !league;
    const rawStatus = getQueryParam(req.query, 'status');
    const rawLimit = Number(getQueryParam(req.query, 'limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 20;

    const shouldApplyBracket = !date && rawBracket !== '0';
    // BigBallSports returns stale/historical rows when ?status=scheduled is sent
    // without a ?date=. Filter scheduled status locally after fetching the bracket.
    const shouldForwardStatus =
      rawStatus && VALID_STATUSES.has(rawStatus) && (!shouldApplyBracket || rawStatus !== 'scheduled');

    if (shouldApplyBracket) {
      const rolling = getRollingDateBracket();
      const from = rawFrom && ISO_DATE_RE.test(rawFrom) ? rawFrom : rolling.from;
      const to = rawTo && ISO_DATE_RE.test(rawTo) ? rawTo : rolling.to;
      const bracketDates = buildDateRange(from, to);

      const perDayLimit = Math.min(Math.max(limit, 100), 100);

      // Fetch dedicated India Men + India Women feeds in parallel with per-day schedule
      // so none of these matches can ever be pushed out by busy domestic ODI schedules.
      const [indiaMenResult, indiaWomenResult, perDayResult] = await Promise.all([
        applyFeaturedFocus ? fetchTeamMatches(TEAM_IDS.indiaMen, apiKey) : Promise.resolve(null),
        applyFeaturedFocus ? fetchTeamMatches(TEAM_IDS.indiaWomen, apiKey) : Promise.resolve(null),
        fetchPerDay(
          baseUrl,
          sourceKey,
          bracketDates,
          {
            perDayLimit,
            league,
            forwardStatus: shouldForwardStatus ? rawStatus : undefined,
          },
          apiKey,
        ),
      ]);

      const collected = [...perDayResult.collected];
      if (indiaMenResult?.ok) {
        collected.push(...indiaMenResult.items);
      }
      if (indiaWomenResult?.ok) {
        collected.push(...indiaWomenResult.items);
      }

      let items = dedupeById(collected);
      let fetchMode = 'per-day';
      let effectiveMeta = perDayResult.baseMeta;

      // Fallback to the single upcoming feed call if every per-day call failed
      if (perDayResult.succeededDays === 0) {
        const singleUrl = buildUpstreamUrl(baseUrl, sourceKey, {
          limit: Math.min(limit, 100),
          league,
          status: shouldForwardStatus ? rawStatus : undefined,
        });
        const fallbackResp = await fetchJson(singleUrl, apiKey);
        if (!fallbackResp.ok && items.length === 0) {
          return res.status(fallbackResp.status).json(fallbackResp.body);
        }
        if (fallbackResp.ok) {
          const extracted = extractMatchesArray(fallbackResp.body);
          items = dedupeById([...items, ...extracted.items]);
          effectiveMeta = extracted.baseMeta;
        }
        fetchMode = 'single-fallback';
      }

      let filtered = filterByDateRange(items, from, to);
      if (applyFeaturedFocus) {
        filtered = filtered.filter(isFeaturedMatch);
      }
      if (rawStatus && VALID_STATUSES.has(rawStatus) && !shouldForwardStatus) {
        filtered = filtered.filter(
          (item) => String(item && item.status ? item.status : '').trim().toLowerCase() === rawStatus,
        );
      }

      res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300');
      return res.status(200).json({
        data: filtered,
        meta: {
          ...effectiveMeta,
          fetchMode,
          focus: applyFeaturedFocus ? 'featured' : 'all',
          focusTargets: applyFeaturedFocus
            ? ['Big Bash League', 'India (Men)', 'India Women']
            : undefined,
          teamFeeds: applyFeaturedFocus
            ? {
                indiaMen: {
                  ok: Boolean(indiaMenResult?.ok),
                  status: indiaMenResult?.status ?? 0,
                  count: indiaMenResult?.items.length ?? 0,
                },
                indiaWomen: {
                  ok: Boolean(indiaWomenResult?.ok),
                  status: indiaWomenResult?.status ?? 0,
                  count: indiaWomenResult?.items.length ?? 0,
                },
              }
            : undefined,
          daysRequested: bracketDates.length,
          daysSucceeded: perDayResult.succeededDays,
          failedDays: perDayResult.failedDays,
          dateBracket: {
            today: rolling.today,
            from,
            to,
            timeZone: BRACKET_TIME_ZONE,
            daysBefore: DEFAULT_DAYS_BEFORE,
            daysAfter: DEFAULT_DAYS_AFTER,
          },
          totalBeforeFilter: items.length,
          totalAfterFilter: filtered.length,
        },
        error: null,
      });
    }

    const singleUrl = buildUpstreamUrl(baseUrl, sourceKey, {
      limit,
      league,
      date,
      status: shouldForwardStatus ? rawStatus : undefined,
    });
    const resp = await fetchJson(singleUrl, apiKey);
    if (!resp.ok) {
      return res.status(resp.status).json(resp.body);
    }

    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
    return res.status(200).json(resp.body);
  } catch (error) {
    console.error('BigBallSports API error:', error);
    return res.status(502).json({
      data: [],
      error: 'Failed to fetch cricket matches from BigBallSports API',
    });
  }
};
