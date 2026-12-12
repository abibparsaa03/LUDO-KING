# Ludo King 3D — Web App (HTML CSS 3D + Firebase)

Aplikasi permainan **Ludo King** berbasis web dengan tampilan papan & dadu **3D HTML/CSS**, aturan resmi Ludo King, mode **Mabar Online (Firebase Realtime Database)**, **Pass & Play (Lokal)**, dan **Lawan Bot AI**.

## Fitur Utama
- **Kesan 3D HTML/CSS**: Papan miring perspektif 3D (`perspective` & `rotateX`), bezel papan berdimensi, pion 3D dengan animasi lompatan per langkah, dan **Dadu Kubus 3D CSS** yang berputar saat dilempar. Tersedia tombol **3D / 2D** untuk ganti sudut pandang kapan saja.
- **Mabar Online (Firebase)**:
  - Buat room dan dapatkan **6-digit Kode Room** untuk dibagikan ke teman.
  - Lobby tunggu (Waiting Room) dengan status *Siap Main*, pilih kapasitas 2/3/4 pemain, sinkronisasi giliran real-time, dan **Quick Chat / Emote**.
- **Mode Lokal & Lawan Bot**:
  - **Pass & Play** (2–4 pemain di satu perangkat).
  - **Lawan Komputer** (1–3 Bot AI yang memprioritaskan masuk Home, memakan pion lawan, dan keluar base).
- **Peraturan Resmi Ludo King**:
  - Wajib angka **6** untuk keluar dari kandang (Base).
  - Bonus lemparan saat mendapat angka **6**, memakan pion lawan, atau memasukkan pion ke **Home**.
  - Angka **6 tiga kali berturut-turut** otomatis menghanguskan giliran.
  - **Zona Aman (★)** pada kotak bintang dan kotak Start tiap warna.
  - Wajib angka dadu **pas/tepat** untuk masuk ke segitiga pusat (Home).
- **Pengaturan & Suara**: Efek suara sintesis Web Audio API (tanpa file audio eksternal), gerak otomatis jika hanya 1 pilihan, dan animasi cepat.

## Cara Menjalankan Secara Lokal
Karena aplikasi menggunakan ES Modules (`type="module"`), jalankan melalui web server lokal (bukan `file://`):

```bash
# Pilihan 1: menggunakan Node.js
npx serve .

# Pilihan 2: menggunakan Python
python -m http.server 8080
```
Lalu buka `http://localhost:8080` (atau port yang tampil) di browser.

## Cara Mengaktifkan Mabar Online (Firebase)
1. Buka [Firebase Console](https://console.firebase.google.com/) dan buat project baru.
2. Aktifkan **Build → Realtime Database** (pilih *Start in test mode* untuk pengujian cepat, atau atur rules pada path `ludo_rooms`).
3. Buka **Project Settings → General → Your apps → Web App (`</>`)** dan salin objek `firebaseConfig` (pastikan memiliki `apiKey` dan `databaseURL`).
4. Anda bisa langsung menempelkan JSON `firebaseConfig` tersebut di aplikasi lewat tombol **🔥 Firebase** di pojok kanan atas halaman utama, **atau** mengisinya di `js/firebase-config.js`.

## Cara Mengaktifkan Voice Chat (On Mic dengan LiveKit)
Fitur **On Mic** saat Mabar Online menggunakan **LiveKit SFU** (`js/voice-chat.js`). Karena LiveKit membutuhkan JWT token yang ditandatangani dengan `API Secret` (tidak boleh ditaruh di file frontend GitHub), pilih salah satu opsi server token gratis berikut:

### Opsi A: Hosting di GitHub Pages (pakai Cloudflare Worker gratis)
1. Buat project gratis di [LiveKit Cloud](https://cloud.livekit.io/), lalu salin `WebSocket URL` (`wss://...livekit.cloud`), `API Key`, dan `API Secret`.
2. Buka [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages → Create → Create Worker**, lalu salin-tempel isi file `cloudflare-worker/livekit-token-worker.js` dan klik **Deploy**.
3. Di menu **Settings → Variables and Secrets** pada Worker tersebut, tambahkan:
   - `LIVEKIT_API_KEY`
   - `LIVEKIT_API_SECRET`
   - `LIVEKIT_URL` = `wss://nama-project-kamu.livekit.cloud`
4. Salin URL Worker (contoh: `https://ludo-token.username.workers.dev`) dan masukkan ke `tokenEndpoint` di `js/livekit-config.js`.

### Opsi B: Hosting di Vercel / Netlify
1. Di dashboard **Vercel** atau **Netlify**, tambahkan 3 **Environment Variables**: `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`.
2. Deploy project ini (endpoint `/api/livekit-token` otomatis aktif via `api/livekit-token.js` atau `netlify/functions/livekit-token.js`).
