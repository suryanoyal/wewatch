// SyncWatch - Sync Engine

class SyncWatchSyncEngine {
  constructor(video, socket, options = {}) {
    this.video = video;
    this.socket = socket;
    this.options = options;
    
    // Configurations
    this.driftThreshold = options.driftThreshold || 500; // in ms
    this.syncInterval = options.syncInterval || 5; // in seconds
    
    // State Flags
    this.remoteUpdate = false;
    this.lastActionTimestamp = 0;
    
    // Smooth drift speed adjustments
    this.smoothSyncActive = false;
    this.originalRate = 1.0;
    
    // Timers
    this.driftTimer = null;
    
    // Bind listeners
    this.boundPlay = this.onLocalPlay.bind(this);
    this.boundPause = this.onLocalPause.bind(this);
    this.boundSeeking = this.onLocalSeeking.bind(this);
    this.boundSeeked = this.onLocalSeeked.bind(this);
    this.boundRateChange = this.onLocalRateChange.bind(this);

    this.attachListeners();
    this.startDriftCorrection();
  }

  destroy() {
    this.detachListeners();
    this.stopDriftCorrection();
    this.restorePlaybackRate();
  }

  attachListeners() {
    this.video.addEventListener("play", this.boundPlay);
    this.video.addEventListener("pause", this.boundPause);
    this.video.addEventListener("seeking", this.boundSeeking);
    this.video.addEventListener("seeked", this.boundSeeked);
    this.video.addEventListener("ratechange", this.boundRateChange);
  }

  detachListeners() {
    this.video.removeEventListener("play", this.boundPlay);
    this.video.removeEventListener("pause", this.boundPause);
    this.video.removeEventListener("seeking", this.boundSeeking);
    this.video.removeEventListener("seeked", this.boundSeeked);
    this.video.removeEventListener("ratechange", this.boundRateChange);
  }

  // --- LOCAL EVENT HANDLERS ---
  onLocalPlay() {
    if (this.remoteUpdate) return;
    console.log("Local Play Event Detected");
    this.sendPlaybackEvent("play", this.video.currentTime);
  }

  onLocalPause() {
    if (this.remoteUpdate) return;
    console.log("Local Pause Event Detected");
    this.sendPlaybackEvent("pause", this.video.currentTime);
  }

  onLocalSeeking() {
    // Optional tracking
  }

  onLocalSeeked() {
    if (this.remoteUpdate) return;
    console.log("Local Seeked Event Detected to: ", this.video.currentTime);
    this.sendPlaybackEvent("seek", this.video.currentTime);
  }

  onLocalRateChange() {
    if (this.remoteUpdate) return;
    console.log("Local Rate Change Event Detected to: ", this.video.playbackRate);
    this.originalRate = this.video.playbackRate;
    this.sendPlaybackEvent("ratechange", this.video.currentTime, this.video.playbackRate);
  }

  sendPlaybackEvent(action, videoTime, playbackRate = this.video.playbackRate) {
    const timestamp = Date.now();
    this.lastActionTimestamp = timestamp;

    this.socket.emit(action, {
      videoTime: videoTime,
      playbackRate: playbackRate,
      timestamp: timestamp
    });
  }

  // --- REMOTE EVENT INJECTIONS ---
  applyRemoteState(action, data) {
    if (!this.video) return;

    // Ignore if the incoming update is older than our last outbound action
    if (data.timestamp && data.timestamp < this.lastActionTimestamp) {
      console.log("Ignored stale remote update", action);
      return;
    }

    this.lastActionTimestamp = data.timestamp || Date.now();

    // Activate Remote Update Flag to avoid loop trigger
    this.remoteUpdate = true;
    
    try {
      switch (action) {
        case "play":
          if (this.video.paused) {
            // Match seek first
            if (data.videoTime !== undefined && Math.abs(this.video.currentTime - data.videoTime) > 0.3) {
              this.video.currentTime = data.videoTime;
            }
            this.video.play().catch(e => console.log("Browser blocked auto-play: ", e));
          }
          break;

        case "pause":
          if (!this.video.paused) {
            if (data.videoTime !== undefined) {
              this.video.currentTime = data.videoTime;
            }
            this.video.pause();
          }
          break;

        case "seek":
          if (data.videoTime !== undefined && Math.abs(this.video.currentTime - data.videoTime) > 0.3) {
            this.video.currentTime = data.videoTime;
          }
          break;

        case "ratechange":
          if (data.playbackRate !== undefined && this.video.playbackRate !== data.playbackRate) {
            this.originalRate = data.playbackRate;
            this.video.playbackRate = data.playbackRate;
          }
          break;

        case "room-state":
          this.applySyncState(data);
          break;
      }
    } catch (e) {
      console.error("Error applying remote action: ", e);
    } finally {
      // Release Remote Update Lock shortly after to ensure event bubble settles
      setTimeout(() => {
        this.remoteUpdate = false;
      }, 150);
    }
  }

