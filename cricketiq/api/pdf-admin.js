const {
  STORAGE_BUCKET,
  getSupabaseConfig,
  supabaseRest,
  supabaseStorage,
  verifyAdminRequest,
  readJsonBody,
  buildAbsoluteStorageUrl,
} = require('./_supabase');

const MAX_PDF_BYTES = 15 * 1024 * 1024; // 15 MB

function sanitizeSegment(input) {
  return String(input || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 100);
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  const admin = verifyAdminRequest(req);
  if (!admin) {
    return res.status(401).json({ error: 'Admin sign-in required.' });
  }

  if (!getSupabaseConfig()) {
    return res.status(503).json({
      error: 'Supabase is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel.',
    });
  }

  const action = req.query && typeof req.query.action === 'string' ? req.query.action.trim() : '';

  if (req.method === 'POST' && action === 'upload-url') {
    const body = await readJsonBody(req);
    const matchId = sanitizeSegment(body.matchId);
    const fileName = String(body.fileName || 'report.pdf').trim().slice(0, 180);
    const fileSize = Number(body.fileSize);

    if (!matchId) {
      return res.status(400).json({ error: 'Invalid match ID.' });
    }
    if (!fileName.toLowerCase().endsWith('.pdf')) {
      return res.status(400).json({ error: 'Only .pdf files are allowed.' });
    }
    if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_PDF_BYTES) {
      return res.status(400).json({ error: 'PDF must be between 1 byte and 15 MB.' });
    }

    const storagePath = `matches/${matchId}.pdf`;
    const signRes = await supabaseStorage(
      `object/upload/sign/${STORAGE_BUCKET}/${storagePath}`,
      {
        method: 'POST',
        headers: {
          'x-upsert': 'true',
        },
        body: {},
      },
    );

    if (!signRes.ok || !signRes.data?.url) {
      return res.status(signRes.status || 502).json({
        error: signRes.error || 'Could not generate upload URL.',
      });
    }

    return res.status(200).json({
      uploadUrl: buildAbsoluteStorageUrl(signRes.data.url),
      storagePath,
      fileName,
    });
  }

  if (req.method === 'POST' && action === 'confirm') {
    const body = await readJsonBody(req);
    const matchId = typeof body.matchId === 'string' ? body.matchId.trim() : '';
    const expectedPath = `matches/${sanitizeSegment(matchId)}.pdf`;
    const fileName = typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 180) : 'report.pdf';
    const fileSize = Number(body.fileSize) || 0;
    const storagePath = typeof body.storagePath === 'string' ? body.storagePath.trim() : '';

    if (
      !matchId ||
      !fileName.toLowerCase().endsWith('.pdf') ||
      storagePath.includes('..') ||
      storagePath !== expectedPath
    ) {
      return res.status(400).json({ error: 'Invalid PDF metadata.' });
    }

    const now = new Date().toISOString();
    const saveRes = await supabaseRest('match_pdfs?on_conflict=match_id', {
      method: 'POST',
      headers: {
        Prefer: 'resolution=merge-duplicates,return=representation',
      },
      body: {
        match_id: matchId,
        file_name: fileName,
        file_size: fileSize,
        storage_path: storagePath,
        updated_at: now,
      },
    });

    if (!saveRes.ok) {
      return res.status(saveRes.status || 502).json({ error: saveRes.error });
    }

    return res.status(200).json({
      ok: true,
      meta: {
        matchId,
        fileName,
        fileSize,
        updatedAt: now,
      },
    });
  }

  if (req.method === 'GET' && action === 'download') {
    const matchId = req.query && typeof req.query.matchId === 'string' ? req.query.matchId.trim() : '';
    if (!matchId) {
      return res.status(400).json({ error: 'Missing matchId.' });
    }

    const rowRes = await supabaseRest(
      `match_pdfs?match_id=eq.${encodeURIComponent(matchId)}&select=storage_path,file_name`,
    );
    const row = rowRes.ok && Array.isArray(rowRes.data) ? rowRes.data[0] : null;
    if (!row) {
      return res.status(404).json({ error: 'Custom PDF not found for this match.' });
    }

    const signRes = await supabaseStorage(`object/sign/${STORAGE_BUCKET}/${row.storage_path}`, {
      method: 'POST',
      body: { expiresIn: 60 },
    });

    if (!signRes.ok || !signRes.data?.signedURL) {
      return res.status(502).json({ error: signRes.error || 'Could not sign PDF URL.' });
    }

    return res.status(200).json({
      url: buildAbsoluteStorageUrl(signRes.data.signedURL),
      fileName: row.file_name,
    });
  }

  if (req.method === 'DELETE') {
    const matchId = req.query && typeof req.query.matchId === 'string' ? req.query.matchId.trim() : '';
    if (!matchId) {
      return res.status(400).json({ error: 'Missing matchId.' });
    }

    const rowRes = await supabaseRest(
      `match_pdfs?match_id=eq.${encodeURIComponent(matchId)}&select=storage_path`,
    );
    const row = rowRes.ok && Array.isArray(rowRes.data) ? rowRes.data[0] : null;

    if (row?.storage_path) {
      await supabaseStorage(`object/${STORAGE_BUCKET}`, {
        method: 'DELETE',
        body: { prefixes: [row.storage_path] },
      });
    }

    const delRes = await supabaseRest(`match_pdfs?match_id=eq.${encodeURIComponent(matchId)}`, {
      method: 'DELETE',
    });
    if (!delRes.ok) {
      return res.status(delRes.status || 502).json({ error: delRes.error });
    }

    return res.status(200).json({ ok: true });
  }

  return res.status(400).json({ error: 'Unsupported action or method.' });
};
