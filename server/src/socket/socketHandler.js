// SyncWatch Backend - Socket.IO Handler

const syncService = require("../services/syncService");

const registerSocketHandlers = (io) => {
  io.on("connection", (socket) => {
    // Read authentication details passed on handshake
    const username = socket.handshake.auth?.username || "Viewer_" + Math.floor(1000 + Math.random() * 9000);
    const avatar = socket.handshake.auth?.avatar || "🦊";
    
    // Store profile in socket session
    socket.username = username;
    socket.avatar = avatar;
    socket.roomId = null;

    console.log(`🔌 [SyncWatch Socket] User connected: ${username} (Socket: ${socket.id})`);

    // --- CREATE ROOM ---
    socket.on("create-room", async (data, callback) => {
      try {
        const roomMode = data.roomMode || "Collaborative";
        const room = await syncService.createRoom(roomMode);
        
        socket.roomId = room.roomId;
        socket.join(room.roomId);

        // Add user as host
        const updatedRoom = await syncService.joinRoom(room.roomId, {
          socketId: socket.id,
          username: socket.username,
          avatar: socket.avatar,
          userId: socket.username
        });

        console.log(`🏠 [SyncWatch Socket] Room ${room.roomId} created by ${socket.username}`);
        
        callback({ success: true, roomId: room.roomId });

        // Broadcast presence message
        io.to(room.roomId).emit("presence", {
          message: `${socket.username} created the room.`
        });

        // Broadcast state
        const messages = await syncService.getRoomMessages(room.roomId);
        io.to(room.roomId).emit("room-state", {
          roomId: room.roomId,
          roomMode: updatedRoom.roomMode,
          currentTime: updatedRoom.currentTime,
          playing: updatedRoom.playing,
          playbackRate: updatedRoom.playbackRate,
          participants: updatedRoom.participants,
          messages
        });

      } catch (e) {
        console.error("Create room error: ", e);
        callback({ success: false, error: "Failed to create room." });
      }
    });

    // --- JOIN ROOM ---
    socket.on("join-room", async (data, callback) => {
      try {
        const roomId = data.roomId?.toUpperCase();
        if (!roomId || roomId.length !== 8) {
          return callback({ success: false, error: "Invalid room code." });
        }

        const room = await syncService.getRoom(roomId);
        if (!room) {
          return callback({ success: false, error: "Room not found." });
        }

        socket.roomId = roomId;
        socket.join(roomId);

        // Add user to room
        const updatedRoom = await syncService.joinRoom(roomId, {
          socketId: socket.id,
          username: socket.username,
          avatar: socket.avatar,
          userId: socket.username
        });

        console.log(`👤 [SyncWatch Socket] ${socket.username} joined room ${roomId}`);

        // Broadcast presence
        socket.to(roomId).emit("presence", {
          message: `${socket.username} joined the party.`
        });

        // Retrieve chat history
        const messages = await syncService.getRoomMessages(roomId);

        // Send state back to joining client
        callback({
          success: true,
          roomId: roomId,
          roomMode: updatedRoom.roomMode,
          participants: updatedRoom.participants,
          messages
        });

        // Broadcast updated member list to everyone else
        io.to(roomId).emit("room-state", {
          roomId: roomId,
          roomMode: updatedRoom.roomMode,
          currentTime: updatedRoom.currentTime,
          playing: updatedRoom.playing,
          playbackRate: updatedRoom.playbackRate,
          participants: updatedRoom.participants,
          messages
        });

      } catch (e) {
        console.error("Join room error: ", e);
        callback({ success: false, error: "Failed to join room." });
      }
    });

    // --- GET ROOM STATE ---
    socket.on("get-room-state", async (data, callback) => {
      try {
        const roomId = socket.roomId;
        if (!roomId) {
          return callback({ success: false, error: "Not in a room." });
        }

        const room = await syncService.getRoom(roomId);
        if (!room) {
          return callback({ success: false, error: "Room not found." });
        }

        const messages = await syncService.getRoomMessages(roomId);
        callback({
          success: true,
          state: {
            roomId: room.roomId,
            roomMode: room.roomMode,
            currentTime: room.currentTime,
            playing: room.playing,
            playbackRate: room.playbackRate,
            participants: room.participants,
            messages,
            lastUpdated: room.lastUpdated ? room.lastUpdated.getTime() : Date.now()
          }
        });
      } catch (e) {
        console.error("Get room state error: ", e);
        callback({ success: false, error: "Failed to get room state." });
      }
    });

    // --- LEAVE ROOM ---
    socket.on("leave-room", async (data, callback) => {
      await handleRoomLeave(socket, io);
      if (callback) callback({ success: true });
    });

    // --- PROFILE UDPATE ---
    socket.on("update-profile", async (data) => {
      if (data.username) socket.username = data.username;
      if (data.avatar) socket.avatar = data.avatar;

      if (socket.roomId) {
        const updatedRoom = await syncService.updateParticipantProfile(
          socket.roomId,
          socket.id,
          socket.username,
          socket.avatar
        );
        if (updatedRoom) {
          io.to(socket.roomId).emit("room-state", {
            roomId: socket.roomId,
            roomMode: updatedRoom.roomMode,
            currentTime: updatedRoom.currentTime,
            playing: updatedRoom.playing,
            playbackRate: updatedRoom.playbackRate,
            participants: updatedRoom.participants
          });
        }
      }
    });

    // --- PLAYBACK CONTROL: PLAY ---
    socket.on("play", async (data) => {
      const roomId = socket.roomId;
      if (!roomId) return;

      const room = await syncService.getRoom(roomId);
      if (!room) return;

      if (room.roomMode === "Voting") {
        // Initiate Vote instead of applying immediately
        syncService.initiateRoomVote(roomId, socket.id, socket.username, "play", data.videoTime, data.playbackRate, (event, payload) => {
          handleVoteEvents(io, roomId, event, payload);
        });
      } else {
        const result = await syncService.updateRoomPlayback(roomId, "play", data, socket.id);
        if (result && result.success) {
          socket.to(roomId).emit("play", {
            videoTime: data.videoTime,
            timestamp: data.timestamp
          });
          io.to(roomId).emit("presence", {
            message: `${socket.username} played the video.`
          });
        } else if (result && result.error) {
          // Reject message to client
          socket.emit("presence", { message: `⚠️ Action blocked: ${result.error}` });
        }
      }
    });

    // --- PLAYBACK CONTROL: PAUSE ---
    socket.on("pause", async (data) => {
      const roomId = socket.roomId;
      if (!roomId) return;

      const room = await syncService.getRoom(roomId);
      if (!room) return;

      if (room.roomMode === "Voting") {
        syncService.initiateRoomVote(roomId, socket.id, socket.username, "pause", data.videoTime, data.playbackRate, (event, payload) => {
          handleVoteEvents(io, roomId, event, payload);
        });
      } else {
        const result = await syncService.updateRoomPlayback(roomId, "pause", data, socket.id);
        if (result && result.success) {
          socket.to(roomId).emit("pause", {
            videoTime: data.videoTime,
            timestamp: data.timestamp
          });
          io.to(roomId).emit("presence", {
            message: `${socket.username} paused the video.`
          });
        } else if (result && result.error) {
          socket.emit("presence", { message: `⚠️ Action blocked: ${result.error}` });
        }
      }
    });

    // --- PLAYBACK CONTROL: SEEK ---
    socket.on("seek", async (data) => {
      const roomId = socket.roomId;
      if (!roomId) return;

      const room = await syncService.getRoom(roomId);
      if (!room) return;

      if (room.roomMode === "Voting") {
        syncService.initiateRoomVote(roomId, socket.id, socket.username, "seek", data.videoTime, data.playbackRate, (event, payload) => {
          handleVoteEvents(io, roomId, event, payload);
        });
      } else {
        const result = await syncService.updateRoomPlayback(roomId, "seek", data, socket.id);
        if (result && result.success) {
          socket.to(roomId).emit("seek", {
            videoTime: data.videoTime,
            timestamp: data.timestamp
          });
          
          const formattedTime = formatDuration(data.videoTime);
          io.to(roomId).emit("presence", {
            message: `${socket.username} jumped to ${formattedTime}.`
          });
        } else if (result && result.error) {
          socket.emit("presence", { message: `⚠️ Action blocked: ${result.error}` });
        }
      }
    });

    // --- PLAYBACK CONTROL: RATE CHANGE ---
    socket.on("ratechange", async (data) => {
      const roomId = socket.roomId;
      if (!roomId) return;

      const result = await syncService.updateRoomPlayback(roomId, "ratechange", data, socket.id);
      if (result && result.success) {
        socket.to(roomId).emit("ratechange", {
          playbackRate: data.playbackRate,
          timestamp: data.timestamp
        });
        io.to(roomId).emit("presence", {
          message: `${socket.username} set playback rate to ${data.playbackRate}x.`
        });
      } else if (result && result.error) {
        socket.emit("presence", { message: `⚠️ Action blocked: ${result.error}` });
      }
    });

    // --- DRIFT HEARTBEAT CHECK ---
    socket.on("sync-state", async (data, callback) => {
      const roomId = socket.roomId;
      if (!roomId) return callback({ success: false });

      const room = await syncService.getRoom(roomId);
      if (!room) return callback({ success: false });

      // If user is host or only one playing, we can update room state time from them
      const p = room.participants.find(part => part.socketId === socket.id);
      if (p && p.isHost && data.playing === room.playing) {
        await syncService.updateRoomPlayback(roomId, "heartbeat", {
          videoTime: data.currentTime,
          playbackRate: data.playbackRate,
          timestamp: Date.now()
        }, socket.id);
      }

      callback({
        success: true,
        state: {
          currentTime: room.currentTime,
          playing: room.playing,
          playbackRate: room.playbackRate,
          lastUpdated: room.lastUpdated.getTime()
        }
      });
    });

    // --- CHAT SYSTEM ---
    socket.on("chat-message", async (data, callback) => {
      const roomId = socket.roomId;
      if (!roomId) return callback({ success: false });

      // Sanitization: Escape string inputs
      const safeMessage = data.message?.replace(/[&<>'"]/g, 
        tag => ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          "'": '&#39;',
          '"': '&quot;'
        }[tag] || tag)
      );

      if (!safeMessage) {
        return callback({ success: false, error: "Empty message." });
      }

      const msg = await syncService.addChatMessage(roomId, {
        userId: socket.username,
        username: socket.username,
        message: safeMessage
      });

      // Broadcast Chat Message
      io.to(roomId).emit("chat-message", {
        socketId: socket.id,
        userId: socket.username,
        username: socket.username,
        message: safeMessage,
        timestamp: msg.timestamp
      });

      callback({ success: true });
    });

    // --- TYPING STATUS ---
    socket.on("typing", (data) => {
      if (socket.roomId) {
        socket.to(socket.roomId).emit("typing", {
          socketId: socket.id,
          isTyping: data.isTyping
        });
      }
    });

    // --- VOTING SUBMISSION ---
    socket.on("vote-submit", (data) => {
      const roomId = socket.roomId;
      if (roomId) {
        syncService.submitParticipantVote(roomId, socket.id, data.choice, (event, payload) => {
          handleVoteEvents(io, roomId, event, payload);
        });
      }
    });

    // --- WEBRTC SIGNALLING ---
    socket.on("webrtc-signal", (data) => {
      const { toSocketId, signal } = data;
      // Send signal directly to targeted peer in room
      io.to(toSocketId).emit("webrtc-signal", {
        fromSocketId: socket.id,
        signal
      });
    });

    socket.on("voice-join", async () => {
      if (socket.roomId) {
        await syncService.updateParticipantState(socket.roomId, socket.id, "isMuted", false);
        // Broadcast joined voice
        socket.to(socket.roomId).emit("voice-user-joined", { socketId: socket.id });
      }
    });

    socket.on("voice-leave", async () => {
      if (socket.roomId) {
        await syncService.updateParticipantState(socket.roomId, socket.id, "isMuted", true);
        socket.to(socket.roomId).emit("voice-user-left", { socketId: socket.id });
      }
    });

    socket.on("voice-mute-state", async (data) => {
      if (socket.roomId) {
        await syncService.updateParticipantState(socket.roomId, socket.id, "isMuted", data.isMuted);
        socket.to(socket.roomId).emit("voice-mute-update", {
          socketId: socket.id,
          isMuted: data.isMuted
        });
      }
    });

    socket.on("voice-talking-state", async (data) => {
      if (socket.roomId) {
        await syncService.updateParticipantState(socket.roomId, socket.id, "isTalking", data.isTalking);
        socket.to(socket.roomId).emit("voice-talking-update", {
          socketId: socket.id,
          isTalking: data.isTalking
        });
      }
    });

    // --- DISCONNECT ---
    socket.on("disconnect", async () => {
      console.log(`🔌 [SyncWatch Socket] User disconnected: ${socket.username}`);
      await handleRoomLeave(socket, io);
    });
  });
};

