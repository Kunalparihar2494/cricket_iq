const {
  STORAGE_BUCKET,
  getSupabaseConfig,
  supabaseRest,
  supabaseStorage,
  verifyAdminRequest,
  buildAbsoluteStorageUrl,
} = require('./_supabase');

const MAX_DOWNLOADS_PER_ORDER = 5;

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!getSupabaseConfig()) {
    return res.status(503).json({
      error: 'Report storage is not configured on the server.',
    });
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
  const hasCustomPdf = Boolean(row);

  const isAdmin = Boolean(verifyAdminRequest(req));
  let paidOrder = null;

  if (!isAdmin && orderId) {
    const orderRes = await supabaseRest(
      `report_orders?order_id=eq.${encodeURIComponent(orderId)}&match_id=eq.${encodeURIComponent(matchId)}&status=eq.PAID&select=order_id,match_title,league,format`,
    );
    if (orderRes.ok && Array.isArray(orderRes.data) && orderRes.data.length > 0) {
      paidOrder = orderRes.data[0];
    }
  }

  // Always enforce payment verification before allowing either custom OR auto-generated PDFs
  if (!isAdmin && !paidOrder) {
    return res.status(403).json({
      hasCustomPdf,
      authorized: false,
      error: 'A verified paid order is required to download this report.',
    });
  }

  let downloadsUsed = 0;
  if (!isAdmin && paidOrder) {
    const countRes = await supabaseRest(
      `report_downloads?order_id=eq.${encodeURIComponent(orderId)}&match_id=eq.${encodeURIComponent(matchId)}&select=id&limit=${MAX_DOWNLOADS_PER_ORDER + 1}`,
    );
    if (!countRes.ok) {
      return res.status(502).json({
        hasCustomPdf,
        error: 'Unable to verify download limit right now. Please try again.',
      });
    }
    downloadsUsed = Array.isArray(countRes.data) ? countRes.data.length : 0;
    if (downloadsUsed >= MAX_DOWNLOADS_PER_ORDER) {
      return res.status(429).json({
        hasCustomPdf,
        authorized: false,
        downloadsUsed,
        maxDownloads: MAX_DOWNLOADS_PER_ORDER,
        error: `Download limit reached (${MAX_DOWNLOADS_PER_ORDER}/${MAX_DOWNLOADS_PER_ORDER}) for this paid order. Contact support if you need help.`,
      });
    }
  }

  // Record the download server-side BEFORE issuing the PDF/authorization so the cap cannot be bypassed
  const recordOrderDownload = async () => {
    if (isAdmin || !paidOrder) {
      return;
    }
    await supabaseRest('report_downloads', {
      method: 'POST',
      body: {
        match_id: matchId,
        match_title: paidOrder.match_title || matchId,
        league: paidOrder.league || 'CRICKET',
        format: paidOrder.format || 'T20',
        order_id: paidOrder.order_id,
      },
    });
  };

  if (!row) {
    await recordOrderDownload();
    return res.status(200).json({
      hasCustomPdf: false,
      authorized: true,
      downloadsUsed: isAdmin ? undefined : downloadsUsed + 1,
      maxDownloads: isAdmin ? undefined : MAX_DOWNLOADS_PER_ORDER,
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

  await recordOrderDownload();
  return res.status(200).json({
    hasCustomPdf: true,
    authorized: true,
    url: buildAbsoluteStorageUrl(signRes.data.signedURL),
    fileName: row.file_name,
    downloadsUsed: isAdmin ? undefined : downloadsUsed + 1,
    maxDownloads: isAdmin ? undefined : MAX_DOWNLOADS_PER_ORDER,
  });
};
