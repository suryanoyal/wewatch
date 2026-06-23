// SyncWatch - Content Script Orchestrator

(function() {
  // Prevent duplicate execution
  if (window.SyncWatchInjected) return;
  window.SyncWatchInjected = true;

  console.log("[SyncWatch] Injected content script successfully.");

  // Services
  let socket = null;
  let detector = null;
  let engine = null;
  let rtc = null;

  // Local state cache
  let inRoom = false;
  let roomId = null;
  let roomMode = "Collaborative";
  let participants = [];
  let messages = [];
  let isMuted = false;
  let isTalking = false;
  let voiceActive = false;

  // Settings
  let settings = {
    username: "Viewer_" + Math.floor(1000 + Math.random() * 9000),
    avatar: "🦊",
    autoSync: true,
    notifications: true,
    serverUrl: "http://localhost:5000",
    driftThreshold: 500,
    syncInterval: 5
  };

  // --- INITIALIZE ---
  loadSettings(() => {
    initServices();
    checkPendingRoomInvite();
  });

  function loadSettings(callback) {
    chrome.storage.local.get(
      ["username", "avatar", "autoSync", "notifications", "serverUrl", "driftThreshold", "syncInterval"],
      (data) => {
        if (data.username) settings.username = data.username;
        if (data.avatar) settings.avatar = data.avatar;
        if (data.autoSync !== undefined) settings.autoSync = data.autoSync;
        if (data.notifications !== undefined) settings.notifications = data.notifications;
        if (data.serverUrl) settings.serverUrl = data.serverUrl;
        if (data.driftThreshold) settings.driftThreshold = parseInt(data.driftThreshold);
        if (data.syncInterval) settings.syncInterval = parseInt(data.syncInterval);
        
        callback();
      }
    );
  }

  function initServices() {
    // 1. Socket Service
    socket = new window.SyncWatchSocket({
      serverUrl: settings.serverUrl,
      onEvent: handleSocketEvent,
      onConnect: () => {
        chrome.runtime.sendMessage({ action: "SET_BADGE", active: inRoom });
      },
      onDisconnect: () => {
        chrome.runtime.sendMessage({ action: "SET_BADGE", active: false });
        if (rtc && rtc.active) {
          rtc.stopVoice();
        }
      }
    });

    // 2. WebRTC Voice Service
    rtc = new window.SyncWatchRTC(socket, {
      onPresenceUpdate: () => {
        // Force refresh if popup queries
      }
    });

    // 3. Video Detector
    detector = new window.SyncWatchVideoDetector({
      onVideoDetected: (video) => {
        console.log("[SyncWatch] Active video player detected.", video);
        
        // If already in a room, initialize sync engine on this new video player
        if (inRoom) {
          setupSyncEngine(video);
        }
      },
      onVideoRemoved: () => {
        console.log("[SyncWatch] Video player removed.");
        if (engine) {
          engine.destroy();
          engine = null;
        }
      }
    });
  }

  function setupSyncEngine(video) {
    if (engine) {
      engine.destroy();
    }
    
    if (settings.autoSync) {
      engine = new window.SyncWatchSyncEngine(video, socket, {
        driftThreshold: settings.driftThreshold,
        syncInterval: settings.syncInterval
      });
      
      // Request current room state from server to align immediately
      socket.emit("get-room-state", {}, (response) => {
        if (response && response.success && response.state) {
          engine.applyRemoteState("room-state", response.state);
        }
      });
    }
  }

  // --- INTERCEPT IN-PAGE ROOM INVITE PROMPT ---
  function checkPendingRoomInvite() {
    chrome.storage.local.get("pendingRoomId", (data) => {
      if (data.pendingRoomId) {
        const inviteRoomId = data.pendingRoomId;
        // Prompt user inside page
        setTimeout(() => {
          showInjectedInvitePrompt(inviteRoomId);
        }, 2000);
      }
    });
  }

  function showInjectedInvitePrompt(inviteRoomId) {
    // Prevent duplicates
    if (document.getElementById("syncwatch-invite-prompt")) return;

    const div = document.createElement("div");
    div.id = "syncwatch-invite-prompt";
    div.style.cssText = `
      position: fixed;
      bottom: 24px;
      right: 24px;
      z-index: 9999999999;
      background: rgba(20, 20, 20, 0.95);
      border: 1px solid #BA2228;
      border-radius: 12px;
      padding: 16px;
      color: #FFFFFF;
      box-shadow: 0 10px 30px rgba(0,0,0,0.5);
      font-family: 'Inter', sans-serif;
      width: 300px;
      backdrop-filter: blur(10px);
    `;

    div.innerHTML = `
      <div style="font-weight: 700; color: #BA2228; margin-bottom: 8px; font-size: 14px;">🎬 SyncWatch Invitation</div>
      <div style="font-size: 12px; line-height: 1.4; margin-bottom: 12px; color: #E5E5E5;">
        You have a pending invite to join room <b style="letter-spacing: 0.5px;">${inviteRoomId}</b>. Synchronize this page with friends?
      </div>
      <div style="display: flex; gap: 8px; justify-content: flex-end;">
        <button id="sw-invite-cancel" style="background: transparent; border: 1px solid rgba(255,255,255,0.2); border-radius: 6px; color: #FFF; padding: 6px 12px; font-size: 12px; cursor: pointer;">Cancel</button>
        <button id="sw-invite-accept" style="background: #BA2228; border: none; border-radius: 6px; color: #FFF; padding: 6px 12px; font-size: 12px; font-weight: 600; cursor: pointer;">Join Room</button>
      </div>
    `;

    document.body.appendChild(div);

    document.getElementById("sw-invite-cancel").addEventListener("click", () => {
      chrome.storage.local.remove("pendingRoomId");
      div.remove();
    });

    document.getElementById("sw-invite-accept").addEventListener("click", () => {
      chrome.storage.local.remove("pendingRoomId");
      div.remove();
      
      // Perform join
      joinRoom(inviteRoomId, (success) => {
        if (success) {
          showInjectedToast("🦊 Joined party room " + inviteRoomId);
        }
      });
    });
  }

  // --- SOCKET EVENT CENTRAL ROUTER ---
  function handleSocketEvent(event, data) {
    console.log(`[SyncWatch] Received socket event [${event}]`, data);

    switch (event) {
      case "room-state":
        inRoom = true;
        roomId = data.roomId;
        roomMode = data.roomMode || "Collaborative";
        participants = data.participants || [];
        messages = data.messages || [];
        break;

      case "play":
      case "pause":
      case "seek":
      case "ratechange":
        if (engine) {
          engine.applyRemoteState(event, data);
        }
        break;

      case "chat-message":
        messages.push(data);
        break;

      case "typing":
        const idx = participants.findIndex(p => p.socketId === data.socketId);
        if (idx !== -1) {
          participants[idx].isTyping = data.isTyping;
        }
        break;

      case "presence":
        // Add system message to chat log
        messages.push({
          userId: "system",
          message: data.message,
          timestamp: Date.now()
        });

        // Show standard overlay toast if enabled
        if (settings.notifications) {
          showInjectedToast(data.message);
        }
        break;

      case "webrtc-signal":
        if (rtc && rtc.active) {
          rtc.handleSignal(data);
        }
        break;
        
      case "voice-user-joined":
        if (rtc && rtc.active) {
          // Initiate WebRTC peer connection handshake with the newly joined user
          rtc.initiatePeerConnection(data.socketId);
        }
        break;
        
      case "voice-user-left":
        if (rtc) {
          rtc.closePeer(data.socketId);
        }
        break;

      case "voice-talking-update":
        const peerId = data.socketId;
        const talk = data.isTalking;
        const index = participants.findIndex(p => p.socketId === peerId);
        if (index !== -1) {
          participants[index].isTalking = talk;
        }
        break;

      case "voice-mute-update":
        const pId = data.socketId;
        const muteState = data.isMuted;
        const pIdx = participants.findIndex(p => p.socketId === pId);
        if (pIdx !== -1) {
          participants[pIdx].isMuted = muteState;
        }
        break;

      // In-Video voting triggers
      case "vote-started":
        showVoteOverlay(data);
        break;

      case "vote-update":
        updateVoteProgress(data);
        break;

      case "vote-ended":
        closeVoteOverlay(data);
        break;
    }
  }

  // --- ACTIONS INTERFACES ---
  function joinRoom(targetRoomId, callback) {
    socket.connect(settings);
    
    // Attempt join
    socket.joinRoom(targetRoomId, settings, (response) => {
      if (response && response.success) {
        inRoom = true;
        roomId = targetRoomId;
        chrome.runtime.sendMessage({ action: "SET_BADGE", active: true });
        
        // Attach sync engine if video already found
        if (detector.currentVideo) {
          setupSyncEngine(detector.currentVideo);
        }
        if (callback) callback(true);
      } else {
        socket.disconnect();
        inRoom = false;
        roomId = null;
        if (callback) callback(false, response?.error);
      }
    });
  }

  // --- POPUP COMMUNICATIONS & COMMANDS RECEIVER ---
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    switch (request.action) {
      case "GET_ROOM_STATE":
        sendResponse({
          inRoom: inRoom,
          roomId: roomId,
          roomMode: roomMode,
          participants: participants,
          messages: messages,
          socketConnected: socket.connected,
          voiceActive: rtc.active,
          isMuted: rtc.muted,
          mySocketId: socket.socket?.id,
          myUserId: socket.userInfo?.username
        });
        break;

      case "CREATE_ROOM":
        socket.connect(settings);
        socket.createRoom(settings, (response) => {
          if (response && response.success) {
            inRoom = true;
            roomId = response.roomId;
            chrome.runtime.sendMessage({ action: "SET_BADGE", active: true });
            
            if (detector.currentVideo) {
              setupSyncEngine(detector.currentVideo);
            }
            sendResponse({ success: true, roomId: response.roomId });
          } else {
            socket.disconnect();
            inRoom = false;
            roomId = null;
            sendResponse({ success: false, error: response?.error || "Connection error." });
          }
        });
        return true; // asynchronous response

      case "JOIN_ROOM":
        joinRoom(request.roomId, (success, error) => {
          sendResponse({ success: success, error: error });
        });
        return true;

      case "LEAVE_ROOM":
        inRoom = false;
        roomId = null;
        participants = [];
        messages = [];
        
        if (rtc) rtc.stopVoice();
        if (engine) {
          engine.destroy();
          engine = null;
        }
        
        socket.leaveRoom((response) => {
          socket.disconnect();
          chrome.runtime.sendMessage({ action: "SET_BADGE", active: false });
          sendResponse({ success: true });
        });
        return true;

      case "SEND_CHAT":
        socket.emit("chat-message", { message: request.message }, (response) => {
          sendResponse(response);
        });
        return true;

      case "SET_TYPING":
        socket.emit("typing", { isTyping: request.isTyping });
        sendResponse({ success: true });
        break;

      case "TOGGLE_VOICE":
        if (rtc.active) {
          rtc.stopVoice();
          voiceActive = false;
        } else {
          rtc.startVoice().then(() => {
            voiceActive = true;
          }).catch(e => {
            console.error("RTC Voice load fail", e);
          });
        }
        sendResponse({ success: true });
        break;

      case "TOGGLE_MUTE":
        rtc.toggleMute();
        sendResponse({ success: true });
        break;

      case "SET_TALKING":
        rtc.setTalking(request.talking);
        sendResponse({ success: true });
        break;

      case "SETTINGS_UPDATED":
        loadSettings(() => {
          if (socket && socket.connected) {
            socket.updateAuth(settings);
          }
          if (engine) {
            engine.driftThreshold = settings.driftThreshold;
            engine.syncInterval = settings.syncInterval;
            engine.startDriftCorrection();
          }
          sendResponse({ success: true });
        });
        return true;
    }
  });

  // --- FLOATING INJECTED TOAST ---
  function showInjectedToast(message) {
    let container = document.getElementById("syncwatch-toast-container");
    if (!container) {
      container = document.createElement("div");
      container.id = "syncwatch-toast-container";
      document.body.appendChild(container);
    }

    const toast = document.createElement("div");
    toast.className = "syncwatch-toast";
    
    // Choose dynamic random emoji for system warnings/notifications
    toast.innerHTML = `
      <div class="syncwatch-toast-avatar">🎬</div>
      <div>${message}</div>
    `;

    container.appendChild(toast);
    
    setTimeout(() => {
      toast.remove();
    }, 3000);
  }

  // --- VOTING MODE OVERLAYS INJECTION ---
  let voteTimerInterval = null;

  function showVoteOverlay(voteData) {
    // Clear old overlays
    const old = document.getElementById("syncwatch-vote-overlay");
    if (old) old.remove();
    if (voteTimerInterval) clearInterval(voteTimerInterval);

    const overlay = document.createElement("div");
    overlay.id = "syncwatch-vote-overlay";
    
    const formattedAction = voteData.action.toUpperCase();
    const questionText = `${voteData.username} requested a <b>${formattedAction}</b> action at time ${formatDuration(voteData.videoTime)}.`;

    overlay.innerHTML = `
      <div class="sw-vote-header">🗳️ SyncWatch Vote</div>
      <div class="sw-vote-question">${questionText}</div>
      <div class="sw-vote-progress-container">
        <div id="sw-vote-progress-bar" class="sw-vote-progress-bar"></div>
      </div>
      <div class="sw-vote-footer">
        <span id="sw-vote-timer" class="sw-vote-timer">Time Left: ${voteData.timeLeft || 15}s</span>
        <div class="sw-vote-actions">
          <button id="sw-btn-vote-no" class="sw-vote-btn">Reject</button>
          <button id="sw-btn-vote-yes" class="sw-vote-btn sw-btn-approve">Approve</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    // Vote Timer Countdown
    let timeRemaining = voteData.timeLeft || 15;
    voteTimerInterval = setInterval(() => {
      timeRemaining--;
      const timerSpan = document.getElementById("sw-vote-timer");
      if (timerSpan) {
        timerSpan.textContent = `Time Left: ${timeRemaining}s`;
      }
      if (timeRemaining <= 0) {
        clearInterval(voteTimerInterval);
      }
    }, 1000);

    // Click triggers
    document.getElementById("sw-btn-vote-yes").addEventListener("click", () => {
      submitVote("approve");
    });
    document.getElementById("sw-btn-vote-no").addEventListener("click", () => {
      submitVote("reject");
    });
  }

  function submitVote(choice) {
    socket.emit("vote-submit", { voteId: roomId, choice: choice });
    // Remove choice buttons once submitted
    const actions = document.querySelector(".sw-vote-actions");
    if (actions) {
      actions.innerHTML = `<span style="font-size: 12px; color: #22C55E; font-weight:600;">Voted submitted!</span>`;
    }
  }

  function updateVoteProgress(data) {
    const progressBar = document.getElementById("sw-vote-progress-bar");
    if (progressBar) {
      // Calculate percent
      const total = data.totalVotesRequired || 1;
      const count = data.yesVotes || 0;
      const pct = Math.min((count / total) * 100, 100);
      progressBar.style.width = `${pct}%`;
    }
  }

  function closeVoteOverlay(data) {
    if (voteTimerInterval) clearInterval(voteTimerInterval);
    const overlay = document.getElementById("syncwatch-vote-overlay");
    if (overlay) {
      const q = overlay.querySelector(".sw-vote-question");
      if (q) {
        q.innerHTML = data.passed 
          ? `<span style="color: #22C55E; font-weight:700;">VOTE PASSED!</span> Applying changes...`
          : `<span style="color: #EF4444; font-weight:700;">VOTE FAILED.</span> Sync cancelled.`;
      }
      setTimeout(() => {
        overlay.remove();
      }, 2000);
    }
  }

  function formatDuration(secs) {
    if (secs === undefined || isNaN(secs)) return "0:00";
    const minutes = Math.floor(secs / 60);
    const seconds = Math.floor(secs % 60);
    return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
  }

})();
