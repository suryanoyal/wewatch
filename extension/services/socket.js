// SyncWatch - Socket Service Wrapper

class SyncWatchSocket {
  constructor(options = {}) {
    this.serverUrl = options.serverUrl || "http://localhost:5000";
    this.onEventCallback = options.onEvent || (() => {});
    this.onConnectCallback = options.onConnect || (() => {});
    this.onDisconnectCallback = options.onDisconnect || (() => {});
    
    this.socket = null;
    this.connected = false;
    
    // Memory to auto-rejoin on disconnect
    this.activeRoomId = null;
    this.userInfo = { username: "", avatar: "" };
  }

  connect(userInfo) {
    if (userInfo) {
      this.userInfo = userInfo;
    }

    if (this.socket) {
      this.disconnect();
    }

    console.log(`[SyncWatch] Connecting to socket server at ${this.serverUrl}`);
    
    // Connect to Socket.IO Server
    this.socket = io(this.serverUrl, {
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 20000,
      transports: ["websocket", "polling"],
      auth: {
        username: this.userInfo.username,
        avatar: this.userInfo.avatar
      }
    });

    this.socket.on("connect", () => {
      console.log("[SyncWatch] Socket connected. ID:", this.socket.id);
      this.connected = true;
      this.onConnectCallback();
      
      // Auto-rejoin if we were previously in a room
      if (this.activeRoomId) {
        console.log(`[SyncWatch] Socket reconnected. Auto-rejoining room ${this.activeRoomId}`);
        this.joinRoom(this.activeRoomId, this.userInfo);
      }
    });

    this.socket.on("disconnect", (reason) => {
      console.log("[SyncWatch] Socket disconnected. Reason:", reason);
      this.connected = false;
      this.onDisconnectCallback(reason);
    });

    this.socket.on("connect_error", (error) => {
      console.error("[SyncWatch] Socket connection error:", error.message);
      this.connected = false;
      this.onDisconnectCallback(error.message);
    });

    // BIND GENERAL BROADCAST EVENTS
    const events = [
      "room-state",
      "play",
      "pause",
      "seek",
      "ratechange",
      "chat-message",
      "typing",
      "presence",
      "webrtc-signal"
    ];

    events.forEach(eventName => {
      this.socket.on(eventName, (data) => {
        this.onEventCallback(eventName, data);
      });
    });
  }

  disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.connected = false;
    this.activeRoomId = null;
  }

  ensureConnected(callback) {
    if (this.connected && this.socket) {
      return callback(true);
    }
    if (!this.socket) {
      return callback(false, "Socket connection not initialized. Please try again.");
    }
    
    // We are currently connecting. Set up one-off listeners.
    const onConnect = () => {
      this.socket.off("connect_error", onErr);
      callback(true);
    };
    const onErr = (err) => {
      this.socket.off("connect", onConnect);
      callback(false, err ? (err.message || err) : "Connection to server failed.");
    };
    
    this.socket.once("connect", onConnect);
    this.socket.once("connect_error", onErr);
  }

  // --- ACTIONS ---
  createRoom(userInfo, callback) {
    this.userInfo = userInfo;
    
    this.ensureConnected((connected, errMessage) => {
      if (!connected) {
        return callback({ success: false, error: errMessage || "Not connected to server." });
      }
      this.socket.emit("create-room", {
        username: userInfo.username,
        avatar: userInfo.avatar
      }, (response) => {
        if (response && response.success) {
          this.activeRoomId = response.roomId;
        }
        callback(response);
      });
    });
  }

  joinRoom(roomId, userInfo, callback) {
    this.userInfo = userInfo;
    this.activeRoomId = roomId;

    this.ensureConnected((connected, errMessage) => {
      if (!connected) {
        this.activeRoomId = null;
        if (callback) callback({ success: false, error: errMessage || "Not connected to server." });
        return;
      }
      this.socket.emit("join-room", {
        roomId: roomId,
        username: userInfo.username,
        avatar: userInfo.avatar
      }, (response) => {
        if (response && !response.success) {
          this.activeRoomId = null; // reset if join failed
        }
        if (callback) callback(response);
      });
    });
  }

  leaveRoom(callback) {
    if (this.socket && this.connected) {
      this.socket.emit("leave-room", {}, (response) => {
        this.activeRoomId = null;
        if (callback) callback(response);
      });
    } else {
      this.activeRoomId = null;
      if (callback) callback({ success: true });
    }
  }

  emit(eventName, data, callback) {
    if (!this.socket || !this.connected) return;
    if (callback) {
      this.socket.emit(eventName, data, callback);
    } else {
      this.socket.emit(eventName, data);
    }
  }

  updateAuth(userInfo) {
    this.userInfo = userInfo;
    if (this.socket && this.connected) {
      this.socket.emit("update-profile", userInfo);
    }
  }
}

// Make globally available
window.SyncWatchSocket = SyncWatchSocket;
