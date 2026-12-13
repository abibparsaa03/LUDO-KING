/**
 * Firebase Realtime Database & Auth Service for Ludo King 3D
 * - Persistent Guest Auth (browserLocalPersistence + authStateReady)
 * - Live Multiplayer Rooms (rooms/{code})
 * - Realtime Presence (presence/{uid} with onDisconnect)
 * - Live Room Invites (roomInvites/{uid})
 */

import { getFirebaseConfig } from './firebase-config.js';
import { COLORS, getActiveColors, createInitialGameState } from './ludo-engine.js';

export const FB_APP_URL = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
export const FB_AUTH_URL = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
export const FB_DB_URL = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';
export const FB_FIRESTORE_URL = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

class FirebaseService {
  constructor() {
    this.app = null;
    this.auth = null;
    this.fbAuth = null;
    this.db = null;
    this.fbDb = null;
    this.roomUnsub = null;
    this.invitesUnsub = null;
    this.matchmakingUnsub = null;
    this.presenceUnsubs = new Map();
    this.uid = null;
    this._sdkPromise = null;
    this._presenceRef = null;
  }

  isConfigured() {
    return Boolean(getFirebaseConfig());
  }

  async _ensureSdk() {
    const config = getFirebaseConfig();
    if (!config) {
      throw new Error('Firebase belum dikonfigurasi.');
    }
    if (this.app && this.auth && this.db) return true;
    if (this._sdkPromise) return this._sdkPromise;

    this._sdkPromise = (async () => {
      const [{ initializeApp, getApps }, fbAuth, fbDb] = await Promise.all([
        import(FB_APP_URL),
        import(FB_AUTH_URL),
        import(FB_DB_URL),
      ]);

      const existing = getApps();
      this.app = existing.length ? existing[0] : initializeApp(config);
      this.auth = fbAuth.getAuth(this.app);
      this.fbAuth = fbAuth;

      // Persistence resmi Firebase Auth agar sesi returning device dipulihkan otomatis.
      try {
        await fbAuth.setPersistence(this.auth, fbAuth.browserLocalPersistence);
      } catch {
        // Fallback jika browser membatasi storage (mode privat ketat)
      }

      if (typeof this.auth.authStateReady === 'function') {
        await this.auth.authStateReady();
      } else {
        await new Promise((resolve) => {
          const unsub = fbAuth.onAuthStateChanged(this.auth, () => {
            unsub();
            resolve();
          });
        });
      }

      this.db = fbDb.getDatabase(this.app);
      this.fbDb = fbDb;
      return true;
    })();

    try {
      return await this._sdkPromise;
    } catch (err) {
      this._sdkPromise = null;
      throw err;
    }
  }

  /**
   * Memeriksa apakah browser ini sudah memiliki sesi anonymous yang valid
   * TANPA membuat akun baru secara otomatis (Revision 12).
   */
  async checkExistingSession() {
    await this._ensureSdk();
    if (this.auth.currentUser) {
      this.uid = this.auth.currentUser.uid;
      this._setupPresence('online', null);
      return { restored: true, uid: this.uid };
    }
    this.uid = null;
    return { restored: false, uid: null };
  }

  /**
   * Memulai sesi Guest hanya setelah pengguna menekan tombol "Masuk sebagai Tamu".
   */
  async signInAsGuest() {
    await this._ensureSdk();
    if (!this.auth.currentUser) {
      const cred = await this.fbAuth.signInAnonymously(this.auth);
      this.uid = cred.user.uid;
    } else {
      this.uid = this.auth.currentUser.uid;
    }
    this._setupPresence('online', null);
    return this.uid;
  }

  async init() {
    const res = await this.checkExistingSession();
    if (!res.restored || !this.uid) {
      throw new Error('Sesi Guest belum aktif. Silakan masuk sebagai Tamu terlebih dahulu.');
    }
    return true;
  }

  async getIdToken() {
    if (!this.auth?.currentUser) return null;
    try {
      return await this.auth.currentUser.getIdToken();
    } catch {
      return null;
    }
  }

  resetConnection() {
    this.unsubscribeRoom();
    this.unsubscribeInvites();
    this.cancelMatchmaking().catch(() => {});
    this.clearPresenceSubscriptions();
    this.db = null;
    this.app = null;
    this.auth = null;
    this.fbAuth = null;
    this.uid = null;
    this._sdkPromise = null;
  }

  // ==================== PRESENCE (RTDB) ====================
  _setupPresence(state = 'online', roomCode = null) {
    if (!this.db || !this.fbDb || !this.uid) return;
    try {
      const pRef = this.fbDb.ref(this.db, `presence/${this.uid}`);
      this._presenceRef = pRef;
      const connectedRef = this.fbDb.ref(this.db, '.info/connected');
      this.fbDb.onValue(connectedRef, (snap) => {
        if (!snap.val()) return;
        this.fbDb
          .onDisconnect(pRef)
          .set({
            state: 'offline',
            roomCode: null,
            lastChanged: Date.now(),
          })
          .catch(() => {});
        this.fbDb
          .set(pRef, {
            state,
            roomCode,
            lastChanged: Date.now(),
          })
          .catch(() => {});
      });
    } catch {
      // Presence bersifat non-kritis agar tidak mengganggu gameplay utama
    }
  }

