# Ludo King 3D: Web App (HTML/CSS 3D + Firebase + LiveKit)

Aplikasi permainan **Ludo King 3D** berbasis web statis dengan tampilan papan & dadu **3D HTML/CSS**, identitas **Retro 8-Bit Arcade**, aturan resmi Ludo King, mode **Mabar Online (Firebase Realtime Database)**, **Pass & Play (Lokal)**, **Lawan Komputer (Bot AI)**, **Voice Chat LiveKit SFU**, serta **Profil, Avatar Pixel-Art 2D, Tema, Teman, dan Peringkat (Cloud Firestore)**.

## Fitur Utama
- **Navigasi 4 Tab Mobile-First**: Beranda, Peringkat, Teman, dan Profil (bottom navigation pada layar mobile, navigasi horizontal di desktop, otomatis tersembunyi saat masuk arena permainan).
- **Kesan 3D HTML/CSS**: Papan miring perspektif 3D (`perspective` & `rotateX`), bezel papan berdimensi, pion 3D dengan animasi lompatan per langkah, dan **Dadu Kubus 3D CSS**. Tersedia tombol **3D / 2D** kapan saja.
- **Mabar Online & Mabar Sama Teman (Firebase RTDB)**:
  - Buat room dengan **6-digit Kode Room** atau undang teman online langsung ke room.
  - Waiting Room dengan status *Siap*, kapasitas 2/3/4 pemain, pilih warna pion, **Quick Chat / Emote**, dan **Voice Chat On Mic (LiveKit SFU)**.
- **Mode Lokal & Lawan Komputer**:
  - **Pass & Play** (2-4 pemain di satu perangkat).
  - **Lawan Komputer** (1-3 Bot AI dengan heuristik prioritas Home, makan pion, zona aman, keluar base).
- **Profil, Avatar Pixel-Art 2D & 8 Tema**:
  - Identitas Guest persisten (`browserLocalPersistence` + `authStateReady()`), Player ID, statistik menang-kalah, win rate, achievement, dan riwayat pertandingan.
  - 12 Avatar Pixel-Art 2D (SVG ringan) dan 8 tema tampilan berbasis CSS variables (default **Arcade Midnight**).
- **Audio & Pengaturan**: Musik latar MP3 (`assets/bgm-game.mp3`), SFX tombol MP3, sintesis Web Audio API untuk dadu/langkah/menang, slider volume, gerak otomatis 1 pilihan, dan animasi cepat.

## Cara Menjalankan Secara Lokal
Aplikasi menggunakan ES Modules (`type="module"`), jalankan melalui web server lokal (bukan `file://`):

```bash
# Pilihan 1: Python
python -m http.server 8080

# Pilihan 2: Node.js
npx serve .
```
Lalu buka `http://localhost:8080` di browser.

## Cara Mengaktifkan Firebase (RTDB + Cloud Firestore)
Konfigurasi klien proyek tersimpan di `js/firebase-config.js`.
1. **Authentication**: Aktifkan **Anonymous Sign-In** di Firebase Console.
2. **Realtime Database (Mabar Online, Presence, Undangan Room)**:
   - Aktifkan Realtime Database dan salin isi `database.rules.json` ke tab **Rules** di Firebase Console.
3. **Cloud Firestore (Profil, Teman, Peringkat, Riwayat)**:
   - Buka **Build -> Firestore Database -> Create database** (pilih region Asia Southeast).
   - Salin isi `firestore.rules` ke tab **Rules** di Firebase Console lalu klik **Publish**.
   - *Catatan:* Sebelum Cloud Firestore diaktifkan, aplikasi tetap berjalan mulus dengan fallback penyimpanan lokal di browser untuk Profil, Avatar, Tema, dan Riwayat.

## Cara Mengaktifkan Voice Chat (On Mic dengan LiveKit)
Fitur **On Mic** saat Mabar Online menggunakan **LiveKit SFU** (`js/voice-chat.js`). Token JWT ditandatangani di sisi server agar `API Secret` aman:
- **Vercel / Netlify**: tambahkan Environment Variables `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` (`api/livekit-token.js` / `netlify/functions/livekit-token.js`).
- **GitHub Pages + Cloudflare Worker**: deploy `cloudflare-worker/livekit-token-worker.js` beserta secret yang sama, lalu isi URL Worker di `js/livekit-config.js`.
