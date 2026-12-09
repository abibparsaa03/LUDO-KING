/**
 * Firebase Realtime Database Service for Mabar Online
 */

import { getFirebaseConfig } from './firebase-config.js';
import { COLORS, getActiveColors, createInitialGameState } from './ludo-engine.js';

const FB_APP_URL = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
const FB_AUTH_URL = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
const FB_DB_URL = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

class FirebaseService {
  constructor() {
    this.app = null;
    this.auth = null;
    this.db = null;
    this.fbDb = null;
    this.roomUnsub = null;
    this.uid = null;
    this._initPromise = null;
  }

  isConfigured() {
    return Boolean(getFirebaseConfig());
  }

  async init() {
    const config = getFirebaseConfig();
    if (!config) {
      throw new Error('Firebase belum dikonfigurasi.');
    }
    if (this.db && this.uid) return true;
    if (this._initPromise) return this._initPromise;

    this._initPromise = (async () => {
      const [{ initializeApp, getApps }, fbAuth, fbDb] = await Promise.all([
        import(FB_APP_URL),
        import(FB_AUTH_URL),
        import(FB_DB_URL),
      ]);

      const existing = getApps();
      this.app = existing.length ? existing[0] : initializeApp(config);
      this.auth = fbAuth.getAuth(this.app);

      if (!this.auth.currentUser) {
        const cred = await fbAuth.signInAnonymously(this.auth);
        this.uid = cred.user.uid;
      } else {
        this.uid = this.auth.currentUser.uid;
      }

      this.db = fbDb.getDatabase(this.app);
      this.fbDb = fbDb;
      return true;
    })();

    try {
      return await this._initPromise;
    } catch (err) {
      this._initPromise = null;
      throw err;
    }
  }

  resetConnection() {
    this.unsubscribeRoom();
    this.db = null;
    this.app = null;
    // Kosongkan uid dan _initPromise agar init() berikutnya membuat ulang koneksi & auth, bukan memakai promise lama.
    this.uid = null;
    this._initPromise = null;
  }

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

  async createRoom(playerName) {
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
          color: 'red',
          ready: true,
          joinedAt: Date.now(),
        },
      },
      emote: null,
      gameState: null,
    };

    await this.fbDb.set(this._roomRef(code), roomData);
    return code;
  }

  async joinRoom(code, playerName) {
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
          color: freeColor,
          ready: false,
          joinedAt: Date.now(),
        }
      );
    }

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
    const playersConfig = seatsList.map((seat, idx) => {
      let chosen = seat.color;
      if (!COLORS.includes(chosen) || assigned.has(chosen)) {
        chosen = fallbackColors.find((c) => !assigned.has(c)) || COLORS.find((c) => !assigned.has(c));
      }
      assigned.add(chosen);
      return {
        color: chosen,
        name: seat.name,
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
}

export const fbService = new FirebaseService();
