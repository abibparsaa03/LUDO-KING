/**
 * Pixel-Art Sticker Pack + Spark-Compatible Multimedia Helpers
 * - 12 built-in crisp pixel-art SVG stickers (zero external network cost)
 * - Favorites & Recent sticker tracking in localStorage
 * - Photo compressor (WebP/JPEG <= 150 KB data URL for Firestore)
 * - Square cropper for Custom Stickers (128x128 WebP/PNG <= 90 KB)
 * - Voice Note MediaRecorder helper (<= 15s, mic requested only when recording starts)
 */

const RECENT_KEY = 'ludo_sticker_recents_v1';
const FAV_KEY = 'ludo_sticker_favs_v1';

export const STICKER_CATEGORIES = [
  { id: 'all', label: 'Semua' },
  { id: 'recent', label: 'Terbaru' },
  { id: 'fav', label: 'Favorit' },
  { id: 'ludo', label: 'Ludo' },
  { id: 'ekspresi', label: 'Ekspresi' },
  { id: 'custom', label: 'Kustom' },
];

export const BUILTIN_STICKERS = [
  { id: 'stk_gg', name: 'GG!', category: 'ludo', bg: '#1c1438', accent: '#ffd23f', badge: 'GG!', icon: 'crown' },
  { id: 'stk_six', name: 'Dapat 6!', category: 'ludo', bg: '#152d1d', accent: '#2dc653', badge: 'ROLL 6', icon: 'dice6' },
  { id: 'stk_makan', name: 'Kena Makan!', category: 'ludo', bg: '#2f1118', accent: '#ef4444', badge: 'BOOM!', icon: 'boom' },
  { id: 'stk_gas', name: 'Gas Mabar', category: 'ludo', bg: '#10243d', accent: '#38bdf8', badge: 'GAS!', icon: 'bolt' },
  { id: 'stk_safe', name: 'Zona Aman', category: 'ludo', bg: '#261f0d', accent: '#ffd23f', badge: 'SAFE', icon: 'star' },
  { id: 'stk_home', name: 'Masuk Home', category: 'ludo', bg: '#1c1438', accent: '#4ade80', badge: 'HOME!', icon: 'trophy' },
  { id: 'stk_haha', name: 'Ngakak', category: 'ekspresi', bg: '#2b1c0e', accent: '#fb923c', badge: 'HAHA', icon: 'laugh' },
  { id: 'stk_ampun', name: 'Ampun Bos', category: 'ekspresi', bg: '#24132d', accent: '#c084fc', badge: 'AMPUN', icon: 'sweat' },
  { id: 'stk_kaget', name: 'Waduh!', category: 'ekspresi', bg: '#2b1218', accent: '#f43f5e', badge: 'WADUH', icon: 'shock' },
  { id: 'stk_mantap', name: 'Mantap!', category: 'ekspresi', bg: '#0f281e', accent: '#34d399', badge: 'NICE!', icon: 'thumb' },
  { id: 'stk_sabar', name: 'Tunggu Ya', category: 'ekspresi', bg: '#132238', accent: '#60a5fa', badge: 'WAIT', icon: 'clock' },
  { id: 'stk_tidur', name: 'Lama Nih', category: 'ekspresi', bg: '#1c192b', accent: '#a78bfa', badge: 'ZZZ', icon: 'sleep' },
];

