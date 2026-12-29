const API_URL = 'https://api.bigballsdata.com/v1/matches';
const VALID_STATUSES = new Set(['scheduled', 'live', 'finished', 'postponed', 'cancelled']);
const BRACKET_TIME_ZONE = 'Asia/Kolkata';
const DEFAULT_DAYS_BEFORE = 1; // Yesterday
const DEFAULT_DAYS_AFTER = 7; // 7 days ahead (9 dates total: e.g. 29 Dec -> 28 Dec to 05 Jan)
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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

function getRollingDateBracket(daysBefore = DEFAULT_DAYS_BEFORE, daysAfter = DEFAULT_DAYS_AFTER) {
  const today = toIstDateString(new Date());
  const from = shiftIsoDate(today, -daysBefore);
  const to = shiftIsoDate(today, daysAfter);
  const dates = [];
  for (let offset = -daysBefore; offset <= daysAfter; offset += 1) {
    dates.push(shiftIsoDate(today, offset));
  }
  return { today, from, to, dates, timeZone: BRACKET_TIME_ZONE };
}

function extractMatchesArray(body) {
  if (Array.isArray(body)) {
    return { items: body, baseMeta: {}, isArrayBody: true };
  }
  if (body && Array.isArray(body.data)) {
    return {
      items: body.data,
      baseMeta: body.meta && typeof body.meta === 'object' ? body.meta : {},
      isArrayBody: false,
    };
  }
  return { items: [], baseMeta: {}, isArrayBody: false };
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
    const url = new URL(API_URL);
    url.searchParams.set('sport', 'cricket');

    const league = getQueryParam(req.query, 'league');
    const date = getQueryParam(req.query, 'date');
    const rawFrom = getQueryParam(req.query, 'from');
    const rawTo = getQueryParam(req.query, 'to');
    const rawBracket = getQueryParam(req.query, 'bracket');
    const rawStatus = getQueryParam(req.query, 'status');
    const rawLimit = Number(getQueryParam(req.query, 'limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 20;

    const shouldApplyBracket = !date && rawBracket !== '0';
    url.searchParams.set('limit', String(limit));
    if (league) {
      url.searchParams.set('league', league);
    }
    if (date) {
      url.searchParams.set('date', date);
    }
    // BigBallSports returns stale/historical rows when ?status=scheduled is sent
    // without a ?date=. Fetch the upcoming stored feed instead and filter status locally.
    const shouldForwardStatus =
      rawStatus && VALID_STATUSES.has(rawStatus) && (!shouldApplyBracket || rawStatus !== 'scheduled');
    if (shouldForwardStatus) {
      url.searchParams.set('status', rawStatus);
    }

    const upstream = await fetch(url.toString(), {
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
      return res.status(502).json({
        data: [],
        error: `Upstream API returned non-JSON response (HTTP ${upstream.status})`,
      });
    }

    if (!upstream.ok) {
      return res.status(upstream.status).json(body);
    }

    if (shouldApplyBracket) {
      const rolling = getRollingDateBracket();
      const from = rawFrom && ISO_DATE_RE.test(rawFrom) ? rawFrom : rolling.from;
      const to = rawTo && ISO_DATE_RE.test(rawTo) ? rawTo : rolling.to;
      const { items, baseMeta } = extractMatchesArray(body);
      let filtered = filterByDateRange(items, from, to);

      if (rawStatus && VALID_STATUSES.has(rawStatus) && !shouldForwardStatus) {
        filtered = filtered.filter(
          (item) => String(item && item.status ? item.status : '').trim().toLowerCase() === rawStatus,
        );
      }

      res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
      return res.status(200).json({
        data: filtered,
        meta: {
          ...baseMeta,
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

    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
    return res.status(200).json(body);
  } catch (error) {
    console.error('BigBallSports API error:', error);
    return res.status(502).json({
      data: [],
      error: 'Failed to fetch cricket matches from BigBallSports API',
    });
  }
};
