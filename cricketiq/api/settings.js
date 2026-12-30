const {
  getSupabaseConfig,
  supabaseRest,
  verifyAdminRequest,
  readJsonBody,
} = require('./_supabase');

function sanitizeStringArray(arr, maxItems = 500) {
  if (!Array.isArray(arr)) return [];
  const unique = new Set();
  for (const item of arr) {
    if (typeof item === 'string' && item.trim()) {
      unique.add(item.trim().slice(0, 140));
      if (unique.size >= maxItems) break;
    }
  }
  return Array.from(unique);
}

function sanitizeLeagues(arr, maxItems = 500) {
  if (!Array.isArray(arr)) return [];
  const unique = new Set();
  for (const item of arr) {
    if (typeof item === 'string' && item.trim()) {
      unique.add(item.trim().toUpperCase().slice(0, 140));
      if (unique.size >= maxItems) break;
    }
  }
  return Array.from(unique);
}

const DEFAULT_HOME_BANNER = {
  matchId: '',
  bannerCount: 1,
  secondaryMatchId: '',
  headline: 'Want to Win Big?',
  subStrong: 'Protect Your Profit.',
  catchyLine: 'Follow Data, Not Emotions.',
};

function sanitizeHomeBanner(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const cleanText = (val, fallback, maxLen = 120) => {
    if (typeof val === 'string') {
      const trimmed = val.trim().slice(0, maxLen);
      return trimmed || fallback;
    }
    return fallback;
  };
  return {
    matchId: typeof src.matchId === 'string' ? src.matchId.trim().slice(0, 120) : '',
    bannerCount: Number(src.bannerCount) === 2 ? 2 : 1,
    secondaryMatchId:
      typeof src.secondaryMatchId === 'string' ? src.secondaryMatchId.trim().slice(0, 120) : '',
    headline: cleanText(src.headline, DEFAULT_HOME_BANNER.headline, 80),
    subStrong: cleanText(src.subStrong, DEFAULT_HOME_BANNER.subStrong, 80),
    catchyLine: cleanText(src.catchyLine, DEFAULT_HOME_BANNER.catchyLine, 120),
  };
}

const DEFAULT_MAINTENANCE = {
  enabled: false,
  title: "We'll Be Back Soon!",
  message:
    "We're currently updating CricketIQ with the latest match intelligence reports. Please check back shortly.",
  eta: '',
};

