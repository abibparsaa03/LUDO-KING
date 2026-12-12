/**
 * Cloudflare Worker untuk generate token LiveKit (Gratis untuk GitHub Pages).
 *
 * Cara pasang di Cloudflare Dashboard (tanpa terminal):
 * 1. Buka https://dash.cloudflare.com -> Workers & Pages -> Create -> Create Worker
 * 2. Paste seluruh isi file ini, lalu klik Deploy.
 * 3. Masuk ke Settings -> Variables and Secrets -> tambahkan:
 *    - LIVEKIT_API_KEY (Text / Secret)
 *    - LIVEKIT_API_SECRET (Secret)
 *    - LIVEKIT_URL = wss://ludo-king-pawngnvf.livekit.cloud (opsional)
 * 4. Salin URL Worker (contoh: https://ludo-token.username.workers.dev)
 *    lalu isi ke tokenEndpoint di js/livekit-config.js.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
};

function base64UrlEncode(bytesOrString) {
  const bytes =
    typeof bytesOrString === 'string'
      ? new TextEncoder().encode(bytesOrString)
      : new Uint8Array(bytesOrString);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function createLiveKitToken({ apiKey, apiSecret, room, identity, name, ttlSeconds = 6 * 3600 }) {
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
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(apiSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== 'GET') {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: CORS_HEADERS,
      });
    }

    const apiKey = String(env.LIVEKIT_API_KEY || '').trim();
    const apiSecret = String(env.LIVEKIT_API_SECRET || '').trim();
    const wsUrl = String(env.LIVEKIT_WS_URL || env.LIVEKIT_URL || '').trim();

    if (!apiKey || !apiSecret) {
      return new Response(
        JSON.stringify({ error: 'Secret LIVEKIT_API_KEY / LIVEKIT_API_SECRET belum diisi di Worker.' }),
        { status: 500, headers: CORS_HEADERS }
      );
    }

    const url = new URL(request.url);
    const room = String(url.searchParams.get('room') || '').trim().slice(0, 64);
    const uid = String(url.searchParams.get('uid') || '').trim().slice(0, 64);
    const name = String(url.searchParams.get('name') || 'Pemain').trim().slice(0, 40) || 'Pemain';

    if (!room || !uid) {
      return new Response(JSON.stringify({ error: 'Parameter room dan uid wajib diisi.' }), {
        status: 400,
        headers: CORS_HEADERS,
      });
    }

    if (!/^LUDO_[A-Z0-9]{4,8}$/.test(room) || !/^[A-Za-z0-9_-]{4,64}$/.test(uid)) {
      return new Response(JSON.stringify({ error: 'Format room atau uid tidak valid.' }), {
        status: 400,
        headers: CORS_HEADERS,
      });
    }

    const token = await createLiveKitToken({
      apiKey,
      apiSecret,
      room,
      identity: uid,
      name,
    });

    return new Response(JSON.stringify({ token, wsUrl }), {
      status: 200,
      headers: CORS_HEADERS,
    });
  },
};
