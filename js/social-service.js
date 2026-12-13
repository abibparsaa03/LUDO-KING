/**
 * Cloud Firestore Profile, Achievements, Leaderboard & Friends Service
 * - Uses Cloud Firestore alongside Firebase RTDB (rooms & presence)
 * - Graceful fallback to localStorage cache when Firestore is not enabled yet
 */

import { fbService, FB_FIRESTORE_URL } from './firebase-service.js';
import { DEFAULT_AVATAR_ID } from './avatars.js';
import { DEFAULT_THEME_ID, loadSavedThemeId } from './themes.js';

const PROFILE_CACHE_KEY = 'ludo_profile_cache_v1';
const HISTORY_CACHE_KEY = 'ludo_match_history_v1';

export const ACHIEVEMENT_DEFS = [
  { id: 'first_match', title: 'Langkah Pertama', desc: 'Selesaikan 1 pertandingan Ludo.' },
  { id: 'first_win', title: 'Juara Perdana', desc: 'Raih peringkat 1 untuk pertama kalinya.' },
  { id: 'bot_slayer', title: 'Penakluk Bot', desc: 'Menangkan pertandingan melawan Komputer.' },
  { id: 'online_victor', title: 'Raja Mabar', desc: 'Menangkan pertandingan di Mabar Online.' },
  { id: 'hattrick_wins', title: 'Kolektor Trofi', desc: 'Kumpulkan 3 kemenangan total.' },
  { id: 'veteran_5', title: 'Pemain Setia', desc: 'Selesaikan 5 pertandingan total.' },
];

function computeLevel(xp = 0) {
  return Math.max(1, Math.floor(xp / 100) + 1);
}

function makePlayerId(uid = '') {
  const clean = String(uid).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length >= 4) {
    return `LK-${clean.slice(0, 4)}`;
  }
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `LK-${rand}`;
}

function getPeriodKeys(date = new Date()) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const firstJan = new Date(Date.UTC(y, 0, 1));
  const pastDays = Math.floor((date - firstJan) / 86400000);
  const week = String(Math.ceil((pastDays + firstJan.getUTCDay() + 1) / 7)).padStart(2, '0');
  return {
    weeklyKey: `${y}-W${week}`,
    monthlyKey: `${y}-${m}`,
  };
}

class SocialService {
  constructor() {
    this.fs = null;
    this.db = null;
    this.firestoreStatus = 'idle'; // 'idle' | 'ready' | 'unconfigured' | 'error'
    this.firestoreMessage = '';
    this.profile = this._loadLocalProfile();
    this.history = this._loadLocalHistory();
    this.conversationsUnsub = null;
    this.messagesUnsub = null;
  }

  _loadLocalProfile() {
    const savedNick = (() => {
      try {
        return localStorage.getItem('ludo_nickname') || 'Pemain 1';
      } catch {
        return 'Pemain 1';
      }
    })();

    const fallback = {
      uid: null,
      playerId: makePlayerId(),
      username: savedNick,
      usernameLower: savedNick.toLowerCase(),
      accountType: 'guest',
      avatar: { avatarId: DEFAULT_AVATAR_ID },
      preferences: { themeId: loadSavedThemeId() },
      stats: {
        matchesPlayed: 0,
        wins: 0,
        losses: 0,
        xp: 0,
        level: 1,
        weeklyXp: 0,
        weeklyWins: 0,
        weeklyKey: getPeriodKeys().weeklyKey,
        monthlyXp: 0,
        monthlyWins: 0,
        monthlyKey: getPeriodKeys().monthlyKey,
      },
      achievements: [],
    };

    try {
      const raw = localStorage.getItem(PROFILE_CACHE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return {
        ...fallback,
        ...parsed,
        avatar: { ...fallback.avatar, ...(parsed.avatar || {}) },
        preferences: { ...fallback.preferences, ...(parsed.preferences || {}) },
        stats: { ...fallback.stats, ...(parsed.stats || {}) },
        achievements: Array.isArray(parsed.achievements) ? parsed.achievements : [],
      };
    } catch {
      return fallback;
    }
  }

  _saveLocalProfile() {
    try {
      localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(this.profile));
      if (this.profile.username) {
        localStorage.setItem('ludo_nickname', this.profile.username);
      }
    } catch {
      // Ignore quota errors
    }
  }

