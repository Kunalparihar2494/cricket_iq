const crypto = require('node:crypto');
const { getSupabaseConfig, supabaseRest } = require('./_supabase');

const COOKIE_NAME = 'ciq_admin_session';
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function getSigningSecret() {
  return (process.env.ADMIN_SESSION_SECRET || '').trim();
}

function signPayload(payloadB64, secret) {
  return crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

function createSessionToken(username, secret) {
  const payload = {
    sub: username,
    role: 'admin',
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64, secret);
  return `${payloadB64}.${sig}`;
}

function verifySessionToken(token, secret) {
  if (!token || !secret || !token.includes('.')) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [payloadB64, sig] = parts;
  const expectedSig = signPayload(payloadB64, secret);
  if (!safeEqual(sig, expectedSig)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || payload.role !== 'admin' || typeof payload.exp !== 'number') {
      return null;
    }
    if (payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(headerValue) {
  const map = {};
  if (!headerValue || typeof headerValue !== 'string') {
    return map;
  }
  for (const part of headerValue.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    map[key] = val;
  }
  return map;
}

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
      if (raw.length > 16384) {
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

function buildCookieHeader(value, maxAgeSeconds) {
  const isProd = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
  const attrs = [
    `${COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isProd) {
    attrs.push('Secure');
  }
  return attrs.join('; ');
}

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const failedLoginAttempts = new Map();

function getClientIp(req) {
  const fwd = req.headers && req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function getRateLimitKey(ip) {
  const hash = crypto.createHash('sha256').update(String(ip)).digest('hex').slice(0, 24);
  return `admin_rl_${hash}`;
}

function checkEntry(entry, now) {
  if (!entry || now >= Number(entry.resetAt || 0)) {
    return { blocked: false, retryAfterSeconds: 0, expired: Boolean(entry) };
  }
  if (Number(entry.count || 0) >= MAX_FAILED_ATTEMPTS) {
    return {
      blocked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((Number(entry.resetAt) - now) / 1000)),
      expired: false,
    };
  }
  return { blocked: false, retryAfterSeconds: 0, expired: false };
}

async function getRateLimitStatus(ip) {
  const now = Date.now();
  const key = getRateLimitKey(ip);

  if (getSupabaseConfig()) {
    try {
      const resp = await supabaseRest(
        `app_settings?key=eq.${encodeURIComponent(key)}&select=value&limit=1`,
      );
      if (resp.ok) {
        const entry = Array.isArray(resp.data) && resp.data[0] ? resp.data[0].value : null;
        const status = checkEntry(entry, now);
        if (status.expired) {
          void supabaseRest(`app_settings?key=eq.${encodeURIComponent(key)}`, { method: 'DELETE' });
        }
        return status;
      }
    } catch {
      // Fall through to in-memory fallback
    }
  }

  const localEntry = failedLoginAttempts.get(key);
  const status = checkEntry(localEntry, now);
  if (status.expired) {
    failedLoginAttempts.delete(key);
  }
  return status;
}

async function recordFailedAttempt(ip) {
  const now = Date.now();
  const key = getRateLimitKey(ip);

  // Always update in-memory map as fallback
  if (failedLoginAttempts.size > 500) {
    for (const [k, val] of failedLoginAttempts.entries()) {
      if (now >= val.resetAt) failedLoginAttempts.delete(k);
    }
  }
  const existingLocal = failedLoginAttempts.get(key);
  let nextEntry =
    !existingLocal || now >= existingLocal.resetAt
      ? { count: 1, resetAt: now + LOCKOUT_WINDOW_MS }
      : { count: existingLocal.count + 1, resetAt: existingLocal.resetAt };
  failedLoginAttempts.set(key, nextEntry);

  if (getSupabaseConfig()) {
    try {
      const existingResp = await supabaseRest(
        `app_settings?key=eq.${encodeURIComponent(key)}&select=value&limit=1`,
      );
      if (existingResp.ok) {
        const dbEntry =
          Array.isArray(existingResp.data) && existingResp.data[0] ? existingResp.data[0].value : null;
        nextEntry =
          !dbEntry || now >= Number(dbEntry.resetAt || 0)
            ? { count: 1, resetAt: now + LOCKOUT_WINDOW_MS }
            : { count: Number(dbEntry.count || 0) + 1, resetAt: Number(dbEntry.resetAt) };
        failedLoginAttempts.set(key, nextEntry);
      }

      await supabaseRest('app_settings?on_conflict=key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: {
          key,
          value: nextEntry,
          updated_at: new Date().toISOString(),
        },
      });
    } catch {
      // Keep in-memory state if Supabase is temporarily unreachable
    }
  }
}

async function clearRateLimit(ip) {
  const key = getRateLimitKey(ip);
  failedLoginAttempts.delete(key);
  if (getSupabaseConfig()) {
    try {
      await supabaseRest(`app_settings?key=eq.${encodeURIComponent(key)}`, {
        method: 'DELETE',
      });
    } catch {
      // Ignore cleanup errors
    }
  }
}

module.exports = async function handler(req, res) {
  const action = req.query && typeof req.query.action === 'string' ? req.query.action : 'session';
  const secret = getSigningSecret();

  if (action === 'session' && req.method === 'GET') {
    const cookies = parseCookies(req.headers && req.headers.cookie);
    const payload = verifySessionToken(cookies[COOKIE_NAME], secret);
    if (!payload) {
      return res.status(200).json({ authenticated: false, user: null });
    }
    return res.status(200).json({
      authenticated: true,
      user: { username: payload.sub, role: payload.role },
    });
  }

  if (action === 'logout' && req.method === 'POST') {
    res.setHeader('Set-Cookie', buildCookieHeader('', 0));
    return res.status(200).json({ authenticated: false });
  }

  if (action === 'login' && req.method === 'POST') {
    const adminUser = process.env.ADMIN_USERNAME;
    const adminPass = process.env.ADMIN_PASSWORD;

    if (!adminUser || !adminPass || !secret) {
      return res.status(500).json({
        authenticated: false,
        error:
          'Admin credentials are not configured on the server. Set ADMIN_USERNAME, ADMIN_PASSWORD, and ADMIN_SESSION_SECRET in Vercel Environment Variables.',
      });
    }

    const clientIp = getClientIp(req);
    const rate = await getRateLimitStatus(clientIp);
    if (rate.blocked) {
      res.setHeader('Retry-After', String(rate.retryAfterSeconds));
      const waitMins = Math.max(1, Math.ceil(rate.retryAfterSeconds / 60));
      return res.status(429).json({
        authenticated: false,
        error: `Too many failed login attempts. Please wait ${waitMins} minute${waitMins === 1 ? '' : 's'} and try again.`,
      });
    }

    const body = await readJsonBody(req);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    const userOk = safeEqual(username, adminUser);
    const passOk = safeEqual(password, adminPass);

    if (!userOk || !passOk) {
      await recordFailedAttempt(clientIp);
      return res.status(401).json({
        authenticated: false,
        error: 'Invalid admin username or password.',
      });
    }

    await clearRateLimit(clientIp);
    const token = createSessionToken(adminUser, secret);
    res.setHeader('Set-Cookie', buildCookieHeader(token, SESSION_TTL_SECONDS));
    return res.status(200).json({
      authenticated: true,
      user: { username: adminUser, role: 'admin' },
    });
  }

  res.setHeader('Allow', 'GET, POST');
  return res.status(405).json({ error: 'Method not allowed' });
};
