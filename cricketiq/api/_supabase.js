const crypto = require('node:crypto');

const COOKIE_NAME = 'ciq_admin_session';
const STORAGE_BUCKET = 'match-reports';

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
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

function verifyAdminRequest(req) {
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.BIGBALLS_API_KEY || '';
  if (!secret) {
    return null;
  }
  const cookies = parseCookies(req.headers && req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  if (!token || !token.includes('.')) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [payloadB64, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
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

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) {
    return null;
  }
  return { url, serviceKey };
}

async function supabaseRest(path, options = {}) {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    return { ok: false, status: 503, data: null, error: 'Supabase is not configured.' };
  }

  const headers = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  const response = await fetch(`${cfg.url}/rest/v1/${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const msg =
      data && typeof data === 'object' && (data.message || data.error_description || data.error)
        ? data.message || data.error_description || data.error
        : `Supabase error (HTTP ${response.status})`;
    return { ok: false, status: response.status, data, error: msg };
  }

  return { ok: true, status: response.status, data, error: null };
}

async function supabaseStorage(path, options = {}) {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    return { ok: false, status: 503, data: null, error: 'Supabase is not configured.' };
  }

  const headers = {
    apikey: cfg.serviceKey,
    Authorization: `Bearer ${cfg.serviceKey}`,
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  const response = await fetch(`${cfg.url}/storage/v1/${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const msg =
      data && typeof data === 'object' && (data.message || data.error)
        ? data.message || data.error
        : `Supabase storage error (HTTP ${response.status})`;
    return { ok: false, status: response.status, data, error: msg };
  }

  return { ok: true, status: response.status, data, error: null };
}

function readRawBody(req, maxBytes = 65536) {
  if (typeof req.body === 'string') {
    return Promise.resolve(req.body);
  }
  if (Buffer.isBuffer(req.body)) {
    return Promise.resolve(req.body.toString('utf8'));
  }
  if (req.body && typeof req.body === 'object') {
    return Promise.resolve(JSON.stringify(req.body));
  }
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) {
        resolve(raw);
      }
    });
    req.on('end', () => resolve(raw));
    req.on('error', () => resolve(''));
  });
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  const raw = await readRawBody(req);
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function buildAbsoluteStorageUrl(relativeOrSignedUrl) {
  const cfg = getSupabaseConfig();
  if (!cfg || !relativeOrSignedUrl) return '';
  if (/^https?:\/\//i.test(relativeOrSignedUrl)) {
    return relativeOrSignedUrl;
  }
  const path = relativeOrSignedUrl.startsWith('/') ? relativeOrSignedUrl : `/${relativeOrSignedUrl}`;
  if (path.startsWith('/storage/v1/')) {
    return `${cfg.url}${path}`;
  }
  return `${cfg.url}/storage/v1${path}`;
}

module.exports = {
  STORAGE_BUCKET,
  safeEqual,
  verifyAdminRequest,
  getSupabaseConfig,
  supabaseRest,
  supabaseStorage,
  readRawBody,
  readJsonBody,
  buildAbsoluteStorageUrl,
};
