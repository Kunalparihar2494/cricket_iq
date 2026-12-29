const { getSupabaseConfig, supabaseRest } = require('./_supabase');

const DEFAULT_API_VERSION = '2025-01-01';
const ORDER_ID_PATTERN = /^ciq_[a-zA-Z0-9_-]{6,80}$/;

function getCashfreeConfig() {
  const appId = (process.env.CASHFREE_APP_ID || '').trim();
  const secretKey = (process.env.CASHFREE_SECRET_KEY || '').trim();
  const rawEnv = (process.env.CASHFREE_ENV || 'sandbox').trim().toLowerCase();
  const mode = rawEnv === 'production' || rawEnv === 'prod' || rawEnv === 'live' ? 'production' : 'sandbox';
  const baseUrl =
    mode === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
  const apiVersion = (process.env.CASHFREE_API_VERSION || DEFAULT_API_VERSION).trim();
  return { appId, secretKey, baseUrl, apiVersion };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { appId, secretKey, baseUrl, apiVersion } = getCashfreeConfig();
  if (!appId || !secretKey) {
    return res.status(500).json({
      paid: false,
      error:
        'Cashfree is not configured yet. Add CASHFREE_APP_ID and CASHFREE_SECRET_KEY in Vercel -> Settings -> Environment Variables and redeploy.',
    });
  }

  const rawOrderId = req.query && typeof req.query.order_id === 'string' ? req.query.order_id.trim() : '';
  if (!ORDER_ID_PATTERN.test(rawOrderId)) {
    return res.status(400).json({ paid: false, error: 'Invalid order ID.' });
  }

  try {
    const upstream = await fetch(`${baseUrl}/orders/${encodeURIComponent(rawOrderId)}`, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'x-api-version': apiVersion,
        'x-client-id': appId,
        'x-client-secret': secretKey,
      },
    });

    const rawText = await upstream.text();
    let data;
    try {
      data = JSON.parse(rawText);
    } catch {
      return res.status(502).json({
        paid: false,
        error: `Cashfree returned an unexpected response (HTTP ${upstream.status}).`,
      });
    }

    if (!upstream.ok) {
      return res.status(upstream.status).json({
        paid: false,
        error: data?.message || 'Unable to verify payment status.',
      });
    }

    const orderStatus = String(data.order_status || 'UNKNOWN').toUpperCase();
    const matchId = data.order_tags && typeof data.order_tags.match_id === 'string' ? data.order_tags.match_id : '';
    const isPaid = orderStatus === 'PAID';

    if (getSupabaseConfig()) {
      const updateBody = {
        status: orderStatus,
        updated_at: new Date().toISOString(),
      };
      if (isPaid) {
        updateBody.paid_at = new Date().toISOString();
        if (data.order_amount) {
          updateBody.amount_inr = Number(data.order_amount);
        }
      }
      await supabaseRest(`report_orders?order_id=eq.${encodeURIComponent(data.order_id || rawOrderId)}`, {
        method: 'PATCH',
        body: updateBody,
      });
    }

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      paid: isPaid,
      orderId: data.order_id || rawOrderId,
      orderStatus,
      matchId,
      amount: data.order_amount,
      currency: data.order_currency || 'INR',
    });
  } catch (error) {
    console.error('Cashfree verify order error:', error);
    return res.status(502).json({
      paid: false,
      error: 'Unable to verify payment with Cashfree right now. Please try again.',
    });
  }
};