function sanitizeMaintenance(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const cleanText = (val, fallback, maxLen = 120) => {
    if (typeof val === 'string') {
      const trimmed = val.trim().slice(0, maxLen);
      return trimmed || fallback;
    }
    return fallback;
  };
  return {
    enabled: Boolean(src.enabled),
    title: cleanText(src.title, DEFAULT_MAINTENANCE.title, 80),
    message: cleanText(src.message, DEFAULT_MAINTENANCE.message, 260),
    eta: typeof src.eta === 'string' ? src.eta.trim().slice(0, 80) : '',
  };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0, must-revalidate');

  if (!getSupabaseConfig()) {
    if (req.method === 'PUT' || req.method === 'POST') {
      return res.status(503).json({
        error:
          'Supabase is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel -> Settings -> Environment Variables and redeploy.',
      });
    }
    return res.status(200).json({
      configured: false,
      hiddenLeagues: [],
      allowedLeagues: [],
      restrictToAllowedLeagues: false,
      hiddenMatchIds: [],
      homeBanner: DEFAULT_HOME_BANNER,
      maintenance: DEFAULT_MAINTENANCE,
      customPdfs: {},
      updatedAt: null,
    });
  }

  if (req.method === 'GET') {
    try {
      const [settingsRes, pdfsRes] = await Promise.all([
        supabaseRest('app_settings?key=eq.visibility&select=value,updated_at'),
        supabaseRest('match_pdfs?select=match_id,file_name,file_size,updated_at'),
      ]);

      if (!settingsRes.ok) {
        return res.status(settingsRes.status || 502).json({
          error: settingsRes.error || 'Could not read app_settings from Supabase.',
        });
      }

      const row =
        Array.isArray(settingsRes.data) && settingsRes.data[0] ? settingsRes.data[0] : null;
      const settingsValue = row && row.value ? row.value : {};

      const hiddenLeagues = sanitizeLeagues(settingsValue.hiddenLeagues);
      const allowedLeagues = sanitizeLeagues(settingsValue.allowedLeagues);
      const restrictToAllowedLeagues = Boolean(settingsValue.restrictToAllowedLeagues);
      const hiddenMatchIds = sanitizeStringArray(settingsValue.hiddenMatchIds);
      const homeBanner = sanitizeHomeBanner(settingsValue.homeBanner);
      const maintenance = sanitizeMaintenance(settingsValue.maintenance);

      const customPdfs = {};
      if (pdfsRes.ok && Array.isArray(pdfsRes.data)) {
        for (const pdfRow of pdfsRes.data) {
          customPdfs[pdfRow.match_id] = {
            matchId: pdfRow.match_id,
            fileName: pdfRow.file_name,
            fileSize: Number(pdfRow.file_size) || 0,
            updatedAt: pdfRow.updated_at,
          };
        }
      }

      return res.status(200).json({
        configured: true,
        hiddenLeagues,
        allowedLeagues,
        restrictToAllowedLeagues,
        hiddenMatchIds,
        homeBanner,
        maintenance,
        customPdfs,
        updatedAt: row?.updated_at || null,
      });
    } catch (error) {
      console.error('GET /api/settings error:', error);
      return res.status(502).json({ error: 'Failed to load settings from Supabase.' });
    }
  }

  if (req.method === 'PUT' || req.method === 'POST') {
    const admin = verifyAdminRequest(req);
    if (!admin) {
      return res.status(401).json({ error: 'Admin sign-in expired or required. Please sign in again.' });
    }

    const body = await readJsonBody(req);
    const hiddenLeagues = sanitizeLeagues(body.hiddenLeagues);
    const allowedLeagues = sanitizeLeagues(body.allowedLeagues);
    const restrictToAllowedLeagues = Boolean(body.restrictToAllowedLeagues);
    const hiddenMatchIds = sanitizeStringArray(body.hiddenMatchIds);
    const homeBanner = sanitizeHomeBanner(body.homeBanner);
    const maintenance = sanitizeMaintenance(body.maintenance);
    const now = new Date().toISOString();

    const saveRes = await supabaseRest('app_settings?on_conflict=key', {
      method: 'POST',
      headers: {
        Prefer: 'resolution=merge-duplicates,return=representation',
      },
      body: {
        key: 'visibility',
        value: {
          hiddenLeagues,
          allowedLeagues,
          restrictToAllowedLeagues,
          hiddenMatchIds,
          homeBanner,
          maintenance,
        },
        updated_at: now,
      },
    });

    if (!saveRes.ok) {
      return res.status(saveRes.status || 502).json({
        error: saveRes.error || 'Supabase rejected saving visibility settings.',
      });
    }

    const savedRow = Array.isArray(saveRes.data) && saveRes.data[0] ? saveRes.data[0] : null;
    const savedValue = savedRow?.value || {
      hiddenLeagues,
      allowedLeagues,
      restrictToAllowedLeagues,
      hiddenMatchIds,
      homeBanner,
      maintenance,
    };

    return res.status(200).json({
      ok: true,
      hiddenLeagues: sanitizeLeagues(savedValue.hiddenLeagues),
      allowedLeagues: sanitizeLeagues(savedValue.allowedLeagues),
      restrictToAllowedLeagues: Boolean(savedValue.restrictToAllowedLeagues),
      hiddenMatchIds: sanitizeStringArray(savedValue.hiddenMatchIds),
      homeBanner: sanitizeHomeBanner(savedValue.homeBanner),
      maintenance: sanitizeMaintenance(savedValue.maintenance),
      updatedAt: savedRow?.updated_at || now,
    });
  }

  res.setHeader('Allow', 'GET, PUT, POST');
  return res.status(405).json({ error: 'Method not allowed' });
};