// Handle leaving a room helper
const handleRoomLeave = async (socket, io) => {
  const roomId = socket.roomId;
  if (!roomId) return;

  socket.leave(roomId);
  socket.roomId = null;

  const leaveResult = await syncService.leaveRoom(socket.id);
  if (leaveResult) {
    if (leaveResult.deleted) {
      console.log(`🏠 [SyncWatch Socket] Room ${roomId} was deleted since it became empty.`);
    } else {
      console.log(`👤 [SyncWatch Socket] ${socket.username} left room ${roomId}`);
      
      // Broadcast presence message
      io.to(roomId).emit("presence", {
        message: `${socket.username} left the party.`
      });

      // Broadcast updated member list
      io.to(roomId).emit("room-state", {
        roomId: roomId,
        roomMode: leaveResult.room.roomMode,
        currentTime: leaveResult.room.currentTime,
        playing: leaveResult.room.playing,
        playbackRate: leaveResult.room.playbackRate,
        participants: leaveResult.room.participants
      });
      
      // Broadcast voice left
      socket.to(roomId).emit("voice-user-left", { socketId: socket.id });
    }
  }
};

// Handle Vote Status changes broadcasts
const handleVoteEvents = (io, roomId, event, payload) => {
  if (event === "vote-ended" && payload.passed) {
    // Notify room of vote conclusion
    io.to(roomId).emit("vote-ended", { passed: true });
    
    // Broadcast action
    io.to(roomId).emit(payload.action, {
      videoTime: payload.videoTime,
      playbackRate: payload.playbackRate,
      timestamp: Date.now()
    });

    const formattedTime = formatDuration(payload.videoTime);
    let msg = "";
    if (payload.action === "play") msg = "played the video";
    else if (payload.action === "pause") msg = "paused the video";
    else if (payload.action === "seek") msg = `jumped to ${formattedTime}`;

    io.to(roomId).emit("presence", {
      message: `🗳️ Vote passed: ${msg}.`
    });

    // Broadcast room-state
    io.to(roomId).emit("room-state", {
      roomId: roomId,
      roomMode: payload.room.roomMode,
      currentTime: payload.room.currentTime,
      playing: payload.room.playing,
      playbackRate: payload.room.playbackRate,
      participants: payload.room.participants
    });
  } else if (event === "vote-ended" && !payload.passed) {
    io.to(roomId).emit("vote-ended", { passed: false });
    io.to(roomId).emit("presence", {
      message: "🗳️ Vote failed. Action rejected."
    });
  } else {
    // Emit vote-started or vote-update
    io.to(roomId).emit(event, payload);
  }
};

// Format duration helper
function formatDuration(secs) {
  if (secs === undefined || isNaN(secs)) return "0:00";
  const minutes = Math.floor(secs / 60);
  const seconds = Math.floor(secs % 60);
  return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
}

module.exports = { registerSocketHandlers };