  _loadLocalHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_CACHE_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  _saveLocalHistory() {
    try {
      localStorage.setItem(HISTORY_CACHE_KEY, JSON.stringify(this.history.slice(0, 20)));
    } catch {
      // Ignore quota errors
    }
  }

  _classifyFirestoreError(err) {
    const code = err?.code || '';
    const msg = String(err?.message || '');
    if (
      code === 'permission-denied' ||
      code === 'failed-precondition' ||
      code === 'unimplemented' ||
      msg.includes('Cloud Firestore API has not been used') ||
      msg.includes('database (default) does not exist')
    ) {
      this.firestoreStatus = 'unconfigured';
      this.firestoreMessage =
        'Cloud Firestore belum aktif atau Rules belum dipasang di Firebase Console. Profil, avatar, dan tema tetap tersimpan lokal di browser ini.';
    } else {
      this.firestoreStatus = 'error';
      this.firestoreMessage = 'Tidak dapat terhubung ke Cloud Firestore saat ini. Data profil memakai cache lokal.';
    }
  }

  async _ensureFirestore() {
    if (this.db && this.fs) return true;
    await fbService.init();
    const fsMod = await import(FB_FIRESTORE_URL);
    this.fs = fsMod;
    this.db = fsMod.getFirestore(fbService.app);
    return true;
  }

  async initProfile() {
    try {
      await this._ensureFirestore();
    } catch (err) {
      this._classifyFirestoreError(err);
      return this.profile;
    }

    const uid = fbService.uid;
    if (!uid) return this.profile;

    // Preserve deterministic playerId for this UID
    const defaultPlayerId = makePlayerId(uid);
    if (!this.profile.uid || this.profile.uid !== uid) {
      this.profile.uid = uid;
      this.profile.playerId = defaultPlayerId;
    }

    try {
      const userRef = this.fs.doc(this.db, 'users', uid);
      const snap = await this.fs.getDoc(userRef);

      if (snap.exists()) {
        const remote = snap.data();
        const mergedStats = {
          ...this.profile.stats,
          ...(remote.stats || {}),
        };
        mergedStats.level = computeLevel(mergedStats.xp || 0);
        this.profile = {
          ...this.profile,
          ...remote,
          uid,
          playerId: remote.playerId || defaultPlayerId,
          avatar: {
            avatarId: remote.avatar?.avatarId || this.profile.avatar?.avatarId || DEFAULT_AVATAR_ID,
          },
          preferences: {
            themeId: remote.preferences?.themeId || this.profile.preferences?.themeId || DEFAULT_THEME_ID,
          },
          stats: mergedStats,
          achievements: Array.isArray(remote.achievements) ? remote.achievements : this.profile.achievements,
        };
        // Update lastActive silently
        this.fs
          .setDoc(
            userRef,
            { lastActive: this.fs.serverTimestamp() },
            { merge: true }
          )
          .catch(() => {});
      } else {
        const newDoc = {
          uid,
          playerId: this.profile.playerId || defaultPlayerId,
          username: this.profile.username || 'Pemain 1',
          usernameLower: (this.profile.username || 'Pemain 1').toLowerCase(),
          accountType: 'guest',
          avatar: { avatarId: this.profile.avatar?.avatarId || DEFAULT_AVATAR_ID },
          preferences: { themeId: this.profile.preferences?.themeId || DEFAULT_THEME_ID },
          stats: this.profile.stats,
          achievements: this.profile.achievements || [],
          createdAt: this.fs.serverTimestamp(),
          lastActive: this.fs.serverTimestamp(),
        };
        await this.fs.setDoc(userRef, newDoc, { merge: true });
      }

      this.firestoreStatus = 'ready';
      this.firestoreMessage = '';
      this._saveLocalProfile();
      await this._loadRemoteHistory().catch(() => {});
      return this.profile;
    } catch (err) {
      this._classifyFirestoreError(err);
      this._saveLocalProfile();
      return this.profile;
    }
  }

