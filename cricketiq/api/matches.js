const { getSupabaseConfig, supabaseRest } = require('./_supabase');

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

const SHARED_CACHE_KEY = 'matches_cache_v1';
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes (~48 refresh cycles/day max)
const EDGE_CACHE_HEADER = 'public, s-maxage=1800, stale-while-revalidate=300';
const STALE_RETRY_CACHE_HEADER = 'public, s-maxage=60, stale-while-revalidate=300';

// Warm-instance cache + in-flight dedupe to avoid cache stampedes on cold refreshes
const memoryCache = new Map();
const inflightMap = new Map();

function logCache(status, details) {
  console.log(`[/api/matches] cache=${status}${details ? ` ${details}` : ''}`);
}

function trimTeam(team) {
  if (!team || typeof team !== 'object') {
    return { id: '', name: '', short_name: null, logo_url: null };
  }
  return {
    id: team.id ?? '',
    name: team.name ?? '',
    short_name: team.short_name ?? null,
    logo_url: team.logo_url ?? null,
  };
}

function trimMatchPayload(item) {
  if (!item || typeof item !== 'object') return item;
  return {
    id: item.id,
    sport: item.sport || 'cricket',
    league: item.league || 'Cricket',
    home: trimTeam(item.home),
    away: trimTeam(item.away),
    kickoff_utc: item.kickoff_utc,
    status: item.status,
    score: item.score ?? null,
    linescore: item.linescore ?? null,
    broadcast: item.broadcast ?? null,
    round: item.round ?? null,
    has_odds: Boolean(item.has_odds),
  };
}

async function readDbCache(cacheKey) {
  if (!getSupabaseConfig()) return null;
  try {
    const res = await supabaseRest(
      `app_settings?key=eq.${encodeURIComponent(cacheKey)}&select=value,updated_at&limit=1`,
    );
    if (!res.ok || !Array.isArray(res.data) || !res.data[0]?.value) {
      return null;
    }
    const val = res.data[0].value;
    const fetchedAt = Number(val.fetchedAt);
    if (!Number.isFinite(fetchedAt) || !val.payload) {
      return null;
    }
    return { fetchedAt, payload: val.payload, source: 'db' };
  } catch {
    return null;
  }
}

async function writeDbCache(cacheKey, payload, fetchedAt) {
  if (!getSupabaseConfig()) return;
  try {
    await supabaseRest('app_settings?on_conflict=key', {
      method: 'POST',
      headers: {
        Prefer: 'resolution=merge-duplicates',
      },
      body: {
        key: cacheKey,
        value: { fetchedAt, payload },
        updated_at: new Date(fetchedAt).toISOString(),
      },
    });
  } catch {
    // Non-fatal: warm-instance cache and Edge headers still protect upstream quota
  }
}

