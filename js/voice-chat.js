/**
 * LiveKit SFU Voice Chat Manager (berjalan lintas Wi-Fi & 4G/5G via LiveKit Cloud)
 */
import { LIVEKIT_CONFIG } from './livekit-config.js';

const LIVEKIT_ESM_URL = 'https://cdn.jsdelivr.net/npm/livekit-client/+esm';

class VoiceChatManager {
  constructor() {
    this.lk = null;
    this.room = null;
    this.roomCode = null;
    this.myUid = null;
    this.playerName = 'Pemain';
    this.micOn = false;
    this.attachedEls = new Set();
  }

  isConfigured() {
    return Boolean(LIVEKIT_CONFIG.wsUrl && LIVEKIT_CONFIG.tokenEndpoint);
  }

  async _loadSdk() {
    if (!this.lk) {
      this.lk = await import(LIVEKIT_ESM_URL);
    }
    return this.lk;
  }

  joinRoom(roomCode, myUid, playerName = 'Pemain') {
    if (!roomCode || !myUid) return;
    if (this.roomCode === roomCode && this.myUid === myUid) return;
    this.leaveRoom();
    this.roomCode = roomCode;
    this.myUid = myUid;
    this.playerName = playerName || 'Pemain';

    // Pre-connect in receive mode if LiveKit is already configured
    if (this.isConfigured()) {
      this._ensureConnected().catch(() => {});
    }
  }

  async _fetchToken() {
    const url = new URL(LIVEKIT_CONFIG.tokenEndpoint);
    url.searchParams.set('room', `LUDO_${this.roomCode}`);
    url.searchParams.set('uid', this.myUid);
    url.searchParams.set('name', this.playerName);

    const res = await fetch(url.toString());
    if (!res.ok) {
      throw new Error(`Gagal mengambil token LiveKit (${res.status})`);
    }
    const data = await res.json();
    if (!data?.token) {
      throw new Error('Respons tokenEndpoint tidak berisi { token }.');
    }
    return data.token;
  }

  async _ensureConnected() {
    if (this.room && this.room.state === 'connected') {
      return this.room;
    }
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

    const token = await this._fetchToken();
    await room.connect(LIVEKIT_CONFIG.wsUrl, token);
    this.room = room;
    return room;
  }

  async toggleMic() {
    if (!this.roomCode || !this.myUid) {
      throw new Error('Mic hanya tersedia di Mabar Online.');
    }
    if (!this.isConfigured()) {
      throw new Error('Isi wsUrl & tokenEndpoint LiveKit di js/livekit-config.js.');
    }

    const room = await this._ensureConnected();
    // Unlock audio playback on mobile/iOS Safari inside user click gesture
    await room.startAudio();

    const nextState = !this.micOn;
    await room.localParticipant.setMicrophoneEnabled(nextState);
    this.micOn = nextState;
    return this.micOn;
  }

  leaveRoom() {
    if (this.room) {
      try {
        this.room.disconnect();
      } catch {}
      this.room = null;
    }
    this.attachedEls.forEach((el) => el.remove());
    this.attachedEls.clear();
    this.micOn = false;
    this.roomCode = null;
    this.myUid = null;
  }
}

export const voiceChat = new VoiceChatManager();