  async _loadRemoteHistory() {
    if (!this.db || !fbService.uid || this.firestoreStatus !== 'ready') return;
    const colRef = this.fs.collection(this.db, 'users', fbService.uid, 'matchHistory');
    const q = this.fs.query(colRef, this.fs.orderBy('playedAtMs', 'desc'), this.fs.limit(15));
    const snap = await this.fs.getDocs(q);
    if (!snap.empty) {
      this.history = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      this._saveLocalHistory();
    }
  }

  async updateProfileFields(updates = {}) {
    if (typeof updates.username === 'string') {
      const clean = updates.username.trim().slice(0, 16) || 'Pemain 1';
      this.profile.username = clean;
      this.profile.usernameLower = clean.toLowerCase();
    }
    if (updates.avatarId) {
      this.profile.avatar = { avatarId: updates.avatarId };
    }
    if (updates.themeId) {
      this.profile.preferences = { ...(this.profile.preferences || {}), themeId: updates.themeId };
    }
    this._saveLocalProfile();

    if (this.firestoreStatus !== 'ready' || !this.db || !fbService.uid) {
      return { synced: false, profile: this.profile };
    }

    try {
      const userRef = this.fs.doc(this.db, 'users', fbService.uid);
      await this.fs.setDoc(
        userRef,
        {
          uid: fbService.uid,
          playerId: this.profile.playerId,
          username: this.profile.username,
          usernameLower: this.profile.usernameLower,
          avatar: this.profile.avatar,
          preferences: this.profile.preferences,
          lastActive: this.fs.serverTimestamp(),
        },
        { merge: true }
      );
      return { synced: true, profile: this.profile };
    } catch (err) {
      this._classifyFirestoreError(err);
      return { synced: false, profile: this.profile };
    }
  }

  async recordMatchResult({ mode, rank, playersCount }) {
    const isWin = rank === 1;
    const xpEarned = isWin ? 50 : rank === 2 ? 25 : 15;
    const { weeklyKey, monthlyKey } = getPeriodKeys();
    const s = this.profile.stats;

    s.matchesPlayed = (s.matchesPlayed || 0) + 1;
    if (isWin) s.wins = (s.wins || 0) + 1;
    else s.losses = (s.losses || 0) + 1;
    s.xp = (s.xp || 0) + xpEarned;
    s.level = computeLevel(s.xp);

    if (s.weeklyKey !== weeklyKey) {
      s.weeklyKey = weeklyKey;
      s.weeklyXp = 0;
      s.weeklyWins = 0;
    }
    s.weeklyXp = (s.weeklyXp || 0) + xpEarned;
    if (isWin) s.weeklyWins = (s.weeklyWins || 0) + 1;

    if (s.monthlyKey !== monthlyKey) {
      s.monthlyKey = monthlyKey;
      s.monthlyXp = 0;
      s.monthlyWins = 0;
    }
    s.monthlyXp = (s.monthlyXp || 0) + xpEarned;
    if (isWin) s.monthlyWins = (s.monthlyWins || 0) + 1;

    // Evaluate real achievements
    const owned = new Set(this.profile.achievements || []);
    if (s.matchesPlayed >= 1) owned.add('first_match');
    if (s.wins >= 1) owned.add('first_win');
    if (isWin && mode === 'bot') owned.add('bot_slayer');
    if (isWin && mode === 'online') owned.add('online_victor');
    if (s.wins >= 3) owned.add('hattrick_wins');
    if (s.matchesPlayed >= 5) owned.add('veteran_5');
    this.profile.achievements = Array.from(owned);

    const entry = {
      id: `m_${Date.now()}`,
      mode,
      rank,
      playersCount,
      xpEarned,
      playedAtMs: Date.now(),
    };
    this.history = [entry, ...this.history].slice(0, 20);
    this._saveLocalProfile();
    this._saveLocalHistory();

    if (this.firestoreStatus !== 'ready' || !this.db || !fbService.uid) {
      return entry;
    }

    try {
      const userRef = this.fs.doc(this.db, 'users', fbService.uid);
      await this.fs.setDoc(
        userRef,
        {
          uid: fbService.uid,
          playerId: this.profile.playerId,
          username: this.profile.username,
          usernameLower: this.profile.usernameLower,
          avatar: this.profile.avatar,
          stats: this.profile.stats,
          achievements: this.profile.achievements,
          lastActive: this.fs.serverTimestamp(),
        },
        { merge: true }
      );
      const histRef = this.fs.doc(this.db, 'users', fbService.uid, 'matchHistory', entry.id);
      await this.fs.setDoc(histRef, entry);
    } catch (err) {
      this._classifyFirestoreError(err);
    }
    return entry;
  }

