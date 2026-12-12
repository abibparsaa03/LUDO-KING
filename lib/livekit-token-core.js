const crypto = require('crypto');

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

/**
 * Create a LiveKit-compatible HS256 JWT Access Token without external dependencies.
 */
function createLiveKitToken({ apiKey, apiSecret, room, identity, name, ttlSeconds = 6 * 3600 }) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: apiKey,
      sub: identity,
      name: name || identity,
      nbf: now - 5,
      exp: now + ttlSeconds,
      video: {
        roomJoin: true,
        room,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
      },
    })
  );

  const signingInput = `${header}.${payload}`;
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', apiSecret).update(signingInput).digest()
  );
  return `${signingInput}.${signature}`;
}

function sanitizeParam(val, maxLen = 80) {
  return String(val || '').trim().slice(0, maxLen);
}

/**
 * Shared handler logic for Vercel & Netlify serverless token endpoints.
 */
function handleTokenRequest(params = {}, env = process.env) {
  const apiKey = sanitizeParam(env.LIVEKIT_API_KEY, 128);
  const apiSecret = sanitizeParam(env.LIVEKIT_API_SECRET, 256);
  const wsUrl = sanitizeParam(env.LIVEKIT_WS_URL || env.LIVEKIT_URL, 256);

  if (!apiKey || !apiSecret) {
    return {
      status: 500,
      body: {
        error: 'Server belum dikonfigurasi: isi LIVEKIT_API_KEY dan LIVEKIT_API_SECRET di Environment Variables.',
      },
    };
  }

  const room = sanitizeParam(params.room, 64);
  const uid = sanitizeParam(params.uid, 64);
  const name = sanitizeParam(params.name, 40) || 'Pemain';

  if (!room || !uid) {
    return {
      status: 400,
      body: { error: 'Parameter room dan uid wajib diisi.' },
    };
  }

  if (!/^LUDO_[A-Z0-9]{4,8}$/.test(room) || !/^[A-Za-z0-9_-]{4,64}$/.test(uid)) {
    return {
      status: 400,
      body: { error: 'Format room atau uid tidak valid.' },
    };
  }

  const token = createLiveKitToken({
    apiKey,
    apiSecret,
    room,
    identity: uid,
    name,
  });

  return {
    status: 200,
    body: {
      token,
      wsUrl,
    },
  };
}

module.exports = {
  createLiveKitToken,
  handleTokenRequest,
};