function applyCachedResponse(res, payload, cacheLabel, cacheHeader, rawStatus, shouldFilterStatus) {
  let out = payload;
  if (rawStatus && VALID_STATUSES.has(rawStatus) && !shouldFilterStatus && Array.isArray(payload?.data)) {
    const filtered = payload.data.filter(
      (item) => String(item && item.status ? item.status : '').trim().toLowerCase() === rawStatus,
    );
    out = {
      ...payload,
      data: filtered,
      meta: {
        ...(payload.meta || {}),
        totalAfterFilter: filtered.length,
        cacheStatus: cacheLabel,
      },
    };
  } else {
    out = {
      ...payload,
      meta: {
        ...(payload.meta || {}),
        cacheStatus: cacheLabel,
      },
    };
  }
  res.setHeader('Cache-Control', cacheHeader);
  res.setHeader('X-Matches-Cache', cacheLabel);
  return res.status(200).json(out);
}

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
      const isDefaultBracketRequest =
        sourceKey === 'matches' &&
        applyFeaturedFocus &&
        !league &&
        !rawFrom &&
        !rawTo &&
        (!rawStatus || rawStatus === 'scheduled');

      let staleSnapshot = null;
      if (isDefaultBracketRequest) {
        const now = Date.now();
        const mem = memoryCache.get(SHARED_CACHE_KEY);
        if (mem) {
          const sameDay = mem.payload?.meta?.dateBracket?.today === rolling.today;
          if (sameDay && now - mem.fetchedAt < CACHE_TTL_MS) {
            logCache('HIT-MEMORY', `age=${Math.round((now - mem.fetchedAt) / 1000)}s count=${mem.payload.data?.length ?? 0}`);
            return applyCachedResponse(res, mem.payload, 'HIT-MEMORY', EDGE_CACHE_HEADER, rawStatus, false);
          }
          staleSnapshot = mem;
        }

        const dbEntry = await readDbCache(SHARED_CACHE_KEY);
        if (dbEntry) {
          const sameDay = dbEntry.payload?.meta?.dateBracket?.today === rolling.today;
          memoryCache.set(SHARED_CACHE_KEY, dbEntry);
          if (sameDay && now - dbEntry.fetchedAt < CACHE_TTL_MS) {
            logCache('HIT-DB', `age=${Math.round((now - dbEntry.fetchedAt) / 1000)}s count=${dbEntry.payload.data?.length ?? 0}`);
            return applyCachedResponse(res, dbEntry.payload, 'HIT-DB', EDGE_CACHE_HEADER, rawStatus, false);
          }
          if (!staleSnapshot || dbEntry.fetchedAt > staleSnapshot.fetchedAt) {
            staleSnapshot = dbEntry;
          }
        }
      }

      const fetchBracketFresh = async () => {
        const bracketDates = buildDateRange(from, to);
        const perDayLimit = Math.min(Math.max(limit, 100), 100);
        const upstreamCalls = bracketDates.length + (applyFeaturedFocus ? 2 : 0);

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
        let totalUpstreamCalls = upstreamCalls;

        // Fallback to the single upcoming feed call if every per-day call failed
        if (perDayResult.succeededDays === 0) {
          const singleUrl = buildUpstreamUrl(baseUrl, sourceKey, {
            limit: Math.min(limit, 100),
            league,
            status: shouldForwardStatus ? rawStatus : undefined,
          });
          totalUpstreamCalls += 1;
          const fallbackResp = await fetchJson(singleUrl, apiKey);
          if (!fallbackResp.ok && items.length === 0) {
            return { ok: false, status: fallbackResp.status, body: fallbackResp.body, upstreamCalls: totalUpstreamCalls };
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
        // Cache all statuses in the default bracket so ?status=scheduled reuses the exact same snapshot
        if (!isDefaultBracketRequest && rawStatus && VALID_STATUSES.has(rawStatus) && !shouldForwardStatus) {
          filtered = filtered.filter(
            (item) => String(item && item.status ? item.status : '').trim().toLowerCase() === rawStatus,
          );
        }

        const trimmed = filtered.map(trimMatchPayload);
        const now = Date.now();
        const payload = {
          data: trimmed,
          meta: {
            source: effectiveMeta.source || 'stored',
            fetchMode,
            focus: applyFeaturedFocus ? 'featured' : 'all',
            focusTargets: applyFeaturedFocus
              ? ['Big Bash League', 'India (Men)', 'India Women']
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
            totalAfterFilter: trimmed.length,
            cachedAt: new Date(now).toISOString(),
            cacheTtlSeconds: Math.round(CACHE_TTL_MS / 1000),
          },
          error: null,
        };

        return { ok: true, status: 200, payload, fetchedAt: now, upstreamCalls: totalUpstreamCalls };
      };

      const freshResult = isDefaultBracketRequest
        ? await (async () => {
            if (!inflightMap.has(SHARED_CACHE_KEY)) {
              inflightMap.set(
                SHARED_CACHE_KEY,
                fetchBracketFresh().finally(() => inflightMap.delete(SHARED_CACHE_KEY)),
              );
            }
            return inflightMap.get(SHARED_CACHE_KEY);
          })()
        : await fetchBracketFresh();

      if (!freshResult.ok) {
        if (staleSnapshot?.payload) {
          const ageSec = Math.round((Date.now() - staleSnapshot.fetchedAt) / 1000);
          logCache(
            'STALE-FALLBACK',
            `source=${staleSnapshot.source || 'memory'} age=${ageSec}s upstreamStatus=${freshResult.status} count=${staleSnapshot.payload.data?.length ?? 0}`,
          );
          return applyCachedResponse(
            res,
            staleSnapshot.payload,
            'STALE-FALLBACK',
            STALE_RETRY_CACHE_HEADER,
            rawStatus,
            false,
          );
        }
        logCache('MISS-ERROR', `upstreamStatus=${freshResult.status} upstreamCalls=${freshResult.upstreamCalls}`);
        return res.status(freshResult.status).json(freshResult.body);
      }

      if (isDefaultBracketRequest) {
        memoryCache.set(SHARED_CACHE_KEY, {
          fetchedAt: freshResult.fetchedAt,
          payload: freshResult.payload,
          source: 'memory',
        });
        await writeDbCache(SHARED_CACHE_KEY, freshResult.payload, freshResult.fetchedAt);
      }

      logCache(
        'MISS-UPSTREAM',
        `upstreamCalls=${freshResult.upstreamCalls} count=${freshResult.payload.data.length} shared=${isDefaultBracketRequest}`,
      );
      return applyCachedResponse(
        res,
        freshResult.payload,
        'MISS-UPSTREAM',
        EDGE_CACHE_HEADER,
        rawStatus,
        !isDefaultBracketRequest,
      );
    }

    const singleKey = `single:${sourceKey}:${league || ''}:${date || ''}:${shouldForwardStatus ? rawStatus : ''}:${limit}`;
    const singleMem = memoryCache.get(singleKey);
    if (singleMem && Date.now() - singleMem.fetchedAt < CACHE_TTL_MS) {
      logCache('HIT-MEMORY', `mode=single age=${Math.round((Date.now() - singleMem.fetchedAt) / 1000)}s count=${singleMem.payload.data?.length ?? 0}`);
      return applyCachedResponse(res, singleMem.payload, 'HIT-MEMORY', EDGE_CACHE_HEADER, undefined, true);
    }

    const singleUrl = buildUpstreamUrl(baseUrl, sourceKey, {
      limit,
      league,
      date,
      status: shouldForwardStatus ? rawStatus : undefined,
    });
    const resp = await fetchJson(singleUrl, apiKey);
    if (!resp.ok) {
      if (singleMem?.payload) {
        logCache('STALE-FALLBACK', `mode=single upstreamStatus=${resp.status} count=${singleMem.payload.data?.length ?? 0}`);
        return applyCachedResponse(res, singleMem.payload, 'STALE-FALLBACK', STALE_RETRY_CACHE_HEADER, undefined, true);
      }
      logCache('MISS-ERROR', `mode=single upstreamStatus=${resp.status}`);
      return res.status(resp.status).json(resp.body);
    }

    const extracted = extractMatchesArray(resp.body);
    const trimmed = extracted.items.map(trimMatchPayload);
    const singlePayload = {
      data: trimmed,
      meta: {
        ...extracted.baseMeta,
        totalAfterFilter: trimmed.length,
        cachedAt: new Date().toISOString(),
        cacheTtlSeconds: Math.round(CACHE_TTL_MS / 1000),
      },
      error: null,
    };
    memoryCache.set(singleKey, { fetchedAt: Date.now(), payload: singlePayload, source: 'memory' });
    logCache('MISS-UPSTREAM', `mode=single upstreamCalls=1 count=${trimmed.length}`);
    return applyCachedResponse(res, singlePayload, 'MISS-UPSTREAM', EDGE_CACHE_HEADER, undefined, true);
  } catch (error) {
    console.error('BigBallSports API error:', error);
    const fallback = memoryCache.get(SHARED_CACHE_KEY);
    if (fallback?.payload) {
      logCache('STALE-FALLBACK', `source=memory error=exception count=${fallback.payload.data?.length ?? 0}`);
      return applyCachedResponse(res, fallback.payload, 'STALE-FALLBACK', STALE_RETRY_CACHE_HEADER, undefined, true);
    }
    return res.status(502).json({
      data: [],
      error: 'Failed to fetch cricket matches from BigBallSports API',
    });
  }
};
