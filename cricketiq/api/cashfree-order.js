const crypto = require('node:crypto');
const { getSupabaseConfig, supabaseRest } = require('./_supabase');

const DEFAULT_PRICE_INR = 29;
const DEFAULT_API_VERSION = '2025-01-01';
const ALLOWED_RETURN_PATHS = new Set(['/', '/reports']);

function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return Promise.resolve(req.body);
  }
  if (typeof req.body === 'string') {
    try {
      return Promise.resolve(JSON.parse(req.body));
    } catch {
      return Promise.resolve({});
    }
  }
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 32768) {
        resolve({});
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function getCashfreeConfig() {
  const appId = (process.env.CASHFREE_APP_ID || '').trim();
  const secretKey = (process.env.CASHFREE_SECRET_KEY || '').trim();
  const rawEnv = (process.env.CASHFREE_ENV || 'sandbox').trim().toLowerCase();
  const mode = rawEnv === 'production' || rawEnv === 'prod' || rawEnv === 'live' ? 'production' : 'sandbox';
  const baseUrl =
    mode === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
  const apiVersion = (process.env.CASHFREE_API_VERSION || DEFAULT_API_VERSION).trim();
  const rawPrice = Number(process.env.REPORT_PRICE_INR);
  const amount = Number.isFinite(rawPrice) && rawPrice >= 1 ? Math.round(rawPrice * 100) / 100 : DEFAULT_PRICE_INR;
  return { appId, secretKey, mode, baseUrl, apiVersion, amount };
}

function normalizePhone(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

const ALLOWED_HOSTS = new Set([
  'www.cricverse365.com',
  'cricverse365.com',
  'cricketiq-cricketiq.vercel.app',
]);

function getAllowedHosts() {
  const hosts = new Set(ALLOWED_HOSTS);
  if (process.env.VERCEL_URL) {
    hosts.add(process.env.VERCEL_URL.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0]);
  }
  if (process.env.PUBLIC_SITE_URL) {
    try {
      hosts.add(new URL(process.env.PUBLIC_SITE_URL.trim()).host.toLowerCase());
    } catch {
      // Ignore malformed env var
    }
  }
  return hosts;
}

function getOrigin(req) {
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host;
  const host = typeof hostHeader === 'string' ? hostHeader.split(',')[0].trim().toLowerCase() : '';
  if (host && getAllowedHosts().has(host)) {
    return `https://${host}`;
  }
  return 'https://www.cricverse365.com';
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { appId, secretKey, mode, baseUrl, apiVersion, amount } = getCashfreeConfig();
  if (!appId || !secretKey) {
    return res.status(500).json({
      error:
        'Cashfree is not configured yet. Add CASHFREE_APP_ID and CASHFREE_SECRET_KEY in Vercel -> Settings -> Environment Variables and redeploy.',
    });
  }

  const body = await readJsonBody(req);
  const matchId = typeof body.matchId === 'string' ? body.matchId.trim() : '';
  const matchTitle = typeof body.matchTitle === 'string' ? body.matchTitle.trim().slice(0, 120) : 'CricketIQ Match Report';
  const league = typeof body.league === 'string' && body.league.trim() ? body.league.trim().slice(0, 100) : 'CRICKET';
  const format = typeof body.format === 'string' && body.format.trim() ? body.format.trim().slice(0, 20) : 'T20';
  const customerPhone = normalizePhone(body.customerPhone);
  const customerEmail = typeof body.customerEmail === 'string' ? body.customerEmail.trim() : '';
  const customerName =
    typeof body.customerName === 'string' && body.customerName.trim()
      ? body.customerName.trim().slice(0, 60)
      : 'CricketIQ Customer';
  const rawReturnPath = typeof body.returnPath === 'string' ? body.returnPath.trim() : '/reports';
  const returnPath = ALLOWED_RETURN_PATHS.has(rawReturnPath) ? rawReturnPath : '/reports';

  if (!matchId || matchId.length > 100) {
    return res.status(400).json({ error: 'Invalid match ID.' });
  }
  if (!/^[6-9]\d{9}$/.test(customerPhone)) {
    return res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number.' });
  }
  if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(customerEmail)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }

  const randomSuffix = crypto.randomBytes(4).toString('hex');
  const orderId = `ciq_${Date.now()}_${randomSuffix}`;
  const customerSeed = customerEmail ? customerEmail.toLowerCase() : customerPhone;
  const customerId = `cust_${crypto.createHash('sha256').update(customerSeed).digest('hex').slice(0, 16)}`;

  const origin = getOrigin(req);
  const returnUrl = `${origin}${returnPath}?cf_order_id=${encodeURIComponent(orderId)}`;
  const notifyUrl = `${origin}/api/cashfree-webhook`;

  const customerDetails = {
    customer_id: customerId,
    customer_name: customerName,
    customer_phone: customerPhone,
  };
  if (customerEmail) {
    customerDetails.customer_email = customerEmail;
  }

  const payload = {
    order_id: orderId,
    order_amount: amount,
    order_currency: 'INR',
    customer_details: customerDetails,
    order_meta: {
      return_url: returnUrl,
      notify_url: notifyUrl,
    },
    order_note: `CricketIQ PDF Report: ${matchTitle}`,
    order_tags: {
      match_id: matchId.slice(0, 64),
      source: 'cricketiq',
    },
  };

  try {
    const upstream = await fetch(`${baseUrl}/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-version': apiVersion,
        'x-client-id': appId,
        'x-client-secret': secretKey,
        'x-idempotency-key': crypto.randomUUID(),
      },
      body: JSON.stringify(payload),
    });

    const rawText = await upstream.text();
    let data;
    try {
      data = JSON.parse(rawText);
    } catch {
      return res.status(502).json({
        error: `Cashfree returned an unexpected response (HTTP ${upstream.status}).`,
      });
    }

    if (!upstream.ok || !data.payment_session_id) {
      return res.status(upstream.ok ? 502 : upstream.status).json({
        error: data?.message || 'Unable to create Cashfree payment order.',
      });
    }

    // Persist ACTIVE order in Supabase so webhook/verify/analytics share one source of truth
    if (getSupabaseConfig()) {
      await supabaseRest('report_orders?on_conflict=order_id', {
        method: 'POST',
        headers: {
          Prefer: 'resolution=merge-duplicates',
        },
        body: {
          order_id: data.order_id,
          match_id: matchId,
          match_title: matchTitle,
          league,
          format,
          amount_inr: Number(data.order_amount) || amount,
          currency: data.order_currency || 'INR',
          status: 'ACTIVE',
          customer_name: customerName,
          customer_phone: customerPhone,
          customer_email: customerEmail || null,
        },
      });
    }

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      orderId: data.order_id,
      paymentSessionId: data.payment_session_id,
      amount: data.order_amount,
      currency: data.order_currency || 'INR',
      mode,
    });
  } catch (error) {
    console.error('Cashfree create order error:', error);
    return res.status(502).json({
      error: 'Unable to reach Cashfree payment gateway right now. Please try again.',
    });
  }
};
