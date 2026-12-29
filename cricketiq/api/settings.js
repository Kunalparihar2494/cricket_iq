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

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!getSupabaseConfig()) {
    return res.status(200).json({
      configured: false,
      hiddenLeagues: [],
      hiddenMatchIds: [],
      customPdfs: {},
    });
  }

  if (req.method === 'GET') {
    try {
      const [settingsRes, pdfsRes] = await Promise.all([
        supabaseRest('app_settings?key=eq.visibility&select=value'),
        supabaseRest('match_pdfs?select=match_id,file_name,file_size,updated_at'),
      ]);

      const settingsRow =
        settingsRes.ok && Array.isArray(settingsRes.data) && settingsRes.data[0]
          ? settingsRes.data[0].value
          : {};

      const hiddenLeagues = sanitizeStringArray(settingsRow?.hiddenLeagues);
      const hiddenMatchIds = sanitizeStringArray(settingsRow?.hiddenMatchIds);

      const customPdfs = {};
      if (pdfsRes.ok && Array.isArray(pdfsRes.data)) {
        for (const row of pdfsRes.data) {
          customPdfs[row.match_id] = {
            matchId: row.match_id,
            fileName: row.file_name,
            fileSize: Number(row.file_size) || 0,
            updatedAt: row.updated_at,
          };
        }
      }

      return res.status(200).json({
        configured: true,
        hiddenLeagues,
        hiddenMatchIds,
        customPdfs,
      });
    } catch (error) {
      console.error('GET /api/settings error:', error);
      return res.status(502).json({ error: 'Failed to load settings from Supabase.' });
    }
  }

  if (req.method === 'PUT') {
    const admin = verifyAdminRequest(req);
    if (!admin) {
      return res.status(401).json({ error: 'Admin sign-in required.' });
    }

    const body = await readJsonBody(req);
    const hiddenLeagues = sanitizeStringArray(body.hiddenLeagues);
    const hiddenMatchIds = sanitizeStringArray(body.hiddenMatchIds);

    const saveRes = await supabaseRest('app_settings?on_conflict=key', {
      method: 'POST',
      headers: {
        Prefer: 'resolution=merge-duplicates,return=representation',
      },
      body: {
        key: 'visibility',
        value: { hiddenLeagues, hiddenMatchIds },
        updated_at: new Date().toISOString(),
      },
    });

    if (!saveRes.ok) {
      return res.status(saveRes.status || 502).json({ error: saveRes.error });
    }

    return res.status(200).json({
      ok: true,
      hiddenLeagues,
      hiddenMatchIds,
    });
  }

  res.setHeader('Allow', 'GET, PUT');
  return res.status(405).json({ error: 'Method not allowed' });
};
