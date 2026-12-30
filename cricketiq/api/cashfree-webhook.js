const crypto = require('node:crypto');
const { getSupabaseConfig, supabaseRest, readRawBody, safeEqual } = require('./_supabase');

function verifyCashfreeSignature(rawBody, timestamp, signature, secretKey) {
  if (!rawBody || !timestamp || !signature || !secretKey) {
    return false;
  }
  const signedPayload = `${timestamp}${rawBody}`;
  const expected = crypto.createHmac('sha256', secretKey).update(signedPayload).digest('base64');
  return safeEqual(signature, expected);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const secretKey = (process.env.CASHFREE_SECRET_KEY || '').trim();
  const rawBody = await readRawBody(req, 131072);
  const signature = req.headers['x-webhook-signature'];
  const timestamp = req.headers['x-webhook-timestamp'];

  if (!secretKey) {
    return res.status(500).json({ error: 'Webhook secret is not configured.' });
  }
  if (!verifyCashfreeSignature(rawBody, timestamp, signature, secretKey)) {
    return res.status(401).json({ error: 'Invalid webhook signature.' });
  }

  let event;
  try {
    event = JSON.parse(rawBody || '{}');
  } catch {
    return res.status(400).json({ error: 'Invalid JSON payload.' });
  }

  const order = event?.data?.order;
  const payment = event?.data?.payment;
  const orderId = order?.order_id;
  if (!orderId || !getSupabaseConfig()) {
    return res.status(200).json({ ok: true });
  }

  const eventType = String(event?.type || '').toUpperCase();
  const paymentStatus = String(payment?.payment_status || '').toUpperCase();

  let nextStatus = null;
  if (eventType === 'PAYMENT_SUCCESS_WEBHOOK' || paymentStatus === 'SUCCESS') {
    nextStatus = 'PAID';
  } else if (eventType === 'PAYMENT_FAILED_WEBHOOK' || paymentStatus === 'FAILED') {
    nextStatus = 'FAILED';
  } else if (eventType === 'PAYMENT_USER_DROPPED_WEBHOOK' || paymentStatus === 'USER_DROPPED') {
    nextStatus = 'CANCELLED';
  }

  if (nextStatus) {
    const updateBody = {
      status: nextStatus,
      updated_at: new Date().toISOString(),
    };
    if (nextStatus === 'PAID') {
      updateBody.paid_at = payment?.payment_completion_time || new Date().toISOString();
      if (order?.order_amount) {
        updateBody.amount_inr = Number(order.order_amount);
      }
    }

    await supabaseRest(`report_orders?order_id=eq.${encodeURIComponent(orderId)}`, {
      method: 'PATCH',
      body: updateBody,
    });
  }

  return res.status(200).json({ ok: true });
};
