const {
  getSupabaseConfig,
  supabaseRest,
  verifyAdminRequest,
  readJsonBody,
} = require('./_supabase');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!getSupabaseConfig()) {
    if (req.method === 'POST') {
      return res.status(200).json({ ok: false, configured: false });
    }
    return res.status(200).json({
      configured: false,
      statsByMatch: {},
      recentOrders: [],
    });
  }

  // Public: record a PDF download event
  if (req.method === 'POST') {
    const body = await readJsonBody(req);
    const matchId = typeof body.matchId === 'string' ? body.matchId.trim().slice(0, 100) : '';
    const matchTitle =
      typeof body.matchTitle === 'string' ? body.matchTitle.trim().slice(0, 140) : 'Cricket Match';
    const league = typeof body.league === 'string' ? body.league.trim().slice(0, 100) : 'CRICKET';
    const format = typeof body.format === 'string' ? body.format.trim().slice(0, 20) : 'T20';
    const orderId =
      typeof body.orderId === 'string' && body.orderId.trim()
        ? body.orderId.trim().slice(0, 80)
        : null;

    if (!matchId) {
      return res.status(400).json({ error: 'Missing matchId.' });
    }

    const insertRes = await supabaseRest('report_downloads', {
      method: 'POST',
      body: {
        match_id: matchId,
        match_title: matchTitle,
        league,
        format,
        order_id: orderId,
      },
    });

    if (!insertRes.ok) {
      return res.status(insertRes.status || 502).json({ error: insertRes.error });
    }

    return res.status(201).json({ ok: true });
  }

  // Admin-only: read aggregated downloads, paid orders & revenue across all visitors
  if (req.method === 'GET') {
    const admin = verifyAdminRequest(req);
    if (!admin) {
      return res.status(401).json({ error: 'Admin sign-in required.' });
    }

    try {
      const [ordersRes, downloadsRes, summaryRes] = await Promise.all([
        supabaseRest(
          'report_orders?status=eq.PAID&select=order_id,match_id,match_title,league,format,amount_inr,customer_name,customer_email,customer_phone,paid_at,created_at&order=paid_at.desc.nullslast,created_at.desc&limit=1000',
        ),
        supabaseRest(
          'report_downloads?select=match_id,match_title,league,format,created_at&order=created_at.desc&limit=5000',
        ),
        supabaseRest('overall_revenue_summary?select=*&limit=1'),
      ]);

      if (!ordersRes.ok) {
        return res.status(ordersRes.status || 502).json({
          configured: true,
          error: ordersRes.error || 'Could not read paid orders from Supabase.',
        });
      }
      if (!downloadsRes.ok) {
        return res.status(downloadsRes.status || 502).json({
          configured: true,
          error: downloadsRes.error || 'Could not read downloads from Supabase.',
        });
      }

      const statsByMatch = {};
      const ensure = (row) => {
        const id = row.match_id;
        if (!statsByMatch[id]) {
          statsByMatch[id] = {
            matchId: id,
            matchTitle: row.match_title || id,
            league: row.league || 'CRICKET',
            format: row.format || 'T20',
            paidOrders: 0,
            downloads: 0,
            revenueInr: 0,
            lastActivityAt: row.paid_at || row.created_at || new Date().toISOString(),
          };
        }
        return statsByMatch[id];
      };

      const paidOrders = Array.isArray(ordersRes.data) ? ordersRes.data : [];
      for (const order of paidOrders) {
        const item = ensure(order);
        item.paidOrders += 1;
        item.revenueInr = Math.round((item.revenueInr + (Number(order.amount_inr) || 0)) * 100) / 100;
        const ts = order.paid_at || order.created_at;
        if (ts && ts > item.lastActivityAt) {
          item.lastActivityAt = ts;
        }
      }

      const downloads = Array.isArray(downloadsRes.data) ? downloadsRes.data : [];
      for (const dl of downloads) {
        const item = ensure(dl);
        item.downloads += 1;
        if (dl.created_at && dl.created_at > item.lastActivityAt) {
          item.lastActivityAt = dl.created_at;
        }
      }

      const summaryRow =
        summaryRes.ok && Array.isArray(summaryRes.data) && summaryRes.data[0]
          ? summaryRes.data[0]
          : null;

      const totals = {
        totalDownloads: summaryRow ? Number(summaryRow.total_downloads) || 0 : downloads.length,
        totalPaidOrders: summaryRow ? Number(summaryRow.total_paid_orders) || 0 : paidOrders.length,
        totalRevenueInr: summaryRow
          ? Number(summaryRow.total_revenue_inr) || 0
          : Math.round(paidOrders.reduce((sum, o) => sum + (Number(o.amount_inr) || 0), 0) * 100) / 100,
        todayRevenueInr: summaryRow ? Number(summaryRow.today_revenue_inr) || 0 : 0,
      };

      const recentOrders = paidOrders.slice(0, 25).map((order) => ({
        orderId: order.order_id,
        matchId: order.match_id,
        matchTitle: order.match_title,
        league: order.league,
        amountInr: Number(order.amount_inr) || 0,
        customerName: order.customer_name || '',
        customerEmail: order.customer_email || '',
        customerPhone: order.customer_phone || '',
        paidAt: order.paid_at || order.created_at,
      }));

      return res.status(200).json({
        configured: true,
        statsByMatch,
        recentOrders,
        totals,
      });
    } catch (error) {
      console.error('GET /api/analytics error:', error);
      return res.status(502).json({ error: 'Failed to load analytics from Supabase.' });
    }
  }

  // Admin-only: clear download counters (never deletes real paid orders)
  if (req.method === 'DELETE') {
    const admin = verifyAdminRequest(req);
    if (!admin) {
      return res.status(401).json({ error: 'Admin sign-in required.' });
    }

    const delRes = await supabaseRest('report_downloads?id=not.is.null', {
      method: 'DELETE',
    });
    if (!delRes.ok) {
      return res.status(delRes.status || 502).json({ error: delRes.error });
    }
    return res.status(200).json({ ok: true });
  }

  res.setHeader('Allow', 'GET, POST, DELETE');
  return res.status(405).json({ error: 'Method not allowed' });
};