  // ==================== LEADERBOARD (FIRESTORE) ====================
  async fetchLeaderboard(period = 'global') {
    if (this.firestoreStatus !== 'ready' || !this.db) {
      return {
        status: this.firestoreStatus === 'idle' ? 'unconfigured' : this.firestoreStatus,
        message:
          this.firestoreMessage ||
          'Aktifkan Cloud Firestore di Firebase Console untuk melihat papan peringkat online.',
        rows: [],
      };
    }

    try {
      const { weeklyKey, monthlyKey } = getPeriodKeys();
      const usersRef = this.fs.collection(this.db, 'users');
      // Query top 50 by global XP and sort client-side per period to avoid composite index failure on fresh Firestore
      const q = this.fs.query(usersRef, this.fs.orderBy('stats.xp', 'desc'), this.fs.limit(50));
      const snap = await this.fs.getDocs(q);
      const rows = snap.docs
        .map((d) => d.data())
        .filter((u) => u && u.uid && (u.stats?.matchesPlayed || 0) > 0)
        .map((u) => {
          const st = u.stats || {};
          let xp = st.xp || 0;
          let wins = st.wins || 0;
          if (period === 'weekly') {
            xp = st.weeklyKey === weeklyKey ? st.weeklyXp || 0 : 0;
            wins = st.weeklyKey === weeklyKey ? st.weeklyWins || 0 : 0;
          } else if (period === 'monthly') {
            xp = st.monthlyKey === monthlyKey ? st.monthlyXp || 0 : 0;
            wins = st.monthlyKey === monthlyKey ? st.monthlyWins || 0 : 0;
          }
          const played = st.matchesPlayed || 0;
          const winRate = played > 0 ? Math.round(((st.wins || 0) / played) * 100) : 0;
          return {
            uid: u.uid,
            playerId: u.playerId || makePlayerId(u.uid),
            username: u.username || 'Pemain',
            avatarId: u.avatar?.avatarId || DEFAULT_AVATAR_ID,
            level: computeLevel(st.xp || 0),
            xp,
            wins,
            matchesPlayed: played,
            winRate,
          };
        })
        .filter((r) => period === 'global' || r.xp > 0)
        .sort((a, b) => b.xp - a.xp || b.wins - a.wins);

      return { status: 'ready', message: '', rows };
    } catch (err) {
      this._classifyFirestoreError(err);
      return { status: this.firestoreStatus, message: this.firestoreMessage, rows: [] };
    }
  }

