// SyncWatch - WebRTC Voice Service (Mesh P2P)

class SyncWatchRTC {
  constructor(socket, options = {}) {
    this.socket = socket;
    this.options = options;
    
    this.localStream = null;
    this.peers = {}; // socketId -> RTCPeerConnection
    this.audioElements = {}; // socketId -> HTMLAudioElement
    
    // Voice Status
    this.active = false;
    this.muted = false;
    this.talking = false; // For Push-to-Talk

    this.onPresenceUpdate = options.onPresenceUpdate || (() => {});
    
    // WebRTC standard configurations
    this.rtcConfig = {
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
        { urls: "stun:stun2.l.google.com:19302" }
      ]
    };
  }

  async startVoice() {
    if (this.active) return;
    console.log("[SyncWatch] Initializing WebRTC Voice stream...");

    try {
      // Noise suppression and echo cancellation configurations
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        },
        video: false
      });

      this.active = true;
      this.muted = false;
      this.talking = true; // Default to talking unless Push-to-Talk is engaged by user
      
      // Initially set track enabled status
      this.setLocalAudioState();

      // Notify socket server that we joined voice
      this.socket.emit("voice-join", {});
      console.log("[SyncWatch] Joined WebRTC voice channel.");

    } catch (e) {
      console.error("[SyncWatch] Failed to access microphone:", e);
      throw e;
    }
  }

  stopVoice() {
    if (!this.active) return;
    console.log("[SyncWatch] Stopping WebRTC voice chat...");

    // Stop all local tracks
    if (this.localStream) {
      this.localStream.getTracks().forEach(track => track.stop());
      this.localStream = null;
    }

    // Destroy all peer connections
    Object.keys(this.peers).forEach(socketId => {
      this.closePeer(socketId);
    });

    this.active = false;
    this.muted = false;
    this.talking = false;

    // Notify socket server
    this.socket.emit("voice-leave", {});
  }

  toggleMute() {
    if (!this.active) return;
    this.muted = !this.muted;
    this.setLocalAudioState();
    this.socket.emit("voice-mute-state", { isMuted: this.muted });
  }

  setTalking(isTalking) {
    if (!this.active) return;
    this.talking = isTalking;
    this.setLocalAudioState();
    this.socket.emit("voice-talking-state", { isTalking: this.talking });
  }

  setLocalAudioState() {
    if (!this.localStream) return;
    
    // Track is enabled ONLY IF not muted AND (if talking/push-to-talk holds)
    const shouldSendAudio = !this.muted && this.talking;
    
    this.localStream.getAudioTracks().forEach(track => {
      track.enabled = shouldSendAudio;
    });
  }

  // --- WebRTC Core Signaling Handlers ---
  
  handleSignal(data) {
    const { fromSocketId, signal } = data;

    if (signal.type === "offer") {
      this.handleOffer(fromSocketId, signal);
    } else if (signal.type === "answer") {
      this.handleAnswer(fromSocketId, signal);
    } else if (signal.candidate) {
      this.handleIceCandidate(fromSocketId, signal);
    }
  }

  async initiatePeerConnection(targetSocketId) {
    if (this.peers[targetSocketId]) return;
    console.log(`[SyncWatch] Creating WebRTC peer connection to ${targetSocketId}`);

    const peerConnection = new RTCPeerConnection(this.rtcConfig);
    this.peers[targetSocketId] = peerConnection;

    // Add local tracks to peer
    if (this.localStream) {
      this.localStream.getTracks().forEach(track => {
        peerConnection.addTrack(track, this.localStream);
      });
    }

    // Handle ICE Candidates
    peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        this.socket.emit("webrtc-signal", {
          toSocketId: targetSocketId,
          signal: event.candidate
        });
      }
    };

    // Handle remote media track arrival
    peerConnection.ontrack = (event) => {
      console.log(`[SyncWatch] Received audio track from peer ${targetSocketId}`);
      this.playRemoteStream(targetSocketId, event.streams[0]);
    };

    peerConnection.oniceconnectionstatechange = () => {
      console.log(`[SyncWatch] ICE state with ${targetSocketId}: ${peerConnection.iceConnectionState}`);
      if (
        peerConnection.iceConnectionState === "disconnected" ||
        peerConnection.iceConnectionState === "failed" ||
        peerConnection.iceConnectionState === "closed"
      ) {
        this.closePeer(targetSocketId);
      }
    };

    // Create SDP Offer
    try {
      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      
      this.socket.emit("webrtc-signal", {
        toSocketId: targetSocketId,
        signal: offer
      });
    } catch (e) {
      console.error(`[SyncWatch] Offer generation failed for peer ${targetSocketId}:`, e);
    }
  }

  async handleOffer(fromSocketId, offer) {
    console.log(`[SyncWatch] Processing WebRTC offer from ${fromSocketId}`);
    
    // Close existing connection if any
    if (this.peers[fromSocketId]) {
      this.closePeer(fromSocketId);
    }

    const peerConnection = new RTCPeerConnection(this.rtcConfig);
    this.peers[fromSocketId] = peerConnection;

    // Add local tracks to peer
    if (this.localStream) {
      this.localStream.getTracks().forEach(track => {
        peerConnection.addTrack(track, this.localStream);
      });
    }

    // Handle ICE Candidates
    peerConnection.onicecandidate = (event) => {
      if (event.candidate) {
        this.socket.emit("webrtc-signal", {
          toSocketId: fromSocketId,
          signal: event.candidate
        });
      }
    };

    // Handle remote media track arrival
    peerConnection.ontrack = (event) => {
      console.log(`[SyncWatch] Received audio track from peer ${fromSocketId}`);
      this.playRemoteStream(fromSocketId, event.streams[0]);
    };

    peerConnection.oniceconnectionstatechange = () => {
      if (
        peerConnection.iceConnectionState === "disconnected" ||
        peerConnection.iceConnectionState === "failed" ||
        peerConnection.iceConnectionState === "closed"
      ) {
        this.closePeer(fromSocketId);
      }
    };

    try {
      await peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await peerConnection.createAnswer();
      await peerConnection.setLocalDescription(answer);

      this.socket.emit("webrtc-signal", {
        toSocketId: fromSocketId,
        signal: answer
      });
    } catch (e) {
      console.error(`[SyncWatch] Answer generation failed for peer ${fromSocketId}:`, e);
    }
  }

  async handleAnswer(fromSocketId, answer) {
    console.log(`[SyncWatch] Processing WebRTC answer from ${fromSocketId}`);
    const peerConnection = this.peers[fromSocketId];
    if (peerConnection) {
      try {
        await peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
      } catch (e) {
        console.error(`[SyncWatch] Remote description apply failed for peer ${fromSocketId}:`, e);
      }
    }
  }

  async handleIceCandidate(fromSocketId, candidate) {
    const peerConnection = this.peers[fromSocketId];
    if (peerConnection) {
      try {
        await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (e) {
        console.error(`[SyncWatch] ICE candidate inject failed for peer ${fromSocketId}:`, e);
      }
    }
  }

  playRemoteStream(socketId, stream) {
    // Clean up old audio elements if present
    if (this.audioElements[socketId]) {
      this.audioElements[socketId].remove();
    }

    // Create a hidden audio element in the webpage DOM to pipe incoming audio
    const audio = document.createElement("audio");
    audio.autoplay = true;
    audio.controls = false;
    audio.style.display = "none";
    audio.srcObject = stream;
    
    document.body.appendChild(audio);
    this.audioElements[socketId] = audio;
  }

  closePeer(socketId) {
    console.log(`[SyncWatch] Closing peer connection with ${socketId}`);
    
    if (this.peers[socketId]) {
      this.peers[socketId].close();
      delete this.peers[socketId];
    }
    
    if (this.audioElements[socketId]) {
      this.audioElements[socketId].remove();
      delete this.audioElements[socketId];
    }

    this.onPresenceUpdate();
  }
}

// Make globally available
window.SyncWatchRTC = SyncWatchRTC;