  updatePresence(state = 'online', roomCode = null) {
    if (!this.db || !this.fbDb || !this.uid) return;
    this.fbDb
      .set(this.fbDb.ref(this.db, `presence/${this.uid}`), {
        state,
        roomCode: roomCode || null,
        lastChanged: Date.now(),
      })
      .catch(() => {});
  }

  subscribePresence(targetUid, callback) {
    if (!this.db || !this.fbDb || !targetUid) return () => {};
    if (this.presenceUnsubs.has(targetUid)) {
      this.presenceUnsubs.get(targetUid)();
    }
    const ref = this.fbDb.ref(this.db, `presence/${targetUid}`);
    const unsub = this.fbDb.onValue(
      ref,
      (snap) => {
        callback(snap.exists() ? snap.val() : { state: 'offline', roomCode: null });
      },
      () => callback({ state: 'offline', roomCode: null })
    );
    this.presenceUnsubs.set(targetUid, unsub);
    return unsub;
  }

  clearPresenceSubscriptions() {
    this.presenceUnsubs.forEach((unsub) => {
      try {
        unsub();
      } catch {}
    });
    this.presenceUnsubs.clear();
  }

  // ==================== ROOM INVITES (RTDB) ====================
  async sendRoomInvite(targetUid, { fromName, fromAvatarId, roomCode }) {
    await this.init();
    if (!targetUid || !roomCode) throw new Error('Data undangan tidak lengkap.');
    const inviteId = `${this.uid}_${roomCode}`;
    const now = Date.now();
    await this.fbDb.set(this.fbDb.ref(this.db, `roomInvites/${targetUid}/${inviteId}`), {
      id: inviteId,
      fromUid: this.uid,
      fromName: fromName || 'Pemain',
      fromAvatarId: fromAvatarId || 'crown_gold',
      roomCode,
      status: 'pending',
      createdAt: now,
      expiresAt: now + 3 * 60 * 1000,
    });
    return inviteId;
  }

  subscribeInvites(callback) {
    this.unsubscribeInvites();
    if (!this.db || !this.fbDb || !this.uid) return;
    const ref = this.fbDb.ref(this.db, `roomInvites/${this.uid}`);
    this.invitesUnsub = this.fbDb.onValue(
      ref,
      (snap) => {
        const val = snap.exists() ? snap.val() : {};
        const now = Date.now();
        const active = Object.values(val)
          .filter((inv) => inv && inv.status === 'pending' && (!inv.expiresAt || inv.expiresAt > now))
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        callback(active);
      },
      () => callback([])
    );
  }

  unsubscribeInvites() {
    if (this.invitesUnsub) {
      this.invitesUnsub();
      this.invitesUnsub = null;
    }
  }

  async dismissRoomInvite(inviteId) {
    if (!this.db || !this.fbDb || !this.uid || !inviteId) return;
    await this.fbDb.remove(this.fbDb.ref(this.db, `roomInvites/${this.uid}/${inviteId}`));
  }

  // ==================== ONLINE ROOMS (RTDB) ====================
  _roomRef(code) {
    return this.fbDb.ref(this.db, `rooms/${code}`);
  }