  applySyncState(roomState) {
    // Calculate estimated time on server
    let targetTime = roomState.currentTime;
    if (roomState.playing && roomState.lastUpdated) {
      const elapsed = (Date.now() - roomState.lastUpdated) / 1000;
      targetTime += elapsed * roomState.playbackRate;
    }

    // Apply speed
    if (roomState.playbackRate !== undefined && this.video.playbackRate !== roomState.playbackRate) {
      this.originalRate = roomState.playbackRate;
      this.video.playbackRate = roomState.playbackRate;
    }

    // Apply Play/Pause state
    if (roomState.playing && this.video.paused) {
      this.video.currentTime = targetTime;
      this.video.play().catch(e => console.log("Play failed on auto sync: ", e));
    } else if (!roomState.playing && !this.video.paused) {
      this.video.currentTime = targetTime;
      this.video.pause();
    } else {
      // Just check seek drift
      const drift = Math.abs(this.video.currentTime - targetTime) * 1000; // to ms
      if (drift > this.driftThreshold) {
        this.video.currentTime = targetTime;
      }
    }
  }

  // --- DRIFT CORRECTION ENGINE ---
  startDriftCorrection() {
    this.stopDriftCorrection();
    this.driftTimer = setInterval(() => {
      this.checkDrift();
    }, this.syncInterval * 1000);
  }

  stopDriftCorrection() {
    if (this.driftTimer) {
      clearInterval(this.driftTimer);
      this.driftTimer = null;
    }
  }

  checkDrift() {
    if (!this.video || this.remoteUpdate) return;

    // Send heartbeat sync-state check
    this.socket.emit("sync-state", {
      currentTime: this.video.currentTime,
      playing: !this.video.paused,
      playbackRate: this.video.playbackRate,
      timestamp: Date.now()
    }, (response) => {
      if (!response || !response.success || !response.state) return;
      
      const serverState = response.state;
      this.calibrateDrift(serverState);
    });
  }

  calibrateDrift(serverState) {
    if (this.remoteUpdate) return;

    // Calculate server position estimate
    let targetTime = serverState.currentTime;
    if (serverState.playing && serverState.lastUpdated) {
      const elapsed = (Date.now() - serverState.lastUpdated) / 1000;
      targetTime += elapsed * serverState.playbackRate;
    }

    const drift = (this.video.currentTime - targetTime) * 1000; // positive if client is ahead, negative if behind
    const absDrift = Math.abs(drift);

    // Apply Drift logic
    if (absDrift > this.driftThreshold) {
      // Hard seek if drift is severe
      console.log(`[SyncWatch] High drift detected (${Math.round(absDrift)}ms). Performing hard seek.`);
      this.restorePlaybackRate();
      this.remoteUpdate = true;
      this.video.currentTime = targetTime;
      
      // Match playing state
      if (serverState.playing && this.video.paused) {
        this.video.play().catch(e => console.log("Play failed after drift correction: ", e));
      } else if (!serverState.playing && !this.video.paused) {
        this.video.pause();
      }

      setTimeout(() => { this.remoteUpdate = false; }, 150);
    } else if (absDrift > 100 && serverState.playing) {
      // Smooth micro-corrections for minor drift (100ms - 500ms)
      this.smoothSyncActive = true;
      const rateAdjustment = drift > 0 ? -0.05 : 0.05; // slow down if ahead, speed up if behind
      
      this.remoteUpdate = true;
      this.video.playbackRate = this.originalRate + rateAdjustment;
      this.remoteUpdate = false;

      console.log(`[SyncWatch] Minor drift detected (${Math.round(drift)}ms). Applying smooth adjustment: ${this.video.playbackRate}x.`);
    } else {
      // Drift is acceptable, restore original playback rate if we were adjusting
      if (this.smoothSyncActive) {
        this.restorePlaybackRate();
      }
    }
  }

  restorePlaybackRate() {
    if (this.video && this.video.playbackRate !== this.originalRate) {
      this.remoteUpdate = true;
      this.video.playbackRate = this.originalRate;
      this.remoteUpdate = false;
      this.smoothSyncActive = false;
      console.log(`[SyncWatch] Sync restored. Reverted playback rate to ${this.originalRate}x.`);
    }
  }
}

// Make globally available
window.SyncWatchSyncEngine = SyncWatchSyncEngine;
