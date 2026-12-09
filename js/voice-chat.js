/**
 * Simple WebRTC Mesh Voice Chat using Firebase Realtime Database signaling
 */

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

class VoiceChatManager {
  constructor() {
    this.fbDb = null;
    this.db = null;
    this.roomCode = null;
    this.myUid = null;
    this.localStream = null;
    this.micOn = false;
    this.peers = new Map(); // peerUid -> { pc, audioEl, pendingCandidates }
    this.knownSeatUids = new Set();
    this.unsubs = [];
  }

  isSupported() {
    return Boolean(navigator.mediaDevices?.getUserMedia && window.RTCPeerConnection);
  }

  joinRoom(fbDb, db, roomCode, myUid, seatUids = []) {
    if (!fbDb || !db || !roomCode || !myUid) return;
    if (this.roomCode === roomCode && this.myUid === myUid) {
      this.updateSeats(seatUids);
      return;
    }
    this.leaveRoom();
    this.fbDb = fbDb;
    this.db = db;
    this.roomCode = roomCode;
    this.myUid = myUid;
    this.updateSeats(seatUids);

    // Listen for incoming WebRTC signals addressed to myUid
    const sigRef = fbDb.ref(db, `rooms/${roomCode}/rtc/signals/${myUid}`);
    const unsubSig = fbDb.onChildAdded(sigRef, async (snap) => {
      const msg = snap.val();
      await fbDb.remove(snap.ref).catch(() => {});
      if (!msg || !msg.from || msg.from === this.myUid) return;
      await this._handleSignal(msg);
    });
    this.unsubs.push(unsubSig);

    // Listen for peer presence in rtc/peers
    const peersRef = fbDb.ref(db, `rooms/${roomCode}/rtc/peers`);
    const unsubPeers = fbDb.onValue(peersRef, (snap) => {
      const val = snap.val() || {};
      Object.keys(val).forEach((peerUid) => {
        if (peerUid !== this.myUid && val[peerUid]?.micOn && this.micOn && this.myUid < peerUid) {
          const entry = this._ensurePeerConnection(peerUid, false);
          this._attachLocalTrack(entry.pc);
          if (entry.pc.signalingState === 'stable') {
            this._sendOffer(peerUid, entry.pc);
          }
        }
      });
    });
    this.unsubs.push(unsubPeers);
  }

  updateSeats(seatUids = []) {
    this.knownSeatUids = new Set(seatUids.filter((u) => u && u !== this.myUid));
    if (this.micOn) {
      this.knownSeatUids.forEach((peerUid) => {
        const entry = this._ensurePeerConnection(peerUid, false);
        this._attachLocalTrack(entry.pc);
        if (this.myUid < peerUid && entry.pc.signalingState === 'stable') {
          this._sendOffer(peerUid, entry.pc);
        }
      });
    }
  }

  async toggleMic() {
    if (!this.isSupported()) {
      throw new Error('Browser ini tidak mendukung mikrofon WebRTC.');
    }
    if (!this.roomCode || !this.myUid || !this.fbDb) {
      throw new Error('Mic hanya tersedia di Mabar Online.');
    }

    if (this.micOn) {
      this._disableMic();
      return false;
    }

    if (!this.localStream) {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    } else {
      this.localStream.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
    }

    this.micOn = true;
    // Unlock any existing remote <audio> elements on user gesture (needed for iOS Safari)
    this.peers.forEach(({ audioEl }) => {
      if (audioEl.srcObject) audioEl.play().catch(() => {});
    });

    await this.fbDb.set(
      this.fbDb.ref(this.db, `rooms/${this.roomCode}/rtc/peers/${this.myUid}`),
      { micOn: true, updatedAt: Date.now() }
    );

    // Immediately initiate/renegotiate with every seated peer
    for (const peerUid of this.knownSeatUids) {
      const entry = this._ensurePeerConnection(peerUid, false);
      this._attachLocalTrack(entry.pc);
      if (entry.pc.signalingState === 'stable') {
        await this._sendOffer(peerUid, entry.pc);
      }
    }
    return true;
  }