const ICON_SHAPES = {
  crown: '<rect x="5" y="11" width="14" height="5" fill="#ffd23f"/><rect x="5" y="7" width="3" height="4" fill="#ffd23f"/><rect x="10" y="6" width="4" height="5" fill="#ffd23f"/><rect x="16" y="7" width="3" height="4" fill="#ffd23f"/><rect x="7" y="13" width="2" height="2" fill="#e63946"/><rect x="11" y="13" width="2" height="2" fill="#3a86ff"/><rect x="15" y="13" width="2" height="2" fill="#2dc653"/>',
  dice6: '<rect x="5" y="5" width="14" height="14" rx="2" fill="#fff6e0" stroke="#090517" stroke-width="1.5"/><rect x="8" y="8" width="2" height="2" fill="#090517"/><rect x="14" y="8" width="2" height="2" fill="#090517"/><rect x="8" y="11" width="2" height="2" fill="#090517"/><rect x="14" y="11" width="2" height="2" fill="#090517"/><rect x="8" y="14" width="2" height="2" fill="#090517"/><rect x="14" y="14" width="2" height="2" fill="#090517"/>',
  boom: '<polygon points="12,3 14,9 20,7 16,12 21,16 14,15 12,21 10,15 3,16 8,12 4,7 10,9" fill="#ef4444"/><polygon points="12,7 14,11 17,12 14,14 12,17 10,14 7,12 10,11" fill="#ffd23f"/>',
  bolt: '<polygon points="13,3 6,13 11,13 10,21 18,10 13,10" fill="#ffd23f"/>',
  star: '<polygon points="12,4 14.5,9.2 20,10 16,14 17,19.5 12,16.8 7,19.5 8,14 4,10 9.5,9.2" fill="#ffd23f"/>',
  trophy: '<rect x="7" y="5" width="10" height="7" fill="#ffd23f"/><rect x="9" y="12" width="6" height="3" fill="#f59e0b"/><rect x="11" y="15" width="2" height="3" fill="#ffd23f"/><rect x="8" y="18" width="8" height="2" fill="#ffd23f"/>',
  laugh: '<rect x="5" y="5" width="14" height="14" fill="#ffd23f"/><rect x="8" y="9" width="3" height="2" fill="#090517"/><rect x="13" y="9" width="3" height="2" fill="#090517"/><rect x="8" y="13" width="8" height="4" fill="#090517"/><rect x="9" y="14" width="6" height="2" fill="#ef4444"/>',
  sweat: '<rect x="5" y="5" width="14" height="14" fill="#ffd23f"/><rect x="8" y="9" width="2" height="2" fill="#090517"/><rect x="14" y="9" width="2" height="2" fill="#090517"/><rect x="9" y="14" width="6" height="2" fill="#090517"/><rect x="17" y="6" width="3" height="4" fill="#38bdf8"/>',
  shock: '<rect x="5" y="5" width="14" height="14" fill="#fb923c"/><rect x="8" y="8" width="3" height="3" fill="#ffffff"/><rect x="13" y="8" width="3" height="3" fill="#ffffff"/><rect x="9" y="9" width="1" height="1" fill="#090517"/><rect x="14" y="9" width="1" height="1" fill="#090517"/><rect x="10" y="13" width="4" height="4" fill="#090517"/>',
  thumb: '<rect x="10" y="5" width="4" height="6" fill="#ffd23f"/><rect x="7" y="11" width="11" height="7" fill="#ffd23f"/><rect x="5" y="11" width="3" height="7" fill="#38bdf8"/>',
  clock: '<rect x="5" y="5" width="14" height="14" fill="#e2e8f0"/><rect x="7" y="7" width="10" height="10" fill="#132238"/><rect x="11" y="8" width="2" height="5" fill="#ffd23f"/><rect x="11" y="11" width="5" height="2" fill="#38bdf8"/>',
  sleep: '<rect x="5" y="6" width="14" height="13" fill="#c4b5fd"/><rect x="7" y="11" width="4" height="2" fill="#090517"/><rect x="13" y="11" width="4" height="2" fill="#090517"/><rect x="10" y="15" width="4" height="2" fill="#090517"/>',
};

export function renderBuiltinStickerSvg(stickerId, size = 76) {
  const s = BUILTIN_STICKERS.find((item) => item.id === stickerId) || BUILTIN_STICKERS[0];
  const shape = ICON_SHAPES[s.icon] || ICON_SHAPES.crown;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 28" width="${size}" height="${Math.round(size * 1.15)}" shape-rendering="crispEdges" aria-hidden="true"><rect x="1" y="1" width="22" height="26" rx="2" fill="${s.bg}" stroke="${s.accent}" stroke-width="2"/>${shape}<rect x="2" y="21" width="20" height="5" fill="${s.accent}"/><text x="12" y="25" text-anchor="middle" font-family="monospace" font-weight="900" font-size="4.2" fill="#090517">${s.badge}</text></svg>`;
}

