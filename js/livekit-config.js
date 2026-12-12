/**
 * Konfigurasi LiveKit Voice Chat (JANGAN taruh API Secret di file ini).
 *
 * Untuk GitHub Pages (static hosting):
 * 1. Deploy file cloudflare-worker/livekit-token-worker.js ke Cloudflare Workers (gratis).
 * 2. Ganti tokenEndpoint di bawah dengan URL Worker kamu, misalnya:
 *    tokenEndpoint: 'https://ludo-token.namakamu.workers.dev'
 *
 * Jika deploy ke Vercel / Netlify, biarkan tokenEndpoint = '/api/livekit-token'.
 */
export const LIVEKIT_CONFIG = {
  wsUrl: 'wss://ludo-king-pawngnvf.livekit.cloud',
  tokenEndpoint: '/api/livekit-token',
};