  // ==================== FRIENDS & REQUESTS (FIRESTORE) ====================
  async searchPlayers(queryText) {
    const raw = String(queryText || '').trim();
    if (raw.length < 2) return { status: 'ready', rows: [] };
    if (this.firestoreStatus !== 'ready' || !this.db) {
      return { status: 'unconfigured', message: this.firestoreMessage, rows: [] };
    }

    try {
      const usersRef = this.fs.collection(this.db, 'users');
      const upper = raw.toUpperCase();
      const lower = raw.toLowerCase();

      const resultsMap = new Map();
      // Exact match by Player ID (e.g. LK-ABCD)
      if (upper.startsWith('LK-')) {
        const qId = this.fs.query(usersRef, this.fs.where('playerId', '==', upper), this.fs.limit(10));
        const snapId = await this.fs.getDocs(qId);
        snapId.forEach((d) => resultsMap.set(d.id, d.data()));
      }

      // Prefix match by usernameLower
      const qName = this.fs.query(
        usersRef,
        this.fs.where('usernameLower', '>=', lower),
        this.fs.where('usernameLower', '<=', `${lower}\uf8ff`),
        this.fs.limit(12)
      );
      const snapName = await this.fs.getDocs(qName);
      snapName.forEach((d) => resultsMap.set(d.id, d.data()));

      const rows = Array.from(resultsMap.values())
        .filter((u) => u && u.uid && u.uid !== fbService.uid)
        .map((u) => ({
          uid: u.uid,
          playerId: u.playerId || makePlayerId(u.uid),
          username: u.username || 'Pemain',
          avatarId: u.avatar?.avatarId || DEFAULT_AVATAR_ID,
          level: computeLevel(u.stats?.xp || 0),
        }));

      return { status: 'ready', rows };
    } catch (err) {
      this._classifyFirestoreError(err);
      return { status: this.firestoreStatus, message: this.firestoreMessage, rows: [] };
    }
  }

  async sendFriendRequest(targetUser) {
    if (this.firestoreStatus !== 'ready' || !this.db || !fbService.uid) {
      throw new Error(this.firestoreMessage || 'Cloud Firestore belum aktif.');
    }
    if (!targetUser?.uid || targetUser.uid === fbService.uid) {
      throw new Error('Tidak dapat menambahkan diri sendiri.');
    }
    const reqId = `${fbService.uid}_${targetUser.uid}`;
    const ref = this.fs.doc(this.db, 'friendRequests', reqId);
    await this.fs.setDoc(ref, {
      id: reqId,
      fromUid: fbService.uid,
      fromName: this.profile.username,
      fromAvatarId: this.profile.avatar?.avatarId || DEFAULT_AVATAR_ID,
      fromPlayerId: this.profile.playerId,
      toUid: targetUser.uid,
      toName: targetUser.username || 'Pemain',
      toAvatarId: targetUser.avatarId || DEFAULT_AVATAR_ID,
      status: 'pending',
      createdAtMs: Date.now(),
    });
  }

  async loadFriendsData() {
    if (this.firestoreStatus !== 'ready' || !this.db || !fbService.uid) {
      return {
        status: this.firestoreStatus === 'idle' ? 'unconfigured' : this.firestoreStatus,
        message:
          this.firestoreMessage ||
          'Aktifkan Cloud Firestore di Firebase Console untuk fitur daftar teman dan permintaan pertemanan.',
        friends: [],
        incoming: [],
        outgoing: [],
      };
    }

    try {
      const uid = fbService.uid;
      const friendsCol = this.fs.collection(this.db, 'users', uid, 'friends');
      const reqsCol = this.fs.collection(this.db, 'friendRequests');

      const [friendsSnap, inSnap, outSnap] = await Promise.all([
        this.fs.getDocs(friendsCol),
        this.fs.getDocs(this.fs.query(reqsCol, this.fs.where('toUid', '==', uid))),
        this.fs.getDocs(this.fs.query(reqsCol, this.fs.where('fromUid', '==', uid))),
      ]);

      const friends = friendsSnap.docs.map((d) => d.data()).filter(Boolean);
      const incoming = inSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((r) => r.status === 'pending');
      const outgoing = outSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((r) => r.status === 'pending');

      return { status: 'ready', message: '', friends, incoming, outgoing };
    } catch (err) {
      this._classifyFirestoreError(err);
      return {
        status: this.firestoreStatus,
        message: this.firestoreMessage,
        friends: [],
        incoming: [],
        outgoing: [],
      };
    }
  }