export function getRecentStickers() {
  try {
    const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function recordRecentSticker(id) {
  if (!id) return;
  const list = [id, ...getRecentStickers().filter((x) => x !== id)].slice(0, 12);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {}
}

export function getFavoriteStickers() {
  try {
    const arr = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function toggleFavoriteSticker(id) {
  const current = new Set(getFavoriteStickers());
  if (current.has(id)) current.delete(id);
  else current.add(id);
  const next = Array.from(current);
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

// ==================== IMAGE COMPRESSION & STICKER CROPPER ====================
export function compressImageFile(file, { maxDim = 720, maxBytes = 150000, squareCrop = false } = {}) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type?.startsWith('image/')) {
      reject(new Error('Pilih file gambar yang valid (JPG, PNG, atau WebP).'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      reject(new Error('File gambar terlalu besar (maks 10 MB sebelum kompresi).'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak dapat diproses.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas tidak didukung browser ini.'));
          return;
        }

        let sx = 0;
        let sy = 0;
        let sw = img.width;
        let sh = img.height;
        let dw = img.width;
        let dh = img.height;

        if (squareCrop) {
          const side = Math.min(img.width, img.height);
          sx = Math.floor((img.width - side) / 2);
          sy = Math.floor((img.height - side) / 2);
          sw = side;
          sh = side;
          dw = maxDim;
          dh = maxDim;
        } else if (dw > maxDim || dh > maxDim) {
          const ratio = Math.min(maxDim / dw, maxDim / dh);
          dw = Math.max(1, Math.round(dw * ratio));
          dh = Math.max(1, Math.round(dh * ratio));
        }

        canvas.width = dw;
        canvas.height = dh;
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

        const mime = 'image/webp';
        let quality = 0.78;
        let dataUrl = canvas.toDataURL(mime, quality);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }

        while (dataUrl.length > maxBytes * 1.37 && quality > 0.28) {
          quality -= 0.12;
          dataUrl = canvas.toDataURL(dataUrl.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg', quality);
        }

        if (dataUrl.length > maxBytes * 1.6) {
          reject(new Error('Gambar masih terlalu besar setelah kompresi. Gunakan foto beresolusi lebih kecil.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ==================== VOICE NOTE RECORDER (MAX 15s, EXPLICIT MIC PERMISSION) ====================
export class VoiceNoteRecorder {
  constructor() {
    this.mediaRecorder = null;
    this.stream = null;
    this.chunks = [];
    this.startedAt = 0;
    this.timerId = null;
    this.maxSeconds = 15;
  }

  isSupported() {
    return Boolean(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined');
  }

  async start({ onTick, onAutoStop } = {}) {
    if (!this.isSupported()) {
      throw new Error('Browser ini tidak mendukung perekaman voice note.');
    }
    this.stopAndDiscard();

    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
      ? 'audio/webm'
      : '';

    this.chunks = [];
    this.startedAt = Date.now();
    this.mediaRecorder = mimeType
      ? new MediaRecorder(this.stream, { mimeType, audioBitsPerSecond: 24000 })
      : new MediaRecorder(this.stream);

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };

    this.mediaRecorder.start(250);
    this.timerId = setInterval(() => {
      const elapsed = Math.floor((Date.now() - this.startedAt) / 1000);
      onTick?.(elapsed);
      if (elapsed >= this.maxSeconds) {
        onAutoStop?.();
      }
    }, 250);
  }

  stop() {
    return new Promise((resolve, reject) => {
      clearInterval(this.timerId);
      this.timerId = null;
      if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') {
        this._releaseStream();
        reject(new Error('Tidak ada rekaman aktif.'));
        return;
      }

      const durationSec = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));
      const rec = this.mediaRecorder;
      rec.onstop = () => {
        this._releaseStream();
        const blob = new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' });
        this.chunks = [];
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Gagal memproses rekaman audio.'));
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          if (dataUrl.length > 340000) {
            reject(new Error('Rekaman terlalu besar untuk dikirim (maks 15 detik).'));
            return;
          }
          resolve({ dataUrl, durationSec });
        };
        reader.readAsDataURL(blob);
      };
      rec.stop();
    });
  }

  stopAndDiscard() {
    clearInterval(this.timerId);
    this.timerId = null;
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.onstop = null;
        this.mediaRecorder.stop();
      } catch {}
    }
    this.mediaRecorder = null;
    this.chunks = [];
    this._releaseStream();
  }

  _releaseStream() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  }
}
