const BASE_URL = 'https://api.bigballsdata.com/v1/cricket/matches';

module.exports = async function handler(req, res) {
  if (req.method && req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ data: null, error: 'Method not allowed' });
  }

  const apiKey = process.env.BIGBALLS_API_KEY;
  if (!apiKey) {
    return res.status(500).json({
      data: null,
      error:
        'Missing BIGBALLS_API_KEY environment variable. Add it in Vercel -> Settings -> Environment Variables and redeploy.',
    });
  }

  const rawId = req.query && req.query.id;
  const matchId = typeof rawId === 'string' ? rawId.trim() : '';
  if (!matchId || !/^[a-zA-Z0-9_-]+$/.test(matchId)) {
    return res.status(400).json({
      data: null,
      error: 'Missing or invalid match id query parameter (?id=<match_id>).',
    });
  }

  try {
    const upstreamUrl = `${BASE_URL}/${encodeURIComponent(matchId)}/scorecard`;
    const upstream = await fetch(upstreamUrl, {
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
        data: null,
        error: `Upstream scorecard API returned non-JSON response (HTTP ${upstream.status})`,
      });
    }

    if (!upstream.ok) {
      return res.status(upstream.status).json(body);
    }

    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
    return res.status(200).json(body);
  } catch (error) {
    console.error('BigBallSports scorecard API error:', error);
    return res.status(502).json({
      data: null,
      error: 'Failed to fetch match scorecard from BigBallSports API',
    });
  }
};
