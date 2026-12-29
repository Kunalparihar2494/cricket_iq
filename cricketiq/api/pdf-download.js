const {
  STORAGE_BUCKET,
  getSupabaseConfig,
  supabaseRest,
  supabaseStorage,
  verifyAdminRequest,
  buildAbsoluteStorageUrl,
} = require('./_supabase');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!getSupabaseConfig()) {
    return res.status(200).json({ hasCustomPdf: false });
  }

  const matchId = req.query && typeof req.query.matchId === 'string' ? req.query.matchId.trim() : '';
  const orderId = req.query && typeof req.query.order_id === 'string' ? req.query.order_id.trim() : '';
  if (!matchId) {
    return res.status(400).json({ error: 'Missing matchId.' });
  }

  const rowRes = await supabaseRest(
    `match_pdfs?match_id=eq.${encodeURIComponent(matchId)}&select=storage_path,file_name`,
  );
  const row = rowRes.ok && Array.isArray(rowRes.data) ? rowRes.data[0] : null;
  if (!row) {
    return res.status(200).json({ hasCustomPdf: false });
  }

  const isAdmin = Boolean(verifyAdminRequest(req));
  let isAuthorized = isAdmin;

  if (!isAuthorized && orderId) {
    const orderRes = await supabaseRest(
      `report_orders?order_id=eq.${encodeURIComponent(orderId)}&match_id=eq.${encodeURIComponent(matchId)}&status=eq.PAID&select=order_id`,
    );
    if (orderRes.ok && Array.isArray(orderRes.data) && orderRes.data.length > 0) {
      isAuthorized = true;
    }
  }

  if (!isAuthorized) {
    return res.status(403).json({
      hasCustomPdf: true,
      error: 'A verified paid order is required to download this report.',
    });
  }

  const signRes = await supabaseStorage(`object/sign/${STORAGE_BUCKET}/${row.storage_path}`, {
    method: 'POST',
    body: { expiresIn: 60 },
  });

  if (!signRes.ok || !signRes.data?.signedURL) {
    return res.status(502).json({
      hasCustomPdf: true,
      error: signRes.error || 'Could not generate download link.',
    });
  }

  return res.status(200).json({
    hasCustomPdf: true,
    url: buildAbsoluteStorageUrl(signRes.data.signedURL),
    fileName: row.file_name,
  });
};
