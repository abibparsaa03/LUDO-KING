/**
 * Konfigurasi LiveKit Voice Chat (JANGAN taruh API Secret di file ini).
 *
 * - Saat dibuka di Vercel (*.vercel.app), otomatis memakai endpoint origin yang sama ('/api/livekit-token').
 * - Saat dibuka di GitHub Pages (github.io) atau lokal, otomatis meminta token ke backend Vercel
 *   sehingga API Secret tetap tersimpan aman hanya di Environment Variables Vercel.
 */
const VERCEL_TOKEN_ENDPOINT = 'https://ludo-kingsaa.vercel.app/api/livekit-token';

export const LIVEKIT_CONFIG = {
  wsUrl: 'wss://ludo-king-pawngnvf.livekit.cloud',
  tokenEndpoint:
    typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app')
      ? '/api/livekit-token'
      : VERCEL_TOKEN_ENDPOINT,
};
