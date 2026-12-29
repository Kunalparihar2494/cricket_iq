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
    };

    return res.status(200).json({
      ok: true,
      hiddenLeagues: sanitizeLeagues(savedValue.hiddenLeagues),
      allowedLeagues: sanitizeLeagues(savedValue.allowedLeagues),
      restrictToAllowedLeagues: Boolean(savedValue.restrictToAllowedLeagues),
      hiddenMatchIds: sanitizeStringArray(savedValue.hiddenMatchIds),
      updatedAt: savedRow?.updated_at || now,
    });
  }

  res.setHeader('Allow', 'GET, PUT, POST');
  return res.status(405).json({ error: 'Method not allowed' });
};
