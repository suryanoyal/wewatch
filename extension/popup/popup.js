// Configuration Emojis for Avatars
const AVATARS = ["🦊", "🐯", "🐼", "🐨", "🐙", "🦄", "🦁", "🐵", "🐧", "🐸", "🦉", "🐝"];

document.addEventListener("DOMContentLoaded", () => {
  // UI Elements - Screens and Navigation
  const screens = {
    home: document.getElementById("screen-home"),
    room: document.getElementById("screen-room"),
    settings: document.getElementById("screen-settings")
  };
  const navTabs = document.querySelectorAll(".nav-tab");
  const navTabRoom = document.getElementById("nav-tab-room");

  // Home Screen Inputs
  const inputNickname = document.getElementById("input-nickname");
  const btnCreateRoom = document.getElementById("btn-create-room");
  const inputRoomCode = document.getElementById("input-room-code");
  const btnJoinRoom = document.getElementById("btn-join-room");

  // Room Screen Elements
  const textRoomCode = document.getElementById("text-room-code");
  const btnCopyCode = document.getElementById("btn-copy-code");
  const btnShareLink = document.getElementById("btn-share-link");
  const badgeRoomMode = document.getElementById("badge-room-mode");
  const listParticipants = document.getElementById("list-participants");
  const countParticipants = document.getElementById("count-participants");
  const btnLeaveRoom = document.getElementById("btn-leave-room");
  
  // Voice Controls
  const btnToggleVoice = document.getElementById("btn-toggle-voice");
  const voiceActionsPanel = document.getElementById("voice-actions-panel");
  const btnMute = document.getElementById("btn-mute");
  const btnPushToTalk = document.getElementById("btn-push-to-talk");
  const voiceStatus = document.getElementById("voice-status");

  // Room Tabs & Content
  const tabParticipants = document.getElementById("tab-participants");
  const tabChat = document.getElementById("tab-chat");
  const chatBadge = document.getElementById("chat-badge");
  const tabContentParticipants = document.getElementById("room-tab-content-participants");
  const tabContentChat = document.getElementById("room-tab-content-chat");
  const chatMessages = document.getElementById("chat-messages");
  const inputChatMessage = document.getElementById("input-chat-message");
  const btnSendChat = document.getElementById("btn-send-chat");
  const typingIndicator = document.getElementById("typing-indicator");
  const typingText = document.getElementById("typing-text");

  // Settings Screen Elements
  const settingsUsername = document.getElementById("settings-username");
  const avatarPicker = document.getElementById("avatar-picker");
  const settingsAutoSync = document.getElementById("settings-auto-sync");
  const settingsNotifications = document.getElementById("settings-notifications");
  const settingsServerUrl = document.getElementById("settings-server-url");
  const connectionStatus = document.getElementById("connection-status");

  // App State Variables
  let activeTabId = null;
  let currentRoomId = null;
  let selectedAvatar = AVATARS[0];
  let unreadChatCount = 0;
  let activeRoomTab = "participants"; // 'participants' or 'chat'
  let typingTimeout = null;

  // Initialize Configurations from Chrome Storage
  chrome.storage.local.get(
    ["username", "avatar", "autoSync", "notifications", "serverUrl"],
    (data) => {
      const generatedUsername = data.username || "Viewer_" + Math.floor(1000 + Math.random() * 9000);
      selectedAvatar = data.avatar || AVATARS[0];
      const autoSync = data.autoSync !== false; // default true
      const notifications = data.notifications !== false; // default true
      const serverUrl = data.serverUrl || "http://localhost:5000";

      // Populate UI
      inputNickname.value = generatedUsername;
      settingsUsername.value = generatedUsername;
      settingsAutoSync.checked = autoSync;
      settingsNotifications.checked = notifications;
      settingsServerUrl.value = serverUrl;

      // Save defaults if not already set
      chrome.storage.local.set({
        username: generatedUsername,
        avatar: selectedAvatar,
        autoSync: autoSync,
        notifications: notifications,
        serverUrl: serverUrl
      });

      // Render Avatar List
      renderAvatarPicker();
      
      // Query Tab State once local storage is resolved
      queryActiveTabState();
    }
  );

  // Poll Active Tab State periodically
  const pollingInterval = setInterval(queryActiveTabState, 1000);
  window.addEventListener("unload", () => clearInterval(pollingInterval));

  // --- TAB NAVIGATION ---
  navTabs.forEach(tab => {
    tab.addEventListener("click", () => {
      const targetScreen = tab.dataset.screen;
      // Do not allow entering room screen directly unless in a room
      if (targetScreen === "room" && !currentRoomId) {
        showToast("Create or join a room first!");
        return;
      }
      switchScreen(targetScreen);
    });
  });

  function switchScreen(screenName) {
    Object.keys(screens).forEach(key => {
      if (key === screenName) {
        screens[key].classList.add("active");
      } else {
        screens[key].classList.remove("active");
      }
    });

    navTabs.forEach(tab => {
      if (tab.dataset.screen === screenName) {
        tab.classList.add("active");
      } else {
        tab.classList.remove("active");
      }
    });
  }

  // --- AVATAR PICKER RENDER ---
  function renderAvatarPicker() {
    avatarPicker.innerHTML = "";
    AVATARS.forEach(emoji => {
      const item = document.createElement("div");
      item.className = `avatar-picker-item ${emoji === selectedAvatar ? 'selected' : ''}`;
      item.textContent = emoji;
      item.addEventListener("click", () => {
        document.querySelectorAll(".avatar-picker-item").forEach(el => el.classList.remove("selected"));
        item.classList.add("selected");
        selectedAvatar = emoji;
        saveSetting("avatar", emoji);
      });
      avatarPicker.appendChild(item);
    });
  }

  // --- SAVE SETTINGS ---
  function saveSetting(key, value) {
    chrome.storage.local.set({ [key]: value }, () => {
      // Notify content script of settings update
      sendMessageToActiveTab({ action: "SETTINGS_UPDATED" });
    });
  }

  settingsUsername.addEventListener("change", (e) => {
    const val = e.target.value.trim();
    if (val) {
      inputNickname.value = val;
      saveSetting("username", val);
    }
  });

  inputNickname.addEventListener("change", (e) => {
    const val = e.target.value.trim();
    if (val) {
      settingsUsername.value = val;
      saveSetting("username", val);
    }
  });

  settingsAutoSync.addEventListener("change", (e) => saveSetting("autoSync", e.target.checked));
  settingsNotifications.addEventListener("change", (e) => saveSetting("notifications", e.target.checked));
  settingsServerUrl.addEventListener("change", (e) => saveSetting("serverUrl", e.target.value.trim()));

  // --- CHROME TABS MESSAGING ---
  function queryActiveTabState() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (!tabs || tabs.length === 0) return;
      const tab = tabs[0];
      activeTabId = tab.id;

      // Ensure it is a webpage
      if (!tab.url || tab.url.startsWith("chrome://") || tab.url.startsWith("edge://")) {
        updateStatus("disconnected");
        disableJoinCreate(true, "Please open a streaming website (e.g. YouTube, JioCinema) to start SyncWatch.");
        return;
      }

      // Query content script
      chrome.tabs.sendMessage(activeTabId, { action: "GET_ROOM_STATE" }, (response) => {
        if (chrome.runtime.lastError) {
          // Content script not loaded or injected yet
          updateStatus("disconnected");
          disableJoinCreate(true, "SyncWatch is not active on this page. Refresh the page or try another tab.");
          return;
        }

        disableJoinCreate(false);
        if (response && response.inRoom) {
          currentRoomId = response.roomId;
          updateStatus(response.socketConnected ? "connected" : "connecting");
          renderRoomState(response);
          navTabRoom.classList.remove("hidden");
          
          // If we were on Home screen, switch to Room screen automatically
          if (screens.home.classList.contains("active")) {
            switchScreen("room");
          }
        } else {
          currentRoomId = null;
          updateStatus(response && response.socketConnected ? "connected" : "disconnected");
          navTabRoom.classList.add("hidden");
          if (screens.room.classList.contains("active")) {
            switchScreen("home");
          }
        }
      });
    });
  }

  function sendMessageToActiveTab(message, callback) {
    if (!activeTabId) return;
    chrome.tabs.sendMessage(activeTabId, message, (response) => {
      if (chrome.runtime.lastError) {
        showToast("Error communicating with tab.");
        return;
      }
      if (callback) callback(response);
    });
  }

  function updateStatus(status) {
    connectionStatus.className = `status-indicator ${status}`;
    if (status === "connected") {
      connectionStatus.title = "Connected to SyncWatch Server";
    } else if (status === "connecting") {
      connectionStatus.title = "Connecting to Server...";
    } else {
      connectionStatus.title = "Disconnected";
    }
  }

  function disableJoinCreate(disable, msg = "") {
    btnCreateRoom.disabled = disable;
    btnJoinRoom.disabled = disable;
    inputRoomCode.disabled = disable;
    
    const introParagraph = document.querySelector(".intro-card p");
    if (disable) {
      introParagraph.innerHTML = `<span style="color: #EF4444; font-weight: 500;">${msg}</span>`;
    } else {
      introParagraph.textContent = "Synchronize your favorite streaming sites with friends in real-time.";
    }
  }

  // --- ACTIONS: CREATE/JOIN/LEAVE ROOM ---
  btnCreateRoom.addEventListener("click", () => {
    sendMessageToActiveTab({ action: "CREATE_ROOM" }, (response) => {
      if (response && response.success) {
        showToast("Room created successfully!");
        queryActiveTabState();
      } else {
        showToast(response?.error || "Failed to create room.");
      }
    });
  });

  btnJoinRoom.addEventListener("click", () => {
    const code = inputRoomCode.value.trim().toUpperCase();
    if (code.length !== 8) {
      showToast("Room code must be exactly 8 characters.");
      return;
    }
    sendMessageToActiveTab({ action: "JOIN_ROOM", roomId: code }, (response) => {
      if (response && response.success) {
        showToast("Joined room!");
        queryActiveTabState();
      } else {
        showToast(response?.error || "Failed to join room.");
      }
    });
  });

  btnLeaveRoom.addEventListener("click", () => {
    sendMessageToActiveTab({ action: "LEAVE_ROOM" }, (response) => {
      showToast("Left room.");
      currentRoomId = null;
      navTabRoom.classList.add("hidden");
      switchScreen("home");
      queryActiveTabState();
    });
  });

  // --- ROOM STATE RENDER ---
  function renderRoomState(roomState) {
    textRoomCode.textContent = roomState.roomId;
    badgeRoomMode.textContent = roomState.roomMode;
    countParticipants.textContent = roomState.participants.length;

    // Render Participant List
    listParticipants.innerHTML = "";
    roomState.participants.forEach(p => {
      const item = document.createElement("div");
      item.className = `participant-item ${p.isTalking ? 'talking' : ''}`;
      
      const isYou = p.socketId === roomState.mySocketId;
      const youTag = isYou ? `<span class="participant-tag tag-you">You</span>` : "";
      const hostTag = p.isHost ? `<span class="participant-tag tag-host">Host</span>` : "";
      
      item.innerHTML = `
        <div class="avatar">${p.avatar || "🦊"}</div>
        <div class="participant-details">
          <div class="participant-name-row">
            <span class="participant-name">${escapeHTML(p.username)}</span>
            ${youTag}
            ${hostTag}
          </div>
          <span class="participant-status">${p.isMuted ? '🔇 Muted' : '🔊 Connected'} ${p.isTyping ? ' | Typing...' : ''}</span>
        </div>
      `;
      listParticipants.appendChild(item);
    });

    // Render Chat Messages (if length changed)
    if (roomState.messages && roomState.messages.length !== chatMessages.childElementCount) {
      const wasAtBottom = chatMessages.scrollHeight - chatMessages.clientHeight <= chatMessages.scrollTop + 10;
      
      // Calculate how many new messages arrived
      const prevCount = chatMessages.childElementCount;
      chatMessages.innerHTML = "";
      
      roomState.messages.forEach(msg => {
        const msgDiv = document.createElement("div");
        if (msg.userId === "system") {
          msgDiv.className = "chat-message system";
          msgDiv.innerHTML = `<span class="chat-content">${escapeHTML(msg.message)}</span>`;
        } else {
          const isOutgoing = msg.socketId === roomState.mySocketId || msg.userId === roomState.myUserId;
          msgDiv.className = `chat-message ${isOutgoing ? 'outgoing' : 'incoming'}`;
          
          const time = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          msgDiv.innerHTML = `
            <div class="chat-meta">
              <span class="chat-sender">${escapeHTML(msg.username)}</span>
              <span class="chat-time">${time}</span>
            </div>
            <span class="chat-content">${escapeHTML(msg.message)}</span>
          `;
        }
        chatMessages.appendChild(msgDiv);
      });

      // Update badge if Chat Tab is inactive
      if (activeRoomTab !== "chat" && prevCount > 0 && roomState.messages.length > prevCount) {
        unreadChatCount += (roomState.messages.length - prevCount);
        chatBadge.textContent = unreadChatCount;
        chatBadge.classList.remove("hidden");
      }

      if (wasAtBottom || prevCount === 0) {
        chatMessages.scrollTop = chatMessages.scrollHeight;
      }
    }

    // Render Typing Indicators
    const typingUsers = roomState.participants.filter(p => p.isTyping && p.socketId !== roomState.mySocketId);
    if (typingUsers.length > 0) {
      typingIndicator.classList.remove("hidden");
      if (typingUsers.length === 1) {
        typingText.textContent = `${typingUsers[0].username} is typing...`;
      } else {
        typingText.textContent = `${typingUsers.length} people are typing...`;
      }
    } else {
      typingIndicator.classList.add("hidden");
    }

    // Render Voice State
    if (roomState.voiceActive) {
      voiceStatus.textContent = "Active";
      voiceStatus.className = "voice-status-on";
      btnToggleVoice.textContent = "Leave Voice";
      voiceActionsPanel.classList.remove("hidden");
      btnMute.textContent = roomState.isMuted ? "🔇" : "🎤";
      btnMute.className = `btn-icon-round ${roomState.isMuted ? 'btn-danger' : ''}`;
    } else {
      voiceStatus.textContent = "Off";
      voiceStatus.className = "voice-status-off";
      btnToggleVoice.textContent = "Join Voice";
      voiceActionsPanel.classList.add("hidden");
    }
  }

  // --- ROOM SCREEN TAB CLICKS ---
  tabParticipants.addEventListener("click", () => {
    activeRoomTab = "participants";
    tabParticipants.classList.add("active");
    tabChat.classList.remove("active");
    tabContentParticipants.classList.add("active");
    tabContentChat.classList.remove("active");
  });

  tabChat.addEventListener("click", () => {
    activeRoomTab = "chat";
    tabChat.classList.add("active");
    tabParticipants.classList.remove("active");
    tabContentChat.classList.add("active");
    tabContentParticipants.classList.remove("active");
    
    // Clear badge
    unreadChatCount = 0;
    chatBadge.classList.add("hidden");
    
    // Scroll chat to bottom
    setTimeout(() => {
      chatMessages.scrollTop = chatMessages.scrollHeight;
    }, 50);
  });

  // --- SEND CHAT MESSAGES & TYPING ---
  function sendChatMessage() {
    const text = inputChatMessage.value.trim();
    if (!text) return;

    sendMessageToActiveTab({ action: "SEND_CHAT", message: text }, (response) => {
      if (response && response.success) {
        inputChatMessage.value = "";
        sendTypingStatus(false);
      } else {
        showToast("Failed to send message.");
      }
    });
  }

  btnSendChat.addEventListener("click", sendChatMessage);
  inputChatMessage.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      sendChatMessage();
    }
  });

  inputChatMessage.addEventListener("input", () => {
    sendTypingStatus(true);
    
    if (typingTimeout) clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => {
      sendTypingStatus(false);
    }, 2000);
  });

  function sendTypingStatus(isTyping) {
    sendMessageToActiveTab({ action: "SET_TYPING", isTyping: isTyping });
  }

  // --- WEBRTC VOICE CHAT CONTROLS ---
  btnToggleVoice.addEventListener("click", () => {
    sendMessageToActiveTab({ action: "TOGGLE_VOICE" }, (response) => {
      queryActiveTabState();
    });
  });

  btnMute.addEventListener("click", () => {
    sendMessageToActiveTab({ action: "TOGGLE_MUTE" }, (response) => {
      queryActiveTabState();
    });
  });

  btnPushToTalk.addEventListener("mousedown", () => {
    sendMessageToActiveTab({ action: "SET_TALKING", talking: true });
  });

  btnPushToTalk.addEventListener("mouseup", () => {
    sendMessageToActiveTab({ action: "SET_TALKING", talking: false });
  });

  btnPushToTalk.addEventListener("mouseleave", () => {
    sendMessageToActiveTab({ action: "SET_TALKING", talking: false });
  });

  // --- COPY CODES AND INVITE LINKS ---
  btnCopyCode.addEventListener("click", () => {
    const code = textRoomCode.textContent;
    if (code && code !== "--------") {
      navigator.clipboard.writeText(code).then(() => {
        showToast("Room code copied to clipboard!");
      });
    }
  });

  btnShareLink.addEventListener("click", () => {
    const code = textRoomCode.textContent;
    if (code && code !== "--------") {
      const inviteUrl = `https://syncwatch.app/room/${code}`;
      navigator.clipboard.writeText(inviteUrl).then(() => {
        showToast("Invite link copied to clipboard!");
      });
    }
  });

  // --- TOAST NOTIFICATIONS ---
  function showToast(message) {
    const toastContainer = document.getElementById("toast-container");
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    toastContainer.appendChild(toast);

    // Auto-remove from DOM after animation finishes
    setTimeout(() => {
      toast.remove();
    }, 3000);
  }

  function escapeHTML(str) {
    if (!str) return "";
    return str.replace(/[&<>'"]/g, 
      tag => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;'
      }[tag] || tag)
    );
  }
});