  _disableMic() {
    this.micOn = false;
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
    }
    if (this.fbDb && this.db && this.roomCode && this.myUid) {
      this.fbDb
        .set(this.fbDb.ref(this.db, `rooms/${this.roomCode}/rtc/peers/${this.myUid}`), {
          micOn: false,
          updatedAt: Date.now(),
        })
        .catch(() => {});
    }
  }

  _attachLocalTrack(pc) {
    if (!this.localStream) return;
    const senders = pc.getSenders();
    this.localStream.getAudioTracks().forEach((track) => {
      if (!senders.some((s) => s.track === track)) {
        pc.addTrack(track, this.localStream);
      }
    });
  }

  _ensurePeerConnection(peerUid, initiateOffer) {
    if (this.peers.has(peerUid)) {
      return this.peers.get(peerUid);
    }

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.playsInline = true;
    audioEl.muted = false;
    audioEl.volume = 1;
    audioEl.className = 'hidden';
    document.body.appendChild(audioEl);

    const entry = { pc, audioEl, pendingCandidates: [] };
    this.peers.set(peerUid, entry);

    if (this.micOn && this.localStream) {
      this._attachLocalTrack(pc);
    }

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        audioEl.srcObject = event.streams[0];
        audioEl.play().catch(() => {});
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this._sendSignal(peerUid, {
          type: 'candidate',
          candidate: event.candidate.toJSON(),
        });
      }
    };

    if (initiateOffer) {
      this._sendOffer(peerUid, pc);
    }

    return entry;
  }

  async _sendOffer(peerUid, pc) {
    try {
      const offer = await pc.createOffer({ offerToReceiveAudio: true });
      await pc.setLocalDescription(offer);
      await this._sendSignal(peerUid, {
        type: 'offer',
        sdp: pc.localDescription.toJSON(),
      });
    } catch {
      // Ignore transient negotiation errors
    }
  }

  async _handleSignal(msg) {
    const entry = this._ensurePeerConnection(msg.from, false);
    const { pc, pendingCandidates } = entry;

    try {
      if (msg.type === 'offer' && msg.sdp) {
        if (pc.signalingState !== 'stable') {
          await Promise.all([
            pc.setLocalDescription({ type: 'rollback' }),
            pc.setRemoteDescription(new RTCSessionDescription(msg.sdp)),
          ]);
        } else {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
        }
        if (this.micOn && this.localStream) {
          this._attachLocalTrack(pc);
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await this._sendSignal(msg.from, {
          type: 'answer',
          sdp: pc.localDescription.toJSON(),
        });
        while (pendingCandidates.length > 0) {
          await pc.addIceCandidate(new RTCIceCandidate(pendingCandidates.shift()));
        }
      } else if (msg.type === 'answer' && msg.sdp) {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          while (pendingCandidates.length > 0) {
            await pc.addIceCandidate(new RTCIceCandidate(pendingCandidates.shift()));
          }
        }
      } else if (msg.type === 'candidate' && msg.candidate) {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
        } else {
          pendingCandidates.push(msg.candidate);
        }
      }
    } catch {
      // Ignore stale/duplicate signaling packets
    }
  }

  async _sendSignal(targetUid, payload) {
    if (!this.fbDb || !this.db || !this.roomCode || !this.myUid) return;
    const targetRef = this.fbDb.ref(this.db, `rooms/${this.roomCode}/rtc/signals/${targetUid}`);
    await this.fbDb.push(targetRef, {
      from: this.myUid,
      ...payload,
    }).catch(() => {});
  }

  leaveRoom() {
    this.unsubs.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
    this.unsubs = [];

    if (this.fbDb && this.db && this.roomCode && this.myUid) {
      this.fbDb.remove(this.fbDb.ref(this.db, `rooms/${this.roomCode}/rtc/peers/${this.myUid}`)).catch(() => {});
      this.fbDb.remove(this.fbDb.ref(this.db, `rooms/${this.roomCode}/rtc/signals/${this.myUid}`)).catch(() => {});
    }

    this.peers.forEach(({ pc, audioEl }) => {
      try {
        pc.close();
      } catch {}
      audioEl.remove();
    });
    this.peers.clear();

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => t.stop());
      this.localStream = null;
    }

    this.micOn = false;
    this.roomCode = null;
    this.myUid = null;
    this.knownSeatUids.clear();
  }
}

export const voiceChat = new VoiceChatManager();