  async acceptFriendRequest(req) {
    if (this.firestoreStatus !== 'ready' || !this.db || !fbService.uid) {
      throw new Error('Cloud Firestore belum aktif.');
    }
    const now = Date.now();
    const reqRef = this.fs.doc(this.db, 'friendRequests', req.id);
    // 1. Tandai request sebagai accepted oleh toUid (wajib sebelum membuat doc friends sesuai firestore.rules)
    await this.fs.updateDoc(reqRef, {
      status: 'accepted',
      acceptedAtMs: now,
    });
    // 2. Buat dokumen pertemanan dua arah setelah request berstatus accepted
    await Promise.all([
      this.fs.setDoc(this.fs.doc(this.db, 'users', fbService.uid, 'friends', req.fromUid), {
        uid: req.fromUid,
        username: req.fromName || 'Pemain',
        avatarId: req.fromAvatarId || DEFAULT_AVATAR_ID,
        playerId: req.fromPlayerId || makePlayerId(req.fromUid),
        since: now,
      }),
      this.fs.setDoc(this.fs.doc(this.db, 'users', req.fromUid, 'friends', fbService.uid), {
        uid: fbService.uid,
        username: this.profile.username,
        avatarId: this.profile.avatar?.avatarId || DEFAULT_AVATAR_ID,
        playerId: this.profile.playerId,
        since: now,
      }),
    ]);
    // 3. Bersihkan request yang sudah selesai agar re-add di masa depan tetap bersih
    await this.fs.deleteDoc(reqRef).catch(() => {});
  }

  async declineOrCancelRequest(reqId) {
    if (this.firestoreStatus !== 'ready' || !this.db) return;
    await this.fs.deleteDoc(this.fs.doc(this.db, 'friendRequests', reqId));
  }

  async removeFriend(friendUid) {
    if (this.firestoreStatus !== 'ready' || !this.db || !fbService.uid) return;
    await Promise.all([
      this.fs.deleteDoc(this.fs.doc(this.db, 'users', fbService.uid, 'friends', friendUid)),
      this.fs.deleteDoc(this.fs.doc(this.db, 'users', friendUid, 'friends', fbService.uid)),
    ]);
  }

  // ==================== PRIVATE CHAT 1-ON-1 (FIRESTORE) ====================
  getConversationId(uidA, uidB) {
    return uidA < uidB ? `${uidA}_${uidB}` : `${uidB}_${uidA}`;
  }

