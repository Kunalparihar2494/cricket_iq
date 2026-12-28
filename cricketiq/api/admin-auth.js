const crypto = require('node:crypto');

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
  return process.env.ADMIN_SESSION_SECRET || process.env.BIGBALLS_API_KEY || '';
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

    const body = await readJsonBody(req);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    const userOk = safeEqual(username, adminUser);
    const passOk = safeEqual(password, adminPass);

    if (!userOk || !passOk) {
      return res.status(401).json({
        authenticated: false,
        error: 'Invalid admin username or password.',
      });
    }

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