  _generateCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 6; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  }

  async createRoom(playerName, avatarId = 'crown_gold') {
    await this.init();
    const code = this._generateCode();
    const roomData = {
      code,
      hostUid: this.uid,
      maxPlayers: 4,
      status: 'waiting', // 'waiting' | 'playing'
      createdAt: Date.now(),
      seats: {
        [this.uid]: {
          uid: this.uid,
          name: playerName || 'Host',
          avatarId,
          color: 'red',
          ready: true,
          joinedAt: Date.now(),
        },
      },
      emote: null,
      gameState: null,
    };

    await this.fbDb.set(this._roomRef(code), roomData);
    this.updatePresence('in_room', code);
    return code;
  }

  async joinRoom(code, playerName, avatarId = 'crown_gold') {
    await this.init();
    const cleanCode = code.trim().toUpperCase();
    const snap = await this.fbDb.get(this._roomRef(cleanCode));
    if (!snap.exists()) {
      throw new Error(`Room "${cleanCode}" tidak ditemukan.`);
    }
    const room = snap.val();
    const seats = room.seats || {};

    if (!seats[this.uid]) {
      if (room.status !== 'waiting') {
        throw new Error('Permainan di room ini sudah dimulai.');
      }
      if (Object.keys(seats).length >= (room.maxPlayers || 4)) {
        throw new Error('Room sudah penuh.');
      }
      const usedColors = new Set(Object.values(seats).map((s) => s.color).filter(Boolean));
      const freeColor = COLORS.find((c) => !usedColors.has(c)) || COLORS[Object.keys(seats).length % 4];
      await this.fbDb.set(
        this.fbDb.ref(this.db, `rooms/${cleanCode}/seats/${this.uid}`),
        {
          uid: this.uid,
          name: playerName || 'Pemain',
          avatarId,
          color: freeColor,
          ready: false,
          joinedAt: Date.now(),
        }
      );
    }

    this.updatePresence('in_room', cleanCode);
    return cleanCode;
  }

  subscribeRoom(code, callback) {
    this.unsubscribeRoom();
    const rRef = this._roomRef(code);
    this.roomUnsub = this.fbDb.onValue(rRef, (snapshot) => {
      callback(snapshot.exists() ? snapshot.val() : null);
    });
  }

  unsubscribeRoom() {
    if (this.roomUnsub) {
      this.roomUnsub();
      this.roomUnsub = null;
    }
  }

  async setMaxPlayers(code, count) {
    await this.fbDb.update(this._roomRef(code), { maxPlayers: count });
  }

  async setReady(code, ready) {
    await this.fbDb.update(
      this.fbDb.ref(this.db, `rooms/${code}/seats/${this.uid}`),
      { ready }
    );
  }

  async setSeatColor(code, color) {
    await this.fbDb.update(
      this.fbDb.ref(this.db, `rooms/${code}/seats/${this.uid}`),
      { color }
    );
  }

  async leaveRoom(code) {
    this.updatePresence('online', null);
    if (!this.db || !code) return;
    this.unsubscribeRoom();
    await this.fbDb.remove(
      this.fbDb.ref(this.db, `rooms/${code}/seats/${this.uid}`)
    );
  }

  async startOnlineGame(code, room) {
    const seatsList = Object.values(room.seats || {}).sort((a, b) => a.joinedAt - b.joinedAt);
    if (seatsList.length < 2) {
      throw new Error('Minimal butuh 2 pemain untuk mulai.');
    }

    const fallbackColors = getActiveColors(seatsList.length);
    const assigned = new Set();
    const playersConfig = seatsList.map((seat) => {
      let chosen = seat.color;
      if (!COLORS.includes(chosen) || assigned.has(chosen)) {
        chosen = fallbackColors.find((c) => !assigned.has(c)) || COLORS.find((c) => !assigned.has(c));
      }
      assigned.add(chosen);
      return {
        color: chosen,
        name: seat.name,
        avatarId: seat.avatarId || 'crown_gold',
        isBot: false,
        uid: seat.uid,
      };
    });

    const gameState = createInitialGameState(playersConfig);
    await this.fbDb.update(this._roomRef(code), {
      status: 'playing',
      gameState,
    });
  }

  async updateGameState(code, gameState) {
    await this.fbDb.update(this._roomRef(code), { gameState });
  }

  async sendEmote(code, playerName, msg) {
    if (!this.db || !code) return;
    await this.fbDb.update(this._roomRef(code), {
      emote: {
        id: Date.now() + Math.random(),
        sender: playerName,
        msg,
      },
    });
  }

  // ==================== QUICK MATCHMAKING (RTDB) ====================
  async startMatchmaking({ playerName, avatarId = 'crown_gold', onMatched }) {
    await this.init();
    await this.cancelMatchmaking();

    const queueRef = this.fbDb.ref(this.db, 'matchmaking');
    const snap = await this.fbDb.get(queueRef);
    const now = Date.now();
    const entries = snap.exists() ? Object.values(snap.val() || {}) : [];

    // Cari lawan aktif yang menunggu dalam 45 detik terakhir
    const opponent = entries
      .filter(
        (e) =>
          e &&
          e.uid &&
          e.uid !== this.uid &&
          e.status === 'searching' &&
          now - (e.joinedAt || 0) < 45000
      )
      .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0))[0];

    if (opponent) {
      const code = await this.createRoom(playerName, avatarId);
      await this.setMaxPlayers(code, 2);
      await this.fbDb.update(this.fbDb.ref(this.db, `matchmaking/${opponent.uid}`), {
        status: 'matched',
        roomCode: code,
        matchedBy: this.uid,
        matchedAt: Date.now(),
      });
      return { matched: true, roomCode: code };
    }

    // Tidak ada lawan menunggu: daftarkan diri ke antrean + onDisconnect cleanup
    const myRef = this.fbDb.ref(this.db, `matchmaking/${this.uid}`);
    this.fbDb.onDisconnect(myRef).remove().catch(() => {});
    await this.fbDb.set(myRef, {
      uid: this.uid,
      name: playerName || 'Pemain',
      avatarId,
      status: 'searching',
      roomCode: null,
      joinedAt: now,
    });

    this.matchmakingUnsub = this.fbDb.onValue(myRef, async (s) => {
      const val = s.exists() ? s.val() : null;
      if (val && val.status === 'matched' && val.roomCode) {
        const targetCode = val.roomCode;
        await this.cancelMatchmaking();
        onMatched?.(targetCode);
      }
    });

    return { matched: false, roomCode: null };
  }

  async cancelMatchmaking() {
    if (this.matchmakingUnsub) {
      this.matchmakingUnsub();
      this.matchmakingUnsub = null;
    }
    if (this.db && this.fbDb && this.uid) {
      await this.fbDb.remove(this.fbDb.ref(this.db, `matchmaking/${this.uid}`)).catch(() => {});
    }
  }
}

export const fbService = new FirebaseService();