  subscribeConversations(callback) {
    this.unsubscribeConversations();
    if (this.firestoreStatus !== 'ready' || !this.db || !fbService.uid) {
      callback([]);
      return;
    }
    const myUid = fbService.uid;
    const colRef = this.fs.collection(this.db, 'conversations');
    const q = this.fs.query(colRef, this.fs.where('participants', 'array-contains', myUid));
    this.conversationsUnsub = this.fs.onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.lastMessageAtMs || 0) - (a.lastMessageAtMs || 0));
        callback(list);
      },
      () => callback([])
    );
  }

  unsubscribeConversations() {
    if (this.conversationsUnsub) {
      this.conversationsUnsub();
      this.conversationsUnsub = null;
    }
  }

  async ensureConversation(peerUser) {
    if (this.firestoreStatus !== 'ready' || !this.db || !fbService.uid) {
      throw new Error(this.firestoreMessage || 'Cloud Firestore belum aktif.');
    }
    if (!peerUser?.uid || peerUser.uid === fbService.uid) {
      throw new Error('Penerima pesan tidak valid.');
    }
    const myUid = fbService.uid;
    const peerUid = peerUser.uid;
    const convId = this.getConversationId(myUid, peerUid);
    const convRef = this.fs.doc(this.db, 'conversations', convId);
    const participants = myUid < peerUid ? [myUid, peerUid] : [peerUid, myUid];
    const snap = await this.fs.getDoc(convRef);
    const now = Date.now();

    const participantInfo = {
      [myUid]: {
        username: this.profile.username || 'Pemain',
        avatarId: this.profile.avatar?.avatarId || DEFAULT_AVATAR_ID,
      },
      [peerUid]: {
        username: peerUser.username || 'Teman',
        avatarId: peerUser.avatarId || DEFAULT_AVATAR_ID,
      },
    };

    if (!snap.exists()) {
      await this.fs.setDoc(convRef, {
        participants,
        participantInfo,
        createdAtMs: now,
        lastMessage: '',
        lastSenderId: '',
        lastMessageAtMs: now,
        unreadBy: { [myUid]: 0, [peerUid]: 0 },
        lastReadAtMs: { [myUid]: now, [peerUid]: 0 },
      });
    } else {
      await this.fs.updateDoc(convRef, {
        [`participantInfo.${myUid}`]: participantInfo[myUid],
        [`participantInfo.${peerUid}`]: participantInfo[peerUid],
        [`unreadBy.${myUid}`]: 0,
        [`lastReadAtMs.${myUid}`]: now,
      });
    }

    return convId;
  }

  subscribeMessages(conversationId, callback) {
    this.unsubscribeMessages();
    if (this.firestoreStatus !== 'ready' || !this.db || !conversationId) {
      callback([]);
      return;
    }
    const msgsRef = this.fs.collection(this.db, 'conversations', conversationId, 'messages');
    const q = this.fs.query(msgsRef, this.fs.orderBy('createdAtMs', 'desc'), this.fs.limit(60));
    this.messagesUnsub = this.fs.onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .reverse();
        callback(list);
      },
      () => callback([])
    );
  }

  unsubscribeMessages() {
    if (this.messagesUnsub) {
      this.messagesUnsub();
      this.messagesUnsub = null;
    }
  }

  async markConversationRead(conversationId) {
    if (this.firestoreStatus !== 'ready' || !this.db || !fbService.uid || !conversationId) return;
    const myUid = fbService.uid;
    const convRef = this.fs.doc(this.db, 'conversations', conversationId);
    await this.fs
      .updateDoc(convRef, {
        [`unreadBy.${myUid}`]: 0,
        [`lastReadAtMs.${myUid}`]: Date.now(),
      })
      .catch(() => {});
  }

  async sendPrivateMessage(peerUser, payload) {
    const isString = typeof payload === 'string';
    const type = isString ? 'text' : payload?.type || 'text';
    const text = String(isString ? payload : payload?.text || '').trim();
    const mediaData = isString ? '' : String(payload?.mediaData || '');
    const stickerId = isString ? '' : String(payload?.stickerId || '');
    const durationSec = isString ? 0 : Number(payload?.durationSec) || 0;

    let previewText = '';
    const msgDoc = {
      senderId: fbService.uid,
      type,
      createdAtMs: Date.now(),
    };

    if (type === 'text') {
      if (!text) throw new Error('Pesan tidak boleh kosong.');
      if (text.length > 500) throw new Error('Pesan maksimal 500 karakter.');
      msgDoc.text = text;
      previewText = text.slice(0, 120);
    } else if (type === 'image') {
      if (!mediaData || mediaData.length > 340000) {
        throw new Error('Ukuran foto terlalu besar setelah kompresi.');
      }
      msgDoc.mediaData = mediaData;
      msgDoc.text = text.slice(0, 200);
      previewText = text ? `[Foto] ${text.slice(0, 80)}` : '[Foto]';
    } else if (type === 'voice') {
      if (!mediaData || mediaData.length > 340000) {
        throw new Error('Durasi/ukuran pesan suara terlalu besar (maks 15 detik).');
      }
      msgDoc.mediaData = mediaData;
      msgDoc.durationSec = Math.max(1, Math.min(20, Math.round(durationSec)));
      previewText = `[Voice Note 0:${String(msgDoc.durationSec).padStart(2, '0')}]`;
    } else if (type === 'sticker') {
      if (stickerId) {
        msgDoc.stickerId = stickerId;
      } else if (mediaData && mediaData.length <= 118000) {
        msgDoc.mediaData = mediaData;
      } else {
        throw new Error('Stiker tidak valid atau terlalu besar.');
      }
      previewText = '[Stiker]';
    } else {
      throw new Error('Jenis pesan tidak didukung.');
    }

    const convId = await this.ensureConversation(peerUser);
    const myUid = fbService.uid;
    const peerUid = peerUser.uid;
    const now = msgDoc.createdAtMs;
    msgDoc.senderId = myUid;

    const msgsRef = this.fs.collection(this.db, 'conversations', convId, 'messages');
    await this.fs.addDoc(msgsRef, msgDoc);

    const convRef = this.fs.doc(this.db, 'conversations', convId);
    await this.fs.updateDoc(convRef, {
      lastMessage: previewText,
      lastSenderId: myUid,
      lastMessageAtMs: now,
      [`unreadBy.${myUid}`]: 0,
      [`unreadBy.${peerUid}`]: this.fs.increment(1),
      [`lastReadAtMs.${myUid}`]: now,
    });

    return convId;
  }

  // ==================== CUSTOM STICKERS (FIRESTORE + LOCAL CACHE) ====================
  async loadCustomStickers() {
    const localKey = `ludo_custom_stickers_${fbService.uid || 'local'}`;
    let localList = [];
    try {
      const raw = localStorage.getItem(localKey);
      if (raw) localList = JSON.parse(raw);
    } catch {}

    if (this.firestoreStatus !== 'ready' || !this.db || !fbService.uid) {
      return Array.isArray(localList) ? localList : [];
    }

    try {
      const colRef = this.fs.collection(this.db, 'users', fbService.uid, 'stickers');
      const q = this.fs.query(colRef, this.fs.orderBy('createdAtMs', 'desc'), this.fs.limit(24));
      const snap = await this.fs.getDocs(q);
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      try {
        localStorage.setItem(localKey, JSON.stringify(list));
      } catch {}
      return list;
    } catch {
      return Array.isArray(localList) ? localList : [];
    }
  }

  async saveCustomSticker(dataUrl, label = 'Stiker Kustom') {
    if (!dataUrl || dataUrl.length > 118000) {
      throw new Error('Ukuran stiker kustom melebihi batas (maks ~90 KB).');
    }
    const id = `stk_${Date.now()}`;
    const entry = {
      id,
      ownerUid: fbService.uid || 'local',
      label: String(label || 'Stiker').slice(0, 24),
      dataUrl,
      createdAtMs: Date.now(),
    };

    if (this.firestoreStatus === 'ready' && this.db && fbService.uid) {
      await this.fs.setDoc(this.fs.doc(this.db, 'users', fbService.uid, 'stickers', id), entry);
    }
    const localKey = `ludo_custom_stickers_${fbService.uid || 'local'}`;
    try {
      const prev = JSON.parse(localStorage.getItem(localKey) || '[]');
      localStorage.setItem(localKey, JSON.stringify([entry, ...prev].slice(0, 24)));
    } catch {}
    return entry;
  }

  async deleteCustomSticker(stickerId) {
    if (!stickerId) return;
    if (this.firestoreStatus === 'ready' && this.db && fbService.uid) {
      await this.fs.deleteDoc(this.fs.doc(this.db, 'users', fbService.uid, 'stickers', stickerId)).catch(() => {});
    }
    const localKey = `ludo_custom_stickers_${fbService.uid || 'local'}`;
    try {
      const prev = JSON.parse(localStorage.getItem(localKey) || '[]');
      localStorage.setItem(localKey, JSON.stringify(prev.filter((s) => s.id !== stickerId)));
    } catch {}
  }
}

export const socialService = new SocialService();
