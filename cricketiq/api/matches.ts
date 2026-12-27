interface ApiRequest {
  method?: string;
  query: Record<string, string | string[] | undefined>;
}

interface ApiResponse {
  setHeader(name: string, value: string): void;
  status(code: number): ApiResponse;
  json(body: unknown): void;
}

const API_URL = 'https://api.bigballsdata.com/v1/matches';
const VALID_STATUSES = new Set(['scheduled', 'live', 'finished', 'postponed', 'cancelled']);

function getQueryParam(
  query: Record<string, string | string[] | undefined>,
  key: string,
): string | undefined {
  const value = query[key];
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  return undefined;
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method && req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ data: [], error: 'Method not allowed' });
    return;
  }

  const apiKey = process.env['BIGBALLS_API_KEY'];
  if (!apiKey) {
    res.status(500).json({
      data: [],
      error: 'Missing BIGBALLS_API_KEY environment variable',
    });
    return;
  }

  try {
    const url = new URL(API_URL);
    url.searchParams.set('sport', 'cricket');

    const league = getQueryParam(req.query, 'league');
    const date = getQueryParam(req.query, 'date');
    const rawStatus = getQueryParam(req.query, 'status');
    const rawLimit = Number(getQueryParam(req.query, 'limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 20;

    url.searchParams.set('limit', String(limit));
    if (league) {
      url.searchParams.set('league', league);
    }
    if (date) {
      url.searchParams.set('date', date);
    }
    if (rawStatus && VALID_STATUSES.has(rawStatus)) {
      url.searchParams.set('status', rawStatus);
    }

    const upstream = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'x-api-key': apiKey,
        accept: 'application/json',
      },
    });

    const body = await upstream.json();

    if (!upstream.ok) {
      res.status(upstream.status).json(body);
      return;
    }

    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
    res.status(200).json(body);
  } catch (error) {
    console.error('BigBallSports API error:', error);
    res.status(502).json({
      data: [],
      error: 'Failed to fetch cricket matches from BigBallSports API',
    });
  }
}
