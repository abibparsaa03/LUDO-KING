/**
 * LiveKit SFU Voice Chat Manager (berjalan lintas Wi-Fi & 4G/5G via LiveKit Cloud)
 */
import { LIVEKIT_CONFIG } from './livekit-config.js';

const LIVEKIT_ESM_URL = 'https://cdn.jsdelivr.net/npm/livekit-client@2/+esm';

class VoiceChatManager {
  constructor() {
    this.lk = null;
    this.room = null;
    this.connectPromise = null;
    this.roomCode = null;
    this.myUid = null;
    this.playerName = 'Pemain';
    this.micOn = false;
    this.attachedEls = new Set();
    this.onStateChange = null;
    this.onSpeakersChange = null;
  }

  isSupported() {
    return Boolean(navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection);
  }

  isConfigured() {
    return Boolean(LIVEKIT_CONFIG.tokenEndpoint);
  }

  async _loadSdk() {
    if (!this.lk) {
      this.lk = await import(LIVEKIT_ESM_URL);
    }
    return this.lk;
  }

  joinRoom(roomCode, myUid, playerName = 'Pemain') {
    if (!roomCode || !myUid) return;
    if (this.roomCode === roomCode && this.myUid === myUid) {
      if (playerName) this.playerName = playerName;
      return;
    }

    this.leaveRoom();
    this.roomCode = roomCode;
    this.myUid = myUid;
    this.playerName = playerName || 'Pemain';

    // Pre-connect in receive-only mode so remote voice is ready immediately
    if (this.isConfigured() && this.isSupported()) {
      this._ensureConnected().catch(() => {});
    }
  }

  async _fetchCredentials() {
    const url = new URL(LIVEKIT_CONFIG.tokenEndpoint, window.location.origin);
    url.searchParams.set('room', `LUDO_${this.roomCode}`);
    url.searchParams.set('uid', this.myUid);
    url.searchParams.set('name', this.playerName);

    const res = await fetch(url.toString());
    let data = null;
    try {
      data = await res.json();
    } catch {
      // Non-JSON response (e.g. 404 static server without serverless API)
    }

    if (!res.ok) {
      if (res.status === 404 && LIVEKIT_CONFIG.tokenEndpoint.startsWith('/')) {
        throw new Error(
          'Server token tidak ada di GitHub Pages. Pasang Cloudflare Worker & isi URL-nya di js/livekit-config.js.'
        );
      }
      throw new Error(data?.error || `Endpoint token LiveKit gagal (${res.status})`);
    }
    if (!data?.token) {
      throw new Error('Respons tokenEndpoint tidak berisi { token }.');
    }

    const wsUrl = LIVEKIT_CONFIG.wsUrl || data.wsUrl || '';
    if (!wsUrl) {
      throw new Error('LIVEKIT_WS_URL belum diisi di server atau js/livekit-config.js.');
    }

    return { token: data.token, wsUrl };
  }

  async _ensureConnected() {
    if (this.room && this.room.state === 'connected') {
      return this.room;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    const expectedRoom = this.roomCode;
    const expectedUid = this.myUid;

    this.connectPromise = (async () => {
      const { Room, RoomEvent, Track } = await this._loadSdk();
      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
      });

      room.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind === Track.Kind.Audio) {
          const el = track.attach();
          el.autoplay = true;
          el.playsInline = true;
          el.className = 'hidden';
          document.body.appendChild(el);
          this.attachedEls.add(el);
        }
      });

      room.on(RoomEvent.TrackUnsubscribed, (track) => {
        track.detach().forEach((el) => {
          el.remove();
          this.attachedEls.delete(el);
        });
      });

      room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        const uids = new Set((speakers || []).map((p) => p.identity).filter(Boolean));
        this.onSpeakersChange?.(uids);
      });

      room.on(RoomEvent.Disconnected, () => {
        if (this.room === room) {
          this.room = null;
        }
        this._clearAttachedEls();
        this.micOn = false;
        this.onStateChange?.(false);
        this.onSpeakersChange?.(new Set());
      });

      const { token, wsUrl } = await this._fetchCredentials();

      // Abort if user already left the room while fetching credentials
      if (this.roomCode !== expectedRoom || this.myUid !== expectedUid) {
        throw new Error('Room sudah ditinggalkan.');
      }

      await room.connect(wsUrl, token);

      if (this.roomCode !== expectedRoom || this.myUid !== expectedUid) {
        try {
          room.disconnect();
        } catch {}
        throw new Error('Room sudah ditinggalkan.');
      }

      this.room = room;
      return room;
    })();

    try {
      return await this.connectPromise;
    } finally {
      this.connectPromise = null;
    }
  }

  async unlockAudio() {
    if (this.room && this.room.state === 'connected') {
      await this.room.startAudio().catch(() => {});
    }
  }

  async toggleMic() {
    if (!this.isSupported()) {
      throw new Error('Browser ini tidak mendukung mikrofon WebRTC.');
    }
    if (!this.roomCode || !this.myUid) {
      throw new Error('Mic hanya tersedia di Mabar Online.');
    }
    if (!this.isConfigured()) {
      throw new Error('Isi tokenEndpoint LiveKit di js/livekit-config.js.');
    }

    const room = await this._ensureConnected();
    // Unlock audio playback on mobile/iOS Safari inside user click gesture
    await room.startAudio();

    const nextState = !this.micOn;
    await room.localParticipant.setMicrophoneEnabled(nextState, {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    });
    this.micOn = nextState;
    return this.micOn;
  }

  _clearAttachedEls() {
    this.attachedEls.forEach((el) => el.remove());
    this.attachedEls.clear();
  }

  leaveRoom() {
    if (this.room) {
      try {
        this.room.disconnect();
      } catch {}
      this.room = null;
    }
    this.connectPromise = null;
    this._clearAttachedEls();
    this.micOn = false;
    this.roomCode = null;
    this.myUid = null;
    this.onSpeakersChange?.(new Set());
  }
}

export const voiceChat = new VoiceChatManager();
